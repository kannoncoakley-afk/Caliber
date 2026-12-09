"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A link to send to someone, with a button that copies it. The address is shown in full and
 * opens in a new tab, unless showUrl is false. Give `text` to copy a whole message (with the
 * link in it) instead of the bare link. If the browser won't allow copying, the text appears
 * in a box, ready for Ctrl+C or Cmd+C.
 */
export function CopyLink({ url, text, label, button = "Copy link", showUrl = true, compact = true }: {
  url: string;
  text?: string;
  label?: string;
  button?: string;
  showUrl?: boolean;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    const value = text ?? url;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      window.prompt(`Copy this ${text ? "message" : "link"} with Ctrl+C (Cmd+C on a Mac), then press Enter:`, value);
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2500);
  }

  return (
    <span className="copy-link">
      {label && <span>{label}</span>}
      {showUrl && <a href={url} target="_blank" rel="noopener noreferrer">{url.replace(/^https?:\/\//, "")}</a>}
      <button type="button" className={compact ? "alt small" : "alt"} onClick={copy}>{copied ? "Copied" : button}</button>
      <span className="sr-only" role="status">{copied ? (text ? "Message copied" : "Link copied") : ""}</span>
    </span>
  );
}
