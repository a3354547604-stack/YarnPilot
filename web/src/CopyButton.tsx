import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { say as l } from "./work";

type CopyProps = { value: string; label: string };

export function CopyButton(props: CopyProps) {
  return <CopyAction key={props.value} {...props} />;
}

function CopyAction({ value, label }: CopyProps) {
  const [result, setResult] = useState<"copied" | "manual" | "">("");
  useEffect(() => {
    if (!result) return;
    const id = window.setTimeout(
      () => setResult(""),
      result === "copied" ? 1800 : 6200,
    );
    return () => window.clearTimeout(id);
  }, [result]);
  const message =
    result === "copied"
      ? l("已复制", "Copied")
      : result === "manual"
        ? l("请手动复制", "Copy manually")
        : "";
  return (
    <button
      type="button"
      className="copy-value"
      title={label}
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setResult("copied");
        } catch {
          setResult("manual");
        }
      }}
    >
      {result === "copied" ? <Check size={15} /> : <Copy size={15} />}
      <span role="status">{message}</span>
    </button>
  );
}
