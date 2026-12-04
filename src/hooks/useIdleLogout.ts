import { useEffect } from "react";

/** How long the app may sit untouched before the user is signed out. */
export const IDLE_LOGOUT_MS = 10 * 60 * 1000;

const ACTIVITY_KEY = "parkspace.lastActivity";
/** How often the idle clock is checked; a timer, not a precise deadline. */
const CHECK_EVERY_MS = 5_000;
/** Activity is written to storage at most this often: pointermove is chatty. */
const WRITE_EVERY_MS = 2_000;

const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart"] as const;

const readLast = (): number => {
  try {
    const n = Number(localStorage.getItem(ACTIVITY_KEY));
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
};

const writeLast = (at: number): void => {
  try {
    localStorage.setItem(ACTIVITY_KEY, String(at));
  } catch {
    /* private mode: the in-memory copy still works for this tab */
  }
};

/** Forget the idle clock so the next sign-in starts fresh. */
const clearIdleClock = (): void => {
  try {
    localStorage.removeItem(ACTIVITY_KEY);
  } catch {
    /* nothing to clear */
  }
};

/**
 * Calls `onIdle` once the user has done nothing for `limitMs`.
 *
 * The last-activity time lives in localStorage rather than only in a timer,
 * for three reasons: browsers throttle timers in background tabs, a laptop
 * that slept must still count the time it was asleep, and activity in one
 * tab keeps every other tab signed in. A page reopened after the limit has
 * passed is therefore signed out on its first check, not left on screen.
 */
export const useIdleLogout = (enabled: boolean, onIdle: () => void, limitMs = IDLE_LOGOUT_MS): void => {
  useEffect(() => {
    // Signed out, however that happened: the next sign-in starts a new clock.
    if (!enabled) {
      clearIdleClock();
      return;
    }

    let last = Math.max(readLast(), 0) || Date.now();
    let lastWrite = 0;
    let fired = false;

    const touch = () => {
      const now = Date.now();
      last = now;
      if (now - lastWrite >= WRITE_EVERY_MS) {
        lastWrite = now;
        writeLast(now);
      }
    };

    const check = () => {
      if (fired) return;
      // Another tab may have been used more recently than this one.
      const newest = Math.max(last, readLast());
      if (Date.now() - newest >= limitMs) {
        fired = true;
        onIdle();
      }
    };

    // A sign-in starts the clock; a restored session keeps whatever it had.
    if (!readLast()) writeLast(Date.now());
    check();

    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, touch, { passive: true, capture: true });
    const timer = setInterval(check, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", check);

    return () => {
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, touch, { capture: true });
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [enabled, onIdle, limitMs]);
};
