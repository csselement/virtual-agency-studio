import { expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { frameFor, referencePhoto, photoPrompt } from "./referencePhoto";
import { migrateLifeDatabase } from "../life/schema";
import { migratePhotographyDatabase } from "../photography/schema";
import { migrateDatabase } from "../db/database";
import { insertAsset, insertAssetAnalysis, type ComfyWorkflowSummary } from "../db/repositories";
import sharp from "sharp";
import { objectComparison, reviewAsset } from "../assets/creativeLoop";
import { RunService } from "../runs/runService";

it("feeds portrait latents into the sampler and matches the requested canvas", () => {
  for (const aspectRatio of ["4:5", "9:16", "1:1"]) {
    const frame = frameFor({ generationSettings: { aspectRatio } });
    const [x, y] = aspectRatio.split(":").map(Number);
    expect(frame.width * y).toBe(frame.height * x);
    const graph = referencePhoto({} as ComfyWorkflowSummary, frame);
    expect(graph.workflow[9]).toMatchObject({ inputs: { width: frame.width, height: frame.height } });
    expect(graph.workflow[13]).toMatchObject({ inputs: { width: frame.width, height: frame.height } });
    expect(graph.workflow[8]).toMatchObject({ class_type: "ReferenceLatent", inputs: { latent: ["7", 0] } });
    expect(graph.workflow[10]).toMatchObject({ inputs: { conditioning: ["8", 0] } });
  }
});
it("keeps creative notes out of the camera prompt and carries through retakes", () => {
  const prompt = photoPrompt(
    { blocks: { scene: "At the wheel", constitution: "Business pitch", platform: "Caption" } },
    "35mm",
    "long",
    "Closer",
  );
  expect(prompt).toContain("At the wheel");
  expect(prompt).toContain("Closer");
  expect(prompt).toContain("35mm");
  expect(prompt).not.toMatch(/Caption|Business pitch/);
});
it("gives explicit scene wardrobe precedence over the default outfit", () => {
  const prompt = photoPrompt(
    { blocks: { scene: "Indigo shirt at the dock", appearance: "Style language: Canvas apron and cap." } },
    "35mm",
    "fallback",
  );
  expect(prompt).not.toContain("apron");
  expect(prompt).toContain("Indigo shirt");
});
it("discards historical fallback scores and blocks live approvals in shadow mode", () => {
  const db = new DatabaseSync(":memory:");
  try {
    migrateDatabase(db);
    migrateLifeDatabase(db);
    migratePhotographyDatabase(db);
    const shot = insertAsset(db, {
      kind: "generated_image",
      provider: "comfyui-cloud-image-generation",
      status: "candidate",
      identityGateStatus: "legacy_unverified",
    });
    const report = insertAssetAnalysis(db, {
      assetId: shot.id,
      provider: "hermes-image-analysis",
      identityMatch: "failed",
      identityScore: 0,
      qualityScore: 86,
      storyFitScore: 80,
      platformFit: [],
      qualityIssues: [],
      suggestedPromptFixes: [],
      raw: { visualQa: { metadata: { hermesContent: "HTTP 400" } } },
    });
    expect(report).toMatchObject({
      quality_score: null,
      story_fit_score: null,
      identity_score: null,
      recommended_action: "retry_check",
    });
    for (const status of ["approved_reference", "approved_post_asset", "published"])
      expect(() => reviewAsset(db, new RunService(db), shot.id, status)).toThrow(/verified/);
  } finally {
    db.close();
  }
});

it("adds one object after the portrait without replacing face conditioning", () => {
  const graph = referencePhoto({} as ComfyWorkflowSummary,frameFor({}),true);
  expect(graph.workflow[17]).toMatchObject({class_type:"LoadImage"});
  expect(graph.workflow[20]).toMatchObject({inputs:{conditioning:["8",0],latent:["19",0]}});
  expect(graph.workflow[10]).toMatchObject({inputs:{conditioning:["20",0]}});
  const prompt = photoPrompt({blocks:{scene:"Sitting outside"}},"35mm","fallback","","single handle");
  expect(prompt).toContain("single handle");
});

it("compares the uncut photograph on the left with the physical reference on the right",async()=>{
  const color = (background:string)=>sharp({create:{width:100,height:125,channels:3,background}}).png().toBuffer();
  const sheet = await objectComparison(await color("red"),await color("blue"));
  const {data,info} = await sharp(sheet).removeAlpha().raw().toBuffer({resolveWithObject:true});
  const row = Math.floor(info.height/2)*info.width*3;
  expect([...data.subarray(row,row+3)]).toEqual([255,0,0]);
  const edge = row+(info.width-1)*3;
  expect([...data.subarray(edge,edge+3)]).toEqual([0,0,255]);
});
