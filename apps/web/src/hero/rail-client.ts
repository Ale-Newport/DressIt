/**
 * Behaviour on top of the CSS rail (rail.ts): the caption names the garment that is turned to the front,
 * a tap turns one (touch screens have no hover), the arrows move along the rail, and on load one garment
 * turns by itself to show what the rail does, until the visitor points at it.
 */
export function startRail(root: HTMLElement): () => void {
  const viewport = root.querySelector<HTMLElement>('.rail__viewport');
  const caption = root.querySelector<HTMLElement>('.rail__caption');
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('.garment__btn')];
  if (!viewport || !caption || buttons.length === 0) return () => {};
  const idle = caption.textContent ?? '';
  const off: Array<() => void> = [];
  const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
    el.addEventListener(type, fn as EventListener, opts);
    off.push(() => el.removeEventListener(type, fn as EventListener, opts));
  };

  let pressed: HTMLButtonElement | null = null;
  const press = (b: HTMLButtonElement | null) => {
    if (pressed && pressed !== b) pressed.setAttribute('aria-pressed', 'false');
    pressed = b;
    b?.setAttribute('aria-pressed', 'true');
    caption.textContent = b?.dataset.name ?? idle;
  };

  // Showcase: one garment near the start turns once the entrance has played, while nobody points at the rail.
  let touched = false;
  const showcase = window.setTimeout(() => {
    if (!touched) press(buttons[Math.min(3, buttons.length - 1)] ?? null);
  }, 1600);
  off.push(() => window.clearTimeout(showcase));

  for (const b of buttons) {
    on(b, 'pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      touched = true;
      press(b);
    });
    on(b, 'focus', () => {
      touched = true;
      press(b);
    });
    on(b, 'click', (e) => {
      touched = true;
      // A mouse already turned it on hover: a click keeps it turned. Touch and keyboard toggle.
      if ((e as PointerEvent).pointerType === 'mouse') press(b);
      else press(pressed === b ? null : b);
    });
  }
  on(viewport, 'pointerleave', (e) => {
    if (e.pointerType === 'mouse') press(null);
  });

  const step = (dir: number) => viewport.scrollBy({ left: dir * viewport.clientWidth * 0.6, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const prev = root.querySelector<HTMLButtonElement>('[data-rail-prev]');
  const next = root.querySelector<HTMLButtonElement>('[data-rail-next]');
  const sync = () => {
    const max = viewport.scrollWidth - viewport.clientWidth - 2;
    if (prev) prev.disabled = viewport.scrollLeft <= 2;
    if (next) next.disabled = viewport.scrollLeft >= max;
  };
  if (prev) on(prev, 'click', () => step(-1));
  if (next) on(next, 'click', () => step(1));
  on(viewport, 'scroll', sync, { passive: true });
  on(window, 'resize', sync, { passive: true });
  sync();
  root.classList.add('is-live');
  return () => off.forEach((f) => f());
}
