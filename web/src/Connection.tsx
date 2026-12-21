import { useState, type ReactNode } from "react";
import "./connection.css";
import {
  CheckCircle2,
  CircleAlert,
  Link2,
  RefreshCw,
  Unplug,
} from "lucide-react";
import { t, i18n } from "./locale";
import { descriptions, offline, type Config } from "./settings";

export function Feedback({ config: c }: { config: Config }) {
  if (offline || (!c.loadFailed && !c.failedPrefs)) return null;
  return (
    <div className="warning row" role="alert">
      {c.loadFailed
        ? t("Unable to load settings. Check the local service.")
        : t("Preferences not saved.")}
      <button
        className="primary"
        disabled={c.loading}
        onClick={() =>
          c.loadFailed ? c.load() : c.failedPrefs && c.persist(c.failedPrefs)
        }
      >
        <RefreshCw size={15} />
        {t("Retry")}
      </button>
    </div>
  );
}

export function Connection({
  config: c,
  children,
}: {
  config: Config;
  children?: ReactNode;
}) {
  const [confirm, setConfirm] = useState(false);
  const { profile, draft, check, dirty, error, busy } = c;
  const locked = !!busy || c.loading || c.loadFailed;
  const failure =
    error?.field === "name"
      ? t("Enter a name of 1 to 64 characters.")
      : error?.field === "url"
        ? t(
            "Enter an HTTP or HTTPS root URL without credentials, path or query.",
          )
        : error?.code === "EXPERIMENT_ACTIVE"
          ? t("Stop the experiment or wait for it to finish.")
          : error?.code === "STORAGE_UNAVAILABLE"
            ? t("Database unavailable. Check the data directory and retry.")
            : t("Service unavailable. Check YarnPilot and retry.");
  const success = check?.status === "READABLE";
  return (
    <section className="panel connection" data-glass=".56">
      <div className="row">
        <h2 className="flex items-center gap-2">
          <Link2 size={20} />
          {t("Connection settings")}
        </h2>
        <span
          className={
            "badge " +
            (offline ? "blue" : dirty ? "amber" : profile ? "green" : "blue")
          }
        >
          {offline
            ? t("Service unavailable")
            : c.loading
              ? t("Reading settings…")
              : c.loadFailed
                ? t("Unsaved")
                : dirty
                  ? t("Unsaved")
                  : profile
                    ? t("Saved")
                    : t("Not configured")}
        </span>
      </div>
      {offline ? (
        <p className="description">
          {t(
            "Open the local YarnPilot service to save settings and test a cluster.",
          )}
        </p>
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!locked) void c.submit("save");
          }}
        >
          <p className="description">
            {t(
              "The saved address is checked when the service starts. Only cluster information is read.",
            )}
          </p>
          <div className="connection-inputs">
            <label>
              {t("Connection name")}
              <input
                name="name"
                autoComplete="off"
                disabled={locked}
                value={draft.name}
                placeholder={t("Lab cluster")}
                aria-invalid={error?.field === "name"}
                onChange={(e) => {
                  setConfirm(false);
                  c.edit({ ...draft, name: e.target.value });
                }}
              />
            </label>
            <label>
              ResourceManager · {t("Service URL")}
              <input
                name="url"
                type="url"
                autoComplete="off"
                spellCheck={false}
                disabled={locked}
                value={draft.url}
                placeholder="https://rm.example.org"
                aria-invalid={error?.field === "url"}
                onChange={(e) => {
                  setConfirm(false);
                  c.edit({ ...draft, url: e.target.value });
                }}
              />
            </label>
          </div>
          <p className="hint">
            {t(
              "Use the ResourceManager web address without a path or credentials.",
            )}
          </p>
          {error && (
            <div className="result caution" role="alert">
              <CircleAlert size={18} />
              <div>
                {failure}
                {error.requestId && <small>ID · {error.requestId}</small>}
              </div>
            </div>
          )}
          {check && !busy && !error && (
            <div
              role="status"
              className={"result " + (success ? "readable" : "caution")}
            >
              {success ? <CheckCircle2 size={18} /> : <CircleAlert size={18} />}
              <div>
                <b>{t(descriptions[check.status])}</b>
                <small>
                  {c.tested ? t("Test only") : t("Checked")} ·{" "}
                  {new Date(check.checkedAt).toLocaleString(
                    i18n.language === "en" ? "en-GB" : "zh-CN",
                    { hour12: false },
                  )}
                  {check.httpStatus ? " · HTTP " + check.httpStatus : ""}
                  {check.clusterId ? " · Cluster ID " + check.clusterId : ""}
                </small>
              </div>
            </div>
          )}
          <div className="connection-buttons">
            <button
              type="button"
              className="soft"
              disabled={locked}
              onClick={() => c.submit("test")}
            >
              <RefreshCw size={15} />
              {busy === "test" ? t("Checking…") : t("Test connection")}
            </button>
            <button type="submit" className="primary" disabled={locked}>
              {busy === "save" ? t("Saving…") : t("Save and check")}
            </button>
            {!dirty && !locked && !confirm && children}
            {dirty && (
              <button
                type="button"
                className="more"
                disabled={locked}
                onClick={c.revert}
              >
                {t("Revert")}
              </button>
            )}
            {profile && !confirm && !dirty && (
              <button
                type="button"
                className="more remove"
                disabled={locked}
                onClick={() => setConfirm(true)}
              >
                <Unplug size={15} />
                {t("Clear connection")}
              </button>
            )}
          </div>
          {confirm && profile && (
            <div className="confirm flex items-center gap-3 flex-wrap">
              {t("Only remove this profile from this computer?")}
              <button
                type="button"
                className="soft"
                disabled={locked}
                onClick={() => setConfirm(false)}
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                className="remove"
                disabled={locked}
                onClick={() => {
                  setConfirm(false);
                  void c.submit("delete");
                }}
              >
                {t("Remove")}
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
