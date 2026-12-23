import { describe, expect, it } from "vitest";
import { apiHealthSchema, characterStatusSchema, emotionInputSchema, experienceInputSchema, runEventTypeSchema, runStatusSchema, runTypeSchema } from "./index";

describe("shared schemas", () => {
  it("validates API health payloads", () => {
    expect(
      apiHealthSchema.parse({
        ok: true,
        service: "virtual-agency-api",
        version: "0.1.0",
        timestamp: "2026-06-28T00:00:00.000Z",
        dataDir: "./data"
      }).ok
    ).toBe(true);
  });

  it("validates bounded emotions and narrative chronology", () => {
    expect(() => emotionInputSchema.parse({
      primary: "joy", secondary: [], valence: 2, arousal: .5, intensity: .5,
      cause: "A good day", visibleExpression: "warm smile", expectedDurationMinutes: 60
    })).toThrow();
    expect(() => experienceInputSchema.parse({
      title: "Backwards day", summary: "Invalid chronology", activityType: "test",
      narrativeStartAt: "2026-07-13T12:00:00.000Z", narrativeEndAt: "2026-07-13T10:00:00.000Z",
      timeZone: "UTC", predictedOutcome: { primary: "calm", secondary: [], valence: .2, arousal: .2, intensity: .2, cause: "Test", visibleExpression: "calm", expectedDurationMinutes: 60 },
      continuityRationale: "Test"
    })).toThrow(/end/i);
  });

  it("defines initial run and character states", () => {
    expect(runStatusSchema.parse("queued")).toBe("queued");
    expect(characterStatusSchema.parse("draft_ready")).toBe("draft_ready");
    expect(runTypeSchema.parse("daily_activity")).toBe("daily_activity");
    expect(runEventTypeSchema.parse("run.created")).toBe("run.created");
  });
});
