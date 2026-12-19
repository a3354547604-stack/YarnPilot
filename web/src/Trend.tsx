import { useLayoutEffect, useRef } from "react";
import { init, use } from "echarts/core";
import { LineChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import { Table2 } from "lucide-react";
import { t } from "./locale";
import { time, type Sample } from "./model";
use([LineChart, TooltipComponent, GridComponent, SVGRenderer]);

export function Trend({
  history,
  showTable,
  span,
  setSpan,
}: {
  history: Sample["history"];
  showTable: (b: HTMLElement, rows: Sample["history"]) => void;
  span: number;
  setSpan: (n: number) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const api = useRef<ReturnType<typeof init> | null>(null);
  const selected = useRef(span);
  const cutoff = Date.parse(history.at(-1)!.at) - span * 60000;
  const rows = history.filter((p) => Date.parse(p.at) >= cutoff);
  const end = rows.length - 1;
  const pct = (n: number | null) => (n == null ? "—" : n + "%");
  const last = rows.at(-1)!;
  function cursor(n: number) {
    const i = (selected.current = Math.max(0, Math.min(n, end)));
    api.current?.dispatchAction({
      type: "showTip",
      seriesIndex: 0,
      dataIndex: i,
    });
    element.current?.setAttribute("aria-valuenow", String(i));
    element.current?.setAttribute(
      "aria-valuetext",
      (rows[i].gap ? t("Sampling gap") : time(rows[i].at)) +
        " vCore " +
        pct(rows[i].cpu) +
        " " +
        t("Memory") +
        " " +
        pct(rows[i].memory),
    );
  }
  useLayoutEffect(() => {
    const view = init(element.current!, undefined, { renderer: "svg" });
    api.current = view;
    const observer = new ResizeObserver(() => view.resize());
    observer.observe(element.current!);
    return () => {
      observer.disconnect();
      view.dispose();
      api.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    motion.sync();
    selected.current = end;
    const style = getComputedStyle(element.current!);
    const color = (name: string) => style.getPropertyValue("--" + name).trim();
    const axisLabel = {
      color: color("sub"),
      fontFamily: "Geist",
      fontSize: 11,
      hideOverlap: true,
    };
    api.current?.setOption({
      animation: !matchMedia("(prefers-reduced-motion: reduce)").matches,
      animationDuration: 600,
      animationDurationUpdate: 420,
      animationEasingUpdate: "cubicOut",
      grid: { left: 40, top: 10, bottom: 28, right: 21 },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: color("paper"),
        borderWidth: 0,
        textStyle: { color: color("ink") },
        valueFormatter: pct,
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: rows.map((p) => (p.gap ? t("Sampling gap") : time(p.at))),
        axisTick: { show: false },
        axisLine: { show: false },
        axisLabel: { ...axisLabel, showMaxLabel: true },
      },
      yAxis: {
        type: "value",
        min: 0,
        max: 100,
        interval: 25,
        axisLabel: { ...axisLabel, formatter: "{value}%" },
        splitLine: { lineStyle: { color: color("rule"), type: "dashed" } },
      },
      series: (["cpu", "memory"] as const).map((key, i) => ({
        id: key,
        type: "line",
        name: i ? t("Memory") : "vCore",
        smooth: 0.28,
        showSymbol: rows.length === 1,
        data: rows.map((p) => p[key]),
        color: color(i ? "aqua" : "blue"),
        lineStyle: { width: 2.6, type: i ? "dashed" : "solid" },
        areaStyle: { opacity: 0.085 },
      })),
    });
  }, [history, span]);
  return (
    <section className="chart panel" data-glass=".50">
      <div className="row">
        <h2>{t("Resource allocation")}</h2>
        <div className="segments">
          {[5, 15, 30].map((n) => (
            <button
              key={n}
              aria-pressed={span === n}
              onClick={() => setSpan(n)}
            >
              {n}m
            </button>
          ))}
        </div>
      </div>
      <div className="legend">
        <span>
          vCore <b>{pct(last.cpu)}</b>
        </span>
        <span>
          {t("Memory")} <b>{pct(last.memory)}</b>
        </span>
        <button
          className="more ml-auto"
          title={t("Data table")}
          aria-label={t("Data table")}
          onClick={(e) => showTable(e.currentTarget, rows)}
        >
          <Table2 size={16} />
        </button>
      </div>
      <div
        id="plot"
        ref={element}
        role="slider"
        aria-label={t("Time")}
        tabIndex={0}
        aria-valuemin={0}
        aria-valuemax={end}
        aria-valuenow={end}
        onFocus={() => cursor(end)}
        onBlur={() => api.current?.dispatchAction({ type: "hideTip" })}
        onKeyDown={(e) => {
          if (e.key === "Escape")
            api.current?.dispatchAction({ type: "hideTip" });
          if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
            e.preventDefault();
            cursor(selected.current + (e.key === "ArrowLeft" ? -1 : 1));
          }
        }}
      />
    </section>
  );
}
