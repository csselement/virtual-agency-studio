import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";
import type { ApiConfig } from "../config";

function config(dir: string): ApiConfig {
  return {
    host: "127.0.0.1", port: 4317, dataDir: dir, databaseUrl: join(dir, "agency.sqlite"), version: "0.1.0",
    mockProviders: true, hermesBaseUrl: "", hermesApiKey: "", hermesImageGenerationPath: "", hermesImageAnalysisPath: "", hermesTextGenerationPath: "/v1/chat/completions",
    comfyuiCloudBaseUrl: "https://cloud.comfy.org", comfyuiCloudApiKey: "", comfyuiCloudGenerationPath: "/api/prompt",
    openaiBaseUrl: "https://api.openai.com/v1", openaiApiKey: "", openaiImageModel: "gpt-image-1.5",
    openaiImageSize: "1024x1536", openaiImageQuality: "auto", openaiImageOutputFormat: "png", openaiImageModeration: "low",
    wavespeedBaseUrl: "https://api.wavespeed.ai/api/v3", wavespeedApiKey: "", wavespeedImageGenerationPath: "/wavespeed-ai/flux-dev",
    publicApiHost: "127.0.0.1", identityEvaluatorUrl: "http://127.0.0.1:4318"
  };
}

describe("VAS Life Engine", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  it("runs the assisted continuity loop in mock mode and remains idempotent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vas-life-")); dirs.push(dir);
    const app = buildApp(config(dir));
    const created = await app.inject({ method: "POST", url: "/api/characters", payload: { name: "Mara Test", summary: "Editorial virtual talent" } });
    const characterId = created.json().character.id as string;
    await app.inject({ method: "POST", url: `/api/characters/${characterId}/constitutions`, payload: { body: "Curious, warm, resilient, and playful.", changeReason: "Life Engine test", markActive: true } });
    await app.inject({ method: "POST", url: `/api/characters/${characterId}/appearance`, payload: { body: "Adult woman with a stable approved visual identity." } });

    const initialized = await app.inject({ method: "POST", url: `/api/characters/${characterId}/life/initialize`, payload: { timeZone: "Africa/Casablanca" } });
    expect(initialized.statusCode).toBe(201);
    expect(initialized.json().life.profile.mode).toBe("assisted");

    const arcProposal = await app.inject({ method: "POST", url: `/api/characters/${characterId}/life-arc-proposals` });
    expect(arcProposal.statusCode).toBe(201);
    const arcId = arcProposal.json().arc.id as string;
    await app.inject({ method: "POST", url: `/api/life-arcs/${arcId}/review`, payload: { decision: "active" } });

    const experienceProposal = await app.inject({ method: "POST", url: `/api/life-arcs/${arcId}/experience-proposals` });
    expect(experienceProposal.statusCode).toBe(201);
    const experience = experienceProposal.json().experience;
    expect(experience.scenes).toHaveLength(3);
    await app.inject({ method: "POST", url: `/api/experiences/${experience.id}/review`, payload: { decision: "approved" } });
    const sceneId = experience.scenes[0].id as string;
    await app.inject({ method: "POST", url: `/api/experience-scenes/${sceneId}/review`, payload: { decision: "approved" } });

    const booking = await app.inject({ method: "POST", url: `/api/experience-scenes/${sceneId}/create-booking` });
    expect(booking.statusCode).toBe(201);
    expect(booking.json().recipe.recipe.lineage).toMatchObject({
      lifeArcId: arcId,
      experienceId: experience.id,
      experienceSceneId: sceneId,
      photographyProfileId: "photography_profile_vas_canon_5d_editorial_v1",
      photographyProfileVersion: 1
    });
    expect(booking.json().recipe).toMatchObject({
      experience_scene_id: sceneId,
      photography_profile_id: "photography_profile_vas_canon_5d_editorial_v1",
      compiler_version: "life-prompt-v2-photography"
    });
    expect(booking.json().brief.photography_profile_id).toEqual(booking.json().recipe.photography_profile_id);
    expect(booking.json().recipe.final_prompt).toContain("Canon EOS 5D Mark IV");

    const completed = await app.inject({ method: "POST", url: `/api/experiences/${experience.id}/complete`, payload: { undocumented: true } });
    expect(completed.statusCode).toBe(201);
    expect(completed.json()).toMatchObject({ idempotent: false, experience: { status: "completed" } });
    expect(completed.json().detail.memories.length).toBeGreaterThanOrEqual(2);
    expect(completed.json().emotion.primary).toBe("contentment");

    const reopen = await app.inject({ method: "POST", url: `/api/experiences/${experience.id}/review`, payload: { decision: "approved" } });
    expect(reopen.statusCode).toBeGreaterThanOrEqual(400);
    const repeatBooking = await app.inject({method:"POST",url:`/api/experience-scenes/${sceneId}/create-booking`});
    expect(repeatBooking.statusCode).toBeGreaterThanOrEqual(400);
    const repeated = await app.inject({ method: "POST", url: `/api/experiences/${experience.id}/complete`, payload: { undocumented: true } });
    expect(repeated.statusCode).toBe(201);
    expect(repeated.json().idempotent).toBe(true);
    expect(repeated.json().detail.memories).toHaveLength(completed.json().detail.memories.length);

    const next = await app.inject({ method: "POST", url: `/api/life-arcs/${arcId}/experience-proposals` });
    expect(next.statusCode).toBe(201);
    expect(next.json().experience.memoryCallbackIds).toContain(completed.json().detail.memories[0].id);
    await app.close();
  });
});
