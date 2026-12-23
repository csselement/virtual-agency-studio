import {
  apiBaseUrl,
  buildReviewDecisionPackets,
  displayModelName,
  profileReferenceImage,
  runTypeLabel,
} from "./App";
import type {
  AppData,
  CharacterDetail,
  ContentBrief,
  Draft,
  ImageAsset,
  PromptRecipe,
  PublishingEvent,
  ReviewDecisionPacket as Packet,
} from "./App";

export interface Board {
  enforceIdentity?: boolean;
  simulation?: boolean;
  assets: ImageAsset[];
  drafts: Draft[];
  briefs: ContentBrief[];
  recipes: PromptRecipe[];
  events: PublishingEvent[];
  people: CharacterDetail[];
  stories: {
    character_id: string;
    title: string;
    status: string;
    planning_run_id: string | null;
    kind: string;
  }[];
}
export type View = { data: AppData; navigate: (url: string) => void };
export const refresh = () => window.dispatchEvent(new Event("agency:refresh"));
export const nameOf = (data: AppData, id?: string | null) =>
  displayModelName(data.characters.find((c) => c.id === id)?.name ?? "Studio");
export const shot = (id: string) => `${apiBaseUrl()}/api/assets/${id}/file`;
export function portrait(data: AppData, id?: string | null) {
  const person = data.board?.people.find((c) => c.id === id);
  const image = profileReferenceImage(person?.referenceImages ?? []);
  return image ? `${apiBaseUrl()}/api/characters/${id}/reference-images/${image.id}/file` : null;
}
export const when = (stamp?: string | null) =>
  stamp
    ? new Date(stamp).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "";
export const short = (s?: string | null, n = 56) =>
  s && s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "…" : s;
export const bookingPath = (id: string, b?: string, r?: string) =>
  "/prompt-studio?" +
  new URLSearchParams({ characterId: id, ...(b ? { briefId: b } : {}), ...(r ? { recipeId: r } : {}) });
export const decisionPath = (p: Packet) => "/review?item=" + encodeURIComponent(p.id);
export function blockedShot(d: Draft, board: Board) {
  const asset = board.assets.find((a) => a.id === d.asset_id);
  if (!asset || asset.character_id !== d.character_id) return "No matching shot";
  if (asset.status === "rejected_identity_drift") return "Shot rejected for identity drift";
  if (asset.status !== "approved_post_asset") return "Shot no longer approved for this post";
  if (
    asset.eligibleForPost === false ||
    (board.enforceIdentity &&
      (asset.identity_gate_status !== "passed" || asset.generation_manifest?.bodyReviewOnly === true))
  )
    return "Identity verification required";
  return "";
}
export function decisions(data: AppData) {
  const board = data.board;
  if (!board) return [];
  const packets = buildReviewDecisionPackets({ ...board, characters: board.people, runs: data.runs });
  // Ideas belong in Bookings. A production log stays in history when its output was already reviewed.
  return packets
    .filter((p) => {
      if (p.type !== "studio_attention") return true;
      const id = p.technicalSource.runId;
      const run = data.runs.find((r) => r.id === id);
      if (run?.type === "daily_activity" && !run.error) return false;
      const story = board.stories.find((s) => s.planning_run_id === id);
      return !story || story.status === "proposed";
    })
    .map((p) => {
      const { draftId, runId, assetId } = p.technicalSource;
      const d = board.drafts.find((d) => d.id === draftId);
      const a = board.assets.find((a) => a.id === assetId);
      const r = board.recipes.find((r) => r.id === a?.prompt_recipe_id);
      const b = board.briefs.find((b) => b.id === (d?.content_brief_id ?? r?.content_brief_id));
      const run = data.runs.find((r) => r.id === runId);
      const story = board.stories?.find((s) => s.planning_run_id === runId);
      const take = a
        ? board.assets
            .filter((x) => x.character_id === a.character_id && x.prompt_recipe_id === a.prompt_recipe_id)
            .reverse()
            .findIndex((x) => x.id === a.id) + 1
        : 0;
      const direction = b && (b.visual_direction || b.goal) ? briefTitle(b) : undefined;
      const prefix = short(direction, 76);
      if (d)
        return {
          ...p,
          title: prefix || "Post for " + p.talentName,
          statusLabel:
            blockedShot(d, board) && d.status !== "changes_requested"
              ? "Review blocked shot"
              : ((
                  {
                    approved: "Ready to export",
                    exported: "Record live post",
                    changes_requested: "Changes requested",
                  } as Record<string, string>
                )[d.status] ?? "Review post"),
        };
      if (a)
        return {
          ...p,
          title: prefix
            ? prefix + (take > 1 ? " · Take " + take : "")
            : short(a.latestAnalysis?.alt_text, 60) || "Shot · " + when(a.created_at),
          statusLabel:
            a.identity_gate_status === "checking"
              ? "Checking…"
              : a.identity_gate_status === "review_unavailable" ||
                  a.latestAnalysis?.recommended_action === "retry_check"
                ? "Retry check"
                : a.identity_gate_status === "failed_quality"
                  ? "Review quality"
                  : a.identity_gate_status?.startsWith("failed")
                    ? "Check identity"
                    : a.latestAnalysis
                      ? a.eligibleForPost === false
                        ? "Review preview"
                        : "Select shot"
                      : "Check quality",
        };
      if (p.type === "career_direction") {
        const change = board.people
          .find((c) => c.id === p.talentId)
          ?.identityProposals.find((x) => x.id === p.technicalSource.proposalId);
        return { ...p, title: short(change?.body, 62) || "Identity change", statusLabel: "Review change" };
      }
      return {
        ...p,
        title: story?.title ?? (run ? runTypeLabel(run.type) : p.title),
        statusLabel:
          run?.type === "life_planning"
            ? "Review story"
            : run?.type === "character_birth"
              ? "Review profile"
              : "Review production",
      };
    });
}
// Regenerated shots may have newer recipes without the original Life scene link.
function bookingRecipe(board: Board, brief: ContentBrief) {
  const matches = board.recipes.filter(
    (r) => r.content_brief_id === brief.id && r.character_id === brief.character_id,
  );
  return matches.find((r) => r.experience_scene_id) ?? matches[0];
}
export function groupBookings(board: Board) {
  const groups = new Map<string, ContentBrief[]>();
  for (const brief of board.briefs) {
    const recipe = bookingRecipe(board, brief);
    const root = recipe?.generationSettings?.bookingRoot;
    const original = root && board.briefs.find((b) => b.id === root && b.character_id === brief.character_id);
    const key =
      recipe?.experience_scene_id && recipe.character_id === brief.character_id
        ? `${brief.character_id}/${recipe.experience_scene_id}`
        : original
          ? original.id
          : brief.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(brief);
  }
  return [...groups.values()];
}
export function briefTitle(b: ContentBrief) {
  const title =
    b.goal?.match(/^Document (.+) as one coherent lived experience\.?$/)?.[1] ||
    (b.goal && b.goal.length <= 72 && b.goal.trim()) ||
    b.visual_direction ||
    b.goal ||
    "Untitled booking";
  return title.charAt(0).toUpperCase() + title.slice(1);
}
export function briefPath(board: Board, b: ContentBrief) {
  const recipe = bookingRecipe(board, b);
  return bookingPath(b.character_id!, b.id, recipe?.id);
}
export function resolveBooking(
  board: Board,
  route: { characterId: string; briefId: string; recipeId: string },
) {
  const person = board.people.find((p) => p.id === route.characterId);
  const brief = board.briefs.find((b) => b.id === route.briefId && b.character_id === person?.id);
  const recipe = board.recipes.find(
    (r) => r.id === route.recipeId && r.character_id === person?.id && r.content_brief_id === brief?.id,
  );
  if (!person || (route.briefId && !brief) || (route.recipeId && (!recipe || !brief))) return null;
  return { person, brief, recipe };
}
export function livePosts(board: Board) {
  return board.events
    .filter((e) => e.published_at && ["published", "needs_feedback"].includes(e.status))
    .sort((a, b) => Date.parse(b.published_at!) - Date.parse(a.published_at!));
}
