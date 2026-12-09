"use client";

import { useFormStatus } from "react-dom";

/** A submit button that shows its form is working and can't be pressed twice meanwhile. */
export function SubmitButton({ children, busy, className }: { children: React.ReactNode; busy: string; className?: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" className={className} disabled={pending}>{pending ? busy : children}</button>;
}
