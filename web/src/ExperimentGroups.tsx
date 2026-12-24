import { focusChoice } from "./ChoiceTrack";
import { GlassSelect } from "./GlassSelect";
import type { Experiment, Round, Spec } from "./Experiments";
import { say as l } from "./work";

export const planned = (s: Spec) => s.tasks.length * 2 * s.repeats;
export const roundId = (i: number) =>
  String(Math.floor(i / 2) + 1) + (i % 2 ? "B" : "A");
const seconds = (ms: number | null) =>
  ms === null ? "—" : (ms / 1000).toFixed(1) + " s";
export function delivery(r: Round) {
  if (r.criticalMs === null) return "";
  const status =
    r.onTime == null
      ? ""
      : r.onTime
        ? l(" · 按时", " · On time")
        : l(" · 超时", " · Late");
  return l("关键作业 ", "Critical ") + seconds(r.criticalMs) + status;
}

export function Limits({
  spec,
  set,
}: {
  spec: Spec;
  set: (v: Partial<Spec>) => void;
}) {
  return (
    <>
      <div className="plan-rounds">
        <div>
          <b>A</b>
          <span>{l("串行", "Serial")}</span>
          <span>{l("上一项完成后再提交下一项", "Submit one job at a time")}</span>
        </div>
        <div>
          <b>B</b>
          <span>{l("并发", "Parallel")}</span>
          <span>{l("最多同时提交 ", "Submit up to ")}{spec.limit}{l(" 项", " at once")}</span>
        </div>
      </div>
      {spec.tasks.length > 2 && (
        <div className="plan-parallel">
          <span>{l("B 轮并发上限", "Round B limit")}</span>
          <div role="group" aria-label={l("并发上限", "Parallel job limit")} onKeyDown={focusChoice}>
            {spec.tasks.slice(1).map((_, i) => (
              <button type="button" key={i} aria-pressed={spec.limit === i + 2}
                onClick={() => set({limit: i + 2})}>
                {i + 2}{l(" 项", " jobs")}
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="plan-hint">{l("先跑 A，再用同一批文件跑 B。集群资源不足时，B 轮也可能排队。", "A runs first. B reuses the same inputs. Jobs may still queue if resources are limited.")}</p>
      <div className="studio-controls exp-limits">
        <label>
          {l("对比次数", "Comparisons")}
          <GlassSelect
            value={spec.repeats}
            onChange={(repeats) => set({ repeats })}
            options={[1, 2, 3, 4, 5].map((n) => ({
              value: n,
              label: n + l(" 次 · 共 ", " × A/B · ") + n * 2 + l(" 轮", " rounds"),
            }))}
          />
        </label>
        <details className="plan-advanced" onInvalidCapture={e => { e.currentTarget.open = true; }}>
          <summary>{l("可选限制", "Optional limits")}</summary>
          <label>
            {l("整个实验最多运行多少次作业？", "Maximum submissions across all rounds")}
            <input
              type="number"
              required
              min={1}
              max={planned(spec)}
              value={spec.budget || ""}
              onChange={(e) => set({ budget: Number(e.target.value) })}
            />
          </label>
          <label>
            {l("星标作业应在几秒内完成？", "Starred job deadline in seconds")}
            <input
              type="number"
              min={1}
              max={86400}
              placeholder={l("不限", "Optional")}
              value={spec.deadlineSeconds ?? ""}
              onChange={(e) =>
                set({
                  deadlineSeconds:
                    e.target.value === "" ? null : Number(e.target.value),
                })
              }
            />
          </label>
          <p className="plan-hint">{l("同一项作业每运行一轮就计一次。默认跑完所有轮次。星标时限从本轮第一项作业提交起算，超时只做标记。", "Each job counts once per round. The deadline starts at the first submission in each round. Missing it is recorded without stopping the experiment.")}</p>
        </details>
      </div>
      <div className="plan-total" aria-live="polite">
        <span>{spec.tasks.length}{l(" 项作业 × ", " jobs × ")}{2 * spec.repeats}{l(" 轮", " rounds")}</span>
        <b>{l("计划运行 ", "Planned ")}{planned(spec)}{l(" 次作业", " jobs")}</b>
      </div>
      {(spec.budget !== planned(spec) || spec.deadlineSeconds !== null) &&
        <Allowance spec={spec} limitsOnly />}
    </>
  );
}

export function Allowance({ spec, item, limitsOnly }: { spec: Spec; item?: Experiment; limitsOnly?: boolean }) {
  const total = planned(spec),
    cap = spec.budget;
  const short = cap < total;
  return (
    <div className="exp-budget">
      <div>
        {!limitsOnly && (
          <>
            <b>
              {spec.repeats} {l("组", "pairs")} · {spec.repeats * 2}{" "}
              {l("轮", "rounds")}
            </b>
            <span>
              {l("计划 ", "Planned ")}
              {total} {l("次作业", "jobs")}
            </span>
          </>
        )}
        {(item || cap !== total) && <span>
          {item ? l("已提交 ", "Budget used ") : l("最多提交 ", "Job limit ")}
          {item ? item.used + " / " : ""}
          {cap}
        </span>}
        {spec.deadlineSeconds !== null && (
          <span>
            {l("星标作业时限 ", "Deadline ")}
            {spec.deadlineSeconds} s
          </span>
        )}
        {item &&
          [
            l("串行按时 ", "Serial on time "),
            l("并发按时 ", "Parallel on time "),
          ].map((title, index) => {
            const measured = item.rounds.filter(
              (r, i) => i % 2 === index && r.onTime != null,
            );
            if (!measured.length) return null;
            const count = measured.filter((r) => r.onTime).length;
            return (
              <span
                key={index}
                className={count < measured.length ? "exp-late" : "exp-ontime"}
              >
                {title}
                {count} / {measured.length}
              </span>
            );
          })}
      </div>
      {short && (
        <small className="exp-late">
          {item?.state === "BUDGET_EXHAUSTED"
            ? l(
                "已达提交上限，剩余作业未提交。",
                "Budget exhausted. Remaining jobs skipped.",
              )
            : l(
                "上限低于计划次数，部分作业会被跳过。",
                "This budget stops new submissions before all rounds finish.",
              )}
          {l(
            " 未完成全部轮次时不计算加速比。",
            " Incomplete runs have no speedup.",
          )}
        </small>
      )}
    </div>
  );
}

export function PairPicker({
  item,
  pair,
  choose,
}: {
  item: Experiment;
  pair: number;
  choose: (index: number) => void;
}) {
  if (item.spec.repeats === 1) return null;
  return (
    <div
      className="exp-pairs"
      onKeyDown={focusChoice}
      role="group"
      aria-label={l("查看分组", "View pair")}
    >
      {Array.from({ length: item.spec.repeats }, (_, index) => {
        const [a, b] = item.rounds.slice(index * 2, index * 2 + 2);
        const live = [a, b].some((r) => r.start && !r.end) && !item.ended;
        return (
          <button
            key={index}
            aria-pressed={pair === index}
            onClick={() => choose(index)}
          >
            <b>
              {l("第 ", "Pair ")}
              {index + 1}
              {l(" 组", "")}
            </b>
            <span>
              {live
                ? l("进行中", "Running")
                : seconds(a.elapsedMs) + " → " + seconds(b.elapsedMs)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function loadStatus(item: Experiment) {
  if (item.rounds.some((r) => r.load?.reason === "LEGACY"))
    return l("历史实验未采集", "Not collected in this version");
  if (item.rounds.some((r) => r.load?.reason))
    return l("部分指标缺失", "Some metrics missing");
  switch (item.loadComparison) {
    case "MATCHED":
      return l("各轮开始时负载一致", "Starting metrics match");
    case "VARIED":
      return l("各轮开始时负载不同", "Starting load differs");
    default:
      return item.ended
        ? l("部分轮次未执行", "Some rounds skipped")
        : l("等待后续轮次", "Awaiting remaining rounds");
  }
}
function reason(code: string) {
  const names: Record<string, string> = {
    LEGACY: "旧版未采集",
    PARTIAL: "缺少部分有效指标",
    TIMEOUT: "采集超时",
    DENIED: "无读取权限",
    SOURCE_CHANGED: "集群标识变化",
    UNREACHABLE: "连接失败",
    INVALID_RESPONSE: "指标格式异常",
    EMPTY: "响应为空",
    HTTP_ERROR: "服务响应异常",
  };
  return l(names[code] ?? code, code);
}

export function LoadTable({ item }: { item: Experiment }) {
  return (
    <details className="exp-details exp-load">
      <summary>
        {l("每轮开始前的集群负载", "Starting load")} · {loadStatus(item)}
      </summary>
      <div
        className="exp-load-grid"
        role="region"
        aria-label={l("集群负载明细", "Cluster load")}
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              {[
                l("轮次", "Round"),
                l("采集时间", "Sampled"),
                l("运行中", "Running"),
                l("排队", "Pending"),
                l("已分配 MB", "Allocated MB"),
                "vCores",
                l("活跃节点", "Active nodes"),
                l("缺失原因", "Missing data"),
              ].map((title) => (
                <th key={title}>{title}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {item.rounds.map(({ load }, i) => (
              <tr key={i}>
                <th>{roundId(i)}</th>
                <td>
                  {load?.at
                    ? new Date(load.at).toLocaleString(l("zh-CN", "en-GB"), {
                        hour12: false,
                      })
                    : "—"}
                </td>
                <td>{load?.running ?? "—"}</td>
                <td>{load?.pending ?? "—"}</td>
                <td>{load?.allocatedMB ?? "—"}</td>
                <td>{load?.vcores ?? "—"}</td>
                <td>{load?.activeNodes ?? "—"}</td>
                <td>
                  {load
                    ? reason(load.reason) || "—"
                    : l("未启动", "Not started")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>
        {l(
          "这里列出每轮首次提交前的读数。起点相同仍可能出现运行中的负载波动。",
          "Last reading before each round. Matching starts do not guarantee equal load throughout.",
        )}
      </small>
    </details>
  );
}
