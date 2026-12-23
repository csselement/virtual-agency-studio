import { useEffect, useMemo, useState } from "react";

import type { PromptRecipe } from "./App";
type Navigate = (path: string) => void;
type Row = Record<string, unknown>;

interface Emotion {
  id: string;
  primary: string;
  secondary: string[];
  valence: number;
  arousal: number;
  intensity: number;
  cause: string;
  visibleExpression: string;
  narrativeAt: string;
  calculation?: unknown;
}
interface Profile {
  mode: "off" | "assisted" | "autonomous";
  timeZone: string;
  baselineValence: number;
  baselineArousal: number;
  resilience: number;
  sensitivity: number;
  expressiveness: number;
  emotionalPersistence: number;
}
interface State {
  narrativeAt: string;
  timeZone: string;
  energy: number;
  stress: number;
  confidence: number;
  needs: Record<string, number>;
  activeGoals: string[];
  unresolvedThreads: string[];
  currentPlaceId: string | null;
}
interface Scene {
  id: string;
  title: string;
  sequence: number;
  action: string;
  pose: string;
  expression: string;
  framing: string;
  cameraDirection: string;
  emotionalBeat: string;
  continuityDetails: string[];
  photographyProfileId: string | null;
  status: string;
  assets: { asset_id: string; role: string; asset_status: string; identity_gate_status: string }[];
}
interface Experience {
  id: string;
  lifeArcId: string;
  title: string;
  summary: string;
  activityType: string;
  narrativeStartAt: string;
  narrativeEndAt: string;
  plannedEmotionalTone: string[];
  continuityRationale: string;
  memoryCallbackIds: string[];
  documentationStatus: string;
  status: string;
  scenes: Scene[];
}
interface Arc {
  id: string;
  title: string;
  premise: string;
  narrativeStartAt: string;
  narrativeEndAt: string;
  emotionalDirection: string[];
  status: string;
  planningRunId: string | null;
}
interface Memory {
  id: string;
  body: string;
  memory_type: string;
  importance: number;
  confidence: number;
  lifecycle_status: string;
  reinforcement_count: number;
  source_experience_id: string | null;
  source_run_id: string | null;
}
interface LifePayload {
  profile: Profile | null;
  state: State | null;
  currentEmotion: Emotion | null;
  emotions: Emotion[];
  arcs: Arc[];
  experiences: Experience[];
  memories: Memory[];
  places: Row[];
  wardrobe: Row[];
  relationships: Row[];
}
interface PhotographyProfile {
  id: string;
  name: string;
  version: number;
  isDefault: boolean;
  status: string;
  capture: {
    cameraModel: string;
    lensModel: string;
    focalLengthMm: number;
    aperture: number;
    shutterSpeed: string;
    iso: number;
  };
}

export function buildLifeViewModel(life: LifePayload) {
  const activeArc =
    life.arcs.find((arc) => arc.status === "active") ?? life.arcs.find((arc) => arc.status === "approved") ?? null;
  return {
    initialized: Boolean(life.profile && life.state),
    activeArc,
    proposedArcCount: life.arcs.filter((arc) => arc.status === "proposed").length,
    proposedExperienceCount: life.experiences.filter((experience) => experience.status === "proposed").length,
    completedExperienceCount: life.experiences.filter((experience) => experience.status === "completed").length,
    activeMemoryCount: life.memories.filter((memory) => memory.lifecycle_status === "active").length,
    retractedMemoryCount: life.memories.filter((memory) => memory.lifecycle_status === "retracted").length,
  };
}

const baseUrl = () => import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:4317";
const formatDate = (value?: string | null) =>
  value
    ? new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      }).format(new Date(value))
    : "Not set";
const pct = (value: number | undefined) => `${Math.round((value ?? 0) * 100)}%`;
const titleCase = (value: string) =>
  value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`${baseUrl()}${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? `Request failed with ${response.status}`);
  return payload;
}

export function LifePage({
  characterId,
  navigate,
  recipes = [],
}: {
  characterId: string;
  navigate: Navigate;
  recipes?: PromptRecipe[];
}) {
  const [evidence, selectEvidence] = useState<Record<string, string[]>>({});
  const [life, setLife] = useState<LifePayload | null>(null);
  const [characterName, setCharacterName] = useState("Talent");
  const [photographyProfiles, setPhotographyProfiles] = useState<PhotographyProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  async function load() {
    setLoading(true);
    try {
      const [lifePayload, characterPayload, photographyPayload] = await Promise.all([
        request<{ life: LifePayload }>(`/api/characters/${characterId}/life`),
        request<{ character: { name: string } }>(`/api/characters/${characterId}`),
        request<{ profiles: PhotographyProfile[] }>("/api/photography-profiles"),
      ]);
      setLife(lifePayload.life);
      setCharacterName(characterPayload.character.name);
      setPhotographyProfiles(photographyPayload.profiles.filter((profile) => profile.status === "active"));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load Life Engine.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [characterId]);
  async function act(
    key: string,
    path: string,
    body: unknown = {},
    success = "Life Engine updated.",
    navigateAfter?: string,
  ) {
    setPending(key);
    setError(null);
    setMessage(null);
    try {
      await request(path, "POST", body);
      setMessage(success);
      await load();
      window.dispatchEvent(new Event("agency:refresh"));
      if (navigateAfter) navigate(navigateAfter);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Life Engine action failed.");
    } finally {
      setPending(null);
    }
  }
  async function createBooking(sceneId: string) {
    setPending(`booking:${sceneId}`);
    setError(null);
    setMessage(null);
    try {
      const payload = await request<{ brief: { id: string }; recipe: { id: string } }>(
        `/api/experience-scenes/${sceneId}/create-booking`,
        "POST",
        {},
      );
      await load();
      const params = new URLSearchParams({ characterId, briefId: payload.brief.id, recipeId: payload.recipe.id });
      navigate(`/prompt-studio?${params.toString()}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to create Life booking.");
    } finally {
      setPending(null);
    }
  }
  async function updateScenePhotography(sceneId: string, photographyProfileId: string) {
    setPending(`photography:${sceneId}`);
    setError(null);
    try {
      await request(`/api/experience-scenes/${sceneId}`, "PATCH", { photographyProfileId });
      await load();
      setMessage("Scene photography profile updated.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update scene photography.");
    } finally {
      setPending(null);
    }
  }
  const activeArc =
    life?.arcs.find((arc) => arc.status === "active") ??
    life?.arcs.find((arc) => arc.status === "approved") ??
    null;
  const nextExperience =
    life?.experiences.find((experience) => ["approved", "proposed"].includes(experience.status)) ?? null;
  const proposedArcs = life?.arcs.filter((arc) => arc.status === "proposed") ?? [];
  const proposedExperiences = life?.experiences.filter((experience) => experience.status === "proposed") ?? [];
  const activeMemories = life?.memories.filter((memory) => memory.lifecycle_status === "active") ?? [];
  const callbackMemories = useMemo(
    () => new Map(activeMemories.map((memory) => [memory.id, memory])),
    [activeMemories],
  );

  if (loading && !life)
    return (
      <section className="life-page">
        <p className="notice">Loading this talent's life…</p>
      </section>
    );
  return (
    <>
      <header className="topbar page-heading life-heading">
        <div>
          <button className="text-button" type="button" onClick={() => navigate(`/characters/${characterId}`)}>
            Talent profile
          </button>
          <h1>{characterName} · Life</h1>
        </div>
        {life?.profile && <span className="life-mode-badge">{titleCase(life.profile.mode)} mode</span>}
      </header>
      {error && <div className="notice error">{error}</div>}
      {message && <div className="notice">{message}</div>}
      {!life?.profile ? (
        <section className="life-onboarding">
          <span>Life Engine</span>
          <h2>Start a timeline</h2>
          <p>Experiences shape mood and memory. Publishing is optional.</p>
          <button
            className="primary-action"
            type="button"
            disabled={pending !== null}
            onClick={() =>
              act("initialize", `/api/characters/${characterId}/life/initialize`, {}, "Life Engine initialized.")
            }
          >
            {pending === "initialize" ? "Initializing…" : "Start Life"}
          </button>
        </section>
      ) : (
        <>
          <section className="life-now-grid" aria-label="Current life state">
            <article className="life-now-card life-now-card--primary">
              <span>Now</span>
              <strong>{life.currentEmotion?.primary ?? "Emotion not set"}</strong>
              <p>{life.currentEmotion?.cause ?? "Waiting for the first lived experience."}</p>
              <small>
                {formatDate(life.state?.narrativeAt)} · {life.state?.timeZone}
              </small>
            </article>
            <article className="life-now-card">
              <span>Active Arc</span>
              <strong>{activeArc?.title ?? "No active arc"}</strong>
              <p>{activeArc?.premise ?? "Propose a coherent chapter before scheduling isolated content."}</p>
            </article>
            <article className="life-now-card">
              <span>Next Experience</span>
              <strong>{nextExperience?.title ?? "Nothing planned"}</strong>
              <p>{nextExperience?.continuityRationale ?? ""}</p>
            </article>
            <article className="life-now-card">
              <span>Inner Conditions</span>
              <div className="life-meter-list">
                <label>
                  Energy <meter min="0" max="1" value={life.state?.energy ?? 0} />
                  <b>{pct(life.state?.energy)}</b>
                </label>
                <label>
                  Stress <meter min="0" max="1" value={life.state?.stress ?? 0} />
                  <b>{pct(life.state?.stress)}</b>
                </label>
                <label>
                  Confidence <meter min="0" max="1" value={life.state?.confidence ?? 0} />
                  <b>{pct(life.state?.confidence)}</b>
                </label>
              </div>
            </article>
          </section>

          <section className="life-workbench">
            <article className="life-planner-panel">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">Planner</span>
                  <h2>Story planning</h2>
                </div>
              </div>
              {!activeArc && proposedArcs.length === 0 && (
                <div className="life-empty">
                  <strong>No life arc proposed.</strong>
                  <p></p>
                </div>
              )}
              <div className="button-stack">
                <button
                  className="primary-action"
                  type="button"
                  disabled={pending !== null}
                  onClick={() =>
                    act(
                      "propose-arc",
                      `/api/characters/${characterId}/life-arc-proposals`,
                      {},
                      "A Life Arc is ready for review.",
                    )
                  }
                >
                  {pending === "propose-arc" ? "Planning…" : "Propose Life Arc"}
                </button>
                {activeArc && (
                  <button
                    type="button"
                    disabled={pending !== null}
                    onClick={() =>
                      act(
                        "propose-experience",
                        `/api/life-arcs/${activeArc.id}/experience-proposals`,
                        {},
                        "An experience and documentary scenes are ready for review.",
                      )
                    }
                  >
                    {pending === "propose-experience" ? "Planning…" : "Propose Next Experience"}
                  </button>
                )}
              </div>
              {proposedArcs.map((arc) => (
                <div className="life-decision-card" key={arc.id}>
                  <span>Life Arc Proposal</span>
                  <h3>{arc.title}</h3>
                  <p>{arc.premise}</p>
                  <small>
                    {formatDate(arc.narrativeStartAt)} → {formatDate(arc.narrativeEndAt)}
                  </small>
                  <div className="life-tag-row">
                    {arc.emotionalDirection.map((tone) => (
                      <em key={tone}>{tone}</em>
                    ))}
                  </div>
                  <div className="button-stack">
                    <button
                      className="primary-action"
                      type="button"
                      onClick={() =>
                        act(
                          `arc:${arc.id}`,
                          `/api/life-arcs/${arc.id}/review`,
                          { decision: "active" },
                          "Life Arc approved and activated.",
                        )
                      }
                    >
                      Approve & Activate
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        act(
                          `arc-reject:${arc.id}`,
                          `/api/life-arcs/${arc.id}/review`,
                          { decision: "rejected" },
                          "Life Arc declined.",
                        )
                      }
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
              {proposedExperiences.map((experience) => (
                <div className="life-decision-card" key={experience.id}>
                  <span>Experience Proposal</span>
                  <h3>{experience.title}</h3>
                  <p>{experience.summary}</p>
                  <blockquote>{experience.continuityRationale}</blockquote>
                  <div className="life-tag-row">
                    {experience.plannedEmotionalTone.map((tone) => (
                      <em key={tone}>{tone}</em>
                    ))}
                  </div>
                  {experience.memoryCallbackIds.map((id) => (
                    <small key={id}>Memory callback: {callbackMemories.get(id)?.body ?? id}</small>
                  ))}
                  <div className="button-stack">
                    <button
                      className="primary-action"
                      type="button"
                      onClick={() =>
                        act(
                          `experience:${experience.id}`,
                          `/api/experiences/${experience.id}/review`,
                          { decision: "approved" },
                          "Experience approved. Review its scenes next.",
                        )
                      }
                    >
                      Approve Experience
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        act(
                          `experience-reject:${experience.id}`,
                          `/api/experiences/${experience.id}/review`,
                          { decision: "rejected" },
                          "Experience declined.",
                        )
                      }
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </article>

            <article className="life-continuity-panel">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">Continuity</span>
                  <h2>What carries forward</h2>
                </div>
              </div>
              <div className="life-needs-grid">
                {Object.entries(life.state?.needs ?? {}).map(([name, value]) => (
                  <div key={name}>
                    <span>{titleCase(name)}</span>
                    <strong>{pct(value)}</strong>
                  </div>
                ))}
              </div>
              <dl className="life-continuity-list">
                <div>
                  <dt>Places</dt>
                  <dd>{life.places.length}</dd>
                </div>
                <div>
                  <dt>Wardrobe</dt>
                  <dd>{life.wardrobe.length}</dd>
                </div>
                <div>
                  <dt>Relationships</dt>
                  <dd>{life.relationships.length}</dd>
                </div>
                <div>
                  <dt>Open threads</dt>
                  <dd>{life.state?.unresolvedThreads.length ?? 0}</dd>
                </div>
              </dl>
            </article>
          </section>

          <section className="life-section">
            <div className="section-heading">
              <div>
                <span className="eyebrow">Timeline</span>
                <h2>Experiences and evidence</h2>
              </div>
            </div>
            {life.experiences.length === 0 ? (
              <div className="life-empty">
                <strong>No experiences yet.</strong>
                <p>Activate a Life Arc, then propose the first experience.</p>
              </div>
            ) : (
              <div className="life-timeline">
                {life.experiences.map((experience) => (
                  <article key={experience.id} className={`life-experience life-experience--${experience.status}`}>
                    <div className="life-experience-header">
                      <div>
                        <span>{formatDate(experience.narrativeStartAt)}</span>
                        <h3>{experience.title}</h3>
                        <p>{experience.summary}</p>
                      </div>
                      <strong>{titleCase(experience.status)}</strong>
                    </div>
                    <div className="life-scene-grid">
                      {experience.scenes.map((scene) => {
                        const selectedProfile =
                          photographyProfiles.find((profile) => profile.id === scene.photographyProfileId) ??
                          photographyProfiles.find((profile) => profile.isDefault) ??
                          photographyProfiles[0];
                        const existing = recipes.find(
                          (r) =>
                            r.experience_scene_id === scene.id &&
                            r.character_id === characterId &&
                            r.content_brief_id &&
                            (r.photography_profile_id === selectedProfile?.id ||
                              (!scene.photographyProfileId && !r.photography_profile_id)),
                        );
                        const original = !!existing && !existing.photography_profile_id;
                        const open = ["approved", "producing"].includes(experience.status);
                        const chosen = evidence[experience.id] ?? [];
                        return (
                          <div className="life-scene-card" key={scene.id}>
                            <span>
                              Scene {scene.sequence} · {titleCase(scene.status)}
                            </span>
                            <h4>{scene.title}</h4>
                            <p>{scene.action}</p>
                            <small>{scene.expression}</small>
                            {open && selectedProfile && (
                              <label className="life-scene-photography">
                                Photography
                                <select
                                  value={original ? "" : selectedProfile.id}
                                  disabled={pending !== null}
                                  onChange={(event) => void updateScenePhotography(scene.id, event.target.value)}
                                >
                                  {original && (
                                    <option value="" disabled>
                                      Original setup · no profile saved
                                    </option>
                                  )}
                                  {photographyProfiles.map((profile) => (
                                    <option key={profile.id} value={profile.id}>
                                      {profile.name}
                                    </option>
                                  ))}
                                </select>
                                {!original && (
                                  <small>
                                    {selectedProfile.capture.cameraModel} · {selectedProfile.capture.focalLengthMm}
                                    mm · f/{selectedProfile.capture.aperture}
                                  </small>
                                )}
                              </label>
                            )}
                            {scene.assets
                              .filter((a) => a.role !== "source")
                              .map((a) => {
                                const canUse =
                                  ["passed", "legacy_verified"].includes(a.identity_gate_status) &&
                                  !a.asset_status.startsWith("rejected") &&
                                  a.asset_status !== "archived";
                                return (
                                  <div key={a.asset_id} className="va-evidence">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        navigate(`/library?characterId=${characterId}&shot=${a.asset_id}`)
                                      }
                                    >
                                      <img src={`${baseUrl()}/api/assets/${a.asset_id}/file`} alt="View shot" />
                                      {titleCase(a.role === "selected" ? "selected" : a.asset_status)}
                                    </button>
                                    {open && canUse && (
                                      <label>
                                        <input
                                          type="checkbox"
                                          checked={chosen.includes(a.asset_id)}
                                          onChange={(e) =>
                                            selectEvidence({
                                              ...evidence,
                                              [experience.id]: e.target.checked
                                                ? [...chosen, a.asset_id]
                                                : chosen.filter((x) => x !== a.asset_id),
                                            })
                                          }
                                        />
                                        Include in experience
                                      </label>
                                    )}
                                  </div>
                                );
                              })}
                            <div className="button-stack">
                              {open && scene.status === "proposed" && (
                                <button
                                  disabled={pending !== null}
                                  type="button"
                                  onClick={() =>
                                    act(
                                      `scene:${scene.id}`,
                                      `/api/experience-scenes/${scene.id}/review`,
                                      { decision: "approved" },
                                      "Scene approved.",
                                    )
                                  }
                                >
                                  Approve Scene
                                </button>
                              )}
                              {open &&
                                ["approved", "ready"].includes(scene.status) &&
                                (existing ? (
                                  <button
                                    disabled={pending !== null}
                                    onClick={() =>
                                      navigate(
                                        `/prompt-studio?characterId=${characterId}&briefId=${existing.content_brief_id}&recipeId=${existing.id}`,
                                      )
                                    }
                                  >
                                    Open booking
                                  </button>
                                ) : (
                                  <button
                                    disabled={pending !== null}
                                    type="button"
                                    onClick={() => createBooking(scene.id)}
                                  >
                                    {pending === `booking:${scene.id}` ? "Creating…" : "Create booking"}
                                  </button>
                                ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {["approved", "producing"].includes(experience.status) && (
                      <button
                        className="va-primary"
                        disabled={pending !== null}
                        type="button"
                        onClick={() =>
                          act(
                            `complete:${experience.id}`,
                            `/api/experiences/${experience.id}/complete`,
                            evidence[experience.id]?.length
                              ? { selectedAssetIds: evidence[experience.id] }
                              : { undocumented: true },
                            "Experience added to memory.",
                          )
                        }
                      >
                        {pending === `complete:${experience.id}`
                          ? "Completing…"
                          : evidence[experience.id]?.length
                            ? `Complete with ${evidence[experience.id].length} selected`
                            : "Complete privately"}
                      </button>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="life-section">
            <div className="section-heading">
              <div>
                <span className="eyebrow">Memory</span>
                <h2>Accumulated experience</h2>
              </div>
              <strong>{activeMemories.length} active</strong>
            </div>
            {life.memories.length === 0 ? (
              <div className="life-empty">
                <strong>No memories yet.</strong>
                <p>Completing an experience records explainable memories automatically.</p>
              </div>
            ) : (
              <div className="life-memory-grid">
                {life.memories.map((memory) => (
                  <article
                    key={memory.id}
                    className={memory.lifecycle_status === "retracted" ? "is-retracted" : ""}
                  >
                    <span>
                      {titleCase(memory.memory_type)} · importance {memory.importance}
                    </span>
                    <p>{memory.body}</p>
                    <small>
                      {memory.reinforcement_count > 1
                        ? `Reinforced ${memory.reinforcement_count} times`
                        : "Recorded once"}
                    </small>
                    {memory.lifecycle_status === "active" && (
                      <div className="button-stack">
                        <button
                          type="button"
                          onClick={() =>
                            act(
                              `canon:${memory.id}`,
                              `/api/memories/${memory.id}/propose-canon`,
                              {},
                              "Memory sent to canon review.",
                            )
                          }
                        >
                          Propose Canon
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            act(
                              `retract:${memory.id}`,
                              `/api/memories/${memory.id}/retract`,
                              {},
                              "Memory retracted.",
                            )
                          }
                        >
                          Retract
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          <details className="life-profile-details">
            <summary>
              <span>Life Profile</span>
              <strong>Temperament & automation controls</strong>
            </summary>
            <div className="life-profile-grid">
              <label>
                Mode
                <select
                  value={life.profile.mode}
                  onChange={(e) =>
                    request(`/api/characters/${characterId}/life-profile`, "PATCH", { mode: e.target.value })
                      .then(load)
                      .catch((caught) =>
                        setError(caught instanceof Error ? caught.message : "Unable to update mode"),
                      )
                  }
                >
                  <option value="off">Off</option>
                  <option value="assisted">Assisted</option>
                  <option value="autonomous" disabled>
                    Autonomous — calibration required
                  </option>
                </select>
              </label>
              {[
                ["Resilience", life.profile.resilience],
                ["Sensitivity", life.profile.sensitivity],
                ["Expressiveness", life.profile.expressiveness],
                ["Persistence", life.profile.emotionalPersistence],
              ].map(([label, value]) => (
                <label key={String(label)}>
                  {label}
                  <meter min="0" max="1" value={Number(value)} />
                  <span>{pct(Number(value))}</span>
                </label>
              ))}
            </div>
          </details>
          <details className="life-profile-details">
            <summary>
              <span>Technical Audit</span>
              <strong>Runs, lineage & calculations</strong>
            </summary>
            <pre>
              {JSON.stringify(
                {
                  profile: life.profile,
                  state: life.state,
                  currentEmotion: life.currentEmotion,
                  arcIds: life.arcs.map((arc) => arc.id),
                  experienceIds: life.experiences.map((experience) => experience.id),
                },
                null,
                2,
              )}
            </pre>
          </details>
        </>
      )}
    </>
  );
}
