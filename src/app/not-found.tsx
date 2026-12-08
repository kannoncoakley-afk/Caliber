import Link from "next/link";
import { Logo } from "@/components/Logo";

/** Shown for any address that doesn't exist, including an old or mistyped store link. */
export default function NotFound() {
  return (
    <>
      <header className="top"><Logo /></header>
      <main className="narrow">
        <h1>Page not found</h1>
        <p>Check the address for a typo. If a store sent you this link, ask them to send it again.</p>
        <p className="muted"><Link href="/">Caliber home page</Link></p>
      </main>
    </>
  );
}
