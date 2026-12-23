import { describe, expect, it } from "vitest";
import { inspectIdentityWorkflow, normalizeComfyWorkflowInput, validateComfyWorkflowDefinition } from "./comfyWorkflows";

describe("FLUX.2 character LoRA workflows", () => {
  const workflow = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: "flux2_dev_fp8mixed.safetensors", weight_dtype: "default" } },
    "2": { class_type: "LoraLoaderModelOnly", inputs: { model: ["1", 0], lora_name: "mara.safetensors", strength_model: 0.8 } },
    "4": { class_type: "CLIPTextEncode", inputs: { text: "old prompt", clip: ["3", 0] } },
    "7": { class_type: "RandomNoise", inputs: { noise_seed: 42 } },
    "14": { class_type: "SaveImage", inputs: { images: ["13", 0], filename_prefix: "VAS" } }
  };

  it("classifies native FLUX.2 LoRA graphs without mistaking them for SDXL adapters", () => {
    expect(inspectIdentityWorkflow(workflow)).toMatchObject({
      identityMethod: "lora_flux2",
      baseModelFamily: "flux2"
    });
  });

  it("validates explicit prompt, seed, LoRA model, LoRA strength, and output mappings", () => {
    const input = normalizeComfyWorkflowInput({
      name: "Mara FLUX.2 LoRA",
      workflow,
      positivePromptNode: "4",
      positivePromptInput: "text",
      seedNode: "7",
      seedInput: "noise_seed",
      loraModelNode: "2",
      loraModelInput: "lora_name",
      loraStrengthNode: "2",
      loraStrengthInput: "strength_model",
      outputNodeIds: ["14"]
    });
    expect(validateComfyWorkflowDefinition(input)).toEqual({ valid: true, outputNodeIds: ["14"], error: null });
  });
});
