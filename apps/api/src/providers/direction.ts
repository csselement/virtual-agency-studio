import type { Direction, Box } from "@virtual-agency/providers";
import sharp from "sharp";

export const singleMug = (text = "") =>
  /\b(?:one|single|1)[ -]+(?:[\w-]+\s+){0,3}handle(?:d)?\b/i.test(text) && /\b(mug|cup)\b/i.test(text);
const side = (s: unknown) => (s === "left" || s === "right" ? s : undefined);
export function directions(recipe: unknown, prop?: string, variation = ""): Direction {
  const r = recipe as { generationSettings?: Record<string, unknown>; blocks?: { scene?: string } };
  const s = r?.generationSettings ?? {};
  const scene = (variation + " " + (r?.blocks?.scene ?? "")).toLowerCase();
  const gaze = scene.match(
    /\b(?:look(?:s|ing)?|glanc(?:e|es|ing)|gaz(?:e|es|ing)|eyes)\s+(?:directly |straight )?(?:(?:at|to|towards?|into|off) (?:the )?)?(?:frame[ -])?(left|right|down|up|camera|lens|photographer)\b/,
  )?.[1];
  const explicit = s.gaze;
  const handle = (scene + " " + prop)
    .toLowerCase()
    .match(
      /\bhandle\s+(?:(?:point(?:s|ing)?|fac(?:e|es|ing)|on|to|towards?|the|viewer['’]s|frame)[ -]+)*(left|right)\b/,
    )?.[1];
  return {
    gaze:
      explicit === "lens" || explicit === "up" || explicit === "down"
        ? explicit
        : (side(explicit) ??
          (gaze === "camera" || gaze === "photographer"
            ? "lens"
            : gaze === "up" || gaze === "down"
              ? gaze
              : side(gaze))),
    subjectSide: side(s.subjectSide),
    propSide: prop ? side(s.propSide) : undefined,
    handleSide: singleMug(prop) ? (side(s.handleSide) ?? side(handle)) : undefined,
  };
}
export function obliquePortrait(recipe: unknown, variation = "") {
  const r = recipe as { blocks?: { scene?: string } };
  const target = directions(recipe, undefined, variation);
  return (
    (!!target.gaze && target.gaze !== "lens") ||
    /\b(profile|side[ -]on|three[ -]quarter|over (?:one|her|the) shoulder|overhead|high angle|low angle|chin (?:raised|down|up)|tilted (?:back|head)|looking back)\b/i.test(
      (r?.blocks?.scene ?? "") + " " + variation,
    )
  );
}
export function poseGuidance(scene: string, prop?: string) {
  const movement =
    /\b(arms?|wrists?|elbows?|hands?|fingers?|thumbs?|forearms?|carry\w*|reach\w*|brac\w*|grip\w*|hold\w*|rest\w*|lift\w*|fold\w*|cross\w*|cupp\w*|pour\w*)\b/i;
  const crossing =
    /\b(?:cross(?:ed|es|ing)?|overlap(?:s|ping|ped)?|fold(?:s|ed|ing)?)\s+(?:(?:the|both|her|his|their|one)\s+)?(?:forearms?|arms?|wrists?|hands?)\b|\b(?:forearms?|arms?|wrists?|hands?)\s+(?:cross(?:ed|es|ing)?|overlap(?:s|ping|ped)?|folded)\b/i;
  const grip =
    /\b(grasp\w*|grip\w*|hold\w*|clutch\w*|lift(?:s|ing)? (?:a|the|her) (?:cup|mug)|pour\w*|cupp\w*|carry\w*|wrap\w* around|pinch\w*)\b/i;
  return [
    movement.test(scene) &&
      "Two arms, each with a continuous line from shoulder through elbow to wrist and hand. Each hand performs one action.",
    crossing.test(scene) &&
      "At a crossing one forearm passes clearly in front of the other. Separate the wrists in depth with a contact shadow and distinct fabric folds.",
    grip.test(scene) &&
      "Thumb opposes fingers around the grip. Far fingers disappear behind the object.",
    singleMug(prop) &&
      /\b(handle|sip\w*|mug|cup)\b/i.test(scene) &&
      grip.test(scene) &&
      "Leave the ceramic rim and handle rigid where fingers touch them.",
  ]
    .filter(Boolean)
    .join(" ");
}
export function blocking(d: Direction) {
  const gaze = {
    lens: "Her pupils focus together on the camera lens. Clear eye contact with the viewer even if her shoulders turn.",
    left: "Her eyes follow one point beyond the left edge of the photograph at eye height. Irises displaced toward picture left.",
    right:
      "Her eyes follow one point beyond the right edge of the photograph at eye height. Irises displaced toward picture right.",
    down: "Her attention rests on the action below her chin. Irises lowered under partly open eyelids, focused at working distance.",
    up: "Her chin rises toward the target. Her eyes look slightly higher than her head, with relaxed lids just covering the tops of the irises.",
  };
  return [
    d.subjectSide && `Compose her face in the ${d.subjectSide} third of the picture.`,
    d.gaze && gaze[d.gaze],
    d.propSide &&
      `Place the entire reference object in the ${d.propSide} third of the photograph with room around its silhouette.`,
    d.handleSide &&
      `The cup's only loop projects toward the picture's ${d.handleSide} edge, with a clear gap inside it. The opposite wall is smooth.`,
  ]
    .filter(Boolean)
    .join(" ");
}

// Derive both views from the same full-resolution pixels. Never modify the asset.
export async function detailCrops(path: string, box: Box, padding: number) {
  const source = sharp(path).rotate();
  const { width: w, height: h } = (await source.metadata()).autoOrient;
  const [l, t, r, b] = box;
  const pad = (Math.max((r - l) * w, (b - t) * h) * padding) / 1000;
  const left = Math.max(0, Math.floor((l * w) / 1000 - pad)),
    top = Math.max(0, Math.floor((t * h) / 1000 - pad));
  const width = Math.min(w, Math.ceil((r * w) / 1000 + pad)) - left,
    height = Math.min(h, Math.ceil((b * h) / 1000 + pad)) - top;
  if (Math.min((r - l) * w, (b - t) * h) < 40000) return;
  const near = await source
    .extract({ left, top, width, height })
    .resize(640, 640, { fit: "inside" })
    .png()
    .toBuffer();
  return [near, await sharp(near).flop().png().toBuffer()] as const;
}

// Only for a single isolated mug on a neutral sweep. Look for a single
// background-coloured opening alongside a much wider, continuous body.
// No match (including patterns or complex backgrounds) means no transform.
export async function referenceLoop(path: string | Buffer) {
  const n = 96;
  const pixels = await sharp(path)
    .rotate()
    .resize(n, n, { fit: "fill" })
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer();
  const chroma = (i: number) => [pixels[i * 3] - pixels[i * 3 + 1], pixels[i * 3 + 2] - pixels[i * 3 + 1]];
  const edges = Array.from({ length: n }, (_, i) => [i, n * (n - 1) + i, i * n, i * n + n - 1])
    .flat()
    .map(chroma);
  const avg = (k: number) => edges.reduce((sum, v) => sum + v[k], 0) / edges.length;
  const a = avg(0),
    b = avg(1);
  const neutral = ([x, y]: number[]) => Math.hypot(x - a, y - b) < 9;
  if (Math.hypot(a, b) > 10 || edges.filter(neutral).length < edges.length * 0.95) return;
  const occupied = Array.from({ length: n * n }, (_, i) => !neutral(chroma(i)));
  let left = 0,
    right = 0,
    body = 0;
  for (let y = 0; y < n; y++) {
    const line = occupied
      .slice(y * n, (y + 1) * n)
      .map((v) => (v ? "1" : "0"))
      .join("");
    const segments = [...line.matchAll(/1{3,}/g)];
    if (segments.length === 1 && segments[0][0].length >= 24) body++;
    if (segments.length !== 2 || y < 15 || y > 78) continue;
    const [p, q] = segments;
    const gap = q.index! - p.index! - p[0].length;
    if (gap < 4 || gap > 23) continue;
    if (p[0].length >= 25 && q[0].length <= 13) right++;
    if (q[0].length >= 25 && p[0].length <= 13) left++;
  }
  if (body < 12) return;
  return left >= 6 && right === 0 ? "left" : right >= 6 && left === 0 ? "right" : undefined;
}

export async function mugOrientation(path: string, description: string, target?: string) {
  if (
    !target ||
    !singleMug(description) ||
    /\b(logo|text|lettering|printed|motif|monogram|pattern|graphic|illustration|decal|writing)\b/i.test(
      description,
    )
  )
    return;
  const current = await referenceLoop(path);
  if (!current || current === target) return;
  const pixels = await sharp(path).autoOrient().flop().png().toBuffer();
  return { current, pixels };
}

// Each probe shows only one wall, with the cut edge always on the left.
// The model answers a presence question without choosing a direction.
export async function edgeCrops(path: string, box: Box) {
  const pair = await detailCrops(path, box, 0.18);
  if (!pair) return;
  const edges = await Promise.all(
    pair.map(async (image) => {
      const { width, height } = await sharp(image).metadata();
      const left = Math.floor(width * 0.45);
      return sharp(image)
        .extract({ left, top: 0, width: width - left, height })
        .png()
        .toBuffer();
    }),
  );
  return [edges[1], edges[0]] as const;
}

// Fixed edge markers make left and right observable without leaking a
// requested direction. Apply after reflection, only to temporary QA crops.
export async function gazeCrops(path: string, box: Box) {
  const pair = await detailCrops(path, box, 0.06);
  if (!pair) return;
  const marked = await Promise.all(
    pair.map(async (view) => {
      const red = await sharp(view)
        .extend({ top: 0, bottom: 0, left: 44, right: 0, background: "#ff0000" })
        .png()
        .toBuffer();
      return sharp(red)
        .extend({ top: 0, bottom: 0, left: 0, right: 44, background: "#0000ff" })
        .png()
        .toBuffer();
    }),
  );
  return [marked[0], marked[1]] as const;
}
