const apiBaseUrl = (process.env.API_BASE_URL ?? "http://127.0.0.1:4317").replace(/\/+$/, "");
const workflowId = process.env.WORKFLOW_ID ?? "comfy_workflow_flux2_character_lora_canon_5d_v1";
const photographyProfileId = process.env.PHOTOGRAPHY_PROFILE_ID ?? "photography_profile_vas_canon_5d_editorial_v1";
const loraModelName = process.env.LORA_MODEL_NAME ?? "mara_ellison_flux2_dev_lora_v1.safetensors";
const loraStrength = Number(process.env.LORA_STRENGTH ?? "0.8");
const activate = process.env.ACTIVATE_WORKFLOW === "true";
const tiers = (process.env.WORKFLOW_TIERS ?? "sfw_standard,sfw_sensitive")
  .split(",")
  .map((tier) => tier.trim())
  .filter(Boolean);

const workflow = {
  "1": { class_type: "UNETLoader", inputs: { unet_name: "flux2_dev_fp8mixed.safetensors", weight_dtype: "default" } },
  "2": { class_type: "LoraLoaderModelOnly", inputs: { model: ["1", 0], lora_name: loraModelName, strength_model: loraStrength } },
  "3": { class_type: "CLIPLoader", inputs: { clip_name: "mistral_3_small_flux2_bf16.safetensors", type: "flux2", device: "default" } },
  "4": { class_type: "CLIPTextEncode", inputs: { text: "A natural editorial portrait of the trained character.", clip: ["3", 0] } },
  "5": { class_type: "FluxGuidance", inputs: { conditioning: ["4", 0], guidance: 4 } },
  "6": { class_type: "BasicGuider", inputs: { model: ["2", 0], conditioning: ["5", 0] } },
  "7": { class_type: "RandomNoise", inputs: { noise_seed: 317608597 } },
  "8": { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } },
  "9": { class_type: "Flux2Scheduler", inputs: { steps: 28, width: 832, height: 1248 } },
  "10": { class_type: "EmptyFlux2LatentImage", inputs: { width: 832, height: 1248, batch_size: 1 } },
  "11": { class_type: "SamplerCustomAdvanced", inputs: { noise: ["7", 0], guider: ["6", 0], sampler: ["8", 0], sigmas: ["9", 0], latent_image: ["10", 0] } },
  "12": { class_type: "VAELoader", inputs: { vae_name: "flux2-vae.safetensors" } },
  "13": { class_type: "VAEDecode", inputs: { samples: ["11", 1], vae: ["12", 0] } },
  "14": { class_type: "SaveImage", inputs: { images: ["13", 0], filename_prefix: "VAS_Mara_FLUX2_LoRA_RAW" } },
  "15": { class_type: "ExposureAdjust", inputs: { images: ["13", 0], stops: 0, input_mode: "sRGB", output_mode: "sRGB", tonemap: "Reinhard", tonemap_scale: 1 } },
  "16": { class_type: "AdjustContrast", inputs: { images: ["15", 0], factor: 1.04 } },
  "17": { class_type: "LayerColor: ColorTemperature", inputs: { image: ["16", 0], temperature: 2 } },
  "18": { class_type: "BetterFilmGrain", inputs: { image: ["17", 0], scale: 0.5, strength: 0.12, saturation: 0.35, toe: 0.015, seed: 0 } },
  "19": { class_type: "ImageCASharpening+", inputs: { image: ["18", 0], amount: 0.12 } },
  "20": { class_type: "SaveImage", inputs: { images: ["19", 0], filename_prefix: "VAS_Mara_Canon5D_Editorial" } }
};

async function request(path, init) {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...init,
    headers: { ...(init?.body === undefined ? {} : { "content-type": "application/json" }), ...(init?.headers ?? {}) }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok && !(path.endsWith("/preflight") && response.status === 409)) {
    throw new Error(`${init?.method ?? "GET"} ${path} failed with ${response.status}: ${JSON.stringify(payload)}`);
  }
  return { status: response.status, payload };
}

const saved = await request("/api/settings/comfy-workflows", {
  method: "POST",
  body: JSON.stringify({
    id: workflowId,
    name: "FLUX.2 Character LoRA + Canon 5D Editorial v1",
    workflow,
    positivePromptNode: "4",
    positivePromptInput: "text",
    seedNode: "7",
    seedInput: "noise_seed",
    loraModelNode: "2",
    loraModelInput: "lora_name",
    loraStrengthNode: "2",
    loraStrengthInput: "strength_model",
    outputNodeIds: ["14", "20"],
    rawOutputNodeIds: ["14"],
    finishedOutputNodeIds: ["20"],
    defaultForTiers: [],
    status: "draft"
  })
});

const preflight = await request(`/api/settings/comfy-workflows/${encodeURIComponent(workflowId)}/preflight`, { method: "POST" });
if (activate) {
  if (!preflight.payload.preflight?.ready) {
    throw new Error(`Workflow cannot be activated: ${preflight.payload.preflight?.error ?? "preflight failed"}`);
  }
  for (const tier of tiers) {
    await request(`/api/settings/comfy-workflows/${encodeURIComponent(workflowId)}/activate`, {
      method: "POST",
      body: JSON.stringify({ tier })
    });
  }
  await request(`/api/photography-profiles/${encodeURIComponent(photographyProfileId)}`, {
    method: "PATCH",
    body: JSON.stringify({ comfyWorkflowId: workflowId, status: "active", isDefault: true })
  });
}

console.log(JSON.stringify({
  apiBaseUrl,
  workflowId: saved.payload.workflow.id,
  photographyProfileId,
  identityMethod: saved.payload.workflow.identity_method,
  baseModelFamily: saved.payload.workflow.base_model_family,
  loraModelName,
  preflight: preflight.payload.preflight,
  activated: activate,
  tiers: activate ? tiers : []
}, null, 2));
