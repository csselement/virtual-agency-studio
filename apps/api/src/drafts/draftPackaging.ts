import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import type { ApiConfig } from "../config";
import type { AppDatabase } from "../db/database";
import {
  getAsset,
  getCharacterDetail,
  getContentBrief,
  getDraft,
  getPromptRecipe,
  getSetting,
  insertDraft,
  insertPlatformVariant,
  insertPublishingEvent,
  insertPublishingPackage,
  listPlatformVariants,
  updatePlatformVariant,
  updateDraftStatus,
  type AssetSummary,
  type CharacterDetail,
  type ContentBrief,
  type DraftSummary
} from "../db/repositories";
import { listWritingExemplars } from "../identity/identityPacks";
import { RunService } from "../runs/runService";

const platforms = ["instagram", "tiktok", "threads", "generic"] as const;

function safeSegment(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "draft";
}

function defaultHashtags(platform: string) {
  if (platform === "threads") return "#behindthescenes #creativeprocess #syntheticmedia";
  if (platform === "tiktok") return "#aicreator #visualstory #studioprocess";
  if (platform === "instagram") return "#virtualinfluencer #editorialportrait #syntheticmedia";
  return "#syntheticmedia #virtualcreator";
}

function tidySentence(value: string | null | undefined, fallback: string) {
  const cleaned = (value ?? "")
    .replace(/\s+/g, " ")
    .replace(/\bpost package\b/gi, "")
    .replace(/\bmanual review\b/gi, "")
    .replace(/\bno automatic posting\b/gi, "")
    .replace(/\bapprove_for_draft\b/gi, "")
    .replace(/\bready-to-post\b/gi, "composed")
    .replace(/\bplatform-ready\b/gi, "composed")
    .trim();
  if (!cleaned) return fallback;
  return cleaned.endsWith(".") || cleaned.endsWith("!") || cleaned.endsWith("?") ? cleaned : `${cleaned}.`;
}

function extractSceneFromPrompt(prompt: string | null | undefined) {
  const match = prompt?.match(/SCENE\s*\n([\s\S]*?)(?:\n\n[A-Z][A-Z ]+\n|$)/);
  return match?.[1]
    ?.split("\n")
    .map((line) => line.trim())
    .find(Boolean);
}

function audienceScene(asset: AssetSummary, brief: ContentBrief | undefined) {
  const scene = brief?.visual_direction ?? extractSceneFromPrompt(asset.original_prompt) ?? asset.latestAnalysis?.alt_text;
  return tidySentence(scene, "A quiet working moment with visible notes, texture, and intent.");
}

function audienceAngle(brief: ContentBrief | undefined, character: CharacterDetail | undefined) {
  const fromBrief = brief?.caption_angle && !/caption for|caption variants|platform-ready|synthetic media/i.test(brief.caption_angle) ? brief.caption_angle : null;
  const voice = character?.voiceGuides[0]?.body;
  return tidySentence(fromBrief ?? voice, "Small decisions, made visible.");
}

function variantCaption(platform: string, asset: AssetSummary, brief: ContentBrief | undefined, character: CharacterDetail | undefined) {
  const name = character?.name ?? "the character";
  const scene = audienceScene(asset, brief);
  const angle = audienceAngle(brief, character);

  if (platform === "instagram") {
    return `${scene}\n\n${name} keeps the frame quiet so the next decision can stand out. ${angle}`;
  }
  if (platform === "threads") {
    return `${scene}\n\nThe useful part is the rhythm: what gets kept, what gets removed, and what becomes clear enough to act on.`;
  }
  if (platform === "tiktok") {
    return `${scene}\n\nA quick visual beat from ${name}'s working rhythm: edited tools, calm focus, next step in view.`;
  }
  return `${scene}\n\n${name} in a composed working moment, built around clarity, restraint, and follow-through.`;
}

function readinessNote(asset: AssetSummary) {
  const action = asset.latestAnalysis?.recommended_action;
  if (action === "revise_prompt") return "Needs prompt refinement before this copy is used.";
  if (action === "approve_for_draft") return "Ready for final caption review and publishing approval.";
  return "Review caption, disclosure, and platform fit before publishing.";
}

export function createDraftPackageRun(db: AppDatabase, config: ApiConfig, runService: RunService, assetId: string) {
  const asset = getAsset(db, assetId);
  if (!asset) throw new Error(`Asset not found: ${assetId}`);
  if (asset.status !== "approved_post_asset") {
    throw new Error(`Approve this shot for a post first. Current status: ${asset.status}`);
  }
  if (!asset.character_id) throw new Error("Asset is missing character lineage.");
  if ((getSetting(db, "identityEnforcementMode") ?? "shadow") === "enforced" && asset.identity_gate_status !== "passed") {
    throw new Error("Asset must pass the active Identity Pack gate before draft packaging.");
  }
  const recipe = asset.prompt_recipe_id ? getPromptRecipe(db, asset.prompt_recipe_id) : undefined;
  const brief = recipe?.content_brief_id ? getContentBrief(db, recipe.content_brief_id) : undefined;
  const character = getCharacterDetail(db, asset.character_id);
  const activeVoice = character?.voiceGuides.find((guide) => guide.is_active === 1 && guide.status === "approved") ?? null;
  const voiceExemplars = listWritingExemplars(db, asset.character_id)
    .filter((exemplar) => exemplar.status === "approved")
    .slice(0, 5);
  const analysis = asset.latestAnalysis;
  const title = `Post package for ${asset.id.replace("asset_", "").slice(0, 8)}`;
  const summary = brief?.goal ?? analysis?.summary ?? "Draft created from approved image asset.";
  const run = runService.createRun({ characterId: asset.character_id, type: "draft_packaging", title: "Draft Packaging" });
  runService.updateRunStatus(run.id, "running");

  const draft = insertDraft(db, {
    characterId: asset.character_id,
    runId: run.id,
    contentBriefId: brief?.id ?? null,
    promptRecipeId: recipe?.id ?? asset.prompt_recipe_id,
    assetId: asset.id,
    createdFromRunId: asset.run_id,
    status: "needs_review",
    title,
    body: summary,
    summary,
    voiceGuideId: activeVoice?.id ?? null,
    voiceExemplarIds: voiceExemplars.map((exemplar) => String(exemplar.id)),
    voiceGateStatus: "needs_human_review"
  });

  for (const platform of platforms) {
    insertPlatformVariant(db, {
      draftId: draft.id,
      platform,
      postFormat: platform === "threads" ? "text_with_image" : "single_image",
      caption: variantCaption(platform, asset, brief, character),
      hashtags: defaultHashtags(platform),
      altText: analysis?.alt_text ?? `Synthetic creator image for ${title}.`,
      disclosureText: "AI-generated synthetic media.",
      aiGeneratedFlag: 1,
      paidPartnershipFlag: 0,
      brandContentFlag: 0,
      notes: readinessNote(asset),
      status: "draft",
      metadata: { analysisSummary: analysis?.summary ?? null, contentBriefId: brief?.id ?? null }
    });
  }

  runService.appendRunEvent(run.id, "draft.created", "Draft package created from approved asset.", { draftId: draft.id, assetId: asset.id });
  runService.attachRunArtifact(run.id, "draft_package", "Draft Package", { draftId: draft.id, platforms });
  runService.updateRunStatus(run.id, "needs_review");
  runService.appendRunEvent(run.id, "review.required", "Draft variants are ready for human review.", { draftId: draft.id });
  return { run, draft: getDraft(db, draft.id)! };
}

export function reviewDraft(db: AppDatabase, runService: RunService, draftId: string, status: string, reason?: string) {
  const current = getDraft(db, draftId);
  if (!current) throw new Error(`Draft not found: ${draftId}`);
  const allowed: Record<string, string[]> = {
    needs_review: ["approved", "changes_requested", "rejected"],
    changes_requested: ["needs_review", "rejected"],
    approved: ["changes_requested"], exported: ["changes_requested"]
  };
  if (!allowed[current.status]?.includes(status)) throw new Error("This post changed. Refresh before deciding.");
  if (status === "changes_requested" && !reason?.trim()) throw new Error("Describe the changes requested.");
  const draft = updateDraftStatus(db, draftId, status);
  if (["approved", "exported"].includes(status)) {
    db.prepare("update drafts set voice_gate_status = 'human_approved', updated_at = ? where id = ?").run(new Date().toISOString(), draftId);
  }
  if (draft.run_id) {
    runService.recordRunDecision(draft.run_id, `draft.${status}`, reason ?? "Manual draft review action.");
    runService.appendRunEvent(draft.run_id, status === "rejected" ? "human.rejected" : status === "approved" ? "human.approved" : "review.required", `Draft marked ${status}.`, { draftId, status });
    runService.updateRunStatus(draft.run_id, status === "approved" || status === "rejected" ? "completed" : "needs_review");
  }
  return getDraft(db, draftId)!;
}

function parseHermesJson(content: string) {
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? content;
  const start = fenced.indexOf("{");
  const end = fenced.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Hermes voice review did not return a JSON object");
  return JSON.parse(fenced.slice(start, end + 1)) as Record<string, unknown>;
}

export async function generateAndReviewDraftVoice(db: AppDatabase, config: ApiConfig, runService: RunService, draftId: string) {
  const draft = getDraft(db, draftId);
  if (!draft) throw new Error(`Draft not found: ${draftId}`);
  const character = getCharacterDetail(db, draft.character_id);
  const activeVoice = character?.voiceGuides.find((guide) => guide.id === draft.voice_guide_id && guide.is_active === 1 && guide.status === "approved");
  const exemplars = listWritingExemplars(db, draft.character_id).filter((item) => draft.voice_exemplar_ids.includes(String(item.id)) && item.status === "approved");
  const apiKey = getSetting(db, "hermesApiKey") ?? config.hermesApiKey;
  if (!activeVoice || exemplars.length < 3 || !apiKey) {
    db.prepare("update drafts set voice_gate_status = 'needs_human_review', updated_at = ? where id = ?").run(new Date().toISOString(), draftId);
    if (draft.run_id) runService.appendRunEvent(draft.run_id, "review.required", "Hermes voice generation unavailable or fewer than three approved exemplars; draft remains human-reviewable.", { draftId, hasActiveVoice: Boolean(activeVoice), exemplarCount: exemplars.length, hasHermesApiKey: Boolean(apiKey) });
    return { draft: getDraft(db, draftId)!, available: false };
  }
  const variants = listPlatformVariants(db, draftId);
  const baseUrl = getSetting(db, "hermesBaseUrl") ?? config.hermesBaseUrl;
  const prompt = {
    character: character?.name,
    activeVoiceBible: activeVoice.body,
    platformPersonas: character?.platformPersonas ?? [],
    approvedCanon: character?.canon.filter((item) => item.status === "approved") ?? [],
    relevantMemory: character?.memory.slice(0, 8) ?? [],
    exemplars: exemplars.map((item) => ({ id: item.id, platform: item.platform, kind: item.kind, body: item.body })),
    draftContext: draft.summary,
    variants: variants.map((item) => ({ platform: item.platform, caption: item.caption }))
  };
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: getSetting(db, "hermesTextModel") ?? "hermes-3",
        temperature: 0.35,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "Generate platform captions in the active Voice Bible, then independently review them. Never invent claims. Return JSON with passed boolean, issues array, and variants array containing platform, caption, bannedLanguage, inventedClaims, platformFit, exemplarAdherence, and notes." },
          { role: "user", content: JSON.stringify(prompt) }
        ]
      }),
      signal: AbortSignal.timeout(60_000)
    });
    if (!response.ok) throw new Error(`Hermes voice review returned HTTP ${response.status}`);
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const reviewed = parseHermesJson(payload.choices?.[0]?.message?.content ?? "");
    const reviewedVariants = Array.isArray(reviewed.variants) ? reviewed.variants as Array<Record<string, unknown>> : [];
    const matched = variants.map((variant) => reviewedVariants.find((item) => String(item.platform).toLowerCase() === variant.platform.toLowerCase()));
    const structurallyPassed = reviewed.passed === true && reviewedVariants.length >= 3 && matched.every((result) =>
      Boolean(result && typeof result.caption === "string" && result.bannedLanguage !== true && result.inventedClaims !== true && result.platformFit !== false && result.exemplarAdherence !== false)
    );
    for (const variant of variants) {
      const result = reviewedVariants.find((item) => String(item.platform).toLowerCase() === variant.platform.toLowerCase());
      if (!result || typeof result.caption !== "string") continue;
      updatePlatformVariant(db, variant.id, { caption: result.caption, notes: String(result.notes ?? "Hermes voice review completed."), status: structurallyPassed ? "voice_passed" : "draft" });
    }
    const gate = structurallyPassed ? "passed" : "needs_human_review";
    db.prepare("update drafts set voice_gate_status = ?, updated_at = ? where id = ?").run(gate, new Date().toISOString(), draftId);
    if (draft.run_id) runService.appendRunEvent(draft.run_id, "draft.voice_reviewed", `Hermes structured voice gate: ${gate}.`, { draftId, voiceGuideId: activeVoice.id, exemplarIds: exemplars.map((item) => item.id), review: reviewed });
    return { draft: getDraft(db, draftId)!, available: true, review: reviewed };
  } catch (error) {
    db.prepare("update drafts set voice_gate_status = 'needs_human_review', updated_at = ? where id = ?").run(new Date().toISOString(), draftId);
    if (draft.run_id) runService.appendRunEvent(draft.run_id, "review.required", "Hermes voice review failed; automatic readiness is blocked.", { draftId, error: error instanceof Error ? error.message : "Voice review failed" });
    return { draft: getDraft(db, draftId)!, available: false, error: error instanceof Error ? error.message : "Voice review failed" };
  }
}

export function exportDraftPackage(db: AppDatabase, config: ApiConfig, runService: RunService, draftId: string) {
  const draft = getDraft(db, draftId);
  if (!draft) throw new Error(`Draft not found: ${draftId}`);
  if (draft.status !== "approved") throw new Error("Approve this version before exporting.");
  const asset = draft.asset_id ? getAsset(db, draft.asset_id) : undefined;
  if (!asset?.file_path) throw new Error("Draft asset file is missing.");
  const variants = listPlatformVariants(db, draft.id);
  const exportDir = join(config.dataDir, "exports", `${safeSegment(draft.title)}-${draft.id.replace("draft_", "").slice(0, 8)}-v${(draft.packages?.length ?? 0) + 1}`);
  mkdirSync(exportDir, { recursive: true });

  const files: string[] = [];
  const assetExtension = extname(asset.file_path) || ".bin";
  const assetName = `asset${assetExtension}`;
  copyFileSync(join(config.dataDir, asset.file_path), join(exportDir, assetName));
  files.push(assetName);

  for (const variant of variants) {
    const captionName = `caption_${variant.platform}.txt`;
    writeFileSync(join(exportDir, captionName), `${variant.caption}\n\n${variant.hashtags ?? ""}\n`);
    files.push(captionName);
  }

  writeFileSync(join(exportDir, "hashtags.txt"), variants.map((variant) => `${variant.platform}: ${variant.hashtags ?? ""}`).join("\n"));
  writeFileSync(join(exportDir, "alt_text.txt"), variants.map((variant) => `${variant.platform}: ${variant.alt_text ?? ""}`).join("\n\n"));
  writeFileSync(
    join(exportDir, "disclosure_checklist.md"),
    variants.map((variant) => `- [ ] ${variant.platform}: ${variant.disclosure_text}\n  - AI generated: ${Boolean(variant.ai_generated_flag)}\n  - Paid partnership: ${Boolean(variant.paid_partnership_flag)}\n  - Brand content: ${Boolean(variant.brand_content_flag)}`).join("\n")
  );
  writeFileSync(join(exportDir, "metadata.json"), JSON.stringify({ draft, variants, asset }, null, 2));
  files.push("hashtags.txt", "alt_text.txt", "disclosure_checklist.md", "metadata.json");

  const relativePath = exportDir.replace(`${config.dataDir}/`, "");
  const pkg = insertPublishingPackage(db, { draftId: draft.id, exportPath: relativePath, files, status: "exported" });
  updateDraftStatus(db, draft.id, "exported");
  if (draft.run_id) {
    runService.appendRunEvent(draft.run_id, "export.created", "Local export package created.", { draftId: draft.id, exportPath: relativePath, files });
  }
  return { package: pkg, draft: getDraft(db, draft.id)! };
}

export function markDraftPublished(
  db: AppDatabase,
  draftId: string,
  input: { platform: string; liveUrl?: string | null; publishedAt?: string | null; notes?: string | null; status?: string }
) {
  const draft = getDraft(db, draftId);
  if (!draft) throw new Error(`Draft not found: ${draftId}`);
  if ((getSetting(db, "identityEnforcementMode") ?? "shadow") === "enforced") {
    if (draft.asset?.identity_gate_status !== "passed") throw new Error("Draft asset has not passed the Identity Pack gate.");
    if (!['human_approved', 'passed'].includes(draft.voice_gate_status)) throw new Error("Draft voice requires human approval before publishing.");
  }
  if (draft.status !== "exported" || !draft.packages?.length) throw new Error("Export the approved post before recording it live.");
  if (input.status && input.status !== "published") throw new Error("Only live posts belong in the publication history.");
  if (!draft.variants?.some(variant => variant.platform === input.platform)) throw new Error("Select a platform in this post.");
  if (input.liveUrl && !/^https?:\/\//i.test(input.liveUrl)) throw new Error("Enter an http or https link.");
  const published = input.publishedAt ? new Date(input.publishedAt) : new Date();
  if (!Number.isFinite(published.getTime()) || published.getTime() > Date.now()) throw new Error("Enter the actual publication time.");
  const event = insertPublishingEvent(db, {
    draftId,
    platform: input.platform,
    status: input.status ?? "published",
    liveUrl: input.liveUrl ?? null,
    publishedAt: published.toISOString(),
    notes: input.notes ?? null
  });
  if ((input.status ?? "published") === "published") {
    updateDraftStatus(db, draftId, "published");
  }
  return { event, draft: getDraft(db, draftId)! };
}
