import Link from "next/link";
import { legalName } from "@/lib/legal";

/** Small footer on every page, so the legal pages are always one click away. */
export function SiteFooter() {
  return (
    <footer className="site-foot">
      <span>© {new Date().getFullYear()} {legalName()}</span>
      <Link href="/terms">Terms</Link>
      <Link href="/privacy">Privacy</Link>
      <Link href="/texting">Texting terms</Link>
    </footer>
  );
}
