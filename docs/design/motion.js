// One indicator per track. Its nose and tail follow different springs.
window.motion = (() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const tracks = new Map();
  const clamp = (x, min, max) => Math.min(max, Math.max(min, x));

  // Closed-form damped oscillator. Keep velocity on a change of destination.
  function step(s, goal, dt, drag, speed, epsilon = 0.12) {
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
      (Math.abs(s.x - goal) < epsilon && Math.abs(s.v) < epsilon * 24)
    ) {
      s.x = goal;
      s.v = 0;
    }
    return s.x;
  }

  function createLens(track) {
    // Rasterize the three fills from one path, without invalidating SVG layout.
    const lens = document.createElement("canvas");
    lens.className = "lens";
    lens.setAttribute("aria-hidden", "true");
    const ctx = lens.getContext("2d");
    if (!ctx) return { measure() {}, destroy() {} };
    track.prepend(lens);
    const listeners = new AbortController();
    const listen = (target, name, fn) =>
      target.addEventListener(name, fn, { signal: listeners.signal });
    let colors, fill, centers, targetWidth, goalX, first, last, scale;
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
      centers = buttons.map(center);
      first = centers[0];
      last = centers.at(-1);
      goalX = centers[buttons.indexOf(selected)];
      targetWidth = selected.offsetWidth;
      size = Math.max(
        track.clientWidth,
        last + buttons.at(-1).offsetWidth / 2 + buttons[0].offsetLeft,
      );
      const ratio = Math.min(devicePixelRatio, 2);
      const bitmapWidth = Math.round(size * ratio);
      const bitmapHeight = Math.round(track.clientHeight * ratio);
      const resized =
        lens.width !== bitmapWidth || lens.height !== bitmapHeight || ratio !== scale;
      if (resized) {
        scale = ratio;
        lens.width = bitmapWidth;
        lens.height = bitmapHeight;
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
      }
      if (lens.style.width !== size + "px") lens.style.width = size + "px";
      const css = getComputedStyle(lens);
      const color = (key) => css.getPropertyValue("--" + key).trim();
      const nextColors = [
        color("cap"),
        color("shoulder") || color("core"),
        color("core"),
        color("foot"),
      ];
      const y = selected.offsetTop;
      const h = selected.offsetHeight;
      if (
        !resized &&
        !grip &&
        !frame &&
        start &&
        head.x === goalX &&
        tail.x === goalX &&
        width.x === targetWidth &&
        y === top &&
        h === height &&
        nextColors.every((value, i) => value === colors[i])
      )
        return;
      top = y;
      height = h;
      colors = nextColors;
      const [cap, shoulder, core, foot] = colors;
      fill = ctx.createLinearGradient(0, top, 0, top + height);
      fill.addColorStop(0, cap);
      fill.addColorStop(0.12, shoulder);
      fill.addColorStop(0.62, core);
      fill.addColorStop(0.92, foot);
      fill.addColorStop(1, cap);
      if (snap || !start || reduced.matches) {
        head.x = tail.x = goalX;
        width.x = targetWidth;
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
      // Draw in canvas coordinates. Avoid serializing and reparsing SVG data
      // for each position along the spring.
      const shape = new Path2D();
      shape.moveTo(x, mid - a);
      shape.bezierCurveTo(
        x + reach,
        mid - a,
        neck - reach,
        mid - narrow,
        neck,
        mid - narrow,
      );
      shape.bezierCurveTo(
        neck + reach,
        mid - narrow,
        y - reach,
        mid - b,
        y,
        mid - b,
      );
      shape.arc(y, mid, b, -Math.PI / 2, Math.PI / 2);
      shape.bezierCurveTo(
        y - reach,
        mid + b,
        neck + reach,
        mid + narrow,
        neck,
        mid + narrow,
      );
      shape.bezierCurveTo(
        neck - reach,
        mid + narrow,
        x + reach,
        mid + a,
        x,
        mid + a,
      );
      shape.arc(x, mid, a, Math.PI / 2, 1.5 * Math.PI);
      shape.closePath();
      // clearRect uses the scaled coordinate system. At browser zoom below
      // 100%, bitmap dimensions alone leave the previous selection behind.
      ctx.clearRect(0, 0, Math.ceil(lens.width / scale), Math.ceil(lens.height / scale));
      ctx.fillStyle = fill;
      ctx.fill(shape);
      const rim = ctx.createLinearGradient(
        left,
        top,
        left + 0.34 * (right - left),
        top + height,
      );
      rim.addColorStop(0, "#fffffff5");
      rim.addColorStop(0.4, "#ffffff7a");
      rim.addColorStop(0.76, "#709db91f");
      rim.addColorStop(1, "#ffffffdb");
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = rim;
      ctx.stroke(shape);

      // Highlights move in opposite directions in the lens's local coordinates.
      const tilt = Math.tanh(head.v / 450);
      ctx.save();
      ctx.clip(shape);
      ctx.translate(left, top);
      ctx.scale(right - left, height);
      const x1 = 0.38 + 0.38 * tilt,
        x2 = 0.64 - 0.34 * tilt;
      const gleam = ctx.createRadialGradient(x1, 0, 0, x1, 0, 0.57);
      gleam.addColorStop(0, "#fff");
      gleam.addColorStop(1, "#ffffff00");
      ctx.fillStyle = gleam;
      ctx.globalAlpha = clamp(0.26 + energy * 0.7 + lift.x * 0.45, 0, 1);
      ctx.fillRect(0, 0, 1, 1);
      const reflection = ctx.createRadialGradient(x2, 1.08, 0, x2, 1.08, 0.46);
      reflection.addColorStop(0, "#fff");
      reflection.addColorStop(0.36, "#bcfffbbd");
      reflection.addColorStop(1, "#6bcfff00");
      ctx.fillStyle = reflection;
      ctx.globalAlpha = clamp(0.48 + energy * 0.42 + lift.x * 0.27, 0, 1);
      ctx.fillRect(0, 0, 1, 1);
      ctx.restore();
    }
    function tick(now) {
      frame = 0;
      if (!selected || !track.isConnected || !height) return;
      const dt = clamp((now - lastTime) / 1000, 0, 0.08);
      lastTime = now;
      const goal = grip?.moving ? grip.x : goalX;
      const raised = grip && !reduced.matches ? 1 : 0;
      step(head, goal, dt, grip?.moving ? 44 : 16, 15);
      step(tail, goal, dt, grip?.moving ? 17 : 12, 6);
      step(width, targetWidth, dt, 16, 11);
      step(lift, raised, dt, 15, 18, 0.003);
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
    listen(track, "pointerdown", (e) => {
      const button = e.target.closest("button");
      if (
        !selected ||
        !button ||
        !e.isPrimary ||
        e.button !== 0 ||
        (e.pointerType === "touch" && track.scrollWidth > track.clientWidth)
      )
        return;
      const origin = track.getBoundingClientRect().left - track.scrollLeft;
      grip = { id: e.pointerId, from: e.clientX - origin, origin };
      animate();
    });
    listen(track, "pointermove", (e) => {
      if (grip?.id !== e.pointerId) return;
      const x = e.clientX - grip.origin;
      if (!grip.moving && Math.abs(x - grip.from) < 5) return;
      if (!grip.moving) {
        track.setPointerCapture(e.pointerId);
        grip.moving = true;
        track.classList.add("dragging");
      }
      grip.x = clamp(x, first, last);
      animate();
    });
    function release(e) {
      if (!grip || (e.pointerId != null && grip.id !== e.pointerId)) return;
      const { moving } = grip;
      grip = null;
      track.classList.remove("dragging");
      if (moving && e.type === "pointerup") {
        const box = track.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right ||
            e.clientY < box.top || e.clientY > box.bottom) {
          animate();
          return;
        }
        const x = e.clientX - box.left + track.scrollLeft;
        const closest = centers.reduce((a, b) =>
          Math.abs(a - x) < Math.abs(b - x) ? a : b,
        );
        const nearest = buttons[centers.indexOf(closest)];
        nearest.focus({ preventScroll: true });
        nearest.click();
      }
      animate();
    }
    listen(window, "pointerup", release);
    listen(window, "pointercancel", release);
    listen(window, "blur", release);
    listen(track, "lostpointercapture", (e) => {
      if (e.target === track) release(e);
    });
    listen(track, "keydown", (e) => {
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
    const observer = new ResizeObserver(() => {
      if (grip?.moving) release({ type: "resize" });
      measure(true);
    });
    observer.observe(track);
    measure(true);
    return {
      measure,
      destroy() {
        observer.disconnect();
        cancelAnimationFrame(frame);
        listeners.abort();
        track.classList.remove("dragging");
        lens.remove();
      },
    };
  }

  let scheduled = false;
  function sync() {
    // Several components may request measurement in the same React commit.
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(measureTracks);
  }
  function measureTracks() {
    scheduled = false;
    for (const [element, control] of tracks) {
      if (!element.isConnected || element.closest("[inert],[hidden]")) {
        control.destroy();
        tracks.delete(element);
      }
    }
    document
      .querySelectorAll(
        "#workspace nav:not([data-travel]),#workspace .segments,#inspector:not([hidden]) .presets",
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
  window.addEventListener(
    "opticsready",
    () => {
      const workspace = document.getElementById("workspace");
      if (reduced.matches || scrollY) return;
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
  return { sync };
})();
