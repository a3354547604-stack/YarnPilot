export const inputKinds = ["words", "search", "logs", "orders"] as const;
export type Dataset = (typeof inputKinds)[number];
export const templates = {
  wordcount: {
    label: "Word count",
    input: "words",
    engine: "MapReduce",
    key: "Word",
  },
  keywords: {
    label: "Search terms",
    input: "search",
    engine: "MapReduce",
    key: "Term",
  },
  access: {
    label: "Access logs",
    input: "logs",
    engine: "MapReduce",
    key: "HTTP",
  },
  sales: {
    label: "Category sales",
    input: "orders",
    engine: "MapReduce",
    key: "Category",
  },
  daily: {
    label: "Daily orders",
    input: "orders",
    engine: "Hive SQL",
    key: "Date",
  },
} as const;
export type Template = keyof typeof templates;
export const templateIds = Object.keys(templates) as Template[];
