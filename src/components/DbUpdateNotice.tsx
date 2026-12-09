/** Shown where a feature needs a database update until it has been run in Supabase. */
export function DbUpdateNotice({ what, update, file }: { what: string; update: string; file: string }) {
  return (
    <section className="card stack" role="status">
      <h2>One more step: run database update {update}</h2>
      <p>{what} needs the latest database update. It takes about a minute.</p>
      <ol className="steps">
        <li>In Supabase, open <b>SQL Editor</b> and click <b>New query</b>.</li>
        <li>Paste the whole file <code>supabase/migrations/{file}</code> and click <b>Run</b>.</li>
        <li>When it says Success, reload this page.</li>
      </ol>
      <p className="muted">Use the file in <code>supabase/migrations</code>. The files in <code>supabase/tests</code> are for local testing only and fail in Supabase.</p>
    </section>
  );
}
