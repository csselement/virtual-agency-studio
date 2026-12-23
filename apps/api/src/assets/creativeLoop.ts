import { captureEstimate, isCaptureModel, type CaptureModel } from "@virtual-agency/shared";
import { obliquePortrait, directions,singleMug,detailCrops,gazeCrops,edgeCrops,mugOrientation } from "../providers/direction";
import type { Direction } from "@virtual-agency/providers";
import sharp from "sharp";
import { eligibleForPost } from "./approval";
import { existsSync, readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { basename, isAbsolute, join } from "node:path";
import type { GenerateImageResult, ImageGenerationProvider } from "@virtual-agency/providers";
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
import { evaluateIdentity, detectPalms } from "../identity/identityEvaluator";
import { calibrationAnchor, getPreviewIdentityPack, getActiveIdentityPack, getActiveLoraModel, getIdentityPack, getLoraModel } from "../identity/identityPacks";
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
import { frameFor, photoPrompt, referencePhoto, resolveContinuity, type Continuity } from "../providers/referencePhoto";
import { saveAssetFile } from "../storage";

// The provider receives this sheet only for review. Keep the original shot for
// face measurement, dimensions, downloads and all subsequent production steps.
export async function objectComparison(shotPath:string | Buffer, propPath:string | Buffer) {
  const [shot,prop] = await Promise.all([
    sharp(shotPath).rotate().resize(960,1120,{fit:"inside",withoutEnlargement:true}).png().toBuffer({resolveWithObject:true}),
    sharp(propPath).rotate().resize(448,640,{fit:"inside"}).png().toBuffer({resolveWithObject:true})
  ]);
  const height = Math.max(shot.info.height,prop.info.height);
  return sharp({create:{width:shot.info.width+prop.info.width+16,height,channels:3,background:"#272727"}})
    .composite([
      {input:shot.data,left:0,top:Math.floor((height-shot.info.height)/2)},
      {input:prop.data,left:shot.info.width+16,top:Math.floor((height-prop.info.height)/2)}
    ]).png().toBuffer();
}

async function libraryComparison(shotPath:string, paths:string[]) {
  const background="#272727";
  const shot=await sharp(shotPath).rotate().resize(960,1120,{fit:"inside"}).png().toBuffer({resolveWithObject:true});
  const height=Math.max(shot.info.height,paths.length*280);
  const row=Math.floor(height/paths.length);
  const panels=await Promise.all(paths.map(async(path,i)=>({
    input:await sharp(path).rotate().resize(420,row-12,{fit:"contain",background}).png().toBuffer(),
    top:i*row+6,left:shot.info.width+16
  })));
  return sharp({create:{width:shot.info.width+436,height,channels:3,background}})
    .composite([{input:shot.data,left:0,top:Math.floor((height-shot.info.height)/2)},...panels]).png().toBuffer();
}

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
    capture?: {
      model: CaptureModel;
      bookingRunId?: string;
      retryOf?: string;
      reason?: string;
      expectedInput?: string;
    };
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
  const enforcementMode = getSetting(db, "identityEnforcementMode") ?? "shadow";
  const preview = enforcementMode === "shadow" && !activeIdentityPack && !routingInput.identityPackId
    ? getPreviewIdentityPack(db, recipe.character_id) : undefined;
  const identityPack = routingInput.identityPackId ? getIdentityPack(db, routingInput.identityPackId) : activeIdentityPack ?? preview;
  if (identityPack && identityPack.character_id !== recipe.character_id) throw new Error("Identity pack does not belong to the prompt character");
  const activeLora = getActiveLoraModel(db, recipe.character_id);
  const selectedLora = routingInput.loraModelId ? getLoraModel(db, routingInput.loraModelId) : activeLora;
  if (selectedLora && String(selectedLora.character_id) !== recipe.character_id) throw new Error("LoRA model does not belong to the prompt character");
  if (routingInput.loraModelId && (!identityPack || String(selectedLora?.identity_pack_id) !== identityPack.id)) {
    throw new Error("QA LoRA override must match the requested Identity Pack");
  }

  const packFacePrimary = identityPack?.references?.find((image) => image.status === "approved" && image.role === "face_primary" && image.is_primary === 1) ?? null;
  const legacyOrigin = allReferences.find((image) => image.role === "legacy_origin" && image.status === "approved") ?? null;
  const profileReferenceImage = preview ? calibrationAnchor(preview) : packFacePrimary ?? legacyOrigin;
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
  const configured = workflowOverride ?? photographyWorkflow ?? getActiveComfyWorkflow(db, route.tier);
  const frame = frameFor(recipe.recipe);
  const nativeReference = settings.comfyuiCloudBaseUrl.replace(/\/$/,"") === "https://cloud.comfy.org" &&
    !settings.mockProviders && route.providers[0] === "comfyui-cloud" &&
    configured?.id === "comfy_workflow_faceid_instantid_sfw" && !routingInput.loraModelId;
  const saved = (recipe.recipe as {generationSettings?:{captureModel?:unknown}})?.generationSettings?.captureModel;
  const selection = routingInput.capture ?? (!recipe.experience_scene_id && !routingInput.loraModelId &&
    !routingInput.providerOverride && isCaptureModel(saved) ? {model:saved} : undefined);
  if (selection && (!nativeReference || recipe.experience_scene_id ||
      settings.comfyuiCloudGenerationPath !== "/api/prompt" || route.blocked)) {
    const error = "This booking requires the standard Comfy Cloud reference workflow.";
    runService.failRun(run.id,error);
    return {run:currentRun(),error};
  }
  let resolved:ReturnType<typeof resolveContinuity>;
  try {
    resolved = resolveContinuity(recipe.recipe,allReferences);
    if (nativeReference && (selection?.model ?? "klein") === "klein" && resolved.length > 3) {
      throw Error("Klein fits three items plus the portrait. Choose another model or remove an item.");
    }
    if (resolved.length && (!nativeReference || !profileReferenceImage || recipe.experience_scene_id)) {
      throw Error("Library references require a portrait and a supported reference photography setup.");
    }
  } catch(e) {
    const error = (e as Error).message;
    runService.failRun(run.id,error);
    return {run:currentRun(),error};
  }
  const continuity=resolved.map(r=>r.entry);
  const activeComfyWorkflow = applyPhotographyFinishToWorkflow(
    nativeReference && configured ? referencePhoto(configured, frame, continuity.map(e=>e.category), !recipe.experience_scene_id && obliquePortrait(recipe.recipe,promptSuffix), selection?.model) : configured,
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
  const inputs = identityReferenceImage ? [identityReferenceImage,...resolved.map(r=>r.image)] : [];
  const referenceImages = inputs.map(r=>({
    id:r.id,path:join(config.dataDir,r.file_path),originalName:r.original_name,mimeType:r.mime_type
  }));
  const workflowHash = activeComfyWorkflow
    ? createHash("sha256").update(JSON.stringify(activeComfyWorkflow.workflow)).digest("hex")
    : null;
  const seed = Number.isInteger(routingInput.seed) ? Number(routingInput.seed) : Math.floor(Math.random() * 1_000_000_000);
  const capture = photographyProfile?.capture;
  const direction = [photographyProfile?.positivePrompt, capture?.focusBehavior, capture?.lightingStyle, capture?.colorIntent].filter(Boolean).join(" ");
  const prop=continuity.find(e=>e.category==="prop");
  const shotDirection=nativeReference && !recipe.experience_scene_id ? directions(recipe.recipe,prop?.description,promptSuffix) : undefined;
  const propRef=referenceImages.find(r=>r.id===prop?.id);
  const oriented=propRef && prop && shotDirection?.handleSide ?
    await mugOrientation(propRef.path,prop.description,shotDirection.handleSide).catch(()=>undefined):undefined;
  const loraIdentityPromptAppend = selectedLora
    ? `IDENTITY LORA: ${String(selectedLora.trigger_token)}. Preserve this trained character identity exactly; vary only the approved scene, expression, pose, and wardrobe.`
    : "";
  const renderedPrompt = nativeReference && !recipe.experience_scene_id
    ? photoPrompt(recipe.recipe, direction, prompt, promptSuffix, continuity)
    : [prompt, requiresComfyIdentityReference ? strictIdentityPromptAppend : "", loraIdentityPromptAppend].filter(Boolean).join("\n\n");
  const inputHash = createHash("sha256").update(JSON.stringify([renderedPrompt, frame,
    identityPack?.id, identityPack?.version, inputs.map(r=>[r.id,r.sha256]),shotDirection])).digest("hex");
  if (selection?.expectedInput && inputHash !== selection.expectedInput) {
    const error = "Booking inputs changed during verification. Reopen the booking to check the references.";
    runService.failRun(run.id,error);
    return {run:currentRun(),error};
  }
  const generationManifest = {
    booking: selection ? {
      model: selection.model, runId: selection.bookingRunId, retryOf: selection.retryOf,
      reason: selection.reason, inputHash, estimateUsd: captureEstimate(selection.model,continuity.length,frame.aspectRatio==="9:16"),
    } : undefined,
    frame: nativeReference ? frame : null,
    previewOnly: !identityPack || identityPack.status !== "active",
    configuredWorkflowId: configured?.id,
    identityPackId: identityPack?.id ?? null,
    identityPackVersion: identityPack?.version ?? null,
    enforcementMode,
    faceThreshold: identityPack?.face_threshold ?? null,
    direction:shotDirection,
    propConditioning:oriented?{source:prop?.id,orientation:oriented.current,transform:"horizontal_flip",sha256:createHash("sha256").update(oriented.pixels).digest("hex")}:undefined,
    continuity,
    prop:continuity.find(e=>e.category==="prop"),
    referenceImages: inputs.map(({id,sha256,role}) => ({ id,sha256,role })),
    workflow: activeComfyWorkflow ? {
      id: activeComfyWorkflow.id,
      version: Number((activeComfyWorkflow as unknown as Record<string, unknown>).version ?? 1),
      sha256: workflowHash,
      identityMethod: (activeComfyWorkflow as unknown as Record<string, unknown>).identity_method ?? null,
      baseModelFamily: (activeComfyWorkflow as unknown as Record<string, unknown>).base_model_family ?? null
    } : null,
    lora: hasLoraIdentity && selectedLora ? {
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
      name: photographyProfile.name,
      profileId: photographyProfile.id,
      profileVersion: photographyProfile.version,
      profileSlug: photographyProfile.slug,
      capture: photographyProfile.capture,
      finish: photographyProfile.finish,
      exif: photographyProfile.exif,
      simulatedCamera: true,
      workflowId: activeComfyWorkflow?.id ?? photographyProfile.comfyWorkflowId
    } : null,
    bodyReviewOnly: /full[ -]?body|standing|head to toe/i.test(prompt) && !hasLoraIdentity
  };
  const request = {
    prompt: renderedPrompt,
    negativePrompt: requiresComfyIdentityReference
      ? [negativePrompt, strictIdentityNegativeAppend].filter(Boolean).join(", ")
      : negativePrompt,
    characterId: recipe.character_id,
    referenceImageSource: "character_profile",
    referenceImageUrl: identityReferenceImage
      ? `http://${publicApiHost}:${config.port}/api/characters/${recipe.character_id}/reference-images/${identityReferenceImage.id}/file`
      : undefined,
    referenceImageIds: referenceImages.map((image) => image.id),
    // Keep ephemeral conditioning bytes out of job records. The original
    // reference and its hash remain the basis for every verification.
    referenceImages:referenceImages.map(ref=>oriented && ref===propRef ?
      {...ref,originalName:ref.id+"-oriented.png",mimeType:"image/png",conditioning:()=>oriented.pixels}:ref),
    seed,
    generationManifest
  };
  runService.appendRunEvent(run.id, "routing.classified", `Image generation routed as ${route.tier}.`, {
    tier: route.tier,
    resolvedWorkflow: activeComfyWorkflow?.name, frame: generationManifest.frame,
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
  if (!identityPack || preview) {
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
    if ((identityPack || requiresComfyIdentityReference || enforcementMode === "enforced") && !identityCapabilityReady) {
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
          originalPrompt: request.prompt,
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
      const fallback = !selection && !continuity.length && index < route.providers.length - 1 ? fallbackReason(error) : null;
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
  if (!asset) throw new Error(`Asset not found: ${assetId}`);
  const settings = getProviderSettings(db, config);
  const provider = getImageAnalysisProvider(settings, db, config, asset.provider);
  if (asset.identity_gate_status === "checking" && Date.now() - Date.parse(asset.updated_at) < 240_000) {
    throw new Error("A check is already running for this shot.");
  }
  const mock = asset.provider === "mock-image-generation" && provider.name === "mock-image-analysis";
  const pack = asset.identity_pack_id ? getIdentityPack(db, asset.identity_pack_id) : undefined;
  const manifest = asset.generation_manifest as {direction?:Direction;continuity?:Continuity[];previewOnly?:boolean;faceThreshold?:number;prop?:{id:string;description:string};referenceImages?: {id:string;sha256?:string}[];frame?: {width:number;height:number}};
  const library=manifest?.continuity?.some(e=>e.category!=="prop") ? manifest.continuity : [];
  const source = manifest?.referenceImages?.[0];
  const references = asset.character_id ? listReferenceImages(db, asset.character_id) : [];
  const face = source
    ? references.find(r => r.id === source.id && r.status === "approved" && (!source.sha256 || source.sha256 === r.sha256))
    : pack?.references?.find(r => r.status === "approved" && r.role === "face_primary" && r.is_primary === 1);
  const run = runService.createRun({ characterId: asset.character_id, type: "image_analysis", title: "Image Analysis" });
  runService.updateRunStatus(run.id, "running");
  const target=manifest?.direction??directions({},manifest?.prop?.description);
  const request = {
    inspectLimbs:!!manifest?.prop || /\b(?:hand(?:s|ful)?|wrists?|thumbs?|fingers?|grip\w*|hold\w*|arms?|forearms?|sleeves?|elbows?|reach\w*|carry\w*|crossed|folded)\b/i.test(asset.original_prompt??""),
    checkSingleHandle: singleMug(manifest?.prop?.description),
    direction:target,requiredHandleSide:target.handleSide,
    propLabel:manifest?.continuity?.find(e=>e.category==="prop")?.name,
    assetId, imagePath: asset.file_path ? join(config.dataDir,asset.file_path) : undefined,
    prompt: library.length ? library.reduce((text,e)=>text.replace(e.description,"[see "+e.category+" panel]"),asset.original_prompt ?? "") :
      manifest?.prop ? asset.original_prompt?.replace(manifest.prop.description,"[see right panel]") : asset.original_prompt ?? undefined
  };
  const job = insertProviderJob(db, { runId:run.id, provider:provider.name, status:"submitted", request });
  runService.appendRunEvent(run.id,"provider.requested",`Requested image analysis from ${provider.name}.`,{assetId,providerJobId:job.id});
  // Keep prior approval invalid while a replacement check is in flight.
  if (!mock) updateAssetIdentityGate(db,assetId,"checking");
  try {
    const [comparison, review, dimensions] = await Promise.all([
      !mock && face && request.imagePath
        ? evaluateIdentity(config.identityEvaluatorUrl,join(config.dataDir,face.file_path),request.imagePath) : null,
      (async () => {
        if (!mock && provider.name === "mock-image-analysis") throw Error("A live reviewer is required for real images.");
        const palms = request.inspectLimbs && request.imagePath && provider.name==="comfy-qwen3-vl" ?
          await detectPalms(config.identityEvaluatorUrl,request.imagePath):undefined;
        const reversedPng = (request.checkSingleHandle || Object.values(target).some(Boolean)) && request.imagePath && provider.name==="comfy-qwen3-vl"
          ? await sharp(request.imagePath).rotate().flop().png().toBuffer() : undefined;
        const detailViews=request.imagePath ? (box:import("@virtual-agency/providers").Box,kind:"vessel"|"eyes"|"edges"|"arms"|"hand")=>
          kind==="edges"?edgeCrops(request.imagePath!,box):kind==="eyes"?gazeCrops(request.imagePath!,box):detailCrops(request.imagePath!,box,kind==="arms"?0.1:kind==="hand"?0.45:0.35) : undefined;
        if (library.length && request.imagePath) {
          const paths=library.map((entry,i)=>{
            const expected=manifest.referenceImages?.[i+1];
            const ref=references.find(r=>r.id===expected?.id && r.id===entry.id && r.role==="prop" &&
              r.status!=="rejected" && r.sha256 && r.sha256===expected.sha256);
            if (!ref || provider.name!=="comfy-qwen3-vl") throw Error("Library comparison unavailable.");
            return join(config.dataDir,ref.file_path);
          });
          return provider.analyzeImage({...request,palms,reversedPng,comparisonPng:await libraryComparison(request.imagePath,paths),
            categories:library.map(e=>e.category),detailViews});
        }
        if (manifest?.prop && request.imagePath) {
          const expected = manifest.referenceImages?.[1];
          const prop = references.find(r=>r.id===manifest.prop?.id && r.id===expected?.id && r.role==="prop" &&
            r.status!=="rejected" && r.sha256 && r.sha256===expected.sha256);
          if (!prop || provider.name!=="comfy-qwen3-vl") throw Error("Object comparison unavailable.");
          const comparisonPng = await objectComparison(request.imagePath,join(config.dataDir,prop.file_path));
          return provider.analyzeImage({...request,palms,reversedPng,comparisonPng,detailViews});
        }
        return provider.analyzeImage({...request,palms,reversedPng,detailViews});
      })().then(result=>({result,error:null})).catch((e:unknown)=>({result:null,error:e instanceof Error ? e.message : "Review failed"})),
      !mock && request.imagePath ? sharp(request.imagePath).metadata().then(({width,height})=>({width,height})).catch(()=>null) : null
    ]);
    const similarity = comparison?.faceCount === 1 ? comparison.similarity : null;
    const bound = !pack?.calibration.anchorId || (face && face.id === pack.calibration.anchorId && face.sha256 === pack.calibration.anchorHash);
    const threshold = bound ? (manifest?.previewOnly ? manifest.faceThreshold : pack?.face_threshold) : null;
    const faceFailed = comparison?.faceCount != null && comparison.faceCount !== 1 ||
      (similarity != null && threshold != null && similarity < threshold);
    const verified = pack?.status === "active" && !manifest?.previewOnly && similarity != null && threshold != null && !faceFailed &&
      pack?.references?.some(r=>r.id===face?.id && r.role==="face_primary" && r.is_primary===1);
    const identityScore = mock ? Math.round((review.result?.identityMatch ?? 0)*100) :
      similarity == null ? null : Math.round(Math.max(0,similarity)*100);
    const result = review.result;
    const quality = result?.metadata.qualityScore;
    const story = result?.metadata.storyFitScore;
    const available = result?.status==="completed" && typeof quality==="number" && typeof story==="number";
    const wrongSize = !mock && (!dimensions || (manifest?.frame &&
      (manifest.frame.width !== dimensions.width || manifest.frame.height !== dimensions.height)));
    const qualityIssues = [...(result?.qualityNotes ?? [])];
    const checks = result?.metadata.checks as Record<string,{verdict:string;note:string}>|undefined;
    const verdicts=library.map(e=>checks?.[e.category]?.verdict ?? "uncertain");
    const directionChecks=result?.metadata.directionChecks as Record<string,{verdict:string}>|undefined;
    const directionVerdicts=Object.keys(target).filter(k=>target[k as keyof Direction]).map(k=>directionChecks?.[k]?.verdict??"uncertain");
    const object = !library.length && manifest?.prop ? (result?.metadata.objectComparison === true ? result.metadata.objectMatch ?? "uncertain" : "uncertain") : null;
    const side = result?.metadata.handleSide;
    const sideNote = result?.metadata.requiredHandleSide && side ? ` · Handle ${side}` : "";
    const objectNote = object ? `Object · ${object}${sideNote} — ${result?.metadata.objectNotes || "Check the reference."}` : "";
    if (object && object !== "match") qualityIssues.push(objectNote);
    if (wrongSize) qualityIssues.push("Output dimensions could not be verified against the requested frame.");
    const limbReview=result?.metadata.limbReview as {verdict?:string}|undefined;
    const unresolved=limbReview?.verdict==="uncertain" || (request.inspectLimbs && provider.name==="comfy-qwen3-vl" && !limbReview);
    const gate = faceFailed ? "failed_face" : !available ? "review_unavailable" :
      wrongSize || result?.metadata.anatomyIssue===true || directionVerdicts.includes("mismatch") || verdicts.includes("mismatch") || object === "mismatch" || quality < 75 || story < 70 ? "failed_quality" : verified && !unresolved && !directionVerdicts.includes("uncertain") && !verdicts.includes("uncertain") && object !== "uncertain" ? "passed" : "needs_human_review";
    const identityMatch = mock ? "strong" : faceFailed ? "failed" : verified ? "verified" : similarity == null ? "unavailable" : threshold != null ? "within_threshold" : "uncalibrated";
    const identityNotes = mock ? "Simulated check" : comparison?.faceCount != null && comparison.faceCount !== 1
      ? `Detected ${comparison.faceCount} faces. One is required.` : similarity == null ? "Face comparison unavailable."
      : `Face similarity ${similarity.toFixed(3)} · ${threshold == null ? "No calibrated threshold" : "Threshold " + threshold.toFixed(3)}`;
    const libraryNote = library.length ? " · "+verdicts.filter(v=>v==="match").length+"/"+library.length+" references confirmed" : "";
    const summary = faceFailed ? "Face check failed" : available ? `Quality ${quality}/100 · Story fit ${story}/100${libraryNote}${object==="match" ? " · "+objectNote : ""}` : "Visual check unavailable. Retry the check.";
    const failure = review.error ?? (!available ? "Visual check incomplete" : null);
    const analysis = insertAssetAnalysis(db, {
      assetId, provider:provider.name, score:null, summary, identityMatch, identityScore,
      qualityScore: available ? quality : null, storyFitScore: available ? story : null,
      platformFit:result?.platformFit ?? [], qualityIssues, identityNotes, suggestedPromptFixes:result?.suggestedPromptFixes ?? [],
      altText:result?.altText, recommendedAction: !available ? "retry_check" : gate.startsWith("failed") ? "revise_prompt" :
        gate === "passed" || mock ? "approve_for_draft" : "preview_only",
      faceSimilarity:similarity, faceCount:comparison?.faceCount, identityGateStatus:gate,
      raw:{version:2,visualQa:result,identityEvaluator:comparison,dimensions,error:failure}
    });
    if (getAsset(db,assetId)?.status === "raw_generation") updateAssetStatus(db,assetId,"candidate");
    const updatedAsset = updateAssetIdentityGate(db,assetId,gate);
    const updatedJob = updateProviderJob(db,job.id,{status:failure ? "failed" : "completed",response:result ?? {error:failure}});
    runService.appendRunEvent(run.id,failure ? "provider.failed" : "provider.completed",failure ?? summary,{assetId,providerJobId:job.id});
    runService.appendRunEvent(run.id,"image.analyzed",identityNotes,{assetId,analysisId:analysis.id,faceSimilarity:similarity,identityGateStatus:gate,dimensions});
    runService.attachRunArtifact(run.id,"image_analysis","Image Analysis",{assetId,analysis});
    if (failure) runService.failRun(run.id,failure);
    else runService.completeRun(run.id,"Image analysis completed.");
    return {run:getRun(db,run.id)!,asset:updatedAsset,analysis,providerJob:updatedJob};
  } catch (error) {
    const message = error instanceof Error ? error.message : "Image analysis failed";
    const updatedJob = updateProviderJob(db,job.id,{status:"failed",response:{error:message}});
    const updatedAsset = updateAssetIdentityGate(db,assetId,"review_unavailable");
    runService.appendRunEvent(run.id,"provider.failed",message,{assetId,providerJobId:job.id});
    runService.failRun(run.id,message);
    return {run:getRun(db,run.id)!,asset:updatedAsset,providerJob:updatedJob,error:message};
  }
}

export function reviewAsset(db: AppDatabase, runService: RunService, assetId: string, status: string, reason?: string) {
  if (!assetStates.has(status)) {
    throw new Error(`Unsupported asset status: ${status}`);
  }
  if (["approved_reference","approved_post_asset","published"].includes(status)) {
    const current = getAsset(db,assetId);
    if (!current || !eligibleForPost(db,current)) throw new Error("Approval requires a verified identity match and a passing visual review.");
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
  const prior = (asset.generation_manifest as {booking?:{model?:unknown}})?.booking?.model;
  return generateImageFromPromptRecipe(db, config, runService, asset.prompt_recipe_id, suffix,
    isCaptureModel(prior) ? {capture:{model:prior}} : {});
}
