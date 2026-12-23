import { captureModels, isCaptureModel } from "@virtual-agency/shared";
import { checkShot, useShotCheck } from "./shotChecks";
import { apiBaseUrl } from "./App";
import { useState, useEffect, useRef } from "react";
import { ArrowRight, CaretLeft } from "@phosphor-icons/react";
import {
  postJson,
  patchJson,
  readReviewRouteState,
  type Draft,
  type ReviewDecisionPacket as Packet,
  type PlatformVariant,
} from "./App";
import {
  decisions,
  blockedShot,
  briefPath,
  decisionPath,
  livePosts,
  portrait,
  shot,
  when,
  nameOf,
  refresh,
  bookingPath,
  type View,
} from "./board";

type Submit = (action: () => Promise<unknown>, to?: string) => Promise<void>;
const filters = [
  ["all", "All"],
  ["social_package", "Posts"],
  ["portfolio_candidate", "Shots"],
  ["career_direction", "Identity"],
  ["studio_attention", "Production"],
] as const;

export function Review({ data, navigate }: View) {
  const item = new URLSearchParams(location.search).get("item");
  const { type } = readReviewRouteState();
  const [snapshot] = useState(data.board);
  const queue = decisions(data);
  const visible = queue.filter((p) => type === "all" || p.type === type);
  const current = item ? visible.find((p) => p.id === item) : visible[0];
  const back = type === "all" ? "/review" : "/review?type=" + type;
  useEffect(() => {
    if (item) document.querySelector(".va-list [aria-current]")?.scrollIntoView({ block: "nearest" });
  }, [item, type, current?.id]);
  if (!data.board) return <p>Loading review…</p>;
  return (
    <section className={"va-page va-review" + (item ? " is-detail" : "")}>
      <header className="va-header">
        <h1>Review</h1>
        {item && (
          <button onClick={() => navigate(back)}>
            <CaretLeft />
            Queue
          </button>
        )}
      </header>
      <div className="va-tabs">
        {filters.map(([k, t]) => (
          <button
            key={k}
            aria-pressed={type === k}
            onClick={() => navigate(k === "all" ? "/review" : "/review?type=" + k)}
          >
            {t}
            <span>{k === "all" ? queue.length : queue.filter((p) => p.type === k).length}</span>
          </button>
        ))}
      </div>
      <div className="va-split">
        <div className="va-panel va-list">
          {visible.map((p) => {
            const src = p.previewImageAssetId ? shot(p.previewImageAssetId) : portrait(data, p.talentId);
            return (
              <button
                key={p.id}
                className="va-row"
                aria-current={p === current ? "true" : undefined}
                onClick={() => navigate(decisionPath(p) + (type === "all" ? "" : "&type=" + type))}
              >
                {src && <img src={src} loading="lazy" alt="" />}
                <div>
                  <strong>{p.title}</strong>
                  <small>
                    {p.talentName} · {p.statusLabel}
                  </small>
                </div>
              </button>
            );
          })}
          {!visible.length && <p className="va-padding">Nothing waiting for review.</p>}
        </div>
        {current ? (
          <Decision key={current.id} p={current} data={data} navigate={navigate} back={back} />
        ) : (
          item && (
            <div className="va-padding">
              {snapshot === data.board ? (
                "Refreshing review…"
              ) : (
                <>
                  This item is no longer in the queue.{" "}
                  <button onClick={() => navigate(back)}>View queue</button>
                </>
              )}
            </div>
          )
        )}
      </div>
    </section>
  );
}

function DetailCrop({
  src,
  box,
  frame,
  label,
  pad = 35,
}: {
  src: string;
  box: number[];
  frame: { width: number; height: number };
  label: string;
  pad?: number;
}) {
  const x = Math.max(box[0] - pad, 0),
    y = Math.max(box[1] - pad, 0);
  const width = Math.min(1000, box[2] + pad) - x,
    height = Math.min(1000, box[3] + pad) - y;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={[
        (x * frame.width) / 1000,
        (y * frame.height) / 1000,
        (width * frame.width) / 1000,
        (height * frame.height) / 1000,
      ].join(" ")}
    >
      <image href={src} width={frame.width} height={frame.height} />
    </svg>
  );
}
function Decision({ p, data, navigate, back }: View & { p: Packet; back: string }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [reason, setReason] = useState("");
  const [retaking, setRetaking] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const submit: Submit = async (action, to) => {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await action();
      refresh();
      if (to && mounted.current) navigate(to);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setRetaking(false);
    }
  };
  const { draftId, assetId, proposalId, runId } = p.technicalSource;
  const board = data.board!;
  const d = board.drafts.find((d) => d.id === draftId);
  const a = board.assets.find((a) => a.id === assetId);
  const proposal = board.people
    .find((c) => c.id === p.talentId)
    ?.identityProposals.find((x) => x.id === proposalId);
  const run = data.runs.find((r) => r.id === runId);
  const base = "/api/assets/" + assetId,
    profile = "/characters/" + p.talentId;
  const library = a?.generation_manifest?.continuity as
    { id: string; category: string; name: string; description: string }[] | undefined;
  const prop = a?.generation_manifest?.prop as { id: string; description: string } | undefined;
  const propUrl =
    prop && apiBaseUrl() + "/api/characters/" + p.talentId + "/reference-images/" + prop.id + "/file";
  const source = (a?.generation_manifest?.referenceImages as { id: string }[] | undefined)?.[0];
  const reference = source
    ? apiBaseUrl() + "/api/characters/" + p.talentId + "/reference-images/" + source.id + "/file"
    : portrait(data, p.talentId);
  const check = useShotCheck(a?.id);
  const checking =
    check?.pending ||
    (a?.identity_gate_status === "checking" &&
      !!a.updated_at &&
      Date.now() - Date.parse(a.updated_at) < 240000);
  const recipe =
    a && board.recipes.find((r) => r.id === a.prompt_recipe_id && r.character_id === a.character_id);
  const shotBrief =
    recipe &&
    board.briefs.find((b) => b.id === recipe.content_brief_id && b.character_id === a?.character_id);
  const editPath =
    a?.character_id && recipe && shotBrief ? bookingPath(a.character_id, shotBrief.id, recipe.id) : "";
  const analysis =
    checking || check?.error || a?.identity_gate_status === "review_unavailable"
      ? undefined
      : a?.latestAnalysis;
  const evidence = analysis?.raw?.visualQa?.metadata;
  const anatomy = evidence?.limbReview;
  const defect = anatomy?.verdict === "defect" ? anatomy : undefined;
  const directions = Object.entries(evidence?.directionChecks ?? {});
  const directionLabel: Record<string, string> = {
    subjectSide: "Position",
    gaze: "Gaze",
    propSide: "Prop",
    handleSide: "Handle",
  };
  const directionValue = (value: string) =>
    value === "lens" ? "Into lens" : value === "unknown" ? "Unclear" : value;
  const crop = evidence?.handleEvidence?.box;
  const blocked = d ? blockedShot(d, board) : "";
  const brief = board.briefs.find((b) => b.id === d?.content_brief_id && b.character_id === d.character_id);
  const identityHold = !a?.eligibleForPost;
  const failedMatch = a?.identity_gate_status === "failed_face";
  const retry =
    !!check?.error ||
    a?.identity_gate_status === "review_unavailable" ||
    analysis?.recommended_action === "retry_check";
  const workflow = a?.generation_manifest?.workflow as { id?: string } | undefined;
  const klein = /^vas_flux2_klein_(reference|library|prop)_v1$/.test(workflow?.id ?? "");
  const capture = a?.generation_manifest?.booking as
    { model?: unknown; retryOf?: string; reason?: string; estimateUsd?: number } | undefined;
  const label = isCaptureModel(capture?.model)
    ? captureModels[capture.model]
    : klein
      ? "FLUX.2 Klein 9B"
      : "Take";
  const linked =
    a &&
    capture &&
    board.assets.find(
      (other) =>
        other.character_id === a.character_id &&
        (other.id === capture.retryOf ||
          (other.generation_manifest?.booking as { retryOf?: string })?.retryOf === a.id),
    );
  const linkedCapture = linked?.generation_manifest?.booking as typeof capture;
  const frame = a?.generation_manifest?.frame as { width: number; height: number } | undefined;
  const reconsider =
    failedMatch ||
    /regenerat|reject|fix|revise/i.test(analysis?.recommended_action ?? "") ||
    a?.identity_gate_status === "failed";
  const reviewShot = (status: string) => postJson(base + "/review", { status, reason });
  const route =
    run?.type === "life_planning"
      ? profile + "/life"
      : run?.type === "character_birth"
        ? "/create?selected=" + p.talentId
        : run?.type === "daily_activity"
          ? bookingPath(p.talentId!)
          : run?.type === "identity_training"
            ? profile
            : "";
  return (
    <article className="va-panel va-padding">
      <small>{[p.talentName, when(p.createdAt)].filter(Boolean).join(" · ")}</small>
      <div className="shot-heading">
        <h2>{p.title}</h2>
        {!d && editPath && (
          <button onClick={() => navigate(editPath)} disabled={busy}>
            {recipe?.experience_scene_id ? "View booking" : "Edit booking"}
          </button>
        )}
      </div>
      {!d && capture && (
        <div className="shoot-lineage">
          <small>
            {capture.retryOf
              ? label + " retry · " + capture.reason + " on first take"
              : linked
                ? "First take · " + label
                : "Generated with " + label}
            {typeof capture.estimateUsd === "number" && " · Est. $" + capture.estimateUsd.toFixed(3)}
          </small>
          {linked && (
            <button onClick={() => navigate("/review?item=portfolio:" + linked.id)}>
              {capture.retryOf ? "First take" : "Automatic retry"}
              {isCaptureModel(linkedCapture?.model) ? " · " + captureModels[linkedCapture.model] : ""}
            </button>
          )}
        </div>
      )}
      {blocked && d && (
        <div className="va-note">
          <strong>{blocked}</strong>
          <div className="va-actions">
            <button onClick={() => navigate(brief ? briefPath(board, brief) : bookingPath(d.character_id))}>
              {brief ? "Reopen booking" : "New booking"}
            </button>
            <button onClick={() => navigate("/library?characterId=" + d.character_id)}>View portfolio</button>
          </div>
        </div>
      )}
      <fieldset disabled={busy || !!checking} className="va-fields">
        {a && (
          <div className={!d && reference ? "va-preview va-compare" : "va-preview"}>
            <a href={shot(a.id)} target="_blank" rel="noreferrer">
              <img src={shot(a.id)} alt={p.previewAlt} />
              {!d && (
                <small>
                  {label}
                  {frame ? ` · ${frame.width} × ${frame.height}` : ""}
                </small>
              )}
            </a>
            {!d && reference && (
              <a href={reference} target="_blank" rel="noreferrer">
                <img src={reference} alt={p.talentName} />
                <small>Identity reference</small>
              </a>
            )}
          </div>
        )}
        {d ? (
          <Post d={d} submit={submit} back={back} blocked={!!blocked} />
        ) : a ? (
          <>
            <div className="shot-checks" role="status">
              <strong>
                {checking
                  ? "Checking face, quality and references…"
                  : retry
                    ? "Check incomplete"
                    : !analysis
                      ? "Not checked"
                      : defect
                        ? failedMatch
                          ? "Face and anatomy checks failed"
                          : "Anatomy check failed"
                        : failedMatch
                          ? "Face check failed"
                          : a.identity_gate_status === "failed_quality"
                            ? directions.some(([, check]) => check.verdict === "mismatch")
                              ? "Direction mismatch"
                              : "Quality check failed"
                            : identityHold
                              ? analysis.identity_match === "within_threshold"
                                ? "Face matched · Preview only"
                                : "Preview only"
                              : "Ready for review"}
              </strong>
              {check?.error && <small>{check.error}</small>}
              {analysis && !retry && (
                <>
                  {defect ? (
                    <small>{defect.arms.verdict === "defect" ? defect.arms.note : defect.summary}</small>
                  ) : (
                    analysis.summary &&
                    analysis.summary !== "Face check failed" && <small>{analysis.summary}</small>
                  )}
                  <small>{analysis.identity_notes}</small>
                  {identityHold && !failedMatch && a.identity_gate_status !== "failed_quality" && (
                    <small>
                      {a.generation_manifest?.previewOnly
                        ? "Preview identity pack · Posting disabled"
                        : "Post approval requires verified identity and quality."}
                    </small>
                  )}
                </>
              )}
            </div>
            {anatomy && (
              <details className="anatomy-detail" key={analysis?.id}>
                <summary>
                  <span>Arms &amp; hands</span>
                  <small data-state={anatomy.verdict}>
                    {anatomy.verdict === "clear"
                      ? "No issue found"
                      : anatomy.verdict === "defect"
                        ? "Possible defect"
                        : "Check manually"}
                  </small>
                </summary>
                <div className="anatomy-views">
                  {[anatomy.arms, ...anatomy.hands].map((part, i) => {
                    const label = i ? "Hand " + i : "Arm position";
                    return (
                      <figure key={label}>
                        {frame && (
                          <a href={shot(a.id)} target="_blank" rel="noreferrer">
                            <DetailCrop
                              label={label}
                              src={shot(a.id)}
                              pad={i ? 60 : 30}
                              box={part.box}
                              frame={frame}
                            />
                          </a>
                        )}
                        <figcaption>
                          <strong data-state={part.verdict}>{label}</strong> {part.note}
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
                {!anatomy.hands.length && <small>Hands could not be isolated.</small>}
              </details>
            )}
            {!!directions.length && (
              <table className="shot-direction" aria-label="Framing and gaze">
                <thead>
                  <tr>
                    <th>Direction</th>
                    <th>Requested</th>
                    <th>Observed</th>
                  </tr>
                </thead>
                <tbody>
                  {directions.map(([key, c]) => (
                    <tr key={key}>
                      <th scope="row">{directionLabel[key] ?? key}</th>
                      <td>{directionValue(c.expected)}</td>
                      <td data-verdict={c.verdict}>
                        <span aria-label={c.verdict}>
                          {c.verdict === "match" ? "✓" : c.verdict === "mismatch" ? "≠" : "?"}
                        </span>{" "}
                        {directionValue(c.observed)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {library?.length ? (
              <div className="shot-references">
                {library.map((entry) => {
                  const check = evidence?.checks?.[entry.category];
                  const itemUrl =
                    apiBaseUrl() +
                    "/api/characters/" +
                    p.talentId +
                    "/reference-images/" +
                    entry.id +
                    "/file";
                  return (
                    <details key={entry.category}>
                      <summary>
                        <img src={itemUrl} alt="" />
                        <span>{entry.name}</span>
                        {check && <small data-verdict={check.verdict}>{check.verdict}</small>}
                      </summary>
                      <div className="prop-detail">
                        <figure>
                          <a href={shot(a.id)} target="_blank" rel="noreferrer">
                            {entry.category === "prop" &&
                            crop?.length === 4 &&
                            frame?.width &&
                            frame.height ? (
                              <DetailCrop
                                label="Prop in this take"
                                src={shot(a.id)}
                                box={crop}
                                frame={frame}
                              />
                            ) : (
                              <img src={shot(a.id)} alt="Open full take" loading="lazy" />
                            )}
                          </a>
                          <figcaption>Take</figcaption>
                        </figure>
                        <figure>
                          <a href={itemUrl} target="_blank" rel="noreferrer">
                            <img src={itemUrl} alt={entry.name} />
                          </a>
                          <figcaption>Reference</figcaption>
                        </figure>
                      </div>
                      <p>{check?.note || entry.description}</p>
                    </details>
                  );
                })}
              </div>
            ) : (
              prop &&
              propUrl && (
                <a className="va-actions" href={propUrl} target="_blank" rel="noreferrer">
                  <img width="56" src={propUrl} alt="Object reference" />
                  <small>{prop.description}</small>
                </a>
              )
            )}
            {analysis && !retry && (
              <>
                {!!analysis.quality_issues.length && (
                  <ul>
                    {analysis.quality_issues.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                )}
                {!!analysis.suggested_prompt_fixes.length && (
                  <details>
                    <summary>Suggested changes</summary>
                    <p>{analysis.suggested_prompt_fixes.join(" ")}</p>
                  </details>
                )}
              </>
            )}
            {!checking && (
              <>
                {analysis && !retry && (
                  <details>
                    <summary>Decision note</summary>
                    <input
                      aria-label="Review note"
                      placeholder="Saved with approval or rejection"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </details>
                )}
                <div className="va-actions">
                  {analysis && !identityHold && !retry && (
                    <>
                      <button
                        className={reconsider ? "" : "va-primary"}
                        onClick={() =>
                          submit(async () => {
                            await reviewShot("approved_post_asset");
                            const { draft } = await postJson<{ draft: Draft }>(base + "/create-draft", {});
                            navigate("/review?item=social:" + draft.id);
                          })
                        }
                      >
                        Approve for post
                      </button>
                      <button onClick={() => submit(() => reviewShot("approved_reference"), back)}>
                        Keep as reference
                      </button>
                    </>
                  )}
                  {a.prompt_recipe_id && analysis && !retry && (
                    <button
                      className={identityHold ? "va-primary" : ""}
                      onClick={() =>
                        submit(async () => {
                          setRetaking(true);
                          const result = await postJson<{ asset?: { id: string }; error?: string }>(
                            base + "/regenerate",
                            {},
                          );
                          if (!result.asset) throw Error(result.error || "No shot was returned.");
                          void checkShot(result.asset.id);
                          if (mounted.current) navigate("/review?item=portfolio:" + result.asset.id);
                        })
                      }
                    >
                      {retaking
                        ? "Generating image…"
                        : analysis.suggested_prompt_fixes.length
                          ? "Generate with changes & check"
                          : "Generate & check another take"}
                    </button>
                  )}
                  <button
                    className={!analysis || retry ? "va-primary" : ""}
                    onClick={() => void checkShot(a.id)}
                  >
                    {retry ? "Retry check" : analysis ? "Recheck" : "Check quality"}
                  </button>
                  <button
                    onClick={() =>
                      submit(
                        () => reviewShot(failedMatch ? "rejected_identity_drift" : "rejected_quality"),
                        back,
                      )
                    }
                  >
                    {failedMatch ? "Reject identity drift" : "Reject shot"}
                  </button>
                </div>
              </>
            )}
            <div className="va-actions">
              <button onClick={() => navigate("/library?characterId=" + a.character_id + "&shot=" + a.id)}>
                View in portfolio
              </button>
              {runId && <button onClick={() => navigate("/runs/" + runId)}>Production log</button>}
            </div>
          </>
        ) : proposal ? (
          <>
            <small>
              {proposal.kind.replaceAll("_", " ")} · {proposal.risk_level} risk
            </small>
            <p>{proposal.rationale}</p>
            <p className="va-copy">{proposal.body}</p>
            <button onClick={() => navigate(profile)}>Compare with profile</button>
            {proposal.kind === "constitution_patch" && (
              <label>
                Reason for changing identity
                <input value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
            )}
            <div className="va-actions">
              {["approved", "rejected"].map((status) => (
                <button
                  key={status}
                  className={status === "approved" ? "va-primary" : ""}
                  disabled={proposal.kind === "constitution_patch" && status === "approved" && !reason.trim()}
                  onClick={() =>
                    submit(
                      () =>
                        postJson("/api/identity-proposals/" + proposal.id + "/review", {
                          status,
                          constitutionChangeReason: reason,
                        }),
                      back,
                    )
                  }
                >
                  {status === "approved" ? "Approve change" : "Reject change"}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <p>{run?.error || p.summary}</p>
            {route && (
              <button className="va-primary" onClick={() => navigate(route)}>
                {p.statusLabel} <ArrowRight />
              </button>
            )}
          </>
        )}
        {a && board.recipes.some((r) => r.id === a.prompt_recipe_id && r.experience_scene_id) && (
          <div>
            <button onClick={() => navigate(profile + "/life")}>View experience in Life</button>
          </div>
        )}
        {runId && (!a || !!d) && (
          <div>
            <button onClick={() => navigate("/runs/" + runId)}>Production log</button>
          </div>
        )}
      </fieldset>
      {busy && <p role="status">{retaking ? "Generating another take…" : "Saving decision…"}</p>}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

function Copy({
  v,
  version,
  submit,
  setEditing,
}: {
  v: PlatformVariant;
  version?: string;
  submit: Submit;
  setEditing: (active: boolean) => void;
}) {
  const key = "va-edit-" + v.id;
  const saved = sessionStorage.getItem(key);
  const [value, setValue] = useState<PlatformVariant>(() => (saved ? JSON.parse(saved).value : v));
  const [base] = useState(() => (saved ? JSON.parse(saved).version : version));
  const change = (input: Partial<PlatformVariant>) => {
    const next = { ...value, ...input };
    setValue(next);
    sessionStorage.setItem(key, JSON.stringify({ value: next, version: base }));
  };
  const close = () => {
    sessionStorage.removeItem(key);
    setEditing(false);
  };
  return (
    <form
      className="va-fields"
      onSubmit={(e) => {
        e.preventDefault();
        submit(async () => {
          const {
            caption,
            hashtags,
            alt_text,
            disclosure_text,
            ai_generated_flag,
            paid_partnership_flag,
            brand_content_flag,
            notes,
            post_format,
          } = value;
          await patchJson("/api/platform-variants/" + v.id, {
            caption,
            hashtags,
            alt_text,
            disclosure_text,
            ai_generated_flag,
            paid_partnership_flag,
            brand_content_flag,
            notes,
            post_format,
            version: base,
          });
          close();
        });
      }}
    >
      {base !== version && (
        <p role="alert">A newer version is available. Copy your changes before discarding this edit.</p>
      )}
      {(
        [
          ["caption", "Caption"],
          ["disclosure_text", "Disclosure"],
          ["alt_text", "Alt text"],
          ["hashtags", "Hashtags"],
          ["post_format", "Format"],
          ["notes", "Notes"],
        ] as const
      ).map(([k, title]) => (
        <label key={k}>
          {title}
          <textarea
            rows={k === "caption" ? 4 : 2}
            required={k === "caption"}
            value={value[k] ?? ""}
            onChange={(e) => change({ [k]: e.target.value })}
          />
        </label>
      ))}
      {(
        [
          ["ai_generated_flag", "AI generated"],
          ["paid_partnership_flag", "Paid partnership"],
          ["brand_content_flag", "Brand content"],
        ] as const
      ).map(([k, title]) => (
        <label className="va-check" key={k}>
          <input
            type="checkbox"
            checked={!!value[k]}
            onChange={(e) => change({ [k]: Number(e.target.checked) })}
          />
          {title}
        </label>
      ))}
      <div className="va-actions">
        <button className="va-primary" disabled={base !== version || !value.caption.trim()}>
          Save changes
        </button>
        <button type="button" onClick={close}>
          Discard edit
        </button>
      </div>
    </form>
  );
}

function Post({ d, submit, back, blocked }: { d: Draft; submit: Submit; back: string; blocked: boolean }) {
  const variants = d.variants ?? [];
  const restored = variants.find((v) => sessionStorage.getItem("va-edit-" + v.id));
  const [editing, setEditing] = useState(!!restored);
  const [selected, setSelected] = useState(
    restored?.id || variants.find((v) => v.platform === "instagram")?.id || variants[0]?.id,
  );
  const [reason, setReason] = useState("");
  const v = variants.find((v) => v.id === selected) ?? variants[0];
  const api = "/api/drafts/" + d.id;
  const review = (status: string) =>
    submit(
      () => patchJson(api, { status, reason, version: d.updated_at }),
      status === "rejected" ? back : undefined,
    );
  const ready = d.status === "approved" || d.status === "exported";
  const needs = d.status === "needs_review";
  if (!v) return <p role="alert">No platform copy available.</p>;
  return (
    <>
      {d.voice_gate_status === "needs_human_review" && (
        <small>Voice review required · {variants.length} platform versions</small>
      )}
      {d.revisionNote && (
        <div className="va-note">
          <strong>Requested changes</strong>
          <p>{d.revisionNote}</p>
        </div>
      )}
      <div className="va-tabs">
        {variants.map((x) => (
          <button
            key={x.id}
            disabled={editing}
            aria-pressed={selected === x.id}
            onClick={() => setSelected(x.id)}
          >
            {x.platform}
          </button>
        ))}
      </div>
      {editing ? (
        <Copy v={v} version={d.updated_at} submit={submit} setEditing={setEditing} />
      ) : (
        <>
          <p className="va-copy">{v.caption}</p>
          {v.hashtags && <small>{v.hashtags}</small>}
          <div className="va-note">
            {v.disclosure_text || "No disclosure text"}
            <small>
              {[
                v.ai_generated_flag && "AI generated",
                v.paid_partnership_flag && "Paid partnership",
                v.brand_content_flag && "Brand content",
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </div>
          <details>
            <summary>Alt text and notes</summary>
            <p>{v.alt_text || "No alt text"}</p>
            <p>{v.notes}</p>
            <small>Voice · {d.voice_gate_status?.replaceAll("_", " ")}</small>
          </details>
          {needs && variants.length > 1 && (
            <details>
              <summary>All {variants.length} captions covered by approval</summary>
              {variants.map((x) => (
                <p key={x.id}>
                  <strong>{x.platform}</strong> {x.caption} {x.hashtags} {x.disclosure_text}
                </p>
              ))}
            </details>
          )}
          <div className="va-actions">
            <button onClick={() => setEditing(true)}>{ready ? "Edit and reopen review" : "Edit copy"}</button>
            {needs && !blocked && (
              <button className="va-primary" onClick={() => review("approved")}>
                {variants.length > 1 ? "Approve all " + variants.length + " versions" : "Approve post"}
              </button>
            )}
            {d.status === "changes_requested" && (
              <button className="va-primary" onClick={() => review("needs_review")}>
                Return to review
              </button>
            )}
            {!blocked && d.status === "approved" && (
              <button className="va-primary" onClick={() => submit(() => postJson(api + "/export", {}))}>
                Export to studio
              </button>
            )}
          </div>
          {!blocked && d.status === "exported" && (
            <>
              <small>Studio folder · {d.packages?.[0]?.export_path}</small>
              {d.asset_id && (
                <a href={shot(d.asset_id)} target="_blank" rel="noreferrer">
                  Open original image ↗
                </a>
              )}
              <form
                className="va-fields"
                onSubmit={(e) => {
                  e.preventDefault();
                  const values = new FormData(e.currentTarget);
                  const time = String(values.get("time"));
                  submit(
                    () =>
                      postJson(api + "/publish", {
                        platform: v.platform,
                        liveUrl: values.get("url") || null,
                        publishedAt: time ? new Date(time).toISOString() : null,
                        notes: values.get("notes"),
                      }),
                    "/calendar",
                  );
                }}
              >
                <strong>Log a published {v.platform} post</strong>
                <label>
                  Post URL
                  <input type="url" name="url" placeholder="https://…" />
                </label>
                <label>
                  Published at (local time, defaults to now)
                  <input type="datetime-local" name="time" />
                </label>
                <label>
                  Notes
                  <input name="notes" />
                </label>
                <button className="va-primary">Record live post</button>
              </form>
            </>
          )}
          <details>
            <summary>
              {needs ? "Request changes or reject" : ready ? "Request changes" : "Reject post"}
            </summary>
            <label>
              Reason
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <div className="va-actions">
              {(needs || ready) && (
                <button disabled={!reason.trim()} onClick={() => review("changes_requested")}>
                  Request changes
                </button>
              )}
              {!ready && (
                <button disabled={!reason.trim()} onClick={() => review("rejected")}>
                  Reject post
                </button>
              )}
            </div>
          </details>
        </>
      )}
    </>
  );
}

export function Publishing({ data, navigate }: View) {
  const board = data.board;
  if (!board) return <p>Loading publishing…</p>;
  const pending = decisions(data).filter((p) => p.type === "social_package");
  const live = livePosts(board);
  return (
    <section className="va-page">
      <header className="va-header">
        <h1>Publishing</h1>
        <button onClick={() => navigate("/library")}>
          Portfolio <ArrowRight />
        </button>
      </header>
      <div className="va-columns">
        <div>
          <h2>Unscheduled</h2>
          <div className="va-panel">
            {pending.map((p) => (
              <button key={p.id} className="va-row" onClick={() => navigate(decisionPath(p))}>
                {p.previewImageAssetId && <img src={shot(p.previewImageAssetId)} alt="" />}
                <div>
                  <strong>{p.title}</strong>
                  <small>{p.talentName}</small>
                </div>
                <span className="va-tag">{p.statusLabel}</span>
              </button>
            ))}
            {!pending.length && <div className="va-padding">No outstanding posts.</div>}
          </div>
        </div>
        <div className="va-side">
          <h2>Live posts</h2>
          {live.map((e) => {
            const d = board.drafts.find((x) => x.id === e.draft_id);
            return (
              <div key={e.id} className="va-row">
                {d?.asset_id && <img src={shot(d.asset_id)} alt="" />}
                <div>
                  <strong>
                    {nameOf(data, d?.character_id)} · {e.platform}
                  </strong>
                  <small>{when(e.published_at)}</small>
                  <div className="va-actions">
                    {e.live_url && /^https?:\/\//i.test(e.live_url) && (
                      <a href={e.live_url} target="_blank" rel="noreferrer">
                        Post ↗
                      </a>
                    )}
                    <button onClick={() => navigate("/insights?eventId=" + e.id)}>
                      Audience <ArrowRight />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {!live.length && <p>No live posts recorded.</p>}
        </div>
      </div>
    </section>
  );
}
