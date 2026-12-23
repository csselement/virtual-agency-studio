import type { AppDatabase } from "../db/database";

const statements = [
  `create table if not exists photography_profiles (
    id text primary key,
    name text not null,
    slug text not null,
    version integer not null,
    status text not null default 'draft',
    description text not null,
    brand_tags_json text not null default '[]',
    capture_json text not null default '{}',
    finish_json text not null default '{}',
    exif_json text not null default '{}',
    positive_prompt text not null,
    negative_prompt text not null,
    comfy_workflow_id text references comfy_workflows(id) on delete set null,
    is_default integer not null default 0,
    created_at text not null,
    updated_at text not null,
    unique(slug, version)
  )`,
  `create unique index if not exists photography_profiles_one_default
    on photography_profiles(is_default) where is_default = 1`
];

const columns = [
  ["experience_scenes", "photography_profile_id", "text references photography_profiles(id) on delete set null"],
  ["content_briefs", "photography_profile_id", "text references photography_profiles(id) on delete set null"],
  ["prompt_recipes", "photography_profile_id", "text references photography_profiles(id) on delete set null"],
  ["assets", "parent_asset_id", "text references assets(id) on delete set null"],
  ["assets", "derivative_role", "text"],
  ["assets", "photography_profile_id", "text references photography_profiles(id) on delete set null"],
  ["assets", "exif_json", "text not null default '{}'"],
  ["comfy_workflows", "raw_output_node_ids_json", "text not null default '[]'"],
  ["comfy_workflows", "finished_output_node_ids_json", "text not null default '[]'"]
] as const;

export function migratePhotographyDatabase(db: AppDatabase) {
  db.exec("begin");
  try {
    for (const statement of statements) db.exec(statement);
    for (const [table, column, definition] of columns) {
      const existing = db.prepare(`pragma table_info(${table})`).all() as Array<{ name: string }>;
      if (existing.length === 0) continue;
      if (!existing.some((item) => item.name === column)) {
        db.exec(`alter table ${table} add column ${column} ${definition}`);
      }
    }
    db.exec("commit");
  } catch (error) {
    db.exec("rollback");
    throw error;
  }
}
