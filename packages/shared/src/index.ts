import { z } from "zod";

export const apiHealthSchema = z.object({
  ok: z.boolean(),
  service: z.literal("virtual-agency-api"),
  version: z.string(),
  timestamp: z.string(),
  dataDir: z.string()
});

export type ApiHealth = z.infer<typeof apiHealthSchema>;

export const runStatusSchema = z.enum([
  "queued",
  "running",
  "waiting_for_provider",
  "needs_review",
  "completed",
  "failed",
  "cancelled"
]);

export type RunStatus = z.infer<typeof runStatusSchema>;

export const runTypeSchema = z.enum([
  "character_birth",
  "daily_activity",
  "prompt_generation",
  "image_generation",
  "image_analysis",
  "draft_packaging",
  "feedback_reflection",
  "canon_evolution",
  "identity_training",
  "life_planning",
  "experience_execution",
  "memory_consolidation"
]);

export type RunType = z.infer<typeof runTypeSchema>;

export const runEventTypeSchema = z.enum([
  "run.created",
  "run.started",
  "scheduler.checked",
  "scheduler.triggered",
  "automation.step",
  "automation.decision",
  "automation.warning",
  "context.loaded",
  "activity.proposed",
  "activity.selected",
  "brief.created",
  "prompt.generated",
  "routing.classified",
  "routing.override_applied",
  "routing.blocked",
  "identity.qa_override",
  "provider.requested",
  "provider.fallback",
  "provider.completed",
  "provider.failed",
  "image.generated",
  "image.analyzed",
  "draft.created",
  "draft.voice_reviewed",
  "review.required",
  "human.approved",
  "human.rejected",
  "export.created",
  "feedback.logged",
  "reflection.generated",
  "memory.proposed",
  "life.initialized",
  "life.context_loaded",
  "arc.proposed",
  "experience.proposed",
  "scene.proposed",
  "scene.prompt_compiled",
  "emotion.transitioned",
  "memory.recorded",
  "memory.reinforced",
  "experience.completed",
  "canon_update.proposed",
  "constitution_patch.proposed",
  "run.completed",
  "run.failed"
]);

export type RunEventType = z.infer<typeof runEventTypeSchema>;

export const characterStatusSchema = z.enum([
  "idea",
  "briefed",
  "generating",
  "analyzing",
  "draft_ready",
  "needs_review",
  "approved",
  "exported",
  "published",
  "feedback_logged",
  "reflection_complete"
]);

export type CharacterStatus = z.infer<typeof characterStatusSchema>;

const boundedUnit = z.number().min(0).max(1);

export const lifeModeSchema = z.enum(["off", "assisted", "autonomous"]);
export const lifeArcStatusSchema = z.enum(["proposed", "approved", "active", "completed", "cancelled"]);
export const experienceStatusSchema = z.enum(["proposed", "approved", "producing", "completed", "cancelled"]);
export const experienceSceneStatusSchema = z.enum(["proposed", "approved", "ready", "generating", "generated", "selected", "rejected"]);
export const memoryTypeSchema = z.enum(["episodic", "emotional", "preference", "relationship", "possession", "belief"]);
export const memoryLifecycleSchema = z.enum(["active", "retracted"]);

export const needStateSchema = z.object({
  rest: boundedUnit,
  socialConnection: boundedUnit,
  novelty: boundedUnit,
  solitude: boundedUnit,
  creativity: boundedUnit,
  security: boundedUnit
});

export const needDeltaSchema = z.object({
  rest: z.number().min(-1).max(1).default(0),
  socialConnection: z.number().min(-1).max(1).default(0),
  novelty: z.number().min(-1).max(1).default(0),
  solitude: z.number().min(-1).max(1).default(0),
  creativity: z.number().min(-1).max(1).default(0),
  security: z.number().min(-1).max(1).default(0)
});

export const emotionInputSchema = z.object({
  primary: z.string().trim().min(1).max(80),
  secondary: z.array(z.string().trim().min(1).max(80)).max(6).default([]),
  valence: z.number().min(-1).max(1),
  arousal: boundedUnit,
  intensity: boundedUnit,
  cause: z.string().trim().min(1).max(500),
  visibleExpression: z.string().trim().min(1).max(500),
  expectedDurationMinutes: z.number().int().min(0).max(60 * 24 * 30).default(240)
});

export const characterLifeProfileInputSchema = z.object({
  mode: lifeModeSchema.default("assisted"),
  timeZone: z.string().trim().min(1).default("America/Los_Angeles"),
  baselineValence: z.number().min(-1).max(1).default(0.15),
  baselineArousal: boundedUnit.default(0.45),
  resilience: boundedUnit.default(0.55),
  sensitivity: boundedUnit.default(0.5),
  expressiveness: boundedUnit.default(0.55),
  emotionalPersistence: boundedUnit.default(0.5),
  needWeights: needStateSchema.default({
    rest: 0.7,
    socialConnection: 0.6,
    novelty: 0.65,
    solitude: 0.5,
    creativity: 0.7,
    security: 0.65
  })
});

export const lifeArcInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  premise: z.string().trim().min(1).max(2000),
  narrativeStartAt: z.string().datetime({ offset: true }),
  narrativeEndAt: z.string().datetime({ offset: true }),
  timeZone: z.string().trim().min(1),
  emotionalDirection: z.array(z.string().trim().min(1).max(120)).max(8).default([]),
  status: lifeArcStatusSchema.default("proposed")
}).refine((value) => Date.parse(value.narrativeEndAt) >= Date.parse(value.narrativeStartAt), {
  message: "Life arc end must not precede its start",
  path: ["narrativeEndAt"]
});

export const experienceInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(3000),
  activityType: z.string().trim().min(1).max(120),
  narrativeStartAt: z.string().datetime({ offset: true }),
  narrativeEndAt: z.string().datetime({ offset: true }),
  timeZone: z.string().trim().min(1),
  placeId: z.string().trim().min(1).nullable().default(null),
  participants: z.array(z.string().trim().min(1).max(160)).max(12).default([]),
  plannedEmotionalTone: z.array(z.string().trim().min(1).max(120)).max(8).default([]),
  predictedOutcome: emotionInputSchema,
  needDeltas: needDeltaSchema.default({ rest: 0, socialConnection: 0, novelty: 0, solitude: 0, creativity: 0, security: 0 }),
  continuityRationale: z.string().trim().min(1).max(2000),
  memoryCallbackIds: z.array(z.string().trim().min(1)).max(3).default([]),
  status: experienceStatusSchema.default("proposed")
}).refine((value) => Date.parse(value.narrativeEndAt) >= Date.parse(value.narrativeStartAt), {
  message: "Experience end must not precede its start",
  path: ["narrativeEndAt"]
});

export const experienceSceneInputSchema = z.object({
  sequence: z.number().int().min(1).max(100),
  title: z.string().trim().min(1).max(160),
  action: z.string().trim().min(1).max(1200),
  pose: z.string().trim().min(1).max(800),
  expression: z.string().trim().min(1).max(800),
  framing: z.string().trim().min(1).max(500),
  cameraDirection: z.string().trim().min(1).max(800),
  photographyProfileId: z.string().trim().min(1).nullable().default(null),
  wardrobeId: z.string().trim().min(1).nullable().default(null),
  emotionalBeat: z.string().trim().min(1).max(800),
  continuityDetails: z.array(z.string().trim().min(1).max(500)).max(12).default([]),
  status: experienceSceneStatusSchema.default("proposed")
});

export const photographyProfileStatusSchema = z.enum(["draft", "active", "retired"]);

export const photographyCaptureSchema = z.object({
  cameraMake: z.string().trim().min(1).max(120),
  cameraModel: z.string().trim().min(1).max(160),
  lensModel: z.string().trim().min(1).max(200),
  focalLengthMm: z.number().positive().max(1200),
  aperture: z.number().positive().max(64),
  shutterSpeed: z.string().trim().min(1).max(40),
  iso: z.number().int().min(25).max(204800),
  focusBehavior: z.string().trim().min(1).max(500),
  lightingStyle: z.string().trim().min(1).max(800),
  colorIntent: z.string().trim().min(1).max(800)
});

export const photographyFinishSchema = z.object({
  exposureStops: z.number().min(-2).max(2).default(0),
  contrastFactor: z.number().min(0).max(2).default(1),
  temperature: z.number().min(-100).max(100).default(0),
  grainScale: z.number().min(0.25).max(2).default(0.5),
  grainStrength: z.number().min(0).max(10).default(0),
  grainSaturation: z.number().min(0).max(2).default(0.5),
  grainToe: z.number().min(-0.2).max(0.5).default(0),
  sharpenAmount: z.number().min(0).max(1).default(0),
  jpegQuality: z.number().int().min(80).max(100).default(96),
  preserveRaw: z.boolean().default(true),
  archivalFormat: z.literal("jpeg").default("jpeg")
});

export const photographyExifSchema = z.object({
  simulation: z.literal(true).default(true),
  make: z.string().trim().min(1).max(120),
  model: z.string().trim().min(1).max(160),
  lensModel: z.string().trim().min(1).max(200),
  artist: z.string().trim().min(1).max(160).default("Virtual Agency Studio"),
  software: z.string().trim().min(1).max(160).default("Virtual Agency Studio"),
  imageDescription: z.string().trim().min(1).max(1000),
  rights: z.string().trim().max(500).default("")
});

export const photographyProfileInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120),
  version: z.number().int().min(1).default(1),
  status: photographyProfileStatusSchema.default("draft"),
  description: z.string().trim().min(1).max(2000),
  brandTags: z.array(z.string().trim().min(1).max(80)).min(1).max(16),
  capture: photographyCaptureSchema,
  finish: photographyFinishSchema,
  exif: photographyExifSchema,
  positivePrompt: z.string().trim().min(1).max(4000),
  negativePrompt: z.string().trim().min(1).max(3000),
  comfyWorkflowId: z.string().trim().min(1).nullable().default(null),
  isDefault: z.boolean().default(false)
});

export const memoryCandidateSchema = z.object({
  type: memoryTypeSchema,
  body: z.string().trim().min(1).max(1600),
  confidence: boundedUnit.default(0.75),
  importance: z.number().int().min(1).max(5).default(3),
  emotionalValence: z.number().min(-1).max(1).default(0),
  intensity: boundedUnit.default(0.5),
  reusable: z.boolean().default(true),
  canonCandidate: z.boolean().default(false),
  canonRationale: z.string().trim().max(1000).nullable().default(null)
});

export const lifeArcProposalSchema = z.object({
  arc: lifeArcInputSchema,
  rationale: z.string().trim().min(1).max(2000)
});

export const experienceProposalSchema = z.object({
  experience: experienceInputSchema,
  scenes: z.array(experienceSceneInputSchema).min(1).max(8),
  rationale: z.string().trim().min(1).max(2000)
});

export type LifeMode = z.infer<typeof lifeModeSchema>;
export type NeedState = z.infer<typeof needStateSchema>;
export type NeedDelta = z.infer<typeof needDeltaSchema>;
export type EmotionInput = z.infer<typeof emotionInputSchema>;
export type CharacterLifeProfileInput = z.infer<typeof characterLifeProfileInputSchema>;
export type LifeArcInput = z.infer<typeof lifeArcInputSchema>;
export type ExperienceInput = z.infer<typeof experienceInputSchema>;
export type ExperienceSceneInput = z.infer<typeof experienceSceneInputSchema>;
export type MemoryCandidate = z.infer<typeof memoryCandidateSchema>;
export type PhotographyCapture = z.infer<typeof photographyCaptureSchema>;
export type PhotographyFinish = z.infer<typeof photographyFinishSchema>;
export type PhotographyExif = z.infer<typeof photographyExifSchema>;
export type PhotographyProfileInput = z.infer<typeof photographyProfileInputSchema>;
export * from "./booking.js";
