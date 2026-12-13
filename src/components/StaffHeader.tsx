import Link from "next/link";
import { Logo } from "@/components/Logo";
import { IdleGuard } from "@/components/IdleGuard";
import { InstallApp } from "@/components/InstallApp";
import { HeaderKeys } from "@/components/HeaderKeys";
import { signOut } from "@/app/login/actions";
import { canManage, type StaffContext } from "@/lib/staff";
import { contactEmail } from "@/lib/legal";

export type NavKey = "desk" | "tickets" | "inventory" | "book" | "reports" | "activity" | "import" | "team" | "settings" | "security" | "search";

type Item = { key: NavKey; label: string; href: string; wideOnly?: boolean };

/**
 * Header for every staff page. Top row: logo, the search box, and the store menu (switch
 * store, the pages used now and then, sign out). Below it, the sections used every day; the
 * page you're on is marked, and a page from the menu shows there while you're on it. Phones
 * keep the daily sections to one row by moving Reports and Activity into the menu.
 */
export function StaffHeader({ ctx, current, query }: {
  ctx: Pick<StaffContext, "store" | "stores" | "role" | "lockedStores">;
  current: NavKey;
  /** What's in the search box: the search page passes what was searched. */
  query?: string;
}) {
  const s = ctx.store.id;
  const manager = canManage(ctx.role);
  const daily: Item[] = [
    { key: "desk", label: "Desk", href: `/dashboard?store=${s}` },
    { key: "tickets", label: "Tickets", href: `/dashboard/tickets?store=${s}` },
    { key: "inventory", label: "Inventory", href: `/dashboard/inventory?store=${s}` },
    { key: "book", label: "Bound book", href: `/dashboard/book?store=${s}` },
    ...(manager ? [
      { key: "reports", label: "Reports", href: `/dashboard/reports?store=${s}`, wideOnly: true },
      { key: "activity", label: "Activity", href: `/dashboard/activity?store=${s}`, wideOnly: true },
    ] as Item[] : []),
  ];
  const now: Item[] = [
    ...(manager ? [{ key: "import", label: "Import", href: `/dashboard/import?store=${s}` }] as Item[] : []),
    { key: "team", label: "Team", href: `/dashboard/team?store=${s}` },
    { key: "settings", label: "Settings", href: `/dashboard/settings?store=${s}` },
    { key: "security", label: "Security", href: `/dashboard/security?store=${s}` },
  ];
  const shown = now.find((i) => i.key === current);
  const tabs = shown ? [...daily, shown] : daily;
  const others = ctx.stores.filter((x) => x.store.id !== s);
  const storeName = `${ctx.store.name}${ctx.store.is_demo ? " (demo)" : ""}`;
  const support = contactEmail();
  return (
    <>
      <header className="top staff">
        <Logo />
        <form className="find" role="search" action="/dashboard/search">
          <input type="hidden" name="store" value={s} />
          <input id="find" type="search" name="q" defaultValue={query} maxLength={200} autoComplete="off" enterKeyHint="search"
            placeholder="Find a customer, serial, item or #" aria-label="Find a customer, firearm, item or record number" />
          <button type="submit" aria-label="Search">
            <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
              <circle cx="8.5" cy="8.5" r="5.75" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="M13 13l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </form>
        {/* key: a new page or store starts with the menu closed */}
        <details className="menu" data-menu key={`${current}-${s}`}>
          <summary><span className="menu-store">{storeName}</span><span className="sr-only"> menu</span></summary>
          <div className="menu-list">
            {others.length > 0 && (
              <>
                <p className="menu-head">Switch store</p>
                {others.map((x) => (
                  <Link key={x.store.id} href={`/dashboard?store=${x.store.id}`}>{x.store.name}{x.store.is_demo ? " (demo)" : ""}</Link>
                ))}
                <hr />
              </>
            )}
            {daily.filter((i) => i.wideOnly).map((i) => (
              <Link key={i.key} className="narrow-only" href={i.href} aria-current={i.key === current ? "page" : undefined}>{i.label}</Link>
            ))}
            {now.map((i) => (
              <Link key={i.key} href={i.href} aria-current={i.key === current ? "page" : undefined}>{i.label}</Link>
            ))}
            {support && <a href={`mailto:${support}?subject=${encodeURIComponent(`Caliber help: ${ctx.store.name}`)}`}>Email Caliber support</a>}
            <hr />
            <form action={signOut}><button type="submit">Sign out</button></form>
          </div>
        </details>
        <nav className="nav" aria-label="Main">
          {tabs.map((i) => (
            <Link key={i.key} href={i.href} className={i.wideOnly && i.key !== current ? "wide-only" : undefined}
              aria-current={i.key === current ? "page" : undefined}>{i.label}</Link>
          ))}
        </nav>
      </header>
      {ctx.store.is_demo && (
        <p className="banner demo" role="note">
          <b>Demo store.</b> Everything here is sample data: the customers aren&apos;t real, and it never sends texts or emails.
          {ctx.role === "owner" && <> <Link href={`/dashboard/settings?store=${s}#demo`}>Refill or delete it</Link></>}
        </p>
      )}
      {ctx.lockedStores > 0 && (
        <p className="banner" role="status">
          {ctx.lockedStores === 1 ? "One of your stores requires" : `${ctx.lockedStores} of your stores require`} two-step sign-in.{" "}
          <Link href={`/dashboard/security?store=${s}`}>Set it up</Link> to open {ctx.lockedStores === 1 ? "it" : "them"}.
        </p>
      )}
      {(ctx.store.idle_timeout_minutes ?? 0) > 0 && <IdleGuard minutes={ctx.store.idle_timeout_minutes!} />}
      <HeaderKeys />
      <InstallApp />
    </>
  );
}
