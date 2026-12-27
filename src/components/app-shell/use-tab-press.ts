import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";

type Finger = { id: number; x: number; y: number };

/** How far a finger may move and still be tapping, in CSS pixels. */
const TAP_MOVE = 10;

/** How long after the finger lifts its `click` can still come. */
const CLICK_WAIT_MS = 1_000;

/**
 * A tap on a tab of the tab bar, answered without waiting for its `click`:
 * iOS sends it some 50 ms after the finger lifts (ticket #244).
 *
 * The tab is `pressed` as the finger lands, and its screen opens as the finger
 * lifts, on the tab and without having moved: until then the gesture can be
 * taken back. Any other gesture is left alone: a scroll scrolls, and the click
 * decides if there is one. So are the mouse and the keyboard.
 *
 * The screen opens by a click on the link, sent from here: whatever watches
 * the clicks sees this one. The one the browser sends for the same tap is then
 * ignored, so that a tap is one navigation.
 */
export function useTabPress(pathname: string) {
  // The tab tapped, until its screen shows.
  const [press, setPress] = useState<{ href: string; from: string }>();
  const pressed = press?.from === pathname ? press.href : undefined;
  // The finger that may still be tapping, and where it landed.
  const finger = useRef<Finger>(undefined);
  // The tab whose next click is the one of a tap already answered.
  const answered = useRef<string>(undefined);
  const opening = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function forget() {
    clearTimeout(timer.current);
    finger.current = undefined;
    answered.current = undefined;
    setPress(undefined);
  }

  /** Whether this event is the finger that may be tapping, not another one. */
  const isFinger = (event: PointerEvent) =>
    finger.current?.id === event.pointerId;

  const handlersOf = (href: string) => ({
    onPointerDown(event: PointerEvent<HTMLAnchorElement>) {
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      if (href === pressed && finger.current === undefined) {
        // Tapped again before its screen shows: it is on its way. Not so for a
        // finger whose end never came: this one starts afresh.
        answered.current = href;
        return;
      }
      forget();
      // The tab of this very screen: nothing to open.
      if (href === pathname) return;
      finger.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
      };
      setPress({ href, from: pathname });
    },
    onPointerMove(event: PointerEvent<HTMLAnchorElement>) {
      if (isFinger(event) && hasMoved(finger.current!, event)) forget();
    },
    onPointerUp(event: PointerEvent<HTMLAnchorElement>) {
      if (!isFinger(event)) return;
      if (
        hasMoved(finger.current!, event) ||
        !isOver(event.currentTarget, event)
      ) {
        forget();
        return;
      }
      finger.current = undefined;
      // The screen of an earlier tap may have shown since the finger landed.
      setPress({ href, from: pathname });
      opening.current = true;
      event.currentTarget.click();
      opening.current = false;
      answered.current = href;
      timer.current = setTimeout(forget, CLICK_WAIT_MS);
    },
    // The browser took the gesture, for a scroll most often.
    onPointerCancel(event: PointerEvent<HTMLAnchorElement>) {
      if (isFinger(event)) forget();
    },
    onClick(event: MouseEvent<HTMLAnchorElement>) {
      if (opening.current || answered.current !== href) return;
      answered.current = undefined;
      event.preventDefault();
    },
  });

  return { pressed, handlersOf };
}

function hasMoved({ x, y }: Finger, { clientX, clientY }: PointerEvent) {
  return Math.hypot(clientX - x, clientY - y) > TAP_MOVE;
}

function isOver(element: Element, { clientX, clientY }: PointerEvent) {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  return (
    clientX >= left && clientX <= right && clientY >= top && clientY <= bottom
  );
}
