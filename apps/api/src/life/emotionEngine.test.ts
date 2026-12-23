import { describe, expect, it } from "vitest";
import { applyNeedDeltas, decayEmotion, evolveEmotion } from "./emotionEngine";

const previous = { primary: "calm", secondary: [], valence: .2, arousal: .2, intensity: .3, cause: "Rested", visibleExpression: "relaxed", expectedDurationMinutes: 120 };
const outcome = { primary: "excitement", secondary: ["curiosity"], valence: .8, arousal: .9, intensity: .75, cause: "A new trip", visibleExpression: "bright spontaneous smile", expectedDurationMinutes: 240 };

describe("emotion engine", () => {
  it("applies the documented persistence blend deterministically", () => {
    const result = evolveEmotion(previous, outcome, .5);
    expect(result.calculation.carry).toBe(.5);
    expect(result.emotion.valence).toBe(.5);
    expect(result.emotion.arousal).toBe(.55);
    expect(result.emotion.intensity).toBe(.75);
  });

  it("clamps needs and decays toward baseline", () => {
    const needs = applyNeedDeltas({ rest: .9, socialConnection: .5, novelty: .2, solitude: .5, creativity: .5, security: .5 }, { rest: .4, socialConnection: 0, novelty: -.5, solitude: 0, creativity: 0, security: 0 });
    expect(needs.rest).toBe(1);
    expect(needs.novelty).toBe(0);
    const decayed = decayEmotion(outcome, { valence: .1, arousal: .3 }, 240);
    expect(decayed.emotion.valence).toBeCloseTo(.1);
    expect(decayed.emotion.arousal).toBeCloseTo(.3);
    expect(decayed.emotion.intensity).toBe(0);
  });
});
