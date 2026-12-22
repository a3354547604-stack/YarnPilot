import {
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";

// Match the navigation bar. Arrows move focus, Enter/Space select.
export function focusChoice(e: KeyboardEvent<HTMLDivElement>) {
  if (
    e.defaultPrevented ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.shiftKey ||
    !(e.target instanceof HTMLButtonElement)
  )
    return;
  const buttons = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>(
      ":scope > button:enabled",
    ),
  );
  const at = buttons.indexOf(e.target);
  if (at < 0) return;
  const next: Record<string, number> = {
    ArrowLeft: at - 1,
    ArrowRight: at + 1,
    Home: 0,
    End: buttons.length - 1,
  };
  if (e.currentTarget.classList.contains("studio-list")) {
    next.ArrowDown = at + 1;
    next.ArrowUp = at - 1;
  }
  if (!Object.hasOwn(next, e.key)) return;
  e.preventDefault();
  buttons[(next[e.key] + buttons.length) % buttons.length].focus();
}

// The analysis controls use unequal label widths and may wrap at narrow sizes.
// Measure on selection or resize only. CSS retargets the moving highlight.
export function ChoiceTrack({
  label,
  value,
  className = "",
  children,
}: {
  label: string;
  value: string | number;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const track = ref.current!;
    const selected = track.querySelector<HTMLButtonElement>(
      'button[aria-pressed="true"]',
    );
    if (!selected) {
      delete track.dataset.aligned;
      return;
    }
    function measure() {
      if (!selected?.offsetWidth) return;
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = selected;
      track.style.setProperty("--pick-x", offsetLeft + "px");
      track.style.setProperty("--pick-y", offsetTop + "px");
      track.style.setProperty("--pick-w", offsetWidth + "px");
      track.style.setProperty("--pick-h", offsetHeight + "px");
      track.dataset.aligned = "";
    }
    measure();
    const size = new ResizeObserver(measure);
    size.observe(track);
    for (const button of track.querySelectorAll("button")) size.observe(button);
    return () => size.disconnect();
  }, [value]);
  return (
    <div
      className={"choice-track " + className}
      ref={ref}
      onKeyDown={focusChoice}
      role="group"
      aria-label={label}
    >
      {children}
    </div>
  );
}
