import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { migrateDatabase, openDatabase } from "../db/database";
import { insertCharacter, insertReferenceImage, upsertComfyWorkflow } from "../db/repositories";
import { preflightComfyIdentityWorkflow } from "../providers/comfyWorkflows";
import { getPreviewIdentityPack, activateIdentityPack, addCalibrationSamples, createIdentityPack, recordIdentityRegression, updateBodyCanon } from "./identityPacks";

afterEach(() => vi.restoreAllMocks());

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "vas-identity-"));
  const db = openDatabase({ databaseUrl: join(dir, "agency.sqlite") });
  migrateDatabase(db);
  const character = insertCharacter(db, { name: "Mara Ellison" });
  insertReferenceImage(db, { characterId: character.id, filePath: "assets/mara-origin.png", originalName: "mara-origin.png", mimeType: "image/png", sizeBytes: 100, status: "approved", role: "legacy_origin", sha256: "origin" });
  const pack = createIdentityPack(db, character.id);
  return { dir, db, character, pack, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

describe("Identity Packs", () => {
  it("enforces primary uniqueness and activates only after coverage, calibration, regression, body canon, and Flux PuLID setup", () => {
    const context = fixture();
    try {
      const roles: Array<[string, string, number]> = [
        ["face_primary", "front", 1], ["face_angle", "front", 0], ["face_angle", "three-quarter-left", 0],
        ["face_angle", "three-quarter-right", 0], ["face_angle", "profile-left", 0], ["face_angle", "profile-right", 0],
        ["expression", "front", 0], ["expression", "three-quarter-left", 0], ["body_primary", "front", 1],
        ["body_angle", "three-quarter-left", 0], ["body_angle", "three-quarter-right", 0], ["body_angle", "side", 0],
        ["body_angle", "seated", 0]
      ];
      for (const [role, view, isPrimary] of roles) {
        insertReferenceImage(context.db, { characterId: context.character.id, identityPackId: context.pack.id, filePath: `assets/${role}-${view}.png`, originalName: `${role}.png`, mimeType: "image/png", sizeBytes: 100, status: "approved", role, view, isPrimary, sha256: `${role}-${view}` });
      }
      expect(() => insertReferenceImage(context.db, { characterId: context.character.id, identityPackId: context.pack.id, filePath: "assets/duplicate.png", originalName: "duplicate.png", mimeType: "image/png", sizeBytes: 100, status: "approved", role: "face_primary", view: "front", isPrimary: 1 })).toThrow();

      updateBodyCanon(context.db, context.pack.id, {
        heightImpression: "average-tall", frame: "slender athletic", shoulderWidth: "moderate", torsoToLegRatio: "balanced",
        posture: "upright relaxed", silhouette: "long clean line", naturalHairLength: "below shoulder", naturalHairColor: "dark brunette", distinguishingTraits: "side part"
      });
      const calibrated = addCalibrationSamples(context.db, context.pack.id, [
        ...[0.82, 0.81, 0.8, 0.79, 0.78].map((similarity) => ({ label: "approved" as const, similarity })),
        ...[0.42, 0.43, 0.44, 0.45, 0.46].map((similarity) => ({ label: "rejected" as const, similarity }))
      ]);
      expect(calibrated.face_threshold).toBeGreaterThan(0.46);
      expect(calibrated.face_threshold).toBeLessThan(0.78);
      recordIdentityRegression(context.db, context.pack.id, {
        scenes: ["close-up", "three-quarter", "profile", "seated", "standing-full-body", "varied-lighting", "work", "travel"].map((name) => ({ name, attempts: 3, passed: true })),
        knownDriftFalseAccepts: 0
      });
      upsertComfyWorkflow(context.db, {
        name: "Flux PuLID production", workflow: { "1": { class_type: "PulidFluxApply", inputs: { image: "mara.png" } }, "2": { class_type: "FluxGuidance", inputs: {} }, "3": { class_type: "SaveImage", inputs: {} } },
        referenceImageNode: "1", referenceImageInput: "image", outputNodeIds: ["3"], defaultForTiers: ["sfw_standard"], status: "active"
      });
      expect(() => activateIdentityPack(context.db, context.pack.id)).toThrow("missing required approved views");
      insertReferenceImage(context.db, {
        characterId: context.character.id, identityPackId: context.pack.id, filePath: "assets/body_angle-back.png",
        originalName: "body_angle-back.png", mimeType: "image/png", sizeBytes: 100, status: "approved",
        role: "body_angle", view: "back", isPrimary: 0, sha256: "body_angle-back"
      });
      const active = activateIdentityPack(context.db, context.pack.id);
      expect(active.status).toBe("active");
      expect(context.db.prepare("select value from settings where key = 'identityEnforcementMode'").get()).toMatchObject({ value: "enforced" });
    } finally {
      context.close();
    }
  });

  it("blocks overlapping calibration groups", () => {
    const context = fixture();
    try {
      const pack = addCalibrationSamples(context.db, context.pack.id, [
        ...[0.6, 0.61, 0.62, 0.63, 0.64].map((similarity) => ({ label: "approved" as const, similarity })),
        ...[0.58, 0.59, 0.6, 0.61, 0.62].map((similarity) => ({ label: "rejected" as const, similarity }))
      ]);
      expect(pack.face_threshold).toBeNull();
      expect(pack.calibration.separated).toBe(false);
    } finally {
      context.close();
    }
  });
});

describe("Comfy identity preflight", () => {
  it("fails closed for mixed SDXL/IPAdapter workflows", async () => {
    const result = await preflightComfyIdentityWorkflow({ workflow: { "1": { class_type: "IPAdapterFaceIDSDXL", inputs: {} }, "2": { class_type: "PulidFluxApply", inputs: {} } }, baseUrl: "https://cloud.comfy.org", apiKey: "test" });
    expect(result).toMatchObject({ ready: false, setupRequired: true });
    expect(result.error).toContain("SDXL");
  });

  it("checks every required node class through object_info", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ PulidFluxApply: {}, FluxGuidance: {} }), { status: 200 }));
    const result = await preflightComfyIdentityWorkflow({ workflow: { "1": { class_type: "PulidFluxApply", inputs: {} }, "2": { class_type: "FluxGuidance", inputs: {} }, "3": { class_type: "SaveImage", inputs: {} } }, baseUrl: "https://cloud.comfy.org", apiKey: "test" });
    expect(result.ready).toBe(false);
    expect(result.missingNodeClasses).toEqual(["SaveImage"]);
  });
});

it("only applies a preview calibration to its approved portrait and protects it from manual edits", () => {
  const { db, pack, character, close } = fixture();
  try {
    const face = pack.references![0];
    const matches = [0.68,0.71,0.72,0.75,0.77].map(similarity=>({label:"approved" as const,similarity}));
    const controls = [0.10,0.12,0.14,0.20,0.25].map(similarity=>({label:"rejected" as const,similarity}));
    addCalibrationSamples(db,pack.id,[...matches,...controls],{anchorId:face.id,anchorHash:face.sha256});
    expect(getPreviewIdentityPack(db,character.id)?.face_threshold).toBeCloseTo(0.508);
    expect(() => addCalibrationSamples(db,pack.id,controls)).toThrow(/mix/);
    db.prepare("update reference_images set status='rejected' where id=?").run(face.id);
    expect(getPreviewIdentityPack(db,character.id)).toBeUndefined();
  } finally { close(); }
});
it("does not count a duplicate or partial batch", () => {
  const {db,pack,close} = fixture();
  try {
    const row = {assetId:"a",label:"approved" as const,similarity:0.72};
    expect(()=>addCalibrationSamples(db,pack.id,[row,row])).toThrow(/Duplicate/);
    expect(db.prepare("select count(*) as n from identity_calibration_samples").get()).toMatchObject({n:0});
  } finally { close(); }
});
