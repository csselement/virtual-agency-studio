import { lifeArcProposalSchema, experienceProposalSchema, type EmotionInput } from "@virtual-agency/shared";
import { HermesCreativeTextProvider } from "@virtual-agency/providers";
import type { ApiConfig } from "../config";
import type { AppDatabase } from "../db/database";
import { getCharacterDetail, getSetting, insertProviderJob, updateProviderJob } from "../db/repositories";
import { listIdentityPacks } from "../identity/identityPacks";
import type { RunService } from "../runs/runService";
import { getLifeDetail, type LifeArcRecord } from "./repositories";

function parseJson(text: string) {
  const trimmed = text.trim();
  try { return JSON.parse(trimmed) as unknown; } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
    if (fenced) return JSON.parse(fenced.trim()) as unknown;
    const object = trimmed.match(/\{[\s\S]*\}/)?.[0];
    if (object) return JSON.parse(object) as unknown;
    throw new Error("Life planner did not return valid JSON.");
  }
}

function addDays(iso: string, days: number) {
  return new Date(Date.parse(iso) + days * 86_400_000).toISOString();
}

function baselineEmotion(): EmotionInput {
  return { primary: "contentment", secondary: ["curiosity"], valence: 0.45, arousal: 0.45, intensity: 0.5, cause: "A new experience is beginning.", visibleExpression: "relaxed, curious half-smile", expectedDurationMinutes: 300 };
}

export function buildLifeContext(db: AppDatabase, characterId: string) {
  const character = getCharacterDetail(db, characterId);
  if (!character) throw new Error(`Character not found: ${characterId}`);
  const life = getLifeDetail(db, characterId);
  const constitution = character.constitutions.find((item) => item.is_active === 1) ?? character.constitutions[0] ?? null;
  const appearance = character.appearanceProfiles.find((item) => item.is_active === 1) ?? character.appearanceProfiles[0] ?? null;
  const identityPack = listIdentityPacks(db, characterId).find((item) => item.status === "active") ?? listIdentityPacks(db, characterId)[0] ?? null;
  return {
    character: { id: character.id, name: character.name, summary: character.summary },
    constitution: constitution ? { id: constitution.id, body: constitution.body } : null,
    appearance: appearance ? { id: appearance.id, body: appearance.body } : null,
    identityPack: identityPack ? { id: identityPack.id, version: identityPack.version, status: identityPack.status } : null,
    profile: life.profile, state: life.state, currentEmotion: life.currentEmotion,
    activeArc: life.arcs.find((arc) => arc.status === "active") ?? null,
    recentExperiences: life.experiences.slice(0, 8).map(({ scenes, ...experience }) => ({ ...experience, sceneCount: scenes.length })),
    memories: life.memories.filter((memory) => memory.lifecycle_status === "active").slice(0, 16).map((memory) => ({ id: memory.id, body: memory.body, type: memory.memory_type, importance: memory.importance })),
    places: life.places.map((place) => ({ id: place.id, name: place.name, timeZone: place.time_zone, visualPrompt: place.visual_prompt })),
    wardrobe: life.wardrobe.map((item) => ({ id: item.id, name: item.name, description: item.description })),
    relationships: life.relationships.map((relationship) => ({ id: relationship.id, name: relationship.other_party_name, type: relationship.relationship_type, summary: relationship.summary }))
  };
}

async function callHermes(db: AppDatabase, config: ApiConfig, runService: RunService, runId: string, prompt: string, context: unknown) {
  const baseUrl = getSetting(db, "hermesBaseUrl") ?? config.hermesBaseUrl;
  const apiKey = getSetting(db, "hermesApiKey") ?? config.hermesApiKey;
  const path = getSetting(db, "hermesTextGenerationPath") ?? config.hermesTextGenerationPath;
  if (!baseUrl || !apiKey) throw new Error("Hermes creative-text planning is not configured.");
  const job = insertProviderJob(db, { runId, provider: "hermes-creative-text", status: "submitted", request: { prompt, context }, routeTier: "life_planning", routeReason: "Life Engine structured proposal" });
  runService.appendRunEvent(runId, "provider.requested", "Hermes was asked for a structured Life Engine proposal.", { providerJobId: job.id, provider: "hermes-creative-text" });
  try {
    const provider = new HermesCreativeTextProvider({ baseUrl, apiKey, generationPath: path });
    const result = await provider.generateText({ prompt, context: context as Record<string, unknown> });
    const text = result.text;
    updateProviderJob(db, job.id, { status: "completed", response: result });
    runService.appendRunEvent(runId, "provider.completed", "Hermes returned a Life Engine proposal.", { providerJobId: job.id });
    return parseJson(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Hermes life planning failed";
    updateProviderJob(db, job.id, { status: "failed", response: { error: message } });
    runService.appendRunEvent(runId, "provider.failed", message, { providerJobId: job.id });
    throw error;
  }
}

export async function proposeArc(db: AppDatabase, config: ApiConfig, runService: RunService, runId: string, characterId: string) {
  const context = buildLifeContext(db, characterId);
  const narrativeAt = context.state?.narrativeAt ?? new Date().toISOString();
  const timeZone = context.profile?.timeZone ?? "America/Los_Angeles";
  const raw = config.mockProviders
    ? { arc: { title: "Marrakesh Resort Story", premise: "A four-day resort stay that moves from playful poolside discovery into reflective evening calm.", narrativeStartAt: narrativeAt, narrativeEndAt: addDays(narrativeAt, 4), timeZone, emotionalDirection: ["curious", "playful", "content", "inspired"] }, rationale: "The arc balances visual variety, rest, novelty, and emotional continuity." }
    : await callHermes(db, config, runService, runId, "Propose one coherent life arc. Schema: {arc:{title,premise,narrativeStartAt,narrativeEndAt,timeZone,emotionalDirection[]},rationale}.", context);
  return { proposal: lifeArcProposalSchema.parse(raw), context };
}

export async function proposeExperience(db: AppDatabase, config: ApiConfig, runService: RunService, runId: string, characterId: string, arc: LifeArcRecord) {
  const context = buildLifeContext(db, characterId);
  const start = context.state && Date.parse(context.state.narrativeAt) > Date.parse(arc.narrativeStartAt) ? context.state.narrativeAt : arc.narrativeStartAt;
  const callback = context.memories[0]?.id;
  const raw = config.mockProviders
    ? { experience: { title: "Afternoon by the resort pool", summary: "She settles into the resort through a relaxed poolside afternoon, moving between the water, garden path, and shaded cabana.", activityType: "resort leisure", narrativeStartAt: start, narrativeEndAt: new Date(Date.parse(start) + 4 * 3_600_000).toISOString(), timeZone: arc.timeZone, placeId: null, participants: [], plannedEmotionalTone: ["playful", "relaxed", "curious"], predictedOutcome: baselineEmotion(), needDeltas: { rest: .15, socialConnection: .05, novelty: .2, solitude: .05, creativity: .1, security: .08 }, continuityRationale: callback ? "The scene builds on a recent memory while opening a new resort chapter." : "This establishes the first visual and emotional beat of the arc.", memoryCallbackIds: callback ? [callback] : [] }, scenes: [
        { sequence: 1, title: "Poolside arrival", action: "walking barefoot beside the turquoise pool and glancing back toward the camera", pose: "mid-step, relaxed shoulders", expression: "playful knowing smile", framing: "full-body editorial frame", cameraDirection: "eye-level 85mm fashion composition", wardrobeId: null, emotionalBeat: "curiosity settling into confidence", continuityDetails: ["same resort", "consistent character identity"] },
        { sequence: 2, title: "Water's edge", action: "sitting at the pool edge with feet in the water", pose: "leaning back on straight arms", expression: "bright spontaneous laugh", framing: "three-quarter full-body", cameraDirection: "low pool-level angle with soft background", wardrobeId: null, emotionalBeat: "unselfconscious joy", continuityDetails: ["same afternoon light", "same outfit"] },
        { sequence: 3, title: "Cabana pause", action: "resting inside a shaded cabana after the swim", pose: "one knee raised, arm across the back cushion", expression: "quiet amused half-smile", framing: "three-quarter portrait", cameraDirection: "soft reflected light, pool visible behind", wardrobeId: null, emotionalBeat: "contentment and calm", continuityDetails: ["wet bob hairstyle", "same pool location"] }
      ], rationale: "Three scenes document one experience without turning it into disconnected prompts." }
    : await callHermes(db, config, runService, runId, "Propose one experience and 3-5 documentary scenes. Schema: {experience:{title,summary,activityType,narrativeStartAt,narrativeEndAt,timeZone,placeId,participants[],plannedEmotionalTone[],predictedOutcome:{primary,secondary[],valence,arousal,intensity,cause,visibleExpression,expectedDurationMinutes},needDeltas:{rest,socialConnection,novelty,solitude,creativity,security},continuityRationale,memoryCallbackIds[]},scenes:[{sequence,title,action,pose,expression,framing,cameraDirection,wardrobeId,emotionalBeat,continuityDetails[]}],rationale}.", context);
  const proposal = experienceProposalSchema.parse(raw);
  const allowed = new Set(context.memories.map((memory) => memory.id));
  for (const id of proposal.experience.memoryCallbackIds) if (!allowed.has(id)) throw new Error(`Life planner invented memory reference: ${id}`);
  const placeIds = new Set(context.places.map((place) => place.id));
  if (proposal.experience.placeId && !placeIds.has(proposal.experience.placeId)) throw new Error(`Life planner invented place reference: ${proposal.experience.placeId}`);
  const wardrobeIds = new Set(context.wardrobe.map((item) => item.id));
  for (const scene of proposal.scenes) if (scene.wardrobeId && !wardrobeIds.has(scene.wardrobeId)) throw new Error(`Life planner invented wardrobe reference: ${scene.wardrobeId}`);
  return { proposal, context };
}
