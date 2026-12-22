import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

type Value = string | number;
type Props<T extends Value> = {
  id?: string;
  "aria-label"?: string;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
};

// The portal escapes panel clipping and filters. Keep the popup on the
// visible side of its trigger, even inside a scrolling or zoomed viewport.
function positionMenu(button: HTMLButtonElement, menu: HTMLDivElement) {
  const gap = 6,
    edge = 10;
  const view = window.visualViewport;
  const x = (view?.offsetLeft ?? 0) + edge;
  const y = (view?.offsetTop ?? 0) + edge;
  const right =
    x + (view?.width ?? document.documentElement.clientWidth) - 2 * edge;
  const bottom = y + (view?.height ?? window.innerHeight) - 2 * edge;
  const rect = button.getBoundingClientRect();
  if (
    rect.bottom < y ||
    rect.top > bottom ||
    !rect.width ||
    button.matches(":disabled")
  )
    return false;
  const below = bottom - rect.bottom - gap,
    above = rect.top - y - gap;
  menu.style.minWidth = Math.min(right - x, Math.max(168, rect.width)) + "px";
  menu.style.maxWidth = Math.min(right - x, Math.max(440, rect.width)) + "px";
  const up = below < Math.min(menu.scrollHeight, 320) && above > below;
  menu.dataset.side = up ? "top" : "bottom";
  menu.style.maxHeight = Math.min(320, up ? above : below) + "px";
  const width = menu.offsetWidth;
  const left = rect.left + width > right ? rect.right - width : rect.left;
  menu.style.left = Math.max(x, Math.min(right - width, left)) + "px";
  menu.style.top =
    (up ? rect.top - menu.offsetHeight - gap : rect.bottom + gap) + "px";
  return true;
}

export function GlassSelect<T extends Value>({
  id,
  "aria-label": label,
  disabled,
  required,
  value,
  placeholder,
  options,
  onChange,
}: Props<T>) {
  const uid = useId();
  const triggerId = id ?? uid;
  const listId = uid + "-list";
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const prefix = useRef({ text: "", time: 0 });
  const [cursor, setCursor] = useState<T | null>(null);
  const current = options.find((o) => o.value === value);
  // A live refresh may remove the highlighted row. Never redirect Enter
  // to a different option when that happens.
  const index = options.findIndex((o) => o.value === cursor);
  const open = index >= 0 && !disabled;
  const optionId = (i: number) => listId + "-" + i;

  function close() {
    prefix.current.text = "";
    setCursor(null);
  }

  function commit(next: T) {
    close();
    trigger.current?.focus({ preventScroll: true });
    if (next !== value) onChange(next);
  }

  // Focus stays on the trigger. An enclosing fieldset can also disable it.
  useLayoutEffect(() => {
    if (cursor !== null && (!open || trigger.current?.matches(":disabled")))
      close();
  });
  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current!,
      menu = list.current!;
    menu.showPopover?.();
    let frame = 0;
    function position() {
      frame = 0;
      if (!positionMenu(button, menu)) close();
    }
    function schedule(e?: Event) {
      if (e?.target !== menu && !frame) frame = requestAnimationFrame(position);
    }
    function dismiss(event: Event) {
      const target = event.target as Node;
      if (!button.contains(target) && !menu.contains(target)) close();
    }
    position();
    const watcher = new ResizeObserver(() => schedule());
    watcher.observe(button);
    watcher.observe(menu);
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss, true);
    document.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    window.addEventListener("blur", close);
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    return () => {
      cancelAnimationFrame(frame);
      watcher.disconnect();
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss, true);
      document.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("blur", close);
      window.visualViewport?.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const menu = list.current!,
      item = menu.children[index] as HTMLElement;
    const top = item.offsetTop - 6;
    const bottom = item.offsetTop + item.offsetHeight + 6;
    if (top < menu.scrollTop) menu.scrollTop = top;
    else if (bottom > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = bottom - menu.clientHeight;
  }, [open, index]);

  function keyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
    const last = options.length - 1;
    switch (e.key) {
      case "Tab":
        close();
        return;
      case "Escape":
        if (!open) return;
        close();
        break;
      case " ":
      case "Enter":
        if (open) commit(options[index].value);
        else setCursor(current?.value ?? options[0].value);
        break;
      case "ArrowDown":
      case "ArrowUp": {
        const down = e.key === "ArrowDown";
        if (e.altKey && !down && open) close();
        else if (!open)
          setCursor(current?.value ?? options[down ? 0 : last].value);
        else
          setCursor(
            options[Math.min(last, Math.max(0, index + (down ? 1 : -1)))].value,
          );
        break;
      }
      case "Home":
        setCursor(options[0].value);
        break;
      case "End":
        setCursor(options[last].value);
        break;
      default: {
        if (e.key.length !== 1 || e.altKey) return;
        const now = performance.now();
        const letter = e.key.toLocaleLowerCase();
        const old = now - prefix.current.time < 650 ? prefix.current.text : "";
        const text = old === letter ? letter : old + letter;
        prefix.current = { text, time: now };
        const start = open
          ? index
          : options.findIndex((o) => o.value === value);
        for (let i = 0; i <= last; i++) {
          const option =
            options[
              (start + i + (text.length === 1 ? 1 : 0) + options.length) %
                options.length
            ];
          if (option.label.toLocaleLowerCase().startsWith(text)) {
            setCursor(option.value);
            break;
          }
        }
      }
    }
    e.preventDefault();
    e.stopPropagation();
  }
  return (
    <>
      <button
        id={triggerId}
        ref={trigger}
        type="button"
        role="combobox"
        className="glass-select"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(index) : undefined}
        aria-required={required}
        aria-haspopup="listbox"
        disabled={disabled || !options.length}
        value={value}
        onKeyDown={keyDown}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true });
          if (open) close();
          else setCursor(current?.value ?? options[0].value);
        }}
      >
        <span>{current?.label ?? placeholder}</span>
        <ChevronDown size={16} strokeWidth={2} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            id={listId}
            ref={list}
            popover="manual"
            role="listbox"
            aria-labelledby={triggerId}
            className="glass-options"
            onMouseDown={(e) => {
              if (e.target !== e.currentTarget) e.preventDefault();
            }}
          >
            {options.map((o, i) => (
              <div
                key={o.value}
                id={optionId(i)}
                role="option"
                aria-selected={value === o.value}
                data-active={index === i}
                data-value={o.value}
                onPointerMove={(e) => {
                  if (e.pointerType === "mouse" && index !== i)
                    setCursor(o.value);
                }}
                onClick={() => commit(o.value)}
              >
                <span>{o.label}</span>
                {value === o.value && (
                  <Check size={16} strokeWidth={2.5} aria-hidden="true" />
                )}
              </div>
            ))}
          </div>,
          trigger.current?.closest("dialog") ?? document.body,
        )}
    </>
  );
}
