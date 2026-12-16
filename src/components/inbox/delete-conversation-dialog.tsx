"use client";

import { useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Conversation } from "@/types";

interface DeleteConversationDialogProps {
  conversation: Conversation | null;
  onClose: () => void;
  onDeleted: (conversationId: string) => void;
}

/** Asked from the desktop list and from the phone's chat actions. */
export function DeleteConversationDialog({ conversation, onClose, onDeleted }: DeleteConversationDialogProps) {
  const t = useTranslations("Inbox.conversationList");
  const [deleting, setDeleting] = useState(false);

  const handleConfirm = async () => {
    if (!conversation) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/conversations/${conversation.id}`, { method: "DELETE" });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        throw new Error(payload?.error || `Delete failed: ${res.status}`);
      }
      // Realtime would eventually deliver the same DELETE, but not fast
      // enough to feel responsive.
      onDeleted(conversation.id);
      toast.success(t("deleteSuccess"));
      onClose();
    } catch (err) {
      console.error(err);
      toast.error(err instanceof Error ? err.message : t("deleteError"));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog
      open={conversation !== null}
      onOpenChange={(open) => {
        // Never let a backdrop click strand an in-flight request.
        if (!open && !deleting) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-amber-400" />
            {t("deleteTitle")}
          </DialogTitle>
          <DialogDescription>
            {t("deleteDescription", {
              name: conversation?.contact?.name || conversation?.contact?.phone || t("unknown"),
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={deleting} onClick={onClose}>
            {t("deleteCancel")}
          </Button>
          <Button className="bg-red-600 text-white hover:bg-red-700" disabled={deleting} onClick={handleConfirm}>
            {deleting && <Loader2 className="size-4 animate-spin" />}
            {t("deleteConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
