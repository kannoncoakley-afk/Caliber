"use client";

import { useSyncExternalStore } from "react";
import { deviceName, installOffer, type InstallOffer } from "@/lib/install";

/** The browser's own install dialog, handed over by the beforeinstallprompt event (Chrome, Edge, Samsung Internet). */
type InstallPromptEvent = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const SNOOZE_KEY = "caliber-install-snoozed";
let dialog: InstallPromptEvent | null = null;
const subscribers = new Set<() => void>();
const changed = () => subscribers.forEach((f) => f());

// Listen as soon as this file loads: the browser hands over its install dialog once per page load,
// sometimes before the page has finished starting up.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // Caliber's own card replaces the browser's banner
    dialog = e as InstallPromptEvent;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    dialog = null;
    changed();
  });
  // The service worker (public/sw.js) is what lets Chrome and Edge offer their install dialog.
  if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
    const register = () => void navigator.serviceWorker.register("/sw.js").catch(() => {});
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }
}

const STANDALONE = "(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)";

let snoozedThisVisit: number | null = null;

function snoozedAt(): number | null {
  if (snoozedThisVisit !== null) return snoozedThisVisit;
  try {
    return Number(localStorage.getItem(SNOOZE_KEY)) || null;
  } catch {
    return null; // storage blocked
  }
}

function currentOffer(): InstallOffer | null {
  return installOffer({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    standalone: matchMedia(STANDALONE).matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    canPrompt: dialog !== null,
    snoozedAt: snoozedAt(),
    now: Date.now(),
  });
}

function subscribe(onChange: () => void) {
  subscribers.add(onChange);
  const mode = matchMedia(STANDALONE);
  mode.addEventListener("change", onChange);
  window.addEventListener("storage", onChange); // "Not now" chosen in another tab
  return () => {
    subscribers.delete(onChange);
    mode.removeEventListener("change", onChange);
    window.removeEventListener("storage", onChange);
  };
}

function snooze() {
  snoozedThisVisit = Date.now();
  try {
    localStorage.setItem(SNOOZE_KEY, String(snoozedThisVisit));
  } catch {
    // storage blocked: hidden until the page is reloaded
  }
  dialog = null;
  changed();
}

async function install() {
  const d = dialog;
  if (!d) return;
  dialog = null; // the browser shows each dialog only once
  changed();
  try {
    await d.prompt();
    if ((await d.userChoice).outcome === "dismissed") snooze();
  } catch {
    // the browser declined to show it; its own install icon in the address bar still works
  }
}

/**
 * Offers to install Caliber as an app on this device: one click in Chrome and Edge, the steps on
 * iPhone, iPad and Mac Safari. A card in the corner, so nothing on the page moves when it appears.
 * Hidden once installed, and for 30 days after "Not now".
 */
export function InstallApp() {
  const offer = useSyncExternalStore(subscribe, currentOffer, () => null);
  if (!offer) return null;
  const device = deviceName(navigator.userAgent, navigator.maxTouchPoints ?? 0);
  return (
    <aside className="install" aria-label="Install Caliber">
      {offer === "prompt" && (
        <p>
          <strong>Install Caliber on this {device}.</strong> It gets its own icon{device === "computer" ? " and window" : ""} and
          opens straight to the desk.
        </p>
      )}
      {offer === "ios" && (
        <p>
          <strong>Add Caliber to this {device}&apos;s Home Screen.</strong> Open the Share menu (on newer versions it&apos;s
          under ⋯), then tap <b>Add to Home Screen</b>.
        </p>
      )}
      {offer === "mac" && (
        <p>
          <strong>Add Caliber to the Dock.</strong> In the menu bar, choose <b>File</b>, then <b>Add to Dock</b>. It opens in
          its own window, straight to the desk.
        </p>
      )}
      <div className="row">
        {offer === "prompt" && <button type="button" onClick={install}>Install</button>}
        <button type="button" className="alt" onClick={snooze}>{offer === "prompt" ? "Not now" : "Got it"}</button>
      </div>
    </aside>
  );
}
