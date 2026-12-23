import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { evaluateIdentity } from "./identityEvaluator";
import type { ApiConfig } from "../config";
import type { AppDatabase } from "../db/database";
import { getAsset, getCharacter, insertReferenceImage, listReferenceImages } from "../db/repositories";
import type { RunService } from "../runs/runService";

export const identityPackStatuses = ["building", "calibrating", "active", "retired"] as const;
export const identityReferenceRoles = [
  "legacy_origin",
  "face_primary",
  "face_angle",
  "body_primary",
  "body_angle",
  "expression",
  "style_only"
] as const;

export interface IdentityPackSummary {
  id: string;
  character_id: string;
  version: number;
  status: string;
  body_canon: Record<string, unknown>;
  face_threshold: number | null;
  calibration: Record<string, unknown>;
  regression: Record<string, unknown>;
  activated_at: string | null;
  created_at: string;
  updated_at: string;
  references?: ReturnType<typeof listReferenceImages>;
  coverage?: ReturnType<typeof identityPackCoverage>;
}

type Row = Record<string, unknown>;

function now() {
  return new Date().toISOString();
}

function parseObject(value: unknown) {
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function parsePack(row: Row): IdentityPackSummary {
  return {
    id: String(row.id),
    character_id: String(row.character_id),
    version: Number(row.version),
    status: String(row.status),
    body_canon: parseObject(row.body_canon_json),
    face_threshold: row.face_threshold === null || row.face_threshold === undefined ? null : Number(row.face_threshold),
    calibration: parseObject(row.calibration_json),
    regression: parseObject(row.regression_json),
    activated_at: row.activated_at ? String(row.activated_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at)
  };
}

export function getIdentityPack(db: AppDatabase, packId: string) {
  const row = db.prepare("select * from identity_packs where id = ?").get(packId) as Row | undefined;
  if (!row) return undefined;
  const pack = parsePack(row);
  pack.references = listReferenceImages(db, pack.character_id).filter((reference) => reference.identity_pack_id === pack.id);
  pack.coverage = identityPackCoverage(pack.references);
  if (pack.calibration.anchorId && !pack.calibration.labels) {
    pack.calibration.labels = Object.fromEntries((db.prepare("select coalesce(asset_id,reference_image_id) as id,label from identity_calibration_samples where identity_pack_id=?").all(packId) as Row[]).map(r=>[r.id,r.label]));
  }
  return pack;
}

export function listIdentityPacks(db: AppDatabase, characterId: string) {
  return (db.prepare("select * from identity_packs where character_id = ? order by version desc").all(characterId) as Row[])
    .map((row) => getIdentityPack(db, String(row.id))!);
}

export function getActiveIdentityPack(db: AppDatabase, characterId: string) {
  const row = db.prepare("select id from identity_packs where character_id = ? and status = 'active' limit 1").get(characterId) as { id: string } | undefined;
  return row ? getIdentityPack(db, row.id) : undefined;
}

export function createIdentityPack(db: AppDatabase, characterId: string) {
  if (!getCharacter(db, characterId)) throw new Error("Character not found");
  const timestamp = now();
  const version = Number((db.prepare("select coalesce(max(version), 0) + 1 as version from identity_packs where character_id = ?").get(characterId) as { version: number }).version);
  const packId = `identity_pack_${randomUUID()}`;
  db.prepare(
    "insert into identity_packs (id, character_id, version, status, body_canon_json, calibration_json, created_at, updated_at) values (?, ?, ?, 'building', '{}', '{}', ?, ?)"
  ).run(packId, characterId, version, timestamp, timestamp);
  if (version === 1) {
    db.prepare("update reference_images set identity_pack_id = ?, role = 'legacy_origin', is_primary = 0 where character_id = ? and status = 'approved' and identity_pack_id is null and role not in ('prop','calibration_negative')")
      .run(packId, characterId);
    db.prepare("update assets set identity_gate_status = 'legacy_unverified' where character_id = ? and kind = 'generated_image'").run(characterId);
  }
  return getIdentityPack(db, packId)!;
}

export function updateBodyCanon(db: AppDatabase, packId: string, bodyCanon: Record<string, unknown>) {
  const pack = getIdentityPack(db, packId);
  if (!pack) throw new Error("Identity pack not found");
  if (pack.status === "active" || pack.status === "retired") throw new Error("Active or retired packs are immutable");
  db.prepare("update identity_packs set body_canon_json = ?, updated_at = ? where id = ?")
    .run(JSON.stringify(bodyCanon), now(), packId);
  return getIdentityPack(db, packId)!;
}

export function identityPackCoverage(references: ReturnType<typeof listReferenceImages>) {
  const approved = references.filter((reference) => reference.status === "approved" && !["prop","calibration_negative"].includes(reference.role));
  const has = (role: string, view?: string) => approved.some((reference) => reference.role === role && (!view || reference.view === view));
  const expressionCount = approved.filter((reference) => reference.role === "expression").length;
  const requirements = {
    facePrimary: has("face_primary", "front"),
    faceFront: has("face_angle", "front"),
    faceThreeQuarterLeft: has("face_angle", "three-quarter-left"),
    faceThreeQuarterRight: has("face_angle", "three-quarter-right"),
    faceProfileLeft: has("face_angle", "profile-left"),
    faceProfileRight: has("face_angle", "profile-right"),
    expressions: expressionCount >= 2,
    bodyPrimary: has("body_primary", "front"),
    bodyThreeQuarterLeft: has("body_angle", "three-quarter-left"),
    bodyThreeQuarterRight: has("body_angle", "three-quarter-right"),
    bodySide: has("body_angle", "side"),
    bodyBack: has("body_angle", "back"),
    bodySeated: has("body_angle", "seated")
  };
  return {
    approvedCount: approved.length,
    requirements,
    complete: Object.values(requirements).every(Boolean),
    trainingReady: approved.filter((reference) => !["legacy_origin", "style_only"].includes(reference.role)).length >= 12
  };
}

export function reviewIdentityReference(
  db: AppDatabase,
  config: ApiConfig,
  packId: string,
  referenceId: string,
  input: { status: "approved" | "rejected"; role?: string; view?: string | null; assetId?: string | null }
) {
  const pack = getIdentityPack(db, packId);
  if (!pack) throw new Error("Identity pack not found");
  let targetId = referenceId;
  if (input.assetId) {
    const asset = getAsset(db, input.assetId);
    if (!asset?.file_path || asset.character_id !== pack.character_id) throw new Error("Pack candidate asset not found");
    if (input.status === "approved" && input.role !== "face_primary") {
      const analysis = db.prepare("select face_similarity, face_count from asset_analysis where asset_id = ? order by created_at desc limit 1").get(asset.id) as { face_similarity: number | null; face_count: number | null } | undefined;
      if (!analysis || analysis.face_count !== 1 || analysis.face_similarity === null || !Number.isFinite(analysis.face_similarity)) {
        throw new Error("Candidate must have one usable face and a valid objective similarity result before approval");
      }
      if (pack.face_threshold !== null && asset.identity_gate_status !== "passed") {
        throw new Error("Only candidates with a passing calibrated identity gate may become supporting references");
      }
    }
    const buffer = readFileSync(join(config.dataDir, asset.file_path));
    const promoted = insertReferenceImage(db, {
      characterId: pack.character_id,
      filePath: asset.file_path,
      originalName: basename(asset.file_path),
      mimeType: asset.mime_type ?? "image/png",
      sizeBytes: asset.size_bytes,
      status: input.status,
      identityPackId: pack.id,
      role: input.role ?? "style_only",
      view: input.view ?? null,
      sourceType: "generated_derivative",
      parentReferenceId: pack.references?.find((reference) => reference.role === "face_primary")?.id ?? pack.references?.find((reference) => reference.role === "legacy_origin")?.id ?? null,
      sha256: createHash("sha256").update(buffer).digest("hex"),
      isPrimary: input.role === "face_primary" || input.role === "body_primary" ? 1 : 0
    });
    targetId = promoted.id;
  } else {
    const reference = pack.references?.find((item) => item.id === referenceId);
    if (!reference) throw new Error("Identity reference not found");
    db.prepare("update reference_images set status = ?, role = coalesce(?, role), view = ?, updated_at = ? where id = ? and identity_pack_id = ?")
      .run(input.status, input.role ?? null, input.view ?? reference.view, now(), referenceId, pack.id);
  }
  if (input.status === "approved" && (input.role === "face_primary" || input.role === "body_primary")) {
    db.prepare("update reference_images set is_primary = 0 where identity_pack_id = ? and role = ? and id <> ?").run(pack.id, input.role, targetId);
    db.prepare("update reference_images set is_primary = 1 where id = ?").run(targetId);
  }
  const updated = getIdentityPack(db, pack.id)!;
  if (updated.coverage?.complete && updated.status === "building") {
    db.prepare("update identity_packs set status = 'calibrating', updated_at = ? where id = ?").run(now(), pack.id);
  }
  return getIdentityPack(db, pack.id)!;
}

export function calibrationAnchor(pack: IdentityPackSummary) {
  const approved = pack.references?.filter(r => r.status === "approved") ?? [];
  return approved.find(r => r.role === "face_primary" && r.is_primary === 1)
    ?? approved.find(r => r.role === "legacy_origin");
}

export function getPreviewIdentityPack(db: AppDatabase, characterId: string) {
  const row = db.prepare("select id from identity_packs where character_id = ? and status = 'calibrating' and face_threshold is not null order by version desc limit 1").get(characterId) as {id:string} | undefined;
  const pack = row && getIdentityPack(db,row.id);
  const anchor = pack && calibrationAnchor(pack);
  if (pack && anchor && pack.calibration.enoughSamples && pack.calibration.separated &&
      pack.calibration.anchorId === anchor.id && pack.calibration.anchorHash === anchor.sha256) return pack;
}

type Label = {assetId?: string | null; referenceImageId?: string | null; label: "approved" | "rejected"};

export async function measureCalibration(db: AppDatabase, config: ApiConfig, packId: string, labels: Label[]) {
  const pack = getIdentityPack(db, packId);
  const anchor = pack && calibrationAnchor(pack);
  if (!pack || !anchor) throw Error("Select an approved face reference first.");
  if (!labels.length || labels.length > 64) throw Error("Select between 1 and 64 labelled frames.");
  const references = listReferenceImages(db, pack.character_id);
  const samples = [];
  const previous = db.prepare("select asset_id,reference_image_id from identity_calibration_samples where identity_pack_id=?").all(packId) as Row[];
  const seen = new Set<string>([createHash("sha256").update(readFileSync(join(config.dataDir,anchor.file_path))).digest("hex")]);
  for (const r of previous) {
    const prior = r.asset_id ? getAsset(db,String(r.asset_id)) : references.find(ref=>ref.id===r.reference_image_id);
    if (prior?.file_path && prior.character_id===pack.character_id) seen.add(createHash("sha256").update(readFileSync(join(config.dataDir,prior.file_path))).digest("hex"));
  }
  for (const label of labels) {
    if (!!label.assetId === !!label.referenceImageId || !["approved","rejected"].includes(label.label)) throw Error("Expected a single labelled frame.");
    const row = label.assetId ? getAsset(db,label.assetId) : references.find(r => r.id === label.referenceImageId);
    if (!row?.file_path || row.character_id !== pack.character_id || row.id === anchor.id || ("role" in row && row.role === "prop")) throw Error("Invalid calibration frame.");
    const path = join(config.dataDir,row.file_path);
    const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
    if (hash === anchor.sha256 || seen.has(hash)) throw Error("Duplicate calibration image.");
    seen.add(hash);
    const score = await evaluateIdentity(config.identityEvaluatorUrl,join(config.dataDir,anchor.file_path),path);
    if (score.faceCount !== 1 || score.similarity == null) throw Error("Each calibration frame must contain one measurable face.");
    samples.push({...label,similarity:score.similarity});
  }
  const current = getIdentityPack(db,packId);
  if (!current || calibrationAnchor(current)?.id !== anchor.id || current.updated_at !== pack.updated_at) throw Error("Pack changed while comparing faces.");
  return addCalibrationSamples(db,packId,samples,{anchorId:anchor.id,anchorHash:anchor.sha256});
}

export function addCalibrationSamples(
  db: AppDatabase,
  packId: string,
  samples: Array<{ assetId?: string | null; referenceImageId?: string | null; label: "approved" | "rejected"; similarity: number }>,
  measured?: {anchorId:string;anchorHash?:string|null}
) {
  const pack = getIdentityPack(db, packId);
  if (!pack) throw new Error("Identity pack not found");
  if (["active","retired"].includes(pack.status)) throw Error("Active or retired packs are immutable");
  const existing = db.prepare("select asset_id,reference_image_id from identity_calibration_samples where identity_pack_id=?").all(packId) as Row[];
  if (existing.length && (pack.calibration.anchorId !== measured?.anchorId || pack.calibration.anchorHash !== measured?.anchorHash)) throw Error("Cannot mix calibration sources or portraits.");
  const used = new Set(existing.map(r=>r.asset_id ?? r.reference_image_id));
  for (const s of samples) {
    if (!Number.isFinite(s.similarity) || s.similarity < -1 || s.similarity > 1 || !["approved","rejected"].includes(s.label)) throw Error("Invalid calibration sample");
    const id = s.assetId ?? s.referenceImageId;
    if (id && used.has(id)) throw Error("Duplicate calibration sample");
    if (id) used.add(id);
  }
  const insert = db.prepare(
    "insert into identity_calibration_samples (id, identity_pack_id, asset_id, reference_image_id, label, similarity, created_at) values (?, ?, ?, ?, ?, ?, ?)"
  );
  db.exec("savepoint calibration");
  try {
    for (const sample of samples) insert.run(`calibration_${randomUUID()}`, packId, sample.assetId ?? null, sample.referenceImageId ?? null, sample.label, sample.similarity, now());
    const result = calibrateIdentityPack(db, packId, measured);
    db.exec("release calibration");
    return result;
  } catch (error) {
    db.exec("rollback to calibration; release calibration");
    throw error;
  }
}

export function calibrateIdentityPack(db: AppDatabase, packId: string, measured?: {anchorId:string;anchorHash?:string|null}) {
  const pack = getIdentityPack(db, packId);
  if (!pack) throw new Error("Identity pack not found");
  const rows = db.prepare("select label, similarity from identity_calibration_samples where identity_pack_id = ?").all(packId) as Array<{ label: string; similarity: number }>;
  const approved = rows.filter((row) => row.label === "approved").map((row) => Number(row.similarity));
  const rejected = rows.filter((row) => row.label === "rejected").map((row) => Number(row.similarity));
  const minimumApproved = approved.length ? Math.min(...approved) : null;
  const maximumRejected = rejected.length ? Math.max(...rejected) : null;
  const enoughSamples = approved.length >= 5 && rejected.length >= 5;
  const separated = minimumApproved !== null && maximumRejected !== null && minimumApproved > maximumRejected;
  const threshold = enoughSamples && separated ? maximumRejected! + (minimumApproved! - maximumRejected!) * 0.6 : null;
  const calibration = { ...measured, approvedCount: approved.length, rejectedCount: rejected.length, minimumApproved, maximumRejected, enoughSamples, separated };
  db.prepare("update identity_packs set face_threshold = ?, calibration_json = ?, status = ?, updated_at = ? where id = ?")
    .run(threshold, JSON.stringify(calibration), pack.status === "building" ? "calibrating" : pack.status, now(), packId);
  return getIdentityPack(db, packId)!;
}

export function activateIdentityPack(db: AppDatabase, packId: string) {
  const pack = getIdentityPack(db, packId);
  if (!pack) throw new Error("Identity pack not found");
  if (pack.calibration.anchorId && pack.calibration.anchorId !== calibrationAnchor(pack)?.id) throw Error("Recalibrate against the primary portrait before activation.");
  if (!pack.coverage?.complete) throw new Error("Identity pack is missing required approved views");
  if (!pack.coverage.trainingReady) throw new Error("Identity pack needs at least 12 approved training-eligible references");
  if (pack.face_threshold === null || pack.calibration.enoughSamples !== true || pack.calibration.separated !== true) {
    throw new Error("Identity pack calibration is incomplete or overlapping");
  }
  const requiredBodyCanon = ["heightImpression", "frame", "shoulderWidth", "torsoToLegRatio", "posture", "silhouette", "naturalHairLength", "naturalHairColor", "distinguishingTraits"];
  const missingBodyCanon = requiredBodyCanon.filter((key) => !String(pack.body_canon[key] ?? "").trim());
  if (missingBodyCanon.length) throw new Error(`Body canon is incomplete: ${missingBodyCanon.join(", ")}`);
  if (pack.regression.passed !== true) throw new Error("The fixed identity regression matrix must pass before pack activation");
  const compatiblePulidWorkflow = db.prepare(
    "select id from comfy_workflows where status = 'active' and identity_method = 'pulid_flux' and base_model_family = 'flux' and reference_image_node is not null and reference_image_input is not null limit 1"
  ).get();
  const compatibleLoraWorkflow = db.prepare(
    "select id from comfy_workflows where status = 'active' and identity_method = 'lora_flux2' and base_model_family = 'flux2' and lora_model_node is not null and lora_model_input is not null and lora_strength_node is not null and lora_strength_input is not null limit 1"
  ).get();
  const acceptedLora = (db.prepare("select acceptance_json from character_lora_models where identity_pack_id = ? and status = 'registered' order by created_at desc limit 1").get(packId) as { acceptance_json?: string } | undefined);
  const loraAcceptance = parseObject(acceptedLora?.acceptance_json);
  const loraAccepted = loraAcceptance.fixedRegressionPassed === true
    && loraAcceptance.packOnlyBaselinePassed === true
    && loraAcceptance.noWardrobeOverfit === true;
  if (!compatiblePulidWorkflow && !(compatibleLoraWorkflow && loraAccepted)) {
    throw new Error("Pack activation requires either a validated Flux PuLID workflow or a validated FLUX.2 LoRA workflow with an accepted registered character LoRA");
  }
  const timestamp = now();
  db.prepare("update identity_packs set status = 'retired', updated_at = ? where character_id = ? and status = 'active'").run(timestamp, pack.character_id);
  db.prepare("update identity_packs set status = 'active', activated_at = ?, updated_at = ? where id = ?").run(timestamp, timestamp, packId);
  db.prepare("insert into settings (key, value, updated_at) values ('identityEnforcementMode', 'enforced', ?) on conflict(key) do update set value = excluded.value, updated_at = excluded.updated_at")
    .run(timestamp);
  return getIdentityPack(db, packId)!;
}

export function recordIdentityRegression(db: AppDatabase, packId: string, input: { scenes: Array<{ name: string; attempts: number; passed: boolean }>; knownDriftFalseAccepts: number }) {
  const pack = getIdentityPack(db, packId);
  if (!pack) throw new Error("Identity pack not found");
  if (pack.status === "active" || pack.status === "retired") throw new Error("Active or retired packs are immutable");
  const required = ["close-up", "three-quarter", "profile", "seated", "standing-full-body", "varied-lighting", "work", "travel"];
  const covered = new Set(input.scenes.filter((scene) => scene.passed && scene.attempts >= 1 && scene.attempts <= 3).map((scene) => scene.name));
  const missing = required.filter((name) => !covered.has(name));
  const regression = { scenes: input.scenes, knownDriftFalseAccepts: input.knownDriftFalseAccepts, missing, passed: missing.length === 0 && input.knownDriftFalseAccepts === 0, recordedAt: now() };
  db.prepare("update identity_packs set regression_json = ?, updated_at = ? where id = ?").run(JSON.stringify(regression), now(), packId);
  return getIdentityPack(db, packId)!;
}

export const candidateStages = {
  face_master: [0.8, 1, 1.2].flatMap((identityWeight) => [42, 314159].map((seed) => ({
    seed,
    identityWeight,
    role: "face_primary",
    view: "front",
    prompt: "neutral front-facing half-bust identity master, even daylight, plain warm gray background, 50 to 85mm portrait framing, dark tailored blazer, white blouse, side-parted brunette hair, minimal jewelry, no props, no beauty enhancement, natural skin texture"
  }))),
  face_angles: [
    ["front", "front-facing neutral portrait"],
    ["three-quarter-left", "three-quarter left portrait"],
    ["three-quarter-right", "three-quarter right portrait"],
    ["profile-left", "left profile portrait"],
    ["profile-right", "right profile portrait"],
    ["expression", "front-facing restrained natural expression portrait"],
    ["expression", "three-quarter restrained natural expression portrait"]
  ].flatMap(([view, prompt]) => [42, 314159, 271828].map((seed) => ({ seed, identityWeight: 1, role: view === "expression" ? "expression" : "face_angle", view, prompt }))),
  body_master: [42, 314159, 271828, 8675309, 161803, 57721].map((seed) => ({
    seed, identityWeight: 1, role: "body_primary", view: "front",
    prompt: "front-facing full-body neutral standing reference, fitted non-revealing executive outfit, plain warm gray background, even daylight, natural posture, no props"
  })),
  body_angles: [
    ["three-quarter-left", "full-body three-quarter left neutral standing reference"],
    ["three-quarter-right", "full-body three-quarter right neutral standing reference"],
    ["side", "full-body side neutral standing reference"],
    ["back", "full-body exact back neutral standing reference, head and body facing directly away from camera"],
    ["seated", "full-body seated three-quarter neutral reference"]
  ].flatMap(([view, prompt]) => [42, 314159, 271828].map((seed) => ({ seed, identityWeight: 1, role: "body_angle", view, prompt })))
} as const;

export function exportTrainingPack(db: AppDatabase, config: ApiConfig, runService: RunService, packId: string) {
  const pack = getIdentityPack(db, packId);
  if (!pack) throw new Error("Identity pack not found");
  if (!pack.coverage?.trainingReady) throw new Error("Identity pack is not training-ready");
  const eligible = (pack.references ?? []).filter((reference) => reference.status === "approved" && !["legacy_origin", "style_only", "prop", "calibration_negative"].includes(reference.role));
  const run = runService.createRun({ characterId: pack.character_id, type: "identity_training", title: "Identity LoRA Training Export" });
  runService.updateRunStatus(run.id, "running");
  const exportName = `identity-pack-${pack.character_id}-${pack.version}`;
  const exportDir = join(config.dataDir, "exports", exportName);
  mkdirSync(exportDir, { recursive: true });
  const files = eligible.map((reference, index) => {
    const fileName = `${String(index + 1).padStart(2, "0")}-${reference.role}-${reference.view ?? "unspecified"}-${basename(reference.file_path)}`;
    copyFileSync(join(config.dataDir, reference.file_path), join(exportDir, fileName));
    return { fileName, referenceId: reference.id, role: reference.role, view: reference.view, sha256: reference.sha256 };
  });
  const manifest = {
    characterId: pack.character_id,
    identityPackId: pack.id,
    version: pack.version,
    bodyCanon: pack.body_canon,
    baseModel: "FLUX.1-dev-compatible",
    triggerToken: `vas_${pack.character_id.replace(/[^a-z0-9]/gi, "_")}`,
    imageCount: files.length,
    files
  };
  writeFileSync(join(exportDir, "training-manifest.json"), JSON.stringify(manifest, null, 2));
  writeFileSync(join(exportDir, "README.md"), "Operator-controlled training package. Train externally, import through a private model registry, then register the resulting LoRA in VAS.\n");
  runService.attachRunArtifact(run.id, "identity_training_package", "Identity LoRA Training Package", { exportPath: `exports/${exportName}`, manifest });
  runService.appendRunEvent(run.id, "export.created", "Approved identity pack exported for operator-controlled LoRA training.", { exportPath: `exports/${exportName}`, imageCount: files.length });
  runService.appendRunEvent(run.id, "review.required", "Upload the trained LoRA to a private registry, import it into Comfy Cloud, then register it in VAS.");
  runService.updateRunStatus(run.id, "needs_review");
  return { run, exportPath: `exports/${exportName}`, manifest };
}

export function listLoraModels(db: AppDatabase, characterId: string) {
  return db.prepare("select * from character_lora_models where character_id = ? order by created_at desc").all(characterId);
}

export function registerLoraModel(db: AppDatabase, input: {
  characterId: string; identityPackId: string; comfyModelName: string; registryReference?: string | null; sha256: string;
  baseModel: string; triggerToken: string; strength?: number; trainingNotes?: string | null;
  acceptance?: { fixedRegressionPassed?: boolean; packOnlyBaselinePassed?: boolean; noWardrobeOverfit?: boolean };
}) {
  const pack = getIdentityPack(db, input.identityPackId);
  if (!pack || pack.character_id !== input.characterId) throw new Error("Identity pack not found for character");
  const timestamp = now();
  const modelId = `lora_${randomUUID()}`;
  db.prepare(
    `insert into character_lora_models
      (id, character_id, identity_pack_id, comfy_model_name, registry_reference, sha256, base_model, trigger_token, strength, training_notes, acceptance_json, status, created_at, updated_at)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'registered', ?, ?)`
  ).run(modelId, input.characterId, input.identityPackId, input.comfyModelName, input.registryReference ?? null, input.sha256, input.baseModel, input.triggerToken, input.strength ?? 0.8, input.trainingNotes ?? null, JSON.stringify(input.acceptance ?? {}), timestamp, timestamp);
  return db.prepare("select * from character_lora_models where id = ?").get(modelId);
}

export function activateLoraModel(db: AppDatabase, characterId: string, modelId: string) {
  const model = db.prepare("select * from character_lora_models where id = ? and character_id = ?").get(modelId, characterId) as Row | undefined;
  if (!model) throw new Error("LoRA model not found");
  const acceptance = parseObject(model.acceptance_json);
  if (acceptance.fixedRegressionPassed !== true || acceptance.packOnlyBaselinePassed !== true || acceptance.noWardrobeOverfit !== true) {
    throw new Error("LoRA activation requires a passing regression, pack-only baseline comparison, and wardrobe/background overfit check");
  }
  const pack = getActiveIdentityPack(db, characterId);
  if (!pack || pack.id !== String(model.identity_pack_id)) throw new Error("LoRA model must match the active identity pack");
  const timestamp = now();
  db.prepare("update character_lora_models set status = 'registered', updated_at = ? where character_id = ? and status = 'active'").run(timestamp, characterId);
  db.prepare("update character_lora_models set status = 'active', activated_at = ?, updated_at = ? where id = ?").run(timestamp, timestamp, modelId);
  return db.prepare("select * from character_lora_models where id = ?").get(modelId);
}

export function getActiveLoraModel(db: AppDatabase, characterId: string) {
  return db.prepare("select * from character_lora_models where character_id = ? and status = 'active' limit 1").get(characterId) as Row | undefined;
}

export function getLoraModel(db: AppDatabase, modelId: string) {
  return db.prepare("select * from character_lora_models where id = ? limit 1").get(modelId) as Row | undefined;
}

export function listWritingExemplars(db: AppDatabase, characterId: string) {
  return db.prepare("select * from character_writing_exemplars where character_id = ? order by platform, created_at desc").all(characterId);
}

export function insertWritingExemplar(db: AppDatabase, input: { characterId: string; platform: string; kind: string; body: string; status?: string }) {
  const timestamp = now();
  const exemplarId = `exemplar_${randomUUID()}`;
  db.prepare("insert into character_writing_exemplars (id, character_id, platform, kind, body, status, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(exemplarId, input.characterId, input.platform, input.kind, input.body, input.status ?? "draft", timestamp, timestamp);
  return db.prepare("select * from character_writing_exemplars where id = ?").get(exemplarId);
}
