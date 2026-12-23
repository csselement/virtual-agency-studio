import {
  captureModels,
  captureEstimate,
  retryOptions,
  chooseCapture,
  isCaptureModel,
  type CaptureChoice,
  type CaptureModel,
} from "@virtual-agency/shared";
import { useBookingShoot } from "./useBookingShoot";
import { categories, labels, itemCategory, occasionalItem, type Category } from "./Props";
import { useEffect, useRef, useState } from "react";
import { checkShot } from "./shotChecks";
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
  const [phase, setPhase] = useState<"saving" | "generating" | "ideas" | "">("");

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [error, setError] = useState("");
  const [ideas, setIdeas] = useState<ActivityCandidate[]>([]);
  const [engine, setEngine] = useState("");
  const [profiles, setProfiles] = useState<
    {
      id: string;
      name: string;
      description: string;
      status: string;
      isDefault: boolean;
      comfyWorkflowId?: string | null;
    }[]
  >([]);
  const current = board ? resolveBooking(board, route) : null;
  const { person, brief, recipe } = current ?? {};
  const objects =
    person?.referenceImages.filter(
      (r) => r.role === "prop" && r.status !== "rejected" && r.item?.mode !== "archived",
    ) ?? [];
  const [choices, setChoices] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      categories.map((k) => [k, recipe ? (recipe.generationSettings?.[k + "Id"] ?? "") : "auto"]),
    ),
  );
  const [overrides, setOverrides] = useState<Record<string, string>>(() => recipe?.generationSettings ?? {});
  const [scene, setScene] = useState(brief?.visual_direction ?? "");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(10);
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
  const [supported, setSupported] = useState(false);
  const initialChoice = recipe?.generationSettings?.captureChoice;
  const [choice, setChoice] = useState<CaptureChoice>(
    initialChoice === "auto" || isCaptureModel(initialChoice) ? initialChoice : recipe ? "klein" : "auto",
  );
  const [retry, setRetry] = useState(recipe ? recipe.generationSettings?.retryOnce === "yes" : true);
  const progress = useBookingShoot(setup?.id, navigate);
  const busy = !!phase || progress.inFlight || !!progress.problem;
  const [problemRun, setProblemRun] = useState("");
  const rootBrief = useRef(recipe?.generationSettings?.bookingRoot || brief?.id);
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
    // Ideas are optional. They must not delay or block the camera and generation controls.
    get("activity-candidates?characterId=" + person.id)
      .then((a) => {
        if (!controller.signal.aborted) setIdeas(a.candidates);
      })
      .catch(() => {});
    Promise.all([get("photography-profiles"), get("settings/providers")])
      .then(([p, s]) => {
        if (controller.signal.aborted) return;
        setProfiles(p.profiles);
        setSupported(s.bookingModels === true);
        setEngine(
          s.settings.mockProviders
            ? "Mock provider"
            : (s.settings.defaultImageGenerationProvider === "comfyui-cloud"
                ? "ComfyUI Cloud"
                : s.settings.defaultImageGenerationProvider) + " · Live",
        );
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [person?.id]);
  if (!board) return <p>Loading bookings…</p>;
  if (!person) {
    const adding = new URLSearchParams(location.search).has("new");
    const matches = groupBookings(board).filter(([b]) =>
      [nameOf(data, b.character_id), briefTitle(b), b.platform_targets, b.visual_direction, b.goal]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
    return (
      <section className="va-page">
        <header className="va-header">
          <h1>{adding ? "New booking" : "Bookings"}</h1>
          {adding && <button onClick={() => navigate("/prompt-studio")}>All bookings</button>}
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
            {!adding && board.briefs.length > 0 && (
              <input
                className="booking-search"
                type="search"
                aria-label="Search bookings"
                placeholder="Search by talent, direction or platform"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setLimit(10);
                }}
              />
            )}
            <div className="va-panel">
              {adding
                ? data.characters.map((c) => (
                    <button className="va-row" key={c.id} onClick={() => navigate(bookingPath(c.id))}>
                      {portrait(data, c.id) && <img src={portrait(data, c.id)!} alt="" />}
                      <strong>{displayModelName(c.name)}</strong>
                      <ArrowRight />
                    </button>
                  ))
                : matches.slice(0, limit).map(([b, ...older]) => (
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
              {!adding && matches.length > limit && (
                <button className="va-row" onClick={() => setLimit(limit + 10)}>
                  Show more bookings ({matches.length - limit} remaining)
                </button>
              )}
              {!adding && board.briefs.length > 0 && matches.length === 0 && (
                <p role="status" className="va-padding">
                  No matching bookings.
                </p>
              )}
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
  const selections = categories.map((category) => {
    const items = objects.filter((r) => itemCategory(r) === category);
    const choice = choices[category];
    const automatic =
      !life && !board.simulation && choice === "auto"
        ? occasionalItem(items, scene, board.assets, id, category)
        : undefined;
    const selectedId = choice === "auto" ? (automatic?.id ?? "") : choice;
    const item = items.find((r) => r.id === selectedId);
    const description = overrides[category + "Description"] ?? item?.item?.details ?? "";
    return { category, items, choice, automatic, selectedId, item, description };
  });
  // Reserve one image for the portrait. Never discard an explicit library choice.
  const selected = profiles.find((p) => (profile ? p.id === profile : p.isDefault));
  const cloud =
    supported &&
    !life &&
    !board.simulation &&
    (!selected?.comfyWorkflowId || selected.comfyWorkflowId === "comfy_workflow_faceid_instantid_sfw");
  const model = chooseCapture(
    choice,
    scene,
    selections.some((s) => s.category === "prop" && s.item),
  );
  if (cloud && model === "klein" && selections.every((s) => s.selectedId)) {
    const optional = (["accessory", "wardrobe", "location", "prop"] as const)
      .map((category) => selections.find((s) => s.category === category && s.automatic))
      .find(Boolean);
    if (optional) {
      optional.automatic = undefined;
      optional.item = undefined;
      optional.selectedId = "";
    }
  }
  const library: Record<string, string> = {};
  for (const { category, selectedId, description } of selections)
    if (selectedId) {
      library[category + "Id"] = selectedId;
      library[category + "Description"] = description;
    }
  const prop = selections.find((s) => s.category === "prop" && s.item);
  const libraryCount = selections.filter((s) => s.selectedId).length;
  const tall = platform.toLowerCase() !== "instagram";
  const estimate = (m: CaptureModel) => captureEstimate(m, libraryCount, tall);
  const price = (v: number) => "$" + v.toFixed(3);
  const alternatives = retryOptions(model);
  const retryOnce = retry && !!alternatives.length;
  const total = estimate(model) + Math.max(0, ...alternatives.map(estimate));
  const hasHandle =
    !!prop &&
    /\b(mug|cup)\b/i.test(prop.description) &&
    /\b(?:one|single|1)[ -]+(?:[\w-]+\s+){0,3}handle(?:d)?\b/i.test(prop.description);
  const framing = [
    ["gaze", "Gaze"],
    ["subjectSide", "Face position"],
    ...(prop ? [["propSide", "Prop position"]] : []),
    ...(hasHandle ? [["handleSide", "Handle"]] : []),
  ];
  for (const [key] of framing) if (overrides[key]) library[key] = overrides[key];
  function choose(category: Category, value: string, description?: string) {
    setChoices((prev) => ({ ...prev, [category]: value }));
    setOverrides((prev) => {
      const next = { ...prev };
      if (category === "prop" && description === undefined) {
        delete next.propSide;
        delete next.handleSide;
      }
      if (description === undefined) delete next[category + "Description"];
      else next[category + "Description"] = description;
      return next;
    });
  }
  const invalidate = () => {
    setSetup(undefined);
    setSaved(undefined);
    setProblemRun("");
    setStarted(false);
  };
  const run = async (work: () => Promise<unknown>, stage: "saving" | "generating" | "ideas" = "ideas") => {
    if (busy) return;
    setPhase(stage);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPhase("");
    }
  };
  async function prepare() {
    let next = saved;
    if (!next) {
      next = (
        await postJson<{ brief: ContentBrief }>("/api/content-briefs", {
          characterId: id,
          goal:
            goal.trim() ||
            scene
              .trim()
              .split(/[.!?]\s/)[0]
              .slice(0, 120),
          activityCandidateId: candidate || null,
          contentPillar: pillar.trim() || "Editorial",
          visualDirection: scene.trim(),
          platformTargets: platform,
          captionAngle: angle,
          photographyProfileId: profile || null,
        })
      ).brief;
      setSaved(next);
      rootBrief.current ??= next.id;
    }
    const target = next.platform_targets || platform;
    const result = await postJson<{ recipe: PromptRecipe }>("/api/prompt-recipes/compose", {
      characterId: id,
      contentBriefId: next.id,
      platform: target,
      scene: next.visual_direction || scene,
      photographyProfileId: profile || null,
      generationSettings: {
        ...library,
        ...(cloud ? { captureChoice: choice, captureModel: model, retryOnce: retryOnce ? "yes" : "no" } : {}),
        bookingRoot: rootBrief.current,
        aspectRatio: target.toLowerCase() === "instagram" ? "4:5" : "9:16",
      },
    });
    setChoices(Object.fromEntries(selections.map((s) => [s.category, s.selectedId])));
    setOverrides(library);
    setSetup(result.recipe);
    setGoal(next.goal ?? "");
    setProfile(result.recipe.photography_profile_id ?? "");
    if (mounted.current) history.replaceState(history.state, "", bookingPath(id, next.id, result.recipe.id));
    window.dispatchEvent(new Event("agency:refresh"));
    return { recipe: result.recipe, brief: next };
  }
  async function generate() {
    const target = setup ? { recipe: setup, brief: saved } : await prepare();
    if (
      !target.brief ||
      target.recipe.character_id !== id ||
      target.recipe.content_brief_id !== target.brief.id
    )
      throw Error("Reopen this booking before generating.");
    if (!mounted.current) return;
    setProblemRun("");
    setPhase("generating");
    if (cloud) {
      await progress.start(target.recipe.id, id, model, retryOnce);
      return;
    }
    const result = await postJson<{ asset?: ImageAsset; run: { id: string }; error?: string }>(
      "/api/prompt-recipes/" + target.recipe.id + "/generate-image",
      { characterId: id },
    );
    if (!result.asset) {
      setProblemRun(result.run.id);
      throw Error(result.error || "Production needs review.");
    }
    void checkShot(result.asset.id);
    if (mounted.current) {
      setStarted(true);
      navigate("/review?item=portfolio:" + result.asset.id);
    }
  }
  const face = portrait(data, id);
  const preview = !person.calibrated && !board.simulation;
  const unavailable =
    preview &&
    (board.enforceIdentity ||
      !person.referenceImages.some((r) => r.role === "legacy_origin" && r.status === "approved"));
  const images = setup
    ? board.assets.filter((a) => a.character_id === id && a.prompt_recipe_id === setup.id)
    : [];
  const revision = !saved && !!rootBrief.current;
  const showLibrary = !life && !board.simulation && selections.some((s) => s.items.length || s.selectedId);
  const invalid = selections.find((s) => s.selectedId && (!s.item || !s.description.trim()));
  const missingCamera = !!profile && profiles.length > 0 && !selected;
  const overLimit = cloud && model === "klein" && libraryCount > 3;
  const ready = !!scene.trim() && !invalid && !overLimit && !busy && !started && !missingCamera;
  const locked = busy || life;
  const activity = progress.inFlight
    ? "In production…"
    : phase === "saving"
      ? "Saving booking…"
      : phase === "generating"
        ? "Generating image…"
        : "Finding ideas…";
  return (
    <section className="va-page shoot">
      <header className="va-header">
        <h1>{saved ? "Booking" : revision ? "Revised booking" : "New booking"}</h1>
        <button onClick={() => navigate("/prompt-studio")}>
          <CaretLeft /> Bookings
        </button>
      </header>
      <div className="shoot-layout">
        <article className="va-panel va-padding shoot-brief">
          <div className="va-person">
            {face && <img src={face} alt="" />}
            <div>
              <h2>{displayModelName(person.name)}</h2>
              <small>
                {life
                  ? "Approved Life scene"
                  : saved
                    ? "Saved brief"
                    : revision
                      ? "Saves as a new version"
                      : "Shoot brief"}
              </small>
            </div>
            {!life && (
              <button disabled={busy} onClick={() => navigate("/prompt-studio?new=1")}>
                Change talent
              </button>
            )}
          </div>
          <fieldset disabled={locked} className="va-fields" onChange={invalidate}>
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
              Goal (optional)
              <input
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Short title or intention"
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
                <select
                  value={profile}
                  disabled={!profiles.length}
                  onChange={(e) => setProfile(e.target.value)}
                >
                  {profile && !profiles.some((p) => p.id === profile) && (
                    <option value={profile}>
                      {profiles.length ? "Unavailable profile" : "Loading profile…"}
                    </option>
                  )}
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
            {selected && <small className="shoot-camera">{selected.description}</small>}
            {cloud && (
              <div className="shoot-model">
                <label>
                  Image model
                  <select value={choice} onChange={(e) => setChoice(e.target.value as CaptureChoice)}>
                    <option value="auto">Auto · {captureModels[chooseCapture("auto", scene, !!prop)]}</option>
                    <option value="klein">Klein 9B · Draft</option>
                    <option value="pro">FLUX.2 Pro · Everyday</option>
                    <option value="max">FLUX.2 Max · Alternative</option>
                    <option value="gpt">GPT Image 2 High · Identity &amp; props</option>
                  </select>
                </label>
                <div className="shoot-price" aria-live="polite">
                  <strong>Est. {price(estimate(model))} per image</strong>
                  {retryOnce && <span>Up to ~{price(total)} with one retry</span>}
                </div>
                {alternatives.length > 0 && (
                  <label className="shoot-retry">
                    <input type="checkbox" checked={retry} onChange={(e) => setRetry(e.target.checked)} />
                    Retry once if verification fails
                  </label>
                )}
                <small>
                  {retryOnce
                    ? model === "pro"
                      ? "Max for direction, GPT Image 2 for other failures. "
                      : "Retry with " + captureModels[alternatives[0]] + ". "
                    : model === "gpt"
                      ? "Review manually if verification fails. "
                      : ""}
                  USD estimates exclude checks.
                </small>
              </div>
            )}
            {!life && !board.simulation && (
              <details className="scene-direction">
                <summary>
                  Framing &amp; gaze{framing.some(([key]) => overrides[key]) && <small> · Custom</small>}
                </summary>
                <div className="va-pair">
                  {framing.map(([key, label]) => (
                    <label key={key}>
                      {label}
                      <select
                        value={overrides[key] ?? ""}
                        onChange={(e) => setOverrides({ ...overrides, [key]: e.target.value })}
                      >
                        <option value="">From scene</option>
                        {key === "gaze" && <option value="lens">Into lens</option>}
                        <option value="left">Frame left</option>
                        <option value="right">Frame right</option>
                        {key === "gaze" && (
                          <>
                            <option value="down">Down</option>
                            <option value="up">Up</option>
                          </>
                        )}
                      </select>
                    </label>
                  ))}
                </div>
              </details>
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
              <summary>Creative brief</summary>
              <p>{setup.final_prompt}</p>
            </details>
          )}
        </article>
        {showLibrary && (
          <article className="va-panel va-padding shoot-library">
            <h2>Personal library</h2>
            {overLimit && (
              <p role="status" className="va-note">
                Klein fits three items plus the portrait. Choose another model or set one item to None.
              </p>
            )}
            <fieldset className="va-fields" disabled={locked} onChange={invalidate}>
              {selections
                .filter((s) => s.items.length || s.selectedId)
                .map(({ category, items, choice, automatic, selectedId, item, description }) => (
                  <div className="shoot-pick" key={category}>
                    {item && (
                      <a
                        href={
                          apiBaseUrl() + "/api/characters/" + id + "/reference-images/" + item.id + "/file"
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        <img
                          src={
                            apiBaseUrl() + "/api/characters/" + id + "/reference-images/" + item.id + "/file"
                          }
                          alt={item.item?.name ?? item.original_name}
                        />
                      </a>
                    )}
                    <label>
                      {labels[category]}
                      <select value={choice} onChange={(e) => choose(category, e.target.value)}>
                        <option value="auto">
                          {automatic ? "Auto · " + automatic.item?.name : "Auto · None"}
                        </option>
                        <option value="">None</option>
                        {selectedId && !item && <option value={selectedId}>Unavailable</option>}
                        {items.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.item?.name ?? r.original_name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {item && (
                      <details key={item.id}>
                        <summary>{description !== item.item?.details ? "Custom details" : "Details"}</summary>
                        <textarea
                          aria-label={labels[category] + " details"}
                          rows={3}
                          value={description}
                          onChange={(e) => choose(category, item.id, e.target.value)}
                          maxLength={300}
                          placeholder="Visible details"
                        />
                      </details>
                    )}
                  </div>
                ))}
            </fieldset>
          </article>
        )}
        <div className="va-panel shoot-actions">
          <div>
            <strong>
              {unavailable
                ? board.enforceIdentity
                  ? "Active identity pack required"
                  : "Approve a portrait first"
                : preview
                  ? "Preview only"
                  : board.simulation
                    ? "Simulation"
                    : "Identity calibrated"}
            </strong>
            <small>
              {[
                cloud ? captureModels[model] + " · ~" + price(estimate(model)) : engine,
                platform,
                !life && (platform.toLowerCase() === "instagram" ? "4:5" : "9:16"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </div>
          <div className="va-actions">
            {!setup && !life && (
              <button disabled={!ready || !engine} onClick={() => run(prepare, "saving")}>
                Save booking
              </button>
            )}
            <button
              className="va-primary"
              disabled={!ready || unavailable || !engine}
              onClick={() => run(generate, setup ? "generating" : "saving")}
            >
              {progress.inFlight || (phase && phase !== "ideas")
                ? activity
                : images.length
                  ? "Generate & check another take"
                  : preview
                    ? "Generate & check preview"
                    : "Generate & check shot"}
            </button>
          </div>
          {busy && (
            <small role="status">
              {progress.problem ||
                (progress.inFlight
                  ? progress.shoot?.message
                  : phase === "generating"
                    ? "Starting generation…"
                    : activity)}
            </small>
          )}
          {progress.shoot?.status === "failed" && (
            <div role="alert">
              <p>{progress.shoot.message}</p>
              {progress.shoot.assetId && (
                <button onClick={() => navigate("/review?item=portfolio:" + progress.shoot?.assetId)}>
                  Review existing take
                </button>
              )}
            </div>
          )}
          {missingCamera && <p role="alert">Choose an available photography profile.</p>}
          {invalid && (
            <p role="alert">
              {labels[invalid.category]} ·{" "}
              {invalid.item ? "Enter visible details." : "Choose an available item or None."}
            </p>
          )}
          {error && !progress.inFlight && !progress.problem && <p role="alert">{error}</p>}
          {problemRun && <button onClick={() => navigate("/runs/" + problemRun)}>Review production</button>}
        </div>
        <aside className="va-side shoot-related">
          {!!images.length && (
            <>
              <h2>Shots</h2>
              {images.map((a) => (
                <button
                  key={a.id}
                  className="va-row"
                  onClick={() =>
                    navigate(
                      ["raw_generation", "candidate"].includes(a.status)
                        ? "/review?item=portfolio:" + a.id
                        : "/library?characterId=" + id + "&shot=" + a.id,
                    )
                  }
                >
                  <img src={shot(a.id)} alt="" />
                  {when(a.created_at)}
                </button>
              ))}
            </>
          )}

          {!life && (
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
