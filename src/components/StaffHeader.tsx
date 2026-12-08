import Link from "next/link";
import { Logo } from "@/components/Logo";
import { IdleGuard } from "@/components/IdleGuard";
import { InstallApp } from "@/components/InstallApp";
import { signOut } from "@/app/login/actions";
import { canManage, type StaffContext } from "@/lib/staff";

export type NavKey = "desk" | "tickets" | "inventory" | "reports" | "activity" | "team" | "settings" | "security";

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
            <summary>{ctx.store.name}</summary>
            <div>
              {ctx.stores.map((x) => (
                <Link key={x.store.id} href={`/dashboard?store=${x.store.id}`} aria-current={x.store.id === s ? "true" : undefined}>{x.store.name}</Link>
              ))}
            </div>
          </details>
        )}
        <form action={signOut}><button className="alt" type="submit">Sign out</button></form>
      </header>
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
