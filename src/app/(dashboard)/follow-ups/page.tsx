"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { localDate } from "@/lib/follow-ups";
import { formatPhone } from "@/lib/phone-display";

interface Row {
  id: string; due_date: string; purpose: string; step_day: number | null; conversation_id: string;
  conversation: { contact: { name: string | null; phone: string | null } | null } | null;
}

export default function FollowUpsPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await createClient().from("follow_ups")
      .select("id, due_date, purpose, step_day, conversation_id, conversation:conversations(contact:contacts(name, phone))")
      .eq("status", "pending").order("due_date").limit(1000);
    if (error) toast.error(error.message);
    setRows((data as unknown as Row[]) ?? []);
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const done = async (id: string) => {
    const { error } = await createClient().from("follow_ups").update({ status: "done" }).eq("id", id);
    if (error) toast.error(error.message);
    await load();
  };

  const today = localDate();
  const groups = [
    { title: "Overdue", items: rows?.filter((r) => r.due_date < today) ?? [] },
    { title: "Today", items: rows?.filter((r) => r.due_date === today) ?? [] },
    { title: "Upcoming", items: rows?.filter((r) => r.due_date > today) ?? [] },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-bold text-foreground">Follow-ups</h1>
      {rows === null ? <p className="text-muted-foreground">Loading…</p> : groups.map((g) => (
        <section key={g.title}>
          <h2 className="mb-2 font-semibold text-foreground">{g.title} ({g.items.length})</h2>
          <ul className="space-y-2">
            {g.items.map((r) => (
              <li key={r.id} className="flex items-center gap-3 rounded-lg border border-border bg-card p-3 text-sm">
                <Link href={`/inbox?c=${r.conversation_id}`} className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">
                    {r.conversation?.contact?.name || formatPhone(r.conversation?.contact?.phone) || "Unknown"}
                  </span>
                  <span className="text-muted-foreground">
                    {r.due_date} · {r.purpose} · {r.step_day ? `day ${r.step_day}` : "customer’s date"}
                  </span>
                </Link>
                <Button size="sm" variant="outline" onClick={() => done(r.id)}>Done</Button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
