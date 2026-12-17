"use client";

import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import dynamic from "next/dynamic";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspacePermissions } from "@/hooks/use-workspace-permissions";
import { LoadError } from "@/components/dashboard/load-error";
import { IconButton } from "@/components/ui/icon-button";
import { formatCurrency } from "@/lib/currency";
import { TranscriptionConsent } from "@/components/calls/transcription-consent";
import { useAiSummaryNote } from "@/hooks/use-ai-summary-note";
import { CommercialMemory } from "@/components/contacts/commercial-memory";
import { AiSummaryNoteCard } from "@/components/contacts/ai-summary-note";
import { cn } from "@/lib/utils";
import type { Contact, Deal, ContactNote, Tag, ContactTask } from "@/types";
import {
  Phone,
  Mail,
  Copy,
  Check,
  Tag as TagIcon,
  DollarSign,
  StickyNote,
  Plus,
  CalendarCheck,
  CheckSquare,
  Square,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { format } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { dateFnsLocale } from "@/lib/i18n/date-locale";
import { toast } from "sonner";

// Only for who opens it: the chat does not carry the form.
const ChatDealForm = dynamic(() =>
  import("@/components/pipelines/chat-deal-form").then((module) => module.ChatDealForm),
);

interface ContactSidebarProps {
  contact: Contact | null;
  conversationId?: string | null;
  /** The mobile profile already shows who the contact is above this panel. */
  hideIdentity?: boolean;
}

export function ContactSidebar(props: ContactSidebarProps) {
  return (
    <div data-testid="contact-panel" className="h-full w-70">
      <ContactSidebarContent
        key={`${props.contact?.id ?? "pending"}:${props.conversationId ?? ""}`}
        {...props}
      />
    </div>
  );
}

function ContactSidebarContent({
  contact,
  conversationId,
  hideIdentity = false,
}: ContactSidebarProps) {
  const tSidebar = useTranslations("Inbox.sidebar");
  const tThread = useTranslations("Inbox.messageThread");
  const dateLocale = dateFnsLocale(useLocale());

  const { accountId, isViewer, defaultCurrency } = useAuth();
  const { can } = useWorkspacePermissions();
  const canEditDeals = can("pipeline.write");
  const { note: aiSummary } = useAiSummaryNote(contact?.id, conversationId);
  const [dataLoaded, setDataLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  /** Goes up to read the contact's data again. */
  const [reload, setReload] = useState(0);
  /** The deal in the form: null is a new one, undefined means never opened. */
  const [editedDeal, setEditedDeal] = useState<Deal | null>();
  const [dealFormOpen, setDealFormOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [tasks, setTasks] = useState<ContactTask[]>([]);
  const [tags, setTags] = useState<(Tag & { contact_tag_id: string })[]>([]);
  const [newNote, setNewNote] = useState("");
  const [addingNote, setAddingNote] = useState(false);

  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskDueAt, setNewTaskDueAt] = useState("");
  const [nowTimestamp, setNowTimestamp] = useState(() => Date.now());
  const [addingTask, setAddingTask] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNowTimestamp(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!contact) return;
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      const supabase = createClient();

      // Fetch deals, notes, tasks, and tags in parallel
      const [dealsRes, notesRes, tasksRes, tagsRes] = await Promise.all([
        supabase
          .from("deals")
          .select("*, stage:pipeline_stages(*)")
          .eq("contact_id", contact.id)
          .abortSignal(controller.signal)
          .order("created_at", { ascending: false }),
        supabase
          .from("contact_notes")
          .select("*")
          .eq("contact_id", contact.id)
          .abortSignal(controller.signal)
          .order("created_at", { ascending: false }),
        supabase
          .from("contact_tasks")
          .select("*")
          .eq("contact_id", contact.id)
          .abortSignal(controller.signal)
          .order("due_at", { ascending: true }),
        supabase
          .from("contact_tags")
          .select("id, tag_id, tags(*)")
          .eq("contact_id", contact.id)
          .abortSignal(controller.signal),
      ]);

      if (cancelled) return;
      const error = [dealsRes, notesRes, tasksRes, tagsRes].find((result) => result.error)?.error;
      if (error) console.error("Failed to load the contact's data:", error.message);
      setLoadFailed(Boolean(error));
      if (dealsRes.data) setDeals(dealsRes.data);
      if (notesRes.data) setNotes(notesRes.data);
      if (tasksRes.data) setTasks(tasksRes.data);
      if (tagsRes.data) {
        const mapped = tagsRes.data
          .filter((ct: Record<string, unknown>) => ct.tags)
          .map((ct: Record<string, unknown>) => ({
            ...(ct.tags as Tag),
            contact_tag_id: ct.id as string,
          }));
        setTags(mapped);
      }
    })()
      .catch((error) => {
        if (cancelled) return;
        console.error("Failed to fetch contact data:", error);
        setLoadFailed(true);
      })
      .finally(() => {
        if (!cancelled) setDataLoaded(true);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [contact, reload]);

  const handleCopyPhone = useCallback(async () => {
    if (!contact?.phone) return;
    await navigator.clipboard.writeText(contact.phone);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    // Dep is the whole `contact` object (not `contact?.phone`) so the
    // React Compiler's inference agrees with the manual dep list —
    // fixes the `preserve-manual-memoization` lint error.
  }, [contact]);

  const handleAddNote = useCallback(async () => {
    if (!contact || !newNote.trim()) return;
    if (!accountId) return;
    setAddingNote(true);

    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;

    const { data, error } = await supabase
      .from("contact_notes")
      .insert({
        contact_id: contact.id,
        account_id: accountId,
        user_id: user?.id,
        note_text: newNote.trim(),
      })
      .select()
      .single();

    if (!error && data) {
      setNotes((prev) => [data, ...prev]);
      setNewNote("");
    } else {
      toast.error(tSidebar("noteError"));
    }
    setAddingNote(false);
  }, [contact, newNote, accountId, tSidebar]);

  const handleAddTask = useCallback(async () => {
    if (!contact || !newTaskTitle.trim() || !newTaskDueAt) return;
    if (!accountId) return;
    setAddingTask(true);

    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;

    if (!user?.id) {
      toast.error(tSidebar("taskCreateError"));
      setAddingTask(false);
      return;
    }

    const { data, error } = await supabase
      .from("contact_tasks")
      .insert({
        contact_id: contact.id,
        account_id: accountId,
        conversation_id: conversationId || null,
        created_by: user.id,
        title: newTaskTitle.trim(),
        due_at: new Date(newTaskDueAt).toISOString(),
      })
      .select()
      .single();

    if (error || !data) {
      toast.error(tSidebar("taskCreateError"));
    } else {
      setTasks((prev) =>
        [...prev, data].sort(
          (a, b) => new Date(a.due_at).getTime() - new Date(b.due_at).getTime(),
        ),
      );
      setNewTaskTitle("");
      setNewTaskDueAt("");
    }
    setAddingTask(false);
  }, [
    contact,
    newTaskTitle,
    newTaskDueAt,
    accountId,
    conversationId,
    tSidebar,
  ]);

  const handleToggleTask = useCallback(
    async (task: ContactTask) => {
      const supabase = createClient();
      const now = new Date().toISOString();
      const newCompletedAt = task.completed_at ? null : now;
      const newNotifiedAt = newCompletedAt ? task.notified_at : null;

      // Optimistic local update
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id
            ? {
                ...t,
                completed_at: newCompletedAt,
                notified_at: newNotifiedAt,
                updated_at: now,
              }
            : t,
        ),
      );

      const updatePayload = newCompletedAt
        ? { completed_at: newCompletedAt, updated_at: now }
        : { completed_at: null, notified_at: null, updated_at: now };

      const { error } = await supabase
        .from("contact_tasks")
        .update(updatePayload)
        .eq("id", task.id);

      if (error) {
        toast.error(tSidebar("taskUpdateError"));
        // Revert optimistic update
        setTasks((prev) => prev.map((t) => (t.id === task.id ? task : t)));
      }
    },
    [tSidebar],
  );

  if (!contact) {
    return (
      <div className="flex h-full w-70 items-center justify-center border-l border-border bg-card">
        <p className="text-sm text-muted-foreground">
          {conversationId
            ? tThread("loadingConversation")
            : tThread("selectConversation")}
        </p>
      </div>
    );
  }

  const displayName = contact.name || contact.phone || tSidebar("noPhone");
  const initials = displayName.charAt(0).toUpperCase();

  function openDeal(deal: Deal | null) {
    setEditedDeal(deal);
    setDealFormOpen(true);
  }

  return (
    <div className="flex h-full w-70 flex-col border-l border-border bg-card">
      <ScrollArea className="flex-1">
      <div className="px-4 pt-3"><TranscriptionConsent contactId={contact.id} /></div>
        <div className="p-4">
          {/* Contact Info */}
          <div className={cn("flex min-w-0 flex-col items-center text-center", hideIdentity && "hidden")}>
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted text-lg font-semibold text-foreground">
              {contact.avatar_url ? (
                <img
                  src={contact.avatar_url}
                  alt={displayName}
                  className="h-16 w-16 rounded-full object-cover"
                />
              ) : (
                initials
              )}
            </div>
            <h3 className="mt-3 max-w-full text-sm font-semibold text-foreground wrap-anywhere">
              {displayName}
            </h3>
            {contact.company && (
              <p className="max-w-full text-xs text-muted-foreground wrap-anywhere">{contact.company}</p>
            )}
          </div>

          {/* Phone */}
          <div className={cn("space-y-2", !hideIdentity && "mt-4")}>
            {contact.phone ? (
              <button
                type="button"
                onClick={handleCopyPhone}
                aria-label={tSidebar("copyPhone", { phone: contact.phone })}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted pointer-coarse:min-h-11"
              >
                <Phone className="h-4 w-4 text-muted-foreground" />
                <span className="flex-1 text-left">{contact.phone}</span>
                {copied ? (
                  <Check className="h-3 w-3 text-primary" />
                ) : (
                  <Copy className="h-3 w-3 text-muted-foreground" />
                )}
              </button>
            ) : (
              <p className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground">
                <Phone className="h-4 w-4" />
                {tSidebar("noPhone")}
              </p>
            )}

            {contact.email && (
              <div className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground">
                <Mail className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="truncate" title={contact.email}>{contact.email}</span>
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border" />

          {!dataLoaded ? (
            <div
              data-testid="contact-skeleton"
              aria-hidden="true"
              className="space-y-4"
            >
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="bg-muted/60 h-20 rounded-lg" />
              ))}
            </div>
          ) : (
            <>
              {loadFailed && (
                <LoadError
                  message={tSidebar("loadFailed")}
                  retry={tSidebar("retry")}
                  onRetry={() => setReload((n) => n + 1)}
                  className="mb-4"
                />
              )}
              {/* Tags */}
              <div>
                <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  <TagIcon className="h-3 w-3" />
                  {tSidebar("tags")}
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {tags.length === 0 && !loadFailed ? (
                    <p className="px-1 text-xs text-muted-foreground">
                      {tSidebar("noTags")}
                    </p>
                  ) : (
                    tags.map((tag) => (
                      <span
                        key={tag.contact_tag_id}
                        className="max-w-full rounded-full px-2 py-0.5 text-[10px] font-medium wrap-anywhere"
                        style={{
                          backgroundColor: `${tag.color}20`,
                          color: tag.color,
                        }}
                      >
                        {tag.name}
                      </span>
                    ))
                  )}
                </div>
              </div>

              {/* Divider */}
              <div className="my-4 border-t border-border" />

              {/* Active Deals */}
              <div>
                <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  <DollarSign className="h-3 w-3" />
                  {tSidebar("deals")}
                  {canEditDeals && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => openDeal(null)}
                      className="ml-auto tracking-normal normal-case text-primary"
                    >
                      <Plus />
                      {tSidebar("newDeal")}
                    </Button>
                  )}
                </div>
                <div className="mt-2 space-y-2">
                  {deals.length === 0 && !loadFailed ? (
                    <p className="px-1 text-xs text-muted-foreground">
                      {tSidebar("noDeals")}
                    </p>
                  ) : (
                    deals.map((deal) => {
                      const card = (
                        <>
                          <span className="block text-sm font-medium text-foreground wrap-anywhere">
                            {deal.title}
                          </span>
                          <span className="mt-1 flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                            <span>
                              {formatCurrency(deal.value, deal.currency || defaultCurrency)}
                              {deal.status === "won" && ` · ${tSidebar("dealWon")}`}
                              {deal.status === "lost" && ` · ${tSidebar("dealLost")}`}
                            </span>
                            {deal.stage && (
                              <span
                                className="max-w-full rounded-full px-1.5 py-0.5 text-[10px] wrap-anywhere"
                                style={{
                                  backgroundColor: `${deal.stage.color}20`,
                                  color: deal.stage.color,
                                }}
                              >
                                {deal.stage.name}
                              </span>
                            )}
                          </span>
                        </>
                      );
                      return canEditDeals ? (
                        <button
                          key={deal.id}
                          type="button"
                          onClick={() => openDeal(deal)}
                          className="block w-full rounded-lg bg-muted px-3 py-2 text-left outline-none hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring"
                        >
                          {card}
                        </button>
                      ) : (
                        <div key={deal.id} className="rounded-lg bg-muted px-3 py-2">
                          {card}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Divider */}
              <div className="my-4 border-t border-border" />

              {/* Notes */}
              <div>
                <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  <StickyNote className="h-3 w-3" />
                  {tSidebar("notes")}
                </div>
                <div className="mt-2">
                  <div className="flex gap-2">
                    <textarea
                      value={newNote}
                      onChange={(e) => setNewNote(e.target.value)}
                      placeholder={tSidebar("addNotePlaceholder")}
                      aria-label={tSidebar("addNotePlaceholder")}
                      rows={2}
                      className="min-w-0 flex-1 resize-none rounded-lg border border-input bg-muted px-3 py-2 text-xs text-foreground placeholder-muted-foreground outline-none focus:border-primary/50"
                    />
                    <IconButton
                      label={tSidebar("saveNote")}
                      variant="default"
                      className="h-auto w-7 hover:bg-primary/90"
                      onClick={handleAddNote}
                      disabled={!newNote.trim() || addingNote}
                    >
                      <Plus className="h-3 w-3" />
                    </IconButton>
                  </div>

                  <div className="mt-2 space-y-2">
                    {aiSummary && <AiSummaryNoteCard note={aiSummary} />}
                    <CommercialMemory contactId={contact.id} />
                    {notes.map((note) => (
                      <div
                        key={note.id}
                        className="rounded-lg bg-muted px-3 py-2"
                      >
                        <p className="whitespace-pre-wrap text-xs text-muted-foreground wrap-anywhere">
                          {note.note_text}
                        </p>
                        <p className="mt-1 text-[10px] text-muted-foreground">
                          {/* `PP` is date-fns' localized date token, so the
                          order follows the locale — "10 de ago de 2026"
                          rather than the English "ago 10, 2026" a
                          literal "MMM d, yyyy" would produce. The time
                          stays an explicit 24h HH:mm, as everywhere
                          else in the inbox. */}
                          {format(new Date(note.created_at), "PP HH:mm", {
                            locale: dateLocale,
                          })}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Divider */}
              <div className="my-4 border-t border-border" />

              {/* Tasks */}
              <div>
                <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  <CalendarCheck className="h-3 w-3" />
                  {tSidebar("tasks")}
                </div>
                <div className="mt-2 space-y-2">
                  {!isViewer && (
                    <div className="space-y-1.5">
                      <input
                        type="text"
                        value={newTaskTitle}
                        onChange={(e) => setNewTaskTitle(e.target.value)}
                        placeholder={tSidebar("addTaskPlaceholder")}
                        aria-label={tSidebar("addTaskPlaceholder")}
                        className="w-full rounded-lg border border-input bg-muted px-3 py-1.5 text-xs text-foreground placeholder-muted-foreground outline-none focus:border-primary/50"
                      />
                      <div className="flex gap-2">
                        <input
                          type="datetime-local"
                          value={newTaskDueAt}
                          onChange={(e) => setNewTaskDueAt(e.target.value)}
                          aria-label={tSidebar("dueAt")}
                          className="min-w-0 flex-1 rounded-lg border border-input bg-muted px-2 py-1 text-[11px] text-foreground outline-none focus:border-primary/50"
                        />
                        <IconButton
                          label={tSidebar("saveTask")}
                          variant="default"
                          className="h-auto w-7 hover:bg-primary/90"
                          onClick={handleAddTask}
                          disabled={
                            !newTaskTitle.trim() || !newTaskDueAt || addingTask
                          }
                        >
                          <Plus className="h-3 w-3" />
                        </IconButton>
                      </div>
                    </div>
                  )}

                  <div className="mt-2 space-y-1.5">
                    {tasks.length === 0 && !loadFailed ? (
                      <p className="px-1 text-xs text-muted-foreground">
                        {tSidebar("noTasks")}
                      </p>
                    ) : (
                      tasks.map((task) => {
                        const isDone = !!task.completed_at;
                        const isOverdue =
                          !isDone &&
                          new Date(task.due_at).getTime() < nowTimestamp;

                        return (
                          <div
                            key={task.id}
                            className={cn(
                              "flex items-start gap-2 rounded-lg p-2 transition-colors",
                              isDone
                                ? "bg-muted/40 opacity-70"
                                : isOverdue
                                  ? "border-destructive/30 bg-destructive/5 border"
                                  : "bg-muted",
                            )}
                          >
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={isDone}
                              aria-label={tSidebar("completeTask", { title: task.title })}
                              onClick={() => handleToggleTask(task)}
                              className="-my-1 -ml-1 grid size-6 shrink-0 place-items-center text-muted-foreground hover:text-foreground pointer-coarse:-m-2 pointer-coarse:size-11"
                            >
                              {isDone ? (
                                <CheckSquare className="h-3.5 w-3.5 text-primary" />
                              ) : (
                                <Square className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <div className="min-w-0 flex-1">
                              <p
                                className={cn(
                                  "text-xs leading-snug font-medium wrap-anywhere",
                                  isDone
                                    ? "text-muted-foreground line-through"
                                    : isOverdue
                                      ? "text-destructive"
                                      : "text-foreground",
                                )}
                              >
                                {task.title}
                              </p>
                              <p className="mt-0.5 text-[10px] text-muted-foreground">
                                {format(new Date(task.due_at), "PP HH:mm", {
                                  locale: dateLocale,
                                })}
                              </p>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </ScrollArea>
      {editedDeal !== undefined && (
        <ChatDealForm
          contact={contact}
          deal={editedDeal}
          open={dealFormOpen}
          onOpenChange={setDealFormOpen}
          onSaved={() => setReload((n) => n + 1)}
        />
      )}
    </div>
  );
}
