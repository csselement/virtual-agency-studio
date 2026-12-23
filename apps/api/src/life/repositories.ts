import { createHash, randomUUID } from "node:crypto";
import type {
  CharacterLifeProfileInput,
  EmotionInput,
  ExperienceInput,
  ExperienceSceneInput,
  MemoryCandidate,
  NeedState,
} from "@virtual-agency/shared";
import type { AppDatabase } from "../db/database";

type Row = Record<string, unknown>;
const now = () => new Date().toISOString();
const makeId = (prefix: string) => `${prefix}_${randomUUID()}`;
const json = <T>(value: unknown, fallback: T): T => {
  try {
    return JSON.parse(String(value ?? JSON.stringify(fallback))) as T;
  } catch {
    return fallback;
  }
};

export interface LifeProfileRecord extends CharacterLifeProfileInput {
  characterId: string;
  constitutionVersionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LifeStateRecord {
  characterId: string;
  narrativeAt: string;
  timeZone: string;
  currentPlaceId: string | null;
  energy: number;
  stress: number;
  confidence: number;
  needs: NeedState;
  activeGoals: string[];
  unresolvedThreads: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface LifeArcRecord {
  id: string;
  characterId: string;
  planningRunId: string | null;
  title: string;
  premise: string;
  narrativeStartAt: string;
  narrativeEndAt: string;
  timeZone: string;
  emotionalDirection: string[];
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExperienceRecord {
  id: string;
  characterId: string;
  lifeArcId: string;
  planningRunId: string | null;
  executionRunId: string | null;
  title: string;
  summary: string;
  activityType: string;
  narrativeStartAt: string;
  narrativeEndAt: string;
  timeZone: string;
  placeId: string | null;
  participants: string[];
  plannedEmotionalTone: string[];
  predictedOutcome: EmotionInput;
  needDeltas: Record<string, number>;
  continuityRationale: string;
  memoryCallbackIds: string[];
  documentationStatus: string;
  status: string;
  completion: unknown;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExperienceSceneRecord {
  id: string;
  experienceId: string;
  sequence: number;
  title: string;
  action: string;
  pose: string;
  expression: string;
  framing: string;
  cameraDirection: string;
  photographyProfileId: string | null;
  wardrobeId: string | null;
  emotionalBeat: string;
  continuityDetails: string[];
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmotionSnapshotRecord extends EmotionInput {
  id: string;
  characterId: string;
  experienceId: string | null;
  sourceRunId: string | null;
  phase: string;
  narrativeAt: string;
  calculation: unknown;
  createdAt: string;
}

function parseProfile(row: Row): LifeProfileRecord {
  return {
    characterId: String(row.character_id),
    constitutionVersionId: row.constitution_version_id
      ? String(row.constitution_version_id)
      : null,
    mode: String(row.mode) as LifeProfileRecord["mode"],
    timeZone: String(row.time_zone),
    baselineValence: Number(row.baseline_valence),
    baselineArousal: Number(row.baseline_arousal),
    resilience: Number(row.resilience),
    sensitivity: Number(row.sensitivity),
    expressiveness: Number(row.expressiveness),
    emotionalPersistence: Number(row.emotional_persistence),
    needWeights: json(row.need_weights_json, {} as NeedState),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function parseState(row: Row): LifeStateRecord {
  return {
    characterId: String(row.character_id),
    narrativeAt: String(row.narrative_at),
    timeZone: String(row.time_zone),
    currentPlaceId: row.current_place_id ? String(row.current_place_id) : null,
    energy: Number(row.energy),
    stress: Number(row.stress),
    confidence: Number(row.confidence),
    needs: json(row.needs_json, {} as NeedState),
    activeGoals: json(row.active_goals_json, []),
    unresolvedThreads: json(row.unresolved_threads_json, []),
    version: Number(row.version),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function parseArc(row: Row): LifeArcRecord {
  return {
    id: String(row.id),
    characterId: String(row.character_id),
    planningRunId: row.planning_run_id ? String(row.planning_run_id) : null,
    title: String(row.title),
    premise: String(row.premise),
    narrativeStartAt: String(row.narrative_start_at),
    narrativeEndAt: String(row.narrative_end_at),
    timeZone: String(row.time_zone),
    emotionalDirection: json(row.emotional_direction_json, []),
    status: String(row.status),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function parseExperience(row: Row): ExperienceRecord {
  return {
    id: String(row.id),
    characterId: String(row.character_id),
    lifeArcId: String(row.life_arc_id),
    planningRunId: row.planning_run_id ? String(row.planning_run_id) : null,
    executionRunId: row.execution_run_id ? String(row.execution_run_id) : null,
    title: String(row.title),
    summary: String(row.summary),
    activityType: String(row.activity_type),
    narrativeStartAt: String(row.narrative_start_at),
    narrativeEndAt: String(row.narrative_end_at),
    timeZone: String(row.time_zone),
    placeId: row.place_id ? String(row.place_id) : null,
    participants: json(row.participants_json, []),
    plannedEmotionalTone: json(row.planned_emotional_tone_json, []),
    predictedOutcome: json(row.predicted_outcome_json, {} as EmotionInput),
    needDeltas: json(row.need_deltas_json, {}),
    continuityRationale: String(row.continuity_rationale),
    memoryCallbackIds: json(row.memory_callback_ids_json, []),
    documentationStatus: String(row.documentation_status),
    status: String(row.status),
    completion: row.completion_json ? json(row.completion_json, {}) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function parseScene(row: Row): ExperienceSceneRecord {
  return {
    id: String(row.id),
    experienceId: String(row.experience_id),
    sequence: Number(row.sequence),
    title: String(row.title),
    action: String(row.action),
    pose: String(row.pose),
    expression: String(row.expression),
    framing: String(row.framing),
    cameraDirection: String(row.camera_direction),
    photographyProfileId: row.photography_profile_id ? String(row.photography_profile_id) : null,
    wardrobeId: row.wardrobe_id ? String(row.wardrobe_id) : null,
    emotionalBeat: String(row.emotional_beat),
    continuityDetails: json(row.continuity_details_json, []),
    status: String(row.status),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function parseEmotion(row: Row): EmotionSnapshotRecord {
  return {
    id: String(row.id),
    characterId: String(row.character_id),
    experienceId: row.experience_id ? String(row.experience_id) : null,
    sourceRunId: row.source_run_id ? String(row.source_run_id) : null,
    phase: String(row.phase),
    narrativeAt: String(row.narrative_at),
    primary: String(row.primary_emotion),
    secondary: json(row.secondary_json, []),
    valence: Number(row.valence),
    arousal: Number(row.arousal),
    intensity: Number(row.intensity),
    cause: String(row.cause),
    visibleExpression: String(row.visible_expression),
    expectedDurationMinutes: Number(row.expected_duration_minutes),
    calculation: json(row.calculation_json, {}),
    createdAt: String(row.created_at),
  };
}

export function getLifeProfile(db: AppDatabase, characterId: string) {
  try {
    const row = db
      .prepare("select * from character_life_profiles where character_id = ?")
      .get(characterId) as Row | undefined;
    return row ? parseProfile(row) : undefined;
  } catch (error) {
    if (error instanceof Error && error.message.includes("no such table"))
      return undefined;
    throw error;
  }
}

export function upsertLifeProfile(
  db: AppDatabase,
  characterId: string,
  input: CharacterLifeProfileInput,
  constitutionVersionId: string | null,
) {
  const timestamp = now();
  db.prepare(
    `insert into character_life_profiles
    (character_id, constitution_version_id, mode, time_zone, baseline_valence, baseline_arousal, resilience, sensitivity, expressiveness, emotional_persistence, need_weights_json, created_at, updated_at)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    on conflict(character_id) do update set constitution_version_id=excluded.constitution_version_id, mode=excluded.mode,
      time_zone=excluded.time_zone, baseline_valence=excluded.baseline_valence, baseline_arousal=excluded.baseline_arousal,
      resilience=excluded.resilience, sensitivity=excluded.sensitivity, expressiveness=excluded.expressiveness,
      emotional_persistence=excluded.emotional_persistence, need_weights_json=excluded.need_weights_json, updated_at=excluded.updated_at`,
  ).run(
    characterId,
    constitutionVersionId,
    input.mode,
    input.timeZone,
    input.baselineValence,
    input.baselineArousal,
    input.resilience,
    input.sensitivity,
    input.expressiveness,
    input.emotionalPersistence,
    JSON.stringify(input.needWeights),
    timestamp,
    timestamp,
  );
  return getLifeProfile(db, characterId)!;
}

export function getLifeState(db: AppDatabase, characterId: string) {
  const row = db
    .prepare("select * from character_life_state where character_id = ?")
    .get(characterId) as Row | undefined;
  return row ? parseState(row) : undefined;
}

export function insertLifeState(
  db: AppDatabase,
  characterId: string,
  timeZone: string,
  narrativeAt: string,
  needs: NeedState,
) {
  const timestamp = now();
  db.prepare(
    `insert into character_life_state
    (character_id,narrative_at,time_zone,current_place_id,energy,stress,confidence,needs_json,active_goals_json,unresolved_threads_json,version,created_at,updated_at)
    values (?, ?, ?, null, .7, .25, .6, ?, '[]', '[]', 1, ?, ?)`,
  ).run(
    characterId,
    narrativeAt,
    timeZone,
    JSON.stringify(needs),
    timestamp,
    timestamp,
  );
  return getLifeState(db, characterId)!;
}

export function updateLifeState(db: AppDatabase, state: LifeStateRecord) {
  db.prepare(
    `update character_life_state set narrative_at=?,time_zone=?,current_place_id=?,energy=?,stress=?,confidence=?,needs_json=?,
    active_goals_json=?,unresolved_threads_json=?,version=version+1,updated_at=? where character_id=?`,
  ).run(
    state.narrativeAt,
    state.timeZone,
    state.currentPlaceId,
    state.energy,
    state.stress,
    state.confidence,
    JSON.stringify(state.needs),
    JSON.stringify(state.activeGoals),
    JSON.stringify(state.unresolvedThreads),
    now(),
    state.characterId,
  );
  return getLifeState(db, state.characterId)!;
}

export function listLifeArcs(db: AppDatabase, characterId: string) {
  return (
    db
      .prepare(
        "select * from life_arcs where character_id=? order by narrative_start_at desc",
      )
      .all(characterId) as Row[]
  ).map(parseArc);
}
export function getLifeArc(db: AppDatabase, id: string) {
  const row = db.prepare("select * from life_arcs where id=?").get(id) as
    Row | undefined;
  return row ? parseArc(row) : undefined;
}
export function insertLifeArc(
  db: AppDatabase,
  characterId: string,
  input: {
    title: string;
    premise: string;
    narrativeStartAt: string;
    narrativeEndAt: string;
    timeZone: string;
    emotionalDirection: string[];
    status?: string;
  },
  planningRunId: string | null,
) {
  const id = makeId("life_arc"),
    timestamp = now();
  db.prepare(
    `insert into life_arcs (id,character_id,planning_run_id,title,premise,narrative_start_at,narrative_end_at,time_zone,emotional_direction_json,status,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    characterId,
    planningRunId,
    input.title,
    input.premise,
    input.narrativeStartAt,
    input.narrativeEndAt,
    input.timeZone,
    JSON.stringify(input.emotionalDirection),
    input.status ?? "proposed",
    timestamp,
    timestamp,
  );
  return getLifeArc(db, id)!;
}
export function updateLifeArc(
  db: AppDatabase,
  id: string,
  input: Partial<LifeArcRecord>,
) {
  const current = getLifeArc(db, id);
  if (!current) throw new Error(`Life arc not found: ${id}`);
  if (input.status === "active")
    db.prepare(
      "update life_arcs set status='approved',updated_at=? where character_id=? and status='active' and id<>?",
    ).run(now(), current.characterId, id);
  db.prepare(
    `update life_arcs set title=?,premise=?,narrative_start_at=?,narrative_end_at=?,time_zone=?,emotional_direction_json=?,status=?,updated_at=? where id=?`,
  ).run(
    input.title ?? current.title,
    input.premise ?? current.premise,
    input.narrativeStartAt ?? current.narrativeStartAt,
    input.narrativeEndAt ?? current.narrativeEndAt,
    input.timeZone ?? current.timeZone,
    JSON.stringify(input.emotionalDirection ?? current.emotionalDirection),
    input.status ?? current.status,
    now(),
    id,
  );
  return getLifeArc(db, id)!;
}

export function listExperiences(db: AppDatabase, characterId: string) {
  return (
    db
      .prepare(
        "select * from experiences where character_id=? order by narrative_start_at desc",
      )
      .all(characterId) as Row[]
  ).map(parseExperience);
}
export function getExperience(db: AppDatabase, id: string) {
  const row = db.prepare("select * from experiences where id=?").get(id) as
    Row | undefined;
  return row ? parseExperience(row) : undefined;
}
export function insertExperience(
  db: AppDatabase,
  characterId: string,
  lifeArcId: string,
  input: ExperienceInput,
  planningRunId: string | null,
) {
  const id = makeId("experience"),
    timestamp = now();
  db.prepare(
    `insert into experiences (id,character_id,life_arc_id,planning_run_id,title,summary,activity_type,narrative_start_at,narrative_end_at,time_zone,place_id,participants_json,planned_emotional_tone_json,predicted_outcome_json,need_deltas_json,continuity_rationale,memory_callback_ids_json,status,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    characterId,
    lifeArcId,
    planningRunId,
    input.title,
    input.summary,
    input.activityType,
    input.narrativeStartAt,
    input.narrativeEndAt,
    input.timeZone,
    input.placeId,
    JSON.stringify(input.participants),
    JSON.stringify(input.plannedEmotionalTone),
    JSON.stringify(input.predictedOutcome),
    JSON.stringify(input.needDeltas),
    input.continuityRationale,
    JSON.stringify(input.memoryCallbackIds),
    input.status,
    timestamp,
    timestamp,
  );
  return getExperience(db, id)!;
}
export function updateExperience(
  db: AppDatabase,
  id: string,
  input: Partial<ExperienceRecord>,
) {
  const current = getExperience(db, id);
  if (!current) throw new Error(`Experience not found: ${id}`);
  db.prepare(
    `update experiences set title=?,summary=?,activity_type=?,narrative_start_at=?,narrative_end_at=?,time_zone=?,place_id=?,participants_json=?,planned_emotional_tone_json=?,predicted_outcome_json=?,need_deltas_json=?,continuity_rationale=?,memory_callback_ids_json=?,documentation_status=?,status=?,execution_run_id=?,completion_json=?,completed_at=?,updated_at=? where id=?`,
  ).run(
    input.title ?? current.title,
    input.summary ?? current.summary,
    input.activityType ?? current.activityType,
    input.narrativeStartAt ?? current.narrativeStartAt,
    input.narrativeEndAt ?? current.narrativeEndAt,
    input.timeZone ?? current.timeZone,
    input.placeId === undefined ? current.placeId : input.placeId,
    JSON.stringify(input.participants ?? current.participants),
    JSON.stringify(input.plannedEmotionalTone ?? current.plannedEmotionalTone),
    JSON.stringify(input.predictedOutcome ?? current.predictedOutcome),
    JSON.stringify(input.needDeltas ?? current.needDeltas),
    input.continuityRationale ?? current.continuityRationale,
    JSON.stringify(input.memoryCallbackIds ?? current.memoryCallbackIds),
    input.documentationStatus ?? current.documentationStatus,
    input.status ?? current.status,
    input.executionRunId === undefined
      ? current.executionRunId
      : input.executionRunId,
    input.completion === undefined
      ? current.completion
        ? JSON.stringify(current.completion)
        : null
      : JSON.stringify(input.completion),
    input.completedAt === undefined ? current.completedAt : input.completedAt,
    now(),
    id,
  );
  return getExperience(db, id)!;
}

export function listScenes(db: AppDatabase, experienceId: string) {
  return (
    db
      .prepare(
        "select * from experience_scenes where experience_id=? order by sequence",
      )
      .all(experienceId) as Row[]
  ).map(parseScene);
}
export function getScene(db: AppDatabase, id: string) {
  const row = db
    .prepare("select * from experience_scenes where id=?")
    .get(id) as Row | undefined;
  return row ? parseScene(row) : undefined;
}
export function insertScene(
  db: AppDatabase,
  experienceId: string,
  input: ExperienceSceneInput,
) {
  const id = makeId("scene"),
    timestamp = now();
  db.prepare(
    `insert into experience_scenes (id,experience_id,sequence,title,action,pose,expression,framing,camera_direction,photography_profile_id,wardrobe_id,emotional_beat,continuity_details_json,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    experienceId,
    input.sequence,
    input.title,
    input.action,
    input.pose,
    input.expression,
    input.framing,
    input.cameraDirection,
    input.photographyProfileId,
    input.wardrobeId,
    input.emotionalBeat,
    JSON.stringify(input.continuityDetails),
    input.status,
    timestamp,
    timestamp,
  );
  return getScene(db, id)!;
}
export function updateScene(
  db: AppDatabase,
  id: string,
  input: Partial<ExperienceSceneRecord>,
) {
  const c = getScene(db, id);
  if (!c) throw new Error(`Experience scene not found: ${id}`);
  db.prepare(
    `update experience_scenes set sequence=?,title=?,action=?,pose=?,expression=?,framing=?,camera_direction=?,photography_profile_id=?,wardrobe_id=?,emotional_beat=?,continuity_details_json=?,status=?,updated_at=? where id=?`,
  ).run(
    input.sequence ?? c.sequence,
    input.title ?? c.title,
    input.action ?? c.action,
    input.pose ?? c.pose,
    input.expression ?? c.expression,
    input.framing ?? c.framing,
    input.cameraDirection ?? c.cameraDirection,
    input.photographyProfileId === undefined ? c.photographyProfileId : input.photographyProfileId,
    input.wardrobeId === undefined ? c.wardrobeId : input.wardrobeId,
    input.emotionalBeat ?? c.emotionalBeat,
    JSON.stringify(input.continuityDetails ?? c.continuityDetails),
    input.status ?? c.status,
    now(),
    id,
  );
  return getScene(db, id)!;
}

export function insertEmotionSnapshot(
  db: AppDatabase,
  input: {
    characterId: string;
    experienceId?: string | null;
    sourceRunId?: string | null;
    phase: string;
    narrativeAt: string;
    emotion: EmotionInput;
    calculation?: unknown;
  },
) {
  const id = makeId("emotion"),
    timestamp = now();
  db.prepare(
    `insert into emotion_snapshots (id,character_id,experience_id,source_run_id,phase,narrative_at,primary_emotion,secondary_json,valence,arousal,intensity,cause,visible_expression,expected_duration_minutes,calculation_json,created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    input.characterId,
    input.experienceId ?? null,
    input.sourceRunId ?? null,
    input.phase,
    input.narrativeAt,
    input.emotion.primary,
    JSON.stringify(input.emotion.secondary),
    input.emotion.valence,
    input.emotion.arousal,
    input.emotion.intensity,
    input.emotion.cause,
    input.emotion.visibleExpression,
    input.emotion.expectedDurationMinutes,
    JSON.stringify(input.calculation ?? {}),
    timestamp,
  );
  return getLatestEmotion(db, input.characterId)!;
}
export function getLatestEmotion(db: AppDatabase, characterId: string) {
  const row = db
    .prepare(
      "select * from emotion_snapshots where character_id=? order by narrative_at desc, created_at desc limit 1",
    )
    .get(characterId) as Row | undefined;
  return row ? parseEmotion(row) : undefined;
}
export function listEmotions(db: AppDatabase, characterId: string) {
  return (
    db
      .prepare(
        "select * from emotion_snapshots where character_id=? order by narrative_at desc, created_at desc",
      )
      .all(characterId) as Row[]
  ).map(parseEmotion);
}

export function listLifePlaces(db: AppDatabase, characterId: string) {
  return db
    .prepare(
      "select * from life_places where character_id is null or character_id=? order by name",
    )
    .all(characterId) as Row[];
}
export function listWardrobe(db: AppDatabase, characterId: string) {
  return db
    .prepare(
      "select * from wardrobe_items where character_id=? and status='active' order by name",
    )
    .all(characterId) as Row[];
}
export function listRelationships(db: AppDatabase, characterId: string) {
  return db
    .prepare(
      "select * from character_relationships where character_id=? and status='active' order by updated_at desc",
    )
    .all(characterId) as Row[];
}
export function listSceneAssets(db: AppDatabase, sceneId: string) {
  return db
    .prepare(
      `select esa.*,a.status as asset_status,a.identity_gate_status from experience_scene_assets esa join assets a on a.id=esa.asset_id where esa.scene_id=? order by esa.created_at`,
    )
    .all(sceneId) as Row[];
}
export function getExperienceSceneAsset(
  db: AppDatabase,
  experienceId: string,
  assetId: string,
) {
  return db
    .prepare(
      `select esa.* from experience_scene_assets esa join experience_scenes es on es.id=esa.scene_id where es.experience_id=? and esa.asset_id=?`,
    )
    .get(experienceId, assetId) as Row | undefined;
}
export function attachSceneAsset(
  db: AppDatabase,
  sceneId: string,
  assetId: string,
  role: string,
) {
  const timestamp = now();
  db.prepare(
    `insert into experience_scene_assets (id,scene_id,asset_id,role,created_at,updated_at) values (?,?,?,?,?,?) on conflict(scene_id,asset_id) do update set role=excluded.role,updated_at=excluded.updated_at`,
  ).run(makeId("scene_asset"), sceneId, assetId, role, timestamp, timestamp);
  return listSceneAssets(db, sceneId);
}

export function listLifeMemories(
  db: AppDatabase,
  characterId: string,
  limit = 100,
) {
  return db
    .prepare(
      `select * from character_memory_entries where character_id=? order by case lifecycle_status when 'active' then 0 else 1 end, importance desc, last_reinforced_at desc, created_at desc limit ?`,
    )
    .all(characterId, limit) as Row[];
}
export function memoryFingerprint(body: string) {
  return createHash("sha256")
    .update(body.trim().toLowerCase().replace(/\s+/g, " "))
    .digest("hex");
}
export function upsertLifeMemory(
  db: AppDatabase,
  input: {
    characterId: string;
    candidate: MemoryCandidate;
    sourceRunId: string;
    sourceExperienceId: string;
    sourceEventId?: string | null;
  },
) {
  const fingerprint = memoryFingerprint(input.candidate.body),
    timestamp = now();
  const existing = db
    .prepare(
      "select id from character_memory_entries where character_id=? and fingerprint=?",
    )
    .get(input.characterId, fingerprint) as { id: string } | undefined;
  if (existing) {
    db.prepare(
      `update character_memory_entries set confidence=max(confidence,?),importance=max(importance,?),emotional_valence=?,intensity=max(intensity,?),reusable=?,lifecycle_status='active',reinforcement_count=reinforcement_count+1,last_reinforced_at=?,updated_at=? where id=?`,
    ).run(
      input.candidate.confidence,
      input.candidate.importance,
      input.candidate.emotionalValence,
      input.candidate.intensity,
      input.candidate.reusable ? 1 : 0,
      timestamp,
      timestamp,
      existing.id,
    );
    return {
      memory: db
        .prepare("select * from character_memory_entries where id=?")
        .get(existing.id),
      reinforced: true,
    };
  }
  const id = makeId("memory");
  db.prepare(
    `insert into character_memory_entries (id,character_id,body,source,source_run_id,source_type,confidence,importance,created_at,updated_at,memory_type,source_experience_id,source_event_id,emotional_valence,intensity,reusable,lifecycle_status,fingerprint,reinforcement_count,last_reinforced_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    input.characterId,
    input.candidate.body,
    "life_engine",
    input.sourceRunId,
    "experience",
    input.candidate.confidence,
    input.candidate.importance,
    timestamp,
    timestamp,
    input.candidate.type,
    input.sourceExperienceId,
    input.sourceEventId ?? null,
    input.candidate.emotionalValence,
    input.candidate.intensity,
    input.candidate.reusable ? 1 : 0,
    "active",
    fingerprint,
    1,
    timestamp,
  );
  return {
    memory: db
      .prepare("select * from character_memory_entries where id=?")
      .get(id),
    reinforced: false,
  };
}
export function updateLifeMemory(
  db: AppDatabase,
  id: string,
  input: {
    body?: string;
    memoryType?: string;
    importance?: number;
    confidence?: number;
    reusable?: boolean;
    lifecycleStatus?: string;
  },
) {
  const c = db
    .prepare("select * from character_memory_entries where id=?")
    .get(id) as Row | undefined;
  if (!c) throw new Error(`Memory not found: ${id}`);
  const body = input.body ?? String(c.body);
  db.prepare(
    `update character_memory_entries set body=?,memory_type=?,importance=?,confidence=?,reusable=?,lifecycle_status=?,fingerprint=?,updated_at=? where id=?`,
  ).run(
    body,
    input.memoryType ?? String(c.memory_type),
    input.importance ?? Number(c.importance),
    input.confidence ?? Number(c.confidence),
    input.reusable === undefined ? Number(c.reusable) : input.reusable ? 1 : 0,
    input.lifecycleStatus ?? String(c.lifecycle_status),
    memoryFingerprint(body),
    now(),
    id,
  );
  return db
    .prepare("select * from character_memory_entries where id=?")
    .get(id);
}

export function getLifeDetail(db: AppDatabase, characterId: string) {
  const arcs = listLifeArcs(db, characterId);
  const experiences = listExperiences(db, characterId);
  return {
    profile: getLifeProfile(db, characterId) ?? null,
    state: getLifeState(db, characterId) ?? null,
    currentEmotion: getLatestEmotion(db, characterId) ?? null,
    emotions: listEmotions(db, characterId).slice(0, 20),
    arcs,
    experiences: experiences.map((experience) => ({
      ...experience,
      scenes: listScenes(db, experience.id).map((scene) => ({
        ...scene,
        assets: listSceneAssets(db, scene.id),
      })),
    })),
    memories: listLifeMemories(db, characterId),
    places: listLifePlaces(db, characterId),
    wardrobe: listWardrobe(db, characterId),
    relationships: listRelationships(db, characterId),
  };
}
