import { describe, expect, it } from "vitest";
import { buildLifeViewModel } from "./LifePage";

const emptyLife = { profile: null, state: null, currentEmotion: null, emotions: [], arcs: [], experiences: [], memories: [], places: [], wardrobe: [], relationships: [] };

describe("Talent Life read model", () => {
  it("represents the uninitialized empty state", () => {
    expect(buildLifeViewModel(emptyLife as never)).toMatchObject({ initialized: false, activeArc: null, activeMemoryCount: 0 });
  });

  it("separates proposals, completed experiences, and retracted memories", () => {
    const model = buildLifeViewModel({
      ...emptyLife,
      profile: {}, state: {},
      arcs: [{ id: "arc", status: "active" }, { id: "proposal", status: "proposed" }],
      experiences: [{ id: "planned", status: "proposed" }, { id: "done", status: "completed" }],
      memories: [{ id: "active", lifecycle_status: "active" }, { id: "retracted", lifecycle_status: "retracted" }]
    } as never);
    expect(model).toMatchObject({ initialized: true, proposedArcCount: 1, proposedExperienceCount: 1, completedExperienceCount: 1, activeMemoryCount: 1, retractedMemoryCount: 1 });
  });
});
