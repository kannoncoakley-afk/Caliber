"use client";

import { useActionState } from "react";
import { confirmTwoStep, startTwoStep } from "@/app/dashboard/security/actions";

/** Turns on two-step sign-in: name the app, scan the QR code, type the code it shows. */
export function TwoStepSetup({ backup = false }: { backup?: boolean }) {
  const [started, start, starting] = useActionState(startTwoStep, null);
  const [confirmed, confirm, confirming] = useActionState(confirmTwoStep, null);

  if (!started || "error" in started) {
    return (
      <form action={start} className="stack">
        {started && "error" in started && <p className="err" role="alert">{started.error}</p>}
        <div><label htmlFor={backup ? "tsname-b" : "tsname"}>Name this phone (optional)</label>
          <input id={backup ? "tsname-b" : "tsname"} name="name" maxLength={40} placeholder={backup ? "Backup phone" : "My phone"} /></div>
        <div><button type="submit" disabled={starting}>{starting ? "Starting…" : backup ? "Add a backup phone" : "Set up two-step sign-in"}</button></div>
      </form>
    );
  }

  return (
    <div className="stack">
      <ol className="steps">
        <li>Open an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password, Authy and others work).</li>
        <li>Add an account and scan this code.</li>
        <li>Type the 6-digit code the app shows.</li>
      </ol>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={started.qr} width={200} height={200} alt="QR code to scan with your authenticator app" className="qr" />
      <details>
        <summary>Can&apos;t scan? Type this setup key instead</summary>
        <code className="secret">{started.secret}</code>
      </details>
      <form action={confirm} className="stack">
        <input type="hidden" name="factorId" value={started.factorId} />
        <div><label htmlFor="ts-code">6-digit code</label>
          <input id="ts-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 \-]{6,8}" maxLength={8} required style={{ maxWidth: 220, fontSize: 22, letterSpacing: ".2em" }} /></div>
        {confirmed && <p className="err" role="alert">{confirmed.error}</p>}
        <div><button type="submit" disabled={confirming}>{confirming ? "Checking…" : "Turn on two-step sign-in"}</button></div>
      </form>
    </div>
  );
}
