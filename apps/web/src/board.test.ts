import { describe, expect, it } from "vitest";
import {
  briefPath,
  briefTitle,
  groupBookings,
  decisions,
  resolveBooking,
  livePosts,
  type Board,
} from "./board";
import type { AppData } from "./App";
const board = {
  people: [
    { id: "a", name: "June", identityProposals: [], referenceImages: [] },
    { id: "b", name: "Lee", identityProposals: [], referenceImages: [] },
  ],
  briefs: [{ id: "x", character_id: "a" }],
  recipes: [{ id: "r", character_id: "a", content_brief_id: "x", experience_scene_id: "scene" }],
  stories: [],
  assets: [],
  drafts: [],
  events: [],
} as unknown as Board;
describe("Agency workspace", () => {
  it("distinguishes named takes while keeping Life scene titles readable", () => {
    const brief = { ...board.briefs[0], visual_direction: "Same table and window" };
    expect(briefTitle({ ...brief, goal: "Breakfast · third take" })).toBe("Breakfast · third take");
    expect(briefTitle({ ...brief, goal: "Document breakfast as one coherent lived experience." })).toBe(
      "Breakfast",
    );
    expect(briefTitle({ ...brief, goal: "" })).toBe("Same table and window");
  });
  it("groups repeated Life bookings by scene and talent while retaining all versions", () => {
    const briefs = [
      { id: "latest", character_id: "a" },
      { id: "x", character_id: "a" },
      { id: "other", character_id: "b" },
    ];
    const recipes = briefs.map((b) => ({
      ...board.recipes[0],
      content_brief_id: b.id,
      character_id: b.character_id,
    }));
    recipes.unshift({ ...recipes[0], id: "retry", experience_scene_id: null });
    expect(briefPath({ ...board, recipes }, briefs[0] as Board["briefs"][number])).toContain("recipeId=r");
    expect(
      groupBookings({ ...board, briefs, recipes } as Board).map((rows) => rows.map((row) => row.id)),
    ).toEqual([["latest", "x"], ["other"]]);
  });
  it("keeps edits with the original booking without merging another talent", () => {
    const briefs = ["edit", "other", "x"].map((id) => ({
      ...board.briefs[0],
      id,
      character_id: id === "other" ? "b" : "a",
    }));
    const recipes = briefs.map((b) => ({
      ...board.recipes[0],
      id: "recipe-" + b.id,
      character_id: b.character_id,
      content_brief_id: b.id,
      experience_scene_id: null,
      generationSettings: { bookingRoot: "x" },
    }));
    expect(groupBookings({ ...board, briefs, recipes }).map((rows) => rows.map((b) => b.id))).toEqual([
      ["edit", "x"],
      ["other"],
    ]);
  });
  it("keeps a Life scene with its recipe and rejects mixed identities or stale links", () => {
    const link = { characterId: "a", briefId: "x", recipeId: "r" };
    expect(resolveBooking(board, link)?.recipe?.experience_scene_id).toBe("scene");
    for (const invalid of [{ characterId: "b" }, { recipeId: "wrong" }, { briefId: "" }])
      expect(resolveBooking(board, { ...link, ...invalid })).toBeNull();
  });
  it("keeps the complete queue and revision work without counting its production run again", () => {
    const drafts = Array.from({ length: 12 }, (_, i) => ({
      id: "d" + i,
      character_id: "a",
      run_id: "run" + i,
      status: i === 0 ? "changes_requested" : "needs_review",
      variants: [],
      title: "Draft",
    }));
    const rows = decisions({
      board: { ...board, drafts },
      characters: board.people,
      runs: [{ id: "run0", status: "needs_review" }],
    } as unknown as AppData);
    expect(rows).toHaveLength(12);
    expect(rows.find((row) => row.id === "social:d0")?.statusLabel).toBe("Changes requested");
  });
  it("shows only unresolved Life proposals and keeps ordinary idea generation in Bookings", () => {
    const runs = ["life_planning", "life_planning", "daily_activity"].map((type, i) => ({
      type,
      id: String(i),
      character_id: "a",
      status: "needs_review",
    }));
    const stories = ["active", "proposed"].map((status, i) => ({
      title: "Chapter " + i,
      character_id: "a",
      status,
      planning_run_id: String(i),
    }));
    expect(
      decisions({ board: { ...board, stories }, characters: board.people, runs } as unknown as AppData).map(
        (p) => p.title,
      ),
    ).toEqual(["Chapter 1"]);
  });
  it("flags a draft whose original shot has since been rejected", () => {
    const drafts = [
      { id: "d", asset_id: "a1", character_id: "a", status: "needs_review", variants: [], title: "Post" },
    ];
    const assets = [{ id: "a1", character_id: "a", status: "rejected_identity_drift" }];
    const rows = decisions({
      board: { ...board, drafts, assets },
      characters: board.people,
      runs: [],
    } as unknown as AppData);
    expect(rows[0].statusLabel).toEqual("Review blocked shot");
  });
  it("retains simultaneous publications without assigning dates to drafts", () => {
    const events = ["published", "scheduled", "needs_feedback", "published"].map((status, i) => ({
      id: String(i),
      status,
      published_at: i === 3 ? null : "2026-04-09T12:00:00Z",
    }));
    expect(livePosts({ ...board, events } as Board).map((e) => e.id)).toEqual(["0", "2"]);
  });
});
