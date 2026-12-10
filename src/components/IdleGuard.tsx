"use client";

import { useEffect, useRef, useState } from "react";
import { signOutIdle } from "@/app/login/actions";
import { ACTIVE_COOKIE } from "@/lib/security";

const EVENTS = ["mousemove", "mousedown", "keydown", "touchstart", "wheel", "scroll"] as const;

/** Counts as activity, for work that runs on its own for a while (a long import), so it isn't signed out part way. */
export function markActive() {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ACTIVE_COOKIE}=${Date.now()}; path=/; SameSite=Strict${secure}`;
}

/**
 * Signs staff out after the store's idle time, for shared counter computers.
 * Activity in any tab keeps the session alive (shared cookie). Reopening the browser
 * after the idle time also signs out. Warns during the last minute.
 */
export function IdleGuard({ minutes }: { minutes: number }) {
  const [warn, setWarn] = useState(false);
  const warnRef = useRef(false);
  const fired = useRef(false);

  useEffect(() => {
    const limit = minutes * 60_000;
    const read = () => Number(document.cookie.match(new RegExp(`(?:^|; )${ACTIVE_COOKIE}=(\\d+)`))?.[1] ?? 0);
    const write = markActive;
    const out = () => {
      if (fired.current) return;
      fired.current = true;
      void signOutIdle(minutes);
    };
    let lastWrite = 0;
    const touch = () => {
      const now = Date.now();
      if (now - lastWrite > 10_000) { lastWrite = now; write(); }
      if (warnRef.current) { warnRef.current = false; setWarn(false); }
    };
    const seen = read();
    if (!seen) write();
    else if (Date.now() - seen > limit) { out(); return; }
    for (const e of EVENTS) window.addEventListener(e, touch, { passive: true });
    const timer = window.setInterval(() => {
      const idle = Date.now() - (read() || Date.now());
      if (idle > limit) out();
      else if (idle > limit - 60_000 && !warnRef.current) { warnRef.current = true; setWarn(true); }
    }, 5_000);
    return () => {
      for (const e of EVENTS) window.removeEventListener(e, touch);
      window.clearInterval(timer);
    };
  }, [minutes]);

  return warn ? (
    <div className="idle-warn" role="alert">
      No activity for a while. You&apos;ll be signed out in under a minute. Move the mouse or press a key to stay signed in.
    </div>
  ) : null;
}
