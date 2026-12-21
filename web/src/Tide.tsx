import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  getGlassEngine,
  whenGlassProgramReady,
} from "./vendor/liquid-glass/engine";
import {
  GlassLayer,
  type GlassOptics,
} from "./vendor/liquid-glass/glass-layer";
import artwork from "./tide.svg?raw";
import license from "./vendor/liquid-glass/LICENSE.txt?raw";

const preference = "yarnpilot.workspace.v1";
const url = (svg: string) =>
  "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
const morning = url(artwork);
// Bake the night palette into the image itself. CSS colour filters on the
// backdrop wouldn't appear in the pixels sampled by the refracting surfaces.
const evening = url(
  artwork.replace(
    "</svg>",
    '<rect width="1600" height="1000" fill="#022246" opacity=".75" /></svg>',
  ),
);

export function useTide(inSettings: boolean) {
  const [enabled, setEnabled] = useState(() => {
    try {
      return localStorage.getItem(preference) !== "alpine";
    } catch {
      return true;
    }
  });
  const [native, setNative] = useState(false);
  // The selection follows the click. Keep the current surfaces alive until
  // the wallpaper settles, so a reversal doesn't rebuild the header twice.
  const [pending, setPending] = useState<boolean | null>(null);
  const selected = pending ?? enabled;
  const blending = pending !== null;
  const switched = useRef(false);
  useLayoutEffect(() => {
    const layer = document.getElementById("alpine-world")!;
    if (pending === null) {
      layer.toggleAttribute("data-covered", enabled);
      return;
    }
    if (!inSettings) {
      setEnabled(selected);
      setPending(null);
      return;
    }
    // Keep the last painted scene under the tide while the destination
    // decodes. Reversing a CSS transition reuses its current opacity.
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let cancelled = false;
    let frame = 0;
    function finish() {
      if (cancelled) return;
      setEnabled(selected);
      setPending(null);
    }
    function reveal() {
      if (cancelled || frame) return;
      frame = requestAnimationFrame(() => {
        layer.toggleAttribute("data-covered", selected);
        Promise.allSettled(layer.getAnimations().map((a) => a.finished)).then(
          finish,
        );
      });
    }
    document.body.classList.add("theme-blend");
    reduce.addEventListener("change", finish);
    if (selected) {
      const art = document.querySelector<HTMLImageElement>("#tide-art")!;
      art.decode().then(reveal, reveal);
    } else if (enabled) {
      // Listen before switching renderers. A warm Alpine scene is ready
      // synchronously, the first visit waits for the local texture.
      window.addEventListener("opticsready", reveal, { once: true });
      optics.useExternalRenderer(null, true);
    } else reveal();
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      reduce.removeEventListener("change", finish);
      window.removeEventListener("opticsready", reveal);
      document.body.classList.remove("theme-blend");
    };
  }, [enabled, pending, selected, inSettings]);
  useLayoutEffect(() => {
    if (blending) return;
    document.body.classList.toggle("tide", enabled);
    if (!enabled) {
      setNative(false);
      optics.useExternalRenderer(null);
      return;
    }
    const activate = (ready: boolean) => {
      setNative(ready);
      optics.useExternalRenderer(ready);
      motion.sync();
    };
    const fallback = () => activate(false);
    const start = () => {
      try {
        activate(!!getGlassEngine());
      } catch {
        fallback();
      }
    };
    let cancel: (() => void) | void;
    if (switched.current) {
      try {
        cancel = whenGlassProgramReady(start);
      } catch {
        fallback();
      }
    } else start();
    window.addEventListener("glass-engine-lost", fallback);
    return () => {
      cancel?.();
      window.removeEventListener("glass-engine-lost", fallback);
    };
  }, [enabled, blending]);
  function choose(next: boolean) {
    if (next === selected) return;
    switched.current = true;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setPending(null);
      setEnabled(next);
    } else setPending(next);
    try {
      localStorage.setItem(preference, next ? "tide" : "alpine");
    } catch {
      /* Local storage is optional. */
    }
  }
  return { enabled, selected, native, choose, backdrop: enabled || inSettings };
}

export const TideContext = createContext({
  enabled: false,
  native: false,
  dark: false,
});
function refreshSurfaces(event: "glass-measure" | "glass-reposition") {
  document
    .querySelectorAll(".tide-skin[data-glass-host]")
    .forEach((e) => e.dispatchEvent(new Event(event)));
}
// Match object-fit: cover, taking only the artwork. Avoid a DOM walk, backing
// canvas and texture upload for every card on every pointer or wheel event.
function paintArtwork(back: CanvasRenderingContext2D, rect: DOMRect) {
  const art = document.querySelector<HTMLImageElement>("#tide-art");
  if (!art?.complete || !art.naturalWidth || !art.naturalHeight) return;
  const box = art.getBoundingClientRect();
  const k = Math.max(
    box.width / art.naturalWidth,
    box.height / art.naturalHeight,
  );
  const w = art.naturalWidth * k,
    h = art.naturalHeight * k;
  back.drawImage(
    art,
    box.x + (box.width - w) / 2 - rect.x,
    box.y + (box.height - h) / 2 - rect.y,
    w,
    h,
  );
}
export function TideBackdrop({ dark }: { dark: boolean }) {
  const { native } = useContext(TideContext);
  useLayoutEffect(() => {
    if (!native) return;
    // A long swipe gets occasional new samples, a short one just the final
    // position. Scrollend alone can fire for each individual wheel step.
    let timer = 0,
      sampled = 0,
      position = 0;
    const settle = () => {
      const now = performance.now();
      if (!timer) {
        sampled = now;
        position = scrollY;
      } else if (now - sampled >= 160 && Math.abs(scrollY - position) >= 90) {
        sampled = now;
        position = scrollY;
        refreshSurfaces("glass-reposition");
      }
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = 0;
        refreshSurfaces("glass-reposition");
      }, 96);
    };
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const finishBlends = () => {
      if (!reduce.matches) return;
      for (const layer of document.querySelectorAll(".tide-skin > canvas")) {
        for (const blend of layer.getAnimations()) blend.finish();
      }
    };
    window.addEventListener("scroll", settle, { passive: true });
    reduce.addEventListener("change", finishBlends);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", settle);
      reduce.removeEventListener("change", finishBlends);
    };
  }, [native]);
  // The renderer sees only this artwork. Inputs, application names and reports
  // stay outside the sampled picture, including when they scroll under the bar.
  return createPortal(
    <div id="tide-world" data-glass-skip="" aria-hidden="true">
      <img
        id="tide-art"
        src={dark ? evening : morning}
        onLoad={() => refreshSurfaces("glass-measure")}
        alt=""
        draggable={false}
      />
      <div className="tide-light" data-glass-skip="" aria-hidden="true" />
    </div>,
    document.body,
  );
}
export function GlassCredit() {
  return (
    <details className="glass-credit">
      <summary>Liquid Glass · bilalgursen · MIT</summary>
      <pre>{license}</pre>
    </details>
  );
}
function watch(fn: () => void) {
  window.addEventListener("glasssettings", fn);
  return () => window.removeEventListener("glasssettings", fn);
}
const snapshot = () => JSON.stringify(optics.settings);
type Kind = "navigation" | "panel" | "meter" | "tool";
export function TideSurface({ kind }: { kind: Kind }) {
  const { enabled, dark, native } = useContext(TideContext);
  if (!enabled) return null;
  return native ? (
    <Surface kind={kind} dark={dark} />
  ) : (
    <span className="tide-skin" aria-hidden="true" />
  );
}
function Surface({ kind, dark }: { kind: Kind; dark: boolean }) {
  const serialized = useSyncExternalStore(watch, snapshot);
  const { blur, tint, look } = useMemo(() => {
    const s = JSON.parse(serialized);
    const panel = kind === "panel",
      meter = kind === "meter",
      navigation = kind === "navigation";
    const tint = Math.min(
      0.9,
      (dark ? 0.16 : 0.035) +
        (panel ? 0.155 : navigation ? 0.115 : 0.025) +
        s.tintAmount * 0.59,
    );
    const blur = Math.max(0, s.frost * (panel ? 1.06 : meter ? 0.68 : 0.37));
    const look: GlassOptics = {
      bendMode: "bezel",
      // A zero-width bezel selects the library's other refraction model.
      // Keep a subpixel bezel and set its pull to zero instead.
      bendDepth: Math.max(
        0.0001,
        Math.min(
          1,
          (s.refractionHeight / (panel ? 92 : meter ? 44 : 25)) *
            (s.refractionFitsShape ? 1 : 1.42),
        ),
      ),
      refraction: s.refractionHeight
        ? s.refractionAmount / (panel ? 10 : meter ? 8 : 7)
        : 0,
      zoom: 1 + s.backdropShrink,
      // The two shaders read red and blue in opposite directions.
      dispersion: -2.5 * s.dispersion,
      saturation: panel ? 1.16 : 1.28,
      tintColor: dark ? "#051a32" : "#f6fdff",
      borderColor: "#ffffff",
      borderAlpha: s.contourStrength * (dark ? 0.58 : 1),
      borderWidth: 1.1,
      rimShine: Math.min(1, s.highlight * 0.86),
      light: s.highlight * 0.66,
      rim: 0.38 + s.contourDirectionality * 0.85,
      bevel: s.bevelShadowStrength * 7,
      shadow: 0,
      cursorLight: false,
      reflection: 0.7,
      // Only the artwork is sampled, so there are no neighbouring controls
      // to mirror on these rims or to crossfade when the palette changes.
      mirror: 0,
    };
    return { blur, tint, look };
  }, [kind, dark, serialized]);
  return (
    <span className="tide-skin" data-glass-host="" aria-hidden="true">
      <GlassLayer
        material="clear"
        wallpaper={paintArtwork}
        swell={false}
        pull={false}
        optics={look}
        blur={blur}
        tint={tint}
      />
    </span>
  );
}
// Refract the glass track once, below the real icons and labels. Duplicating
// text in a moving canvas makes it drift away from the DOM at fractional zoom.
export function paintNavGlass(ctx: CanvasRenderingContext2D, nav: HTMLElement) {
  const glass = nav.querySelector<HTMLCanvasElement>(".tide-skin > canvas");
  if (!glass?.width || !glass.height) return;
  const track = nav.getBoundingClientRect();
  const bounds = glass.getBoundingClientRect();
  ctx.drawImage(
    glass,
    bounds.left - track.left,
    bounds.top - track.top,
    bounds.width,
    bounds.height,
  );
}

export function navKeys(e: KeyboardEvent<HTMLElement>) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
  const i = buttons.indexOf(e.target as HTMLButtonElement);
  if (i < 0) return;
  const next = (
    {
      ArrowLeft: i - 1,
      ArrowRight: i + 1,
      Home: 0,
      End: buttons.length - 1,
    } as Record<string, number>
  )[e.key];
  if (next === undefined) return;
  e.preventDefault();
  buttons[(next + buttons.length) % buttons.length].focus({
    preventScroll: true,
  });
}
