"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Pre-filled with the saved default; editable before every send. */
export function ContactCardDialog({ conversationId, open, onOpenChange }: {
  conversationId: string; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [save, setSave] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    void createClient().from("user_contact_cards").select("name, phone").maybeSingle().then(({ data }) => {
      setName(data?.name ?? "");
      setPhone(data?.phone ?? "");
      setSave(!data);
    });
  }, [open]);

  const send = async () => {
    setBusy(true);
    try {
      if (save) {
        const { error } = await createClient().from("user_contact_cards").upsert({ name, phone });
        if (error) toast.error(`Default not saved: ${error.message}`);
      }
      const res = await fetch(`/api/conversations/${conversationId}/contact-card`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, phone }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return void toast.error(body.error ?? "Send failed");
      onOpenChange(false);
    } catch {
      toast.error("Send failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Send contact card</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" inputMode="tel" />
          <label className="flex gap-2">
            <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
            Save as my default
          </label>
          <Button disabled={busy || !name.trim() || !phone.trim()} onClick={send}>Send</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
