// src/app/[slug]/campaign-agent/[[...rest]]/page.tsx
//
// Shim: the sidebar builds links as /{slug}/campaign-agent, but the real
// pages live at /campaign-agent (and /campaign-agent/new, /campaign-agent/<id>)
// under the (dashboard) route group. Without this file every slugged URL,
// e.g. /admin/campaign-agent, is a 404.
import { redirect } from "next/navigation";

export default async function Page({
  params,
}: {
  params: Promise<{ slug: string; rest?: string[] }>;
}) {
  const { rest } = await params;
  const tail = (rest ?? []).map(encodeURIComponent).join("/");
  redirect(tail ? `/campaign-agent/${tail}` : "/campaign-agent");
}
