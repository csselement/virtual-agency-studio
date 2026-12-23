import {
  captureModels,
  isCaptureModel,
  retryOptions,
  type CaptureModel,
  type BookingProgress,
} from "@virtual-agency/shared";
import { analyzeImageAsset, generateImageFromPromptRecipe } from "./creativeLoop";
import type { AppDatabase } from "../db/database";
import type { ApiConfig } from "../config";
import {
  getAsset,
  getContentBrief,
  getPromptRecipe,
  getRun,
  type AssetAnalysisSummary,
} from "../db/repositories";
import type { RunService } from "../runs/runService";
import { getProviderSettings, getActiveComfyWorkflow } from "../providers/providerSettings";

type Evidence = {
  error?: unknown;
  visualQa?: {
    status?: string;
    metadata?: {
      directionChecks?: Record<string, { verdict: string }>;
      checks?: Record<string, { verdict: string }>;
      limbReview?: { verdict: string };
      anatomyIssue?: boolean;
    };
  };
};
export function escalation(
  model: CaptureModel,
  a: Pick<AssetAnalysisSummary, "identity_gate_status" | "raw" | "recommended_action">,
) {
  const raw = a.raw as Evidence | undefined;
  if (
    !retryOptions(model).length ||
    a.recommended_action !== "revise_prompt" ||
    raw?.error ||
    raw?.visualQa?.status !== "completed"
  )
    return;
  const meta = raw.visualQa.metadata;
  let reason: string;
  if (a.identity_gate_status === "failed_face") reason = "Face check failed";
  else if (a.identity_gate_status === "failed_quality") {
    if (meta?.anatomyIssue || meta?.limbReview?.verdict === "defect") reason = "Anatomy check failed";
    else if (Object.values(meta?.checks ?? {}).some((v) => v.verdict === "mismatch"))
      reason = "Library mismatch";
    else if (Object.values(meta?.directionChecks ?? {}).some((v) => v.verdict === "mismatch"))
      reason = "Direction mismatch";
    else reason = "Quality check failed";
  } else return;
  const next: CaptureModel =
    model === "klein" ? "pro" : model === "pro" && reason === "Direction mismatch" ? "max" : "gpt";
  return { next, reason };
}

export function supportsBooking(db: AppDatabase, config: ApiConfig) {
  const s = getProviderSettings(db, config);
  return (
    !s.mockProviders &&
    s.defaultImageGenerationProvider === "comfyui-cloud" &&
    s.comfyuiCloudBaseUrl.replace(/\/$/, "") === "https://cloud.comfy.org" &&
    s.comfyuiCloudGenerationPath === "/api/prompt" &&
    s.comfyuiCloudReady &&
    getActiveComfyWorkflow(db)?.id === "comfy_workflow_faceid_instantid_sfw"
  );
}

type Start = { characterId?: string; requestId?: string; model?: unknown; retry?: boolean; seed?: number };
export function bookingShoots(db: AppDatabase, config: ApiConfig, runs: RunService) {
  const active = new Map<string, BookingProgress>();
  function lookup(recipeId: string, requestId?: string) {
    if (!requestId) return active.get(recipeId);
    const row = db
      .prepare(
        `select payload_json from run_events where type='automation.decision'
      and json_extract(payload_json,'$.booking.recipeId')=?
      and json_extract(payload_json,'$.booking.requestId')=? order by rowid desc limit 1`,
      )
      .get(recipeId, requestId) as { payload_json: string } | undefined;
    if (!row) return;
    const state = JSON.parse(row.payload_json).booking as BookingProgress;
    if (
      (state.status === "checking" || state.status === "generating") &&
      active.get(recipeId)?.runId !== state.runId
    )
      return {
        ...state,
        status: "failed" as const,
        message: "Production interrupted. Check existing shots before starting another take.",
      };
    return state;
  }
  function start(recipeId: string, body: Start) {
    if (
      typeof body?.requestId !== "string" ||
      !/^[a-zA-Z0-9_-]{12,80}$/.test(body.requestId) ||
      !isCaptureModel(body.model) ||
      typeof body.retry !== "boolean"
    )
      throw Error("Invalid booking model or request.");
    const recipe = getPromptRecipe(db, recipeId);
    if (
      !recipe ||
      !recipe.content_brief_id ||
      recipe.experience_scene_id ||
      recipe.character_id !== body.characterId ||
      getContentBrief(db, recipe.content_brief_id)?.character_id !== body.characterId
    )
      throw Error("Reopen this booking.");
    const prior = lookup(recipeId, body.requestId);
    if (prior) return prior;
    if (!supportsBooking(db, config)) throw Error("The studio reference workflow is unavailable.");
    const saved = (recipe.recipe as { generationSettings?: Record<string, unknown> }).generationSettings;
    if (
      saved?.captureModel &&
      (saved.captureModel !== body.model || (saved.retryOnce === "yes") !== body.retry)
    )
      throw Error("Model settings changed. Save a new booking version.");
    if (
      body.seed !== undefined &&
      (!Number.isSafeInteger(body.seed) || body.seed < 0 || body.seed > 2147483647)
    )
      throw Error("Invalid seed.");
    if (active.has(recipeId)) return active.get(recipeId)!;
    const first = body.model;
    const run = runs.createRun({
      type: "image_generation",
      title: "Booking · " + captureModels[first],
      characterId: recipe.character_id,
      autoEnqueue: false,
    });
    runs.updateRunStatus(run.id, "running");
    const state: BookingProgress = {
      runId: run.id,
      recipeId,
      requestId: body.requestId,
      model: first,
      status: "generating",
      message: "Generating with " + captureModels[first],
    };
    active.set(recipeId, state);
    function update(changes: Partial<BookingProgress>) {
      Object.assign(state, changes);
      runs.appendRunEvent(run.id, "automation.decision", state.message, { booking: state });
    }
    const cancelled = () => getRun(db, run.id)?.status === "cancelled";
    async function produce() {
      let expectedInput: string | undefined;
      for (let index = 0; index < 2; index++) {
        if (cancelled()) throw Error("Booking cancelled.");
        const generation = await generateImageFromPromptRecipe(db, config, runs, recipeId, "", {
          seed: index === 0 ? body.seed : undefined,
          capture: {
            model: state.model,
            bookingRunId: run.id,
            retryOf: index ? state.firstId : undefined,
            reason: state.reason,
            expectedInput,
          },
        });
        if (!generation.asset) throw Error(generation.error || "No image was returned.");
        const asset = generation.asset;
        const manifest = asset.generation_manifest as { booking: { inputHash: string } };
        expectedInput = manifest.booking.inputHash;
        update({
          status: "checking",
          firstId: state.firstId ?? asset.id,
          assetId: asset.id,
          message: "Checking " + captureModels[state.model],
        });
        if (cancelled()) throw Error("Booking cancelled.");
        const verification = await analyzeImageAsset(db, config, runs, asset.id);
        if (!verification.analysis || verification.error)
          throw Error(verification.error || "Check incomplete. Review this shot.");
        if (cancelled()) throw Error("Booking cancelled.");
        const retry = index === 0 && body.retry && escalation(state.model, verification.analysis);
        if (!retry || !expectedInput || getAsset(db, asset.id)?.status !== "candidate") {
          const result = verification.analysis;
          const message =
            result.recommended_action === "retry_check"
              ? "Verification incomplete. Recheck this take."
              : result.identity_gate_status?.startsWith("failed")
                ? "Verification failed. Review this take."
                : "Ready for review";
          update({ status: "complete", message });
          runs.completeRun(run.id, message);
          return;
        }
        update({
          status: "generating",
          model: retry.next,
          reason: retry.reason,
          message: retry.reason + " · Retrying once with " + captureModels[retry.next],
        });
      }
    }
    update({});
    void produce()
      .catch((e) => {
        const message = e instanceof Error ? e.message : "Booking interrupted.";
        update({ status: "failed", message });
        if (!cancelled()) runs.failRun(run.id, message);
      })
      .finally(() => active.delete(recipeId));
    return state;
  }
  return { start, lookup };
}
