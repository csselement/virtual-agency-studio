import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import type { ApiConfig } from "../config";
import { migrateLifeDatabase } from "../life/schema";
import { migratePhotographyDatabase } from "../photography/schema";
import { migrateDatabase } from "../db/database";
import { insertCharacter, insertContentBrief, insertPromptRecipe } from "../db/repositories";
import { RunService } from "../runs/runService";
import { bookingShoots } from "./bookingShoot";
import { generateImageFromPromptRecipe, analyzeImageAsset } from "./creativeLoop";

vi.mock("../providers/providerSettings", () => ({
  getProviderSettings: () => ({
    defaultImageGenerationProvider: "comfyui-cloud",
    comfyuiCloudReady: true,
    comfyuiCloudBaseUrl: "https://cloud.comfy.org",
    comfyuiCloudGenerationPath: "/api/prompt",
  }),
  getActiveComfyWorkflow: () => ({ id: "comfy_workflow_faceid_instantid_sfw" }),
}));
vi.mock("../db/repositories", async (real) => ({
  ...(await real<typeof import("../db/repositories")>()),
  getAsset: () => ({ status: "candidate" }),
}));
vi.mock("./creativeLoop", () => ({
  generateImageFromPromptRecipe: vi.fn(),
  analyzeImageAsset: vi.fn(),
}));

it.each([
  { retry: true, outcome: "failed_face", attempts: 2 },
  { retry: false, outcome: "failed_face", attempts: 1 },
  { retry: true, outcome: "needs_human_review", attempts: 1 },
  { retry: true, outcome: "error", attempts: 1 },
])(
  "bounds charges for $outcome with retry=$retry across duplicates and reloads",
  async ({ retry, outcome, attempts }) => {
    const db = new DatabaseSync(":memory:");
    try {
      migrateDatabase(db);
      migrateLifeDatabase(db);
      migratePhotographyDatabase(db);
      const characterId = insertCharacter(db, { name: "Test" }).id;
      const contentBriefId = insertContentBrief(db, {
        characterId,
        goal: "Portrait",
        platformTargets: "Instagram",
        contentPillar: "Style",
        visualDirection: "Studio",
        captionAngle: "",
        disclosureFlags: "",
        desiredOutputs: "image",
      }).id;
      const id = insertPromptRecipe(db, {
        characterId,
        contentBriefId,
        finalPrompt: "Portrait",
        negativePrompt: "",
        recipe: { generationSettings: { captureModel: "pro", retryOnce: retry ? "yes" : "no" } },
      }).id;
      const runs = new RunService(db);
      const service = () => bookingShoots(db, {} as ApiConfig, runs);
      const jobs = service();
      const generate = vi.mocked(generateImageFromPromptRecipe).mockReset();
      const analyze = vi.mocked(analyzeImageAsset).mockReset();
      const asset = (id: string) =>
        ({ asset: { id, generation_manifest: { booking: { inputHash: "same" } } } }) as Awaited<
          ReturnType<typeof generateImageFromPromptRecipe>
        >;
      generate.mockResolvedValueOnce(asset("a")).mockResolvedValueOnce(asset("b"));
      if (outcome === "error") analyze.mockRejectedValue(new Error("Review unavailable"));
      else
        analyze.mockResolvedValue({
          analysis: {
            identity_gate_status: outcome,
            recommended_action: outcome === "failed_face" ? "revise_prompt" : "preview_only",
            raw: { visualQa: { status: "completed" } },
          },
        } as Awaited<ReturnType<typeof analyzeImageAsset>>);
      const body = { characterId, model: "pro", retry, requestId: "test-request-123" };
      expect(() => jobs.start(id, { ...body, retry: !retry })).toThrow(/settings changed/);
      const job = jobs.start(id, body);
      expect(jobs.start(id, body).runId).toBe(job.runId);
      await vi.waitFor(() => expect(jobs.lookup(id)).toBeUndefined());
      const restored = service().start(id, body);
      expect(restored).toMatchObject({
        runId: job.runId,
        firstId: "a",
        assetId: attempts === 2 ? "b" : "a",
        status: outcome === "error" ? "failed" : "complete",
      });
      expect(generate).toHaveBeenCalledTimes(attempts);
      expect(analyze).toHaveBeenCalledTimes(attempts);
      if (attempts === 2) {
        expect(generate.mock.calls[1][5]?.capture).toMatchObject({
          model: "gpt",
          retryOf: "a",
          expectedInput: "same",
        });
        expect(restored.message).toContain("Verification failed");
      }
    } finally {
      db.close();
    }
  },
);
