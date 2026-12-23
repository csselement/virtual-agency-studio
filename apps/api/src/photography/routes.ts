import type { FastifyInstance } from "fastify";
import { photographyProfileInputSchema } from "@virtual-agency/shared";
import type { AppDatabase } from "../db/database";
import {
  activatePhotographyProfile,
  getPhotographyProfile,
  listPhotographyProfiles,
  seedDefaultPhotographyProfile,
  upsertPhotographyProfile
} from "./profiles";

export function registerPhotographyRoutes(app: FastifyInstance, db: AppDatabase) {
  app.get("/api/photography-profiles", async () => ({ profiles: listPhotographyProfiles(db) }));

  app.get<{ Params: { id: string } }>("/api/photography-profiles/:id", async (request, reply) => {
    const profile = getPhotographyProfile(db, request.params.id);
    return profile ? { profile } : reply.code(404).send({ error: "Photography profile not found" });
  });

  app.post<{ Body: unknown }>("/api/photography-profiles", async (request, reply) => {
    const parsed = photographyProfileInputSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues.map((issue) => issue.message).join("; ") });
    try {
      return reply.code(201).send({ profile: upsertPhotographyProfile(db, parsed.data) });
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : "Unable to create photography profile" });
    }
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/photography-profiles/:id", async (request, reply) => {
    const current = getPhotographyProfile(db, request.params.id);
    if (!current) return reply.code(404).send({ error: "Photography profile not found" });
    const parsed = photographyProfileInputSchema.safeParse({ ...current, ...(request.body ?? {}) });
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues.map((issue) => issue.message).join("; ") });
    try {
      return { profile: upsertPhotographyProfile(db, parsed.data, current.id) };
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : "Unable to update photography profile" });
    }
  });

  app.post<{ Params: { id: string }; Body: { makeDefault?: boolean } }>("/api/photography-profiles/:id/activate", async (request, reply) => {
    try {
      return { profile: activatePhotographyProfile(db, request.params.id, Boolean(request.body?.makeDefault)) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to activate photography profile";
      return reply.code(message.startsWith("Photography profile not found") ? 404 : 400).send({ error: message });
    }
  });

  app.post("/api/photography-profiles/seed-default", async () => ({ profile: seedDefaultPhotographyProfile(db) }));
}
