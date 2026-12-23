import type { AppDatabase } from "../db/database";

const statements = [
  `create table if not exists character_life_profiles (
    character_id text primary key references characters(id) on delete cascade,
    constitution_version_id text references character_constitution_versions(id) on delete set null,
    mode text not null default 'assisted', time_zone text not null,
    baseline_valence real not null, baseline_arousal real not null,
    resilience real not null, sensitivity real not null, expressiveness real not null,
    emotional_persistence real not null, need_weights_json text not null default '{}',
    created_at text not null, updated_at text not null
  )`,
  `create table if not exists life_places (
    id text primary key, character_id text references characters(id) on delete cascade,
    name text not null, summary text not null, city text, country text,
    time_zone text not null, visual_prompt text not null, continuity_notes text,
    status text not null default 'active', created_at text not null, updated_at text not null
  )`,
  `create table if not exists character_life_state (
    character_id text primary key references characters(id) on delete cascade,
    narrative_at text not null, time_zone text not null,
    current_place_id text references life_places(id) on delete set null,
    energy real not null, stress real not null, confidence real not null,
    needs_json text not null default '{}', active_goals_json text not null default '[]',
    unresolved_threads_json text not null default '[]', version integer not null default 1,
    created_at text not null, updated_at text not null
  )`,
  `create table if not exists life_arcs (
    id text primary key, character_id text not null references characters(id) on delete cascade,
    planning_run_id text references runs(id) on delete set null,
    title text not null, premise text not null, narrative_start_at text not null,
    narrative_end_at text not null, time_zone text not null,
    emotional_direction_json text not null default '[]', status text not null default 'proposed',
    created_at text not null, updated_at text not null
  )`,
  `create unique index if not exists life_arcs_one_active_per_character
    on life_arcs(character_id) where status = 'active'`,
  `create table if not exists character_relationships (
    id text primary key, character_id text not null references characters(id) on delete cascade,
    related_character_id text references characters(id) on delete set null,
    other_party_name text not null, relationship_type text not null,
    closeness real not null default 0.5, trust real not null default 0.5,
    tension real not null default 0, summary text not null, status text not null default 'active',
    source_experience_id text, created_at text not null, updated_at text not null
  )`,
  `create table if not exists wardrobe_items (
    id text primary key, character_id text not null references characters(id) on delete cascade,
    name text not null, description text not null, category text not null, color text,
    status text not null default 'active', acquired_from_experience_id text,
    created_at text not null, updated_at text not null
  )`,
  `create table if not exists experiences (
    id text primary key, character_id text not null references characters(id) on delete cascade,
    life_arc_id text not null references life_arcs(id) on delete cascade,
    planning_run_id text references runs(id) on delete set null,
    execution_run_id text references runs(id) on delete set null,
    title text not null, summary text not null, activity_type text not null,
    narrative_start_at text not null, narrative_end_at text not null, time_zone text not null,
    place_id text references life_places(id) on delete set null,
    participants_json text not null default '[]', planned_emotional_tone_json text not null default '[]',
    predicted_outcome_json text not null default '{}', need_deltas_json text not null default '{}',
    continuity_rationale text not null, memory_callback_ids_json text not null default '[]',
    documentation_status text not null default 'planned', status text not null default 'proposed',
    completion_json text, completed_at text, created_at text not null, updated_at text not null
  )`,
  `create table if not exists experience_scenes (
    id text primary key, experience_id text not null references experiences(id) on delete cascade,
    sequence integer not null, title text not null, action text not null, pose text not null,
    expression text not null, framing text not null, camera_direction text not null,
    wardrobe_id text references wardrobe_items(id) on delete set null,
    emotional_beat text not null, continuity_details_json text not null default '[]',
    status text not null default 'proposed', created_at text not null, updated_at text not null,
    unique(experience_id, sequence)
  )`,
  `create table if not exists emotion_snapshots (
    id text primary key, character_id text not null references characters(id) on delete cascade,
    experience_id text references experiences(id) on delete set null,
    source_run_id text references runs(id) on delete set null,
    phase text not null, narrative_at text not null, primary_emotion text not null,
    secondary_json text not null default '[]', valence real not null, arousal real not null,
    intensity real not null, cause text not null, visible_expression text not null,
    expected_duration_minutes integer not null default 240,
    calculation_json text not null default '{}', created_at text not null
  )`,
  `create table if not exists experience_context_links (
    id text primary key, experience_id text not null references experiences(id) on delete cascade,
    context_type text not null, context_id text not null, reason text not null, created_at text not null,
    unique(experience_id, context_type, context_id)
  )`,
  `create table if not exists experience_scene_assets (
    id text primary key, scene_id text not null references experience_scenes(id) on delete cascade,
    asset_id text not null references assets(id) on delete cascade,
    role text not null default 'candidate', created_at text not null, updated_at text not null,
    unique(scene_id, asset_id)
  )`
];

const columns = [
  ["character_memory_entries", "memory_type", "text not null default 'episodic'"],
  ["character_memory_entries", "source_experience_id", "text references experiences(id) on delete set null"],
  ["character_memory_entries", "source_event_id", "text references run_events(id) on delete set null"],
  ["character_memory_entries", "emotional_valence", "real not null default 0"],
  ["character_memory_entries", "intensity", "real not null default 0.5"],
  ["character_memory_entries", "reusable", "integer not null default 1"],
  ["character_memory_entries", "lifecycle_status", "text not null default 'active'"],
  ["character_memory_entries", "fingerprint", "text"],
  ["character_memory_entries", "reinforcement_count", "integer not null default 1"],
  ["character_memory_entries", "last_reinforced_at", "text"],
  ["content_briefs", "life_arc_id", "text references life_arcs(id) on delete set null"],
  ["content_briefs", "experience_id", "text references experiences(id) on delete set null"],
  ["content_briefs", "experience_scene_id", "text references experience_scenes(id) on delete set null"],
  ["prompt_recipes", "experience_scene_id", "text references experience_scenes(id) on delete set null"],
  ["prompt_recipes", "emotion_snapshot_id", "text references emotion_snapshots(id) on delete set null"],
  ["prompt_recipes", "compiler_version", "text"]
] as const;

export function migrateLifeDatabase(db: AppDatabase) {
  db.exec("begin");
  try {
    for (const statement of statements) db.exec(statement);
    for (const [table, column, definition] of columns) {
      const existing = db.prepare(`pragma table_info(${table})`).all() as Array<{ name: string }>;
      if (!existing.some((item) => item.name === column)) db.exec(`alter table ${table} add column ${column} ${definition}`);
    }
    db.exec("create unique index if not exists memory_fingerprint_per_character on character_memory_entries(character_id, fingerprint) where fingerprint is not null");
    db.exec("commit");
  } catch (error) {
    db.exec("rollback");
    throw error;
  }
}
