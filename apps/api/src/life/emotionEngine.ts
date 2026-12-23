import { emotionInputSchema, needStateSchema, type EmotionInput, type NeedDelta, type NeedState } from "@virtual-agency/shared";

const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value));

export function evolveEmotion(previous: EmotionInput, outcome: EmotionInput, emotionalPersistence: number) {
  const carry = 0.25 + 0.5 * clamp(emotionalPersistence, 0, 1);
  const emotion = emotionInputSchema.parse({
    ...outcome,
    valence: clamp(previous.valence * carry + outcome.valence * (1 - carry), -1, 1),
    arousal: clamp(previous.arousal * carry + outcome.arousal * (1 - carry), 0, 1),
    intensity: clamp(Math.max(outcome.intensity, previous.intensity * carry), 0, 1)
  });
  return { emotion, calculation: { carry, previous, outcome, formulaVersion: "life-emotion-v1" } };
}

export function applyNeedDeltas(previous: NeedState, deltas: NeedDelta) {
  const next = Object.fromEntries(
    Object.entries(previous).map(([key, value]) => [key, clamp(value + Number(deltas[key as keyof NeedDelta] ?? 0), 0, 1)])
  );
  return needStateSchema.parse(next);
}

export function decayEmotion(previous: EmotionInput, baseline: { valence: number; arousal: number }, elapsedMinutes: number) {
  if (elapsedMinutes <= 0) return { emotion: previous, decay: 0 };
  const duration = Math.max(1, previous.expectedDurationMinutes);
  const decay = clamp(elapsedMinutes / duration, 0, 1);
  return {
    emotion: emotionInputSchema.parse({
      ...previous,
      valence: previous.valence + (baseline.valence - previous.valence) * decay,
      arousal: previous.arousal + (baseline.arousal - previous.arousal) * decay,
      intensity: previous.intensity * (1 - decay),
      cause: decay >= 1 ? "Time passed after the previous emotional event." : previous.cause,
      visibleExpression: decay >= 1 ? "settled, emotionally neutral expression" : previous.visibleExpression
    }),
    decay
  };
}
