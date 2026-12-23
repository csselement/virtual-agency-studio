import type { AppDatabase } from "../db/database";
import { getSetting, type AssetSummary } from "../db/repositories";
import { getActiveIdentityPack } from "../identity/identityPacks";

export function eligibleForPost(
  db: AppDatabase,
  asset: Omit<AssetSummary, "original_prompt" | "negative_prompt" | "metadata">,
) {
  if (asset.provider === "mock-image-generation" && getSetting(db, "identityEnforcementMode") !== "enforced")
    return true;
  if (asset.identity_gate_status !== "passed") return false;
  const active = asset.character_id ? getActiveIdentityPack(db, asset.character_id) : null;
  const manifest = asset.generation_manifest as { bodyReviewOnly?: boolean; previewOnly?: boolean } | null;
  const report = asset.latestAnalysis;
  return (
    !!active &&
    active.id === asset.identity_pack_id &&
    active.face_threshold != null &&
    active.references?.some(
      (r) => r.role === "face_primary" && r.is_primary === 1 && r.status === "approved",
    ) === true &&
    !manifest?.bodyReviewOnly &&
    !manifest?.previewOnly &&
    report?.identity_gate_status === "passed" &&
    report.face_count === 1 &&
    report.face_similarity != null &&
    report.face_similarity >= active.face_threshold &&
    (report.quality_score ?? -1) >= 75 &&
    (report.story_fit_score ?? -1) >= 70
  );
}
