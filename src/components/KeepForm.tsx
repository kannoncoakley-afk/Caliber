"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";

/** What a form's server action sends back when it can't save. On success it redirects instead. */
export interface FormResult {
  error: string | null;
  /** Ask the person to confirm something and send the form again (a checkbox with this name and label). */
  confirm?: { name: string; label: string } | null;
}

/**
 * A form whose fields keep what was typed when the server says no: the error shows above the
 * fields and nothing is cleared. The server action redirects when it saves.
 */
export function KeepForm({ action, children, submit, busy, className, id, submitClass }: {
  action: (prev: FormResult, form: FormData) => Promise<FormResult>;
  children: React.ReactNode;
  submit: string;
  busy: string;
  className?: string;
  id?: string;
  submitClass?: string;
}) {
  const [state, run, pending] = useActionState(action, { error: null });
  const errRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state.error) errRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [state]);
  return (
    <form
      id={id}
      className={className}
      aria-busy={pending}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => run(data));
      }}
    >
      {state.error && <p ref={errRef} className="err" role="alert">{state.error}</p>}
      {children}
      {state.confirm && (
        <label className="check">
          <input type="checkbox" name={state.confirm.name} required /> {state.confirm.label}
        </label>
      )}
      <div className="row">
        <button type="submit" className={submitClass} disabled={pending}>{pending ? busy : submit}</button>
      </div>
    </form>
  );
}
