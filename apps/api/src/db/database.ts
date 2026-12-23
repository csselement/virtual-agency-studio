import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { additiveColumnStatements, schemaStatements } from "./schema";

export interface DatabaseOptions {
  databaseUrl: string;
}

export type AppDatabase = DatabaseSync;

export function openDatabase(options: DatabaseOptions): AppDatabase {
  const databasePath = resolve(options.databaseUrl);
  mkdirSync(dirname(databasePath), { recursive: true });

  const db = new DatabaseSync(databasePath);
  // Brief contention with another Agency worker must not strand a submitted job.
  db.exec("pragma busy_timeout = 5000");
  db.exec("pragma foreign_keys = on");
  return db;
}

export function migrateDatabase(db: AppDatabase) {
  db.exec("begin");
  try {
    for (const statement of schemaStatements) {
      db.exec(statement);
    }
    for (const column of additiveColumnStatements) {
      const existing = db.prepare(`pragma table_info(${column.table})`).all() as Array<{ name: string }>;
      if (!existing.some((item) => item.name === column.column)) {
        db.exec(column.statement);
      }
    }
    db.exec("create unique index if not exists reference_images_one_primary_per_role on reference_images(identity_pack_id, role) where identity_pack_id is not null and is_primary = 1");
    db.exec("create unique index if not exists appearance_profiles_one_active_per_character on character_appearance_profiles(character_id) where is_active = 1");
    db.exec("create unique index if not exists voice_guides_one_active_per_character on character_voice_guides(character_id) where is_active = 1");
    const timestamp = new Date().toISOString();
    for (const table of ["character_appearance_profiles", "character_voice_guides"] as const) {
      const characterRows = db.prepare(`select distinct character_id from ${table}`).all() as Array<{ character_id: string }>;
      for (const row of characterRows) {
        const active = db.prepare(`select id from ${table} where character_id = ? and is_active = 1 limit 1`).get(row.character_id);
        if (!active) {
          const newest = db.prepare(`select id from ${table} where character_id = ? order by created_at desc limit 1`).get(row.character_id) as { id: string } | undefined;
          if (newest) {
            db.prepare(`update ${table} set is_active = 1, status = 'approved', approved_at = coalesce(approved_at, ?), updated_at = ? where id = ?`)
              .run(timestamp, timestamp, newest.id);
          }
        }
      }
    }
    db.prepare("update reference_images set role = 'legacy_origin' where role = 'style_only' and status = 'approved'").run();
    db.prepare("update assets set identity_gate_status = 'legacy_unverified' where kind = 'generated_image' and identity_gate_status = 'not_evaluated'").run();
    const mode = db.prepare("select key from settings where key = 'identityEnforcementMode'").get();
    if (!mode) {
      db.prepare("insert into settings (key, value, updated_at) values ('identityEnforcementMode', 'shadow', ?)").run(timestamp);
    }
    const charactersWithOrigins = db.prepare(
      "select distinct character_id from reference_images where character_id is not null and role = 'legacy_origin'"
    ).all() as Array<{ character_id: string }>;
    for (const row of charactersWithOrigins) {
      const existingPack = db.prepare("select id from identity_packs where character_id = ? limit 1").get(row.character_id) as { id: string } | undefined;
      if (!existingPack) {
        const packId = `identity_pack_${randomUUID()}`;
        db.prepare(
          "insert into identity_packs (id, character_id, version, status, body_canon_json, calibration_json, created_at, updated_at) values (?, ?, 1, 'building', '{}', '{}', ?, ?)"
        ).run(packId, row.character_id, timestamp, timestamp);
        db.prepare("update reference_images set identity_pack_id = ? where character_id = ? and role = 'legacy_origin'").run(packId, row.character_id);
      }
    }
    db.exec("commit");
  } catch (error) {
    db.exec("rollback");
    throw error;
  }
}
