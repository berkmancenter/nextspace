import { FocusEvent, useEffect, useRef, useState } from 'react';

const TICK_MS = 100;

const isControlInside = (container: Element, element: EventTarget | null) =>
  element instanceof Node && element !== container && container.contains(element);

/**
 * Closes something after a delay, pausing while the participant is reading it (WCAG 2.2.1, timing adjustable).
 * @param durationMs How long it stays up.
 * @param onClose Called once, when the time is up.
 * @returns The share of the time still left, from 1 to 0, and handlers to spread on the closing element.
 *   Focus on the element itself doesn't pause it, so moving focus there to announce it still lets it close.
 */
export function useAutoClose(durationMs: number, onClose: () => void) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [pointerInside, setPointerInside] = useState(false);
  const [focusInside, setFocusInside] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const paused = pointerInside || focusInside;
  const done = elapsedMs >= durationMs;

  useEffect(() => {
    if (paused || done) return;
    const timer = setInterval(() => setElapsedMs((elapsed) => elapsed + TICK_MS), TICK_MS);
    return () => clearInterval(timer);
  }, [paused, done]);

  useEffect(() => {
    if (done) onCloseRef.current();
  }, [done]);

  return {
    remainingFraction: Math.max(0, 1 - elapsedMs / durationMs),
    pauseHandlers: {
      onPointerEnter: () => setPointerInside(true),
      onPointerLeave: () => setPointerInside(false),
      onFocus: (event: FocusEvent<HTMLElement>) => setFocusInside(isControlInside(event.currentTarget, event.target)),
      onBlur: (event: FocusEvent<HTMLElement>) => setFocusInside(isControlInside(event.currentTarget, event.relatedTarget)),
    },
  };
}
