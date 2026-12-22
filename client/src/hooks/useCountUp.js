import { useEffect, useRef, useState } from 'react';

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Animates a number from its previous value to `value` (ease-out), for counters on stat tiles. */
export function useCountUp(value, { duration = 800, delay = 0 } = {}) {
  const target = Number.isFinite(Number(value)) ? Number(value) : 0;
  const [display, setDisplay] = useState(() => (reducedMotion() ? target : 0));
  const fromRef = useRef(display);

  useEffect(() => {
    if (reducedMotion()) {
      setDisplay(target);
      fromRef.current = target;
      return undefined;
    }
    const from = fromRef.current;
    let frame = 0;
    let startAt = null;
    const step = (now) => {
      if (startAt === null) startAt = now + delay;
      const t = Math.min(1, Math.max(0, (now - startAt) / duration));
      const eased = 1 - (1 - t) ** 3;
      const next = from + (target - from) * eased;
      fromRef.current = next;
      setDisplay(next);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, duration, delay]);

  return display;
}
