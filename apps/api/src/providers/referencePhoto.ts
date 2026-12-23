import { captureModels, type CaptureModel } from "@virtual-agency/shared";
import { blocking, directions, singleMug, obliquePortrait, poseGuidance } from "./direction";
import { libraryCategories, type LibraryCategory, type ReferenceImage } from "../db/repositories";
import type { ComfyWorkflowSummary } from "../db/repositories";

export type Continuity = {category:LibraryCategory; id:string; name:string; description:string};

export function resolveContinuity(recipe:unknown, references:ReferenceImage[]) {
  const options = (recipe as {generationSettings?:Record<string,unknown>})?.generationSettings;
  const entries: {image:ReferenceImage; entry:Continuity}[] = [];
  for (const category of libraryCategories) {
    const id = options?.[category+"Id"];
    if (!id) continue;
    const image = references.find(r=>r.id===id && r.role==="prop" && (r.item?.category ?? "prop")===category &&
      r.status!=="rejected" && r.item?.mode!=="archived");
    const override = options?.[category+"Description"];
    const description = typeof override==="string" ? override.trim().slice(0,300) : image?.item?.details;
    if (!image || !description) throw Error("Choose an available "+category+" reference and include its visible details.");
    entries.push({image,entry:{category,id:image.id,name:image.item?.name ?? image.original_name,description}});
  }
  return entries;
}

const frames = {
  "4:5": [896, 1120],
  "9:16": [864, 1536],
  "1:1": [1024, 1024],
  "3:2": [1152, 768],
  "2:3": [768, 1152],
  "16:9": [1280, 720],
} as const;

export function frameFor(recipe: unknown) {
  const ratio = (recipe as { generationSettings?: { aspectRatio?: string } })?.generationSettings
    ?.aspectRatio;
  const aspectRatio = ratio && Object.hasOwn(frames, ratio) ? (ratio as keyof typeof frames) : "4:5";
  const [width, height] = frames[aspectRatio];
  return { aspectRatio, width, height };
}

// Only upgrade the bundled FLUX.1 graph that tried to use an SDXL adapter.
// Custom graphs and explicitly selected LoRA workflows keep their mappings.
export function referencePhoto(
  source: ComfyWorkflowSummary,
  frame: ReturnType<typeof frameFor>,
  withProp: boolean | LibraryCategory[] = false,
  angled = false,
  model: CaptureModel = "klein",
): ComfyWorkflowSummary {
  const { width, height } = frame;
  const node = (class_type: string, inputs: Record<string, unknown>) => ({ class_type, inputs });
  const categories = Array.isArray(withProp) ? withProp : withProp ? ["prop"] : [];
  const additional:Record<number,ReturnType<typeof node>> = {};
  let conditioning = "8";
  categories.forEach((category,i)=>{
    const n=17+i*4;
    additional[n]=node("LoadImage",{image:category+".png"});
    additional[n+1]=node("ImageScaleToTotalPixels",{image:[String(n),0],upscale_method:"area",
      megapixels:category==="location"?0.48:category==="wardrobe"?0.35:0.25,resolution_steps:16});
    additional[n+2]=node("VAEEncode",{pixels:[String(n+1),0],vae:["3",0]});
    additional[n+3]=node("ReferenceLatent",{conditioning:[conditioning,0],latent:[String(n+2),0]});
    conditioning=String(n+3);
  });
  // Replay the benchmark's ordered, independently scaled images. Batching
  // them would crop differently sized references to a common aspect ratio.
  if (model !== "klein") {
    const inputs: Record<string, unknown> = { prompt: "", seed: 0, "model.images.image_1": ["6", 0] };
    const workflow: Record<string, unknown> = {
      4: node("LoadImage", { image: "portrait.png" }),
      6: node("ImageScaleToTotalPixels", {
        image: ["4", 0], upscale_method: "area", megapixels: angled ? 1.35 : 1, resolution_steps: 16,
      }),
      51: node("SaveImage", { images: ["50", 0], filename_prefix: "vas_booking" }),
    };
    categories.forEach((_, i) => {
      const n = 17 + 4 * i;
      workflow[n] = additional[n];
      workflow[n+1] = additional[n+1];
      inputs["model.images.image_" + (i+2)] = [String(n+1), 0];
    });
    const gpt = model === "gpt";
    Object.assign(inputs, gpt ? {
      model: "gpt-image-2", "model.size": "Custom", "model.custom_width": width,
      "model.custom_height": height, "model.background": "opaque", "model.quality": "high", n: 1,
    } : {model: "Flux.2 [" + model + "]", "model.width": width, "model.height": height});
    workflow[50] = node(gpt ? "OpenAIGPTImageNodeV2" : "Flux2ImageNode", inputs);
    return {
      ...source, id: "vas_booking_" + model + "_v1", name: captureModels[model], version: 1,
      identity_method: "reference_latent", base_model_family: gpt ? "gpt-image-2" : "flux2",
      workflow_sha256: null, positive_prompt_node: "50", positive_prompt_input: "prompt",
      negative_prompt_node: null, negative_prompt_input: null, seed_node: "50", seed_input: "seed",
      reference_image_node: "4", reference_image_input: "image", output_node_ids: ["51"],
      raw_output_node_ids: [], finished_output_node_ids: [], workflow,
    };
  }
  return {
    ...source,
    id: !categories.length ? "vas_flux2_klein_reference_v1" : categories.join() === "prop" ? "vas_flux2_klein_prop_v1" : "vas_flux2_klein_library_v1",
    name: "FLUX.2 Klein 9B · Reference portrait",
    version: 2,
    identity_method: "reference_latent",
    base_model_family: "flux2",
    workflow_sha256: null,
    positive_prompt_node: "5",
    positive_prompt_input: "text",
    negative_prompt_node: null,
    negative_prompt_input: null,
    seed_node: "11",
    seed_input: "noise_seed",
    reference_image_node: "4",
    reference_image_input: "image",
    output_node_ids: ["16"],
    raw_output_node_ids: [],
    finished_output_node_ids: [],
    workflow: {
      1: node("UNETLoader", { unet_name: "flux-2-klein-9b.safetensors", weight_dtype: "default" }),
      2: node("CLIPLoader", { clip_name: "qwen_3_8b.safetensors", type: "flux2" }),
      3: node("VAELoader", { vae_name: "flux2-vae.safetensors" }),
      4: node("LoadImage", { image: "portrait.png" }),
      5: node("CLIPTextEncode", { clip: ["2", 0], text: "" }),
      6: node("ImageScaleToTotalPixels", {
        image: ["4", 0],
        upscale_method: "area",
        megapixels: angled ? 1.35 : 1,
        resolution_steps: 16,
      }),
      7: node("VAEEncode", { pixels: ["6", 0], vae: ["3", 0] }),
      8: node("ReferenceLatent", { conditioning: ["5", 0], latent: ["7", 0] }),
      9: node("EmptyFlux2LatentImage", { width, height, batch_size: 1 }),
      ...additional,
      10: node("BasicGuider", { model: ["1", 0], conditioning: [conditioning, 0] }),
      11: node("RandomNoise", { noise_seed: 0 }),
      12: node("KSamplerSelect", { sampler_name: "euler" }),
      13: node("Flux2Scheduler", { width, height, steps: 4 }),
      14: node("SamplerCustomAdvanced", {
        noise: ["11", 0],
        guider: ["10", 0],
        sampler: ["12", 0],
        sigmas: ["13", 0],
        latent_image: ["9", 0],
      }),
      15: node("VAEDecode", { samples: ["14", 0], vae: ["3", 0] }),
      16: node("SaveImage", { images: ["15", 0], filename_prefix: "vas_reference" }),
    },
  };
}

export function photoPrompt(recipe: unknown, direction: string, fallback: string, variation = "", prop: string | Continuity[] = "") {
  const items = typeof prop==="string" ? (prop ? [{category:"prop" as const,description:prop}] : []) : prop;
  const actions = {
    wardrobe:"Dress the subject in the clothes from",
    accessory:"She wears the accessory from",
    location:"Place her inside the real setting in",
    prop:"Include just one personal object from"
  };
  const instructions = items.map(({category,description},i)=>
    `${actions[category]} image ${i+2}. ${description}`);

  const blocks = (recipe as { blocks?: Record<string, string> })?.blocks;
  if (!blocks?.scene || typeof blocks.scene !== "string") return fallback;
  const wardrobe = blocks.appearance?.match(/^Style language:\s*(.+?)(?:\.\s|$)/im)?.[1];
  const scene = blocks.scene.split(/\n(?:A concise process-aware caption|\d+ image prompt)/i)[0];
  const mug=items.find(e=>e.category==="prop")?.description;
  const targets=directions(recipe,mug,variation);
  const dressed =
    /\b(wear(?:s|ing)?|dressed|wardrobe|outfit|shirt|overshirt|sweatshirt|crew neck|apron|sweater|coat|jacket|dress|jeans|t-shirt|blouse|suit|sleeves|hoodie|uniform)\b/i.test(
      scene + " " + variation,
    );
  return [
    "A single candid photograph of the same adult as image 1. Keep the exact eyebrow arch, eye spacing, cheekbones, lip shape, hairline, age, skin markings and haircut.",
    obliquePortrait(recipe,variation) && "Rotate the same head in three dimensions. Preserve nose projection, the brow-to-chin proportions and jaw contour in perspective. Keep the near eye sharp and hair clear of the cheek.",

    blocking(targets),
    scene,
    variation,
    poseGuidance(scene+" "+variation,mug),
    ...instructions,
    singleMug(mug) && !targets.handleSide && "Exactly one loop on the cup, with an uninterrupted opposite wall.",
    items.some(e=>e.category==="location") && "Keep the camera on the same side of the room or landscape as the setting reference. Keep fixed landmarks on their original sides, sightlines and scale.",
    items.length && "One continuous viewpoint. Align feet and objects with their supporting surfaces. Show weight, contact shadows and natural occlusion.",
    !items.some(r=>r.category==="wardrobe") && !dressed && wardrobe && "Clothing: " + wardrobe + ".",
    direction,
    "Keep the light uneven where it naturally falls. Preserve ordinary skin, stray hairs and fabric creases. Keep subtle asymmetry around the eyes and mouth. Use the reference face throughout. Full bleed, no lettering.",
  ]
    .filter(Boolean)
    .join(" ");
}
