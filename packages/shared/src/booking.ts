export const captureModels = {
  klein: "Klein 9B",
  pro: "FLUX.2 Pro",
  max: "FLUX.2 Max",
  gpt: "GPT Image 2 High",
} as const;
export type CaptureModel = keyof typeof captureModels;
export type CaptureChoice = CaptureModel | "auto";
export function isCaptureModel(value: unknown): value is CaptureModel {
  return typeof value === "string" && Object.hasOwn(captureModels, value);
}
export function chooseCapture(choice: CaptureChoice, scene: string, prop: boolean): CaptureModel {
  if (choice !== "auto") return choice;
  return prop ||
    /\b(headshot|close[ -]up (?:of (?:her|his|their) face|portrait)|beauty portrait|identity[ -]critical|facial detail)\b/i.test(
      scene,
    )
    ? "gpt"
    : "pro";
}

// Comfy Cloud USD planning estimates from the Inez benchmark, per generated image.
// Partner charges depend on reference count, canvas and token use. Excludes verification.
export function captureEstimate(model: CaptureModel, libraryCount: number, tall: boolean) {
  const refs = 1 + libraryCount;
  const scale = tall ? 1.32 : 1;
  const usd =
    model === "klein"
      ? 0.01662 * scale
      : model === "gpt"
        ? 0.2 * scale + refs * 0.011
        : ((model === "pro" ? 6.33 : 14.77) + (refs + Number(tall)) * (model === "pro" ? 3.17 : 6.33)) / 211;
  return Math.round(usd * 1000) / 1000;
}
export function retryOptions(model: CaptureModel): CaptureModel[] {
  switch (model) {
    case "klein":
      return ["pro"];
    case "pro":
      return ["max", "gpt"];
    case "max":
      return ["gpt"];
    case "gpt":
      return [];
  }
}
export type BookingProgress = {
  runId: string;
  recipeId: string;
  requestId: string;
  status: "generating" | "checking" | "complete" | "failed";
  message: string;
  model: CaptureModel;
  firstId?: string;
  assetId?: string;
  reason?: string;
};
