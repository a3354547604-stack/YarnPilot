import { useEffect, useRef, useState } from "react";

export interface Preferences {
  language: "zh" | "en";
  theme: "light" | "dark";
}
export interface Draft {
  name: string;
  url: string;
}
type Profile = Draft & { id: string };
export const descriptions = {
  READABLE: "Cluster information readable",
  DENIED: "Access denied. Check the read permissions.",
  EMPTY: "No cluster information was returned.",
  INVALID_RESPONSE: "Unexpected response. Verify the ResourceManager URL.",
  HTTP_ERROR: "The server returned an error. Check the URL and status code.",
  TIMEOUT: "Request timed out. Check the network and retry.",
  UNREACHABLE:
    "Cannot reach the service. Check the address, network and certificate.",
} as const;
export interface Check {
  status: keyof typeof descriptions;
  checkedAt: string;
  httpStatus: number | null;
  clusterId: string | null;
}
interface ConnectionState {
  connection: Profile | null;
  check: Check | null;
}
interface Settings extends ConnectionState {
  preferences: Preferences;
}
interface Failure {
  code?: string;
  field?: string;
  requestId?: string;
}
export const offline =
  location.protocol === "file:" ||
  document.documentElement.hasAttribute("data-offline") ||
  (import.meta.env.DEV && !import.meta.env.HAS_DEV_API);
const blank = { name: "", url: "" };

async function request<T>(
  path: string,
  method = "GET",
  body?: Draft | Preferences,
): Promise<T> {
  const response = await fetch("/api/v1/settings" + path, {
    method,
    cache: "no-store",
    signal: AbortSignal.timeout(9000),
    headers: {
      "X-YarnPilot": "1",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return undefined as T;
  if (!response.headers.get("Content-Type")?.includes("application/json"))
    throw new Error();
  const data = await response.json();
  if (!response.ok) throw data;
  return data;
}

export function useSettings(restore: (prefs: Preferences) => void) {
  const [loading, setLoading] = useState(!offline);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failedPrefs, setFailedPrefs] = useState<Preferences | null>(null);
  const [saved, setSaved] = useState<ConnectionState>({
    connection: null,
    check: null,
  });
  const [draft, setDraft] = useState<Draft>(blank);
  const [test, setTest] = useState<Check | null>(null);
  const [busy, setBusy] = useState<"test" | "save" | "delete" | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  const writes = useRef(Promise.resolve());
  const dirty =
    draft.name !== (saved.connection?.name ?? "") ||
    draft.url !== (saved.connection?.url ?? "");
  function reset(state: ConnectionState) {
    setSaved(state);
    const { name, url } = state.connection ?? blank;
    setDraft({ name, url });
    setTest(null);
    setError(null);
  }
  async function load() {
    setLoading(true);
    try {
      const settings = await request<Settings>("");
      restore(settings.preferences);
      reset(settings);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (!offline) void load();
  }, []);

  // Serialize quick toggles so an earlier request cannot overwrite the latest pair.
  function persist(prefs: Preferences) {
    if (offline) return;
    setFailedPrefs(null);
    setSaving(true);
    const write = writes.current.then(async () => {
      try {
        await request<Preferences>("/preferences", "PUT", prefs);
      } catch {
        if (write === writes.current) setFailedPrefs(prefs);
      } finally {
        if (write === writes.current) setSaving(false);
      }
    });
    writes.current = write;
  }

  function edit(value: Draft) {
    setDraft(value);
    setTest(null);
    setError(null);
  }
  async function submit(action: "test" | "save" | "delete") {
    if (busy) return;
    setBusy(action);
    setError(null);
    setTest(null);
    try {
      if (action === "test") {
        setTest(await request<Check>("/connection/checks", "POST", draft));
      } else if (action === "save") {
        reset(await request<ConnectionState>("/connection", "PUT", draft));
      } else {
        await request<void>("/connection", "DELETE");
        reset({ connection: null, check: null });
      }
    } catch (reason) {
      const problem = reason as Failure;
      setError({
        field: problem?.field,
        code: problem?.code,
        requestId: problem?.requestId,
      });
    } finally {
      setBusy(null);
    }
  }
  return {
    loading,
    loadFailed,
    load,
    persist,
    saving,
    failedPrefs,
    draft,
    edit,
    dirty,
    profile: saved.connection,
    check: test ?? (dirty ? null : saved.check),
    tested: !!test,
    submit,
    busy,
    error,
    revert: () => reset(saved),
  };
}
export type Config = ReturnType<typeof useSettings>;
