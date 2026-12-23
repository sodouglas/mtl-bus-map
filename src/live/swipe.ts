/**
 * Phones: the panel follows a finger up to open and down to fold. While it moves, all of the panel
 * is laid out and its height is set by hand. The parts that stay on the small card slide between
 * their two places and the rest fades, so nothing jumps when either layout takes over.
 */
export const PHONE = "(max-width: 767px)";
const SMALL = "panel--small";
const STAYS = "h1, .keep";
/** A flick this fast (px per ms) decides by itself. Slower than that, the nearer end wins. */
const FLICK = 0.35;
/** The top of the panel always folds it, even when the list is scrolled down. */
const GRIP = 28;
const SETTLE = 240;

/** Whether the panel ends up small. `open` is 0 to 1, `speed` is px per ms, positive downwards. */
export function endsSmall(open: number, speed: number): boolean {
  return Math.abs(speed) > FLICK ? speed > 0 : open < 0.5;
}

/** Whether a finger that starts moving this way moves the panel, not the list inside it. */
export function movesPanel(dx: number, dy: number, small: boolean, scrolled: boolean, onGrip: boolean): boolean {
  if (Math.abs(dy) <= Math.abs(dx)) return false;
  return small || (dy > 0 && (!scrolled || onGrip));
}

/** Both layouts, measured before the panel starts moving. */
interface Travel {
  low: number;
  high: number;
  /** What stays on the card, and how far it sits from its open place when folded. */
  stays: { el: HTMLElement; shift: number }[];
  fades: HTMLElement[];
}

export function swipeable(panel: HTMLElement, changed: (small: boolean) => void) {
  let travel: Travel | null = null;
  let height = 0;
  /** Where it goes if the finger only touches it, or a second finger interrupts. */
  let rest = false;
  let frame = 0;
  let letGo = () => {};

  const measure = (): Travel | null => {
    const parts = [...panel.querySelectorAll<HTMLElement>(".page > *")];
    const stays = parts.filter((el) => el.matches(STAYS));
    const tops = () => {
      const top = panel.getBoundingClientRect().top;
      return stays.map((el) => el.getBoundingClientRect().top - top);
    };
    const { scrollTop } = panel;
    panel.classList.add(SMALL);
    const low = panel.offsetHeight;
    const folded = tops();
    panel.classList.remove(SMALL);
    panel.scrollTop = scrollTop;
    const high = panel.offsetHeight;
    const open = tops();
    if (high <= low) return null;
    return { low, high, stays: stays.map((el, i) => ({ el, shift: folded[i] - open[i] })), fades: parts.filter((el) => !stays.includes(el)) };
  };

  const begin = (): boolean => {
    if (travel) return true;
    const small = panel.classList.contains(SMALL);
    travel = measure();
    if (!travel) {
      panel.classList.toggle(SMALL, small);
      return false;
    }
    rest = small;
    panel.style.overflow = "hidden";
    place(small ? travel.low : travel.high);
    return true;
  };

  const place = (to: number) => {
    if (!travel) return;
    const { low, high } = travel;
    height = Math.min(high, Math.max(low, to));
    const open = (height - low) / (high - low);
    panel.style.height = `${height}px`;
    for (const { el, shift } of travel.stays) el.style.transform = `translateY(${(1 - open) * shift}px)`;
    for (const el of travel.fades) el.style.opacity = String(open * open);
  };

  const clear = () => {
    cancelAnimationFrame(frame);
    panel.style.height = panel.style.overflow = "";
    for (const { el } of travel?.stays ?? []) el.style.transform = "";
    for (const el of travel?.fades ?? []) el.style.opacity = "";
    travel = null;
  };

  const finish = (small: boolean) => {
    clear();
    panel.classList.toggle(SMALL, small);
    if (small) panel.scrollTop = 0;
    changed(small);
  };

  const settle = (small: boolean) => {
    if (!travel) return;
    cancelAnimationFrame(frame);
    rest = small;
    const from = height;
    const to = small ? travel.low : travel.high;
    if (from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) return finish(small);
    const began = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - began) / SETTLE));
      if (k === 1) return finish(small);
      place(from + (to - from) * (1 - (1 - k) ** 3));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  const touch = (e: TouchEvent) => {
    letGo();
    if (e.touches.length > 1 || !matchMedia(PHONE).matches) return settle(rest);
    // Caught on its way: hold it there, and don't let that touch press what is underneath.
    const caught = travel !== null;
    cancelAnimationFrame(frame);
    const first = e.touches[0];
    const onGrip = first.clientY - panel.getBoundingClientRect().top < GRIP;
    let mine = false;
    let startY = first.clientY;
    let startHeight = 0;
    let trail: { y: number; t: number }[] = [];

    const move = (e: TouchEvent) => {
      const { clientX: x, clientY: y } = e.touches[0];
      if (!mine) {
        const dx = x - first.clientX;
        const dy = y - first.clientY;
        if (!dx && !dy) return;
        const small = travel !== null || panel.classList.contains(SMALL);
        // Not cancelable means the browser is already scrolling.
        if (!e.cancelable || !movesPanel(dx, dy, small, panel.scrollTop > 0, onGrip) || !begin()) {
          letGo();
          return settle(rest);
        }
        mine = true;
        startY = y;
        startHeight = height;
      }
      e.preventDefault();
      trail = [...trail.filter((p) => e.timeStamp - p.t < 80), { y, t: e.timeStamp }];
      place(startHeight + startY - y);
    };
    const end = (e: TouchEvent) => {
      letGo();
      if (caught && e.cancelable) e.preventDefault();
      if (!mine || !travel || e.type === "touchcancel") return settle(rest);
      const recent = trail.filter((p) => e.timeStamp - p.t < 80);
      const [a, b] = [recent[0], recent[recent.length - 1]];
      const speed = a && b.t > a.t ? (b.y - a.y) / (b.t - a.t) : 0;
      settle(endsSmall((height - travel.low) / (travel.high - travel.low), speed));
    };
    // On the element itself, not the panel: live lists drop rows, and a dropped row's touches no longer bubble.
    const on = e.target as HTMLElement;
    on.addEventListener("touchmove", move, { passive: false });
    on.addEventListener("touchend", end, { passive: false });
    on.addEventListener("touchcancel", end);
    letGo = () => {
      on.removeEventListener("touchmove", move);
      on.removeEventListener("touchend", end);
      on.removeEventListener("touchcancel", end);
      letGo = () => {};
    };
  };

  panel.addEventListener("touchstart", touch, { passive: true });
  return {
    /** For the button. */
    toggle() {
      const small = !(travel ? rest : panel.classList.contains(SMALL));
      if (matchMedia(PHONE).matches && begin()) settle(small);
      else finish(small);
    },
    stop() {
      panel.removeEventListener("touchstart", touch);
      letGo();
      clear();
    },
  };
}
