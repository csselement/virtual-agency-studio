import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";
import type { ApiConfig } from "../config";
import { createArchivalDerivative } from "./metadata";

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

describe("VAS Photography Profiles", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  it("seeds a versioned Canon house profile and exposes it through the API", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vas-photography-")); dirs.push(dir);
    const app = buildApp(config(dir));
    const response = await app.inject({ method: "GET", url: "/api/photography-profiles" });
    expect(response.statusCode).toBe(200);
    expect(response.json().profiles).toHaveLength(4);
    expect(response.json().profiles[0]).toMatchObject({
      id: "photography_profile_vas_canon_5d_editorial_v1",
      version: 1,
      status: "active",
      isDefault: true,
      capture: { cameraModel: "Canon EOS 5D Mark IV", focalLengthMm: 85 },
      exif: { simulation: true }
    });
    await app.close();
  });

  it("writes archival JPEG EXIF and XMP with an explicit camera-simulation disclosure", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vas-exif-")); dirs.push(dir);
    const app = buildApp(config(dir));
    const response = await app.inject({ method: "GET", url: "/api/photography-profiles" });
    const profile = response.json().profiles[0];
    const source = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#786f65" } }).png().toBuffer();
    const derivative = await createArchivalDerivative(source, {
      profile,
      narrativeAt: "2026-07-12T18:30:00.000Z",
      generatedAt: "2026-07-12T19:00:00.000Z",
      assetId: "asset_test",
      characterId: "char_mara",
      promptRecipeId: "prompt_test"
    });
    const metadata = await sharp(derivative.buffer).metadata();
    expect(metadata.format).toBe("jpeg");
    expect(metadata.density).toBe(300);
    expect(metadata.exif).toBeDefined();
    expect(metadata.exif?.toString("latin1")).toContain("Canon EOS 5D Mark IV");
    expect(metadata.exif?.toString("latin1")).toContain("synthetic image");
    expect(derivative.exif.IFD2.UserComment).toBe(
      "VAS camera simulation: Canon EOS 5D Mark IV; profile VAS Canon 5D Editorial v1; synthetic image."
    );
    expect(metadata.xmp?.toString()).toContain('vas:CameraSimulation="true"');
    expect(metadata.xmp?.toString()).toContain("photography_profile_vas_canon_5d_editorial_v1");
    await app.close();
  });
});
