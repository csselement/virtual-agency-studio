import { existsSync, readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { basename, isAbsolute, join } from "node:path";
import type { AnalyzeImageResult, GenerateImageResult, ImageGenerationProvider } from "@virtual-agency/providers";
import type { ApiConfig } from "../config";
import type { AppDatabase } from "../db/database";
import {
  getAsset,
  getComfyWorkflow,
  getPromptRecipe,
  getRun,
  insertAsset,
  insertAssetAnalysis,
  insertProviderJob,
  listAssetAnalyses,
  listReferenceImages,
  updateAssetStatus,
  updateAssetIdentityGate,
  updateProviderJob,
  type AssetSummary,
  type ComfyWorkflowSummary
} from "../db/repositories";
import { evaluateIdentity } from "../identity/identityEvaluator";
import { getActiveIdentityPack, getActiveLoraModel, getIdentityPack, getLoraModel } from "../identity/identityPacks";
import {
  getComfyImageGenerationProvider,
  getActiveComfyWorkflow,
  getImageAnalysisProvider,
  getImageGenerationProvider,
  getOpenAIImageGenerationProvider,
  getProviderSettings
} from "../providers/providerSettings";
import { getSetting } from "../db/repositories";
import { fallbackReason, routeForPrompt, type ProviderOverride } from "../providers/providerRouter";
import { RunService } from "../runs/runService";
import { attachSceneAsset } from "../life/repositories";
import { createArchivalDerivative } from "../photography/metadata";
import { getDefaultPhotographyProfile, getPhotographyProfile, type PhotographyProfileRecord } from "../photography/profiles";
import { saveAssetFile } from "../storage";

const assetStates = new Set([
  "raw_generation",
  "candidate",
  "approved_reference",
  "approved_post_asset",
  "rejected_identity_drift",
  "rejected_quality",
  "rejected_policy",
  "published",
  "archived"
]);

function applyPhotographyFinishToWorkflow(workflow: ComfyWorkflowSummary | undefined, profile: PhotographyProfileRecord | undefined) {
  if (!workflow || !profile) return workflow;
  const nextWorkflow = structuredClone(workflow.workflow);
  for (const node of Object.values(nextWorkflow)) {
    if (!node || typeof node !== "object") continue;
    const record = node as { class_type?: string; inputs?: Record<string, unknown> };
    const inputs = record.inputs ?? (record.inputs = {});
    if (record.class_type === "ExposureAdjust") inputs.stops = profile.finish.exposureStops;
    if (record.class_type === "AdjustContrast") inputs.factor = profile.finish.contrastFactor;
    if (record.class_type === "LayerColor: ColorTemperature") inputs.temperature = profile.finish.temperature;
    if (record.class_type === "BetterFilmGrain") {
      inputs.scale = profile.finish.grainScale;
      inputs.strength = profile.finish.grainStrength;
      inputs.saturation = profile.finish.grainSaturation;
      inputs.toe = profile.finish.grainToe;
    }
    if (record.class_type === "ImageCASharpening+") inputs.amount = profile.finish.sharpenAmount;
  }
  return { ...workflow, workflow: nextWorkflow };
}

function clampScore(value: unknown, fallback: number) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) return fallback;
  return Math.max(0, Math.min(100, Math.round(numberValue)));
}

function identityMatchFromScore(score: number): "strong" | "medium" | "weak" | "failed" {
  if (score >= 80) return "strong";
  if (score >= 60) return "medium";
  if (score >= 35) return "weak";
  return "failed";
}

function svgForPrompt(prompt: string, provider: string) {
  const title = prompt.replace(/[<>&]/g, " ").slice(0, 180);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1500" viewBox="0 0 1200 1500">
  <rect width="1200" height="1500" fill="#f5f1ea"/>
  <rect x="80" y="80" width="1040" height="1340" fill="#111827"/>
  <rect x="140" y="140" width="920" height="1220" fill="#e8ded1"/>
  <circle cx="600" cy="440" r="180" fill="#9fb7a5"/>
  <rect x="265" y="700" width="670" height="310" rx="22" fill="#27323f"/>
  <text x="600" y="1120" fill="#111827" font-family="Arial, sans-serif" font-size="42" text-anchor="middle">Virtual Agency Studio</text>
  <text x="600" y="1190" fill="#111827" font-family="Arial, sans-serif" font-size="28" text-anchor="middle">${provider}</text>
  <foreignObject x="180" y="1230" width="840" height="120">
    <div xmlns="http://www.w3.org/1999/xhtml" style="font: 28px Arial, sans-serif; color: #111827; text-align: center;">${title}</div>
  </foreignObject>
</svg>`;
}

function mimeTypeForAssetPath(path: string) {
  const normalized = path.toLowerCase();
  if (normalized.endsWith(".jpg") || normalized.endsWith(".jpeg")) return "image/jpeg";
  if (normalized.endsWith(".webp")) return "image/webp";
  if (normalized.endsWith(".gif")) return "image/gif";
  if (normalized.endsWith(".svg")) return "image/svg+xml";
  return "image/png";
}

async function materializeProviderAsset(config: ApiConfig, result: GenerateImageResult, prompt: string) {
  const metadata = result.metadata as Record<string, unknown>;
  const b64 = typeof metadata.b64_json === "string" ? metadata.b64_json : typeof metadata.b64Json === "string" ? metadata.b64Json : null;
  if (b64) {
    const mimeType = typeof metadata.mimeType === "string" ? metadata.mimeType : "image/png";
    const extension = mimeType.includes("jpeg") ? "jpg" : mimeType.includes("webp") ? "webp" : "png";
    return saveAssetFile(config, {
      buffer: Buffer.from(b64, "base64"),
      originalName: `generated-image.${extension}`,
      mimeType
    });
  }

  const possibleUrl = typeof metadata.url === "string" ? metadata.url : typeof metadata.imageUrl === "string" ? metadata.imageUrl : null;
  if (possibleUrl?.startsWith("http")) {
    const response = await fetch(possibleUrl);
    if (response.ok) {
      const buffer = Buffer.from(await response.arrayBuffer());
      return saveAssetFile(config, {
        buffer,
        originalName: basename(new URL(possibleUrl).pathname) || "generated-image.png",
        mimeType: response.headers.get("content-type") ?? "image/png"
      });
    }
  }

  if (result.filePath) {
    const absolutePath = isAbsolute(result.filePath) ? result.filePath : join(config.dataDir, result.filePath);
    if (existsSync(absolutePath)) {
      const buffer = readFileSync(absolutePath);
      return saveAssetFile(config, {
        buffer,
        originalName: basename(absolutePath),
        mimeType: mimeTypeForAssetPath(result.filePath)
      });
    }
    if (result.provider !== "mock-image-generation") {
      throw new Error(`Provider returned an image file path that the API cannot read: ${result.filePath}`);
    }
  }

  if (result.provider !== "mock-image-generation") {
    throw new Error(`${result.provider} did not return materializable image output.`);
  }

  return saveAssetFile(config, {
    buffer: Buffer.from(svgForPrompt(prompt, result.provider)),
    originalName: "mock-generated-image.svg",
    mimeType: "image/svg+xml"
  });
}

type MaterializedProviderAsset = Awaited<ReturnType<typeof materializeProviderAsset>> & {
  assetId: string;
  role: "raw" | "finished" | "output";
  nodeId: string | null;
  exif?: unknown;
  archival?: unknown;
};

async function materializeProviderAssets(
  config: ApiConfig,
  result: GenerateImageResult,
  prompt: string,
  profile: PhotographyProfileRecord | undefined,
  lineage: { narrativeAt?: string | null; characterId?: string | null; promptRecipeId?: string | null }
): Promise<MaterializedProviderAsset[]> {
  if (result.provider === "mock-image-generation") {
    return [{ ...(await materializeProviderAsset(config, result, prompt)), assetId: `asset_${randomUUID()}`, role: "output", nodeId: null }];
  }
  const providerOutputs = result.outputs ?? [];
  if (providerOutputs.length > 0) {
    return Promise.all(providerOutputs.map(async (output) => {
      const assetId = `asset_${randomUUID()}`;
      const originalBuffer = Buffer.from(output.b64Json, "base64");
      if (profile && output.role === "finished") {
        const archival = await createArchivalDerivative(originalBuffer, {
          profile,
          narrativeAt: lineage.narrativeAt,
          generatedAt: new Date().toISOString(),
          assetId,
          characterId: lineage.characterId,
          promptRecipeId: lineage.promptRecipeId
        });
        const stored = saveAssetFile(config, {
          buffer: archival.buffer,
          originalName: output.filename.replace(/\.[^.]+$/, ".jpg"),
          mimeType: archival.mimeType
        });
        return {
          ...stored,
          assetId,
          role: output.role,
          nodeId: output.nodeId,
          exif: archival.exif,
          archival: { simulation: archival.simulation, captureDate: archival.captureDate, digitizedDate: archival.digitizedDate }
        };
      }
      const stored = saveAssetFile(config, {
        buffer: originalBuffer,
        originalName: output.filename,
        mimeType: output.mimeType
      });
      return { ...stored, assetId, role: output.role, nodeId: output.nodeId };
    }));
  }

  const original = await materializeProviderAsset(config, result, prompt);
  if (!profile || !profile.finish.preserveRaw || !original.relativePath) {
    return [{ ...original, assetId: `asset_${randomUUID()}`, role: "output", nodeId: null }];
  }
  const rawAssetId = `asset_${randomUUID()}`;
  const finishedAssetId = `asset_${randomUUID()}`;
  const originalBuffer = readFileSync(join(config.dataDir, original.relativePath));
  const archival = await createArchivalDerivative(originalBuffer, {
    profile,
    narrativeAt: lineage.narrativeAt,
    generatedAt: new Date().toISOString(),
    assetId: finishedAssetId,
    characterId: lineage.characterId,
    promptRecipeId: lineage.promptRecipeId
  });
  const finished = saveAssetFile(config, {
    buffer: archival.buffer,
    originalName: `${original.originalName.replace(/\.[^.]+$/, "")}-finished.jpg`,
    mimeType: archival.mimeType
  });
  return [
    { ...original, assetId: rawAssetId, role: "raw", nodeId: null },
    {
      ...finished,
      assetId: finishedAssetId,
      role: "finished",
      nodeId: null,
      exif: archival.exif,
      archival: { simulation: archival.simulation, captureDate: archival.captureDate, digitizedDate: archival.digitizedDate }
    }
  ];
}

function providerResultForAudit(result: GenerateImageResult) {
  const metadata = { ...result.metadata };
  delete metadata.b64_json;
  delete metadata.b64Json;
  return {
    ...result,
    outputs: result.outputs?.map(({ b64Json: _b64Json, ...output }) => output),
    metadata
  };
}

interface NormalizedAnalysisInput {
  provider: string;
  score: number;
  summary: string;
  identityMatch: string;
  identityScore: number;
  qualityScore: number;
  storyFitScore: number;
  platformFit: string[];
  qualityIssues: string[];
  identityNotes: string;
  suggestedPromptFixes: string[];
  altText: string;
  recommendedAction: string;
  raw: unknown;
}

function normalizeAnalysisResult(
  result: AnalyzeImageResult,
  objective?: { identityScore: number; faceSimilarity: number | null; faceCount: number | null; gateStatus: string; evaluator?: unknown }
): NormalizedAnalysisInput & { faceSimilarity: number | null; faceCount: number | null; identityGateStatus: string } {
  const metadata = result.metadata as Record<string, unknown>;
  const providerIdentityScore = result.identityMatch <= 1 ? Math.round(result.identityMatch * 100) : Math.round(result.identityMatch);
  const identityScore = objective && objective.faceSimilarity !== null
    ? objective.identityScore
    : clampScore(metadata.identity_score ?? metadata.identityScore, clampScore(providerIdentityScore, 0));
  const qualityScore = clampScore(metadata.quality_score ?? metadata.qualityScore, result.qualityNotes.length > 1 ? 78 : 86);
  const storyFitScore = clampScore(metadata.story_fit_score ?? metadata.storyFitScore, 80);
  const qualityIssues = result.qualityNotes.length ? result.qualityNotes : ["No major quality issues detected."];
  const identityMatch = typeof metadata.identity_match === "string" ? metadata.identity_match : identityMatchFromScore(identityScore);
  const recommendedAction =
    typeof metadata.recommended_action === "string"
      ? metadata.recommended_action
      : identityScore >= 80 && qualityScore >= 75
        ? "approve_for_draft"
        : "revise_prompt";

  return {
    provider: result.provider,
    score: Math.round((identityScore + qualityScore + storyFitScore) / 3),
    summary: `${identityMatch} identity match, ${qualityScore}/100 quality, ${storyFitScore}/100 story fit.`,
    identityMatch,
    identityScore,
    qualityScore,
    storyFitScore,
    platformFit: result.platformFit,
    qualityIssues,
    identityNotes: typeof metadata.identity_notes === "string" ? metadata.identity_notes : qualityIssues.join(" "),
    suggestedPromptFixes: result.suggestedPromptFixes,
    altText: result.altText,
    recommendedAction,
    faceSimilarity: objective?.faceSimilarity ?? null,
    faceCount: objective?.faceCount ?? null,
    identityGateStatus: objective?.gateStatus ?? "needs_human_review",
    raw: { visualQa: result, identityEvaluator: objective?.evaluator ?? null }
  };
}

export async function generateImageFromPromptRecipe(
  db: AppDatabase,
  config: ApiConfig,
  runService: RunService,
  promptRecipeId: string,
  promptSuffix = "",
  routingInput: {
    providerOverride?: ProviderOverride;
    overrideReason?: string | null;
    contentTierOverride?: string | null;
    referenceImageId?: string | null;
    seed?: number;
    identityPackId?: string | null;
    loraModelId?: string | null;
    workflowId?: string | null;
  } = {}
) {
  const publicApiHost = config.publicApiHost;
  const recipe = getPromptRecipe(db, promptRecipeId);
  if (!recipe) {
    throw new Error(`Prompt recipe not found: ${promptRecipeId}`);
  }
  const recipeLineage = recipe.recipe && typeof recipe.recipe === "object"
    ? ((recipe.recipe as Record<string, unknown>).lineage as Record<string, unknown> | undefined)
    : undefined;
  const photographyProfile = recipe.photography_profile_id
    ? getPhotographyProfile(db, recipe.photography_profile_id)
    : getDefaultPhotographyProfile(db);
  const prompt = `${recipe.final_prompt ?? JSON.stringify(recipe.recipe)}${promptSuffix}`;
  const negativePrompt = recipe.negative_prompt ?? undefined;
  const settings = getProviderSettings(db, config);
  const route = routeForPrompt({
    prompt,
    providerOverride: routingInput.providerOverride ?? "auto",
    overrideReason: routingInput.overrideReason,
    contentTierOverride: routingInput.contentTierOverride,
    providerAvailability: settings.mockProviders
      ? undefined
      : {
          openai: settings.hasOpenaiApiKey,
          "comfyui-cloud": settings.comfyuiCloudReady,
          hermes: settings.hasHermesApiKey,
          wavespeed: settings.hasWavespeedApiKey,
          mock: settings.mockProviders
        }
  });
  const run = runService.createRun({ characterId: recipe.character_id, type: "image_generation", title: "Image Generation" });
  const currentRun = () => getRun(db, run.id) ?? run;
  runService.updateRunStatus(run.id, "running");
  const allReferences = listReferenceImages(db, recipe.character_id);
  const approvedReferences = allReferences.filter((image) => image.status === "approved");
  const activeIdentityPack = getActiveIdentityPack(db, recipe.character_id);
  const identityPack = routingInput.identityPackId ? getIdentityPack(db, routingInput.identityPackId) : activeIdentityPack;
  if (identityPack && identityPack.character_id !== recipe.character_id) throw new Error("Identity pack does not belong to the prompt character");
  const activeLora = getActiveLoraModel(db, recipe.character_id);
  const selectedLora = routingInput.loraModelId ? getLoraModel(db, routingInput.loraModelId) : activeLora;
  if (selectedLora && String(selectedLora.character_id) !== recipe.character_id) throw new Error("LoRA model does not belong to the prompt character");
  if (routingInput.loraModelId && (!identityPack || String(selectedLora?.identity_pack_id) !== identityPack.id)) {
    throw new Error("QA LoRA override must match the requested Identity Pack");
  }
  const enforcementMode = getSetting(db, "identityEnforcementMode") ?? "shadow";
  const packFacePrimary = identityPack?.references?.find((image) => image.status === "approved" && image.role === "face_primary" && image.is_primary === 1) ?? null;
  const legacyOrigin = allReferences.find((image) => image.role === "legacy_origin" && image.status === "approved") ?? null;
  const profileReferenceImage = packFacePrimary ?? legacyOrigin;
  const requestedReferenceImageId = routingInput.referenceImageId?.trim();
  const selectedReference = profileReferenceImage;
  const comfyReferenceImage = profileReferenceImage;
  if (requestedReferenceImageId && requestedReferenceImageId !== profileReferenceImage?.id) {
    runService.appendRunEvent(
      run.id,
      "routing.profile_reference_warning",
      "Reference image request ignored in favor of character profile source-of-truth.",
      {
        requestedReferenceImageId,
        selectedReferenceImageId: profileReferenceImage?.id ?? null,
        characterId: recipe.character_id
      }
    );
  }
  if (routingInput.workflowId && !routingInput.loraModelId) {
    throw new Error("A Comfy workflow QA override requires an explicit LoRA model override");
  }
  const workflowOverride = routingInput.workflowId ? getComfyWorkflow(db, routingInput.workflowId) : undefined;
  if (routingInput.workflowId && !workflowOverride) {
    throw new Error(`Comfy workflow not found: ${routingInput.workflowId}`);
  }
  if (workflowOverride && (workflowOverride.identity_method !== "lora_flux2" || workflowOverride.base_model_family !== "flux2")) {
    throw new Error("QA workflow override must be a native FLUX.2 LoRA identity workflow");
  }
  const photographyWorkflow = photographyProfile?.comfyWorkflowId
    ? getComfyWorkflow(db, photographyProfile.comfyWorkflowId)
    : undefined;
  if (route.providers.includes("comfyui-cloud") && photographyProfile?.comfyWorkflowId && (!photographyWorkflow || photographyWorkflow.status !== "active" || photographyWorkflow.validation_error)) {
    throw new Error(`Photography Profile workflow is not active and ready: ${photographyProfile.comfyWorkflowId}`);
  }
  const activeComfyWorkflow = applyPhotographyFinishToWorkflow(
    workflowOverride ?? photographyWorkflow ?? getActiveComfyWorkflow(db, route.tier),
    photographyProfile
  );
  const workflowIdentityMethod = String((activeComfyWorkflow as unknown as Record<string, unknown> | null)?.identity_method ?? "");
  const hasLoraIdentity = workflowIdentityMethod === "lora_flux2" && Boolean(selectedLora);
  const requiresComfyIdentityReference = route.providers.includes("comfyui-cloud") && Boolean(activeComfyWorkflow?.reference_image_node);
  const identityReferenceImage = requiresComfyIdentityReference ? comfyReferenceImage : hasLoraIdentity ? null : selectedReference;
  const strictIdentityPromptAppend =
    "IDENTITY LOCK: preserve the same person in this scene using the approved reference image as the face anchor. Keep bone structure, eye shape, nose shape, mouth shape, jawline, and complexion continuity as the same person. Do not reinterpret facial identity.";
  const strictIdentityNegativeAppend =
    "different person, changed identity, wrong face, identity swap, face mismatch, incorrect face, non-matching identity";
  const referenceImages = identityReferenceImage
    ? [
        {
          id: identityReferenceImage.id,
          path: join(config.dataDir, identityReferenceImage.file_path),
          originalName: identityReferenceImage.original_name,
          mimeType: identityReferenceImage.mime_type
        }
      ]
    : [];
  const workflowHash = activeComfyWorkflow
    ? createHash("sha256").update(JSON.stringify(activeComfyWorkflow.workflow)).digest("hex")
    : null;
  const seed = Number.isInteger(routingInput.seed) ? Number(routingInput.seed) : Math.floor(Math.random() * 1_000_000_000);
  const generationManifest = {
    identityPackId: identityPack?.id ?? null,
    identityPackVersion: identityPack?.version ?? null,
    enforcementMode,
    referenceImages: referenceImages.map((image) => ({ id: image.id, sha256: identityReferenceImage?.sha256 ?? null, role: identityReferenceImage?.role ?? null })),
    workflow: activeComfyWorkflow ? {
      id: activeComfyWorkflow.id,
      version: Number((activeComfyWorkflow as unknown as Record<string, unknown>).version ?? 1),
      sha256: workflowHash,
      identityMethod: (activeComfyWorkflow as unknown as Record<string, unknown>).identity_method ?? null,
      baseModelFamily: (activeComfyWorkflow as unknown as Record<string, unknown>).base_model_family ?? null
    } : null,
    lora: selectedLora ? {
      id: String(selectedLora.id),
      modelName: String(selectedLora.comfy_model_name),
      sha256: String(selectedLora.sha256),
      strength: Number(selectedLora.strength),
      triggerToken: String(selectedLora.trigger_token),
      qaOverride: Boolean(routingInput.loraModelId)
    } : null,
    seed,
    promptRecipeId,
    promptLineage: {
      contentBriefId: recipe.content_brief_id,
      constitutionVersionId: recipe.constitution_version_id,
      appearanceProfileId: recipe.appearance_profile_id,
      experienceSceneId: recipe.experience_scene_id,
      emotionSnapshotId: recipe.emotion_snapshot_id,
      compilerVersion: recipe.compiler_version,
      recipe: (recipe.recipe as Record<string, unknown>)?.lineage ?? null
    },
    photography: photographyProfile ? {
      profileId: photographyProfile.id,
      profileVersion: photographyProfile.version,
      profileSlug: photographyProfile.slug,
      capture: photographyProfile.capture,
      finish: photographyProfile.finish,
      exif: photographyProfile.exif,
      simulatedCamera: true,
      workflowId: activeComfyWorkflow?.id ?? photographyProfile.comfyWorkflowId
    } : null,
    bodyReviewOnly: /full[ -]?body|standing|head to toe/i.test(prompt) && !selectedLora
  };
  const loraIdentityPromptAppend = selectedLora
    ? `IDENTITY LORA: ${String(selectedLora.trigger_token)}. Preserve this trained character identity exactly; vary only the approved scene, expression, pose, and wardrobe.`
    : "";
  const request = {
    prompt: [prompt, requiresComfyIdentityReference ? strictIdentityPromptAppend : "", loraIdentityPromptAppend].filter(Boolean).join("\n\n"),
    negativePrompt: requiresComfyIdentityReference
      ? [negativePrompt, strictIdentityNegativeAppend].filter(Boolean).join(", ")
      : negativePrompt,
    characterId: recipe.character_id,
    referenceImageSource: "character_profile",
    referenceImageUrl: identityReferenceImage
      ? `http://${publicApiHost}:${config.port}/api/characters/${recipe.character_id}/reference-images/${identityReferenceImage.id}/file`
      : undefined,
    referenceImageIds: referenceImages.map((image) => image.id),
    referenceImages,
    seed,
    generationManifest
  };
  runService.appendRunEvent(run.id, "routing.classified", `Image generation routed as ${route.tier}.`, {
    tier: route.tier,
    routeReason: route.routeReason,
    providers: route.providers,
    promptRecipeId,
    referenceImageId: requestedReferenceImageId ?? null,
    referenceImageSource: "character_profile",
    referenceImageUrl: request.referenceImageUrl,
    selectedReferenceImageId: selectedReference?.id ?? null,
    approvedReferenceCount: approvedReferences.length,
    comfyReferenceImageId: comfyReferenceImage?.id ?? null,
    referenceImageIds: request.referenceImageIds
  });
  if (routingInput.loraModelId) {
    runService.appendRunEvent(run.id, "identity.qa_override", "Registered LoRA selected for a fail-closed identity QA run.", {
      identityPackId: identityPack?.id ?? null,
      loraModelId: String(selectedLora?.id ?? ""),
      workflowId: activeComfyWorkflow?.id ?? null,
      workflowOverride: Boolean(workflowOverride)
    });
  }
  if (!identityPack) {
    runService.appendRunEvent(run.id, "review.required", "No active calibrated Identity Pack. Generation is running in shadow mode and cannot become publishable.", {
      gate: "identity_pack",
      enforcementMode,
      legacyReferenceImageId: legacyOrigin?.id ?? null
    });
    if (enforcementMode === "enforced") {
      runService.updateRunStatus(run.id, "needs_review");
      return { run: currentRun(), error: "An active calibrated Identity Pack is required for character generation." };
    }
  }
  if (route.overrideApplied) {
    runService.appendRunEvent(run.id, "routing.override_applied", "Operator provider override applied.", {
      providerOverride: routingInput.providerOverride,
      overrideReason: routingInput.overrideReason
    });
  }
  if (route.blocked) {
    runService.appendRunEvent(run.id, "routing.blocked", route.routeReason, { tier: route.tier, promptRecipeId });
    runService.appendRunEvent(run.id, "review.required", "Image generation blocked for human routing review.", { gate: "provider_routing", tier: route.tier });
    runService.updateRunStatus(run.id, "needs_review");
    return { run: currentRun(), error: route.routeReason };
  }
  if (route.providers.includes("comfyui-cloud") && workflowIdentityMethod === "lora_flux2" && !selectedLora) {
    const message = "The active FLUX.2 identity workflow requires an active character LoRA or an explicit QA LoRA override.";
    runService.appendRunEvent(run.id, "routing.blocked", message, { gate: "character_lora", workflowId: activeComfyWorkflow?.id ?? null });
    runService.updateRunStatus(run.id, "needs_review");
    return { run: currentRun(), error: message };
  }
  if (requiresComfyIdentityReference && referenceImages.length === 0) {
    const message = "ComfyUI identity workflow requires an approved character reference image.";
    runService.appendRunEvent(run.id, "review.required", message, {
      gate: "identity_reference",
      characterId: recipe.character_id,
      workflowId: activeComfyWorkflow?.id ?? null
    });
    runService.updateRunStatus(run.id, "needs_review");
    return { run: currentRun(), error: message };
  }

  function providerForRoute(providerName: ProviderOverride): ImageGenerationProvider {
    if (settings.mockProviders || providerName === "mock") return getImageGenerationProvider(settings, db, config);
    if (providerName === "openai") return getOpenAIImageGenerationProvider(settings, db, config);
    if (providerName === "comfyui-cloud") return getComfyImageGenerationProvider(settings, db, config, route.tier, activeComfyWorkflow);
    const nextSettings = { ...settings, defaultImageGenerationProvider: providerName };
    return getImageGenerationProvider(nextSettings, db, config);
  }

  let lastError: string | null = null;
  for (let index = 0; index < route.providers.length; index += 1) {
    const routeProvider = route.providers[index];
    const provider = providerForRoute(routeProvider);
    const identityCapabilityReady = hasLoraIdentity
      ? provider.capabilities.supportsCharacterLoRA
      : provider.capabilities.supportsIdentityReference;
    if ((identityPack || enforcementMode === "enforced") && !identityCapabilityReady) {
      const message = hasLoraIdentity
        ? `${provider.name} cannot apply the selected character LoRA and is blocked for character production.`
        : `${provider.name} cannot receive an identity reference and is blocked for character production.`;
      runService.appendRunEvent(run.id, "routing.blocked", message, { provider: provider.name, gate: "identity_capability" });
      runService.updateRunStatus(run.id, "needs_review");
      return { run: currentRun(), error: message };
    }
    const job = insertProviderJob(db, {
      runId: run.id,
      provider: provider.name,
      status: "submitted",
      request,
      attemptIndex: index + 1,
      routeTier: route.tier,
      routeReason: route.routeReason,
      fallbackReason: index > 0 ? lastError : null
    });
    runService.appendRunEvent(run.id, "provider.requested", `Requested image generation from ${provider.name}.`, {
      provider: provider.name,
      providerJobId: job.id,
      promptRecipeId,
      attemptIndex: index + 1,
      routeTier: route.tier
    });
    try {
      const result = await provider.generateImage(request);
      const storedOutputs = await materializeProviderAssets(config, result, prompt, photographyProfile, {
        narrativeAt: typeof recipeLineage?.narrativeAt === "string" ? recipeLineage.narrativeAt : null,
        characterId: recipe.character_id,
        promptRecipeId
      });
      storedOutputs.sort((left, right) => (left.role === "raw" ? -1 : right.role === "raw" ? 1 : 0));
      const assets: AssetSummary[] = [];
      let rawAsset: AssetSummary | undefined;
      for (const stored of storedOutputs) {
        const isFinished = stored.role === "finished";
        const isPreservedRaw = stored.role === "raw" && storedOutputs.some((item) => item.role === "finished");
        const created = insertAsset(db, {
          id: stored.assetId,
          characterId: recipe.character_id,
          runId: run.id,
          promptRecipeId,
          filePath: stored.relativePath,
          kind: isFinished ? "finished_image" : "generated_image",
          status: isFinished ? "candidate" : isPreservedRaw ? "archived" : "raw_generation",
          provider: result.provider,
          originalPrompt: prompt,
          negativePrompt,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          identityPackId: identityPack?.id ?? null,
          identityGateStatus: identityPack ? "not_evaluated" : "legacy_unverified",
          parentAssetId: isFinished ? rawAsset?.id ?? null : null,
          derivativeRole: stored.role,
          photographyProfileId: photographyProfile?.id ?? null,
          exif: stored.exif ?? {},
          generationManifest: { ...generationManifest, output: { nodeId: stored.nodeId, role: stored.role, originalName: stored.originalName } },
          metadata: {
            providerResult: providerResultForAudit(result),
            originalName: stored.originalName,
            archival: stored.archival ?? null
          }
        });
        if (stored.role === "raw" || (!rawAsset && stored.role !== "finished")) rawAsset = created;
        assets.push(created);
      }
      const asset = assets.find((item) => item.derivative_role === "finished") ?? assets[0];
      if (!asset) throw new Error(`${result.provider} did not produce a stored image asset.`);
      const lifeScene = db.prepare("select experience_scene_id from prompt_recipes where id = ?").get(promptRecipeId) as { experience_scene_id?: string | null } | undefined;
      if (lifeScene?.experience_scene_id) {
        attachSceneAsset(db, lifeScene.experience_scene_id, asset.id, "candidate");
        if (rawAsset && rawAsset.id !== asset.id) attachSceneAsset(db, lifeScene.experience_scene_id, rawAsset.id, "source");
        runService.appendRunEvent(run.id, "automation.decision", "Generated asset linked to its Life Experience scene.", {
          sceneId: lifeScene.experience_scene_id,
          assetId: asset.id,
          rawAssetId: rawAsset?.id ?? null,
          photographyProfileId: photographyProfile?.id ?? null
        });
      }
      const updatedJob = updateProviderJob(db, job.id, { status: result.status, response: providerResultForAudit(result), externalId: result.assetId ?? asset.id });
      runService.appendRunEvent(run.id, "provider.completed", `${provider.name} completed image generation.`, {
        providerJobId: updatedJob.id,
        assetId: asset.id,
        assetIds: assets.map((item) => item.id)
      });
      runService.appendRunEvent(run.id, "image.generated", "Raw capture and branded derivative stored locally.", {
        assetId: asset.id,
        assetIds: assets.map((item) => item.id),
        filePath: asset.file_path,
        photographyProfileId: photographyProfile?.id ?? null,
        exifCameraSimulation: Boolean(photographyProfile)
      });
      runService.attachRunArtifact(run.id, "generated_image", "Generated Image Assets", {
        primaryAssetId: asset.id,
        assets: assets.map((item) => ({ id: item.id, role: item.derivative_role, filePath: item.file_path })),
        photographyProfileId: photographyProfile?.id ?? null
      });
      if (route.requiresReview) {
        runService.appendRunEvent(run.id, "review.required", "Generated image requires human review for routed content tier.", {
          tier: route.tier,
          assetId: asset.id
        });
        runService.updateRunStatus(run.id, "needs_review");
      } else {
        runService.completeRun(run.id, "Image generation completed.");
      }
      return { run: currentRun(), asset, assets, providerJob: updatedJob };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Image generation failed";
      const updatedJob = updateProviderJob(db, job.id, { status: "failed", response: { error: message } });
      const fallback = index < route.providers.length - 1 ? fallbackReason(error) : null;
      lastError = message;
      if (fallback) {
        runService.appendRunEvent(run.id, "provider.fallback", `Falling back after ${provider.name}: ${fallback}`, {
          providerJobId: updatedJob.id,
          provider: provider.name,
          fallbackReason: fallback,
          nextProvider: route.providers[index + 1]
        });
        continue;
      }
      runService.appendRunEvent(run.id, "provider.failed", message, { providerJobId: updatedJob.id, provider: provider.name });
      runService.failRun(run.id, message);
      return { run: currentRun(), providerJob: updatedJob, error: message };
    }
  }
  runService.failRun(run.id, lastError ?? "No image provider was available.");
  return { run: currentRun(), error: lastError ?? "No image provider was available." };
}

export async function analyzeImageAsset(db: AppDatabase, config: ApiConfig, runService: RunService, assetId: string) {
  const asset = getAsset(db, assetId);
  if (!asset) {
    throw new Error(`Asset not found: ${assetId}`);
  }
  const settings = getProviderSettings(db, config);
  const provider = getImageAnalysisProvider(settings, db, config);
  const activeIdentityPack = asset.character_id ? getActiveIdentityPack(db, asset.character_id) : undefined;
  const evaluatedPack = asset.identity_pack_id ? getIdentityPack(db, asset.identity_pack_id) : activeIdentityPack;
  const facePrimary = evaluatedPack?.references?.find((reference) => reference.status === "approved" && reference.role === "face_primary" && reference.is_primary === 1)
    ?? evaluatedPack?.references?.find((reference) => reference.status === "approved" && reference.role === "legacy_origin");
  const run = runService.createRun({ characterId: asset.character_id, type: "image_analysis", title: "Image Analysis" });
  runService.updateRunStatus(run.id, "running");
  runService.appendRunEvent(run.id, "provider.requested", `Requested image analysis from ${provider.name}.`, { provider: provider.name, assetId });
  const request = {
    assetId,
    imagePath: asset.file_path ? join(config.dataDir, asset.file_path) : undefined,
    prompt: asset.original_prompt ?? undefined,
    referenceImages: facePrimary ? [{ path: join(config.dataDir, facePrimary.file_path), label: "active face primary" }] : []
  };
  const job = insertProviderJob(db, { runId: run.id, provider: provider.name, status: "submitted", request });

  try {
    const result = await provider.analyzeImage(request);
    let objective: { identityScore: number; faceSimilarity: number | null; faceCount: number | null; gateStatus: string; evaluator?: unknown } | undefined;
    if (evaluatedPack && facePrimary && asset.file_path) {
      const evaluated = await evaluateIdentity(
        config.identityEvaluatorUrl,
        join(config.dataDir, facePrimary.file_path),
        join(config.dataDir, asset.file_path)
      );
      const threshold = evaluatedPack.face_threshold;
      const gateStatus = !evaluated.available || evaluated.similarity === null || threshold === null
        ? "needs_human_review"
        : evaluated.faceCount !== 1 || evaluated.similarity < threshold
          ? "failed_face"
          : "passed";
      objective = {
        identityScore: evaluated.similarity === null ? 0 : clampScore(Math.max(0, evaluated.similarity) * 100, 0),
        faceSimilarity: evaluated.similarity,
        faceCount: evaluated.faceCount,
        gateStatus,
        evaluator: { model: evaluated.model, models: evaluated.models, available: evaluated.available, error: evaluated.error ?? null }
      };
      runService.appendRunEvent(run.id, "image.analyzed", `Objective identity gate: ${gateStatus}.`, {
        assetId,
        faceSimilarity: evaluated.similarity,
        faceCount: evaluated.faceCount,
        threshold,
        evaluatorAvailable: evaluated.available,
        evaluatorModel: evaluated.model,
        evaluatorError: evaluated.error ?? null
      });
    } else {
      objective = {
        identityScore: 0,
        faceSimilarity: null,
        faceCount: null,
        gateStatus: asset.identity_gate_status === "legacy_unverified" ? "legacy_unverified" : "needs_human_review"
      };
    }
    const normalized = normalizeAnalysisResult(result, objective);
    if (normalized.identityGateStatus === "passed" && normalized.qualityScore < 75) {
      normalized.identityGateStatus = "failed_quality";
    }
    const analysis = insertAssetAnalysis(db, { assetId, ...normalized });
    updateAssetStatus(db, assetId, asset.status === "raw_generation" ? "candidate" : asset.status);
    const updatedAsset = updateAssetIdentityGate(db, assetId, normalized.identityGateStatus);
    const updatedJob = updateProviderJob(db, job.id, { status: result.status, response: result });
    runService.appendRunEvent(run.id, "provider.completed", `${provider.name} completed image analysis.`, { providerJobId: updatedJob.id, assetId });
    runService.appendRunEvent(run.id, "image.analyzed", "Image analysis stored for review.", {
      assetId,
      analysisId: analysis.id,
      identityScore: analysis.identity_score,
      identityGateStatus: analysis.identity_gate_status,
      faceSimilarity: analysis.face_similarity
    });
    runService.attachRunArtifact(run.id, "image_analysis", "Image Analysis", { assetId, analysis });
    runService.completeRun(run.id, "Image analysis completed.");
    return { run, asset: updatedAsset, analysis, providerJob: updatedJob };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Image analysis failed";
    const updatedJob = updateProviderJob(db, job.id, { status: "failed", response: { error: message } });
    runService.appendRunEvent(run.id, "provider.failed", message, { providerJobId: updatedJob.id, provider: provider.name });
    runService.failRun(run.id, message);
    return { run, asset, providerJob: updatedJob, error: message };
  }
}

export function reviewAsset(db: AppDatabase, runService: RunService, assetId: string, status: string, reason?: string) {
  if (!assetStates.has(status)) {
    throw new Error(`Unsupported asset status: ${status}`);
  }
  const enforcementMode = getSetting(db, "identityEnforcementMode") ?? "shadow";
  if (enforcementMode === "enforced" && ["approved_reference", "approved_post_asset", "published"].includes(status)) {
    const current = getAsset(db, assetId);
    if (!current || current.identity_gate_status !== "passed") {
      throw new Error("Asset must pass the active Identity Pack gate before approval or publishing.");
    }
    const manifest = current.generation_manifest as Record<string, unknown>;
    if (manifest.bodyReviewOnly === true) {
      updateAssetIdentityGate(db, assetId, "failed_body_review");
      throw new Error("Full-body assets require an active accepted character LoRA before approval.");
    }
  }
  const asset = updateAssetStatus(db, assetId, status, { reviewReason: reason ?? null, reviewedAt: new Date().toISOString() });
  if (asset.run_id) {
    runService.recordRunDecision(asset.run_id, `asset.${status}`, reason ?? "Manual asset review action.");
    runService.appendRunEvent(asset.run_id, status.startsWith("rejected") ? "human.rejected" : "human.approved", `Asset marked ${status}.`, { assetId, status, reason });
  }
  return { asset, analyses: listAssetAnalyses(db, assetId) };
}

export async function regenerateAssetFromFixes(db: AppDatabase, config: ApiConfig, runService: RunService, assetId: string) {
  const asset = getAsset(db, assetId);
  if (!asset?.prompt_recipe_id) {
    throw new Error("Asset does not have prompt recipe lineage for regeneration.");
  }
  const latest = asset.latestAnalysis;
  const suffix = latest?.suggested_prompt_fixes.length ? `\n\nSUGGESTED FIXES\n${latest.suggested_prompt_fixes.join("\n")}` : "";
  return generateImageFromPromptRecipe(db, config, runService, asset.prompt_recipe_id, suffix);
}
