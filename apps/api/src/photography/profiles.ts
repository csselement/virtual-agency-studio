import { randomUUID } from "node:crypto";
import { photographyProfileInputSchema, type PhotographyProfileInput } from "@virtual-agency/shared";
import type { AppDatabase } from "../db/database";

export const DEFAULT_PHOTOGRAPHY_PROFILE_ID = "photography_profile_vas_canon_5d_editorial_v1";
export const DEFAULT_PHOTOGRAPHY_WORKFLOW_ID = "comfy_workflow_flux2_character_lora_canon_5d_v1";

export interface PhotographyProfileRecord extends PhotographyProfileInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

type ProfileRow = Record<string, unknown>;

function parseJson<T>(value: unknown, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    return fallback;
  }
}

function parseRow(row: ProfileRow): PhotographyProfileRecord {
  const profile = photographyProfileInputSchema.parse({
    name: row.name,
    slug: row.slug,
    version: Number(row.version),
    status: row.status,
    description: row.description,
    brandTags: parseJson(row.brand_tags_json, []),
    capture: parseJson(row.capture_json, {}),
    finish: parseJson(row.finish_json, {}),
    exif: parseJson(row.exif_json, {}),
    positivePrompt: row.positive_prompt,
    negativePrompt: row.negative_prompt,
    comfyWorkflowId: row.comfy_workflow_id ? String(row.comfy_workflow_id) : null,
    isDefault: Number(row.is_default ?? 0) === 1
  });
  return {
    ...profile,
    id: String(row.id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export const defaultCanonPhotographyProfile: PhotographyProfileInput = photographyProfileInputSchema.parse({
  name: "VAS Canon 5D Editorial v1",
  slug: "vas-canon-5d-editorial",
  version: 1,
  status: "active",
  description: "The first VAS house photography profile: realistic international editorial capture with restrained digital finishing and identity-safe texture.",
  brandTags: ["fashionable", "bold", "potent", "attitude", "creative", "international", "professional"],
  capture: {
    cameraMake: "Canon",
    cameraModel: "Canon EOS 5D Mark IV",
    lensModel: "Canon EF 85mm f/1.4L IS USM",
    focalLengthMm: 85,
    aperture: 2.8,
    shutterSpeed: "1/500",
    iso: 100,
    focusBehavior: "precise focus on the eyes and facial plane, realistic optical falloff, restrained depth of field",
    lightingStyle: "professional editorial lighting with controlled highlights, dimensional shadows, and believable practical or natural light",
    colorIntent: "neutral-warm Canon-inspired digital color, healthy skin tone separation, restrained saturation, and gentle highlight roll-off"
  },
  finish: {
    exposureStops: 0,
    contrastFactor: 1.04,
    temperature: 2,
    grainScale: 0.5,
    grainStrength: 0.12,
    grainSaturation: 0.35,
    grainToe: 0.015,
    sharpenAmount: 0.12,
    jpegQuality: 96,
    preserveRaw: true,
    archivalFormat: "jpeg"
  },
  exif: {
    simulation: true,
    make: "Canon",
    model: "Canon EOS 5D Mark IV",
    lensModel: "Canon EF 85mm f/1.4L IS USM",
    artist: "Virtual Agency Studio",
    software: "Virtual Agency Studio",
    imageDescription: "AI-generated VAS editorial image. Camera and lens metadata describe an intentional simulated capture profile, not a physical camera exposure.",
    rights: "Virtual Agency Studio archival derivative"
  },
  positivePrompt: [
    "professional international fashion editorial photograph",
    "simulated Canon EOS 5D Mark IV capture",
    "Canon EF 85mm prime lens at f/2.8, ISO 100, 1/500 second",
    "realistic optical depth of field and subject separation",
    "natural skin texture with preserved pores and fine facial detail",
    "controlled highlights, dimensional shadows, restrained microcontrast",
    "fashionable, bold, potent, creative, international, professional agency photography"
  ].join(", "),
  negativePrompt: [
    "plastic skin", "waxy face", "excessive skin smoothing", "artificial pore pattern",
    "oversharpening", "clarity halos", "synthetic bokeh", "excessive HDR",
    "crushed shadows", "blown highlights", "orange teal filter", "CGI rendering", "illustration"
  ].join(", "),
  comfyWorkflowId: null,
  isDefault: true
});

export function seedDefaultPhotographyProfile(db: AppDatabase) {
  const existing = getPhotographyProfile(db, DEFAULT_PHOTOGRAPHY_PROFILE_ID);
  if (existing) return existing;
  return upsertPhotographyProfile(db, defaultCanonPhotographyProfile, DEFAULT_PHOTOGRAPHY_PROFILE_ID);
}

export function listPhotographyProfiles(db: AppDatabase) {
  return (db.prepare("select * from photography_profiles order by is_default desc, status, name, version desc").all() as ProfileRow[]).map(parseRow);
}

export function getPhotographyProfile(db: AppDatabase, id: string) {
  const row = db.prepare("select * from photography_profiles where id = ?").get(id) as ProfileRow | undefined;
  return row ? parseRow(row) : undefined;
}

export function getDefaultPhotographyProfile(db: AppDatabase) {
  const row = db.prepare("select * from photography_profiles where is_default = 1 and status = 'active' limit 1").get() as ProfileRow | undefined;
  return row ? parseRow(row) : undefined;
}

export function upsertPhotographyProfile(db: AppDatabase, raw: unknown, profileId?: string) {
  const input = photographyProfileInputSchema.parse(raw);
  const id = profileId ?? `photography_profile_${randomUUID()}`;
  const timestamp = new Date().toISOString();
  if (input.isDefault) db.prepare("update photography_profiles set is_default = 0, updated_at = ? where id <> ?").run(timestamp, id);
  db.prepare(
    `insert into photography_profiles
      (id,name,slug,version,status,description,brand_tags_json,capture_json,finish_json,exif_json,
       positive_prompt,negative_prompt,comfy_workflow_id,is_default,created_at,updated_at)
     values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     on conflict(id) do update set
       name=excluded.name,slug=excluded.slug,version=excluded.version,status=excluded.status,
       description=excluded.description,brand_tags_json=excluded.brand_tags_json,capture_json=excluded.capture_json,
       finish_json=excluded.finish_json,exif_json=excluded.exif_json,positive_prompt=excluded.positive_prompt,
       negative_prompt=excluded.negative_prompt,comfy_workflow_id=excluded.comfy_workflow_id,
       is_default=excluded.is_default,updated_at=excluded.updated_at`
  ).run(
    id, input.name, input.slug, input.version, input.status, input.description,
    JSON.stringify(input.brandTags), JSON.stringify(input.capture), JSON.stringify(input.finish), JSON.stringify(input.exif),
    input.positivePrompt, input.negativePrompt, input.comfyWorkflowId, input.isDefault ? 1 : 0, timestamp, timestamp
  );
  return getPhotographyProfile(db, id)!;
}

export function activatePhotographyProfile(db: AppDatabase, id: string, makeDefault = false) {
  const current = getPhotographyProfile(db, id);
  if (!current) throw new Error(`Photography profile not found: ${id}`);
  return upsertPhotographyProfile(db, { ...current, status: "active", isDefault: makeDefault || current.isDefault }, id);
}

export function linkDefaultPhotographyWorkflow(db: AppDatabase, workflowId = DEFAULT_PHOTOGRAPHY_WORKFLOW_ID) {
  const profile = seedDefaultPhotographyProfile(db);
  return upsertPhotographyProfile(db, { ...profile, comfyWorkflowId: workflowId, status: "active", isDefault: true }, profile.id);
}
