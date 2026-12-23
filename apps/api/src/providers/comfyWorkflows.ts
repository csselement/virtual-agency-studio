import type { ComfyWorkflowSummary } from "../db/repositories";

export const contentTiers = ["sfw_standard", "sfw_sensitive", "mature_adult"] as const;

export type ActivatableContentTier = (typeof contentTiers)[number];

export interface ComfyWorkflowInput {
  id?: string;
  name: string;
  workflow: Record<string, unknown>;
  positivePromptNode?: string | null;
  positivePromptInput?: string | null;
  negativePromptNode?: string | null;
  negativePromptInput?: string | null;
  seedNode?: string | null;
  seedInput?: string | null;
  referenceImageNode?: string | null;
  referenceImageInput?: string | null;
  loraModelNode?: string | null;
  loraModelInput?: string | null;
  loraStrengthNode?: string | null;
  loraStrengthInput?: string | null;
  outputNodeIds?: string[];
  rawOutputNodeIds?: string[];
  finishedOutputNodeIds?: string[];
  defaultForTiers?: string[];
  status?: string;
}

export interface WorkflowValidationResult {
  valid: boolean;
  outputNodeIds: string[];
  error: string | null;
}

export interface ComfyWorkflowPreflightResult {
  ready: boolean;
  setupRequired: boolean;
  identityMethod: "pulid_flux" | "lora_flux2" | "other";
  baseModelFamily: "flux" | "flux2" | "sdxl" | "unknown";
  requiredNodeClasses: string[];
  missingNodeClasses: string[];
  missingModels: string[];
  error: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function parseJsonRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    const parsed = JSON.parse(value);
    const record = asRecord(parsed);
    if (!record) throw new Error("Workflow JSON must be an object.");
    return record;
  }
  const record = asRecord(value);
  if (!record) throw new Error("Workflow JSON must be an object.");
  return record;
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).map((item) => item.trim()).filter(Boolean);
  if (typeof value === "string") {
    return value.split(",").map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

export function normalizeComfyWorkflowInput(value: Record<string, unknown>): ComfyWorkflowInput {
  return {
    id: typeof value.id === "string" ? value.id : undefined,
    name: String(value.name ?? "").trim(),
    workflow: parseJsonRecord(value.workflow ?? value.workflowJson ?? {}),
    positivePromptNode: typeof value.positivePromptNode === "string" ? value.positivePromptNode.trim() || null : null,
    positivePromptInput: typeof value.positivePromptInput === "string" ? value.positivePromptInput.trim() || null : null,
    negativePromptNode: typeof value.negativePromptNode === "string" ? value.negativePromptNode.trim() || null : null,
    negativePromptInput: typeof value.negativePromptInput === "string" ? value.negativePromptInput.trim() || null : null,
    seedNode: typeof value.seedNode === "string" ? value.seedNode.trim() || null : null,
    seedInput: typeof value.seedInput === "string" ? value.seedInput.trim() || null : null,
    referenceImageNode: typeof value.referenceImageNode === "string" ? value.referenceImageNode.trim() || null : null,
    referenceImageInput: typeof value.referenceImageInput === "string" ? value.referenceImageInput.trim() || null : null,
    loraModelNode: typeof value.loraModelNode === "string" ? value.loraModelNode.trim() || null : null,
    loraModelInput: typeof value.loraModelInput === "string" ? value.loraModelInput.trim() || null : null,
    loraStrengthNode: typeof value.loraStrengthNode === "string" ? value.loraStrengthNode.trim() || null : null,
    loraStrengthInput: typeof value.loraStrengthInput === "string" ? value.loraStrengthInput.trim() || null : null,
    outputNodeIds: stringList(value.outputNodeIds),
    rawOutputNodeIds: stringList(value.rawOutputNodeIds),
    finishedOutputNodeIds: stringList(value.finishedOutputNodeIds),
    defaultForTiers: stringList(value.defaultForTiers).filter((tier) => contentTiers.includes(tier as ActivatableContentTier)),
    status: typeof value.status === "string" ? value.status : undefined
  };
}

function nodeInputs(workflow: Record<string, unknown>, nodeId?: string | null): Record<string, unknown> | null {
  if (!nodeId) return null;
  const node = asRecord(workflow[nodeId]);
  return asRecord(node?.inputs);
}

function inferOutputNodeIds(workflow: Record<string, unknown>) {
  return Object.entries(workflow)
    .filter(([, node]) => {
      const record = asRecord(node);
      if (!record) return false;
      const classType = String(record.class_type ?? record.type ?? "").toLowerCase();
      const metaTitle = String(asRecord(record._meta)?.title ?? "").toLowerCase();
      return (
        classType.includes("saveimage") ||
        classType.includes("save_image") ||
        classType.includes("savevideo") ||
        classType.includes("video") ||
        classType.includes("output") ||
        metaTitle.includes("save") ||
        metaTitle.includes("output")
      );
    })
    .map(([nodeId]) => nodeId);
}

export function validateComfyWorkflowDefinition(input: ComfyWorkflowInput): WorkflowValidationResult {
  if (!input.name.trim()) {
    return { valid: false, outputNodeIds: [], error: "Workflow name is required." };
  }
  if (Object.keys(input.workflow).length === 0) {
    return { valid: false, outputNodeIds: [], error: "Workflow JSON is empty." };
  }

  const mappedNodes = [
    ["positive prompt", input.positivePromptNode, input.positivePromptInput],
    ["negative prompt", input.negativePromptNode, input.negativePromptInput],
    ["seed", input.seedNode, input.seedInput],
    ["reference image", input.referenceImageNode, input.referenceImageInput],
    ["LoRA model", input.loraModelNode, input.loraModelInput],
    ["LoRA strength", input.loraStrengthNode, input.loraStrengthInput]
  ] as const;
  for (const [label, nodeId, inputName] of mappedNodes) {
    if (!nodeId && !inputName) continue;
    if (!nodeId || !inputName) {
      return { valid: false, outputNodeIds: [], error: `${label} mapping requires both node id and input name.` };
    }
    const inputs = nodeInputs(input.workflow, nodeId);
    if (!inputs || !(inputName in inputs)) {
      return { valid: false, outputNodeIds: [], error: `${label} mapping does not match a workflow node input.` };
    }
  }

  const requestedOutputIds = Array.from(new Set([
    ...(input.outputNodeIds ?? []),
    ...(input.rawOutputNodeIds ?? []),
    ...(input.finishedOutputNodeIds ?? [])
  ]));
  const invalidOutputs = requestedOutputIds.filter((nodeId) => !input.workflow[nodeId]);
  if (invalidOutputs.length > 0) {
    return { valid: false, outputNodeIds: [], error: `Output node not found: ${invalidOutputs.join(", ")}.` };
  }
  const outputNodeIds = requestedOutputIds.length > 0 ? requestedOutputIds : inferOutputNodeIds(input.workflow);
  if (outputNodeIds.length === 0) {
    return { valid: false, outputNodeIds, error: "Workflow must include at least one output node before activation." };
  }

  return { valid: true, outputNodeIds, error: null };
}

export function workflowSummaryToInput(workflow: ComfyWorkflowSummary): ComfyWorkflowInput {
  return {
    id: workflow.id,
    name: workflow.name,
    workflow: workflow.workflow,
    positivePromptNode: workflow.positive_prompt_node,
    positivePromptInput: workflow.positive_prompt_input,
    negativePromptNode: workflow.negative_prompt_node,
    negativePromptInput: workflow.negative_prompt_input,
    seedNode: workflow.seed_node,
    seedInput: workflow.seed_input,
    referenceImageNode: workflow.reference_image_node,
    referenceImageInput: workflow.reference_image_input,
    loraModelNode: workflow.lora_model_node,
    loraModelInput: workflow.lora_model_input,
    loraStrengthNode: workflow.lora_strength_node,
    loraStrengthInput: workflow.lora_strength_input,
    outputNodeIds: workflow.output_node_ids,
    rawOutputNodeIds: workflow.raw_output_node_ids,
    finishedOutputNodeIds: workflow.finished_output_node_ids,
    defaultForTiers: workflow.default_for_tiers,
    status: workflow.status
  };
}

function workflowNodeClasses(workflow: Record<string, unknown>) {
  return [...new Set(Object.values(workflow).map((node) => String(asRecord(node)?.class_type ?? "").trim()).filter(Boolean))];
}

export function inspectIdentityWorkflow(workflow: Record<string, unknown>) {
  const text = JSON.stringify(workflow).toLowerCase();
  const nodeClasses = workflowNodeClasses(workflow);
  const hasPulid = text.includes("pulid");
  const hasFlux = text.includes("flux");
  const hasFlux2 = text.includes("flux2") || text.includes("flux.2") || text.includes("flux-2");
  const hasLoraLoader = nodeClasses.some((className) => /loraloader/i.test(className));
  const hasSdxl = text.includes("sdxl") || text.includes("ipadapter");
  return {
    nodeClasses,
    identityMethod: hasLoraLoader && hasFlux2 && !hasSdxl ? "lora_flux2" as const : hasPulid && hasFlux && !hasSdxl ? "pulid_flux" as const : "other" as const,
    baseModelFamily: hasFlux2 && !hasSdxl ? "flux2" as const : hasFlux && !hasSdxl ? "flux" as const : hasSdxl ? "sdxl" as const : "unknown" as const
  };
}

export async function preflightComfyIdentityWorkflow(input: {
  workflow: Record<string, unknown>;
  baseUrl: string;
  apiKey: string;
}): Promise<ComfyWorkflowPreflightResult> {
  const inspection = inspectIdentityWorkflow(input.workflow);
  const supported = (inspection.identityMethod === "pulid_flux" && inspection.baseModelFamily === "flux")
    || (inspection.identityMethod === "lora_flux2" && inspection.baseModelFamily === "flux2");
  if (!supported) {
    return {
      ready: false,
      setupRequired: true,
      identityMethod: inspection.identityMethod,
      baseModelFamily: inspection.baseModelFamily,
      requiredNodeClasses: inspection.nodeClasses,
      missingNodeClasses: [],
      missingModels: [],
      error: "Production identity workflows must use a Flux-native PuLID reference path or a native FLUX.2 LoRA loader. SDXL IPAdapter substitutions are not accepted."
    };
  }
  if (!input.apiKey.trim()) {
    return { ready: false, setupRequired: true, identityMethod: inspection.identityMethod, baseModelFamily: inspection.baseModelFamily, requiredNodeClasses: inspection.nodeClasses, missingNodeClasses: [], missingModels: [], error: "Comfy Cloud API key is required for node and model preflight." };
  }
  try {
    const response = await fetch(`${input.baseUrl.replace(/\/$/, "")}/api/object_info`, {
      headers: { "X-API-Key": input.apiKey, Authorization: `Bearer ${input.apiKey}` },
      signal: AbortSignal.timeout(30_000)
    });
    if (!response.ok) throw new Error(`Comfy Cloud object_info returned HTTP ${response.status}`);
    const objectInfo = await response.json() as Record<string, unknown>;
    const missingNodeClasses = inspection.nodeClasses.filter((className) => !(className in objectInfo));
    const missingModels: string[] = [];
    for (const node of Object.values(input.workflow)) {
      const record = asRecord(node);
      const className = String(record?.class_type ?? "");
      const configuredInputs = asRecord(record?.inputs) ?? {};
      const classInfo = asRecord(objectInfo[className]);
      const inputInfo = asRecord(classInfo?.input);
      const definitions = { ...(asRecord(inputInfo?.required) ?? {}), ...(asRecord(inputInfo?.optional) ?? {}) };
      for (const [name, configured] of Object.entries(configuredInputs)) {
        if (typeof configured !== "string") continue;
        const definition = definitions[name];
        const options = Array.isArray(definition) && Array.isArray(definition[0]) ? definition[0].map(String) : null;
        if (options && options.length && !options.includes(configured)) missingModels.push(`${className}.${name}=${configured}`);
      }
    }
    return {
      ready: missingNodeClasses.length === 0 && missingModels.length === 0,
      setupRequired: missingNodeClasses.length > 0 || missingModels.length > 0,
      identityMethod: inspection.identityMethod,
      baseModelFamily: inspection.baseModelFamily,
      requiredNodeClasses: inspection.nodeClasses,
      missingNodeClasses,
      missingModels,
      error: missingNodeClasses.length
        ? `Comfy Cloud is missing required workflow nodes: ${missingNodeClasses.join(", ")}`
        : missingModels.length ? `Comfy Cloud is missing configured workflow models: ${missingModels.join(", ")}` : null
    };
  } catch (error) {
    return {
      ready: false,
      setupRequired: true,
      identityMethod: inspection.identityMethod,
      baseModelFamily: inspection.baseModelFamily,
      requiredNodeClasses: inspection.nodeClasses,
      missingNodeClasses: [],
      missingModels: [],
      error: error instanceof Error ? error.message : "Comfy Cloud object_info preflight failed"
    };
  }
}
