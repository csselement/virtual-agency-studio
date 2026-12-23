import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrateDatabase, openDatabase } from "./database";
import { migrateLifeDatabase } from "../life/schema";
import { insertCharacter,insertReferenceImage,listReferenceImages,updatePersonalItem, listCharacters, listRunEvents, listRuns, seedDemoData } from "./repositories";

describe("database initialization", () => {
  it("migrates and seeds demo data", () => {
    const dir = mkdtempSync(join(tmpdir(), "vas-db-"));
    const db = openDatabase({ databaseUrl: join(dir, "agency.sqlite") });

    expect(db.prepare("pragma busy_timeout").get()).toMatchObject({ timeout: 5000 });
    migrateDatabase(db);
    migrateLifeDatabase(db);
    const seedResult = seedDemoData(db);

    const characters = listCharacters(db);
    const runs = listRuns(db);
    const events = listRunEvents(db, runs[0].id);

    expect(seedResult.skipped).toBe(false);
    expect(characters).toHaveLength(1);
    expect(characters[0].name).toBe("Mira Vale");
    expect(runs).toHaveLength(1);
    expect(events.map((event) => event.type)).toContain("run.completed");
    expect(db.prepare("select name from sqlite_master where type='table' and name='experiences'").get()).toBeTruthy();
    expect((db.prepare("pragma table_info(character_memory_entries)").all() as Array<{ name: string }>).map((column) => column.name)).toContain("fingerprint");

    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

it("keeps an item's metadata with its owner and preserves references on archive",()=>{
  const dir=mkdtempSync(join(tmpdir(),"vas-items-"));
  const db=openDatabase({databaseUrl:join(dir,"agency.sqlite")});
  try {
    migrateDatabase(db);
    const a=insertCharacter(db,{name:"A"}),b=insertCharacter(db,{name:"B"});
    const shared={characterId:a.id,filePath:"assets/test.png",mimeType:"image/png",sizeBytes:100,originalName:"test.png"};
    const item={name:"Tea mug",details:"Speckled clay",mode:"occasional" as const,contexts:"studio",note:"Morning tea"};
    const mug=insertReferenceImage(db,{...shared,role:"prop",item});
    const face=insertReferenceImage(db,{...shared,role:"legacy_origin"});
    expect(mug.item).toEqual(item);
    expect(()=>updatePersonalItem(db,b.id,mug.id,item)).toThrow();
    expect(()=>updatePersonalItem(db,a.id,face.id,item)).toThrow();
    expect(()=>updatePersonalItem(db,a.id,mug.id,{...item,contexts:""})).toThrow();
    updatePersonalItem(db,a.id,mug.id,{...item,mode:"archived"});
    migrateDatabase(db);
    expect(listReferenceImages(db,a.id).find(r=>r.id===mug.id)?.item?.mode).toBe("archived");
  } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});
