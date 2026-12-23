import { occasionalItem } from "./Props";
import { useEffect, useState } from "react";
import { ArrowRight, Plus, CaretLeft } from "@phosphor-icons/react";
import {
  apiBaseUrl,
  displayModelName,
  postJson,
  readPromptRouteState,
  type ContentBrief,
  type PromptRecipe,
  type ActivityCandidate,
  type ImageAsset,
} from "./App";
import {
  briefTitle,
  groupBookings,
  briefPath,
  bookingPath,
  portrait,
  nameOf,
  resolveBooking,
  short,
  when,
  shot,
  type View,
} from "./board";

export function Booking({ data, navigate }: View) {
  const route = readPromptRouteState();
  const board = data.board;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [ideas, setIdeas] = useState<ActivityCandidate[]>([]);
  const [engine, setEngine] = useState("");
  const [profiles, setProfiles] = useState<
    { id: string; name: string; description: string; status: string; isDefault: boolean }[]
  >([]);
  const current = board ? resolveBooking(board, route) : null;
  const { person, brief, recipe } = current ?? {};
  const objects = person?.referenceImages.filter(r => r.role === "prop" && r.status !== "rejected" && r.item?.mode!=="archived") ?? [];
  const [selection, setSelection] = useState(recipe ? recipe.generationSettings?.propId ?? "" : "auto");
  const [override, setOverride] = useState<string | undefined>(recipe?.generationSettings?.propDescription);
  const [scene, setScene] = useState(brief?.visual_direction ?? "");
  const [goal, setGoal] = useState(brief?.goal ?? "");
  const [platform, setPlatform] = useState(brief?.platform_targets ?? "Instagram");
  const [profile, setProfile] = useState(
    recipe?.photography_profile_id ?? brief?.photography_profile_id ?? "",
  );
  const [pillar, setPillar] = useState(brief?.content_pillar ?? "Editorial");
  const [candidate, setCandidate] = useState(brief?.activity_candidate_id ?? "");
  const [angle, setAngle] = useState(brief?.caption_angle ?? "");
  const [saved, setSaved] = useState<ContentBrief | undefined>(brief);
  const [setup, setSetup] = useState<PromptRecipe | undefined>(recipe);
  const [problemRun, setProblemRun] = useState("");
  const [started, setStarted] = useState(false);
  const life = !!recipe?.experience_scene_id;
  useEffect(() => {
    if (!person) return;
    const controller = new AbortController();
    const get = async (path: string) => {
      const res = await fetch(apiBaseUrl() + "/api/" + path, { signal: controller.signal });
      if (!res.ok) throw Error("Unable to load booking settings.");
      return res.json();
    };
    Promise.all([
      get("photography-profiles"),
      get("settings/providers"),
      get("activity-candidates?characterId=" + person.id),
    ])
      .then(([p, s, a]) => {
        if (controller.signal.aborted) return;
        setProfiles(p.profiles);
        setEngine(
          s.settings.mockProviders
            ? "Mock provider"
            : s.settings.defaultImageGenerationProvider + " · live routing",
        );
        setIdeas(a.candidates);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [person?.id]);
  if (!board) return <p>Loading bookings…</p>;
  if (!person) {
    const adding = new URLSearchParams(location.search).has("new");
    return (
      <section className="va-page">
        <header className="va-header">
          <h1>{adding ? "New booking" : "Bookings"}</h1>
          {!adding && (
            <button className="va-primary" onClick={() => navigate("/prompt-studio?new=1")}>
              <Plus /> New booking
            </button>
          )}
        </header>
        {(route.characterId || route.briefId || route.recipeId) && (
          <p role="alert">
            This booking no longer matches the selected talent. Choose a profile to continue.
          </p>
        )}
        <div className="va-columns">
          <div>
            <h2>{adding ? "Choose talent" : "Recent bookings"}</h2>
            <div className="va-panel">
              {adding
                ? data.characters.map((c) => (
                    <button className="va-row" key={c.id} onClick={() => navigate(bookingPath(c.id))}>
                      {portrait(data, c.id) && <img src={portrait(data, c.id)!} alt="" />}
                      <strong>{displayModelName(c.name)}</strong>
                      <ArrowRight />
                    </button>
                  ))
                : groupBookings(board).map(([b, ...older]) => (
                    <div key={b.id} className="va-booking-group">
                      <button className="va-row" onClick={() => navigate(briefPath(board, b))}>
                        {portrait(data, b.character_id) && (
                          <img src={portrait(data, b.character_id)!} alt="" />
                        )}
                        <div>
                          <strong>{short(briefTitle(b), 72)}</strong>
                          <small>
                            {nameOf(data, b.character_id)} · {b.platform_targets} · {when(b.created_at)}
                          </small>
                        </div>
                        <ArrowRight />
                      </button>
                      {older.length > 0 && (
                        <details>
                          <summary>
                            {older.length} earlier {older.length === 1 ? "version" : "versions"}
                          </summary>
                          {older.map((prev) => (
                            <button
                              className="va-row"
                              key={prev.id}
                              onClick={() => navigate(briefPath(board, prev))}
                            >
                              {prev.platform_targets} · {when(prev.created_at)}
                              <ArrowRight />
                            </button>
                          ))}
                        </details>
                      )}
                    </div>
                  ))}
              {!data.characters.length ? (
                <button className="va-row" onClick={() => navigate("/create")}>
                  Add talent <ArrowRight />
                </button>
              ) : (
                !adding && !board.briefs.length && <p className="va-padding">No bookings yet.</p>
              )}
            </div>
          </div>
          <div className="va-side">
            <h2>From Life</h2>
            {data.characters.map((c) => (
              <button className="va-row" key={c.id} onClick={() => navigate("/characters/" + c.id + "/life")}>
                <div>
                  <strong>{displayModelName(c.name)}</strong>
                  <small>
                    {board.stories.find((s) => s.character_id === c.id && s.status === "active")?.title ??
                      "Life timeline"}
                  </small>
                </div>
                <ArrowRight />
              </button>
            ))}
          </div>
        </div>
      </section>
    );
  }
  const id = person.id;
  const automatic = !life && !board.simulation && selection==="auto" ? occasionalItem(objects,scene,board.assets,id) : undefined;
  const propId = selection==="auto" ? automatic?.id ?? "" : selection;
  const object = objects.find(r=>r.id===propId);
  const propDescription = override ?? object?.item?.details ?? "";
  const invalidate = () => {
    setSetup(undefined);
    setSaved(undefined);
    setProblemRun("");
    setStarted(false);
  };
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  async function prepare() {
    let next = saved;
    if (!next) {
      next = (
        await postJson<{ brief: ContentBrief }>("/api/content-briefs", {
          characterId: id,
          goal: goal.trim(),
          activityCandidateId: candidate || null,
          contentPillar: pillar.trim() || "Editorial",
          visualDirection: scene.trim(),
          platformTargets: platform,
          captionAngle: angle,
          photographyProfileId: profile || null,
        })
      ).brief;
      setSaved(next);
    }
    const target = next.platform_targets || platform;
    const result = await postJson<{ recipe: PromptRecipe }>("/api/prompt-recipes/compose", {
      characterId: id,
      contentBriefId: next.id,
      platform: target,
      scene: next.visual_direction || scene,
      generationSettings: { ...(propId ? { propId, propDescription } : {}), aspectRatio: target.toLowerCase() === "instagram" ? "4:5" : "9:16" },
    });
    setSelection(propId);
    setOverride(propId ? propDescription : undefined);
    setSetup(result.recipe);
    history.replaceState(history.state, "", bookingPath(id, next.id, result.recipe.id));
    window.dispatchEvent(new Event("agency:refresh"));
  }
  async function generate() {
    if (!setup || setup.character_id !== id || setup.content_brief_id !== saved?.id)
      throw Error("Reopen this booking before generating.");
    const result = await postJson<{ asset?: ImageAsset; run: { id: string }; error?: string }>(
      "/api/prompt-recipes/" + setup.id + "/generate-image",
      { characterId: id },
    );
    if (!result.asset) {
      setProblemRun(result.run.id);
      throw Error(result.error || "Production needs review.");
    }
    setStarted(true);
    navigate("/review?item=portfolio:" + result.asset.id);
  }
  const face = portrait(data, id);
  const preview = !person.calibrated && !board.simulation;
  const unavailable =
    preview &&
    (board.enforceIdentity ||
      !person.referenceImages.some((r) => r.role === "legacy_origin" && r.status === "approved"));
  const selected = profiles.find((p) => (profile ? p.id === profile : p.isDefault));
  const images = board.assets.filter((a) => a.character_id === id && a.prompt_recipe_id === setup?.id);
  return (
    <section className="va-page">
      <header className="va-header">
        <h1>{saved ? "Booking" : "New booking"}</h1>
        <button onClick={() => navigate("/prompt-studio")}>
          <CaretLeft /> Bookings
        </button>
      </header>
      <div className="va-columns">
        <article className="va-panel va-padding">
          <div className="va-person">
            {face && <img src={face} alt="" />}
            <div>
              <h2>{displayModelName(person.name)}</h2>
              <small>{life ? "Approved Life scene" : saved ? "Saved brief" : "Shoot brief"}</small>
            </div>
            <button disabled={busy} onClick={() => navigate("/prompt-studio?new=1")}>
              Change talent
            </button>
          </div>
          <small>
            {unavailable
              ? board.enforceIdentity
                ? "Active identity pack required"
                : "Approve a portrait first"
              : preview
                ? person.previewThreshold != null ? `Preview only · Face threshold ${person.previewThreshold.toFixed(3)}` : "Preview only · Identity uncalibrated"
                : board.simulation
                  ? "Simulation"
                  : "Identity calibrated"}
          </small>
          <fieldset disabled={life || busy} className="va-fields" onChange={invalidate}>
            <label>
              Scene
              <textarea
                rows={4}
                value={scene}
                placeholder="Location, action and framing"
                onChange={(e) => setScene(e.target.value)}
              />
            </label>
            <label>
              Goal
              <input
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="What should this shot communicate?"
              />
            </label>
            <div className="va-pair">
              <label>
                Platform
                <select value={platform} onChange={(e) => setPlatform(e.target.value)}>
                  {Array.from(new Set(["Instagram", "TikTok", "Threads", "Generic", platform])).map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
              <label>
                Photography
                <select value={profile} onChange={(e) => setProfile(e.target.value)}>
                  <option value="">
                    {life && !profile ? "Original setup · no profile saved" : "Studio default"}
                  </option>
                  {profiles
                    .filter((p) => p.status === "active" || p.id === profile)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <small>
              {!life && (platform.toLowerCase() === "instagram" ? "4:5 portrait · " : "9:16 vertical · ")}
              {selected?.description}
            </small>
            {!life && !board.simulation && (objects.length > 0 || propId) && (
              <>
                <label>Personal prop
                  <select value={selection} onChange={e=>{setSelection(e.target.value);setOverride(undefined)}}>
                    <option value="auto">{automatic ? "Occasional · "+automatic.item?.name : "Occasional · None for this scene"}</option>
                    <option value="">None</option>
                    {propId && !object && <option value={propId}>Unavailable · Choose another</option>}
                    {objects.map(r=><option key={r.id} value={r.id}>{r.item?.name ?? r.original_name}</option>)}
                  </select>
                </label>
                {object && <div className="va-prop-detail">
                  <img className="va-prop-image" src={apiBaseUrl()+"/api/characters/"+id+"/reference-images/"+object.id+"/file"} alt={object.item?.name ?? object.original_name}/>
                  <label>Keep consistent
                    <textarea rows={2} value={propDescription} onChange={e=>{setSelection(propId);setOverride(e.target.value)}} maxLength={300} placeholder="Shape, material, key details" />
                  </label>
                </div>}
              </>
            )}
            <details>
              <summary>Creative direction</summary>
              <label>
                Content theme
                <input value={pillar} onChange={(e) => setPillar(e.target.value)} />
              </label>
              <label>
                Caption angle
                <textarea value={angle} onChange={(e) => setAngle(e.target.value)} />
              </label>
            </details>
          </fieldset>
          {life && (
            <button onClick={() => navigate("/characters/" + id + "/life")}>View scene in Life</button>
          )}
          {setup && (
            <details>
              <summary>Creative context</summary>
              <p>{setup.final_prompt}</p>
            </details>
          )}
          {error && <p role="alert">{error}</p>}
          {problemRun && <button onClick={() => navigate("/runs/" + problemRun)}>Review production</button>}
          <div className="va-actions">
            <button
              className="va-primary"
              disabled={
                unavailable || (!!propId && (!propDescription.trim() || !objects.some(r=>r.id===propId))) || busy || started || !scene.trim() || !goal.trim() || (!!setup && !engine)
              }
              onClick={() => run(setup ? generate : prepare)}
            >
              {busy ? "Working…" : setup ? (preview ? "Generate preview" : "Generate shot") : "Prepare shoot"}
            </button>
            {setup && (
              <small>
                {engine} · {platform}
              </small>
            )}
          </div>
        </article>
        <aside className="va-side">
          {!!images.length && (
            <>
              <h2>Shots</h2>
              {images.map((a) => (
                <button
                  key={a.id}
                  className="va-row"
                  onClick={() => navigate("/library?characterId=" + id + "&shot=" + a.id)}
                >
                  <img src={shot(a.id)} alt="" />
                  {when(a.created_at)}
                </button>
              ))}
            </>
          )}
          <h2>{life ? "Story" : "Ideas"}</h2>
          {life ? (
            <button className="va-row" onClick={() => navigate("/characters/" + id + "/life")}>
              {board.stories.find((s) => s.character_id === id && s.status === "active")?.title ??
                "Life timeline"}{" "}
              <ArrowRight />
            </button>
          ) : (
            <>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () =>
                    setIdeas(
                      (
                        await postJson<{ candidates: ActivityCandidate[] }>(
                          "/api/characters/" + id + "/activity-runs",
                          {},
                        )
                      ).candidates,
                    ),
                  )
                }
              >
                Suggest ideas
              </button>
              {ideas.map((i) => (
                <button
                  key={i.id}
                  disabled={busy}
                  aria-pressed={candidate === i.id}
                  className="va-row"
                  onClick={() => {
                    invalidate();
                    setCandidate(i.id);
                    setScene(i.visual_motif || i.body);
                    setGoal(i.title);
                    setPillar(i.activity_type || "Editorial");
                  }}
                >
                  <div>
                    <strong>{i.title}</strong>
                    <small>{short(i.body, 90)}</small>
                  </div>
                </button>
              ))}
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
