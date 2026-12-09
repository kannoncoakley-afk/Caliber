import Link from "next/link";
import { Logo } from "@/components/Logo";
import { IdleGuard } from "@/components/IdleGuard";
import { InstallApp } from "@/components/InstallApp";
import { signOut } from "@/app/login/actions";
import { canManage, type StaffContext } from "@/lib/staff";

export type NavKey = "desk" | "tickets" | "inventory" | "book" | "reports" | "activity" | "team" | "settings" | "security";

/** Header for every staff page: main sections, store switcher, sign out, auto sign-out and the install offer. */
export function StaffHeader({ ctx, current }: {
  ctx: Pick<StaffContext, "store" | "stores" | "role" | "lockedStores">;
  current: NavKey;
}) {
  const s = ctx.store.id;
  const items: [NavKey, string, string][] = [
    ["desk", "Desk", `/dashboard?store=${s}`],
    ["tickets", "Tickets", `/dashboard/tickets?store=${s}`],
    ["inventory", "Inventory", `/dashboard/inventory?store=${s}`],
    ["book", "Bound book", `/dashboard/book?store=${s}`],
    ...(canManage(ctx.role) ? [
      ["reports", "Reports", `/dashboard/reports?store=${s}`],
      ["activity", "Activity", `/dashboard/activity?store=${s}`],
    ] as [NavKey, string, string][] : []),
    ["team", "Team", `/dashboard/team?store=${s}`],
    ["settings", "Settings", `/dashboard/settings?store=${s}`],
    ["security", "Security", `/dashboard/security?store=${s}`],
  ];
  return (
    <>
      <header className="top">
        <Logo />
        <nav className="nav" aria-label="Main">
          {items.map(([k, label, href]) => (
            <Link key={k} href={href} aria-current={k === current ? "page" : undefined}>{label}</Link>
          ))}
        </nav>
        {ctx.stores.length > 1 && (
          <details className="store-pick">
            <summary>{ctx.store.name}{ctx.store.is_demo ? " (demo)" : ""}</summary>
            <div>
              {ctx.stores.map((x) => (
                <Link key={x.store.id} href={`/dashboard?store=${x.store.id}`} aria-current={x.store.id === s ? "true" : undefined}>
                  {x.store.name}{x.store.is_demo ? " (demo)" : ""}
                </Link>
              ))}
            </div>
          </details>
        )}
        <form action={signOut}><button className="alt" type="submit">Sign out</button></form>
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
      <InstallApp />
    </>
  );
}
