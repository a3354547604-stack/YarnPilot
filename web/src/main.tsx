import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  ExternalLink,
  ChevronDown,
  Clock,
  Layers,
  FolderOpen,
  LayoutDashboard,
  List,
  Server,
  Settings,
  SlidersHorizontal,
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
import { scenarios, selectScenario, tick, time, type Scenario } from "./model";
import { pages, t, i18n, scenariosText } from "./locale";
import { Glass, inspector, toggleGlass } from "./Glass";
import { LiveSetup, LiveRuns, useJobs } from "./LiveJobs";
import { HBasePanel } from "./HBasePanel";
import { Experiments } from "./Experiments";
import { LiveData, useBinding } from "./LiveData";
import { Client } from "./Client";
import { Connection, Feedback } from "./Connection";
import { useStudio, DataStudio, Setup, Runs } from "./Studio";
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

import "./surface.css";

const live =
  !offline && new URLSearchParams(location.search).get("source") === "live";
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
  Jobs: live ? "applications" : "jobs",
  Data: "data",
  Resources: "nodes",
  Settings: "settings",
};
const jobTabs = [
  ["jobs", "Templates"],
  ["runs", "My jobs"],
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
  const [en, setEn] = useState(false);
  // Sampling and navigation do not change the inspector's eleven controls.
  const glassPanel = useMemo(() => createPortal(<Glass />, inspector), [en]);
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
  const [monitor, setMonitor] = useState(() => selectScenario("online"));
  const reading = useLive(live, config);
  const { scenario, sample: s } = live ? reading : monitor;
  const profile = config.profile;
  const clusterName = live ? (profile?.name ?? "YARN") : "lab-hadoop";
  const sourceSwitch = !offline && (live || profile) && (
    <a
      className="more source-link"
      href={live ? "?source=mock#overview" : "?source=live#overview"}
    >
      {live ? t("Switch to mock") : t("Open live monitoring")}
      <ArrowRight size={14} />
    </a>
  );
  const identity = s?.source === "live" ? s.clusterId : null;
  useEffect(() => {
    if (live) {
      setFilters({});
      setPanel(null);
      if (dialog.open) dialog.close();
    }
  }, [identity]);
  const studio = useStudio();
  const { binding, setBinding } = useBinding(live ? profile?.id : undefined);
  const work = useJobs();
  const section = sections[page];
  const studioPage =
    page === "jobs" ||
    page === "data" ||
    page === "runs" ||
    page === "metrics" ||
    page === "experiments";
  const tabs =
    section === "Resources"
      ? resourceTabs.filter(([id]) => id !== "metrics" || (live && binding))
      : section === "Jobs" && (!live || binding)
        ? live
          ? jobTabs
          : jobTabs.filter(([id]) => id !== "experiments")
        : [];
  const title = t(section === "Overview" ? "Cluster overview" : section);
  const hasDetails = live && page !== "settings" && profile && !reading.changed;
  const clock = page !== "settings" && !studioPage && (
    <div className="timestamp">
      <Clock size={15} />
      {s
        ? t("Last sample") + " " + time(s.sampledAt) + " UTC+8"
        : t("No sample")}
    </div>
  );
  useEffect(() => {
    if (live) return;
    const id = window.setInterval(() => setMonitor(tick), 5000);
    return () => window.clearInterval(id);
  }, [scenario]);
  useLayoutEffect(() => {
    document.title = "YarnPilot · " + title;
    document.documentElement.lang = en ? "en" : "zh-CN";
    document.body.classList.toggle("night", dark);
    motion.sync();
    optics.schedule();
  }, [title, page, scenario, dark, en, binding]);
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
  function change(next: Scenario) {
    setMonitor((old) => selectScenario(next, old));
    if (next !== "stale") setFilters({});
  }
  function theme() {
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
  ) {
    setEntry(direction);
    if (dialog.open) dialog.close();
    if (popovers.isOpen(inspector)) popovers.close(inspector);
    if (push) {
      const url = new URL(location.href);
      if (next !== "runs") url.searchParams.delete("run");
      if (next !== "metrics") url.searchParams.delete("archive");
      if (next !== "experiments") {
        url.searchParams.delete("experiment");
        url.searchParams.delete("view");
      }
      url.hash = next;
      history.pushState(initial, "", url);
    } else if (next === "runs") {
      work.select(new URLSearchParams(location.search).get("run") ?? "");
    }
    const source =
      document.querySelector<HTMLDetailsElement>(".source-details");
    if (source) source.open = false;
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    if (next !== "jobs") studio.send({ type: "edit" });
    setPage(next);
    setFilters(initial);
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
  const choices = useMemo(
    () =>
      scenarios.map((value) => (
        <option key={value} value={value}>
          {t(scenariosText[value])}
        </option>
      )),
    [en],
  );
  const recover =
    live && reading.changed ? (
      <button className="primary" onClick={() => location.reload()}>
        {t("Reload")}
      </button>
    ) : live ? (
      <button className="primary" onClick={() => navigate("settings")}>
        {t("Settings")}
      </button>
    ) : (
      <button className="primary" onClick={() => change("online")}>
        {t("Restore simulation")}
      </button>
    );
  function content() {
    if (page === "settings")
      return (
        <div className="settings-grid">
          <Connection config={config}>{!live && sourceSwitch}</Connection>
          {!offline && profile && (
            <Client key={profile.id} url={profile.url} onSaved={setBinding} />
          )}
          <section className="panel config" data-glass=".54">
            <h2>{t("Cluster")}</h2>
            <div className="row">
              {clusterName}{" "}
              <span className="badge blue">
                {live ? t("Live data") : t("Mock data")}
              </span>
            </div>
            {!live && (
              <label className="row">
                {t("Mock scenario")}
                <select
                  value={scenario}
                  onChange={(e) => change(e.target.value as Scenario)}
                >
                  {choices}
                </select>
              </label>
            )}
            <div className="row">
              {t("Sample interval")}
              <b>{t("5 seconds")}</b>
            </div>
            <p className="description">
              {offline
                ? t("Only local samples are used. No connection to Hadoop.")
                : t("Live monitoring uses the saved connection.")}
            </p>
            <div className="cluster-links">
              <button className="primary" onClick={() => navigate("overview")}>
                {t("Open overview")}
                <ArrowRight size={15} />
              </button>
              {live && sourceSwitch}
            </div>
          </section>
          <section className="panel config preferences" data-glass=".54">
            <h2>{t("Appearance")}</h2>
            <div className="row">
              {t("Language")}
              <button disabled={loading} onClick={language}>
                {en ? "English → 中文" : "中文 → English"}
              </button>
            </div>
            <div className="row">
              {t("Theme")}
              <button disabled={loading} onClick={theme}>
                {dark ? t("Light mode") : t("Dark mode")}
                {dark ? <Sun size={17} /> : <Moon size={17} />}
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
            {!offline && (
              <p className="description" role="status">
                {config.loading
                  ? t("Reading settings…")
                  : config.saving
                    ? t("Saving…")
                    : config.failedPrefs || config.loadFailed
                      ? t("Unsaved")
                      : t("Saved locally") + " · SQLite"}
              </p>
            )}
          </section>
        </div>
      );
    if (studioPage) {
      if (live && binding) {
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
          return <Experiments key={binding.checked} binding={binding} />;
        return <LiveRuns {...props} />;
      }
      if (live)
        return (
          <section className="panel studio empty" data-glass=".56">
            <h2>{t("Live data")}</h2>
            <p>
              {t(
                "The live connection is read-only. Open the demo to explore sample data and jobs.",
              )}
            </p>
            <button className="primary" onClick={() => navigate("settings")}>
              {t("Settings")}
              <ArrowRight size={15} />
            </button>{" "}
            <a
              className="more"
              href={page === "data" ? "?source=mock#data" : "?source=mock#jobs"}
            >
              {t("Explore samples")}
              <ArrowRight size={15} />
            </a>
          </section>
        );
      if (page === "experiments" || page === "metrics")
        return (
          <section className="panel studio empty" data-glass=".56">
            <h2>{t(page === "metrics" ? "HBase metrics" : "Experiments")}</h2>
            <a className="more" href={"?source=live#" + page}>
              {t("Live data")} <ArrowRight size={15} />
            </a>
          </section>
        );
      const actions = { studio, go: navigate };
      if (page === "jobs") return <Setup {...actions} />;
      if (page === "data") return <DataStudio {...actions} />;
      return <Runs {...actions} />;
    }
    if (live && config.loadFailed) return null;
    if (!s)
      return scenario === "loading" ? (
        <div
          className="skeleton"
          role="status"
          aria-label={live ? t("Loading") : t("Loading simulation")}
        >
          <div />
          <div />
          <div />
        </div>
      ) : (
        <section data-glass=".6" className="panel empty" role="alert">
          <h2>{t("Cluster unavailable")}</h2>
          <p>
            {live && reading.message
              ? t(reading.message)
              : t("Check the ResourceManager address and network.")}
          </p>
          {live && profile && !reading.changed && (
            <p>{t("No new samples. Retrying every 5 seconds.")}</p>
          )}
          {recover}
        </section>
      );
    const props = { s, go: navigate, open };
    switch (page) {
      case "applications":
        return <Applications {...props} filter={filters} set={setFilters} />;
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
    <>
      <header>
        <div className="brand">{logo}YarnPilot</div>
        <nav data-glass=".05" data-lens="">
          {pages.map((name, i) => {
            return (
              <button
                key={i}
                aria-current={section === name ? "page" : "false"}
                onClick={() => {
                  const target =
                    name === "Jobs" && binding ? "jobs" : navTargets[name];
                  switchTab(section === name ? page : target);
                }}
              >
                {icons[i]}
                {t(name)}
              </button>
            );
          })}
        </nav>
        <div className="actions" data-glass=".08" data-lens="">
          <div className="appearance">
            <button
              aria-label={t("Theme")}
              title={dark ? t("Light mode") : t("Dark mode")}
              disabled={loading}
              onClick={theme}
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
      <main>
        <div className="heading">
          <div className="heading-copy">
            <div className="headline">
              <h1>{title}</h1>
              {live && binding && studioPage && (
                <span className="badge green">
                  {en ? "Client" : "当前客户端"} ·{" "}
                  {binding.target.mode.toUpperCase()} · {binding.actor}
                </span>
              )}
              {!live && studioPage && (
                <span className="badge blue">{t("Browser demo")}</span>
              )}
              {page !== "settings" && !studioPage && (
                <label className={live ? "" : "switch"}>
                  <span
                    className={
                      "badge " +
                      (scenario === "online"
                        ? "green"
                        : scenario === "offline"
                          ? "red"
                          : ["pressure", "stale"].includes(scenario)
                            ? "amber"
                            : "blue")
                    }
                  >
                    {t(scenariosText[scenario])}
                  </span>
                  {!live && (
                    <>
                      {chevronIcon}
                      <select
                        aria-label={t("Mock scenario")}
                        value={scenario}
                        onChange={(e) => change(e.target.value as Scenario)}
                      >
                        {choices}
                      </select>
                    </>
                  )}
                </label>
              )}
            </div>
            <div className="cluster">
              {hasDetails ? (
                <details className="source-details">
                  <summary title={t("Cluster details")}>
                    {layersIcon}
                    {clusterName} · {t("Live data")}
                    {chevronIcon}
                  </summary>
                  <div className="live-meta">
                    {identity && <code>Cluster ID · {identity}</code>}
                    {s && !studioPage && (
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
                    {page !== "overview" && sourceSwitch}
                  </div>
                </details>
              ) : (
                <>
                  {layersIcon}
                  {page === "settings" || (!live && studioPage)
                    ? "YarnPilot"
                    : clusterName}
                  {" · "}
                  {live ? t("Live data") : t("Mock data")}
                </>
              )}
              {page !== "settings" &&
                (!hasDetails || page === "overview") &&
                sourceSwitch}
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
        {live && page !== "settings" && s && reading.message && (
          <div role="alert" className="warning row">
            <span>
              {scenario === "stale"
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
        {!live &&
          !studioPage &&
          scenario === "stale" &&
          page !== "settings" && (
            <div role="alert" className="warning row">
              {t("Three missed samples. Showing the last valid snapshot.")}
              {recover}
            </div>
          )}
        <div className="view-content" key={page} data-enter={entry}>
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
    </>
  );
}
flushSync(() =>
  createRoot(document.getElementById("workspace")!).render(<Dashboard />),
);
