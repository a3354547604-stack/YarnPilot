// One indicator per track. Its nose and tail follow different springs.
window.motion = (() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const tracks = new Map();
  const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
  let serial = 0;

  // Closed-form damped oscillator. Keep velocity on a change of destination.
  function step(s, goal, dt, drag, speed) {
    const offset = s.x - goal;
    const fade = Math.exp(-drag * dt);
    const cos = Math.cos(speed * dt);
    const sin = Math.sin(speed * dt) / speed;
    const tangent = s.v + drag * offset;
    s.x = goal + fade * (cos * offset + sin * tangent);
    s.v =
      fade * (cos * tangent - speed * speed * sin * offset) -
      drag * (s.x - goal);
    if (
      reduced.matches ||
      (Math.abs(s.x - goal) < 0.035 && Math.abs(s.v) < 0.35)
    ) {
      s.x = goal;
      s.v = 0;
    }
    return s.x;
  }

  function createLens(track) {
    const id = "lens-" + serial++;
    track.insertAdjacentHTML(
      "afterbegin",
      `<svg class="lens" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="${id}" x2="0" y2="1">
          <stop stop-color="var(--cap)"/><stop offset=".54" stop-color="var(--core)"/>
          <stop offset=".9" stop-color="var(--foot)"/><stop offset="1" stop-color="var(--cap)"/>
        </linearGradient>
        <linearGradient id="${id}-rim" x2=".34" y2="1">
          <stop stop-color="#fff" stop-opacity=".96"/><stop offset=".4" stop-color="#fff" stop-opacity=".48"/>
          <stop offset=".76" stop-color="#709db9" stop-opacity=".12"/><stop offset="1" stop-color="#fff" stop-opacity=".86"/>
        </linearGradient>
        <radialGradient id="${id}-glint" cy="0" r=".57">
          <stop stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <path fill="url(#${id})" stroke="url(#${id}-rim)" stroke-width="1.25"/>
      <path fill="url(#${id}-glint)"/>
    </svg>`,
    );
    const lens = track.firstElementChild;
    const [body, glint] = lens.querySelectorAll("path");
    const gleam = lens.querySelector("radialGradient");
    const spring = () => ({ x: 0, v: 0 });
    const head = spring(),
      tail = spring(),
      width = spring(),
      lift = spring();
    let buttons, selected, size, top, height, grip, start, frame, lastTime;
    const center = (b) => b.offsetLeft + b.offsetWidth / 2;
    function measure(snap = false) {
      buttons = Array.from(track.querySelectorAll("button"));
      selected = buttons.find((b) =>
        b.matches('[aria-current="page"],[aria-pressed="true"]'),
      );
      lens.style.visibility = selected ? "" : "hidden";
      if (!selected || !selected.offsetHeight) return;
      size = Math.max(
        track.clientWidth,
        buttons.at(-1).offsetLeft +
          buttons.at(-1).offsetWidth +
          buttons[0].offsetLeft,
      );
      top = selected.offsetTop;
      height = selected.offsetHeight;
      if (snap || !start || reduced.matches) {
        head.x = tail.x = center(selected);
        width.x = selected.offsetWidth;
        lift.x = head.v = tail.v = width.v = lift.v = 0;
        start = true;
      }
      animate();
    }
    // Two circular ends joined by tangent cubic curves. As the ends separate,
    // the fluid narrows through the middle and pools at the leading edge.
    function paint() {
      const radius = height / 2 - 0.65;
      const edge = width.x / 2 - 0.7;
      const lead = head.x - tail.x;
      const energy = Math.min(1, Math.abs(lead) / (height * 0.85));
      const behind = clamp(lead, -width.x * 1.05, width.x * 1.05);
      const mid = top + height / 2;
      const stretch = width.x * (0.055 * lift.x + 0.04 * energy);
      const left = Math.max(1, head.x - edge - stretch - Math.max(0, behind));
      const right = Math.min(
        size - 1,
        head.x + edge + stretch - Math.min(0, behind),
      );
      const tip = radius * (1 + lift.x * 0.13 + energy * 0.055);
      const end = radius * (1 + lift.x * 0.12 - energy * 0.29);
      const a = lead > 0 ? end : tip,
        b = lead > 0 ? tip : end;
      const x = left + a,
        y = right - b;
      const gap = Math.max(0, y - x);
      const neck = x + gap * (0.5 - Math.sign(lead) * 0.08 * energy);
      const reach = gap * 0.16;
      const narrow = (a + b) * 0.5 * (1 - 0.68 * energy);
      const path = `M ${x} ${mid - a}
        C ${x + reach} ${mid - a} ${neck - reach} ${mid - narrow} ${neck} ${mid - narrow}
        S ${y - reach} ${mid - b} ${y} ${mid - b}
        A ${b} ${b} 0 0 1 ${y} ${mid + b}
        C ${y - reach} ${mid + b} ${neck + reach} ${mid + narrow} ${neck} ${mid + narrow}
        S ${x + reach} ${mid + a} ${x} ${mid + a}
        A ${a} ${a} 0 0 1 ${x} ${mid - a}Z`;
      body.setAttribute("d", path);
      glint.setAttribute("d", path);
      gleam.setAttribute("cx", 0.34 + 0.54 * Math.tanh(head.v / 450));
      glint.setAttribute(
        "opacity",
        Math.min(1, 0.26 + energy * 0.7 + 0.45 * lift.x),
      );
      lens.style.setProperty("--lift", Math.max(0, lift.x * 0.65 + energy));
    }
    function tick(now) {
      frame = 0;
      if (!selected || !track.isConnected || !track.offsetHeight) return;
      const dt = clamp((now - lastTime) / 1000, 0, 0.08);
      lastTime = now;
      const goal = grip?.moving ? grip.x : center(selected);
      const targetWidth = selected.offsetWidth;
      const raised = grip && !reduced.matches ? 1 : 0;
      step(head, goal, dt, grip?.moving ? 44 : 16, 15);
      step(tail, goal, dt, grip?.moving ? 17 : 12, 6);
      step(width, targetWidth, dt, 16, 11);
      step(lift, raised, dt, 15, 18);
      paint();
      if (
        head.x !== goal ||
        tail.x !== goal ||
        width.x !== targetWidth ||
        lift.x !== raised
      )
        frame = requestAnimationFrame(tick);
    }
    function animate() {
      if (frame) return;
      lastTime = performance.now();
      tick(lastTime);
    }
    // Drag with mouse, pen or touch. Leave vertical gestures to the browser.
    const local = (e) =>
      e.clientX - track.getBoundingClientRect().left + track.scrollLeft;
    track.addEventListener("pointerdown", (e) => {
      const button = e.target.closest("button");
      if (
        !selected ||
        !button ||
        !e.isPrimary ||
        e.button !== 0 ||
        (e.pointerType === "touch" && track.scrollWidth > track.clientWidth)
      )
        return;
      grip = { id: e.pointerId, from: local(e) };
      animate();
    });
    track.addEventListener("pointermove", (e) => {
      if (grip?.id !== e.pointerId) return;
      const x = local(e);
      if (!grip.moving && Math.abs(x - grip.from) < 5) return;
      if (!grip.moving) {
        track.setPointerCapture(e.pointerId);
        grip.moving = true;
        track.classList.add("dragging");
      }
      grip.x = clamp(x, center(buttons[0]), center(buttons.at(-1)));
      animate();
    });
    function release(e) {
      if (!grip || (e.pointerId != null && grip.id !== e.pointerId)) return;
      const { moving, x } = grip;
      grip = null;
      track.classList.remove("dragging");
      if (moving && e.type === "pointerup") {
        const nearest = buttons.reduce((a, b) =>
          Math.abs(center(a) - x) < Math.abs(center(b) - x) ? a : b,
        );
        nearest.focus({ preventScroll: true });
        nearest.click();
      }
      animate();
    }
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
    track.addEventListener("keydown", (e) => {
      const i = buttons.indexOf(e.target);
      if (i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
      const next = {
        ArrowLeft: i - 1,
        ArrowRight: i + 1,
        Home: 0,
        End: buttons.length - 1,
      }[e.key];
      if (next == null) return;
      e.preventDefault();
      buttons[(next + buttons.length) % buttons.length].focus();
    });
    const observer = new ResizeObserver(() => measure(true));
    observer.observe(track);
    measure(true);
    return {
      measure,
      destroy() {
        observer.disconnect();
        cancelAnimationFrame(frame);
        window.removeEventListener("pointerup", release);
        window.removeEventListener("pointercancel", release);
        window.removeEventListener("blur", release);
      },
    };
  }

  function sync() {
    for (const [element, control] of tracks) {
      if (!element.isConnected || element.closest("[inert],[hidden]")) {
        control.destroy();
        tracks.delete(element);
      }
    }
    document
      .querySelectorAll(
        "#workspace nav,#workspace .segments,#inspector:not([hidden]) .presets",
      )
      .forEach((element) => {
        if (tracks.has(element)) tracks.get(element).measure();
        else tracks.set(element, createLens(element));
      });
  }
  document.fonts.ready.then(() =>
    tracks.forEach((control) => control.measure(true)),
  );
  reduced.addEventListener("change", sync);
  // Keep the incoming controls live. The outgoing surface is inert and exists
  // only outside the crest. Both text masks follow the same radius as the GPU.
  function transition(trigger, update) {
    optics.finish();
    const workspace = document.querySelector("#workspace");
    const main = workspace.querySelector("main");
    if (
      !main ||
      !trigger ||
      !optics.available ||
      reduced.matches ||
      scrollY > 0
    ) {
      update();
      return;
    }
    const source = trigger.getBoundingClientRect();
    const x = source.left + source.width / 2;
    const y = source.top + source.height / 2;
    const includeHeader = !trigger.closest("nav");
    const top = workspace.querySelector("header");
    const box = (includeHeader ? top : main).getBoundingClientRect();
    const night = document.body.classList.contains("night");
    const old = document.createElement("div");
    if (includeHeader) old.append(top.cloneNode(true));
    update();
    // History changes can update filters without replacing the current view.
    if (main === workspace.querySelector("main")) return;
    old.append(main);
    const current = includeHeader ? workspace : workspace.querySelector("main");
    const next = current.getBoundingClientRect();
    old.inert = true;
    old.setAttribute("aria-hidden", "true");
    old.className = "outgoing " + (night ? "night" : "day");
    Object.assign(old.style, {
      left: box.left + "px",
      top: box.top + "px",
      width: box.width + "px",
    });
    old.querySelectorAll("[id]").forEach((el) => {
      if (el.id === "plot") el.classList.add("plot");
      for (const attr of ["fill", "stroke", "clip-path"])
        old
          .querySelectorAll(`[${attr}="url(#${el.id})"]`)
          .forEach((node) => node.setAttribute(attr, `url(#old-${el.id})`));
      el.id = "old-" + el.id;
    });
    document.body.append(old);
    const mask = (
      rect,
      from,
      to,
    ) => `radial-gradient(circle at ${x - rect.left}px ${y - rect.top}px,
      ${from} calc(var(--crest) - 18px), ${to} calc(var(--crest) + 18px))`;
    old.style.maskImage = mask(box, "transparent", "black");
    current.style.maskImage = mask(next, "black", "transparent");
    const onFrame = (r) => {
      old.style.setProperty("--crest", r + "px");
      current.style.setProperty("--crest", r + "px");
    };
    onFrame(0);
    optics.flow(x, y, {
      onFrame,
      onEnd() {
        old.remove();
        current.style.removeProperty("mask-image");
        current.style.removeProperty("--crest");
      },
    });
  }

  // The first front starts at the logo, leaving the glass and traces behind it.
  window.addEventListener(
    "opticsready",
    () => {
      const workspace = document.getElementById("workspace");
      workspace.classList.remove("arriving");
      const logo = workspace.querySelector(".brand svg");
      if (!logo || !optics.available || reduced.matches || scrollY) return;
      const box = logo.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      workspace.style.maskImage = `radial-gradient(circle at ${x - workspace.offsetLeft}px ${y}px,
      black calc(var(--crest,0px) - 20px), transparent calc(var(--crest,0px) + 55px))`;
      optics.flow(x, y, {
        intro: true,
        onFrame: (r) => workspace.style.setProperty("--crest", r + "px"),
        onEnd() {
          workspace.style.removeProperty("mask-image");
          workspace.style.removeProperty("--crest");
        },
      });
      workspace.querySelectorAll("#plot .trace").forEach((line, i) => {
        line.animate(
          { clipPath: ["inset(-10% 100% -10% 0)", "inset(-10% -5% -10% 0)"] },
          {
            duration: 650,
            delay: 225 + i * 70,
            fill: "backwards",
            easing: "cubic-bezier(.35,0,.15,1)",
          },
        );
      });
      workspace.querySelectorAll(".strip i").forEach((bar, i) => {
        bar.animate(
          { scale: ["1 0", "1 1"] },
          {
            duration: 410,
            delay: 340 + i * 10,
            fill: "backwards",
            easing: "cubic-bezier(.23,1.55,.45,1)",
          },
        );
      });
    },
    { once: true },
  );
  document.addEventListener("pointerover", (event) => {
    const card = event.target.closest("#workspace section[data-glass]");
    if (
      event.pointerType === "mouse" &&
      card &&
      !card.contains(event.relatedTarget)
    )
      optics.flow(event.clientX, event.clientY, {
        wake: true,
        amplitude: 0.48,
      });
  });
  document.addEventListener("pointerdown", (event) => {
    if (
      event.isPrimary &&
      event.button === 0 &&
      event.target.closest("#workspace")
    )
      optics.flow(event.clientX, event.clientY);
  });
  return { sync, transition };
})();
