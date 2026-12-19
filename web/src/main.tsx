import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  ChevronDown,
  Clock,
  Layers,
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
import { Connection, Feedback } from "./Connection";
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

const dialog = document.querySelector("dialog")!;
const icons = [LayoutDashboard, List, Server, Layers, Settings];
const routes = ["overview", "applications", "nodes", "queues", "settings"];
const locationPage = () => Math.max(0, routes.indexOf(location.hash.slice(1)));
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
  const [dark, setDark] = useState(false);
  const [en, setEn] = useState(false);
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
  const { scenario, sample: s } = monitor;
  const title = t(page ? pages[page] : "Cluster overview");
  useEffect(() => {
    const id = window.setInterval(() => setMonitor(tick), 5000);
    return () => window.clearInterval(id);
  }, [scenario]);
  useLayoutEffect(() => {
    document.title = "YarnPilot · " + title;
    document.documentElement.lang = en ? "en" : "zh-CN";
    document.body.classList.toggle("night", dark);
    motion.sync();
    optics.schedule();
  }, [title, page, scenario, dark, en]);
  function change(next: Scenario) {
    optics.finish();
    setMonitor((old) => selectScenario(next, old));
    if (next !== "stale") setFilters({});
  }
  function transition(trigger: HTMLElement, update: () => void) {
    motion.transition(trigger, () => flushSync(update));
  }
  function theme(button: HTMLElement) {
    config.persist({
      language: en ? "en" : "zh",
      theme: dark ? "light" : "dark",
    });
    transition(button, () => {
      document.body.classList.toggle("night", !dark);
      setDark(!dark);
    });
  }
  function language(button: HTMLElement) {
    config.persist({
      language: en ? "zh" : "en",
      theme: dark ? "dark" : "light",
    });
    transition(button, () => {
      void i18n.changeLanguage(en ? "zh" : "en");
      setEn(!en);
    });
  }
  function navigate(next: number, initial: Filters = {}, push = true) {
    if (dialog.open) dialog.close();
    if (popovers.isOpen(inspector)) popovers.close(inspector);
    if (push) history.pushState(initial, "", "#" + routes[next]);
    window.scrollTo(0, 0);
    const button = document.querySelectorAll<HTMLButtonElement>(
      "#workspace nav button",
    )[next];
    transition(button, () => {
      setPage(next);
      setFilters(initial);
    });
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
  const choices = scenarios.map((value) => (
    <option key={value} value={value}>
      {t(scenariosText[value])}
    </option>
  ));
  const recover = (
    <button className="primary" onClick={() => change("online")}>
      {t("Restore simulation")}
    </button>
  );
  function content() {
    if (page === 4)
      return (
        <div className="settings-grid">
          <Connection config={config} />
          <section className="panel config" data-glass=".54">
            <h2>{t("Cluster")}</h2>
            <div className="row">
              lab-hadoop <span className="badge blue">{t("Mock data")}</span>
            </div>
            <label className="row">
              {t("Mock scenario")}
              <select
                value={scenario}
                onChange={(e) => change(e.target.value as Scenario)}
              >
                {choices}
              </select>
            </label>
            <div className="row">
              {t("Sample interval")}
              <b>{t("5 seconds")}</b>
            </div>
            <p className="description">
              {offline
                ? t("Only local samples are used. No connection to Hadoop.")
                : t(
                    "The dashboard uses mock samples. Connection checks do not replace them.",
                  )}
            </p>
            <button className="primary" onClick={() => navigate(0)}>
              {t("Open overview")}
              <ArrowRight size={15} />
            </button>
          </section>
          <section className="panel config" data-glass=".54">
            <h2>{t("Appearance")}</h2>
            <div className="row">
              {t("Language")}
              <button
                disabled={loading}
                onClick={(e) => language(e.currentTarget)}
              >
                {en ? "English → 中文" : "中文 → English"}
              </button>
            </div>
            <div className="row">
              {t("Theme")}
              <button
                disabled={loading}
                onClick={(e) => theme(e.currentTarget)}
              >
                {dark ? t("Light mode") : t("Dark mode")}
                {dark ? <Sun size={17} /> : <Moon size={17} />}
              </button>
            </div>
            <div className="row">
              {t("Liquid Glass")}
              <button onClick={(e) => toggleGlass(e.currentTarget)}>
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
    if (!s)
      return scenario === "loading" ? (
        <div
          className="skeleton"
          role="status"
          aria-label={t("Loading simulation")}
        >
          <div />
          <div />
          <div />
        </div>
      ) : (
        <section data-glass=".6" className="panel empty" role="alert">
          <h2>{t("Cluster unavailable")}</h2>
          <p>{t("Check the ResourceManager address and network.")}</p>
          {recover}
        </section>
      );
    const props = { s, go: navigate, open };
    switch (page) {
      case 1:
        return <Applications {...props} filter={filters} set={setFilters} />;
      case 2:
        return <Nodes {...props} />;
      case 3:
        return <Queues {...props} />;
      default:
        return <Overview {...props} span={span} setSpan={setSpan} />;
    }
  }
  return (
    <>
      <header>
        <div className="brand">{logo}YarnPilot</div>
        <nav data-glass=".05">
          {pages.map((name, i) => {
            const Icon = icons[i];
            return (
              <button
                key={i}
                aria-current={page === i ? "page" : "false"}
                onClick={() => {
                  if (page !== i) navigate(i);
                }}
              >
                <Icon size={17} />
                {t(name)}
              </button>
            );
          })}
        </nav>
        <div className="actions">
          <div className="appearance" data-glass=".08">
            <button
              aria-label={t("Theme")}
              disabled={loading}
              onClick={(e) => theme(e.currentTarget)}
            >
              {dark ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <button
              aria-label={en ? "中文" : "English"}
              disabled={loading}
              onClick={(e) => language(e.currentTarget)}
            >
              {en ? "中" : "EN"}
            </button>
          </div>
          <button
            id="tune"
            className="tune"
            data-glass=".12"
            aria-label={t("Glass")}
            onClick={(e) => toggleGlass(e.currentTarget)}
          >
            <SlidersHorizontal size={18} />
            {t("Glass")}
          </button>
        </div>
      </header>
      <main key={[page, dark, en, scenario].join("-")}>
        <div className="heading">
          <div>
            <div className="cluster">
              <Layers size={16} />
              {page === 4 ? "YarnPilot" : "lab-hadoop"} <span>/</span>{" "}
              {t("Mock data")}
            </div>
            <div className="headline">
              <h1>{title}</h1>
              {page !== 4 && (
                <label className="switch">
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
                  <ChevronDown size={14} />
                  <select
                    aria-label={t("Mock scenario")}
                    value={scenario}
                    onChange={(e) => change(e.target.value as Scenario)}
                  >
                    {choices}
                  </select>
                </label>
              )}
            </div>
          </div>
          {page !== 4 && (
            <div className="timestamp" data-glass=".18">
              <Clock size={16} />
              {s
                ? t("Last sample") + " " + time(s.sampledAt) + " UTC+8"
                : t("No sample")}
            </div>
          )}
        </div>
        <Feedback config={config} />
        {scenario === "stale" && page !== 4 && (
          <div role="alert" className="warning row">
            {t("Three missed samples. Showing the last valid snapshot.")}
            {recover}
          </div>
        )}
        {content()}
      </main>
      {createPortal(<Glass />, inspector)}
      {createPortal(
        panel && (
          <DetailView
            {...panel}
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
