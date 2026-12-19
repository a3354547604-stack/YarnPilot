const root = document.querySelector("#workspace");
const panel = document.querySelector("#inspector");
const dialog = document.querySelector("dialog");
let page = 0,
  state = 0,
  range = 30,
  english = false,
  dark = false;
const t = (zh, en) => (english ? en : zh);
const pages = () => [
  t("集群概览", "Overview"),
  t("作业列表", "Applications"),
  t("节点监控", "Nodes"),
  t("队列监控", "Queues"),
  t("设置", "Settings"),
];
const states = () => [
  t("在线", "Online"),
  t("空闲", "Idle"),
  t("采集过期", "Stale"),
  t("离线", "Offline"),
  t("加载中", "Loading"),
];
const paths = {
  overview: "M3 4h7v7H3zM14 4h7v4h-7zM3 15h7v5H3zM14 12h7v8h-7z",
  jobs: "M8 5h13M8 12h13M8 19h13M3 5h.4M3 12h.4M3 19h.4",
  nodes: "M4 3h16a1 1 0 0 1 1 1v5H3V4a1 1 0 0 1 1-1ZM3 14h18v6H3zM6 6h1M6 17h1",
  queue: "m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  settings:
    "M9 4l1-2h4l1 2 3 1 2 0 2 4-2 2v2l2 2-2 4-3-.3-2 1-1 2h-4l-1-2-2-1-3 .3-2-4 2-2v-2L2 9l2-4 3 .3zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
  cpu: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3",
  memory:
    "M3 5h18a1 1 0 0 1 1 1v11H2V6a1 1 0 0 1 1-1ZM6 9v4M10 9v4M14 9v4M18 9v4M5 17v2M10 17v2M15 17v2M20 17v2",
  pulse: "M2 12h5l3-9 4 18 3-9h5",
  moon: "M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1",
  tune: "M3 6h3M10 6h11M3 12h11M18 12h3M3 18h5M12 18h9M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M12 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  close: "M6 6l12 12M18 6 6 18",
  right: "m9 6 6 6-6 6",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  arrow: "M4 12h16M14 6l6 6-6 6",
  down: "m6 9 6 6 6-6",
  world:
    "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2Q3 12 12 22Q21 12 12 2",
  hive: "m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10",
  mr: "M4 6h16M4 12h16M4 18h16M7 4v4M13 10v4M17 16v4",
};
const icon = (name, size = 19) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7"><path d="${paths[name]}"/></svg>`;
const logo = `<svg width="41" height="40" viewBox="0 0 41 40" aria-hidden="true"><defs><linearGradient id="wing" x2=".9" y2="1"><stop stop-color="#03c6ae"/><stop offset="1" stop-color="#00518f"/></linearGradient></defs>
<path fill="url(#wing)" d="M2 17 36 3q4-1 2 3L22 36q-2 3-3-1l-3-10L32 9 12 22 3 20Q-1 19 2 17Z"/><path d="m16 25 3 10 3-12L32 9Z" fill="#054d68"/></svg>`;
const samples = {
  cpu: [
    19, 25, 31, 31, 37, 31, 44, 50, 56, 50, 44, 44, 38, 31, 38, 44, 56, 50, 44,
    50, 56, 62, 50, 44, 50, 56, 63, 56, 50, 56, 62.5,
  ],
  mem: [
    37, 44, 39, 53, 57, 54, 63, 78, 71, 68, 57, 58, 53, 46, 52, 67, 73, 68, 70,
    78, 82, 87, 82, 66, 61, 69, 75, 79, 73, 65, 70,
  ],
};
const queues = [
  ["production", 24, 20, 3, 1],
  ["analytics", 10, 8, 3, 0],
  ["default", 6, 0, 0, 0],
];
const apps = [
  "OrderAggregation",
  "AccessLogAnalysis",
  "SalesByCategory",
  "SearchWordCount",
  "RevenueDaily",
  "ProductViews",
  "SessionCount",
  "VisitsByHour",
  "SalesWeekly",
].map((name, i) => ({
  name,
  id: "application_1765792800000_00" + (48 - i),
  type: i % 4 ? "MapReduce" : "Hive",
  queue: queues[[0, 1, 0, 2, 0, 1, 0, 1, 0][i]][0],
  status: [0, 0, 1, 2, 0, 0, 0, 0, 3][i],
  duration: [
    "02:18",
    "03:42",
    "04:01",
    "00:12",
    "05:40",
    "06:44",
    "07:13",
    "09:21",
    "08:39",
  ][i],
}));
const active = (value) => (state === 1 ? 0 : value);
const statusBadge = (text, type = "green") =>
  `<span class="badge ${type}">${text}</span>`;
const goLink = (label, index) =>
  `<button class="more" onclick="go(${index})">${label} ${icon("arrow", 15)}</button>`;
function topbar() {
  return `<header><div class="brand">${logo}YarnPilot</div>
 <nav data-glass=".05">${pages()
   .map(
     (label, i) =>
       `<button aria-current="${page === i ? "page" : "false"}" onclick="go(${i})">${icon(["overview", "jobs", "nodes", "queue", "settings"][i], 17)}${i === 0 ? t("概览", "Overview") : label}</button>`,
   )
   .join("")}</nav>
 <div class="actions">
 <div data-glass=".08" class="appearance"><button aria-label="${t("切换主题", "Theme")}" onclick="theme(this)">${icon(dark ? "sun" : "moon")}</button><button aria-label="${t("English", "中文")}" onclick="language(this)">${t("EN", "中")}</button></div>
 <button data-glass=".12" onclick="openPanel(this)" id="tune" class="tune" aria-label="${t("玻璃调节", "Glass")}">${icon("tune", 18)}${t("玻璃调节", "Glass")}</button></div></header>`;
}
function title() {
  return `<div class="heading"><div><div class="cluster">${icon("queue", 16)} lab-hadoop <span>/</span> ${t("模拟数据", "Mock data")}</div><div class="headline"><h1>${pages()[page]}</h1>
 <label class="switch">${statusBadge(states()[state], ["green", "blue", "amber", "red", "blue"][state])}${icon("down", 14)}
 <select aria-label="${t("模拟集群状态", "Mock cluster state")}" onchange="state=this.selectedIndex;render()">${states()
   .map((s, i) => `<option ${i === state ? "selected" : ""}>${s}</option>`)
   .join("")}</select></label></div></div>
 <div class="timestamp" data-glass=".18">${icon("clock", 16)}${state >= 3 ? t("无可用采样", "No sample") : t("最后采样", "Last sample") + " 14:30:00 UTC+8"}</div></div>`;
}
function pathFor(data, width, height, max = 100) {
  const points = data.map((value, i) => [
    (i * width) / (data.length - 1),
    height * (1 - value / max),
  ]);
  let path = "M" + points[0].join(" ");
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i],
      [px, py] = points[i - 1];
    const offset = (x - px) * 0.38;
    path += ` C ${px + offset} ${py},${x - offset} ${y},${x} ${y}`;
  }
  return path;
}
function curve(data, w, h, color, id, wide = false) {
  const path = pathFor(data, w, h);
  return `<defs><linearGradient id="${id}" x2="0%" y2="100%"><stop stop-color="${color}" stop-opacity="${wide ? 0.23 : 0.3}"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
 <g class="trace"><path d="${path}V${h}H0Z" fill="url(#${id})"/><path d="${path}" stroke="${color}" fill="none" stroke-width="${wide ? 2.6 : 2.1}" stroke-linejoin="round" stroke-linecap="round" ${wide ? 'vector-effect="non-scaling-stroke"' : ""}/></g>
 ${wide ? `<circle cx="${w}" cy="${h * (1 - data.at(-1) / 100)}" r="4.4" fill="${color}" stroke="var(--paper)" stroke-width="2"/>` : ""}`;
}
function metrics() {
  const items = [
    [
      "nodes",
      t("活跃节点", "Active nodes"),
      4,
      "/ 4",
      "var(--green)",
      [60, 60, 60, 60, 60, 60],
    ],
    [
      "pulse",
      t("运行中应用", "Running apps"),
      active(6),
      "",
      "var(--indigo)",
      [22, 22, 40, 61, 38, 45, 29, 65, 74, 48, 55, 75],
    ],
    [
      "cpu",
      t("已分配 vCore", "Allocated vCores"),
      active(10),
      "/ 16",
      "var(--blue)",
      samples.cpu.slice(-15),
    ],
    [
      "memory",
      t("已分配内存", "Allocated memory"),
      active(28),
      "/ 40 GiB",
      "var(--aqua)",
      samples.mem.slice(-15),
    ],
  ];
  return `<div class="metrics">${items
    .map(
      (
        [symbol, name, val, unit, color, data],
        i,
      ) => `<section class="metric" data-glass=".16" style="--accent:${color}">
 <div class="metricName"><span class="symbol">${icon(symbol, 18)}</span>${name}</div>
 <div class="metricValue"><strong>${val}</strong>${unit}
 ${i === 0 ? `<div class="nodes">${[1, 2, 3, 4].map(() => "<i></i>").join("")}</div>` : `<svg class="spark" viewBox="-2 -2 98 42">${curve(data.map(active), 94, 38, color, "spark" + i)}</svg>`}</div>
 </section>`,
    )
    .join("")}</div>`;
}
function trends() {
  return `<div class="pair">
 <section data-glass=".50" class="chart panel">
 <div class="row"><h2>${t("资源分配趋势", "Resource allocation")}</h2>
 <div class="segments">${[5, 15, 30].map((n) => `<button aria-pressed="${range === n}" onclick="period(${n})">${n}m</button>`).join("")}</div></div>
 <div class="legend"><span>vCore <b>${active(62.5)}%</b></span><span>${t("内存", "Memory")} <b>${active(70)}%</b></span></div>
 <div id="plot" tabindex="0" role="slider" aria-label="${t("方向键选择时间", "Select sample")}" aria-valuemin="0" aria-valuemax="${range}"></div>
 </section>
 <section data-glass=".46" class="panel allocation"><div class="row"><h2>${t("队列内存", "Queue memory")}</h2>${goLink(t("详情", "Details"), 3)}</div>
 <div class="capacity"><strong>${active(28)} <small>/ 40 GiB</small></strong><span>${t("可用", "Free")} ${40 - active(28)} GiB</span></div>
 <div class="strip">${Array.from({ length: 40 }, (_, i) => `<i style="--fill:${i < active(20) ? "var(--aqua)" : i < active(28) ? "var(--blue)" : "var(--track)"}"></i>`).join("")}</div>
 <div class="queueList">${queues.map(([name, limit, used], i) => `<div class="row"><span class="queueName" style="--dot:var(--${["aqua", "blue", "quiet"][i]})">${name}</span><span><b>${active(used)}</b> / ${limit} GiB</span></div>`).join("")}</div></section></div>`;
}
function drawPlot() {
  const plot = document.querySelector("#plot");
  if (!plot) return;
  const w = plot.clientWidth - 62,
    h = plot.clientHeight - 40;
  if (w < 80 || h < 30) return;
  const series = [samples.cpu, samples.mem].map((arr) => arr.map(active));
  const stamp = (i) => "14:" + String(i).padStart(2, "0");
  const x = (i) => (w * i) / range;
  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const y = (i * h) / 4;
    grid += `<text x="-10" y="${y + 4}" text-anchor="end">${100 - 25 * i}%</text><path d="M0 ${y}H${w}" stroke="var(--rule)" stroke-dasharray="3 4"/>`;
  }
  const ticks = series[0].map(
    (_, i) => `<text y="${h + 25}" text-anchor="middle">${stamp(i)}</text>`,
  );
  plot.setAttribute("aria-valuemax", range);
  plot.innerHTML = `<svg width="100%" height="100%"><g transform="translate(40 10)" fill="var(--sub)" font-size="11.5">${grid}
    <g class="minutes">${ticks.join("")}</g>
    <clipPath id="plot-area"><rect x="0" y="-6" width="${w + 6}" height="${h + 12}"/></clipPath>
    <g clip-path="url(#plot-area)">${curve(series[0], w, h, "var(--blue)", "cpu", true)}${curve(series[1], w, h, "var(--aqua)", "ram", true)}</g>
  </g></svg><div hidden class="tip"></div>`;
  // 以最新采样为锚点，仅缩放时间轴。切换中途再次点击时从当前视窗继续。
  const svg = plot.firstElementChild;
  const traces = svg.querySelectorAll(".trace");
  const labels = svg.querySelectorAll(".minutes text");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const from = Number(plot.dataset.span) || range;
  const start = performance.now();
  const duration = 440;
  let zooming = from !== range;
  let hoverX;
  function zoom(now) {
    if (!svg.isConnected) return;
    const p =
      !zooming || reduced.matches
        ? 1
        : Math.min(1, Math.max(0, now - start) / duration);
    const span = range * (from / range) ** ((1 - p) ** 3 * (1 + 3 * p));
    plot.dataset.span = span;
    const scale = 30 / span;
    for (const line of traces)
      line.setAttribute(
        "transform",
        `translate(${w * (1 - scale)} 0) scale(${scale} 1)`,
      );
    // 前后两档共用的刻度常亮，其他刻度分段交替，避免缩放中标签重叠。
    const spacing = w / span;
    const medium = w < 440 ? 5 : 3;
    const [a, b, mix] =
      span < 15
        ? [w < 200 ? 5 : 1, medium, (span - 5) / 10]
        : [medium, w < 440 ? 10 : 5, (span - 15) / 15];
    const step = mix < 0.5 ? a : b;
    const fade = Math.min(Math.abs(2 * mix - 1), (step * spacing - 36) / 4);
    labels.forEach((label, i) => {
      const left = w - (30 - i) * spacing;
      const shared = i % a === 0 && i % b === 0;
      const opacity = i % step ? 0 : Math.min(1 + left / 12, shared ? 1 : fade);
      label.style.display = opacity <= 0 ? "none" : "";
      if (opacity > 0) {
        label.setAttribute("x", left);
        label.setAttribute("opacity", opacity);
      }
    });
    zooming = p < 1;
    if (zooming) requestAnimationFrame(zoom);
    else if (hoverX != null) pick(hoverX);
  }
  zoom(start);
  const tip = plot.lastElementChild;
  let index = range;
  function locate(i, show = true) {
    index = Math.min(range, Math.max(0, i));
    const minute = 30 - range + index;
    const [cpu, mem] = series.map((arr) => arr[minute]);
    plot.setAttribute("aria-valuenow", index);
    plot.setAttribute(
      "aria-valuetext",
      stamp(minute) +
        " vCore " +
        cpu +
        "% " +
        t("内存", "Memory") +
        " " +
        mem +
        "%",
    );
    tip.hidden = !show;
    const left = 40 + x(index);
    tip.style.left = left + "px";
    tip.innerHTML = `<span style="top:${10 + h * (1 - cpu / 100)}px"></span><span style="top:${10 + h * (1 - mem / 100)}px"></span><div style="left:${Math.max(-left, Math.min(x(index) < w / 2 ? 10 : -160, plot.clientWidth - left - 150))}px">${stamp(minute)} UTC+8<br>vCore · ${cpu}%<br>${t("内存", "Memory")} · ${mem}%</div>`;
  }
  locate(range, false);
  function pick(clientX) {
    const offset = clientX - plot.getBoundingClientRect().left - 40;
    locate(Math.round((offset * range) / w));
    hoverX = null;
  }
  plot.onpointermove = plot.onpointerdown = (e) => {
    if (zooming) hoverX = e.clientX;
    else pick(e.clientX);
  };
  plot.onpointerleave = plot.onblur = () => {
    hoverX = null;
    tip.hidden = true;
  };
  plot.onfocus = () => {
    if (zooming) zoom(start + duration);
    locate(index);
  };
  plot.onkeydown = (e) => {
    if (e.key === "Escape") tip.hidden = true;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      locate(index + (e.key === "ArrowRight" ? 1 : -1));
    }
  };
}
function table(title, headers, rows, more = "") {
  return `<section class="panel listing" data-glass=".61"><div class="row"><h2>${title}</h2>${more}</div>
 ${rows.length ? `<div class="scroll"><table><thead><tr>${headers.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<p class="empty">${t("当前时段暂无应用", "No applications in this time range")}</p>`}</section>`;
}
function status(code) {
  return statusBadge(
    [
      t("运行中", "Running"),
      t("等待中", "Pending"),
      t("失败", "Failed"),
      t("成功", "Succeeded"),
    ][code],
    ["green", "amber", "red", "blue"][code],
  );
}
function applications(compact) {
  const rows =
    state === 1
      ? []
      : apps
          .slice(0, compact ? 4 : 9)
          .map((job, i) => [
            `<button class="app" onclick="inspect(${i}, this)"><span class="appIcon ${job.type}">${icon(job.type === "Hive" ? "hive" : "mr", 16)}</span>${job.name}</button>`,
            status(job.status),
            job.type,
            job.queue,
            `<code>${job.id}</code>`,
            job.duration,
          ]);
  return table(
    compact
      ? t("最近应用", "Recent applications")
      : t("所有应用", "All applications"),
    [
      t("应用名称", "Application"),
      t("状态", "Status"),
      t("类型", "Type"),
      t("队列", "Queue"),
      "Application ID",
      t("耗时", "Elapsed"),
    ],
    rows,
    compact ? goLink(t("全部作业", "View all"), 1) : "",
  );
}
function inspect(index, trigger) {
  const job = apps[index];
  dialog.innerHTML = `<div class="row"><h2>${job.name}</h2><button aria-label="Close" onclick="popovers.close(dialog)">${icon("close")}</button></div><p><code>${job.id}</code></p>
 <div class="row">${job.type} · ${job.queue} · ${job.duration} ${status(job.status)}</div>
 <p class="sub">${t("模拟数据", "Mock data")} / lab-hadoop</p>`;
  popovers.open(dialog, trigger);
}
function content() {
  if (page === 4)
    return `<section class="panel config" data-glass=".54">
 <div class="row">${t("集群", "Cluster")}<b>lab-hadoop · ${t("模拟数据", "Mock data")}</b></div>
 <div class="row">${t("界面语言", "Language")}<button onclick="language(this)">${t("中文 → English", "English → 中文")}</button></div>
 <div class="row">${t("外观", "Appearance")}<button onclick="theme(this)">${dark ? t("切换浅色", "Light mode") : t("切换深色", "Dark mode")}</button></div>
 <div class="row">${t("液态玻璃", "Liquid Glass")}<button onclick="openPanel(this)">${t("调节参数", "Adjust settings")} ${icon("tune")}</button></div></section>`;
  if (state === 4)
    return `<div class="skeleton"><div></div><div></div><div></div></div>`;
  if (state === 3)
    return `<section class="panel empty" data-glass=".6"><h2>${t("无法连接集群", "Cluster unavailable")}</h2><p>${t("请检查 ResourceManager 地址及网络连接。", "Check your ResourceManager address and connection.")}</p><button onclick="state=0;render()">${t("恢复模拟连接", "Restore simulation")}</button></section>`;
  if (page === 0) return metrics() + trends() + applications(true);
  if (page === 1) return applications(false);
  if (page === 2)
    return table(
      t("工作节点", "Workers"),
      [
        t("节点", "Node"),
        t("状态", "Status"),
        t("已分配内存", "Allocated memory"),
        t("已分配 vCore", "Allocated vCores"),
      ],
      [8, 8, 6, 6].map((used, i) => [
        "worker-0" + (i + 1),
        statusBadge(t("正常", "Healthy")),
        active(used) + " / 10 GiB",
        active([3, 3, 2, 2][i]) + " / 4",
      ]),
    );
  return table(
    t("容量与分配", "Capacity and allocation"),
    [
      t("队列", "Queue"),
      t("配额", "Quota"),
      t("已分配", "Allocated"),
      t("运行中", "Running"),
      t("等待中", "Pending"),
    ],
    queues.map(([name, limit, used, running, pending]) => [
      name,
      limit + " GiB",
      active(used) + " GiB",
      active(running),
      active(pending),
    ]),
  );
}
function period(n) {
  if (range === n) return;
  range = n;
  document
    .querySelectorAll("#workspace .segments button")
    .forEach((button) =>
      button.setAttribute(
        "aria-pressed",
        String(button.textContent === n + "m"),
      ),
    );
  drawPlot();
  motion.sync();
}
function language(trigger) {
  english = !english;
  motion.transition(trigger, render);
  if (!panel.hidden) showControls();
}
function theme(trigger) {
  dark = !dark;
  motion.transition(trigger, render);
}
function go(i) {
  if (i === page) return;
  page = i;
  scrollTo(0, 0);
  motion.transition(root.querySelectorAll("nav button")[i], render);
}
function render() {
  optics.finish();
  const refreshHeader = document.documentElement.lang !== t("zh-CN", "en");
  document.body.classList.toggle("night", dark);
  document.documentElement.lang = t("zh-CN", "en");
  document.title = "YarnPilot · " + pages()[page];
  const stale =
    state === 2
      ? `<div class="warning">${t("连续 3 次采样失败，显示最后一次有效数据。", "Three missed samples. Showing the last available data.")}</div>`
      : "";
  if (!root.firstElementChild || refreshHeader) {
    const refocus = root.querySelector(".appearance button:last-child:focus");
    root.innerHTML = topbar();
    if (refocus)
      root
        .querySelector(".appearance button:last-child")
        .focus({ preventScroll: true });
  } else {
    root
      .querySelectorAll("nav button")
      .forEach((b, i) =>
        b.setAttribute("aria-current", page === i ? "page" : "false"),
      );
    root.querySelector(".appearance button").innerHTML = icon(
      dark ? "sun" : "moon",
    );
    root.querySelector("main").remove();
  }
  root.insertAdjacentHTML(
    "beforeend",
    `<main>${title()}${stale}${content()}</main>`,
  );
  motion.sync();
  drawPlot();
  optics.schedule();
}
const fields = [
  ["refractionHeight", "折射带宽", "Height", 0, 60, 0.5],
  ["refractionAmount", "折射强度", "Amount", 0, 120, 0.5],
  ["backdropShrink", "背景缩放", "Backdrop shrink", 0, 0.5, 0.01],
  ["dispersion", "色散", "Dispersion", -1, 1, 0.01],
  ["frost", "磨砂模糊", "Blur", 0, 30, 0.5],
  ["refractionFitsShape", "小尺寸自适应", "Fit small shapes"],
  ["highlight", "高光", "Glint", 0, 2, 0.01],
  ["contourStrength", "轮廓强度", "Border", 0, 1, 0.01],
  ["contourDirectionality", "轮廓方向性", "Directionality", 0, 1, 0.01],
  ["bevelShadowStrength", "内阴影", "Inner shadow", 0, 1, 0.001],
  ["tintAmount", "染色强度", "Tint", 0, 1, 0.01],
];
function showControls(keepTrack = false) {
  const previous = keepTrack && panel.querySelector(".presets");
  const settings = optics.settings;
  const buttons = [
    t("山湖", "Alpine"),
    t("标准", "Regular"),
    t("清透", "Clear"),
    t("透镜", "Loupe"),
  ];
  panel.innerHTML = `<div class="row"><h2>${t("液态玻璃", "Liquid Glass")}</h2><button aria-label="Close" onclick="closePanel()">${icon("close")}</button></div>
 <div class="presets">${buttons.map((name, i) => `<button onclick="preset(${i})" aria-pressed="${Object.keys(settings).every((k) => settings[k] === optics.presets[i][k])}">${name}</button>`).join("")}</div>
 <div class="controls">${fields
   .map(([key, zh, en, min, max, step]) => {
     const val = settings[key];
     if (typeof val === "boolean")
       return `<label class="row" title="${key}">${t(zh, en)}<input type="checkbox" data-key="${key}" ${val ? "checked" : ""}></label>`;
     return `<label title="${key}"><span class="row">${t(zh, en)}<output>${val}</output></span>
  <input data-key="${key}" type="range" min="${min}" max="${max}" step="${step}" value="${key === "dispersion" ? Math.cbrt(val / 2) : val}"></label>`;
   })
   .join("")}</div>
 <div class="row"><small>${optics.available ? "WebGL 2" : t("磨砂回退 · 需启用 WebGL 2", "Fallback · enable WebGL 2")}</small><button class="more" onclick="preset(0)">${t("恢复默认", "Reset")}</button></div>`;
  if (previous) {
    const replacement = panel.querySelector(".presets");
    previous
      .querySelectorAll("button")
      .forEach((btn, i) =>
        btn.setAttribute(
          "aria-pressed",
          replacement.children[i].getAttribute("aria-pressed"),
        ),
      );
    replacement.replaceWith(previous);
  }
  motion.sync();
  panel.querySelectorAll("input").forEach((input) => {
    input.disabled = !optics.available;
    function track() {
      if (input.type === "range")
        input.style.setProperty(
          "--progress",
          (100 * (input.value - input.min)) / (input.max - input.min) + "%",
        );
    }
    track();
    input.oninput = () => {
      track();
      panel
        .querySelectorAll(".presets button")
        .forEach((btn) => btn.setAttribute("aria-pressed", "false"));
      const key = input.dataset.key;
      let value = input.type === "checkbox" ? input.checked : +input.value;
      if (key === "dispersion")
        value = Math.abs(value) < 0.05 ? 0 : +(2 * value ** 3).toFixed(3);
      if (input.type !== "checkbox")
        input.previousElementSibling.querySelector("output").value = value;
      settings[key] = value;
      motion.sync();
      optics.save();
    };
  });
}
function preset(i) {
  Object.assign(optics.settings, optics.presets[i]);
  optics.save();
  showControls(true);
  panel.querySelectorAll(".presets button")[i].focus({ preventScroll: true });
}
function openPanel(trigger) {
  if (popovers.isOpen(panel)) return closePanel();
  showControls();
  popovers.open(panel, trigger);
  motion.sync();
}
function closePanel() {
  popovers.close(panel);
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !dialog.open && !panel.hidden) closePanel();
});
addEventListener("resize", drawPlot);
addEventListener("opticsready", () => {
  if (!panel.hidden) showControls();
});
document.fonts.ready.then(drawPlot);
render();
