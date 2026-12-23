type Side = "left" | "right";
export type Direction = {
  gaze?: Side | "lens" | "down" | "up";
  subjectSide?: Side;
  propSide?: Side;
  handleSide?: Side;
};
type Reading = Record<string, unknown>;
export type Box = [number, number, number, number];

export function validBox(value: unknown): Box | undefined {
  if (
    !Array.isArray(value) ||
    value.length !== 4 ||
    !value.every((x) => Number.isFinite(x) && x >= 0 && x <= 1000)
  )
    return;
  const [l, t, r, b] = value;
  if (r - l < 25 || b - t < 25 || r - l > 800 || b - t > 900) return;
  return [l, t, r, b];
}
// Qwen sometimes prefixes the requested keys with the object class. Only
// accept known aliases and never choose between contradictory readings.
export function normalizeGeometry(data: Reading): Reading {
  const alias = (names: string[]) => {
    const values = names.filter((name) => Object.hasOwn(data, name)).map((name) => data[name]);
    return values.every((value) => JSON.stringify(value) === JSON.stringify(values[0]))
      ? values[0]
      : undefined;
  };
  return {
    ...data,
    count: alias(["count", "mugCount", "drinkingMugCount", "propCount", "cupCount"]),
    propBox: alias(["propBox", "mugBox", "drinkingMugPropBox", "drinkingMugBox", "mugPropBox", "cupBox"]),
    gaze: data.eyesVisible === false ? "unknown" : data.gaze==="red"?"left":data.gaze==="blue"?"right":data.gaze,
  };
}
function position(box: unknown) {
  const b = validBox(box);
  if (!b) return;
  const x = (b[0] + b[2]) / 2;
  return x < 450 ? "left" : x > 550 ? "right" : "center";
}
function view(v: unknown) {
  return v === "left" ? "right" : v === "right" ? "left" : v;
}
// The interviewer never knows the requested direction. A second view must
// invert horizontal labels and preserve vertical ones.
export function directionChecks(target: Direction, front: Reading, mirror: Reading) {
  const checks: Record<string, { expected: string; observed: string; verdict: string }> = {};
  function compare(key: keyof Direction, a: unknown, b: unknown, allowed: string[]) {
    const expected = target[key];
    if (!expected) return;
    const observed = typeof a === "string" && allowed.includes(a) && a === view(b) ? a : "unknown";
    checks[key] = {
      expected,
      observed,
      verdict: observed === "unknown" ? "uncertain" : observed === expected ? "match" : "mismatch",
    };
  }
  compare("gaze", front.gaze, mirror.gaze, ["lens", "left", "right", "down", "up"]);
  compare("subjectSide", position(front.faceBox), position(mirror.faceBox), ["left", "right", "center"]);
  const prop = propBox(front, mirror);
  compare("propSide", position(prop), position(mirror.propBox), ["left", "right", "center"]);
  return checks;
}

export function propBox(front: Reading, mirror: Reading): Box | undefined {
  const a = validBox(front.propBox),
    b = validBox(mirror.propBox);
  if (!a || !b || front.count !== 1 || mirror.count !== 1) return;
  const reflected = [1000 - b[2], b[1], 1000 - b[0], b[3]];
  if (a.some((v, i) => Math.abs(v - reflected[i]) > Math.max(40, (a[(i % 2) + 2] - a[i % 2]) * 0.42))) return;
  return [
    Math.min(a[0], reflected[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], reflected[2]),
    Math.max(a[3], b[3]),
  ];
}

export function corroborateGaze(
  target: Direction,
  front: Reading,
  mirror: Reading,
  detail: Reading,
  reverse: Reading,
) {
  const near = directionChecks(target, normalizeGeometry(detail), normalizeGeometry(reverse)).gaze;
  const wide = directionChecks(target, front, mirror).gaze;
  // A distant view can supply context, but it cannot establish eye contact
  // when lids, blur or an off-axis iris make the detail inconclusive.
  if (!near || !wide) return;
  if (
    near.observed === "unknown" ||
    (wide.observed !== "unknown" && wide.observed !== near.observed) ||
    (near.observed === "lens" &&
      (detail.eyesVisible !== true || reverse.eyesVisible !== true || wide.observed !== "lens"))
  )
    return { ...wide, observed: "unknown", verdict: "uncertain" };
  return near;
}
export function anatomyIssue(report: Reading) {
  const excess = [report.forearms, report.hands, report.upperArms].some(
    (n) => typeof n === "number" && Number.isInteger(n) && n > 2,
  );
  if (
    Array.isArray(report.cuffs) &&
    report.cuffs.length > 2 &&
    report.cuffs.every((s) => typeof s === "string" && s.trim())
  )
    return (
      "Check arm continuity. More than two cuffs reported at " +
      report.cuffs.slice(0, 4).join(", ").slice(0, 180) +
      "."
    );
  if (!excess && report.impossible !== true) return;
  const note = typeof report.note === "string" ? report.note.trim().slice(0, 180) : "";
  return "Check arm and hand continuity. " + (note || "Possible extra or disconnected limb.");
}
