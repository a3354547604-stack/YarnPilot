// Browser-only fixtures. These records are never sent to the cluster or mixed into YARN statistics.
export const datasets = {
  words: { file: "words.txt", rows: ["blue blue", "green"] },
  search: {
    file: "search.txt",
    rows: [
      "laptop case",
      "usb cable",
      "LAPTOP",
      "usb hub",
      "case",
      "usb cable",
    ],
  },
  logs: {
    file: "access.log",
    rows: [
      "09:00:02 200 /home",
      "09:01:04 200 /cart",
      "09:03:21 404 /offers",
      "09:04:39 503 /orders",
      "09:05:00 200 /orders",
    ],
  },
  orders: {
    file: "orders.csv",
    rows: [
      "A101,2026-01-08,Audio,29900",
      "A102,2026-01-08,Office,8900",
      "A103,2026-01-09,Audio,12900",
      "A104,2026-01-09,Office,4900",
      "A105,2026-01-09,Books,3600",
    ],
  },
} as const;
export type Dataset = keyof typeof datasets;
export const templates = {
  wordcount: {
    label: "Word count",
    input: "words",
    engine: "MapReduce",
    key: "Word",
    description: "Count the words in a two-line file.",
  },
  keywords: {
    label: "Search terms",
    input: "search",
    engine: "MapReduce",
    key: "Term",
    description: "Split queries and count lower-case terms.",
  },
  access: {
    label: "Access logs",
    input: "logs",
    engine: "MapReduce",
    key: "HTTP",
    description: "Group requests by HTTP status.",
  },
  sales: {
    label: "Category sales",
    input: "orders",
    engine: "MapReduce",
    key: "Category",
    description: "Sum order amounts by category.",
  },
  daily: {
    label: "Daily orders",
    input: "orders",
    engine: "Hive SQL",
    key: "Date",
    description: "Count orders and sum daily sales.",
  },
} as const;
export type Template = keyof typeof templates;
export const templateIds = Object.keys(templates) as Template[];
export const sampleIds = Object.keys(datasets) as Dataset[];
export type ResultRow = { key: string; count: number; cents?: number };
export const inputVersion = "v1";
const checks: Record<Template, ResultRow[]> = {
  wordcount: [
    { key: "blue", count: 2 },
    { key: "green", count: 1 },
  ],
  keywords: [
    { key: "cable", count: 2 },
    { key: "case", count: 2 },
    { key: "hub", count: 1 },
    { key: "laptop", count: 2 },
    { key: "usb", count: 3 },
  ],
  access: [
    { key: "200", count: 3 },
    { key: "404", count: 1 },
    { key: "503", count: 1 },
  ],
  sales: [
    { key: "Audio", count: 2, cents: 42800 },
    { key: "Books", count: 1, cents: 3600 },
    { key: "Office", count: 2, cents: 13800 },
  ],
  daily: [
    { key: "2026-01-08", count: 2, cents: 38800 },
    { key: "2026-01-09", count: 3, cents: 21400 },
  ],
};
export function calculate(template: Template) {
  const totals = new Map<string, ResultRow>();
  function add(key: string, cents?: number) {
    const row = totals.get(key) ?? { key, count: 0 };
    row.count++;
    if (cents !== undefined) row.cents = (row.cents ?? 0) + cents;
    totals.set(key, row);
  }
  for (const line of datasets[templates[template].input].rows) {
    if (template === "access") {
      add(line.split(" ")[1]);
    } else if (template === "sales" || template === "daily") {
      const [, day, category, cents] = line.split(",");
      add(template === "sales" ? category : day, Number(cents));
    } else {
      for (const word of line.toLowerCase().split(/[^a-z0-9]+/))
        if (word) add(word);
    }
  }
  return [...totals.values()].sort((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
  );
}
export function verify(template: Template, rows: ResultRow[]) {
  const expected = checks[template];
  return (
    rows.length === expected.length &&
    rows.every(
      (item, i) =>
        item.key === expected[i].key &&
        item.count === expected[i].count &&
        item.cents === expected[i].cents,
    )
  );
}

export type Draft = { template: Template; name: string; queue: string };
type Run = Draft & {
  id: number;
  started: number;
  version: string;
  status: "Waiting" | "Running" | "Succeeded" | "Cancelled" | "Failed";
  results?: ResultRow[];
};
export type Session = { pending: Draft | null; runs: Run[] };
export const emptySession: Session = { pending: null, runs: [] };
type Event =
  | { type: "review"; draft: Draft }
  | { type: "edit" }
  | { type: "start" | "tick"; now: number }
  | { type: "stop"; id: number };
export const active = (run: Run) =>
  run.status === "Waiting" || run.status === "Running";

export function reduceSession(state: Session, event: Event): Session {
  switch (event.type) {
    case "review":
      return { ...state, pending: { ...event.draft } };
    case "edit":
      return { ...state, pending: null };
    case "start": {
      // Consume a single reviewed snapshot. A duplicate event cannot create a second run.
      if (!state.pending) return state;
      const run: Run = {
        ...state.pending,
        id: (state.runs[0]?.id ?? 0) + 1,
        version: inputVersion,
        started: event.now,
        status: "Waiting",
      };
      return { pending: null, runs: [run, ...state.runs] };
    }
    case "stop":
      return {
        ...state,
        runs: state.runs.map((r) =>
          r.id === event.id && active(r) ? { ...r, status: "Cancelled" } : r,
        ),
      };
    case "tick":
      return {
        ...state,
        runs: state.runs.map((r) => {
          if (!active(r)) return r;
          const ms = event.now - r.started;
          if (ms < 1200) return r;
          if (ms < 4800) return { ...r, status: "Running" };
          const results = calculate(r.template);
          return {
            ...r,
            status: verify(r.template, results) ? "Succeeded" : "Failed",
            results,
          };
        }),
      };
  }
}
