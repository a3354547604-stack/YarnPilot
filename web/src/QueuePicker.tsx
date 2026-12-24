import { GlassSelect } from "./GlassSelect";
import { say as l } from "./work";

export const validQueueName = (name: string) =>
  /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(name);

export function initialQueue(names: string[]) {
  if (!names.length || names.includes("default")) return "default";
  return names.length === 1 ? names[0] : "";
}

export function QueuePicker({ names, value, onChange, disabled, title }: {
  names: string[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  title: string;
}) {
  // A copied plan can refer to a queue outside the visible scheduler tree.
  const options = names.map(name => ({ value: name, label: name }));
  if (value && !names.includes(value))
    options.unshift({ value, label: value + l("（未在队列列表中）", " (not listed)") });
  return <label>
    {title}
    {names.length ? (
      <GlassSelect required aria-label={title} value={value} options={options}
        disabled={disabled} onChange={onChange}
        placeholder={l("请选择队列", "Select a queue")} />
    ) : <>
      <input required aria-label={title} value={value} maxLength={64}
        aria-invalid={!validQueueName(value)} disabled={disabled}
        onChange={e => onChange(e.target.value)} />
      <small>{l("未获取到队列列表，请手动确认队列名。", "Queue list unavailable. Check the name manually.")}</small>
    </>}
  </label>;
}
