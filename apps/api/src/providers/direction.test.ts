import { expect, it } from "vitest";
import { directions, singleMug } from "./direction";
import { photoPrompt } from "./referencePhoto";
const mug = "Speckled cup with one rounded C handle pointing left";
it("separates mug orientation from placement and keeps the scene before the styling", () => {
  const r = {
    generationSettings: { propSide: "right", gaze: "lens" },
    blocks: { scene: "Seated, laughing." },
  };
  expect(directions(r, mug)).toMatchObject({ gaze: "lens", propSide: "right", handleSide: "left" });
  const prompt = photoPrompt(r, "35mm", "fallback", "", mug);
  expect(prompt).toContain("camera lens");
  expect(prompt).toContain("right third");
  expect(prompt).toContain("left edge");
  expect(prompt.indexOf("laughing")).toBeLessThan(prompt.indexOf("Speckled"));
});
it("leaves ambiguous phone gestures alone and handles legacy scene directions", () => {
  expect(directions({ blocks: { scene: "Looking at her phone" } }).gaze).toBeUndefined();
  expect(
    directions({ blocks: { scene: "Looks directly into the camera. Handle facing right." } }, mug),
  ).toMatchObject({ gaze: "lens", handleSide: "right" });
  expect(
    directions({ generationSettings: { subjectSide: "other", propSide: "left", handleSide: "right" } })
      .propSide,
  ).toBeUndefined();
  expect(singleMug("single handled mug")).toBe(true);
  expect(singleMug("two handled cup")).toBe(false);
});

import sharp from "sharp";
import { referenceLoop } from "./direction";
it("only orients a clean, isolated side opening", async () => {
  const render = (loop: string) =>
    sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#ccc"/><rect x="16" y="16" width="48" height="64" fill="#57906d"/>${loop}</svg>`,
      ),
    )
      .png()
      .toBuffer();
  const mug = await render(
    '<rect x="61" y="30" width="18" height="33" fill="none" stroke="#57906d" stroke-width="7"/>',
  );
  expect(await referenceLoop(mug)).toBe("right");
  expect(await referenceLoop(await sharp(mug).flop().png().toBuffer())).toBe("left");
  expect(await referenceLoop(await render(""))).toBeUndefined();
});
