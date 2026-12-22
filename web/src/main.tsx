import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Cable,
  ExternalLink,
  ChevronDown,
  Clock,
  Layers,
  FolderOpen,
  LayoutDashboard,
  Search,
  List,
  Server,
  Settings,
  SlidersHorizontal,
  MountainSnow,
  Waves,
  Moon,
  Sun,
} from "lucide-react";
import "../../docs/design/landscape.js";
import "../../docs/design/optics.js";
import "../../docs/design/motion.js";
import "../../docs/design/popovers.js";
import "../../docs/design/alpine.css";
import "../../docs/design/motion.css";
import "../../docs/design/popovers.css";
import "./styles.css";
import { time } from "./model";
import { pages, t, i18n, statusText } from "./locale";
import { Glass, inspector, toggleGlass } from "./Glass";
import { LiveSetup, LiveRuns, useJobs } from "./LiveJobs";
import { HBasePanel } from "./HBasePanel";
import { Experiments, type ExperimentDraft } from "./Experiments";
import { LiveData, useBinding } from "./LiveData";
import { Client } from "./Client";
import { Connection, Feedback } from "./Connection";
import "./studio.css";
import { useLive } from "./live";
import { offline, useSettings } from "./settings";
import {
  Overview,
  Applications,
  Nodes,
  Queues,
  DetailView,
  type Actions,
  type Detail,
  type Filters,
} from "./Monitor";

import {
  TideBackdrop,
  TideContext,
  TideSurface,
  useTide,
  navKeys,
  paintNavGlass,
  GlassCredit,
} from "./Tide";
import { GlassLens } from "./vendor/liquid-glass/glass-lens";
import "./surface.css";
import "./tide.css";
import "./settings.css";
import "./glass-select.css";

// Old bookmarks may still carry a source selector. Keep the route and record IDs.
const initialUrl = new URL(location.href);
if (initialUrl.protocol !== "file:" && initialUrl.searchParams.has("source")) {
  initialUrl.searchParams.delete("source");
  history.replaceState(history.state, "", initialUrl);
}
const dialog = document.querySelector("dialog")!;
const icons = [LayoutDashboard, List, FolderOpen, Server, Settings].map(
  (Icon) => <Icon key={Icon.displayName} size={17} />,
);
const tuneIcon = <SlidersHorizontal size={18} />;
const moonIcon = <Moon size={19} />;
const sunIcon = <Sun size={19} />;
const layersIcon = <Layers size={15} />;
const chevronIcon = <ChevronDown size={14} />;
const sections = {
  overview: "Overview",
  applications: "Jobs",
  jobs: "Jobs",
  runs: "Jobs",
  experiments: "Jobs",
  data: "Data",
  nodes: "Resources",
  queues: "Resources",
  metrics: "Resources",
  settings: "Settings",
} as const;
type Route = keyof typeof sections;
const navTargets: Record<(typeof pages)[number], Route> = {
  Overview: "overview",
  Jobs: "applications",
  Data: "data",
  Resources: "nodes",
  Settings: "settings",
};
const jobTabs = [
  ["jobs", "Templates"],
  ["runs", "Run history"],
  ["experiments", "Experiments"],
  ["applications", "YARN apps"],
] as const;
const resourceTabs = [
  ["nodes", "Nodes"],
  ["queues", "Queues"],
  ["metrics", "HBase metrics"],
] as const;
function locationPage(): Route {
  const route = location.hash.slice(1);
  return Object.hasOwn(sections, route) ? (route as Route) : "overview";
}
const logo = (
  <svg width="41" height="40" viewBox="0 0 41 40" aria-hidden="true">
    <defs>
      <linearGradient id="wing" x2=".9" y2="1">
        <stop stopColor="#03c6ae" />
        <stop offset="1" stopColor="#00518f" />
      </linearGradient>
    </defs>
    <path
      fill="url(#wing)"
      d="M2 17 36 3q4-1 2 3L22 36q-2 3-3-1l-3-10L32 9 12 22 3 20Q-1 19 2 17Z"
    />
    <path d="m16 25 3 10 3-12L32 9Z" fill="#054d68" />
  </svg>
);

function Dashboard() {
  const [page, setPage] = useState(locationPage);
  const [entry, setEntry] = useState("");
  const [dark, setDark] = useState(false);
  const tide = useTide(page === "settings");
  const tideShell = tide.enabled || page === "settings";
  useEffect(() => {
    if (page === "settings" && tide.enabled) optics.preloadWallpaper();
  }, [page, tide.enabled]);
  const appearance = useMemo(
    () => ({ enabled: tide.enabled, native: tide.native, dark }),
    [tide.enabled, tide.native, dark],
  );
  const [en, setEn] = useState(false);
  // Sampling and navigation do not change the inspector's eleven controls.
  const glassPanel = useMemo(
    () => createPortal(<Glass tide={tide.enabled} />, inspector),
    [en, tide.enabled],
  );
  const config = useSettings(({ language, theme }) => {
    void i18n.changeLanguage(language);
    setEn(language === "en");
    setDark(theme === "dark");
    document.body.classList.toggle("night", theme === "dark");
  });
  const loading = config.loading || config.loadFailed;
  const [span, setSpan] = useState(30);
  const [filters, setFilters] = useState<Filters>({});
  const [panel, setPanel] = useState<{ detail: Detail; stamp: string } | null>(
    null,
  );
  const reading = useLive(config, page === "settings");
  const { status, sample: s } = reading;
  const profile = config.profile;
  const identity = s?.clusterId ?? null;
  useEffect(() => {
    setFilters({});
    setPanel(null);
    if (dialog.open) dialog.close();
  }, [identity, profile?.id]);
  const { binding, setBinding, checking, clientError, retryClient } =
    useBinding(profile?.id);
  const [setupClient, setSetupClient] = useState(false);
  const scope = JSON.stringify([profile?.id, binding?.checked]);
  const work = useJobs(scope);
  const [experimentDraft, setExperimentDraft] = useState<ExperimentDraft>();
  const lastTab = useRef<Partial<Record<(typeof pages)[number], Route>>>({});
  const experimentLocation = useRef<URLSearchParams | null>(null);
  useEffect(() => {
    setExperimentDraft(undefined);
    lastTab.current = {};
    experimentLocation.current = null;
  }, [scope]);
  const section = sections[page];
  useEffect(() => {
    if (binding) lastTab.current[section] = page;
  }, [scope, section, page]);
  const workPage =
    page === "jobs" ||
    page === "data" ||
    page === "runs" ||
    page === "metrics" ||
    page === "experiments";
  const tabs =
    section === "Resources"
      ? resourceTabs.filter(([id]) => id !== "metrics" || binding)
      : section === "Jobs" && binding
        ? jobTabs
        : [];
  const title = t(section === "Overview" ? "Cluster overview" : section);
  const clientChanged = !!(
    identity &&
    binding &&
    identity !== binding.cluster &&
    !reading.message &&
    !reading.changed
  );
  function pageSource() {
    if (page === "settings") return en ? "Connection settings" : "连接配置";
    if (workPage) {
      if (checking) return t("Loading");
      if (clientError) return en ? "Client unavailable" : "客户端读取失败";
      if (!binding) return en ? "Monitoring only" : "仅监控";
      switch (page) {
        case "runs":
          return en ? "YarnPilot run history" : "YarnPilot 运行记录";
        case "experiments":
          return en ? "YarnPilot experiments" : "YarnPilot 实验记录";
        case "data":
          return en ? "HDFS workspace" : "HDFS 工作目录";
        case "jobs":
          return en ? "Job submission" : "作业提交";
        case "metrics":
          return en ? "HBase archive" : "HBase 归档";
      }
    }
    if (reading.message) {
      if (s) return en ? "Last snapshot" : "上次采样";
      return en ? "No sample" : "暂无采样";
    }
    return s ? t("Live data") : t("Loading");
  }
  const sourceLabel = pageSource();
  const hasDetails = page !== "settings" && profile && !reading.changed;
  const clock = profile && page !== "settings" && !workPage && (
    <div className="timestamp">
      {s && tide.enabled && page === "overview" ? (
        <>
          <time dateTime={s.sampledAt}>{time(s.sampledAt)}</time>{" "}
          <small>{t("Last sample")} · UTC+8</small>
        </>
      ) : (
        <>
          <Clock size={15} />
          {s
            ? t("Last sample") + " " + time(s.sampledAt) + " UTC+8"
            : t("No sample")}
        </>
      )}
    </div>
  );
  useLayoutEffect(() => {
    document.body.classList.toggle("tide-shell", tideShell);
    document.title = "YarnPilot · " + title;
    document.documentElement.lang = en ? "en" : "zh-CN";
    document.body.classList.toggle("night", dark);
    motion.sync();
    optics.schedule();
  }, [title, page, status, dark, en, binding, tide.native, tide.enabled]);
  useEffect(() => {
    const dismiss = (e: Event) => {
      const menu = document.querySelector<HTMLDetailsElement>(
        ".source-details[open]",
      );
      if (!menu) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        menu.querySelector("summary")?.focus({ preventScroll: true });
      } else if (menu.contains(e.target as Node)) return;
      menu.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, []);
  function toggleAppearanceMode() {
    config.persist({
      language: en ? "en" : "zh",
      theme: dark ? "light" : "dark",
    });
    setDark(!dark);
  }
  function language() {
    config.persist({
      language: en ? "zh" : "en",
      theme: dark ? "dark" : "light",
    });
    void i18n.changeLanguage(en ? "zh" : "en");
    setEn(!en);
  }
  // Commit the selection immediately. The incoming content animates without
  // asking the browser to capture or retain a bitmap of the entire old page.
  function switchTab(next: Route) {
    if (next === page) return;
    const order = (route: Route) =>
      sections[next] === section
        ? tabs.findIndex(([key]) => key === route)
        : pages.indexOf(sections[route]);
    navigate(next, {}, true, order(next) < order(page) ? "left" : "right");
  }
  function navigate(
    next: Route,
    initial: Filters = {},
    push = true,
    direction = "",
    evidence?: URL,
  ) {
    if (next !== "settings") setSetupClient(false);
    setEntry(direction);
    if (dialog.open) dialog.close();
    if (popovers.isOpen(inspector)) popovers.close(inspector);
    if (push) {
      const url = new URL(location.href);
      if (page === "experiments")
        experimentLocation.current = new URLSearchParams(url.search);
      if (next !== "runs") url.searchParams.delete("run");
      if (next !== "metrics") url.searchParams.delete("archive");
      for (const key of ["experiment", "view", "optimization"]) {
        const saved =
          next === "experiments" && experimentLocation.current?.get(key);
        if (saved) url.searchParams.set(key, saved);
        else url.searchParams.delete(key);
      }
      url.hash = next;
      if (evidence) {
        if (next === "runs") work.select(evidence.searchParams.get("run")!);
        history.pushState({ fromExperiment: true }, "", evidence);
      } else history.pushState(initial, "", url);
    } else if (next === "runs") {
      work.select(new URLSearchParams(location.search).get("run") ?? "");
    }
    const source =
      document.querySelector<HTMLDetailsElement>(".source-details");
    if (source) source.open = false;
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    setPage(next);
    setFilters(initial);
  }
  // Keep normal links for sharing, opening a new tab and browser navigation.
  function followEvidence(event: React.MouseEvent) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      !(event.target instanceof Element)
    )
      return;
    const link = event.target.closest("a");
    if (!link || link.target || link.hasAttribute("download")) return;
    const url = new URL(link.href);
    if (url.origin !== location.origin || url.pathname !== location.pathname)
      return;
    const next =
      url.hash === "#runs" && url.searchParams.get("run")
        ? "runs"
        : url.hash === "#metrics" && url.searchParams.get("archive")
          ? "metrics"
          : null;
    if (!next) return;
    event.preventDefault();
    navigate(next, {}, true, next === "runs" ? "left" : "right", url);
  }
  useEffect(() => {
    const back = () => navigate(locationPage(), history.state ?? {}, false);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const open: Actions["open"] = (trigger, detail) => {
    if (!s) return;
    flushSync(() => setPanel({ detail, stamp: s.sampledAt }));
    popovers.open(dialog, trigger);
  };
  const recover = reading.changed ? (
    <button className="primary" onClick={() => location.reload()}>
      {t("Reload")}
    </button>
  ) : (
    <button className="primary" onClick={() => navigate("settings")}>
      {t("Go to settings")}
    </button>
  );
  const clientAction = clientError ? (
    <button className="soft" onClick={retryClient}>
      {en ? "Retry client" : "重新读取客户端"}
    </button>
  ) : (
    <button
      className="soft"
      onClick={() => {
        setSetupClient(true);
        navigate("settings");
      }}
    >
      {en ? "Set up job client" : "配置作业客户端"} <ArrowRight size={15} />
    </button>
  );
  function content() {
    if (page === "settings")
      return (
        <div className="settings-grid" data-css-glass="">
          <Connection config={config}>
            {profile && (
              <a className="more source-link" href="#overview">
                {t("Open live monitoring")}
                <ArrowRight size={14} />
              </a>
            )}
          </Connection>
          {profile &&
            !checking &&
            !config.dirty &&
            (clientError ? (
              <section className="panel studio">
                <p role="alert">{clientError}</p>
                {clientAction}
              </section>
            ) : (
              <Client
                key={profile.id}
                url={profile.url}
                setup={setupClient}
                active={binding}
                check={config.check}
                onSaved={setBinding}
              />
            ))}
          <section className="panel config preferences" data-glass=".54">
            <h2>{t("Appearance")}</h2>
            <div className="row">
              {t("Theme")}
              <div
                className="workspace-switch"
                role="group"
                aria-label={t("Theme")}
              >
                <button
                  aria-pressed={tide.selected}
                  onClick={() => tide.choose(true)}
                >
                  <Waves size={16} aria-hidden="true" />
                  {t("Tide")}
                </button>
                <button
                  aria-pressed={!tide.selected}
                  onClick={() => tide.choose(false)}
                >
                  <MountainSnow size={16} aria-hidden="true" />
                  {t("Alpine")}
                </button>
              </div>
            </div>
            <div className="row">
              {t("Appearance mode")}
              <button disabled={loading} onClick={toggleAppearanceMode}>
                {dark ? t("Light mode") : t("Dark mode")}
                {dark ? <Sun size={17} /> : <Moon size={17} />}
              </button>
            </div>
            <div className="row">
              {t("Language")}
              <button disabled={loading} onClick={language}>
                {en ? "English → 中文" : "中文 → English"}
              </button>
            </div>
            <div className="row">
              {t("Liquid Glass")}
              <button
                aria-controls="inspector"
                onClick={(e) => toggleGlass(e.currentTarget)}
              >
                {t("Adjust settings")}
                <SlidersHorizontal size={17} />
              </button>
            </div>
            <GlassCredit />
            {!offline && (
              <p className="description" role="status">
                {config.loading
                  ? t("Reading settings…")
                  : config.saving
                    ? t("Saving…")
                    : config.failedPrefs || config.loadFailed
                      ? t("Unsaved")
                      : t("Saved locally")}
              </p>
            )}
          </section>
        </div>
      );
    if (config.loadFailed) return null;
    if (config.loading || (workPage ? checking : status === "loading"))
      return (
        <div className="skeleton" role="status" aria-label={t("Loading")}>
          <div />
          <div />
          <div />
        </div>
      );
    if (!profile)
      return (
        <section className="panel connection-start" data-glass=".56">
          <span className="connect-mark">
            <Cable size={26} />
          </span>
          <h2>{offline ? t("Start YarnPilot") : t("Connect a cluster")}</h2>
          <p>
            {offline
              ? t(
                  "Start the local service and open the address shown in the terminal.",
                )
              : t(
                  "Save the ResourceManager URL in Settings to monitor your cluster.",
                )}
          </p>
          {!offline && (
            <button className="primary" onClick={() => navigate("settings")}>
              {t("Configure connection")} <ArrowRight size={16} />
            </button>
          )}
        </section>
      );
    if (workPage) {
      if (binding) {
        const props = { binding, work, go: navigate };
        if (page === "data")
          return (
            <LiveData
              binding={binding}
              start={(template, input) => {
                work.choose(template, input);
                navigate("jobs");
              }}
            />
          );
        if (page === "jobs") return <LiveSetup {...props} />;
        if (page === "metrics")
          return <HBasePanel key={binding.checked} binding={binding} />;
        if (page === "experiments")
          return (
            <Experiments
              key={binding.checked}
              binding={binding}
              draft={experimentDraft}
              onDraft={setExperimentDraft}
            />
          );
        return <LiveRuns {...props} observedCluster={identity} />;
      }
      return (
        <section className="panel studio empty" data-glass=".56">
          <h2>
            {clientError
              ? en
                ? "Could not read client"
                : "读取客户端失败"
              : t("Job client required")}
          </h2>
          <p>
            {clientError ||
              t(
                "This connection is read-only. Enable the job client in Settings.",
              )}
          </p>
          {reading.changed ? recover : clientAction}
        </section>
      );
    }
    if (!s)
      return (
        <section data-glass=".6" className="panel empty" role="alert">
          <h2>{t("Cluster unavailable")}</h2>
          <p>
            {t(
              reading.message ??
                "Check the ResourceManager address and network.",
            )}
          </p>
          {!reading.changed && (
            <p>{t("No new samples. Retrying every 5 seconds.")}</p>
          )}
          {recover}
        </section>
      );
    const props = { s, go: navigate, open };
    switch (page) {
      case "applications":
        return (
          <>
            {!binding && !checking && (
              <div className="panel studio job-access">
                <span>
                  {clientError ||
                    (en
                      ? "Monitoring only. Set up a client to upload files, submit jobs and run experiments."
                      : "当前仅监控。配置作业客户端后可上传文件、提交作业和做实验。")}
                </span>
                {clientAction}
              </div>
            )}
            <Applications {...props} filter={filters} set={setFilters} />
          </>
        );
      case "nodes":
        return <Nodes {...props} />;
      case "queues":
        return <Queues {...props} />;
      default:
        return (
          <Overview {...props} span={span} setSpan={setSpan} dark={dark} />
        );
    }
  }
  return (
    <TideContext.Provider value={appearance}>
      {tide.backdrop && <TideBackdrop dark={dark} />}
      <header>
        <div className="brand">
          {tideShell ? (
            <svg
              viewBox="0 0 36 36"
              fill="currentColor"
              width="35"
              height="35"
              aria-hidden="true"
            >
              <path d="M1 4h8q2 0 3 2l6 10-5 9z" />
              <path d="M15 31 27 6q1-2 3-2h6L21 32q-1 1-2 1h-5z" />
              <path opacity=".55" d="M15 4h9l-4.5 9z" />
            </svg>
          ) : (
            logo
          )}
          YarnPilot
        </div>
        <nav
          key={tide.native ? "travel" : "spring"}
          data-travel={tide.native ? "" : undefined}
          data-glass=".05"
          data-lens=""
          onKeyDown={tide.native ? navKeys : undefined}
        >
          {tide.native && (
            <GlassLens
              value={section}
              orientation="horizontal"
              paintTrack={paintNavGlass}
            />
          )}
          <TideSurface kind="navigation" />
          {pages.map((name, i) => {
            return (
              <button
                key={i}
                aria-current={section === name ? "page" : "false"}
                onClick={() => {
                  const target =
                    (binding && lastTab.current[name]) ??
                    (name === "Jobs" && binding ? "jobs" : navTargets[name]);
                  switchTab(section === name ? page : target);
                }}
              >
                {tide.native && section === name && (
                  <span aria-hidden="true" data-glass-highlight="" />
                )}
                {icons[i]}
                <span>{t(name)}</span>
              </button>
            );
          })}
        </nav>
        <div className="actions" data-glass=".08" data-lens="">
          <TideSurface kind="tool" />
          {tideShell && s && (
            <button
              className="quick-search"
              title={t("Search YARN applications")}
              aria-label={t("Search YARN applications")}
              onClick={() => {
                navigate("applications");
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLInputElement>(".find input")
                    ?.focus(),
                );
              }}
            >
              <Search size={18} />
            </button>
          )}
          <div className="appearance">
            <button
              aria-label={t("Switch appearance mode")}
              title={dark ? t("Light mode") : t("Dark mode")}
              disabled={loading}
              onClick={toggleAppearanceMode}
            >
              {dark ? sunIcon : moonIcon}
            </button>
            <button
              aria-label={en ? "中文" : "English"}
              title={en ? "中文" : "English"}
              disabled={loading}
              onClick={language}
            >
              {en ? "中" : "EN"}
            </button>
          </div>
          <button
            id="tune"
            className="tune"
            aria-label={t("Glass")}
            title={t("Glass")}
            aria-controls="inspector"
            onClick={(e) => toggleGlass(e.currentTarget)}
          >
            {tuneIcon}
          </button>
        </div>
      </header>
      <main data-page={page}>
        <div className="heading">
          <div className="heading-copy" key={page} data-enter={entry}>
            <div className="headline">
              <h1>{title}</h1>
              {binding &&
                !clientChanged &&
                (page === "jobs" || page === "data") && (
                  <span className="badge green">
                    {en ? "Client" : "当前客户端"} ·{" "}
                    {binding.target.mode === "ssh"
                      ? "SSH"
                      : en
                        ? "Local"
                        : "本地"}{" "}
                    · {binding.actor}
                  </span>
                )}
              {profile && page !== "settings" && !workPage && (
                <span
                  className={
                    "badge " +
                    (status === "online"
                      ? "green"
                      : status === "offline"
                        ? "red"
                        : status === "stale"
                          ? "amber"
                          : "blue")
                  }
                >
                  {t(statusText[status])}
                </span>
              )}
            </div>
            <div className="cluster">
              {hasDetails ? (
                <details className="source-details">
                  <summary title={t("Cluster details")}>
                    {layersIcon}
                    {profile.name} · {sourceLabel}
                    {chevronIcon}
                  </summary>
                  <div className="live-meta">
                    {identity && <code>Cluster ID · {identity}</code>}
                    {s && !workPage && (
                      <span>
                        {t("Missing or inapplicable values appear as —.")}
                      </span>
                    )}
                    <a
                      href={profile.url + "/cluster/cluster"}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t("Open YARN")} <ExternalLink size={14} />
                    </a>
                  </div>
                </details>
              ) : (
                <>
                  {layersIcon}
                  {profile && !reading.changed
                    ? profile.name + " · " + sourceLabel
                    : config.loading
                      ? t("Reading settings…")
                      : offline || config.loadFailed
                        ? t("Service unavailable")
                        : reading.changed
                          ? t("Reload")
                          : t("Not connected")}
                </>
              )}
              {tabs.length > 0 && clock}
            </div>
          </div>
          {tabs.length > 0 ? (
            <div
              className="segments sub-pages"
              data-glass=".1"
              data-lens=""
              role="group"
              aria-label={title}
            >
              <TideSurface kind="tool" />
              {tabs.map(([id, label]) => (
                <button
                  key={id}
                  aria-pressed={page === id}
                  onClick={() => switchTab(id)}
                >
                  {t(label)}
                </button>
              ))}
            </div>
          ) : (
            clock
          )}
        </div>
        <Feedback config={config} />
        {page !== "settings" && !workPage && s && reading.message && (
          <div role="alert" className="warning row">
            <span>
              {status === "stale"
                ? t("Three missed samples. Showing the last valid snapshot.")
                : t("Sampling interrupted") +
                  " · " +
                  reading.failures +
                  "/3"}{" "}
              {t(reading.message)}
            </span>
            {recover}
          </div>
        )}
        {workPage && clientChanged && (
          <div role="alert" className="warning row">
            <span>
              {en
                ? "The ResourceManager cluster ID has changed. Verify the job client before submitting new work. Saved records are still available."
                : "ResourceManager 的集群 ID 已变化。提交新作业前，请重新检查并启用作业客户端。已保存的记录仍可查看。"}
            </span>
            {clientAction}
          </div>
        )}
        {workPage &&
          (reading.changed || (binding && !checking && reading.message)) && (
            <div role="alert" className="warning row">
              <span>
                {reading.changed
                  ? t("The connection changed. Reload to continue.")
                  : en
                    ? "YARN monitoring unavailable. Saved records remain readable."
                    : "YARN 监控暂不可用，仍可查看本机保存的记录。"}
              </span>
              {recover}
            </div>
          )}
        <div
          className="view-content"
          key={page}
          data-enter={entry}
          onClick={page === "experiments" ? followEvidence : undefined}
        >
          {(page === "runs" || page === "metrics") &&
            history.state?.fromExperiment && (
              <button
                className="soft evidence-back"
                onClick={() => history.back()}
              >
                {en ? "← Back to experiment" : "← 返回实验"}
              </button>
            )}
          {content()}
        </div>
      </main>
      {glassPanel}
      {createPortal(
        panel && (
          <DetailView
            {...panel}
            clusterId={identity}
            go={navigate}
            close={() => popovers.close(dialog)}
          />
        ),
        dialog,
      )}
    </TideContext.Provider>
  );
}
flushSync(() =>
  createRoot(document.getElementById("workspace")!).render(<Dashboard />),
);
