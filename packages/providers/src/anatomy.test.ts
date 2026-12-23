import { it, expect } from "vitest";
import { assessLimbs, limbRegions } from "./anatomy";
const anchor = {
  hands: 2,
  forearms: 2,
  upperArms: 2,
  handBoxes: [
    [50, 520, 240, 755],
    [440, 638, 708, 790],
  ],
  armBox: [0, 350, 1000, 725],
  note: "two arms",
  contact: "holding",
};
const arm = { pose: "separate", junction: "distinct", note: "continuous" };
const hand = { contact: "natural", fingers: "normal", note: "thumb on rim" };
const check = (s = {}, a = {}, b = {}, details: Record<string, unknown>[] = [hand, hand]) =>
  assessLimbs(
    { ...anchor, ...s },
    limbRegions({ ...anchor, ...s }),
    { ...arm, ...a },
    { ...arm, ...b },
    details,
  );
it("pads the envelope to include the hands and limits detail jobs", () => {
  expect(limbRegions(anchor).arms).toEqual([0, 350, 1000, 790]);
  expect(
    limbRegions({ handBoxes: [{}, null, [-1, 0, 2, 8], ...anchor.handBoxes, ...anchor.handBoxes] }).hands
      .length,
  ).toBe(2);
});
it("requires complete traces for both hands and arms", () => {
  expect(check().verdict).toBe("clear");
  expect(check({}, {}, {}, [hand]).verdict).toBe("uncertain");
  expect(check({ hands: 1 }).verdict).toBe("uncertain");
  expect(check({}, { pose: "crossed" }).verdict).toBe("uncertain");
  expect(check({}, { junction: "occluded" }).verdict).toBe("uncertain");
  expect(check({}, { junction: "fused" }).verdict).toBe("uncertain");
  expect(check({ hands: 0, handBoxes: [] }).verdict).toBe("uncertain");
});
it("surfaces impossible anatomy despite a plausible full image", () => {
  expect(check({ forearms: 3 }).verdict).toBe("defect");
  expect(check({}, { junction: "extra" }, { junction: "fused" }).verdict).toBe("defect");
  expect(check({}, {}, {}, [hand, { fingers: "extra" }]).verdict).toBe("defect");
  expect(check({}, {}, {}, [{ contact: "penetrating" }, hand]).verdict).toBe("defect");
});

import { palmEvidence, junctionWarning, overlapsVessel, type Palm } from "./anatomy";
import { corroborateGaze } from "./direction";
it("requires independent non-overlapping multi-tile hits for a hard count failure", () => {
  const a: Palm = { box: [100, 100, 210, 220], score: 0.95, views: 3 },
    b: Palm = { ...a, box: [450, 250, 610, 410] },
    c: Palm = { ...a, box: [700, 600, 850, 720] };
  const verdict = (hits?: Palm[]) => {
    const palms = palmEvidence(hits);
    return assessLimbs(anchor, limbRegions(anchor, undefined, palms), arm, arm, [hand, hand], {}, palms, true)
      .verdict;
  };
  expect(verdict([a, b, c])).toBe("defect");
  expect(verdict([a, a, b])).toBe("clear");
  expect(verdict([a, b, { ...c, score: 0.7 }])).toBe("uncertain");
  expect(verdict()).toBe("uncertain");
  expect(verdict([a, b, { ...c, views: 1 }])).toBe("uncertain");
});
it("looks for a central cuff without adding a false third hand", () => {
  const pose = limbRegions({
    armBox: [0, 300, 900, 970],
    handBoxes: [
      [130, 370, 290, 490],
      [320, 380, 520, 520],
    ],
  });
  expect(junctionWarning(pose, { center: "horizontalCuff" })).toContain("additional");
  expect(junctionWarning(pose, { center: "object" })).toBe("");
  expect(overlapsVessel([220, 390, 380, 520], pose.hands)).toBe(true);
  expect(overlapsVessel([300, 700, 500, 900], pose.hands)).toBe(false);
});
it("uses fixed edge markers on both views and keeps hidden irises uncertain", () => {
  const gaze = (gaze: string) => ({ gaze, eyesVisible: true });
  expect(
    corroborateGaze({ gaze: "right" }, gaze("left"), gaze("right"), gaze("red"), gaze("blue"))?.verdict,
  ).toBe("mismatch");
  expect(
    corroborateGaze({ gaze: "left" }, gaze("left"), gaze("right"), gaze("red"), gaze("red"))?.verdict,
  ).toBe("uncertain");
});
