"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LADDER_DAYS, addDays, localDate } from "@/lib/follow-ups";

interface FileRow { id: string; content_type: string; content_text: string | null; created_at: string }

/** Per-chat follow-up scheduler and (owner only) file deletion. */
export function ChatTools({ conversationId }: { conversationId: string }) {
  const { accountId, accountRole } = useAuth();
  const [panel, setPanel] = useState<"follow" | "files" | null>(null);
  const [purpose, setPurpose] = useState("");
  const [base, setBase] = useState(() => localDate());
  const [custom, setCustom] = useState("");
  const [pending, setPending] = useState<{ id: string; due_date: string; purpose: string }[]>([]);
  const [files, setFiles] = useState<FileRow[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const db = createClient();
    if (panel === "follow") {
      const { data } = await db.from("follow_ups").select("id, due_date, purpose")
        .eq("conversation_id", conversationId).eq("status", "pending").order("due_date");
      setPending(data ?? []);
    } else if (panel === "files") {
      const { data, error } = await db.from("messages").select("id, content_type, content_text, created_at")
        .eq("conversation_id", conversationId).not("media_url", "is", null)
        .order("created_at", { ascending: false }).limit(1000);
      if (error) toast.error(error.message);
      setFiles((data as FileRow[]) ?? []);
      setPicked(new Set());
    }
  }, [panel, conversationId]);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  // A customer's own date replaces the ladder; a new ladder replaces the old plan.
  const schedule = async (mode: "ladder" | "date") => {
    if (!purpose.trim()) return toast.error("Enter the purpose of the follow-up");
    if (mode === "date" && !custom) return toast.error("Pick the customer’s date");
    if (!accountId) return;
    setBusy(true);
    const db = createClient();
    const rows = (mode === "date" ? [{ due_date: custom, step_day: null }]
      : LADDER_DAYS.map((d) => ({ due_date: addDays(base, d), step_day: d })))
      .map((r) => ({ ...r, account_id: accountId, conversation_id: conversationId, purpose: purpose.trim() }));
    // Insert first, then retire the old plan, so a failure never loses it.
    const { data, error } = await db.from("follow_ups").insert(rows).select("id");
    if (error) toast.error(error.message);
    else {
      const { error: cancelError } = await db.from("follow_ups").update({ status: "cancelled" })
        .eq("conversation_id", conversationId).eq("status", "pending")
        .not("id", "in", `(${data.map((r) => r.id).join(",")})`);
      if (cancelError) toast.error(cancelError.message);
      else toast.success(mode === "date" ? "Follow-up set for that date only" : "Follow-up plan created");
      await load();
    }
    setBusy(false);
  };

  const deleteFiles = async () => {
    if (!window.confirm(`Permanently delete ${picked.size} file(s)? This cannot be undone.`)) return;
    setBusy(true);
    const res = await fetch(`/api/conversations/${conversationId}/files`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message_ids: [...picked] }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(body.error ?? "Delete failed");
    else toast.success(`${body.deleted} file(s) deleted. Reopen the chat to refresh.`);
    await load();
    setBusy(false);
  };

  return (
    <>
      <Button variant="ghost" size="icon-sm" title="Follow-up" aria-label="Follow-up" onClick={() => setPanel("follow")}>
        <CalendarClock className="h-4 w-4" />
      </Button>
      {accountRole === "owner" && (
        <Button variant="ghost" size="icon-sm" title="Delete files" aria-label="Delete files" onClick={() => setPanel("files")}>
          <Trash2 className="h-4 w-4" />
        </Button>
      )}
      <Dialog open={panel !== null} onOpenChange={(o) => !o && setPanel(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{panel === "files" ? "Files in this chat" : "Follow-up"}</DialogTitle>
          </DialogHeader>
          {panel === "follow" && (
            <div className="space-y-3 text-sm">
              <Input list="follow-up-purposes" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="Purpose (required)" />
              <datalist id="follow-up-purposes">
                {["Quote", "Payment", "Documents", "Renewal", "Call back"].map((p) => <option key={p} value={p} />)}
              </datalist>
              <label className="block">Plan on days {LADDER_DAYS.join(", ")} counted from
                <Input type="date" value={base} onChange={(e) => setBase(e.target.value || localDate())} />
              </label>
              <Button disabled={busy} onClick={() => schedule("ladder")}>Create plan</Button>
              <label className="block">Or the customer asked for this date
                <Input type="date" min={localDate()} value={custom} onChange={(e) => setCustom(e.target.value)} />
              </label>
              <Button disabled={busy} variant="outline" onClick={() => schedule("date")}>Follow up only on this date</Button>
              {pending.length > 0 && (
                <ul className="border-t border-border pt-2">
                  {pending.map((f) => <li key={f.id}>{f.due_date}: {f.purpose}</li>)}
                </ul>
              )}
            </div>
          )}
          {panel === "files" && (
            <div className="space-y-2 text-sm">
              {files.length === 0 ? <p className="text-muted-foreground">No files.</p> : (
                <>
                  <label className="flex gap-2 font-medium">
                    <input type="checkbox" checked={picked.size === files.length}
                      onChange={(e) => setPicked(new Set(e.target.checked ? files.map((f) => f.id) : []))} />
                    Select all ({files.length})
                  </label>
                  {files.map((f) => (
                    <label key={f.id} className="flex gap-2">
                      <input type="checkbox" checked={picked.has(f.id)} onChange={() => setPicked((prev) => {
                        const next = new Set(prev);
                        if (!next.delete(f.id)) next.add(f.id);
                        return next;
                      })} />
                      <span className="truncate">{f.content_type}: {f.content_text || new Date(f.created_at).toLocaleString()}</span>
                    </label>
                  ))}
                  <Button variant="destructive" disabled={busy || picked.size === 0} onClick={deleteFiles}>Delete selected</Button>
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
