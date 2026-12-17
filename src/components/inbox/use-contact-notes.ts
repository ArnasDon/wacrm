"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { ContactNote } from "@/types";

const NO_NOTES: ContactNote[] = [];

/**
 * Internal notes of one contact, oldest first. Without `contactId` there is
 * nothing to read. A new `version` reads them again.
 */
export function useContactNotes(
  contactId: string | undefined,
  accountId: string | null | undefined,
  userId: string | undefined,
  version: string,
) {
  const [state, setState] = useState<{ contactId?: string; rows: ContactNote[] }>({ rows: [] });
  const notes = state.contactId === contactId ? state.rows : NO_NOTES;

  useEffect(() => {
    if (!contactId) return;
    let cancelled = false;
    createClient()
      .from("contact_notes")
      .select("*")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) console.error("Failed to fetch contact notes:", error.message);
        else setState({ contactId, rows: (data as ContactNote[]) ?? [] });
      });
    return () => {
      cancelled = true;
    };
  }, [contactId, version]);

  /** Resolves false when it was not stored. */
  const addNote = useCallback(
    async (text: string): Promise<boolean> => {
      if (!contactId || !accountId || !userId) return false;
      const { data, error } = await createClient()
        .from("contact_notes")
        .insert({ contact_id: contactId, account_id: accountId, user_id: userId, note_text: text })
        .select()
        .single();
      if (error || !data) return false;
      setState((current) => ({
        contactId,
        rows: [...(current.contactId === contactId ? current.rows : []), data as ContactNote],
      }));
      return true;
    },
    [contactId, accountId, userId],
  );

  return { notes, addNote };
}
