import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarBlank,
  CaretRight,
  ChartLine,
  CheckSquare,
  Gear,
  Image,
  List,
  MagnifyingGlass,
  Moon,
  Plus,
  Question,
  Sun,
  Users,
  X,
  Stack,
  ClipboardText,
  Clock,
  WarningCircle,
} from "@phosphor-icons/react";
import { workModeActive, displayModelName, runTypeLabel } from "./App";
import {
  groupBookings,
  briefTitle,
  blockedShot,
  briefPath,
  decisions,
  decisionPath,
  portrait,
  shot,
  when,
  nameOf,
  short,
  type View,
} from "./board";
const menu = [
  ["command", "Today", "/", CalendarBlank],
  ["talent", "Talent", "/talent", Users],
  ["bookings", "Bookings", "/prompt-studio", ClipboardText],
  ["library", "Portfolio", "/library", Image],
  ["review", "Review", "/review", CheckSquare],
  ["calendar", "Publishing", "/calendar", ArrowUpRight],
  ["insights", "Audience", "/insights", ChartLine],
  ["settings", "Studio Ops", "/settings", Gear],
  ["help", "Help", "/help", Question],
] as const;
export function AgencyShell({
  data,
  path,
  navigate,
  children,
  error,
}: View & { path: string; children: ReactNode; error: string | null }) {
  const [open, setOpen] = useState(false),
    [q, setQ] = useState("");
  const [dark, setDark] = useState(() => localStorage.getItem("va-theme") === "dark");
  const dialog = useRef<HTMLDialogElement>(null);
  const rail = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (!rail.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);
  const count = decisions(data).length;
  const search = () => {
    setOpen(false);
    setQ("");
    dialog.current?.showModal();
    dialog.current?.querySelector("input")?.focus();
  };
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("va-theme", dark ? "dark" : "light");
  }, [dark]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        search();
      }
      if (e.key === "Escape" && menuButton.current?.getAttribute("aria-expanded") === "true") {
        setOpen(false);
        menuButton.current.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => setOpen(false), [path]);
  const go = (url: string) => {
    setOpen(false);
    dialog.current?.close();
    navigate(url);
  };
  const links = (items: ReadonlyArray<(typeof menu)[number]>) =>
    items.map(([id, label, url, Icon]) => {
      const current = workModeActive(path, id) || (id === "talent" && path === "/create");
      return (
        <a
          key={id}
          href={url}
          aria-current={current ? "page" : undefined}
          onClick={(e) => {
            if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
              e.preventDefault();
              go(url);
            }
          }}
        >
          <Icon size={19} weight={current ? "bold" : "regular"} />
          {label}
          {id === "review" && !!count && <b>{count}</b>}
        </a>
      );
    });
  const results = [
    ...menu.map(([, title, url]) => ({ title, url, group: "Workspace" })),
    { title: "Add talent", url: "/create", group: "Talent" },
    { title: "Production logs", url: "/runs", group: "Studio Ops" },
    ...data.characters.flatMap((c) => [
      { title: displayModelName(c.name), url: "/characters/" + c.id, group: "Profile" },
      { title: displayModelName(c.name) + " · Life", url: "/characters/" + c.id + "/life", group: "Life" },
    ]),
    ...decisions(data).map((p) => ({
      title: p.talentName + " · " + p.title,
      url: decisionPath(p),
      group: "Review",
    })),
    ...(data.board?.briefs ?? []).map((b) => ({
      title: nameOf(data, b.character_id) + " · " + short(b.visual_direction || b.goal, 55),
      url: briefPath(data.board!, b),
      group: "Booking",
    })),
  ].filter((r) => (r.title + " " + r.group).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="va-shell">
      <a href="#workspace" className="skip-link">
        Skip to workspace
      </a>
      <aside ref={rail} className={"va-rail" + (open ? " expanded" : "")}>
        <div className="va-brandline">
          <a
            href="/"
            className="brand"
            onClick={(e) => {
              e.preventDefault();
              go("/");
            }}
            aria-label="Virtual Agency Studio home"
          >
            <div className="brand-mark" aria-hidden="true" />
            <div className="brand-copy">
              <strong>Virtual Agency Studio</strong>
              <span>Virtual talent agency</span>
            </div>
          </a>
          <button aria-label="Search" onClick={search}>
            <MagnifyingGlass size={21} />
          </button>
          <button ref={menuButton} aria-controls="agency-menu" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <X size={22} /> : <List size={22} />}
          </button>
        </div>
        <div id="agency-menu" className="va-menu">
          <button className="va-search" onClick={search}>
            <MagnifyingGlass size={17} />
            Search<kbd>⌘ K</kbd>
          </button>
          <nav aria-label="Workspace">
            <p>Workspace</p>
            {links(menu.slice(0, 4))}
            <p>My work</p>
            {links(menu.slice(4, 7))}
          </nav>
          <footer>
            <nav aria-label="Studio">{links(menu.slice(7))}</nav>
            <div className="va-user">
              <span>VA</span>
              <div>
                Director<small>Virtual Agency Studio</small>
              </div>
              <button aria-label={dark ? "Light mode" : "Dark mode"} onClick={() => setDark(!dark)}>
                {dark ? <Sun size={20} /> : <Moon size={20} />}
              </button>
            </div>
          </footer>
        </div>
      </aside>
      <main className="workspace" id="workspace" tabIndex={-1}>
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        {children}
      </main>
      <nav className="va-dock" aria-label="Quick links">
        {links([menu[0], menu[4], menu[2], menu[1]])}
      </nav>
      <dialog
        ref={dialog}
        className="va-dialog"
        aria-label="Search agency"
        onKeyDown={event => {
          if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
          const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("input, .va-row")];
          const current = rows.indexOf(document.activeElement as HTMLElement);
          if (current < 0) return;
          event.preventDefault();
          rows[(current + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length].focus();
        }}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
      >
        <div className="va-toolbar">
          <MagnifyingGlass size={20} />
          <input
            aria-label="Search agency"
            placeholder="Search talent, bookings and reviews"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results[0]) go(results[0].url);
            }}
          />
          <button aria-label="Close" onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
        </div>
        <div>
          {results.map((r) => (
            <button key={r.url} className="va-row" onClick={() => go(r.url)}>
              <strong>{r.title}</strong>
              <small>{r.group}</small>
            </button>
          ))}
          {!results.length && <p>No matches</p>}
        </div>
      </dialog>
    </div>
  );
}

export function Today({ data, navigate, loading }: View & { loading: boolean; error: string | null }) {
  const [tab, setTab] = useState(0);
  const board = data.board;
  if (!board) return <p role="status">{loading ? "Loading…" : "Agency unavailable"}</p>;
  const queue = decisions(data),
    first = queue[0];
  const running = data.runs.filter((r) => ["queued", "running", "waiting_for_provider"].includes(r.status));
  const failed = data.runs.filter((r) => r.status === "failed");
  const pending = queue.map((p) => ({
    id: p.id,
    title: p.title,
    detail: [p.talentName, when(p.createdAt)].filter(Boolean).join(" · "),
    state: p.statusLabel,
    url: decisionPath(p),
    image: p.previewImageAssetId ? shot(p.previewImageAssetId) : portrait(data, p.talentId),
  }));
  const active = running.map((r) => ({
    id: r.id,
    title: runTypeLabel(r.type),
    detail: nameOf(data, r.character_id) + " · " + when(r.created_at),
    state: "In production",
    url: "/runs/" + r.id,
    image: portrait(data, r.character_id),
  }));
  const rows = [pending, active, [...pending, ...active]][tab];
  const newJob = data.characters.length ? "/prompt-studio?new=1" : "/create";
  const head = pending[0],
    talent = first?.talentName;
  const nextPost = board.drafts.find((d) => d.id === first?.technicalSource.draftId);
  const issue = nextPost ? blockedShot(nextPost, board) : "";
  const call = issue
    ? "Review post"
    : first?.type === "social_package"
      ? first.statusLabel
      : first?.type === "portfolio_candidate"
        ? "Review shot"
        : first?.type === "career_direction"
          ? "Review change"
          : first?.statusLabel;
  const story = board.stories.find((s) => s.status === "active");
  return (
    <section className="va-page">
      <header className="va-header">
        <h1>Today</h1>
        <span>{new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}</span>
        <button className="va-primary" onClick={() => navigate(newJob)}>
          <Plus size={17} />
          {data.characters.length ? "New booking" : "Add talent"}
        </button>
      </header>
      <div className="va-briefing">
        {head?.image && <img alt="" src={head.image} />}
        <div>
          <h2>
            {first
              ? first.type === "social_package"
                ? "Post for " + talent
                : first.type === "portfolio_candidate"
                  ? "Shots for " + talent
                  : first.title
              : running.length
                ? "Production in progress"
                : "Reviews are clear"}
          </h2>
          <p>
            {queue.length
              ? `${queue.length} ${queue.length === 1 ? "item needs" : "items need"} your attention.`
              : story
                ? story.title
                : "No pending decisions."}
          </p>
        </div>
        <div className="va-next">
          <small>{head ? (issue ? "Blocked" : "Up next") : story ? "Current story" : "Workspace"}</small>
          <strong>{issue || (head?.title ?? story?.title ?? "Creative work")}</strong>
          <button
            onClick={() => navigate(head?.url ?? (story ? "/characters/" + story.character_id + "/life" : newJob))}
          >
            {call ?? (story ? "Open Life" : data.characters.length ? "New booking" : "Add talent")}{" "}
            <ArrowRight size={17} />
          </button>
        </div>
      </div>
      <div className="va-columns">
        <div>
          <div className="va-section">
            <h2>Review</h2>
            <button onClick={() => navigate("/review")}>
              View all <ArrowRight />
            </button>
          </div>
          <div className="va-panel">
            <div className="va-tabs">
              {["Needs you", "In production", "All"].map((t, i) => (
                <button key={t} aria-pressed={tab === i} onClick={() => setTab(i)}>
                  {t}
                  <span>{[pending.length, active.length, pending.length + active.length][i]}</span>
                </button>
              ))}
            </div>
            {rows.slice(0, 8).map((row) => (
              <button className="va-row" key={row.id} onClick={() => navigate(row.url)}>
                {row.image ? <img src={row.image} alt="" loading="lazy" /> : <Stack size={23} />}
                <div>
                  <strong>{row.title}</strong>
                  <small>{row.detail}</small>
                </div>
                <span className="va-tag">{row.state}</span>
              </button>
            ))}
            {!rows.length && (
              <div className="va-padding">{tab === 1 ? "No jobs in production." : "No work waiting."}</div>
            )}
            {rows.length > 8 && (
              <button className="va-row" onClick={() => navigate(tab === 1 ? "/runs?status=active" : "/review")}>
                View queue <ArrowRight />
              </button>
            )}
          </div>
        </div>
        <div className="va-side">
          <div className="va-section">
            <h2>Bookings</h2>
            <button onClick={() => navigate("/prompt-studio")}>
              View all <ArrowRight />
            </button>
          </div>
          {groupBookings(board)
            .slice(0, 3)
            .map(([b, ...older]) => (
              <button className="va-row" key={b.id} onClick={() => navigate(briefPath(board, b))}>
                <div>
                  <strong>{nameOf(data, b.character_id)}</strong>
                  <small>
                    {short(briefTitle(b), 48)}
                    {older.length > 0 ? ` · ${older.length + 1} versions` : ""}
                  </small>
                </div>
                <CaretRight />
              </button>
            ))}
          {!board.briefs.length && <p>No bookings yet.</p>}
          <div className="va-section">
            <h2>Life</h2>
          </div>
          {data.characters.slice(0, 4).map((c) => (
            <button key={c.id} className="va-row" onClick={() => navigate("/characters/" + c.id + "/life")}>
              {portrait(data, c.id) && <img src={portrait(data, c.id)!} alt="" />}
              <div>
                <strong>{displayModelName(c.name)}</strong>
                <small>
                  {board.stories.find((s) => s.status === "active" && s.character_id === c.id)?.title ??
                    "Open timeline"}
                </small>
              </div>
              <CaretRight />
            </button>
          ))}
          {!data.characters.length && (
            <button className="va-row" onClick={() => navigate("/create")}>
              Add talent <ArrowRight />
            </button>
          )}
          <div className="va-section">
            <h2>Production</h2>
          </div>
          <button className="va-row" onClick={() => navigate("/runs")}>
            <Clock />
            Production history <CaretRight />
          </button>
          {!!failed.length && (
            <button className="va-row" onClick={() => navigate("/runs?status=failed")}>
              <WarningCircle />
              {failed.length} failed {failed.length === 1 ? "job" : "jobs"}
              <CaretRight />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
