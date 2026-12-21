import { useLayoutEffect, useReducer } from "react";
import { X } from "lucide-react";
import { t } from "./locale";
const fields = [
  ["refractionHeight", "Height", 60, 0.5],
  ["refractionAmount", "Amount", 120, 0.5],
  ["backdropShrink", "Backdrop shrink", 0.5, 0.01],
  ["dispersion", "Dispersion", 1, 0.01],
  ["frost", "Blur", 30, 0.5],
  ["refractionFitsShape", "Fit small shapes", 1, 1],
  ["highlight", "Glint", 2, 0.01],
  ["contourStrength", "Border", 1, 0.01],
  ["contourDirectionality", "Directionality", 1, 0.01],
  ["bevelShadowStrength", "Inner shadow", 1, 0.001],
  ["tintAmount", "Tint", 1, 0.01],
] as const;
export const inspector = document.getElementById("inspector")!;
export function toggleGlass(button: HTMLElement) {
  if (popovers.isOpen(inspector)) popovers.close(inspector);
  else {
    popovers.open(inspector, button);
    motion.sync();
  }
}
export function Glass({ tide }: { tide: boolean }) {
  const [, refresh] = useReducer((n) => n + 1, 0);
  useLayoutEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]"))
        popovers.close(inspector);
    };
    const outside = (e: PointerEvent) => {
      if (
        e.target instanceof Element &&
        !e.target.closest('#inspector, [aria-controls="inspector"]')
      )
        popovers.close(inspector);
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("opticsready", refresh);
    window.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("opticsready", refresh);
      window.removeEventListener("keydown", esc);
    };
  }, []);
  useLayoutEffect(() => motion.sync());
  const settings = optics.settings;
  function save(patch: Record<string, number | boolean>) {
    Object.assign(settings, patch);
    optics.save();
    window.dispatchEvent(new Event("glasssettings"));
    refresh();
  }
  return (
    <>
      <div className="row">
        <h2>{t("Liquid Glass")}</h2>
        <button
          aria-label={t("Close")}
          onClick={() => popovers.close(inspector)}
        >
          <X size={18} />
        </button>
      </div>
      <div className="presets">
        {(["Alpine", "Regular", "Clear", "Loupe"] as const).map((label, i) => (
          <button
            key={i}
            disabled={!optics.available}
            aria-pressed={fields.every(
              ([k]) => settings[k] === optics.presets[i][k],
            )}
            onClick={() => save(optics.presets[i])}
          >
            {t(i === 0 && tide ? "Tide" : label)}
          </button>
        ))}
      </div>
      <div className="controls">
        {fields.map(([key, label, max, step]) => {
          const value = settings[key],
            color = key === "dispersion",
            min = color ? -1 : 0;
          if (typeof value === "boolean")
            return (
              <label key={key} className="row">
                {t(label)}
                <input
                  type="checkbox"
                  checked={value}
                  disabled={!optics.available}
                  onChange={(e) => save({ [key]: e.target.checked })}
                />
              </label>
            );
          const pos = color ? Math.cbrt(value / 2) : value;
          return (
            <label key={key}>
              <span className="row">
                {t(label)}
                <output>{value}</output>
              </span>
              <input
                aria-label={t(label)}
                type="range"
                disabled={!optics.available}
                value={pos}
                min={min}
                max={max}
                step={step}
                style={
                  {
                    "--progress": ((pos - min) * 100) / (max - min) + "%",
                  } as React.CSSProperties
                }
                onChange={(e) => {
                  const v = e.target.valueAsNumber;
                  save({ [key]: color ? Number((2 * v ** 3).toFixed(3)) : v });
                }}
              />
            </label>
          );
        })}
      </div>
      <div className="row">
        <small>
          {optics.available ? "WebGL 2" : t("Fallback · enable WebGL 2")}
        </small>
        <button
          className="more"
          disabled={!optics.available}
          onClick={() => save(optics.presets[0])}
        >
          {t("Reset")}
        </button>
      </div>
    </>
  );
}
