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
export function blocking(d: Direction) {
  const gaze = {
    lens: "Her face points squarely toward the viewer. Her open eyes look directly into the camera lens with both irises centered.",
    left: "Her head turns slightly left and both eyes track something beyond the left edge of the photograph.",
    right:
      "Her head turns slightly right and both eyes track something beyond the right edge of the photograph.",
    down: "Both eyes are visible from the front, pupils lowered toward the work, chin only slightly dipped.",
    up: "Her chin lifts slightly and her pupils look upward above the camera.",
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
