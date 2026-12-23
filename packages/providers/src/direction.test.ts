import { expect, it } from "vitest";
import { normalizeGeometry, directionChecks, propBox, validBox } from "./direction";
import { libraryChecks } from "./index";

const front = { gaze: "right", faceBox: [100, 100, 300, 500], propBox: [650, 500, 840, 750], count: 1 };
const back = { gaze: "left", faceBox: [700, 100, 900, 500], propBox: [160, 500, 350, 750], count: 1 };
const target = { subjectSide: "left", propSide: "right", gaze: "lens" } as const;
it("rejects reversed gaze even if face and object positions are correct", () => {
  expect(directionChecks(target, front, back)).toMatchObject({
    subjectSide: { verdict: "match" },
    propSide: { verdict: "match" },
    gaze: { observed: "right", verdict: "mismatch" },
  });
  expect(directionChecks(target, front, front).gaze.verdict).toBe("uncertain");
  expect(directionChecks({ gaze: "down" }, { gaze: "down" }, { gaze: "down" }).gaze.verdict).toBe("match");
  expect(directionChecks({}, front, back)).toEqual({});
});
it("requires a single object and corroborated bounds before cropping", () => {
  expect(propBox(front, back)).toEqual(front.propBox);
  expect(propBox(front, front)).toBeUndefined();
  expect(propBox(front, { ...back, count: 2 })).toBeUndefined();
  for (const box of [
    null,
    {},
    [20, 40, 900, 900],
    [40, 60, 30, 120],
    [20, 100, 80, 1001],
    [20, 50, NaN, 130],
  ])
    expect(validBox(box)).toBeUndefined();
});
it("accepts known mug aliases, but refuses inconsistent or duplicate-object evidence", () => {
  const aliased = { drinkingMugCount: 1, drinkingMugPropBox: front.propBox };
  expect(propBox(normalizeGeometry(aliased), back)).toEqual(front.propBox);
  expect(propBox(normalizeGeometry({ ...aliased, count: 2 }), back)).toBeUndefined();
  expect(directionChecks(target, { ...front, count: 2 }, back).propSide.verdict).toBe("uncertain");
  expect(
    directionChecks(target, normalizeGeometry({ gaze: "lens", eyesVisible: false }), { gaze: "lens" }).gaze
      .verdict,
  ).toBe("uncertain");
});
it("never accepts explicit duplicate or hidden parts as library matches", () => {
  const verdict = (note: string) =>
    libraryChecks(["prop"], { checks: { prop: { verdict: "match", note } } }).prop.verdict;
  expect(verdict("Glaze matches but two handles")).toBe("mismatch");
  expect(verdict("base hidden")).toBe("uncertain");
});

import { anatomyIssue, corroborateGaze } from "./direction";
it("does not infer eye contact from a smile or a forward head pose", () => {
  const wide = { gaze: "lens" },
    detail = { ...wide, eyesVisible: true };
  expect(corroborateGaze(target, wide, wide, detail, detail)?.verdict).toBe("match");
  expect(corroborateGaze(target, wide, wide, { ...detail, eyesVisible: false }, detail)?.verdict).toBe(
    "uncertain",
  );
  expect(corroborateGaze(target, wide, wide, front, back)?.verdict).toBe("uncertain");
  expect(corroborateGaze(target, wide, wide, {}, {})?.verdict).toBe("uncertain");
  expect(corroborateGaze(target, front, back, front, back)?.verdict).toBe("mismatch");
});
it("flags an impossible arm count even when the model labels it plausible", () => {
  expect(anatomyIssue({ forearms: 3, hands: 2, impossible: false })).toContain("continuity");
  expect(anatomyIssue({ forearms: 1, hands: 2 })).toBeUndefined();
});

import { verifyWalls } from "./index";
it("isolates each wall when the model repeats a side, respecting conflicts and occlusion", () => {
  const r = { clear: true, leftLoop: false, rightLoop: true },
    l = { clear: true, leftLoop: true, rightLoop: false };
  const yes = { clear: true, loop: true },
    no = { clear: true, loop: false };
  expect(verifyWalls(r, r, no, yes).note).toContain("right");
  expect(verifyWalls(r, r, yes, no).note).toContain("left");
  expect(verifyWalls(r, r, yes, yes).verdict).toBe("mismatch");
  expect(verifyWalls(r, l, yes, no).verdict).toBe("uncertain");
  expect(verifyWalls(r, r, no, {}).verdict).toBe("uncertain");
  expect(verifyWalls({ ...r, leftLoop: true }, l, no, yes).verdict).toBe("mismatch");
});

import { wallReading } from "./index";
it("requires a visible outer contour, never treating missing readings as a plain wall", () => {
  expect(wallReading({ edge: "loop" })).toEqual({ loop: true, clear: true });
  expect(wallReading({ edge: "plain" })).toEqual({ loop: false, clear: true });
  expect(wallReading({}).clear).toBe(false);
  expect(anatomyIssue({ cuffs: ["chin left", "chin right", "table"] })).toContain("cuffs");
});
