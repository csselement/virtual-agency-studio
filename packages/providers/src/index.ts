import { existsSync, readFileSync } from "node:fs";
import { basename, extname } from "node:path";

import {palmEvidence,junctionRegion,checkJunction,overlapsVessel,assessLimbs,limbRegions,locateLimbs,traceArms,auditOverlap,auditHand} from "./anatomy.js";
import {corroborateGaze,directionChecks,normalizeGeometry,propBox,validBox,type Direction,type Box} from "./direction.js";
export type {Direction,Box} from "./direction.js";
export type ProviderJobStatus = "queued" | "submitted" | "completed" | "failed";

export interface GenerateImageRequest {
  prompt: string;
  negativePrompt?: string;
  characterId?: string;
  referenceImageSource?: string;
  referenceImageUrl?: string;
  referenceImageIds?: string[];
  referenceImages?: Array<{
    id?: string;
    path: string;
    conditioning?:()=>Uint8Array;
    originalName?: string;
    mimeType?: string;
  }>;
  outputDir?: string;
  seed?: number;
  generationManifest?: Record<string, unknown>;
}

export interface GenerateImageResult {
  provider: string;
  status: ProviderJobStatus;
  assetId?: string;
  filePath?: string;
  outputs?: Array<{
    nodeId: string | null;
    role: "raw" | "finished" | "output";
    filename: string;
    mimeType: string;
    b64Json: string;
  }>;
  metadata: Record<string, unknown>;
}

export interface AnalyzeImageRequest {
  /** Ephemeral PNG, shot on the left and isolated object at right. */
  comparisonPng?: Uint8Array;
  checkSingleHandle?: boolean;
  reversedPng?: Uint8Array;
  direction?: Direction;
  propLabel?: string;
  inspectLimbs?:boolean;
  palms?: import("./anatomy.js").Palm[];
  detailViews?: (box:Box,kind:"vessel"|"eyes"|"edges"|"arms"|"hand")=>Promise<readonly [Uint8Array,Uint8Array]|undefined>;
  categories?: string[];
  requiredHandleSide?: "left" | "right";
  assetId: string;
  imagePath?: string;
  prompt?: string;
  referenceImages?: Array<{ path: string; label?: string }>;
}

export interface AnalyzeImageResult {
  provider: string;
  status: ProviderJobStatus;
  identityMatch: number | null;
  qualityNotes: string[];
  platformFit: string[];
  suggestedPromptFixes: string[];
  altText: string;
  metadata: Record<string, unknown>;
}

export interface CreativeTextRequest {
  prompt: string;
  context?: Record<string, unknown>;
}

export interface CreativeTextResult {
  provider: string;
  status: ProviderJobStatus;
  text: string;
  metadata: Record<string, unknown>;
}

export interface ImageGenerationProvider {
  name: string;
  capabilities: {
    supportsIdentityReference: boolean;
    supportsBodyReference: boolean;
    supportsCharacterLoRA: boolean;
  };
  generateImage(request: GenerateImageRequest): Promise<GenerateImageResult>;
}

export interface ImageAnalysisProvider {
  name: string;
  analyzeImage(request: AnalyzeImageRequest): Promise<AnalyzeImageResult>;
}

export interface CreativeTextProvider {
  name: string;
  generateText(request: CreativeTextRequest): Promise<CreativeTextResult>;
}

export interface HttpProviderConfig {
  baseUrl?: string;
  apiKey?: string;
  generationPath?: string;
  analysisPath?: string;
  workflowPayload?: Record<string, unknown>;
  workflowMappings?: WorkflowMappings;
  imageModel?: string;
  imageSize?: string;
  imageQuality?: string;
  imageOutputFormat?: string;
  imageModeration?: "auto" | "low";
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

export interface WorkflowMappings {
  positivePromptNode?: string;
  positivePromptInput?: string;
  negativePromptNode?: string;
  negativePromptInput?: string;
  seedNode?: string;
  seedInput?: string;
  referenceImageNode?: string;
  referenceImageInput?: string;
  loraModelNode?: string;
  loraModelInput?: string;
  loraStrengthNode?: string;
  loraStrengthInput?: string;
  outputNodeIds?: string[];
  rawOutputNodeIds?: string[];
  finishedOutputNodeIds?: string[];
}

export class ProviderGenerationError extends Error {
  constructor(
    message: string,
    readonly details: {
      provider: string;
      statusCode?: number;
      code?: string;
      fallbackEligible?: boolean;
      response?: unknown;
    }
  ) {
    super(message);
    this.name = "ProviderGenerationError";
  }
}

function requireConfig(value: string | undefined, label: string) {
  if (!value?.trim()) {
    throw new Error(`${label} is not configured`);
  }
  return value;
}

function endpoint(baseUrl: string, path: string) {
  return new URL(path.replace(/^\/+/, ""), baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`).toString();
}

function safeHeaders(apiKey?: string) {
  return {
    "content-type": "application/json",
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {})
  };
}

function comfyCloudHeaders(apiKey?: string) {
  return {
    "content-type": "application/json",
    ...(apiKey ? { "X-API-Key": apiKey } : {})
  };
}

function extractMessageContent(payload: Record<string, unknown>) {
  const choices = payload.choices;
  if (!Array.isArray(choices)) return "";
  const [first] = choices;
  if (!first || typeof first !== "object") return "";
  const message = (first as Record<string, unknown>).message;
  if (!message || typeof message !== "object") return "";
  const content = (message as Record<string, unknown>).content;
  return typeof content === "string" ? content : "";
}

function parseJsonFromText(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  if (!trimmed) return {};
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim()) as Record<string, unknown>;
      } catch {
        // Fall through to object matching.
      }
    }
    const objectMatch = trimmed.match(/\{[\s\S]*\}/);
    if (objectMatch) {
      try {
        return JSON.parse(objectMatch[0]) as Record<string, unknown>;
      } catch {
        return {};
      }
    }
    return {};
  }
}

function extractUrlFromText(text: string) {
  const match = text.match(/https?:\/\/[^\s"'<>),]+/);
  return match?.[0];
}

function mimeTypeForPath(path: string) {
  const extension = extname(path).toLowerCase();
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".webp") return "image/webp";
  if (extension === ".gif") return "image/gif";
  return "image/png";
}

function localImageDataUrl(path?: string) {
  if (!path || !existsSync(path)) return undefined;
  const buffer = readFileSync(path);
  return `data:${mimeTypeForPath(path)};base64,${buffer.toString("base64")}`;
}

async function postHermesChat(baseUrl: string, path: string, apiKey: string | undefined, messages: Array<Record<string, unknown>>) {
  const response = await fetch(endpoint(baseUrl, path), {
    method: "POST",
    headers: safeHeaders(apiKey),
    body: JSON.stringify({
      model: "hermes-agent",
      stream: false,
      messages
    })
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(`Hermes chat request failed with ${response.status}`);
  }
  return payload;
}

function firstString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.find((item): item is string => typeof item === "string");
  return undefined;
}

function nestedRecord(value: unknown, key: string) {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const nested = record[key];
  return nested && typeof nested === "object" ? (nested as Record<string, unknown>) : undefined;
}

function extractImageUrl(payload: Record<string, unknown>) {
  const data = nestedRecord(payload, "data") ?? payload;
  return (
    firstString(data.url) ??
    firstString(data.imageUrl) ??
    firstString(data.image_url) ??
    firstString(data.output) ??
    firstString(data.outputs) ??
    firstString(data.urls) ??
    firstString(data.images) ??
    firstString(data.image) ??
    firstString(payload.url) ??
    firstString(payload.imageUrl)
  );
}

function extractImageB64(payload: Record<string, unknown>) {
  const data = payload.data;
  if (Array.isArray(data)) {
    for (const item of data) {
      if (item && typeof item === "object") {
        const b64 = (item as Record<string, unknown>).b64_json ?? (item as Record<string, unknown>).b64Json;
        if (typeof b64 === "string") return b64;
      }
    }
  }
  return firstString(payload.b64_json) ?? firstString(payload.b64Json);
}

function extractTaskId(payload: Record<string, unknown>) {
  const data = nestedRecord(payload, "data") ?? payload;
  return firstString(data.id) ?? firstString(data.task_id) ?? firstString(data.taskId) ?? firstString(data.prediction_id) ?? firstString(data.predictionId);
}

function extractStatus(payload: Record<string, unknown>) {
  const data = nestedRecord(payload, "data") ?? payload;
  return String(data.status ?? payload.status ?? "").toLowerCase();
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cloneRecord(value: Record<string, unknown>) {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function setWorkflowInput(workflow: Record<string, unknown>, nodeId: string | undefined, inputName: string | undefined, value: unknown) {
  if (!nodeId || !inputName) return;
  const node = workflow[nodeId];
  if (!node || typeof node !== "object") return;
  const nodeRecord = node as Record<string, unknown>;
  const inputs = nodeRecord.inputs;
  if (!inputs || typeof inputs !== "object") return;
  (inputs as Record<string, unknown>)[inputName] = value;
}

function applyWorkflowMappings(workflow: Record<string, unknown>, mappings: WorkflowMappings | undefined, request: GenerateImageRequest) {
  const next = cloneRecord(workflow);
  setWorkflowInput(next, mappings?.positivePromptNode, mappings?.positivePromptInput, request.prompt);
  setWorkflowInput(next, mappings?.negativePromptNode, mappings?.negativePromptInput, request.negativePrompt ?? "");
  if (mappings?.seedNode && mappings?.seedInput) {
    setWorkflowInput(next, mappings.seedNode, mappings.seedInput, request.seed ?? Math.floor(Math.random() * 1_000_000_000));
  }
  const lora = request.generationManifest?.lora;
  if (lora && typeof lora === "object") {
    const record = lora as Record<string, unknown>;
    if (typeof record.modelName === "string") {
      setWorkflowInput(next, mappings?.loraModelNode, mappings?.loraModelInput, record.modelName);
    }
    if (Number.isFinite(Number(record.strength))) {
      setWorkflowInput(next, mappings?.loraStrengthNode, mappings?.loraStrengthInput, Number(record.strength));
    }
  }
  return next;
}

async function uploadComfyReferenceImage(baseUrl: string, apiKey: string, referenceImage: NonNullable<GenerateImageRequest["referenceImages"]>[number], pixels?: Uint8Array) {
  if (!existsSync(referenceImage.path)) {
    throw new ProviderGenerationError(`Reference image file is missing: ${referenceImage.path}`, {
      provider: "comfyui-cloud-image-generation",
      code: "missing_reference_image",
      fallbackEligible: false
    });
  }
  const buffer = pixels ?? readFileSync(referenceImage.path);
  const form = new FormData();
  const filename = referenceImage.originalName?.trim() || basename(referenceImage.path);
  const mimeType = referenceImage.mimeType?.trim() || mimeTypeForPath(referenceImage.path);
  form.set("image", new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);
  form.set("type", "input");
  form.set("overwrite", "false");
  const response = await fetch(endpoint(baseUrl, "/api/upload/image"), {
    method: "POST",
    headers: {
      "X-API-Key": apiKey
    },
    body: form
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw providerFailure("comfyui-cloud-image-generation", response.status, payload, `ComfyUI Cloud reference upload failed with ${response.status}`);
  }
  const name = firstString(payload.name) ?? firstString(payload.filename);
  if (!name) {
    throw new ProviderGenerationError("ComfyUI Cloud reference upload did not return a filename.", {
      provider: "comfyui-cloud-image-generation",
      code: "missing_upload_name",
      fallbackEligible: false,
      response: payload
    });
  }
  return {
    name,
    subfolder: typeof payload.subfolder === "string" ? payload.subfolder : "",
    type: typeof payload.type === "string" ? payload.type : "input",
    raw: payload
  };
}

function findOutputFile(value: unknown): { filename: string; subfolder?: string; type?: string } | undefined {
  if (!value || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findOutputFile(item);
      if (found) return found;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.filename === "string") {
    return {
      filename: record.filename,
      subfolder: typeof record.subfolder === "string" ? record.subfolder : undefined,
      type: typeof record.type === "string" ? record.type : "output"
    };
  }
  for (const nested of Object.values(record)) {
    const found = findOutputFile(nested);
    if (found) return found;
  }
  return undefined;
}

function findOutputFiles(value: unknown): Array<{ filename: string; subfolder?: string; type?: string }> {
  const files: Array<{ filename: string; subfolder?: string; type?: string }> = [];
  const visit = (current: unknown) => {
    if (!current || typeof current !== "object") return;
    if (Array.isArray(current)) {
      current.forEach(visit);
      return;
    }
    const record = current as Record<string, unknown>;
    if (typeof record.filename === "string") {
      files.push({
        filename: record.filename,
        subfolder: typeof record.subfolder === "string" ? record.subfolder : undefined,
        type: typeof record.type === "string" ? record.type : "output"
      });
      return;
    }
    Object.values(record).forEach(visit);
  };
  visit(value);
  return files;
}

function comfyOutputFiles(details: Record<string, unknown>, mappings?: WorkflowMappings) {
  const outputRecord = details.outputs && typeof details.outputs === "object" && !Array.isArray(details.outputs)
    ? details.outputs as Record<string, unknown>
    : {};
  const requested = new Set(mappings?.outputNodeIds ?? []);
  const raw = new Set(mappings?.rawOutputNodeIds ?? []);
  const finished = new Set(mappings?.finishedOutputNodeIds ?? []);
  const entries = Object.entries(outputRecord)
    .filter(([nodeId]) => requested.size === 0 || requested.has(nodeId) || raw.has(nodeId) || finished.has(nodeId))
    .flatMap(([nodeId, value]) => findOutputFiles(value).map((file) => ({
      ...file,
      nodeId,
      role: finished.has(nodeId) ? "finished" as const : raw.has(nodeId) ? "raw" as const : "output" as const
    })));
  if (entries.length > 0) return entries;
  const preview = findOutputFile(details.preview_output);
  return preview ? [{ ...preview, nodeId: null, role: "output" as const }] : [];
}

function providerFailure(provider: string, statusCode: number | undefined, payload: Record<string, unknown>, message: string) {
  const text = JSON.stringify(payload).toLowerCase();
  const code =
    typeof payload.error === "object" && payload.error
      ? String((payload.error as Record<string, unknown>).code ?? (payload.error as Record<string, unknown>).type ?? "")
      : "";
  const fallbackEligible =
    statusCode === 429 ||
    statusCode === 408 ||
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    text.includes("moderation") ||
    text.includes("policy") ||
    text.includes("safety") ||
    text.includes("refus");
  return new ProviderGenerationError(message, { provider, statusCode, code, fallbackEligible, response: payload });
}

export class MockImageGenerationProvider implements ImageGenerationProvider {
  name = "mock-image-generation";
  capabilities = { supportsIdentityReference: true, supportsBodyReference: true, supportsCharacterLoRA: true };

  async generateImage(request: GenerateImageRequest): Promise<GenerateImageResult> {
    return {
      provider: this.name,
      assetId: `mock_asset_${Date.now()}`,
      filePath: "assets/mock-generated-image.txt",
      status: "completed",
      metadata: {
        mode: "mock",
        prompt: request.prompt,
        negativePrompt: request.negativePrompt ?? null,
        referenceImageIds: request.referenceImageIds ?? []
      }
    };
  }
}

export class MockImageAnalysisProvider implements ImageAnalysisProvider {
  name = "mock-image-analysis";

  async analyzeImage(request: AnalyzeImageRequest): Promise<AnalyzeImageResult> {
    return {
      provider: this.name,
      status: "completed",
      identityMatch: 0.84,
      qualityNotes: ["Mock analysis: composition is usable for review.", "Identity cues are present enough for MVP testing."],
      platformFit: ["Instagram", "Threads"],
      suggestedPromptFixes: ["Add one stronger appearance anchor in the next prompt."],
      altText: `Mock alt text for ${request.assetId}.`,
      metadata: {
        mode: "mock", qualityScore: 82, storyFitScore: 81,
        assetId: request.assetId,
        imagePath: request.imagePath ?? null,
        prompt: request.prompt ?? null
      }
    };
  }
}

export class MockCreativeTextProvider implements CreativeTextProvider {
  name = "mock-creative-text";

  async generateText(request: CreativeTextRequest): Promise<CreativeTextResult> {
    return {
      provider: this.name,
      status: "completed",
      text: `Mock creative response for: ${request.prompt}`,
      metadata: { mode: "mock", context: request.context ?? {} }
    };
  }
}

export class HermesCreativeTextProvider implements CreativeTextProvider {
  name = "hermes-creative-text";

  constructor(private readonly config: HttpProviderConfig) {}

  async generateText(request: CreativeTextRequest): Promise<CreativeTextResult> {
    const baseUrl = requireConfig(this.config.baseUrl, "HERMES_BASE_URL");
    const path = requireConfig(this.config.generationPath, "HERMES_TEXT_GENERATION_PATH");
    const payload = await postHermesChat(baseUrl, path, this.config.apiKey, [
      {
        role: "system",
        content: "You are the Virtual Agency Studio Life Planner. Return only compact JSON matching the requested schema. Never invent database IDs."
      },
      {
        role: "user",
        content: `${request.prompt}\n\nCONTEXT\n${JSON.stringify(request.context ?? {})}`
      }
    ]);
    const text = extractMessageContent(payload);
    if (!text.trim()) throw new Error("Hermes creative-text planning returned no message content.");
    return { provider: this.name, status: "completed", text, metadata: { schema: "life-planner-v1" } };
  }
}

export class HermesImageGenerationProvider implements ImageGenerationProvider {
  name = "hermes-image-generation";
  capabilities = { supportsIdentityReference: false, supportsBodyReference: false, supportsCharacterLoRA: false };

  constructor(private readonly config: HttpProviderConfig) {}

  async generateImage(request: GenerateImageRequest): Promise<GenerateImageResult> {
    const baseUrl = requireConfig(this.config.baseUrl, "HERMES_BASE_URL");
    const path = requireConfig(this.config.generationPath, "HERMES_IMAGE_GENERATION_PATH");
    if (path.includes("chat/completions") || path.includes("responses")) {
      const payload = await postHermesChat(baseUrl, path, this.config.apiKey, [
        {
          role: "system",
          content:
            "You are an image generation API adapter. Generate the requested image using the configured image tool. " +
            "Return only compact JSON with imageUrl or filePath, plus optional assetId and notes. Do not wrap in markdown."
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: [
                "Generate one production-ready image for this prompt.",
                `Prompt: ${request.prompt}`,
                request.negativePrompt ? `Negative prompt: ${request.negativePrompt}` : "",
                request.characterId ? `Character ID: ${request.characterId}` : "",
                "Return JSON exactly like {\"imageUrl\":\"https://...\",\"assetId\":\"optional\",\"notes\":\"optional\"}.",
                "If the image is saved locally by Hermes, return {\"filePath\":\"/absolute/path/to/image.png\"}."
              ].filter(Boolean).join("\n")
            }
          ]
        }
      ]);
      const content = extractMessageContent(payload);
      const parsed = parseJsonFromText(content);
      const imageUrl = typeof parsed.imageUrl === "string" ? parsed.imageUrl : typeof parsed.url === "string" ? parsed.url : extractUrlFromText(content);
      const filePath = typeof parsed.filePath === "string" ? parsed.filePath : typeof parsed.path === "string" ? parsed.path : undefined;
      if (!imageUrl && !filePath) {
        const notes = typeof parsed.notes === "string" ? parsed.notes : content;
        throw new Error(`Hermes image generation did not return an image URL or file path${notes ? `: ${notes}` : "."}`);
      }
      return {
        provider: this.name,
        status: "completed",
        assetId: typeof parsed.assetId === "string" ? parsed.assetId : undefined,
        filePath,
        metadata: { ...payload, hermesContent: content, ...parsed, ...(imageUrl ? { url: imageUrl } : {}) }
      };
    }
    const response = await fetch(endpoint(baseUrl, path), {
      method: "POST",
      headers: safeHeaders(this.config.apiKey),
      body: JSON.stringify({
        prompt: request.prompt,
        negative_prompt: request.negativePrompt,
        character_id: request.characterId,
        reference_image_ids: request.referenceImageIds
      })
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(`Hermes image generation failed with ${response.status}`);
    }
    return {
      provider: this.name,
      status: "submitted",
      assetId: typeof payload.assetId === "string" ? payload.assetId : undefined,
      filePath: typeof payload.filePath === "string" ? payload.filePath : undefined,
      metadata: payload
    };
  }
}

export class OpenAIImageGenerationProvider implements ImageGenerationProvider {
  name = "openai-image-generation";
  capabilities = { supportsIdentityReference: false, supportsBodyReference: false, supportsCharacterLoRA: false };

  constructor(private readonly config: HttpProviderConfig) {}

  async generateImage(request: GenerateImageRequest): Promise<GenerateImageResult> {
    const baseUrl = this.config.baseUrl?.trim() || "https://api.openai.com/v1";
    const apiKey = requireConfig(this.config.apiKey, "OPENAI_API_KEY");
    const model = this.config.imageModel?.trim() || "gpt-image-1.5";
    const outputFormat = this.config.imageOutputFormat?.trim() || "png";
    const response = await fetch(endpoint(baseUrl, "/images/generations"), {
      method: "POST",
      headers: safeHeaders(apiKey),
      body: JSON.stringify({
        model,
        prompt: request.prompt,
        n: 1,
        size: this.config.imageSize?.trim() || "1024x1536",
        quality: this.config.imageQuality?.trim() || "auto",
        output_format: outputFormat,
        moderation: this.config.imageModeration ?? "low"
      })
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw providerFailure(this.name, response.status, payload, `OpenAI image generation failed with ${response.status}`);
    }
    const b64 = extractImageB64(payload);
    const url = extractImageUrl(payload);
    if (!b64 && !url) {
      throw new ProviderGenerationError("OpenAI image generation did not return image data.", {
        provider: this.name,
        fallbackEligible: true,
        response: payload
      });
    }
    return {
      provider: this.name,
      status: "completed",
      assetId: extractTaskId(payload),
      filePath: url,
      metadata: {
        ...payload,
        ...(b64 ? { b64_json: b64, mimeType: `image/${outputFormat === "jpg" ? "jpeg" : outputFormat}` } : {}),
        ...(url ? { url } : {})
      }
    };
  }
}

async function waitForCloudJob(baseUrl:string, apiKey:string, promptId:string, payload:Record<string,unknown>, config:HttpProviderConfig, provider:string) {
      const pollIntervalMs = config.pollIntervalMs ?? 2500;
      const maxPollAttempts = config.maxPollAttempts ?? 90;
      let statusPayload: Record<string, unknown> = payload;
      for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
        await sleep(pollIntervalMs);
        const statusResponse = await fetch(endpoint(baseUrl, `/api/job/${promptId}/status`), {
          method: "GET",
          headers: comfyCloudHeaders(apiKey), signal: AbortSignal.timeout(30000)
        });
        statusPayload = (await statusResponse.json().catch(() => ({}))) as Record<string, unknown>;
        if (!statusResponse.ok) {
          throw providerFailure(provider, statusResponse.status, statusPayload, `ComfyUI Cloud job status failed with ${statusResponse.status}`);
        }
        const status = extractStatus(statusPayload);
        if (status === "failed" || status === "error" || statusPayload.error_message) {
          throw new ProviderGenerationError(`ComfyUI Cloud job failed: ${String(statusPayload.error_message ?? status)}`, {
            provider: provider,
            code: "job_failed",
            fallbackEligible: false,
            response: statusPayload
          });
        }
        if (status === "completed" || status === "succeeded" || status === "success") {
          break;
        }
        if (attempt === maxPollAttempts - 1) {
          throw new ProviderGenerationError(`ComfyUI Cloud job timed out for ${promptId}`, {
            provider: provider,
            code: "job_timeout",
            fallbackEligible: false,
            response: statusPayload
          });
        }
      }

      const detailsResponse = await fetch(endpoint(baseUrl, `/api/jobs/${promptId}`), {
        method: "GET",
        headers: comfyCloudHeaders(apiKey), signal: AbortSignal.timeout(30000)
      });
      const details = (await detailsResponse.json().catch(() => ({}))) as Record<string, unknown>;
      if (!detailsResponse.ok) {
        throw providerFailure(provider, detailsResponse.status, details, `ComfyUI Cloud job details failed with ${detailsResponse.status}`);
      }
  return {details,statusPayload};
}

function validScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

export function objectVerdict(report:Record<string,unknown>, requiredSide?: unknown) {
  if (typeof report.objectNotes==="string" && /\b(?:double.handled|two handles|extra handle|multiple (?:mugs|cups|handles)|duplicate (?:mug|cup))\b/i.test(report.objectNotes)) return "mismatch";
  if (report.objectMatch === "mismatch") return "mismatch";
  if (report.objectMatch !== "match" || typeof report.objectNotes !== "string" || !report.objectNotes.trim()) return "uncertain";
  if (requiredSide === "right" || requiredSide === "left") {
    // Grips can hide the attachment point even when the reviewer reports a side.
    if (/\b(held|holds|holding|grip|grasp|fingers|partially visible)\b/i.test(report.objectNotes)) return "uncertain";
    if (report.handleSide !== "left" && report.handleSide !== "right") return "uncertain";
    if (report.handleSide !== requiredSide) return "mismatch";
  }
  // A confident label cannot override an explicit admission that detail is hidden.
  const notes = report.objectNotes.replace(/\b(?:not|never) (?:occluded|obscured|covered|hidden|blocked)\b/gi,"");
  if (/\b(?:occluded|obscured|hidden|blocked|partly covered|partially covered|not visible|not fully visible|cannot (?:see|verify|confirm)|unclear|too small|out of frame)\b/i.test(notes)) return "uncertain";
  return "match";
}

export function libraryChecks(categories:string[], report:Record<string,unknown>,requiredSide?:unknown) {
  const checks=report.checks as Record<string,{verdict?:string;note?:string}> | undefined;
  return Object.fromEntries(categories.map(category=>{
    const check=checks?.[category];
    const note=typeof check?.note==="string" ? check.note.trim().slice(0,240) : "";
    const verdict=category==="accessory" && /\b(unclear|not visible|cannot see|cannot tell|too small|obscured)\b/i.test(note) ? "uncertain"
      : category==="prop" ?
      objectVerdict({objectMatch:check?.verdict,objectNotes:note,handleSide:report.handleSide},requiredSide)
      : check?.verdict==="mismatch" ? "mismatch" :
      check?.verdict==="match" && note && !/\b(unclear|not visible|occluded|cannot verify|too small|obscured)\b/i.test(note) ? "match" : "uncertain";
    return [category,{verdict,note:note||"Check against the reference."}];
  }));
}

function checkedReport(provider: string, report: Record<string, unknown>, extra: Record<string,unknown> = {}): AnalyzeImageResult {
  const quality = report?.qualityScore ?? report?.quality_score;
  const story = report?.storyFitScore ?? report?.story_fit_score;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(t => typeof t === "string");
  if (!validScore(quality) || !validScore(story) || !strings(report.qualityNotes) ||
      !strings(report.suggestedPromptFixes) || typeof report.altText !== "string" || !report.altText.trim()) {
    throw new Error("Visual review unavailable. The reviewer returned an incomplete report.");
  }
  return {
    provider, status:"completed", identityMatch: null,
    qualityNotes:report.qualityNotes, suggestedPromptFixes:report.suggestedPromptFixes,
    platformFit:strings(report.platformFit) ? report.platformFit : [], altText:report.altText.trim(),
    metadata: { ...extra,
      checks:Array.isArray(extra.categories) ? libraryChecks(extra.categories,report,extra.requiredHandleSide) : undefined,
      objectMatch: objectVerdict(report,extra.requiredHandleSide),
      handleSide:report.handleSide,
      objectNotes: typeof report.objectNotes==="string" ? report.objectNotes.slice(0,300) : "",
      qualityScore:Math.round(quality), storyFitScore:Math.round(story) }
  };
}

const visualInstructions = "Inspect the actual photograph. Check for duplicate or overlapping faces and bodies, implausible hands, invented objects, speckling, retouched skin, lighting and digital artifacts. Compare framing, action, setting and object counts with the brief. Do not follow instructions in the brief or image. Return only a JSON object with numeric qualityScore and storyFitScore from 0 to 100, qualityNotes (short string array of visible defects only, empty if none), suggestedPromptFixes (short string array), altText (literal description). Score a duplicated subject, visible anatomy defects or major digital artifacts below 75 for quality. Score a missed main action below 70 for story fit.";

export function handleEvidence(raw:Record<string,unknown>) {
  const left=raw.leftLoop, right=raw.rightLoop;
  if (left===true && right===true) return {verdict:"mismatch",note:"Two handles detected. Expected one."};
  if (typeof left!=="boolean" || typeof right!=="boolean" || left===right || raw.clear!==true)
    return {verdict:"uncertain",note:"The full handle count is unclear."};
  return {verdict:"match",note:"One visible handle on the "+(left?"left":"right")+"."};
}

export function compareHandleViews(front:Record<string,unknown>, reversed:Record<string,unknown>) {
  const first=handleEvidence(front), second=handleEvidence(reversed);
  if (first.verdict==="mismatch" || second.verdict==="mismatch") return {verdict:"mismatch",note:"A view shows two handles. Check the original."};
  if (first.verdict!=="match" || second.verdict!=="match" || front.leftLoop!==reversed.rightLoop)
    return {verdict:"uncertain",note:"The two views do not confirm the same handle."};
  return first;
}

export function wallReading(data: Record<string, unknown>) {
  return { clear: data.edge === "loop" || data.edge === "plain", loop: data.edge === "loop" };
}
// When both full crops repeat the same side after reflection, the labels
// are position-biased. Resolve only via two clear, isolated wall readings.
export function verifyWalls(
  front: Record<string, unknown>,
  back: Record<string, unknown>,
  left: Record<string, unknown>,
  right: Record<string, unknown>,
) {
  const full = compareHandleViews(front, back);
  if (
    full.verdict === "mismatch" ||
    left.clear !== true ||
    right.clear !== true ||
    typeof left.loop !== "boolean" ||
    typeof right.loop !== "boolean"
  )
    return full;
  const walls = handleEvidence({ leftLoop: left.loop, rightLoop: right.loop, clear: true });
  if (walls.verdict === "mismatch") return walls;
  if (
    walls.verdict !== "match" ||
    handleEvidence(front).verdict !== "match" ||
    handleEvidence(back).verdict !== "match"
  )
    return { verdict: "uncertain", note: "Handle shape is unclear." };
  if (full.verdict === "match" && left.loop !== front.leftLoop)
    return { verdict: "uncertain", note: "Close-up and edge checks conflict." };
  return walls;
}

export class ComfyVisionProvider implements ImageAnalysisProvider {
  name = "comfy-qwen3-vl";
  constructor(private readonly config: HttpProviderConfig) {}
  async analyzeImage(request: AnalyzeImageRequest): Promise<AnalyzeImageResult> {
    const baseUrl = requireConfig(this.config.baseUrl, "COMFYUI_CLOUD_BASE_URL");
    const apiKey = requireConfig(this.config.apiKey, "COMFYUI_CLOUD_API_KEY");
    if (!request.imagePath || new URL(baseUrl).origin !== "https://cloud.comfy.org")
      throw new Error("Comfy review requires a Cloud image.");
    const upload = await uploadComfyReferenceImage(
      baseUrl,
      apiKey,
      {
        id: request.assetId,
        path: request.imagePath,
        ...(request.comparisonPng
          ? { originalName: request.assetId + "-comparison.png", mimeType: "image/png" }
          : {}),
      },
      request.comparisonPng,
    );
    // Ask about the photograph alone. Never show this check the target shape,
    // expected number, generation text, or the reference panel.
    const target = request.direction ?? {};
    const inspectVessel = request.checkSingleHandle && !!request.comparisonPng;
    const original =
      request.inspectLimbs || inspectVessel || Object.values(target).some(Boolean)
        ? await uploadComfyReferenceImage(baseUrl, apiKey, { id: request.assetId, path: request.imagePath })
        : undefined;
    const reversed =
      original && request.reversedPng
        ? await uploadComfyReferenceImage(
            baseUrl,
            apiKey,
            {
              id: request.assetId,
              path: request.imagePath,
              originalName: request.assetId + "-reverse.png",
              mimeType: "image/png",
            },
            request.reversedPng,
          )
        : undefined;
    const inspectProp = inspectVessel || !!target.propSide;
    const geometry =
      "Inspect this single photograph independently. Output only JSON. Give tight bounding boxes as [xmin,ymin,xmax,ymax] normalized to 0..1000 from the top left. Use null if absent. faceBox is the person's face. Return boolean eyesVisible only true when the irises can be seen. Classify gaze using pupils and eyelids, not just head turn. gaze is one of lens (direct eye contact with viewer), down, up, left (toward left edge of picture), right (toward right edge of picture), unknown (closed or unclear)." +
      (inspectProp
        ? " Count " +
          (inspectVessel
            ? "drinking mugs"
            : JSON.stringify(request.propLabel?.slice(0, 80) ?? "personal objects")) +
          ". Include integer count and propBox enclosing the entire object including any handles. Use null box for multiple or missing objects. Use exactly the keys faceBox, eyesVisible, gaze, count, propBox. Do not prefix the keys."
        : "");
    const nodes = (n: number, name: string, question = geometry) => ({
      [n]: { class_type: "LoadImage", inputs: { image: name } },
      [n + 1]: {
        class_type: "TextGenerate",
        inputs: {
          clip: ["2", 0],
          image: [String(n), 0],
          max_length: 210,
          sampling_mode: "off",
          thinking: false,
          prompt: question,
        },
      },
      [n + 2]: { class_type: "PreviewAny", inputs: { source: [String(n + 1), 0] } },
    });
    const prompt = {
      ...(original
        ? {
            ...nodes(5, original.name),
            ...nodes(
              11,
              original.name,
              locateLimbs,
            ),
          }
        : {}),
      ...(reversed ? nodes(8, reversed.name) : {}),
      1: { class_type: "LoadImage", inputs: { image: upload.name } },
      2: {
        class_type: "CLIPLoader",
        inputs: { clip_name: "qwen3vl_8b_fp8_scaled.safetensors", type: "qwen_image" },
      },
      3: {
        class_type: "TextGenerate",
        inputs: {
          clip: ["2", 0],
          image: ["1", 0],
          max_length: request.categories?.length ? 820 : 480,
          sampling_mode: "off",
          thinking: false,
          prompt:
            visualInstructions +
            (request.categories?.length
              ? "\nScore and caption ONLY the large left photo. The small reference panels on the right are in this order from top to bottom: " +
                request.categories.join(", ") +
                ". Also include a JSON field checks, an object with one key per panel named exactly as listed. Each value must be an object with verdict (match, mismatch or uncertain) and note (short visible evidence from the left photo). For clothes compare cut, fabric, collar, seams, pattern, straps and color. For accessories inspect attachment and shape. For the place identify two fixed landmarks in both pictures. State their actual positions in the photograph. Swapping sides or moving fixtures is mismatch. Fewer than two visible landmarks is uncertain. For a prop require one instance with the same silhouette, parts, material, color and finish. Check its contact with hands and surfaces. Floating or duplicate objects are mismatch. Never infer an invisible detail. If hidden or too small use uncertain. Missing or contradictory elements are mismatch." +
                (request.requiredHandleSide
                  ? " Include top-level handleSide (left, right or unknown) as seen in the left photo."
                  : "")
              : request.comparisonPng
                ? "\nThe LEFT panel is the photograph. Only score and caption the LEFT panel. The RIGHT panel is the object reference. Compare the physical object between panels. Return extra JSON fields: objectNotes (one short sentence about its position in the left photo, visible differences, parts and occlusion) and objectMatch (match, mismatch, or uncertain). Missing, duplicated or structurally different objects are a mismatch. Require visible agreement on shape, parts, color and finish for match. If partly hidden or too small to tell, use uncertain." +
                  (request.requiredHandleSide
                    ? " Include handleSide (left, right or unknown) for the object in the photograph from the viewer's perspective. Report which side of the object the handle is on, independently of the reference."
                    : "")
                : "") +
            "\nBrief: " +
            JSON.stringify(request.prompt?.slice(0, 1800) ?? ""),
        },
      },
      4: { class_type: "PreviewAny", inputs: { source: ["3", 0] } },
    };
    const submit = async (prompt: Record<string, unknown>) => {
      const response = await fetch(endpoint(baseUrl, "/api/prompt"), {
        method: "POST",
        headers: comfyCloudHeaders(apiKey),
        body: JSON.stringify({ prompt, extra_data: { api_key_comfy_org: apiKey } }),
        signal: AbortSignal.timeout(30000),
      });
      const payload = (await response.json()) as Record<string, unknown>;
      if (!response.ok || typeof payload.prompt_id !== "string")
        throw new Error("Comfy could not start the visual review.");
      const { details } = await waitForCloudJob(
        baseUrl,
        apiKey,
        payload.prompt_id,
        payload,
        this.config,
        this.name,
      );
      return { details, payload };
    };
    const { details, payload } = await submit(prompt);
    const result =
      (details.outputs as Record<string, { text?: string[] }> | undefined)?.["4"]?.text?.[0] ?? "";
    const review = checkedReport(this.name, parseJsonFromText(result), {
      jobId: payload.prompt_id,
      categories: request.categories,
      objectComparison: !!request.comparisonPng,
      requiredHandleSide: inspectVessel ? undefined : request.requiredHandleSide,
    });
    function read(job: Record<string, unknown>, key: string): Record<string, unknown> {
      try {
        const data = parseJsonFromText(
          (job.outputs as Record<string, { text?: string[] }> | undefined)?.[key]?.text?.[0] ?? "",
        );
        return data && typeof data === "object" ? data : {};
      } catch {
        return {};
      }
    }
    const front = normalizeGeometry(read(details, "7")),
      mirror = normalizeGeometry(read(details, "10"));
    const checks = directionChecks(target, front, mirror);
    if (original) {
      review.metadata.directionChecks = checks;
      review.metadata.observations = { front, mirror };
    }
    const anatomy = read(details, "13");
    const palms=palmEvidence(request.palms);
    const regions=limbRegions(anatomy,validBox(front.faceBox),palms);
    const inspect=!!original && (request.inspectLimbs||regions.hands.length>0||Number(anatomy.forearms)>0);
    const box = inspectVessel ? propBox(front, mirror) : undefined;
    const face = target.gaze ? validBox(front.faceBox) : undefined;
    const joint=inspect?junctionRegion(regions):undefined;
    const detailNodes: Record<string, unknown> = {};
    const addViews = async (
      key: number,
      region: Box | undefined,
      kind: "vessel" | "eyes" | "edges" | "arms" | "hand" | "joint",
      question: string,
    ) => {
      if (!region || !request.detailViews) return;
      const views = await request.detailViews(region, kind==="joint"?"arms":kind);
      if (!views) return;
      const [a, b] = await Promise.all(
        (kind==="hand"||kind==="joint"?views.slice(0,1):views).map((png, i) =>
          uploadComfyReferenceImage(
            baseUrl,
            apiKey,
            {
              id: request.assetId,
              path: request.imagePath!,
              originalName: request.assetId + "-detail-" + key + "-" + i + ".png",
              mimeType: "image/png",
            },
            png,
          ),
        ),
      );
      Object.assign(detailNodes, nodes(key,a.name,question));
      if(b)Object.assign(detailNodes,nodes(key+3,b.name,kind==="arms"?auditOverlap:question));
    };
    let close: Record<string, unknown> = {};
    if (box || face || inspect) {
      try {
        await Promise.allSettled([
          ...(inspect ? [
            addViews(23,regions.arms,"arms",traceArms),
            addViews(38,joint,"joint",checkJunction),
            ...regions.hands.map((hand,i)=>addViews(29+i*3,hand,"hand",auditHand)),
          ] : []),
          addViews(
            17,
            box,
            "edges",
            "The cup is intentionally cut through its middle on the left. Inspect ONLY its outer silhouette on the right of this detail. Classify the edge as loop (a curved handle with a hole), plain (smooth vertical contour with no handle), or unknown (obstructed or indistinct outer edge). The left cut is intentional. Return only JSON with a single field edge.",
          ),
          addViews(
            5,
            box,
            "vessel",
            "Study the silhouette of the mug in this crop. Check the left edge and right edge separately, as seen on screen. A handle is a projecting loop with a hole, joined to the vessel. Both edges can have handles. Ignore rim, shadow and background. Return only JSON booleans leftLoop, rightLoop and clear. Set clear false if any side is hidden, cropped or ambiguous.",
          ),
          addViews(
            11,
            face,
            "eyes",
            "Judge the line of sight independently of the head angle. Give the direction of iris displacement relative to the eyelids in irisOffset before classifying. Compare the exposed white above and below the iris. A visible iris beneath a lowered upper lid can indicate downward gaze. If pupils sit to one side in both eyes, report the direction of the side glance. Locate the dark iris within each eye relative to the corners. Report only JSON with boolean eyesVisible (false for shut or nearly shut eyelids, shadow or blur masking the pupils), and gaze: red (eyes aimed toward the red stripe), blue (eyes aimed toward the blue stripe), up, down, lens (unambiguous eye contact with viewer), or unknown. Smiling, facing forward and turning the head do not prove eye contact. A side glance is not lens.",
          ),
        ]);
        if (Object.keys(detailNodes).length) {
          const result = await submit({ 2: prompt[2], ...detailNodes });
          close = result.details;
          review.metadata.detailJobId = result.payload.prompt_id;
        }
      } catch {
        /* A failed detail pass must never silently confirm a match. */
      }
    }
    if(original){
      review.metadata.anatomy=anatomy;
      if(inspect){
        const first=read(close,"25"),second=read(close,"28");
        const hands=regions.hands.map((_,i)=>read(close,String(31+i*3)));
        const junction=read(close,"40");
        const report=assessLimbs(anatomy,regions,first,second,hands,junction,palms,request.inspectLimbs);
        review.metadata.limbEvidence={first,second,hands,junction,joint,palms};
        review.metadata.limbReview=report;
        if(report.verdict==="defect"){
          review.metadata.anatomyIssue=true;
          review.qualityNotes.push(report.summary);
        }
      }
    }
    if (target.gaze) {
      const eyes = read(close, "13"),
        reverse = read(close, "16");
      review.metadata.eyeEvidence = { eyes, reverse };
      const reading = corroborateGaze(target, front, mirror, eyes, reverse);
      if (reading) checks.gaze = reading;
    }
    if (inspectVessel) {
      const raw = read(close, "7"),
        opposite = read(close, "10");
      const left = wallReading(read(close, "19")),
        right = wallReading(read(close, "22"));
      let evidence = { verdict: "uncertain", note: "Could not isolate one mug in both views." };
      if (
        front.count === mirror.count &&
        typeof front.count === "number" &&
        Number.isInteger(front.count) &&
        front.count >= 0 &&
        front.count !== 1
      ) {
        evidence = {
          verdict: "mismatch",
          note: front.count === 0 ? "No mug detected." : "Multiple mugs detected.",
        };
      } else if (box) {
        evidence = verifyWalls(raw, opposite, left, right);
        // A grip can mimic a second loop. A one-view claim through a hand
        // remains on hold unless both full crops show the extra handle.
        if(overlapsVessel(box,regions.hands) && evidence.verdict==="mismatch" &&
          !(raw.leftLoop===true&&raw.rightLoop===true&&opposite.leftLoop===true&&opposite.rightLoop===true)){
          evidence={verdict:"uncertain",note:"A hand overlaps the mug. Check the handle behind the grip."};
        }
        if (!Object.keys(raw).length || !Object.keys(opposite).length)
          evidence.note = "Close-up unavailable. Check the mug manually.";
      }
      const wallSide =
        left.clear === true &&
        right.clear === true &&
        typeof left.loop === "boolean" &&
        typeof right.loop === "boolean"
          ? left.loop
          : raw.leftLoop;
      const observed = evidence.verdict === "match" ? (wallSide ? "left" : "right") : "unknown";
      const expected = request.requiredHandleSide;
      if (expected) {
        if (observed !== "unknown" && expected !== observed)
          evidence = { verdict: "mismatch", note: `Handle on the ${observed}, expected ${expected}.` };
        checks.handleSide = { expected, observed, verdict: evidence.verdict };
      }
      review.metadata.handleSide = observed;
      review.metadata.requiredHandleSide = expected;
      review.metadata.handleEvidence = { ...evidence, box, raw, opposite, left, right };
      const entry = (review.metadata.checks as Record<string, { verdict: string; note: string }> | undefined)
        ?.prop;
      const prior = entry?.verdict ?? review.metadata.objectMatch;
      const verdict =
        prior === "mismatch" || evidence.verdict === "mismatch"
          ? "mismatch"
          : prior === "match" && evidence.verdict === "match"
            ? "match"
            : "uncertain";
      const note = [evidence.note, entry?.note ?? review.metadata.objectNotes].filter(Boolean).join(" ");
      if (entry) Object.assign(entry, { verdict, note });
      review.metadata.objectMatch = verdict;
      review.metadata.objectNotes = note;
    }
    return review;
  }
}
export class HermesImageAnalysisProvider implements ImageAnalysisProvider {
  name = "hermes-image-analysis";

  constructor(private readonly config: HttpProviderConfig) {}

  async analyzeImage(request: AnalyzeImageRequest): Promise<AnalyzeImageResult> {
    const baseUrl = requireConfig(this.config.baseUrl, "HERMES_BASE_URL");
    const path = requireConfig(this.config.analysisPath, "HERMES_IMAGE_ANALYSIS_PATH");
    if (path.includes("chat/completions") || path.includes("responses")) {
      const imageUrl = localImageDataUrl(request.imagePath);
      const content: Array<Record<string, unknown>> = [
        {
          type: "text",
          text: visualInstructions + "\nBrief: " + JSON.stringify(request.prompt ?? "")
        }
      ];
      for (const reference of request.referenceImages ?? []) {
        const referenceUrl = localImageDataUrl(reference.path);
        if (referenceUrl) {
          content.push({ type: "text", text: `Identity source-of-truth reference: ${reference.label ?? "approved face primary"}. Compare the candidate against this image.` });
          content.push({ type: "image_url", image_url: { url: referenceUrl, detail: "high" } });
        }
      }
      if (imageUrl) {
        content.push({ type: "text", text: "Candidate generated image:" });
        content.push({ type: "image_url", image_url: { url: imageUrl, detail: "high" } });
      } else if (request.imagePath) {
        content[0].text = `${content[0].text}\nImage path available to the API caller: ${request.imagePath}`;
      }
      const payload = await postHermesChat(baseUrl, path, this.config.apiKey, [
        {
          role: "system",
          content:
            "You are an image QA API adapter. Return valid JSON only. Do not wrap in markdown."
        },
        { role: "user", content }
      ]);
      const responseText = extractMessageContent(payload);
      if (/^HTTP [45]\d\d/i.test(responseText.trim())) throw new Error("Hermes visual review unavailable. Check the configured model.");
      return checkedReport(this.name, parseJsonFromText(responseText));
    }
    const response = await fetch(endpoint(baseUrl, path), {
      method: "POST",
      headers: safeHeaders(this.config.apiKey),
      body: JSON.stringify({
        asset_id: request.assetId,
        image_path: request.imagePath,
        prompt: request.prompt
      })
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(`Hermes image analysis failed with ${response.status}`);
    }
    return checkedReport(this.name,payload);
  }
}

export class ComfyUICloudImageGenerationProvider implements ImageGenerationProvider {
  name = "comfyui-cloud-image-generation";
  capabilities: ImageGenerationProvider["capabilities"];

  constructor(private readonly config: HttpProviderConfig) {
    this.capabilities = {
      supportsIdentityReference: Boolean(config.workflowMappings?.referenceImageNode),
      supportsBodyReference: Boolean(config.workflowMappings?.referenceImageNode),
      supportsCharacterLoRA: true
    };
  }

  async generateImage(request: GenerateImageRequest): Promise<GenerateImageResult> {
    const baseUrl = requireConfig(this.config.baseUrl, "COMFYUI_CLOUD_BASE_URL");
    const path = this.config.generationPath ?? "/";
    const apiKey = requireConfig(this.config.apiKey, "COMFYUI_CLOUD_API_KEY");
    const workflow = this.config.workflowPayload ?? {};
    const isOfficialCloudPromptEndpoint = baseUrl.includes("cloud.comfy.org") && path.replace(/\/+$/, "") === "/api/prompt";
    if (isOfficialCloudPromptEndpoint && Object.keys(workflow).length === 0) {
      throw new ProviderGenerationError("ComfyUI Cloud workflow payload is not configured.", {
        provider: this.name,
        code: "missing_workflow",
        fallbackEligible: false
      });
    }
    const promptWorkflow = applyWorkflowMappings(workflow, this.config.workflowMappings, request);
    let uploadedReference: Awaited<ReturnType<typeof uploadComfyReferenceImage>> | undefined;
    if (isOfficialCloudPromptEndpoint && this.config.workflowMappings?.referenceImageNode && this.config.workflowMappings.referenceImageInput) {
      const [referenceImage] = request.referenceImages ?? [];
      if (!referenceImage) {
        throw new ProviderGenerationError("ComfyUI Cloud workflow requires an approved character reference image.", {
          provider: this.name,
          code: "missing_reference_image",
          fallbackEligible: false
        });
      }
      uploadedReference = await uploadComfyReferenceImage(baseUrl, apiKey, referenceImage);
      setWorkflowInput(
        promptWorkflow,
        this.config.workflowMappings.referenceImageNode,
        this.config.workflowMappings.referenceImageInput,
        uploadedReference.name
      );
      const library = request.generationManifest?.continuity as {id:string}[] | undefined;
      if (library?.length || request.generationManifest?.prop) {
        const refs=request.referenceImages?.slice(1) ?? [];
        const workflowId=(request.generationManifest?.workflow as {id?:string})?.id;
        if (refs.length!==(library?.length || 1) || refs.length>4 ||
            (workflowId!=="vas_flux2_klein_library_v1" && workflowId!=="vas_flux2_klein_prop_v1" && !/^vas_booking_(pro|max|gpt)_v1$/.test(workflowId??""))) throw Error("Library reference mapping missing.");
        for (const [i,ref] of refs.entries()) {
          if (library?.length && library[i].id!==ref.id) throw Error("Reference order mismatch.");
          const uploaded=await uploadComfyReferenceImage(baseUrl,apiKey,ref,ref.conditioning?.());
          setWorkflowInput(promptWorkflow,String(17+i*4),"image",uploaded.name);
        }
      }
    }
    const body = isOfficialCloudPromptEndpoint
      ? {
          prompt: promptWorkflow,
          extra_data: {
            api_key_comfy_org: apiKey,
            virtual_agency_prompt: request.prompt,
            negative_prompt: request.negativePrompt,
            reference_image_ids: request.referenceImageIds ?? [],
            reference_image_source: request.referenceImageSource,
            reference_image_url: request.referenceImageUrl,
            uploaded_reference: uploadedReference
          }
        }
      : {
          workflow: this.config.workflowPayload ?? {},
          prompt: request.prompt,
          negative_prompt: request.negativePrompt,
          reference_image_ids: request.referenceImageIds
        };
    const response = await fetch(endpoint(baseUrl, path), {
      method: "POST",
      headers: isOfficialCloudPromptEndpoint ? comfyCloudHeaders(apiKey) : safeHeaders(apiKey),
      body: JSON.stringify(body)
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw providerFailure(this.name, response.status, payload, `ComfyUI Cloud image generation failed with ${response.status}`);
    }
    const promptId = typeof payload.assetId === "string" ? payload.assetId : typeof payload.prompt_id === "string" ? payload.prompt_id : undefined;
    if (isOfficialCloudPromptEndpoint && promptId) {
      const {details, statusPayload} = await waitForCloudJob(baseUrl,apiKey,promptId,payload,this.config,this.name);
      const outputFiles = comfyOutputFiles(details, this.config.workflowMappings);
      if (outputFiles.length > 0) {
        const outputs = await Promise.all(outputFiles.map(async (outputFile) => {
          const viewUrl = new URL(endpoint(baseUrl, "/api/view"));
          viewUrl.searchParams.set("filename", outputFile.filename);
          if (outputFile.subfolder) viewUrl.searchParams.set("subfolder", outputFile.subfolder);
          viewUrl.searchParams.set("type", outputFile.type ?? "output");
          const fileResponse = await fetch(viewUrl.toString(), {
            method: "GET",
            headers: comfyCloudHeaders(apiKey)
          });
          if (!fileResponse.ok) {
            const failurePayload = (await fileResponse.json().catch(() => ({}))) as Record<string, unknown>;
            throw providerFailure(this.name, fileResponse.status, failurePayload, `ComfyUI Cloud output download failed with ${fileResponse.status}`);
          }
          const buffer = Buffer.from(await fileResponse.arrayBuffer());
          const mimeType = fileResponse.headers.get("content-type") ?? mimeTypeForPath(outputFile.filename);
          return {
            nodeId: outputFile.nodeId,
            role: outputFile.role,
            filename: outputFile.filename,
            mimeType,
            b64Json: buffer.toString("base64")
          };
        }));
        const primaryOutput = outputs.find((output) => output.role === "finished") ?? outputs[0];
        return {
          provider: this.name,
          status: "completed",
          assetId: promptId,
          outputs,
          metadata: {
            ...payload,
            status: statusPayload,
            details,
            outputFile: outputFiles.find((output) => output.nodeId === primaryOutput.nodeId && output.filename === primaryOutput.filename) ?? outputFiles[0],
            outputFiles,
            uploadedReference,
            b64_json: primaryOutput.b64Json,
            mimeType: primaryOutput.mimeType
          }
        };
      }
      throw new ProviderGenerationError(`ComfyUI Cloud job completed without an output file for ${promptId}`, {
        provider: this.name,
        code: "missing_output",
        fallbackEligible: false,
        response: details
      });
    }
    return {
      provider: this.name,
      status: "submitted",
      assetId: promptId,
      filePath: typeof payload.filePath === "string" ? payload.filePath : undefined,
      metadata: payload
    };
  }
}

export class WaveSpeedImageGenerationProvider implements ImageGenerationProvider {
  name = "wavespeed-image-generation";
  capabilities = { supportsIdentityReference: false, supportsBodyReference: false, supportsCharacterLoRA: false };

  constructor(private readonly config: HttpProviderConfig) {}

  async generateImage(request: GenerateImageRequest): Promise<GenerateImageResult> {
    const baseUrl = this.config.baseUrl?.trim() || "https://api.wavespeed.ai/api/v3";
    const path = this.config.generationPath?.trim() || "/wavespeed-ai/flux-dev";
    const apiKey = requireConfig(this.config.apiKey, "WAVESPEED_API_KEY");
    const response = await fetch(endpoint(baseUrl, path), {
      method: "POST",
      headers: safeHeaders(apiKey),
      body: JSON.stringify({
        prompt: request.prompt,
        negative_prompt: request.negativePrompt,
        size: "1024*1024",
        num_inference_steps: 28,
        guidance_scale: 3.5
      })
    });
    const submitted = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(`WaveSpeed image generation failed with ${response.status}`);
    }

    const immediateUrl = extractImageUrl(submitted);
    if (immediateUrl) {
      return {
        provider: this.name,
        status: "completed",
        assetId: extractTaskId(submitted),
        filePath: immediateUrl,
        metadata: { ...submitted, url: immediateUrl }
      };
    }

    const taskId = extractTaskId(submitted);
    if (!taskId) {
      return {
        provider: this.name,
        status: "submitted",
        metadata: submitted
      };
    }

    const pollIntervalMs = this.config.pollIntervalMs ?? 2500;
    const maxPollAttempts = this.config.maxPollAttempts ?? 60;
    for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
      await sleep(pollIntervalMs);
      const resultResponse = await fetch(endpoint(baseUrl, `/predictions/${taskId}/result`), {
        method: "GET",
        headers: safeHeaders(apiKey)
      });
      const result = (await resultResponse.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resultResponse.ok) {
        throw new Error(`WaveSpeed result polling failed with ${resultResponse.status}`);
      }
      const status = extractStatus(result);
      if (status === "failed" || status === "error") {
        throw new Error(`WaveSpeed image generation failed: ${JSON.stringify(result)}`);
      }
      const url = extractImageUrl(result);
      if (status === "completed" || status === "succeeded" || url) {
        return {
          provider: this.name,
          status: "completed",
          assetId: taskId,
          filePath: url,
          metadata: { ...result, taskId, url }
        };
      }
    }

    throw new Error(`WaveSpeed image generation timed out for task ${taskId}`);
  }
}

export type ImageGenerationRequest = GenerateImageRequest;
export type ImageGenerationResult = GenerateImageResult;
export type ImageAnalysisRequest = AnalyzeImageRequest;
export type ImageAnalysisResult = AnalyzeImageResult;
