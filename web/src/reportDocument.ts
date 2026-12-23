import type { Bundle, Condition, SafeReport } from "./reportExport.ts";

export type Language = "zh" | "en";
type Translator = (zh: string, en: string) => string;
const escapeHtml = (s: unknown) =>
  String(s ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const sec = (n: number | null) =>
  n == null ? "—" : (n / 1000).toFixed(Number.isInteger(n) ? 3 : 4) + " s";
const stamp = (iso: string | null) =>
  iso ? iso.slice(0, 19).replace("T", " ") : "—";
const clock = (n: number | null) =>
  n == null ? "—" : new Date(n).toISOString().slice(11, 23);
function table(labels: string[], body: unknown[][]) {
  const render = (row: unknown[], tag: string) =>
    "<tr>" +
    row.map((cell) => `<${tag}>${escapeHtml(cell)}</${tag}>`).join("") +
    "</tr>";
  return `<div class="table"><table><thead>${render(labels, "th")}</thead><tbody>${body.map((row) => render(row, "td")).join("")}</tbody></table></div>`;
}
export function changeText(n: number | null, l: Translator) {
  if (n == null) return "—";
  return n === 0
    ? l("持平", "No change")
    : (n > 0 ? l("缩短 ", "Faster by ") : l("增加 ", "Slower by ")) +
        sec(Math.abs(n));
}
export function conditionLabel(name: Condition, l: Translator) {
  return {
    cluster: l("集群", "Cluster"),
    execution: l("执行环境", "Execution environment"),
    queue: l("队列", "Queue"),
    order: l("模板或顺序", "Jobs or order"),
    input: l("输入内容", "Input content"),
    critical: l("关键作业", "Critical job"),
    limit: l("并发上限", "Concurrency"),
    budget: l("最多提交的作业数", "Budget"),
    repeats: l("组数", "Pairs"),
    deadlineSeconds: l("关键作业时限", "Deadline"),
  }[name];
}
function jobName(k: string, l: Translator) {
  const names: Record<string, string> = {
    keywords: l("搜索热词", "Search terms"),
    access: l("访问日志", "Access logs"),
    sales: l("销售额统计", "Category sales"),
    daily: l("每日订单", "Daily orders"),
    wordcount: l("词频统计", "Word count"),
  };
  return names[k] ?? "—";
}
export function comparisonNote(bundle: Bundle, l: Translator) {
  const delta = bundle.comparison;
  if (!delta) return "";
  if (!delta.comparable)
    return l(
      "条件或核验结果不满足复跑对比要求。两份记录分别列出，不计算跨实验差值。",
      "Different workloads or incomplete validation. Both records are shown independently.",
    );
  return (
    l("对照实验减当前实验。", "Reference minus current. ") +
    (delta.changes.includes("deadlineSeconds")
      ? l(
          "时限有变化，按时次数不能直接比较。",
          "Deadlines differ. On-time counts are not directly comparable. ",
        )
      : "") +
    l("不同时间的运行负载可能不同。", "Workloads may vary over time.")
  );
}
function cross(bundle: Bundle, l: Translator) {
  const d = bundle.comparison,
    base = bundle.reference,
    current = bundle.current;
  if (!d || !base) return "";
  const values = (r: SafeReport) => [
    r.experiment,
    r.conditions.limit,
    r.conditions.deadlineSeconds == null
      ? "—"
      : r.conditions.deadlineSeconds + " s",
    sec(r.summary.total.serialMs),
    sec(r.summary.total.parallelMs),
    sec(r.summary.critical.parallelMs),
  ];
  return `<section><h2>${l("复跑对照", "Run comparison")}</h2><p>${l("变化项", "Changed conditions")} · ${d.changes.map((k) => conditionLabel(k, l)).join(" / ") || l("配置一致", "Same settings")}</p>
 ${table(
   [
     l("实验", "Experiment"),
     l("上限", "Limit"),
     l("时限", "Deadline"),
     l("A 整批", "A batch"),
     l("B 整批", "B batch"),
     l("B 关键作业完成时间", "B critical"),
   ],
   [
     values(base),
     values(current),
     ...(d.comparable
       ? [
           [
             l("本次变化", "Change"),
             "—",
             "—",
             changeText(d.serialSavedMs, l),
             changeText(d.parallelSavedMs, l),
             changeText(d.criticalSavedMs, l),
           ],
         ]
       : []),
   ],
 )}
 <p class="muted">${comparisonNote(bundle, l)}</p></section>`;
}

function summary(r: SafeReport, l: Translator) {
  const { validation: v, conditions: c, summary: s } = r;
  if (!v.comparable)
    return `<div class="note"><strong>${l("证据不足，无法比较", "Insufficient evidence")}</strong>
 <p>${escapeHtml(v.reasons.join(" · "))}</p>${l("仅展示已有观测。未执行或缺失的数据以横线表示。", "Recorded observations only. Dashes indicate missing values.")}</div>`;
  const a = s.total.serialMs!,
    b = s.total.parallelMs!,
    delta = s.total.savedMs!;
  const critical = r.jobs.find((x) => x.critical)!;
  const label = (i: number) =>
    i ? l("B 并发", "B Parallel") : l("A 串行", "A Serial");
  const bars = [a, b]
    .map(
      (n, i) =>
        `<div class="bar"><b>${label(i)}</b><div><i style="width:${(100 * n) / Math.max(a, b)}%"></i></div><b>${sec(n)}</b></div>`,
    )
    .join("");
  const many = c.repeats !== 1;
  const criticalRows = (["serialMs", "parallelMs"] as const).map((k, i) => [
    label(i),
    sec(critical.wait[k]),
    sec(critical.duration[k]),
    sec(s.critical[k]),
    c.deadlineSeconds == null
      ? l("未设", "None")
      : r.rounds.filter((x, n) => n % 2 === i && x.onTime).length +
        " / " +
        c.repeats,
  ]);
  const slower = r.jobs.filter((j) => j.duration.savedMs! < 0).length;
  const conclusion = many
    ? l(
        "各项按策略单独取中位数，不能将各列中位数直接相加。",
        "Each median is independent. Do not add the median columns.",
      )
    : l(
        "并发时，关键作业的提交前等待",
        "In B, the wait before the critical job was submitted was ",
      ) +
      changeText(critical.wait.savedMs, l).toLowerCase() +
      l("，自身用时", ", its run time was ") +
      changeText(critical.duration.savedMs, l).toLowerCase() +
      l("，从本轮开始到作业完成的时间", " and delivery was ") +
      changeText(s.critical.savedMs, l).toLowerCase() +
      l("。", ".");
  return `<section class="hero"><div><div class="caps">${many ? l("整批耗时 · 中位数", "Batch time · medians") : l("整批耗时 · 单组", "Batch time · single pair")}</div>
 <strong>${changeText(delta, l)}</strong><p>${l("加速比", "Speedup")} ${s.speedup?.toFixed(3)}×　${l("降幅", "Reduction")} ${(100 * s.reduction!).toFixed(2)}%</p></div>
 <div>${bars}</div></section>
 <section><h2>${l("关键作业完成时间", "Critical delivery")} · ${jobName(critical.template, l)}</h2>
 ${table([l("策略", "Strategy"), l("提交前等待", "Wait"), l("作业用时", "Run time"), l("从轮次开始到完成", "Delivery"), l("按时轮数", "On time")], criticalRows)}
 <p>${conclusion}</p></section>
 <section><h2>${l("各作业用时", "Time per job")}</h2>
 ${table(
   [
     l("作业", "Job"),
     "A",
     "B",
     l("并发后变化", "Change in B"),
     l("完成时间变化", "Delivery change"),
   ],
   r.jobs.map((j) => [
     jobName(j.template, l),
     sec(j.duration.serialMs),
     sec(j.duration.parallelMs),
     changeText(j.duration.savedMs, l),
     changeText(j.delivery.savedMs, l),
   ]),
 )}
 <p>${l("其中 ", "In B, ")}${slower}/${r.jobs.length} ${l("项的作业用时更长。", "jobs took longer.")}</p></section>`;
}

function evidence(r: SafeReport, l: Translator) {
  const pair = (x: number | null, y: number | null) =>
    String(x ?? "—") + " / " + String(y ?? "—");
  const heading = l("轮次", "Round");
  const resources = r.rounds.map((x) => {
    const issues = [
      ...new Set(
        [...x.cluster.reasons, ...x.queue.reasons, x.load.reason].filter(
          Boolean,
        ),
      ),
    ];
    if (x.gaps) issues.push(x.gaps + l(" 处断点", " gaps"));
    if (x.truncated) issues.push(l("已截断", "Truncated"));
    return [
      x.round,
      pair(x.load.memoryMB, x.load.vcores),
      pair(x.cluster.memoryMB, x.cluster.vcores),
      pair(x.queue.memoryMB, x.queue.vcores),
      x.points,
      issues.join(" · ") || l("连续", "Continuous"),
    ];
  });
  const apps = r.rounds.flatMap((_, i) =>
    r.jobs.flatMap((j) => j.observations[i].apps),
  );
  const groups = r.rounds
    .map((x, i) => {
      const start = clock(x.startMs);
      const jobs = r.jobs.map((j) => {
        const o = j.observations[i];
        return [
          o.ref,
          jobName(j.template, l),
          clock(o.submittedMs),
          sec(o.waitMs),
          sec(o.durationMs),
          sec(o.deliveryMs),
          o.issue || o.timeReason || (o.outputRows ?? "—"),
          o.apps.length,
        ];
      });
      return `<section class="round"><h3>${x.round}　·　${start} UTC　·　${l("整批", "Batch")} ${sec(x.totalMs)}　·　${l("关键作业完成时间", "Critical")} ${sec(x.criticalMs)} ${x.onTime == null ? "" : x.onTime ? l("按时", "On time") : l("超时", "Late")}</h3>
   ${table([l("证据", "Ref"), l("作业", "Job"), l("提交时刻", "Submitted"), l("等待", "Wait"), l("用时", "Run"), l("完成时间", "Delivery"), l("输出行 / 异常", "Rows / Issue"), l("应用数", "Apps")], jobs)}</section>`;
    })
    .join("");
  return `<section><h2>${l("起点负载与资源峰值", "Initial load and observed peaks")}</h2>
 ${table([heading, l("起点", "Initial"), l("集群峰值", "Cluster peak"), l("队列峰值", "Queue peak"), l("采样数", "Samples"), l("缺失或中断", "Coverage")], resources)}
 <p class="muted">${l("内存 / 核数（MB / vCores）。两项分别取最大值，包含其他作业。目标采样间隔", "Memory / cores (MB / vCores). Independent peaks include other jobs. Target interval")} ${r.rounds[0].periodMs} ms · ResourceManager</p></section>
 <div class="appendix"><h2>${l("逐轮证据", "Evidence by round")}　·　${r.experiment}</h2>
 <p class="muted">${l("首项提交为本轮起点。等待 + 作业用时 = 从轮次开始到完成。作业用时包含提交后排队、执行与输出核验。", "Delivery = wait from first submission + run time. Run time includes queueing and validation.")}</p>
 ${groups}
 ${
   apps.length
     ? `<h2>${l("YARN 应用时间", "YARN application times")} · UTC</h2>
 <div class="apps">${apps.map((a) => `<span><b>${a.alias}</b>　${clock(a.startedMs)} – ${clock(a.finishedMs)}</span>`).join("")}</div>
 <p class="muted">${l("区间为 YARN 记录的起止时刻，包含等待，不能视为纯执行时间。", "YARN start and finish timestamps include wait time.")}</p>`
     : ""
 }
 <section><h2>${l("输入文件与摘要", "Input versions and hashes")}</h2>
 ${r.jobs.map((j, k) => `<div class="hash"><b>J${k + 1}　${jobName(j.template, l)}　·　${j.rows} ${l("行", "rows")}</b><code>SHA-256　${j.sha256 ?? "—"}</code></div>`).join("")}
 </section></div>`;
}
function detail(r: SafeReport, l: Translator, reference: boolean) {
  const c = r.conditions;
  const load =
    c.loadComparison === "MATCHED"
      ? l("各轮起点指标一致。", "Starting metrics match. ")
      : c.loadComparison === "VARIED"
        ? l("各轮起点负载不同。", "Starting loads differ. ")
        : l("部分起点负载缺失。", "Some starting loads are missing. ");
  return `<article><header><div class="brand"><strong>YarnPilot</strong><span>${l("真实历史  /  脱敏副本", "Recorded runs  /  Redacted copy")}　·　${r.experiment}</span></div>
 <h1>${reference ? l("对照实验", "Reference experiment") : l("串行与并发性能报告", "Serial and parallel performance")}</h1>
 <p class="muted">${stamp(r.started)} — ${stamp(r.ended)} UTC　·　${r.state}　·　${l("已核对", "Verified")} ${r.validation.verified}/${r.validation.planned}</p>
 <p>${l("集群", "Cluster")} ${c.cluster}　/　${l("队列", "Queue")} ${c.queue}　·　A ×1　B ×${c.limit}　·　${c.repeats} ${l("组", c.repeats === 1 ? "pair" : "pairs")}　·　${l("提交上限", "Budget")} ${c.budget}　·　${l("时限", "Deadline")} ${c.deadlineSeconds == null ? "—" : c.deadlineSeconds + " s"}</p>
 </header>
 ${r.validation.inputsMatched != null ? `<p>${l("输入核对通过","Inputs matched")} ${r.validation.inputsMatched}/${r.validation.planned} · ${l("输出与预期一致","Outputs matched")} ${r.validation.outputsMatched}/${r.validation.planned}</p>` : ""}
 ${summary(r, l)}
 ${table([l("轮次","Round"),l("独立集群 · 等待","Dedicated · Wait"),l("连续稳定 / 要求","Stable / Required"),l("运行中检查","Runtime checks"),l("启动后重叠","Post-launch overlap"),l("作业峰值（按应用）","Peak launched jobs"),l("观察到 AM 限制","AM limit observed"),l("环境异常","Environment issue")],
 r.rounds.map(x=>[x.round,sec(x.environment?.waitMs ?? null),x.environment ? `${x.environment.stable} / ${x.environment.required}` : "—",x.environment?.runtimeChecks ?? "—",x.launchOverlap == null ? "—" : x.launchOverlap ? l("是","Yes") : l("否","No"),x.peakLaunchedJobs ?? "—",x.amBlocked ? l("是","Yes") : "—",x.environment?.issue || "—"]))}
 <p class="note">${load}${l("结果只描述这次实验，不能据此确定最优并发数。", "These results describe this experiment only and do not determine an optimal concurrency level.")}</p>
 ${evidence(r, l)}
 </article>`;
}
const styles = `
*{box-sizing:border-box}body{background:#eef3f6;color:#122c40;font:14px/1.6 system-ui,"Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums;margin:0;padding:30px 12px}
main{max-width:962px;margin:auto;background:white;padding:40px 54px;box-shadow:0 12px 60px #172f4814;border-radius:24px}
.brand,.bar,.hash{display:flex;justify-content:space-between;align-items:center;gap:12px}
.brand{padding-bottom:16px;border-bottom:2px solid #103e51;font-size:12px;color:#466176;flex-wrap:wrap}
.brand strong{color:#08766f;font-size:20px;font-weight:760;letter-spacing:-.8px}
h1{font-size:28px;margin:20px 0 4px;letter-spacing:-.03em}p{margin:6px 0}h2{font-size:18px;margin:22px 0 12px;break-after:avoid}h3{font-size:13px;margin:16px 0 6px}
.muted,footer{color:#526777;font-size:13px}
.hero{display:grid;grid-template-columns:1fr 1.5fr;align-items:center;gap:20px;background:linear-gradient(105deg,#e6f5f1,#edf4fc);padding:20px 25px;border-radius:18px;margin:19px 0}
.hero strong{font-size:26px;letter-spacing:-.02em}.hero p{font-size:13px;margin:0}.caps{color:#05675f;font-size:12px;font-weight:650}
.bar{font-size:13px;margin:11px 0}.bar b{min-width:64px}.bar b:last-child{text-align:right;min-width:78px}.bar div{flex:1;border-radius:8px;background:#dae4ef;height:12px}.bar i{display:block;height:100%;background:#3c6aca;border-radius:inherit}.bar:last-child i{background:#078376}
.apps{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,296px),1fr));font-size:12px;gap:4px 10px}.apps span{break-inside:avoid}.table{overflow:auto}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:right;padding:8px;white-space:nowrap;border-bottom:1px solid #dde6ea}th{background:#f0f5f8;color:#395266;font-weight:600}td:first-child,th:first-child{text-align:left}td:first-child{font-weight:600}
.note{background:#f5f8fa;border-left:3px solid #117c79;padding:10px 15px;margin:16px 0;font-size:13px}
.hash{border-bottom:1px solid #dde6ea;padding:7px 0;font-size:12px;flex-wrap:wrap}.hash code{font:11px/1.6 monospace;overflow-wrap:anywhere}footer,article~article{margin-top:30px}footer{border-top:2px solid #dce5ea;padding-top:10px}
@media screen and (max-width:740px){main{padding:18px}body{padding:0}h1{font-size:22px}.hero{grid-template-columns:1fr;gap:5px;padding:16px}.bar{gap:4px}.hash{display:block}.hash code{display:block}}
@page{size:A4;margin:14mm}
@media print{*{print-color-adjust:exact}body,main{margin:0;padding:0;max-width:none;background:white;box-shadow:none;font-size:10pt}h1{font-size:19pt;margin:12px 0 3px}h2{font-size:13pt;margin:14px 0 7px}h3,p,.muted,.note,footer,.hero p{font-size:9pt}.hero{margin:12px 0;padding:12px 16px}.hero strong{font-size:18pt}.note{padding:8px;margin:10px 0}.apps{font-size:8pt;gap:1px 8px}.table{overflow:visible}table{font-size:8.5pt}td,th{padding:5px;white-space:normal;overflow-wrap:anywhere}.hash{gap:3px;font-size:8pt}.hash code{font-size:7.5pt}tr,.round,.hero,.hash,footer,.note,section:not(:has(tr:nth-child(6))){break-inside:avoid}.appendix,article~article{break-before:page}}
`;
export function html(bundle: Bundle, lang: Language) {
  const l: Translator = (zh, en) => (lang === "zh" ? zh : en);
  const policy = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  // Build the standalone document's metadata separately from the live app head.
  const metadata = [
    ["name", "viewport", "width=device-width, initial-scale=1"],
    ["http-equiv", "Content-Security-Policy", policy],
  ]
    .map(
      ([attribute, name, value]) =>
        `<meta ${attribute}="${name}" content="${escapeHtml(value)}">`,
    )
    .join("");
  return `<!doctype html><html lang="${lang}"><head><meta charset="UTF-8">${metadata}
 <title>YarnPilot · ${bundle.current.experiment} · ${l("实验报告", "Experiment report")}</title><style>${styles}</style></head><body><main>
 ${detail(bundle.current, l, false)}
 ${cross(bundle, l)}
 ${bundle.reference ? detail(bundle.reference, l, true) : ""}
 <footer><b>YarnPilot · ${l("口径与复核", "Method and verification")} · v1</b>
 <p>${l("平台计时。整批从首项提交至末项结束。加速比 = A/B，降幅 = (A−B)/A。多组按策略分别取中位数。横线表示缺失或不适用。", "Platform timing, first submission to final completion. Speedup = A/B. Reduction = (A−B)/A. Medians per strategy. Dashes indicate missing or inapplicable data.")}</p>
 <p>${l("在本机性能分析中按实验短编号和 R轮次-J作业位置核对。应用别名按证据内顺序编号。真实名称、连接、日志与输出正文已省略。", "Match the short experiment ID and R(round)-J(job) references in the local analysis. Application aliases retain evidence order. Names, connections, logs and output content are omitted.")}</p></footer>
 </main></body></html>`;
}
