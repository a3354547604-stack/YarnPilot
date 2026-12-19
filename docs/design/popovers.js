// Animate the glass perimeter. Keep the contents at their final typesetting width.
window.popovers = (() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const triggers = new WeakMap();
  const active = new Map();
  const isOpen = (el) =>
    (el instanceof HTMLDialogElement ? el.open : !el.hidden) &&
    el.dataset.flow !== "closing";

  function cancelDialog(event) {
    event.preventDefault();
    close(event.currentTarget);
  }

  function open(el, trigger) {
    if (isOpen(el)) return;
    triggers.set(el, trigger || document.activeElement.closest("button"));
    if (el instanceof HTMLDialogElement) {
      el.addEventListener("cancel", cancelDialog);
      if (!el.open) el.showModal();
    } else el.hidden = false;
    el.scrollTop = 0;
    morph(el, true);
    el.querySelector("button")?.focus({ preventScroll: true });
  }

  function close(el) {
    if (isOpen(el)) morph(el, false);
  }

  function morph(el, opening) {
    let trigger = triggers.get(el);
    if (!trigger?.isConnected) trigger = document.getElementById("tune");

    // Reverse from the shape currently on screen, even after rapid toggles.
    const previous = active.get(el);
    const current = el.getBoundingClientRect();
    const alpha = previous
      ? Number(getComputedStyle(el).getPropertyValue("--pop-content"))
      : Number(!opening);
    const opacity = previous
      ? Number(getComputedStyle(el).opacity)
      : Number(!opening);
    previous?.cancel();
    active.delete(el);
    delete el.dataset.flow;
    function finish() {
      active.delete(el);
      delete el.dataset.flow;
      el.style.removeProperty("--pop-width");
      if (opening) return;
      const restore =
        el.contains(document.activeElement) ||
        document.activeElement === document.body;
      if (el instanceof HTMLDialogElement) el.close();
      else el.hidden = true;
      if (restore) trigger?.focus({ preventScroll: true });
    }

    if (reduced.matches || !el.animate || !trigger) return finish();
    const anchor = trigger.getBoundingClientRect();
    const full = el.getBoundingClientRect();
    const from = previous || !opening ? current : anchor;
    const to = opening ? full : anchor;
    const inner =
      el.clientWidth - 2 * parseFloat(getComputedStyle(el).paddingLeft);
    el.style.setProperty("--pop-width", inner + "px");
    el.dataset.flow = opening ? "opening" : "closing";

    // The leading edge moves first. The trailing edge catches up on rebound.
    const mix = (a, b, p) => a + (b - a) * p;
    const dx = Math.tanh((to.left + to.right - from.left - from.right) / 360);
    const dy = Math.tanh((to.top + to.bottom - from.top - from.bottom) / 360);
    const frames = Array.from({ length: 41 }, (_, i) => {
      const t = i / 40;
      const u = t * (0.64 + 0.36 * t);
      const p = opening
        ? 1 - Math.exp(-8 * u) * (Math.cos(7 * u) + (8 / 7) * Math.sin(7 * u))
        : t * t * (3 - 2 * t);
      const wave = Math.max(0, 4 * p * (1 - p));
      const corner = (a) => 25 + wave * (48 + a * 23) + "px";
      const edge = (a, b, sign) =>
        mix(a, b, p + Math.sign(b - a) * sign * wave * 0.07);
      const left = edge(from.left, to.left, -1);
      const top = edge(from.top, to.top, -1);
      const width = edge(from.right, to.right, 1) - left;
      const bottom = edge(from.bottom, to.bottom, 1);
      const reveal = opening
        ? Math.max(0, Math.min(1, (t - 0.29) * 5))
        : Math.max(0, 1 - t * 4);
      return {
        transform: `translate3d(${left}px, ${top}px, 0)`,
        width: width + "px",
        height:
          (opening ? Math.min(bottom, innerHeight - 2) : bottom) - top + "px",
        borderRadius: [dx + dy, dy - dx, -dx - dy, dx - dy]
          .map(corner)
          .join(" "),
        opacity: opening
          ? mix(opacity, 1, Math.min(1, t * 7))
          : opacity * Math.min(1, (1 - t) * 4),
        "--pop-content": opening ? mix(alpha, 1, reveal) : alpha * reveal,
        "--pop-offset": (width - full.width) / 2 + "px",
        "--pop-wave": wave,
        "--pop-x": 50 + dx * (p - 0.5) * 120 + "%",
        "--pop-y": 50 + dy * (p - 0.5) * 120 + "%",
      };
    });
    const animation = el.animate(frames, {
      duration: opening ? 485 : 275,
      fill: "both",
    });
    active.set(el, animation);
    animation.onfinish = () => {
      if (active.get(el) !== animation) return;
      animation.cancel();
      finish();
    };
  }

  function settle() {
    for (const animation of active.values()) animation.finish();
  }
  addEventListener("resize", settle);
  reduced.addEventListener("change", settle);
  return { open, close, isOpen };
})();
