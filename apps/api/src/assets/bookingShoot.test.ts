import { it, expect } from "vitest";
import { chooseCapture, captureEstimate, retryOptions } from "@virtual-agency/shared";
import { escalation } from "./bookingShoot";
import { frameFor, referencePhoto } from "../providers/referencePhoto";
import type { ComfyWorkflowSummary } from "../db/repositories";

it("routes everyday, portrait and prop bookings while respecting explicit choices", () => {
  expect(chooseCapture("auto", "walking to the pier", false)).toBe("pro");
  expect(chooseCapture("auto", "Headshot in window light", false)).toBe("gpt");
  expect(chooseCapture("auto", "lifting a mug", true)).toBe("gpt");
  expect(chooseCapture("klein", "lifting a mug", true)).toBe("klein");
  expect(captureEstimate("pro", 3, false)).toBeCloseTo(0.09, 3);
  expect(captureEstimate("gpt", 4, true)).toBeGreaterThan(captureEstimate("gpt", 3, false));
});
it("keeps ordered library inputs and the benchmark partner settings", () => {
  for (const m of ["pro", "max", "gpt"] as const) {
    const g = referencePhoto(
      {} as ComfyWorkflowSummary,
      frameFor({}),
      ["wardrobe", "accessory", "location", "prop"],
      true,
      m,
    );
    expect(g.workflow[50]).toMatchObject({
      class_type: m === "gpt" ? "OpenAIGPTImageNodeV2" : "Flux2ImageNode",
      inputs: {
        "model.images.image_1": ["6", 0],
        "model.images.image_5": ["30", 0],
        ...(m === "gpt"
          ? { "model.quality": "high", "model.custom_width": 896, n: 1, model: "gpt-image-2" }
          : { "model.height": 1120, model: "Flux.2 [" + m + "]" }),
      },
    });
    expect(g.workflow[6]).toMatchObject({ inputs: { megapixels: 1.35 } });
    expect(g.output_node_ids).toEqual(["51"]);
    expect(g.seed_node).toBe("50");
    expect(g.workflow[1]).toBeUndefined();
  }
});
const failure = {
  identity_gate_status: "failed_face",
  recommended_action: "revise_prompt",
  raw: { visualQa: { status: "completed" } },
};
it("escalates only verified failures and ends at GPT", () => {
  expect(escalation("klein", failure)?.next).toBe("pro");
  expect(escalation("pro", failure)?.next).toBe("gpt");
  expect(escalation("max", failure)?.next).toBe("gpt");
  expect(escalation("gpt", failure)).toBeUndefined();
  expect(retryOptions("gpt")).toEqual([]);
  for (const status of ["passed", "needs_human_review", "review_unavailable", "checking"])
    expect(escalation("pro", { ...failure, identity_gate_status: status })).toBeUndefined();
  expect(escalation("pro", { ...failure, raw: { error: "timeout" } })).toBeUndefined();
  expect(escalation("pro", { ...failure, recommended_action: "retry_check" })).toBeUndefined();
});
it("uses Max for blocking and GPT for structural failures", () => {
  const meta = { directionChecks: { gaze: { verdict: "mismatch" } }, anatomyIssue: false };
  const check = {
    ...failure,
    identity_gate_status: "failed_quality",
    raw: { visualQa: { status: "completed", metadata: meta } },
  };
  expect(escalation("pro", check)?.next).toBe("max");
  meta.anatomyIssue = true;
  expect(escalation("pro", check)?.next).toBe("gpt");
});
