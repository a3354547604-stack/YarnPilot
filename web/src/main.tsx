import { initialQueue, validQueueName } from "./QueuePicker";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Cable,
  FolderOpen,
  LayoutDashboard,
  Search,
  List,
  Server,
  Settings,
  SlidersHorizontal,
  MountainSnow,
  Palette,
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
import { ClusterContext } from "./ClusterContext";
import { pages, t, i18n } from "./locale";
import { Glass, inspector, toggleGlass } from "./Glass";
import { LiveSetup, LiveRuns, useJobs } from "./LiveJobs";
import { HBasePanel } from "./HBasePanel";
import { Experiments, type ExperimentDraft } from "./Experiments";
import { useOptimizationDrafts } from "./Optimizer";
import { LiveData, useBinding } from "./LiveData";
import { Client, type ClientAction } from "./Client";
import { Connection, Feedback } from "./Connection";
import "./studio.css";
import { useLive } from "./live";
import { offline, useSettings, type Check } from "./settings";
import type { Binding } from "./work";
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
import "./cluster-context.css";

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
  ["metrics", "Historical metrics"],
] as const;
function locationPage(): Route {
  const route = location.hash.slice(1);
  return Object.hasOwn(sections, route) ? (route as Route) : "overview";
}
function Dashboard() {
  const [page, setPage] = useState(locationPage);
  const [storageView, setStorageView] = useState(() =>
    locationPage() === "settings" && new URLSearchParams(location.search).get("storage") === "hbase");
  const [entry, setEntry] = useState("");
  const [dark, setDark] = useState(false);
  const tide = useTide(page === "settings");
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
  const reading = useLive(config, page === "settings" && !storageView);
  const { status, sample: s } = reading;
  const profile = config.profile;
  const [findApp, setFindApp] = useState(false);
  useEffect(() => {
    if (!findApp || (page === "applications" && status === "loading")) return;
    if (page === "applications" && s)
      document.querySelector<HTMLInputElement>(".find input")?.focus();
    setFindApp(false);
  }, [findApp, page, status, s]);
  const identity = s?.clusterId ?? null;
  useEffect(() => {
    setFilters({});
    setPanel(null);
    if (dialog.open) dialog.close();
  }, [identity, profile?.id]);
  const { binding, setBinding, checking, clientError, retryClient } =
    useBinding(profile?.id);
  const [setupClient, setSetupClient] = useState<ClientAction>(null);
  const [verified, setVerified] = useState<Pick<
    Binding,
    "profile" | "cluster" | "checked"
  > | null>(null);
  const scope = JSON.stringify([profile?.id, binding?.checked]);
  const queues = status === "online" && !reading.changed && s && (!binding || binding.cluster === identity)
    ? [...new Set(s.summary.queues.map(q => q.name).filter(validQueueName))]
    : [];
  const work = useJobs(scope, initialQueue(queues));
  const optimizationDrafts = useOptimizationDrafts(scope);
  const [returnTo, setReturnTo] = useState<{
    profile: string;
    page: Route;
    template: typeof work.current;
  } | null>(null);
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
    if (profile) lastTab.current[section] = page;
  }, [scope, section, page]);
  const workPage =
    page === "jobs" ||
    page === "data" ||
    page === "runs" ||
    page === "metrics" ||
    page === "experiments";
  const tabs = !profile
    ? []
    : section === "Resources"
      ? resourceTabs
      : section === "Jobs"
        ? jobTabs
        : [];
  const jobHint = {
    jobs: en ? "Choose a template and input file, then submit a job." : "选模板和输入文件，提交一次作业。",
    runs: en ? "Each YarnPilot run can start one or more YARN applications." : "查看 YarnPilot 的每次运行。一次运行可能启动多个 YARN 应用。",
    experiments: en ? "Run the same jobs multiple times to compare performance." : "用同一组输入多次运行作业，比较串行和并发耗时。",
    applications: en ? "All applications reported by YARN, including other clients." : "查看集群上报的应用，包括从其他工具提交的任务。",
  }[page as (typeof jobTabs)[number][0]];
  const title = t(section === "Overview" ? "Cluster overview" : section);
  const clientChanged = !!(
    identity &&
    binding &&
    identity !== binding.cluster &&
    !reading.changed
  );
  const workClient =
    clientChanged || reading.changed || status === "loading" ? null : binding;
  const historyPage = page === "runs" || page === "experiments";
  // The connection form and the client must describe the same observation.
  // Editing a URL always shows its own test result, never the saved cluster's.
  let latestCheck: Check | null = config.check;
  let checkSource: "sample" | "client" | undefined;
  if (!config.dirty && profile && !reading.changed) {
    function newer(at: string) {
      return !latestCheck || Date.parse(at) > Date.parse(latestCheck.checkedAt);
    }
    if (s && !reading.message && newer(s.sampledAt)) {
      latestCheck = {
        status: "READABLE",
        clusterId: s.clusterId,
        checkedAt: s.sampledAt,
        httpStatus: null,
      };
      checkSource = "sample";
    }
    for (const observation of [binding, verified]) {
      if (
        !observation ||
        observation.profile !== profile.id ||
        !newer(observation.checked)
      )
        continue;
      latestCheck = {
        status: "READABLE",
        clusterId: observation.cluster,
        checkedAt: observation.checked,
        httpStatus: null,
      };
      checkSource = "client";
    }
  }
  useLayoutEffect(() => {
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
    navigate(
      next,
      next === "applications" ? filters : {},
      true,
      order(next) < order(page) ? "left" : "right",
    );
  }
  function navigate(
    next: Route,
    initial: Filters = {},
    push = true,
    direction = "",
    evidence?: URL,
  ) {
    setStorageView(next === "settings" &&
      (push ? evidence?.searchParams : new URLSearchParams(location.search))?.get("storage") === "hbase");
    if (next !== "settings") {
      setSetupClient(null);
      setReturnTo(null);
    }
    setEntry(direction);
    if (dialog.open) dialog.close();
    if (popovers.isOpen(inspector)) popovers.close(inspector);
    if (push) {
      const url = new URL(location.href);
      if (page === "experiments")
        experimentLocation.current = new URLSearchParams(url.search);
      if (next !== "runs") url.searchParams.delete("run");
      if (next !== "metrics") url.searchParams.delete("archive");
      url.searchParams.delete("storage");
      for (const key of ["experiment", "view", "optimization"]) {
        const saved =
          next === "experiments" && experimentLocation.current?.get(key);
        if (saved) url.searchParams.set(key, saved);
        else url.searchParams.delete(key);
      }
      url.hash = next;
      if (evidence) {
        if (next === "runs") work.openRun(evidence.searchParams.get("run")!);
        history.pushState(
          page === "experiments" ? { fromExperiment: true } : {},
          "",
          evidence,
        );
      } else history.pushState(initial, "", url);
    } else if (next === "runs") {
      const id = new URLSearchParams(location.search).get("run");
      if (id && id !== work.selected) work.openRun(id);
    }
    const source =
      document.querySelector<HTMLDetailsElement>(".source-details");
    if (source) source.open = false;
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    setPage(next);
    if (next === "applications") setFilters(initial);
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
  const restoreRoute = useEffectEvent(() =>
    navigate(locationPage(), history.state ?? {}, false),
  );
  useEffect(() => {
    const back = () => restoreRoute();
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
        if (profile && workPage)
          setReturnTo({ profile: profile.id, page, template: work.current });
        setSetupClient(
          config.dirty ? null : clientChanged ? "recheck" : "configure",
        );
        navigate("settings");
      }}
    >
      {config.dirty
        ? en
          ? "Review unsaved connection"
          : "处理未保存的连接"
        : clientChanged
          ? en
            ? "Recheck client"
            : "重新检查客户端"
          : en
            ? "Set up job client"
            : "配置作业客户端"}{" "}
      <ArrowRight size={15} />
    </button>
  );
  function openStorage(id = "") {
    const url = new URL("?storage=hbase#settings", location.href);
    if (id) url.searchParams.set("archive", id);
    navigate("settings", {}, true, "", url);
  }
  function content() {
    // Normal settings deliberately pause sampling. A direct sync link must
    // check its cluster just like the history page before rendering the form.
    if (storageView && !config.dirty && profile && (checking || status === "loading"))
      return <div className="skeleton" role="status" aria-label={t("Loading")}><div /><div /><div /></div>;
    if (storageView && workClient && !config.dirty && !checking)
      return <HBasePanel key={"sync-" + workClient.checked} binding={workClient} manage
        back={() => navigate("settings")}
        changeView={id => navigate("metrics", {}, true, "", new URL((id ? "?archive=" + encodeURIComponent(id) : "?") + "#metrics", location.href))} />;
    if (page === "settings")
      return (
        <div className="settings-grid" data-css-glass="">
          <Connection config={config} check={latestCheck} source={checkSource}>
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
                check={latestCheck}
                profile={profile.id}
                onHandled={() => setSetupClient(null)}
                resume={
                  returnTo?.profile === profile.id
                    ? {
                        title: t(
                          [...jobTabs, ...resourceTabs].find(
                            ([route]) => route === returnTo.page,
                          )?.[1] ?? sections[returnTo.page],
                        ),
                        open: () => {
                          // The previous entry keeps the exact experiment, report and run query.
                          if (returnTo.page === "jobs")
                            work.choose(returnTo.template);
                          history.back();
                        },
                      }
                    : undefined
                }
                onSaved={setBinding}
                onVerified={({ profile, cluster, checked }) =>
                  setVerified({ profile, cluster, checked })
                }
              />
            ))}
          <section className="panel config preferences" data-glass=".54">
            <h2>
              <Palette size={20} aria-hidden="true" />
              {t("Appearance")}
            </h2>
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
          {binding && !clientChanged && !reading.changed && !config.dirty && !checking && <section className="panel config storage-settings" data-glass=".54">
            <h2>{en ? "Data storage" : "数据存储"}</h2>
            <p>{en ? "Optionally archive job and experiment metrics in HBase. Local history remains available without it." : "按需将作业和实验指标同步到 HBase。未启用时仍可查看本机运行记录。"}</p>
            <button className="soft" onClick={() => openStorage()}>
              {en ? "HBase sync settings" : "HBase 同步设置"} <ArrowRight size={15} />
            </button>
          </section>}
        </div>
      );
    if (config.loadFailed) return null;
    if (
      config.loading ||
      (workPage
        ? !historyPage && (checking || (binding && status === "loading"))
        : status === "loading")
    )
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
      if (reading.changed) return null;
      const props = { binding: workClient, work, go: navigate };
      if (page === "runs")
        return (
          <LiveRuns {...props} key={profile.id} observedCluster={identity} />
        );
      if (page === "experiments")
        return (
          <Experiments
            queues={queues}
            key={scope}
            optimizationDrafts={optimizationDrafts}
            binding={workClient}
            observedCluster={identity}
            draft={workClient ? experimentDraft : undefined}
            onDraft={setExperimentDraft}
          />
        );
      if (page === "jobs")
        return (
          <LiveSetup
            queues={queues}
            key={workClient?.checked ?? "preview"}
            {...props}
            access={
              clientChanged ? null : (
                <>
                  <p role={clientError ? "alert" : undefined}>
                    {clientError ||
                      (en
                        ? "To add inputs and submit this job, set up a client."
                        : "配置作业客户端后，即可添加输入并提交作业。")}
                  </p>
                  {clientAction}
                </>
              )
            }
          />
        );
      if (workClient) {
        if (page === "metrics")
          return <HBasePanel key={workClient.checked} binding={workClient} changeView={openStorage} />;
        return (
          <LiveData
            key={scope}
            binding={workClient}
            selection={work.data}
            openRun={id=>navigate("runs",{},true,"",new URL("?run="+encodeURIComponent(id)+"#runs",location.href))}
            start={(template, input) => {
              work.choose(template, input);
              navigate("jobs");
            }}
          />
        );
      }
      if (clientChanged) return null;
      return (
        <section className="panel studio empty client-needed" data-glass=".56">
          <h2>
            {clientError
              ? en
                ? "Could not read client"
                : "读取客户端失败"
              : page === "metrics"
                ? en
                  ? "Historical metrics"
                  : "历史指标"
                : en
                  ? "Manage HDFS files"
                  : "管理 HDFS 文件"}
          </h2>
          <p role={clientError ? "alert" : undefined}>
            {clientError ||
              (page === "metrics"
                ? en
                  ? "Set up a job client first, then connect the HBase REST gateway to sync metrics."
                  : "先配置作业客户端，再连接 HBase REST 网关，即可同步作业指标。"
                : en
                  ? "Set up a job client to browse, upload and manage input files in your HDFS workspace."
                  : "配置作业客户端后，即可在 HDFS 工作目录中查看、上传和管理输入文件。")}
          </p>
          {clientAction}
        </section>
      );
    }
    if (!s)
      return (
        <section data-glass=".6" className="panel empty" role="alert">
          <h2>
            {reading.changed
              ? en
                ? "Connection changed"
                : "连接已变更"
              : en
                ? "Monitoring unavailable"
                : "暂时无法获取监控数据"}
          </h2>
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
          <Applications
            {...props}
            filter={filters}
            set={(next) => {
              history.replaceState(next, "");
              setFilters(next);
            }}
          />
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
                    (profile && lastTab.current[name]) ??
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
          {profile && !reading.changed && (
            <button
              className="quick-search"
              title={t("Search YARN applications")}
              aria-label={t("Search YARN applications")}
              onClick={() => {
                if (page !== "applications") navigate("applications");
                setFindApp(true);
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
          <div className="heading-copy" data-enter={entry}>
            <h1 key={section}>{title}</h1>
            {profile && !reading.changed ? (
              <ClusterContext
                profile={profile}
                reading={reading}
                binding={binding}
                checking={checking}
                clientError={clientError}
                monitor={page !== "settings" && !workPage}
                history={page === "runs"}
                settings={
                  page === "settings" ? undefined : () => navigate("settings")
                }
                check={page === "settings" ? latestCheck : undefined}
              />
            ) : page === "settings" && !reading.changed ? null : (
              <div className="cluster">
                {config.loading
                  ? t("Reading settings…")
                  : offline || config.loadFailed
                    ? t("Service unavailable")
                    : reading.changed
                      ? en
                        ? "Connection changed"
                        : "连接已变更"
                      : t("Not connected")}
              </div>
            )}
          </div>
          {tabs.length > 0 && (
            <div className={jobHint?"job-navigation":"resource-navigation"}>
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
            {jobHint && <p className="job-guidance">{jobHint}</p>}
            </div>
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
        {historyPage &&
          profile &&
          !checking &&
          !binding &&
          !reading.changed && (
            <div
              className="panel studio job-access"
              role={clientError ? "alert" : undefined}
            >
              <span>
                {clientError ||
                  (page === "runs"
                    ? en
                      ? "View saved runs here. Set up a client to submit new jobs."
                      : "可查看已有运行记录。提交新作业需配置作业客户端。"
                    : en
                      ? "View saved experiments and reports. Set up a client to start experiments."
                      : "可查看已有实验和报告。运行新实验需配置作业客户端。")}
              </span>
              {clientAction}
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
          (reading.changed || (workClient && !checking && reading.message)) && (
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
            followRun={profile && !reading.changed ? followEvidence : undefined}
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
