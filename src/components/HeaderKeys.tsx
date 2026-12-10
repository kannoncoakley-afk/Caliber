"use client";

import { useEffect } from "react";

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/**
 * The header's menus close when you click or tap outside them, press Escape, or pick
 * something in them. "/" jumps to the search box, as on many sites, unless you're typing.
 * Without JavaScript the menus still open and close by their button, and search still works.
 */
export function HeaderKeys() {
  useEffect(() => {
    const open = () => Array.from(document.querySelectorAll<HTMLDetailsElement>("details[data-menu][open]"));
    const onPointer = (e: PointerEvent) => {
      for (const d of open()) if (!d.contains(e.target as Node)) d.open = false;
    };
    const onClick = (e: MouseEvent) => {
      const picked = (e.target as Element | null)?.closest?.("details[data-menu] .menu-list a");
      if (picked) picked.closest("details")!.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        for (const d of open()) {
          d.open = false;
          d.querySelector("summary")?.focus();
        }
        return;
      }
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target)) {
        const box = document.getElementById("find");
        if (box instanceof HTMLInputElement) {
          e.preventDefault();
          box.focus();
          box.select();
        }
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return null;
}
