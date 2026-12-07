import Link from "next/link";

export default function Home() {
  return (
    <>
      <header className="top"><b className="brand">Caliber</b><Link href="/login">Staff sign in</Link></header>
      <main className="narrow">
        <h1>Transfers, handled.</h1>
        <p>Caliber gives your shop an online booking page for transfers, arrival check-in, pickup scheduling and customer notices in one dashboard.</p>
        <p><Link className="btn" href="/login">Sign in</Link> <Link className="btn alt" href="/setup">Set up your store</Link></p>
      </main>
    </>
  );
}
