import type { FastifyInstance } from "fastify";
import type { ApiConfig } from "../config";
import type { AppDatabase } from "../db/database";
import type { RunService } from "../runs/runService";
import { getExperience, getLifeArc, getScene, listScenes } from "./repositories";
import { LifeService } from "./lifeService";

function statusFor(message: string) {
  if (message.includes("not found") || message.includes("not belong")) return 404;
  if (message.includes("not configured")) return 409;
  return 400;
}

export function registerLifeRoutes(app: FastifyInstance, db: AppDatabase, config: ApiConfig, runService: RunService) {
  const life = new LifeService(db, config, runService);
  const handle = (reply: { code(status: number): { send(value: unknown): unknown } }, error: unknown) => {
    const message = error instanceof Error ? error.message : "Life Engine request failed";
    return reply.code(statusFor(message)).send({ error: message });
  };

  app.get<{ Params: { id: string } }>("/api/characters/:id/life", async (request, reply) => {
    try { return { life: life.detail(request.params.id) }; } catch (error) { return handle(reply, error); }
  });
  app.get<{ Params: { id: string } }>("/api/characters/:id/life-profile", async (request, reply) => {
    try { return { profile: life.detail(request.params.id).profile }; } catch (error) { return handle(reply, error); }
  });
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/characters/:id/life/initialize", async (request, reply) => {
    try { return reply.code(201).send({ life: life.initialize(request.params.id, request.body ?? {}) }); } catch (error) { return handle(reply, error); }
  });
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/characters/:id/life-profile", async (request, reply) => {
    try { return { profile: life.updateProfile(request.params.id, request.body ?? {}) }; } catch (error) { return handle(reply, error); }
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/characters/:id/life-arcs", async (request, reply) => {
    try { return reply.code(201).send({ arc: life.createArc(request.params.id, request.body) }); } catch (error) { return handle(reply, error); }
  });
  app.post<{ Params: { id: string } }>("/api/characters/:id/life-arc-proposals", async (request, reply) => {
    try { return reply.code(201).send(await life.proposeArc(request.params.id)); } catch (error) { return handle(reply, error); }
  });
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/life-arcs/:id", async (request, reply) => {
    try { return { arc: life.patchArc(request.params.id, request.body as never) }; } catch (error) { return handle(reply, error); }
  });
  app.post<{ Params: { id: string }; Body: { decision?: "approved" | "rejected" | "active" } }>("/api/life-arcs/:id/review", async (request, reply) => {
    try { const decision=request.body?.decision??"approved"; return { arc: life.reviewArc(request.params.id, decision) }; } catch (error) { return handle(reply, error); }
  });

  app.post<{ Params: { id: string } }>("/api/life-arcs/:id/experience-proposals", async (request, reply) => {
    try { return reply.code(201).send(await life.proposeExperience(request.params.id)); } catch (error) { return handle(reply, error); }
  });
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/life-arcs/:id/experiences", async (request, reply) => {
    try { return reply.code(201).send({ experience: life.createExperience(request.params.id, request.body) }); } catch (error) { return handle(reply, error); }
  });
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/experiences/:id", async (request, reply) => {
    try { return { experience: life.patchExperience(request.params.id, request.body as never) }; } catch (error) { return handle(reply, error); }
  });
  app.post<{ Params: { id: string }; Body: { decision?: "approved" | "rejected" } }>("/api/experiences/:id/review", async (request, reply) => {
    try { return { experience: life.reviewExperience(request.params.id, request.body?.decision??"approved") }; } catch (error) { return handle(reply, error); }
  });
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/experiences/:id/scene-proposals", async (request, reply) => {
    try {
      const experience=getExperience(db,request.params.id); if(!experience) throw new Error(`Experience not found: ${request.params.id}`);
      const scenes=listScenes(db,experience.id), sequence=scenes.length+1;
      const scene=life.createScene(experience.id,{sequence,title:String(request.body?.title??`Scene ${sequence}`),action:String(request.body?.action??"a quiet transitional moment within the experience"),pose:String(request.body?.pose??"natural relaxed posture"),expression:String(request.body?.expression??experience.predictedOutcome.visibleExpression),framing:String(request.body?.framing??"three-quarter editorial frame"),cameraDirection:String(request.body?.cameraDirection??"eye-level naturalistic composition"),photographyProfileId:request.body?.photographyProfileId??null,wardrobeId:request.body?.wardrobeId??null,emotionalBeat:String(request.body?.emotionalBeat??experience.predictedOutcome.primary),continuityDetails:Array.isArray(request.body?.continuityDetails)?request.body.continuityDetails:["same experience continuity"],status:"proposed"});
      return reply.code(201).send({ scene });
    } catch (error) { return handle(reply,error); }
  });
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/experience-scenes/:id", async (request, reply) => {
    try { return { scene: life.patchScene(request.params.id, request.body as never) }; } catch (error) { return handle(reply, error); }
  });
  app.post<{ Params: { id: string }; Body: { decision?: "approved" | "rejected" } }>("/api/experience-scenes/:id/review", async (request, reply) => {
    try { return { scene: life.reviewScene(request.params.id,request.body?.decision??"approved") }; } catch (error) { return handle(reply,error); }
  });
  app.post<{ Params: { id: string } }>("/api/experience-scenes/:id/create-booking", async (request, reply) => {
    try { return reply.code(201).send(life.createBooking(request.params.id)); } catch (error) { return handle(reply,error); }
  });
  app.post<{ Params: { id: string }; Body: { selectedAssetIds?: string[]; undocumented?: boolean; outcome?: unknown; memories?: unknown[] } }>("/api/experiences/:id/complete", async (request, reply) => {
    try { return reply.code(201).send(life.completeExperience(request.params.id,request.body??{})); } catch (error) { return handle(reply,error); }
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/memories/:id", async (request, reply) => {
    try { return { memory: life.updateMemory(request.params.id,request.body as never) }; } catch (error) { return handle(reply,error); }
  });
  app.post<{ Params: { id: string } }>("/api/memories/:id/retract", async (request, reply) => {
    try { return { memory: life.updateMemory(request.params.id,{lifecycleStatus:"retracted"}) }; } catch (error) { return handle(reply,error); }
  });
  app.post<{ Params: { id: string } }>("/api/memories/:id/propose-canon", async (request, reply) => {
    try { return reply.code(201).send(life.proposeMemoryCanon(request.params.id)); } catch (error) { return handle(reply,error); }
  });

  app.get<{ Params: { id: string } }>("/api/life-arcs/:id", async (request, reply) => {
    const arc=getLifeArc(db,request.params.id);return arc?{arc}:reply.code(404).send({error:"Life arc not found"});
  });
  app.get<{ Params: { id: string } }>("/api/experiences/:id", async (request, reply) => {
    const experience=getExperience(db,request.params.id);return experience?{experience:{...experience,scenes:listScenes(db,experience.id)}}:reply.code(404).send({error:"Experience not found"});
  });
  app.get<{ Params: { id: string } }>("/api/experience-scenes/:id", async (request, reply) => {
    const scene=getScene(db,request.params.id);return scene?{scene}:reply.code(404).send({error:"Experience scene not found"});
  });
}
