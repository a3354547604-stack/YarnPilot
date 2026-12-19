declare const motion: {
  sync(): void;
  transition(trigger: HTMLElement | null, update: () => void): void;
};
declare const optics: {
  available: boolean;
  settings: Record<string, number | boolean>;
  presets: Record<string, number | boolean>[];
  save(): void;
  schedule(): void;
  finish(): void;
};
declare const popovers: {
  isOpen(el: HTMLElement): boolean;
  open(el: HTMLElement, trigger: HTMLElement): void;
  close(el: HTMLElement): void;
};
