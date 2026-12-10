import { staffContext } from "@/lib/staff";
import { templateCsv, templateName } from "@/lib/import/templates";

export const dynamic = "force-dynamic";

/** A blank list to fill in, or (practice=1, demo stores) the practice file. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const { store } = await staffContext(url.searchParams.get("store") ?? undefined);
  const kind = url.searchParams.get("kind") === "stock" ? "stock" : "firearms";
  const practice = url.searchParams.get("practice") === "1" && !!store.is_demo;
  return new Response(`﻿${templateCsv(kind, practice)}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${templateName(kind, practice)}"`,
      "cache-control": "no-store",
    },
  });
}
