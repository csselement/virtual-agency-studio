import {
  characterLifeProfileInputSchema,
  emotionInputSchema,
  experienceInputSchema,
  experienceSceneInputSchema,
  lifeArcInputSchema,
  memoryCandidateSchema,
  type CharacterLifeProfileInput,
  type ExperienceInput,
  type ExperienceSceneInput,
  type MemoryCandidate,
} from "@virtual-agency/shared";
import type { ApiConfig } from "../config";
import type { AppDatabase } from "../db/database";
import {
  getAsset,
  getCharacterDetail,
  getPromptRecipe,
  insertContentBrief,
  insertIdentityProposal,
  insertPromptRecipe,
} from "../db/repositories";
import type { RunService } from "../runs/runService";
import type { RunEventType, RunType } from "../runs/types";
import { getDefaultPhotographyProfile, getPhotographyProfile } from "../photography/profiles";
import { applyNeedDeltas, evolveEmotion } from "./emotionEngine";
import { buildLifeContext, proposeArc, proposeExperience } from "./planner";
import {
  attachSceneAsset,
  getExperience,
  getExperienceSceneAsset,
  getLatestEmotion,
  getLifeArc,
  getLifeDetail,
  getLifeProfile,
  getLifeState,
  getScene,
  insertEmotionSnapshot,
  insertExperience,
  insertLifeArc,
  insertLifeState,
  insertScene,
  listLifeMemories,
  listScenes,
  updateExperience,
  updateLifeArc,
  updateLifeMemory,
  updateLifeState,
  updateScene,
  upsertLifeMemory,
  upsertLifeProfile,
  type ExperienceRecord,
  type ExperienceSceneRecord,
  type LifeArcRecord,
} from "./repositories";

const event = (value: string) => value as RunEventType;
const runType = (value: string) => value as RunType;
const now = () => new Date().toISOString();

function ensureCharacter(db: AppDatabase, characterId: string) {
  const character = getCharacterDetail(db, characterId);
  if (!character) throw new Error(`Character not found: ${characterId}`);
  return character;
}

function validateChronology(
  input: { narrativeStartAt: string; narrativeEndAt: string },
  boundaries?: { start: string; end: string },
) {
  const start = Date.parse(input.narrativeStartAt),
    end = Date.parse(input.narrativeEndAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start)
    throw new Error("Narrative end must not precede narrative start.");
  if (
    boundaries &&
    (start < Date.parse(boundaries.start) || end > Date.parse(boundaries.end))
  )
    throw new Error("Experience must fall within its Life Arc dates.");
}

export class LifeService {
  constructor(
    private readonly db: AppDatabase,
    private readonly config: ApiConfig,
    private readonly runs: RunService,
  ) {}

  detail(characterId: string) {
    ensureCharacter(this.db, characterId);
    return getLifeDetail(this.db, characterId);
  }

  initialize(
    characterId: string,
    raw: Partial<CharacterLifeProfileInput> = {},
  ) {
    const character = ensureCharacter(this.db, characterId);
    if (getLifeProfile(this.db, characterId)) return this.detail(characterId);
    const input = characterLifeProfileInputSchema.parse(raw);
    const activeConstitution =
      character.constitutions.find((item) => item.is_active === 1) ??
      character.constitutions[0] ??
      null;
    const planningRun = this.runs.createRun({
      characterId,
      type: runType("life_planning"),
      title: `${character.name} Life Engine Initialization`,
    });
    this.runs.updateRunStatus(planningRun.id, "running");
    const timestamp = now();
    this.db.exec("begin");
    try {
      upsertLifeProfile(
        this.db,
        characterId,
        input,
        activeConstitution?.id ?? null,
      );
      insertLifeState(this.db, characterId, input.timeZone, timestamp, {
        rest: 0.7,
        socialConnection: 0.6,
        novelty: 0.55,
        solitude: 0.6,
        creativity: 0.65,
        security: 0.75,
      });
      insertEmotionSnapshot(this.db, {
        characterId,
        sourceRunId: planningRun.id,
        phase: "baseline",
        narrativeAt: timestamp,
        emotion: {
          primary: "contentment",
          secondary: ["curiosity"],
          valence: input.baselineValence,
          arousal: input.baselineArousal,
          intensity: 0.35,
          cause: "Life Engine baseline initialized by the agency director.",
          visibleExpression: "relaxed, attentive expression",
          expectedDurationMinutes: 480,
        },
        calculation: { source: "life_profile", version: "life-emotion-v1" },
      });
      this.runs.appendRunEvent(
        planningRun.id,
        event("life.initialized"),
        "Life Profile, narrative state, and emotional baseline were initialized.",
        { characterId, mode: input.mode },
      );
      this.db.exec("commit");
      this.runs.completeRun(
        planningRun.id,
        "Life Engine initialization completed.",
      );
      return this.detail(characterId);
    } catch (error) {
      this.db.exec("rollback");
      this.runs.failRun(
        planningRun.id,
        error instanceof Error ? error.message : "Life initialization failed",
      );
      throw error;
    }
  }

  updateProfile(characterId: string, raw: Partial<CharacterLifeProfileInput>) {
    const character = ensureCharacter(this.db, characterId),
      current = getLifeProfile(this.db, characterId);
    if (!current)
      throw new Error("Initialize the Life Engine before editing its profile.");
    const input = characterLifeProfileInputSchema.parse({
      ...current,
      ...raw,
      mode: raw.mode === "autonomous" ? "assisted" : (raw.mode ?? current.mode),
    });
    const activeConstitution =
      character.constitutions.find((item) => item.is_active === 1) ??
      character.constitutions[0] ??
      null;
    return upsertLifeProfile(
      this.db,
      characterId,
      input,
      activeConstitution?.id ?? null,
    );
  }

  createArc(
    characterId: string,
    raw: unknown,
    planningRunId: string | null = null,
  ) {
    ensureCharacter(this.db, characterId);
    const input = lifeArcInputSchema.parse(raw);
    validateChronology(input);
    return insertLifeArc(this.db, characterId, input, planningRunId);
  }

  async proposeArc(characterId: string) {
    const character = ensureCharacter(this.db, characterId);
    if (!getLifeProfile(this.db, characterId)) this.initialize(characterId);
    const run = this.runs.createRun({
      characterId,
      type: runType("life_planning"),
      title: `${character.name} Life Arc Proposal`,
    });
    this.runs.updateRunStatus(run.id, "running");
    this.runs.appendRunEvent(
      run.id,
      event("life.context_loaded"),
      "Loaded Constitution, identity, emotional state, memories, and recent experiences.",
      { characterId },
    );
    try {
      const { proposal, context } = await proposeArc(
        this.db,
        this.config,
        this.runs,
        run.id,
        characterId,
      );
      const arc = this.createArc(
        characterId,
        { ...proposal.arc, status: "proposed" },
        run.id,
      );
      this.runs.appendRunEvent(
        run.id,
        event("arc.proposed"),
        `Proposed Life Arc: ${arc.title}.`,
        { arcId: arc.id, rationale: proposal.rationale },
      );
      this.runs.attachRunArtifact(
        run.id,
        "life_arc_proposal",
        "Life Arc Proposal",
        {
          arc,
          rationale: proposal.rationale,
          contextIds: {
            memories: context.memories.map((item) => item.id),
            identityPack: context.identityPack?.id ?? null,
          },
        },
      );
      this.runs.appendRunEvent(
        run.id,
        "review.required",
        "The Life Arc requires director approval.",
        { arcId: arc.id },
      );
      return {
        run: this.runs.updateRunStatus(run.id, "needs_review"),
        arc,
        rationale: proposal.rationale,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Life Arc planning failed";
      this.runs.failRun(run.id, message);
      throw error;
    }
  }

  patchArc(id: string, input: Partial<LifeArcRecord>) {
    const current = getLifeArc(this.db, id);
    if (!current) throw new Error(`Life arc not found: ${id}`);
    validateChronology({
      narrativeStartAt: input.narrativeStartAt ?? current.narrativeStartAt,
      narrativeEndAt: input.narrativeEndAt ?? current.narrativeEndAt,
    });
    return updateLifeArc(this.db, id, input);
  }
  reviewArc(id: string, decision: "approved" | "rejected" | "active") {
    const arc = getLifeArc(this.db, id);
    if (!arc) throw new Error(`Life arc not found: ${id}`);
    const status = decision === "rejected" ? "cancelled" : decision;
    if (arc.status === status) return arc;
    const updated = updateLifeArc(this.db, id, { status });
    if (arc.planningRunId) {
      this.runs.recordRunDecision(arc.planningRunId, `arc.${decision}`);
      this.runs.appendRunEvent(
        arc.planningRunId,
        decision === "rejected" ? "human.rejected" : "human.approved",
        `Life Arc ${decision}.`,
        { arcId: id },
      );
      if (decision !== "rejected")
        this.runs.completeRun(
          arc.planningRunId,
          "Life Arc approved by the director.",
        );
    }
    return updated;
  }

  createExperience(
    arcId: string,
    raw: unknown,
    planningRunId: string | null = null,
  ) {
    const arc = getLifeArc(this.db, arcId);
    if (!arc) throw new Error(`Life arc not found: ${arcId}`);
    const input = experienceInputSchema.parse(raw);
    validateChronology(input, {
      start: arc.narrativeStartAt,
      end: arc.narrativeEndAt,
    });
    const allowed = new Set(
      listLifeMemories(this.db, arc.characterId)
        .filter((item) => item.lifecycle_status === "active")
        .map((item) => String(item.id)),
    );
    for (const id of input.memoryCallbackIds)
      if (!allowed.has(id))
        throw new Error(`Unknown active memory callback: ${id}`);
    const experience = insertExperience(
      this.db,
      arc.characterId,
      arc.id,
      input,
      planningRunId,
    );
    for (const id of input.memoryCallbackIds)
      this.db
        .prepare(
          `insert or ignore into experience_context_links (id,experience_id,context_type,context_id,reason,created_at) values (lower(hex(randomblob(16))),?,'memory',?,'Planner-selected continuity callback',?)`,
        )
        .run(experience.id, id, now());
    return experience;
  }

  async proposeExperience(arcId: string) {
    const arc = getLifeArc(this.db, arcId);
    if (!arc) throw new Error(`Life arc not found: ${arcId}`);
    if (!["approved", "active"].includes(arc.status))
      throw new Error("Approve the Life Arc before proposing experiences.");
    const run = this.runs.createRun({
      characterId: arc.characterId,
      type: runType("life_planning"),
      title: `${arc.title} Experience Proposal`,
    });
    this.runs.updateRunStatus(run.id, "running");
    this.runs.appendRunEvent(
      run.id,
      event("life.context_loaded"),
      "Loaded current life context for experience planning.",
      { arcId },
    );
    try {
      const { proposal, context } = await proposeExperience(
        this.db,
        this.config,
        this.runs,
        run.id,
        arc.characterId,
        arc,
      );
      this.db.exec("begin");
      let experience;
      try {
        experience = this.createExperience(
          arcId,
          { ...proposal.experience, status: "proposed" },
          run.id,
        );
        for (const scene of proposal.scenes)
          insertScene(this.db, experience.id, { ...scene, status: "proposed" });
        this.db.exec("commit");
      } catch (error) {
        this.db.exec("rollback");
        throw error;
      }
      this.runs.appendRunEvent(
        run.id,
        event("experience.proposed"),
        `Proposed experience: ${experience.title}.`,
        { experienceId: experience.id, arcId },
      );
      for (const scene of listScenes(this.db, experience.id))
        this.runs.appendRunEvent(
          run.id,
          event("scene.proposed"),
          `Proposed scene: ${scene.title}.`,
          { experienceId: experience.id, sceneId: scene.id },
        );
      this.runs.attachRunArtifact(
        run.id,
        "experience_proposal",
        "Experience and Scene Proposal",
        {
          experience,
          scenes: listScenes(this.db, experience.id),
          rationale: proposal.rationale,
          contextMemoryIds: context.memories.map((item) => item.id),
        },
      );
      this.runs.appendRunEvent(
        run.id,
        "review.required",
        "The experience and scenes require director approval.",
        { experienceId: experience.id },
      );
      return {
        run: this.runs.updateRunStatus(run.id, "needs_review"),
        experience: {
          ...experience,
          scenes: listScenes(this.db, experience.id),
        },
        rationale: proposal.rationale,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Experience planning failed";
      this.runs.failRun(run.id, message);
      throw error;
    }
  }

  patchExperience(id: string, input: Partial<ExperienceRecord>) {
    const current = getExperience(this.db, id);
    if (!current) throw new Error(`Experience not found: ${id}`);
    const arc = getLifeArc(this.db, current.lifeArcId)!;
    validateChronology(
      {
        narrativeStartAt: input.narrativeStartAt ?? current.narrativeStartAt,
        narrativeEndAt: input.narrativeEndAt ?? current.narrativeEndAt,
      },
      { start: arc.narrativeStartAt, end: arc.narrativeEndAt },
    );
    return updateExperience(this.db, id, input);
  }
  reviewExperience(id: string, decision: "approved" | "rejected") {
    const current = getExperience(this.db, id);
    if (!current) throw new Error(`Experience not found: ${id}`);
    const status = decision === "approved" ? "approved" : "cancelled";
    if (current.status === status) return current;
    if (current.status !== "proposed") throw new Error("This experience has already been reviewed.");
    const updated = updateExperience(this.db, id, { status });
    if (current.planningRunId) {
      this.runs.recordRunDecision(
        current.planningRunId,
        `experience.${decision}`,
      );
      this.runs.appendRunEvent(
        current.planningRunId,
        decision === "approved" ? "human.approved" : "human.rejected",
        `Experience ${decision}.`,
        { experienceId: id },
      );
      this.runs.completeRun(current.planningRunId, `Experience ${decision}.`);
    }
    return updated;
  }
  createScene(experienceId: string, raw: unknown) {
    if (!getExperience(this.db, experienceId))
      throw new Error(`Experience not found: ${experienceId}`);
    return insertScene(
      this.db,
      experienceId,
      experienceSceneInputSchema.parse(raw),
    );
  }
  patchScene(id: string, input: Partial<ExperienceSceneRecord>) {
    return updateScene(this.db, id, input);
  }
  reviewScene(id: string, decision: "approved" | "rejected") {
    const scene = getScene(this.db, id);
    if (!scene) throw new Error(`Experience scene not found: ${id}`);
    const status = decision === "approved" ? "approved" : "rejected";
    if (scene.status === status) return scene;
    return updateScene(this.db, id, { status });
  }

  createBooking(sceneId: string) {
    const scene = getScene(this.db, sceneId);
    if (!scene) throw new Error(`Experience scene not found: ${sceneId}`);
    if (!["approved", "ready"].includes(scene.status))
      throw new Error("Approve the scene before creating a booking.");
    const experience = getExperience(this.db, scene.experienceId)!;
    if (!["approved", "producing"].includes(experience.status)) throw new Error("Bookings require an approved, open experience.");
    const arc = getLifeArc(this.db, experience.lifeArcId)!;
    const character = ensureCharacter(this.db, experience.characterId);
    const context = buildLifeContext(this.db, character.id);
    const photographyProfile = scene.photographyProfileId
      ? getPhotographyProfile(this.db, scene.photographyProfileId)
      : getDefaultPhotographyProfile(this.db);
    if (!photographyProfile) throw new Error("An active Photography Profile is required before creating a booking.");
    if (!scene.photographyProfileId) updateScene(this.db, scene.id, { photographyProfileId: photographyProfile.id });
    const emotion = getLatestEmotion(this.db, character.id);
    const memoryMap = new Map(context.memories.map((item) => [item.id, item]));
    const callbacks = experience.memoryCallbackIds
      .map((id) => memoryMap.get(id))
      .filter(Boolean);
    const run = this.runs.createRun({
      characterId: character.id,
      type: "prompt_generation",
      title: `Life Booking: ${scene.title}`,
    });
    this.runs.updateRunStatus(run.id, "running");
    const brief = insertContentBrief(this.db, {
      characterId: character.id,
      runId: run.id,
      goal: `Document ${experience.title} as one coherent lived experience.`,
      platformTargets: "Instagram",
      contentPillar: experience.activityType,
      visualDirection: `${scene.action}. ${scene.framing}. ${scene.cameraDirection}. Photography profile: ${photographyProfile.name}.`,
      captionAngle: experience.continuityRationale,
      disclosureFlags: "synthetic media disclosure",
      desiredOutputs: "Identity-consistent editorial image and caption",
      photographyProfileId: photographyProfile.id,
      body: {
        source: "life_engine",
        arcId: arc.id,
        experienceId: experience.id,
        sceneId: scene.id,
        photographyProfileId: photographyProfile.id,
      },
    });
    this.db
      .prepare(
        "update content_briefs set life_arc_id=?,experience_id=?,experience_scene_id=?,photography_profile_id=? where id=?",
      )
      .run(arc.id, experience.id, scene.id, photographyProfile.id, brief.id);
    const constitution =
      character.constitutions.find((item) => item.is_active === 1) ??
      character.constitutions[0];
    const appearance =
      character.appearanceProfiles.find((item) => item.is_active === 1) ??
      character.appearanceProfiles[0];
    const blocks = {
      characterCore: `${character.name}, one adult woman, the same established person across every scene.`,
      constitution: constitution
        ? "Behavioral continuity only: composed, precise, direct, humane, and calm under pressure. Do not infer a workplace, props, or wardrobe from personality."
        : "No active Constitution.",
      appearance: context.identityPack
        ? "Physical identity comes from the approved Identity Pack and trained character LoRA. Preserve permanent facial and body traits. The scene wardrobe and location override any default presentation examples in the Appearance Bible."
        : appearance?.body ?? "No active Appearance Bible.",
      identityContract:
        "Preserve approved face identity, body canon, apparent adult age, hair identity, and permanent distinguishing features. Do not introduce new permanent traits.",
      lifeContext: `Arc: ${arc.title}. Experience: ${experience.title}. Narrative time: ${experience.narrativeStartAt}. Emotion: ${emotion?.primary ?? "neutral"}; ${scene.expression}.`,
      scene: `${scene.action}. Pose: ${scene.pose}. Framing: ${scene.framing}. Camera: ${scene.cameraDirection}. Emotional beat: ${scene.emotionalBeat}.`,
      photographyDirection: `${photographyProfile.positivePrompt}. Focus behavior: ${photographyProfile.capture.focusBehavior}. Lighting: ${photographyProfile.capture.lightingStyle}. Color intent: ${photographyProfile.capture.colorIntent}.`,
      continuity: scene.continuityDetails.join(", "),
      memoryCallbacks: callbacks.length
        ? "Apply approved memories only as subtle emotional subtext. Do not visualize their original locations, props, people, or wardrobe."
        : "",
      negativePrompt: [
        "identity drift, inconsistent face, changed permanent features, duplicate character, extra limbs, malformed hands, text, watermark",
        photographyProfile.negativePrompt,
      ].join(", "),
    };
    const finalPrompt = [
      `CHARACTER CORE\n${blocks.characterCore}`,
      `CONSTITUTION\n${blocks.constitution}`,
      `APPEARANCE BIBLE\n${blocks.appearance}`,
      `IDENTITY LOCK\n${blocks.identityContract}`,
      `LIFE CONTEXT\n${blocks.lifeContext}`,
      `SCENE\n${blocks.scene}`,
      `PHOTOGRAPHY DIRECTION\n${blocks.photographyDirection}`,
      blocks.memoryCallbacks
        ? `MEMORY CALLBACKS\n${blocks.memoryCallbacks}`
        : "",
      `CONTINUITY\n${blocks.continuity}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    const recipe = insertPromptRecipe(this.db, {
      characterId: character.id,
      runId: run.id,
      contentBriefId: brief.id,
      constitutionVersionId: constitution?.id ?? null,
      appearanceProfileId: appearance?.id ?? null,
      finalPrompt,
      negativePrompt: blocks.negativePrompt,
      recipe: {
        blocks,
        sourceCharacterSummary: character.summary ?? null,
        sourceConstitution: constitution?.body ?? null,
        sourceAppearanceBible: appearance?.body ?? null,
        sourceMemoryCallbacks: callbacks.map((item) => ({ id: item?.id, body: item?.body })),
        lineage: {
          lifeArcId: arc.id,
          experienceId: experience.id,
          experienceSceneId: scene.id,
          emotionSnapshotId: emotion?.id ?? null,
          memoryCallbackIds: experience.memoryCallbackIds,
          constitutionVersionId: constitution?.id ?? null,
          appearanceProfileId: appearance?.id ?? null,
          identityPackId: context.identityPack?.id ?? null,
          photographyProfileId: photographyProfile.id,
          photographyProfileVersion: photographyProfile.version,
          photographyCapture: photographyProfile.capture,
          photographyFinish: photographyProfile.finish,
          photographyExif: photographyProfile.exif,
          photographyWorkflowId: photographyProfile.comfyWorkflowId,
          narrativeAt: experience.narrativeStartAt,
        },
        compilerVersion: "life-prompt-v2-photography",
      },
    });
    this.db
      .prepare(
        "update prompt_recipes set experience_scene_id=?,emotion_snapshot_id=?,photography_profile_id=?,compiler_version='life-prompt-v2-photography' where id=?",
      )
      .run(scene.id, emotion?.id ?? null, photographyProfile.id, recipe.id);
    updateScene(this.db, scene.id, { status: "ready" });
    this.runs.appendRunEvent(
      run.id,
      event("scene.prompt_compiled"),
      "Compiled an approved Life scene into the existing Booking Desk prompt recipe.",
      {
        arcId: arc.id,
        experienceId: experience.id,
        sceneId: scene.id,
        briefId: brief.id,
        promptRecipeId: recipe.id,
        photographyProfileId: photographyProfile.id,
        photographyProfileVersion: photographyProfile.version,
      },
    );
    this.runs.attachRunArtifact(
      run.id,
      "life_booking",
      "Life Booking Lineage",
      {
        arcId: arc.id,
        experienceId: experience.id,
        sceneId: scene.id,
        briefId: brief.id,
        promptRecipeId: recipe.id,
      },
    );
    this.runs.completeRun(run.id, "Life scene booking created.");
    const persistedRecipe = getPromptRecipe(this.db, recipe.id) ?? recipe;
    return {
      run,
      brief,
      recipe: persistedRecipe,
      scene: updateScene(this.db, scene.id, { status: "ready" }),
    };
  }

  completeExperience(
    id: string,
    input: {
      selectedAssetIds?: string[];
      undocumented?: boolean;
      outcome?: unknown;
      memories?: unknown[];
    },
  ) {
    const experience = getExperience(this.db, id);
    if (!experience) throw new Error(`Experience not found: ${id}`);
    if (experience.status === "completed")
      return {
        experience,
        detail: this.detail(experience.characterId),
        idempotent: true,
      };
    if (!["approved", "producing"].includes(experience.status))
      throw new Error(
        "Only an approved or producing experience can be completed.",
      );
    const selected = input.selectedAssetIds ?? [];
    if (selected.length && input.undocumented) throw new Error("Choose photos or private completion, not both.");
    if (!selected.length && !input.undocumented)
      throw new Error(
        "Select identity-approved documentary evidence or mark the experience undocumented.",
      );
    for (const assetId of selected) {
      const asset = getAsset(this.db, assetId);
      if (!asset || asset.character_id !== experience.characterId)
        throw new Error(
          `Selected asset does not belong to this character: ${assetId}`,
        );
      if (!["passed", "legacy_verified"].includes(asset.identity_gate_status))
        throw new Error(
          `Selected asset has not passed the identity gate: ${assetId}`,
        );
      if (!getExperienceSceneAsset(this.db, id, assetId))
        throw new Error(
          `Selected asset is not linked to a scene in this experience: ${assetId}`,
        );
    }
    const profile = getLifeProfile(this.db, experience.characterId)!;
    const state = getLifeState(this.db, experience.characterId)!;
    const previous = getLatestEmotion(this.db, experience.characterId)!;
    const outcome = emotionInputSchema.parse(
      input.outcome ?? experience.predictedOutcome,
    );
    const run = this.runs.createRun({
      characterId: experience.characterId,
      type: runType("experience_execution"),
      title: `Complete Experience: ${experience.title}`,
    });
    this.runs.updateRunStatus(run.id, "running");
    try {
      this.db.exec("begin");
      for (const assetId of selected) {
        const sceneAsset = getExperienceSceneAsset(this.db, id, assetId)!;
        attachSceneAsset(this.db, String(sceneAsset.scene_id), assetId, "selected");
      }
      const evolved = evolveEmotion(
        previous,
        outcome,
        profile.emotionalPersistence,
      );
      const needs = applyNeedDeltas(
        state.needs,
        experience.needDeltas as never,
      );
      updateLifeState(this.db, {
        ...state,
        narrativeAt: experience.narrativeEndAt,
        timeZone: experience.timeZone,
        currentPlaceId: experience.placeId,
        needs,
      });
      const snapshot = insertEmotionSnapshot(this.db, {
        characterId: experience.characterId,
        experienceId: id,
        sourceRunId: run.id,
        phase: "after",
        narrativeAt: experience.narrativeEndAt,
        emotion: evolved.emotion,
        calculation: evolved.calculation,
      });
      const emotionEvent = this.runs.appendRunEvent(
        run.id,
        event("emotion.transitioned"),
        `Emotion shifted to ${snapshot.primary}.`,
        {
          experienceId: id,
          emotionSnapshotId: snapshot.id,
          calculation: evolved.calculation,
          needs,
        },
      );
      const defaultMemories: MemoryCandidate[] = [
        memoryCandidateSchema.parse({
          type: "episodic",
          body: `${experience.title}: ${experience.summary}`,
          confidence: 0.9,
          importance: 3,
          emotionalValence: snapshot.valence,
          intensity: snapshot.intensity,
          reusable: true,
          canonCandidate: false,
        }),
        memoryCandidateSchema.parse({
          type: "emotional",
          body: `${experience.title} left her feeling ${snapshot.primary}.`,
          confidence: 0.8,
          importance: 2,
          emotionalValence: snapshot.valence,
          intensity: snapshot.intensity,
          reusable: true,
          canonCandidate: false,
        }),
      ];
      const candidates = (
        input.memories?.length ? input.memories : defaultMemories
      ).map((item) => memoryCandidateSchema.parse(item));
      const recorded = [];
      for (const candidate of candidates) {
        const result = upsertLifeMemory(this.db, {
          characterId: experience.characterId,
          candidate,
          sourceRunId: run.id,
          sourceExperienceId: id,
          sourceEventId: emotionEvent.id,
        });
        recorded.push(result);
        this.runs.appendRunEvent(
          run.id,
          event(result.reinforced ? "memory.reinforced" : "memory.recorded"),
          result.reinforced
            ? "Existing memory was reinforced."
            : "Experience memory was recorded automatically.",
          {
            experienceId: id,
            memoryId: (result.memory as { id: string }).id,
            type: candidate.type,
          },
        );
        if (candidate.canonCandidate)
          insertIdentityProposal(this.db, {
            characterId: experience.characterId,
            runId: run.id,
            kind: "canon",
            body: candidate.body,
            rationale:
              candidate.canonRationale ??
              "A significant Life Engine memory may deserve canon status.",
            sourceRunId: run.id,
            riskLevel: "medium",
          });
      }
      const completed = updateExperience(this.db, id, {
        status: "completed",
        executionRunId: run.id,
        documentationStatus: selected.length ? "selected" : "none",
        completion: {
          selectedAssetIds: selected,
          undocumented: Boolean(input.undocumented),
          emotionSnapshotId: snapshot.id,
          memoryIds: recorded.map((item) =>
            String((item.memory as { id: string }).id),
          ),
        },
        completedAt: now(),
      });
      this.runs.appendRunEvent(
        run.id,
        event("experience.completed"),
        "Experience completed; narrative state, emotion, and memory were updated.",
        { experienceId: id },
      );
      this.db.exec("commit");
      this.runs.completeRun(run.id, "Experience continuity update completed.");
      return {
        run,
        experience: completed,
        emotion: snapshot,
        memories: recorded,
        detail: this.detail(experience.characterId),
        idempotent: false,
      };
    } catch (error) {
      this.db.exec("rollback");
      this.runs.failRun(
        run.id,
        error instanceof Error ? error.message : "Experience completion failed",
      );
      throw error;
    }
  }

  updateMemory(id: string, input: Parameters<typeof updateLifeMemory>[2]) {
    return updateLifeMemory(this.db, id, input);
  }
  proposeMemoryCanon(id: string) {
    const memory = this.db
      .prepare("select * from character_memory_entries where id=?")
      .get(id) as Record<string, unknown> | undefined;
    if (!memory) throw new Error(`Memory not found: ${id}`);
    if (memory.lifecycle_status !== "active")
      throw new Error("Retracted memory cannot be proposed as canon.");
    const run = this.runs.createRun({
      characterId: String(memory.character_id),
      type: "canon_evolution",
      title: "Memory to Canon Proposal",
    });
    this.runs.updateRunStatus(run.id, "running");
    const proposal = insertIdentityProposal(this.db, {
      characterId: String(memory.character_id),
      runId: run.id,
      kind: "canon",
      body: String(memory.body),
      rationale:
        "The director promoted an accumulated memory for canon review.",
      sourceRunId: run.id,
      riskLevel: "medium",
    });
    this.runs.appendRunEvent(
      run.id,
      "canon_update.proposed",
      "Memory was proposed for canon review.",
      { memoryId: id, proposalId: proposal.id },
    );
    this.runs.appendRunEvent(
      run.id,
      "review.required",
      "Canon changes require director approval.",
      { proposalId: proposal.id },
    );
    return { run: this.runs.updateRunStatus(run.id, "needs_review"), proposal };
  }
}
