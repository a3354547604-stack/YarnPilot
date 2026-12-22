import { useEffect, useState } from "react";
import {
  acceptSample,
  sampleFailed,
  waiting,
  type Monitor,
  type Snapshot,
} from "./model";
import { descriptions, type Config } from "./settings";

const errors = {
  ...descriptions,
  SOURCE_CHANGED: "The connection changed. Reload to continue.",
} as const;
type Result = Monitor & {
  key: string;
  error?: keyof typeof errors;
  resuming?: boolean;
};
const initial = (key: string): Result => ({
  key,
  ...waiting,
});

export function useLive(config: Config, paused: boolean) {
  const profile = config.profile;
  const key = JSON.stringify(profile);
  const [result, set] = useState(() => initial(key));
  useEffect(() => {
    // Configuration checks are explicit. Preserve the last reading on return
    // only when the saved profile is still the same.
    set((old) =>
      old.key !== key
        ? initial(key)
        : paused && old.sample
          ? { ...old, resuming: true }
          : old,
    );
    if (!profile || paused) return;
    const controller = new AbortController();
    let pending = false;
    async function poll() {
      if (pending || !profile) return;
      pending = true;
      let error: keyof typeof errors = "UNREACHABLE";
      try {
        const res = await fetch(
          "/api/v1/clusters/" + encodeURIComponent(profile.id) + "/overview",
          {
            cache: "no-store",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(4900),
            ]),
          },
        );
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) {
          if (Object.hasOwn(errors, data.code)) error = data.code;
        } else if (
          data.source !== "live" ||
          data.profile?.id !== profile.id ||
          data.profile.url !== profile.url ||
          data.profile.name !== profile.name
        ) {
          error = "SOURCE_CHANGED";
        } else {
          set((old) => ({ key, ...acceptSample(old, data as Snapshot) }));
          return;
        }
      } catch (ex) {
        if (controller.signal.aborted) return;
        if (ex instanceof DOMException && ex.name === "TimeoutError")
          error = "TIMEOUT";
      } finally {
        pending = false;
      }
      set((old) => ({
        ...sampleFailed(error === "SOURCE_CHANGED" ? initial(key) : old),
        key,
        resuming: false,
        error,
      }));
    }
    void poll();
    const timer = window.setInterval(poll, 5000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [profile, key, paused]);
  const current = result.key === key ? result : initial(key);
  if (!profile && !config.loading)
    return {
      ...waiting,
      status: "offline" as const,
      changed: false,
      message: "Save a connection in Settings first." as const,
    };
  return {
    ...current,
    changed: current.error === "SOURCE_CHANGED",
    message: current.error ? errors[current.error] : null,
  };
}
