import { anatomyIssue, validBox, type Box } from "./direction.js";
type Readout = Record<string, unknown>;
export const locateLimbs =
  "Inspect this single photograph without inferring unseen anatomy. Localize visible hands including wrists, and all arms together. Use [xmin,ymin,xmax,ymax] boxes normalized 0..1000 from top left. Output just JSON: armBox (one box around all arms and hands), handBoxes (array of boxes, one per visible hand, empty if none), hands (integer visible count), forearms (integer count, include any horizontal limb between elbows), upperArms (integer), contact (one of crossed, touching, holding, separate, hidden), impossible (boolean, true only for a visible defect), note (one brief observation).";
export const traceArms =
  "Trace each forearm from elbow to its own cuff, wrist and hand. Inspect the area BETWEEN the elbows and behind raised arms separately. Does a horizontal forearm coexist with two raised ones? Do two sleeves end in a single central cuff with no wrist? A cropped border is intentional. Report JSON only: pose (one of separate, crossed, bothRaised, hidden), junction (one of distinct, occluded, fused, extra, unknown), note (specific evidence of the connections and any defect in a single sentence). Never guess behind an occlusion.";
export const auditOverlap =
  "Ignore the face. Account for each visible strip of sleeve, bare forearm, wrist and hand. Check overlaps in depth. Can each segment be assigned to its own shoulder? Look for an orphan cuff, a third forearm behind a pair of elbows or a shared wrist. Return JSON only: pose (separate, crossed, bothRaised or hidden), junction (distinct, occluded, fused, extra, unknown), note (one short sentence describing the visible paths). Reserve fused or extra for a visible physical impossibility.";
export const auditHand =
  "Inspect the hand nearest the center of this detail. Trace fingers from palm to tips and thumb to its base. Inspect intersections with objects and the other hand. A hidden finger is not an absent finger. Use only visible evidence. Return JSON only: fingers (normal, extra, fused, malformed or unclear), contact (natural, penetrating, floating, none or unclear), note (one short sentence about the thumb, fingers and point of contact).";

export function limbRegions(scan: Readout, face?: Box, palms?: ReturnType<typeof palmEvidence>) {
  const hands = (Array.isArray(scan.handBoxes) ? scan.handBoxes : [])
    .map(validBox)
    .filter((b): b is Box => !!b)
    .slice(0, 2);
  if (palms && palms.strong.length > hands.length) {
    hands.splice(0, hands.length, ...palms.strong.slice(0, 3).map((p) => p.box));
  }
  // Allow a wide two-arm span. Bound total work even with malformed model output.
  const a = scan.armBox;
  const valid =
    Array.isArray(a) &&
    a.length === 4 &&
    a.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) &&
    a[2] - a[0] > 110 &&
    a[3] - a[1] > 70;
  const fallbackTop = face ? Math.max(0, face[3] - (face[3] - face[1]) * 0.42) : 180;
  const arms: Box = valid ? [a[0], a[1], a[2], a[3]] : [0, Math.round(fallbackTop), 1000, 1000];
  for (const h of hands) {
    arms[0] = Math.min(arms[0], h[0]);
    arms[1] = Math.min(arms[1], h[1]);
    arms[2] = Math.max(arms[2], h[2]);
    arms[3] = Math.max(arms[3], h[3]);
  }
  return { arms, hands };
}
const note = (v: Readout) => (typeof v.note === "string" ? v.note.trim().slice(0, 210) : "");
export function assessLimbs(
  scan: Readout,
  regions: ReturnType<typeof limbRegions>,
  front: Readout,
  reverse: Readout,
  details: Readout[],
  junction: Readout = {},
  palms?: ReturnType<typeof palmEvidence>,
  requirePalms = false,
) {
  const excess = palms && palms.strong.length > 2;
  const conflict = requirePalms && (!palms || palms.hits.length !== scan.hands);
  const issue = excess ? "Three distinct likely hands detected. Check for an extra arm." : anatomyIssue(scan);
  const fault = (r: Readout) => ["fused", "extra"].includes(String(r.junction));
  const armsBad = fault(front) && fault(reverse);
  const blocked = [front, reverse].some((s) => s.junction !== "distinct" || !note(s) || s.pose === "hidden");
  const warning =
    junctionWarning(regions, junction) ||
    (conflict
      ? !palms
        ? "Local hand count unavailable."
        : "Hand detectors disagree. Check for a hidden or extra hand."
      : "");
  const risky = !!warning || [front, reverse].some((s) => s.pose === "crossed") || scan.contact === "crossed";
  const count = scan.hands;
  const missing =
    typeof count !== "number" || !Number.isInteger(count) || count < 0 || count !== regions.hands.length;
  const incomplete =
    !["separate", "touching", "holding", "crossed", "hidden"].includes(String(scan.contact)) ||
    [scan.forearms, scan.upperArms].some((v) => typeof v !== "number" || !Number.isInteger(v) || v < 0) ||
    [front, reverse].some((s) => !["separate", "crossed", "bothRaised", "hidden"].includes(String(s.pose))) ||
    (typeof count === "number" && Number(scan.forearms) < count);
  const armVerdict =
    issue || armsBad
      ? "defect"
      : blocked || risky || incomplete || missing || !count || !note(scan)
        ? "uncertain"
        : "clear";
  const arms = {
    verdict: armVerdict,
    box: regions.arms,
    note:
      issue ||
      warning ||
      (armsBad
        ? "Both views indicate an extra or fused limb."
        : fault(front) || fault(reverse)
          ? "One view suggests an extra or fused limb. Trace the overlap."
          : risky
            ? "Check each wrist through the overlap."
            : blocked
              ? "Arm connections are partly hidden or unresolved."
              : !count
                ? "No visible hands to trace to the sleeves."
                : incomplete || missing
                  ? "Arm and hand positions could not be reconciled."
                  : note(front)),
  };
  const hands = regions.hands.map((box, i) => {
    const r = details[i] ?? {};
    const bad =
      ["extra", "fused", "malformed"].includes(String(r.fingers)) ||
      ["penetrating", "floating"].includes(String(r.contact));
    const clear = r.fingers === "normal" && (r.contact === "natural" || r.contact === "none") && note(r);
    return {
      box,
      verdict: bad ? "defect" : clear ? "clear" : "uncertain",
      note: note(r) || "Hand detail unavailable.",
    };
  });
  const hard = armVerdict === "defect" || hands.some((h) => h.verdict === "defect");
  const uncertain =
    armVerdict === "uncertain" || hands.some((h) => h.verdict === "uncertain") || !hands.length;
  const verdict = hard ? "defect" : uncertain ? "uncertain" : "clear";
  return {
    verdict,
    arms,
    hands,
    summary: hard
      ? armVerdict === "defect"
        ? "Possible extra or fused arm"
        : "Possible hand or grip defect"
      : !hands.length
        ? "Hands not visible or unresolved"
        : uncertain
          ? "Check overlapping or hidden anatomy"
          : "No visible anatomy issue",
  };
}

export const checkJunction =
  "Identify the material at the center of this cropped detail, between the outer sections of the arms. Follow the fabric grain, seams and stripes. Is there a horizontal wrist cuff in the gap? Return JSON only: center (one of horizontalCuff, openSpace, torso, hands, object, unknown), connection (one of hand, hidden, sleeveToSleeve, none, unknown), note (briefly describe what connects to the ends of any central band). Do not count the cut edges of this detail.";

export function junctionRegion({
  arms: [l, t, r, b],
  hands,
}: ReturnType<typeof limbRegions>): Box | undefined {
  const w = r - l,
    h = b - t;
  if (w < 220 || h < 140) return;
  const high = hands.length === 2 && hands.every((hand) => (hand[1] + hand[3]) / 2 < t + h * 0.45);
  return [
    Math.floor(l + w * 0.14),
    Math.floor(t + h * (high ? 0.4 : 0.28)),
    Math.ceil(r - w * 0.12),
    Math.ceil(b - h * 0.02),
  ];
}

export function overlapsVessel(box: Box, hands: Box[]) {
  return hands.some(
    ([l, t, r, b]) =>
      Math.min(b, box[3]) - Math.max(t, box[1]) > (box[3] - box[1]) * 0.15 && l < box[2] && r > box[0],
  );
}

export function junctionWarning(regions: ReturnType<typeof limbRegions>, detail: Readout) {
  const {
    arms: [, top, , bottom],
    hands,
  } = regions;
  const bothHigh = hands.length === 2 && hands.every((hand) => hand[3] < top + (bottom - top) * 0.55);
  if (detail.center === "horizontalCuff" && bothHigh)
    return "Both hands are raised. Check the additional cuff between the elbows.";
  if (detail.center === "horizontalCuff" && detail.connection === "sleeveToSleeve")
    return "The sleeves may share one cuff. Check both wrists.";
  if (!hands.length && detail.center === "horizontalCuff")
    return "A central cuff is visible without a clear hand. Check the sleeve junction.";
  if (bothHigh && hands[0][0] < hands[1][2] && hands[1][0] < hands[0][2])
    return "Both hands overlap above the elbows. Trace the fabric underneath them.";
  return "";
}

export type Palm = { box: Box; score: number; views: number };
export function palmEvidence(input?: Palm[]) {
  if (
    !Array.isArray(input) ||
    input.some(
      (p) =>
        !p ||
        !validBox(p.box) ||
        !Number.isFinite(p.score) ||
        p.score < 0 ||
        p.score > 1 ||
        !Number.isInteger(p.views) ||
        p.views < 1 ||
        p.views > 25,
    )
  )
    return;
  // Confidence by itself cannot turn multiple overlapping detections into
  // multiple hands. Require distinct centers and support from several tiles.
  const hits: Palm[] = [];
  for (const p of [...input].sort((a, b) => b.score - a.score)) {
    const [l, t, r, b] = p.box;
    if (
      !hits.some(
        ({ box: [x, y, u, v] }) =>
          Math.hypot(x + u - l - r, y + v - t - b) < Math.max(r - l, b - t, u - x, v - y),
      )
    )
      hits.push(p);
  }
  return { hits, strong: hits.filter((h) => h.score >= 0.8 && h.views >= 2) };
}
