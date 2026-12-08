/** Shown on the desk when customers can't open the store's pages, with the cause and the fix. */
export function CustomerPagesWarning({ problem, canFix }: { problem: string; canFix: boolean }) {
  return (
    <div className="panel alert" role="alert">
      <p><b>Customers can&apos;t open your booking page or their order pages right now.</b> They see &quot;page not found.&quot;</p>
      {canFix ? (
        <>
          <p>Cause: {problem}</p>
          <ol className="steps">
            <li>In Supabase, open this store&apos;s project, then Project Settings, then API Keys. Copy the <b>secret</b> key (it starts with sb_secret_), or the <b>service_role</b> key under Legacy API Keys.</li>
            <li>In Vercel, open the caliber project, then Settings, then Environment Variables. Edit <b>SUPABASE_SERVICE_ROLE_KEY</b>, paste the key on its own (no quotation marks, no &quot;Bearer&quot;) and save.</li>
            <li>Redeploy: Deployments, then the newest one, then ⋯, then Redeploy. When it finishes, reload this page. This message goes away once customers can open their pages.</li>
          </ol>
        </>
      ) : (
        <p>Let the store owner know.</p>
      )}
    </div>
  );
}
