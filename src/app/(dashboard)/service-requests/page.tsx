"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useLocale } from "next-intl";
import { toast } from "sonner";
import { Search, Plus, ClipboardList, Clock3, CheckCircle2, AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { ServiceRequestDocuments } from "@/components/service-requests/service-request-documents";

type ServiceStatus = "pending" | "in_progress" | "awaiting_documents" | "completed" | "rejected";
type OfficialStatus = "not_submitted" | "submitted" | "in_process" | "approved" | "rejected" | "ready" | "unknown";
type ServiceType = "income_certificate" | "domicile_certificate" | "caste_certificate" | "pan_card" | "birth_certificate" | "death_certificate" | "ration_card" | "pension" | "scholarship" | "utility_bill" | "other";
type ServiceRequest = {
  id: string;
  reference_id: string;
  applicant_name: string;
  phone: string;
  service_type: ServiceType;
  status: ServiceStatus;
  priority: "normal" | "urgent";
  notes: string;
  documents_required: string[];
  documents_received: string[];
  official_reference_id: string | null;
  official_status: OfficialStatus;
  submitted_at: string | null;
  created_at: string;
};

const COPY = {
  en: {
    title: "Service requests", subtitle: "Register citizen enquiries and track service applications from one workspace.",
    newRequest: "New request", search: "Search name, phone or reference…", applicant: "Applicant name", phone: "Phone number",
    service: "Service", priority: "Priority", normal: "Normal", urgent: "Urgent", notes: "Staff notes (optional)",
    create: "Create request", cancel: "Cancel", creating: "Creating…", reference: "Reference", status: "Status",
    created: "Created", actions: "Update status", pending: "Pending", in_progress: "In progress",
    officialStatus: "Official portal status", officialReference: "Official reference", saveOfficial: "Save", not_submitted: "Not submitted", submitted: "Submitted", in_process: "In process", approved: "Approved", ready: "Ready", unknown: "Not checked",
    awaiting_documents: "Awaiting documents", completed: "Completed", rejected: "Rejected",
    income_certificate: "Income certificate", domicile_certificate: "Domicile certificate", caste_certificate: "Caste certificate", pan_card: "PAN Card",
    birth_certificate: "Birth certificate", death_certificate: "Death certificate", ration_card: "Ration card",
    pension: "Pension", scholarship: "Scholarship", utility_bill: "Utility bill", other: "Other service",
    total: "Total requests", open: "Open requests", waiting: "Awaiting documents", done: "Completed",
    empty: "No service requests yet", emptyHint: "Create the first request to start tracking CSC services.",
    loadError: "Could not load service requests.", saveError: "Could not save the request.", saved: "Request created.",
    statusSaved: "Status updated.", noAccess: "Your account is not ready. Refresh and try again.",
    checklist: "Suggested document checklist", documents: "Documents", noNotes: "No notes", loading: "Loading service requests…",
    safety: "Use this register for operational tracking only. Do not upload Aadhaar, identity scans or other sensitive documents until secure document storage and retention controls are configured.",
  },
  ur: {
    title: "سروس درخواستیں", subtitle: "شہریوں کی درخواستیں درج کریں اور ان کی پیش رفت ایک جگہ دیکھیں۔",
    newRequest: "نئی درخواست", search: "نام، فون یا حوالہ تلاش کریں…", applicant: "درخواست گزار کا نام", phone: "فون نمبر",
    service: "سروس", priority: "ترجیح", normal: "عام", urgent: "فوری", notes: "عملے کے نوٹس (اختیاری)",
    create: "درخواست بنائیں", cancel: "منسوخ", creating: "بن رہی ہے…", reference: "حوالہ نمبر", status: "حیثیت",
    created: "تاریخ", actions: "حیثیت تبدیل کریں", pending: "زیر التوا", in_progress: "جاری ہے",
    officialStatus: "سرکاری پورٹل کی حیثیت", officialReference: "سرکاری حوالہ", saveOfficial: "محفوظ کریں", not_submitted: "جمع نہیں", submitted: "جمع", in_process: "زیر کارروائی", approved: "منظور", ready: "تیار", unknown: "چیک نہیں کیا",
    awaiting_documents: "دستاویزات درکار", completed: "مکمل", rejected: "مسترد",
    income_certificate: "آمدنی سرٹیفکیٹ", domicile_certificate: "رہائشی سرٹیفکیٹ", caste_certificate: "ذات سرٹیفکیٹ",
    birth_certificate: "پیدائش سرٹیفکیٹ", death_certificate: "وفات سرٹیفکیٹ", ration_card: "راشن کارڈ",
    pension: "پنشن", scholarship: "وظیفہ", utility_bill: "یوٹیلیٹی بل", other: "دیگر سروس",
    total: "کل درخواستیں", open: "کھلی درخواستیں", waiting: "دستاویزات درکار", done: "مکمل",
    empty: "ابھی کوئی درخواست نہیں", emptyHint: "CSC سروسز ٹریک کرنے کے لیے پہلی درخواست بنائیں۔",
    loadError: "درخواستیں لوڈ نہیں ہو سکیں۔", saveError: "درخواست محفوظ نہیں ہو سکی۔", saved: "درخواست بن گئی۔",
    statusSaved: "حیثیت تبدیل ہو گئی۔", noAccess: "آپ کا اکاؤنٹ تیار نہیں۔ دوبارہ کوشش کریں۔",
    checklist: "تجویز کردہ دستاویزات کی فہرست", documents: "دستاویزات", noNotes: "کوئی نوٹس نہیں", loading: "درخواستیں لوڈ ہو رہی ہیں…",
    safety: "یہ فہرست صرف کام کی نگرانی کے لیے ہے۔ محفوظ اسٹوریج اور ڈیٹا رکھنے کے اصول طے ہونے تک آدھار یا شناختی دستاویزات اپ لوڈ نہ کریں۔",
  },
  ks: {
    title: "سروس درخواستہٕ", subtitle: "شہریَن ہُنٛد درخواست درج کٔرِو تہٕ سروسَن ہُنٛد حال اَکھ جایہِ پٮ۪ٹھ دِیویو۔",
    newRequest: "نٔو درخواست", search: "ناو، فون یا حوالہ ژھانڈِو…", applicant: "درخواست دِن وولُک ناو", phone: "فون نمبر",
    service: "سروس", priority: "ترجیح", normal: "عام", urgent: "جلدی", notes: "عملہٕ ہُنٛد نوٹ (اختیاری)",
    create: "درخواست بناوِو", cancel: "منسوخ", creating: "بناوان…", reference: "حوالہ نمبر", status: "حالت",
    created: "تاریخ", actions: "حالت بدلاوِو", pending: "انتظارس منز", in_progress: "جاری",
    officialStatus: "سرکاری پورٹل ہُنٛد حال", officialReference: "سرکاری حوالہ", saveOfficial: "محفوظ کٔرِو", not_submitted: "جمع چھِ نہٕ", submitted: "جمع", in_process: "کارروائی منز", approved: "منظور", ready: "تیار", unknown: "چیک چھِ نہٕ", awaiting_documents: "دستاویزات چھِ ضرورت",
    completed: "مکمل", rejected: "رد", income_certificate: "آمدنی سرٹیفکیٹ", domicile_certificate: "رہائشی سرٹیفکیٹ",
    caste_certificate: "ذات سرٹیفکیٹ", birth_certificate: "پیدائش سرٹیفکیٹ", death_certificate: "وفات سرٹیفکیٹ",
    ration_card: "راشن کارڈ", pension: "پنشن", scholarship: "وظیفہ", utility_bill: "بل", other: "بیٚیہِ سروس",
    total: "کُل درخواستہٕ", open: "کھُلہٕ درخواستہٕ", waiting: "دستاویزات چھِ ضرورت", done: "مکمل",
    empty: "اَتھ وِزِ کُنہِ درخواست چھِ نہٕ", emptyHint: "CSC سروس ٹریک کرنہٕ باپتھ اَکھ درخواست بناوِو۔",
    loadError: "درخواستہٕ لوڈ کرنہٕ منز مسئلہٕ۔", saveError: "درخواست محفوظ گٔیہِ نہٕ۔", saved: "درخواست بٔنٲوِتھ۔",
    statusSaved: "حالت بدلی۔", noAccess: "اکاؤنٹ تیار چھُ نہٕ۔ دوبارہ کوشش کٔرِو۔",
    checklist: "دستاویزات ہُنٛد تجویز شدہ فہرست", documents: "دستاویزات", noNotes: "نوٹ چھِ نہٕ", loading: "درخواستہٕ لوڈ گژھان…",
    safety: "یہِ فہرست صرف کام ٹریک کرنہٕ باپتھ چھِ۔ محفوظ اسٹوریج تہٕ ڈیٹا پالیسی بناونہٕ توتام آدھار یا شناختی دستاویز اپ لوڈ مَت کٔرِو۔",
  },
} as const;

const DOCUMENTS: Record<ServiceType, string[]> = {
  income_certificate: ["Identity proof", "Address proof", "Income proof"],
  domicile_certificate: ["Identity proof", "Residence proof", "Date-of-birth proof"],
  caste_certificate: ["Identity proof", "Address proof", "Relevant supporting certificate"],
  pan_card: ["PAN-accepted identity proof", "Date-of-birth proof", "Address proof if required", "Photograph/signature if required"],
  birth_certificate: ["Hospital or birth record", "Parent/guardian identity proof"],
  death_certificate: ["Medical/death record", "Applicant identity proof"],
  ration_card: ["Family details", "Address proof", "Identity proofs for family members"],
  pension: ["Identity proof", "Age proof", "Bank details"],
  scholarship: ["Student identity", "Enrollment proof", "Previous marksheet"],
  utility_bill: ["Consumer/account number", "Latest bill"],
  other: ["Service-specific supporting documents"],
};

const SERVICES: ServiceType[] = ["income_certificate", "domicile_certificate", "caste_certificate", "pan_card", "birth_certificate", "death_certificate", "ration_card", "pension", "scholarship", "utility_bill", "other"];
const STATUSES: ServiceStatus[] = ["pending", "in_progress", "awaiting_documents", "completed", "rejected"];
const OFFICIAL_STATUSES: OfficialStatus[] = ["not_submitted", "submitted", "in_process", "approved", "rejected", "ready", "unknown"];

export default function ServiceRequestsPage() {
  const locale = useLocale();
  const t = COPY[(locale.startsWith("ur") ? "ur" : locale.startsWith("ks") ? "ks" : "en") as "en" | "ur" | "ks"];
  const { accountId, user, profileLoading, canSendMessages } = useAuth();
  const supabase = createClient();
  const [rows, setRows] = useState<ServiceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [service, setService] = useState<ServiceType>("income_certificate");
  const [priority, setPriority] = useState<"normal" | "urgent">("normal");
  const [notes, setNotes] = useState("");

  const load = useCallback(async () => {
    if (!accountId) { setLoading(false); return; }
    setLoading(true);
    const { data, error } = await supabase.from("service_requests").select("*").order("created_at", { ascending: false }).limit(250);
    if (error) toast.error(t.loadError);
    else setRows((data ?? []) as ServiceRequest[]);
    setLoading(false);
  }, [accountId, supabase, t.loadError]);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => [r.reference_id, r.applicant_name, r.phone].some((v) => v.toLowerCase().includes(q)));
  }, [rows, search]);

  const counts = useMemo(() => ({
    total: rows.length,
    open: rows.filter((r) => !["completed", "rejected"].includes(r.status)).length,
    waiting: rows.filter((r) => r.status === "awaiting_documents").length,
    done: rows.filter((r) => r.status === "completed").length,
  }), [rows]);

  async function createRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!accountId || !user || !canSendMessages) { toast.error(t.noAccess); return; }
    setSaving(true);
    const reference = `JS-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const { data, error } = await supabase.from("service_requests").insert({
      account_id: accountId,
      created_by_user_id: user.id,
      reference_id: reference,
      applicant_name: name.trim(),
      phone: phone.trim(),
      service_type: service,
      priority,
      notes: notes.trim(),
      documents_required: DOCUMENTS[service],
      documents_received: [],
    }).select("*").single();
    setSaving(false);
    if (error || !data) { toast.error(t.saveError); return; }
    setRows((prev) => [data as ServiceRequest, ...prev]);
    setName(""); setPhone(""); setNotes(""); setPriority("normal"); setService("income_certificate"); setShowForm(false);
    toast.success(t.saved);
  }

  async function updateDocument(id: string, document: string, checked: boolean) {
    if (!canSendMessages) return;
    const current = rows.find((row) => row.id === id);
    if (!current) return;
    const next = checked
      ? [...current.documents_received, document]
      : current.documents_received.filter((item) => item !== document);
    const { error } = await supabase.from("service_requests").update({ documents_received: next }).eq("id", id);
    if (error) { toast.error(t.saveError); return; }
    setRows((prev) => prev.map((row) => row.id === id ? { ...row, documents_received: next } : row));
  }

  async function updateOfficialStatus(id: string, official_status: OfficialStatus) {
    if (!canSendMessages) return;
    const current = rows.find((row) => row.id === id);
    const patch: Record<string, string | null> = { official_status };
    if (official_status === "submitted" && !current?.submitted_at) patch.submitted_at = new Date().toISOString();
    const { error } = await supabase.from("service_requests").update(patch).eq("id", id);
    if (error) { toast.error(t.saveError); return; }
    setRows((prev) => prev.map((row) => row.id === id ? { ...row, official_status, submitted_at: patch.submitted_at ?? row.submitted_at } : row));
    toast.success(t.statusSaved);
  }

  async function updateOfficialReference(id: string, official_reference_id: string) {
    if (!canSendMessages) return;
    const value = official_reference_id.trim().slice(0, 120) || null;
    const { error } = await supabase.from("service_requests").update({ official_reference_id: value }).eq("id", id);
    if (error) { toast.error(t.saveError); return; }
    setRows((prev) => prev.map((row) => row.id === id ? { ...row, official_reference_id: value } : row));
    toast.success(t.statusSaved);
  }

  async function updateStatus(id: string, status: ServiceStatus) {
    if (!canSendMessages) return;
    const response = await fetch("/api/service-requests/" + id + "/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) { toast.error(result.error || t.saveError); return; }
    setRows((prev) => prev.map((r) => r.id === id ? { ...r, status } : r));
    if (result.notificationSent) toast.success(t.statusSaved + " WhatsApp notification sent.");
    else if (result.notificationError) toast.warning(t.statusSaved + " WhatsApp notification failed: " + result.notificationError);
    else toast.success(t.statusSaved);
  }

  const label = (key: string) => (t as Record<string, string>)[key] ?? key.replaceAll("_", " ");
  const statusVariant = (status: ServiceStatus) => status === "completed" ? "default" : status === "rejected" ? "destructive" : "secondary";

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div><h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1><p className="mt-1 text-sm text-muted-foreground">{t.subtitle}</p></div>
        <Button onClick={() => setShowForm((v) => !v)} disabled={!canSendMessages}><Plus className="mr-2 h-4 w-4" />{t.newRequest}</Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { title: t.total, value: counts.total, icon: ClipboardList },
          { title: t.open, value: counts.open, icon: Clock3 },
          { title: t.waiting, value: counts.waiting, icon: AlertCircle },
          { title: t.done, value: counts.done, icon: CheckCircle2 },
        ].map((item) => <Card key={item.title}><CardContent className="flex items-center justify-between p-4"><div><p className="text-sm text-muted-foreground">{item.title}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{item.value}</p></div><item.icon className="h-5 w-5 text-muted-foreground" /></CardContent></Card>)}
      </div>

      {showForm && <Card><CardHeader><CardTitle>{t.newRequest}</CardTitle></CardHeader><CardContent><form onSubmit={createRequest} className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2"><Label htmlFor="applicant-name">{t.applicant}</Label><Input id="applicant-name" required minLength={2} maxLength={160} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor="applicant-phone">{t.phone}</Label><Input id="applicant-phone" required minLength={6} maxLength={32} value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor="service-type">{t.service}</Label><select id="service-type" value={service} onChange={(e) => setService(e.target.value as ServiceType)} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm">{SERVICES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></div>
        <div className="space-y-2"><Label htmlFor="service-priority">{t.priority}</Label><select id="service-priority" value={priority} onChange={(e) => setPriority(e.target.value as "normal" | "urgent")} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"><option value="normal">{t.normal}</option><option value="urgent">{t.urgent}</option></select></div>
        <div className="space-y-2 md:col-span-2"><Label htmlFor="service-notes">{t.notes}</Label><Textarea id="service-notes" rows={3} maxLength={3000} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm md:col-span-2"><p className="mb-2 font-medium">{t.checklist}</p><ul className="list-inside list-disc text-muted-foreground">{DOCUMENTS[service].map((d) => <li key={d}>{d}</li>)}</ul></div>
        <div className="flex justify-end gap-2 md:col-span-2"><Button type="button" variant="outline" onClick={() => setShowForm(false)}>{t.cancel}</Button><Button type="submit" disabled={saving}>{saving ? t.creating : t.create}</Button></div>
      </form></CardContent></Card>}

      <Card><CardContent className="space-y-4 p-4">
        <div className="relative max-w-md"><Search className="absolute top-2.5 left-3 h-4 w-4 text-muted-foreground" /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t.search} className="pl-9" /></div>
        {loading || profileLoading ? <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" />{t.loading}</div> : filtered.length === 0 ? <div className="py-12 text-center"><ClipboardList className="mx-auto mb-3 h-8 w-8 text-muted-foreground" /><p className="font-medium">{t.empty}</p><p className="mt-1 text-sm text-muted-foreground">{t.emptyHint}</p></div> : <div className="overflow-x-auto"><table className="w-full min-w-[1000px] text-sm"><thead><tr className="border-b text-start text-muted-foreground"><th className="p-3">{t.reference}</th><th className="p-3">{t.applicant}</th><th className="p-3">{t.service}</th><th className="p-3">{t.documents}</th><th className="p-3">{t.status}</th><th className="p-3">{t.officialStatus}</th><th className="p-3">{t.created}</th><th className="p-3">{t.actions}</th></tr></thead><tbody>{filtered.map((r) => <tr key={r.id} className="border-b last:border-0"><td className="p-3 font-mono text-xs">{r.reference_id}{r.priority === "urgent" && <Badge variant="destructive" className="ml-2">{t.urgent}</Badge>}</td><td className="p-3"><p className="font-medium">{r.applicant_name}</p><p className="text-xs text-muted-foreground">{r.phone}</p></td><td className="p-3">{label(r.service_type)}</td><td className="p-3"><details className="min-w-40"><summary className="cursor-pointer text-xs text-primary">{r.documents_received.length}/{r.documents_required.length} {t.documents}</summary><div className="mt-2 space-y-2 rounded-md border border-border bg-card p-2">{r.documents_required.map((document) => <label key={document} className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={r.documents_received.includes(document)} disabled={!canSendMessages} onChange={(event) => void updateDocument(r.id, document, event.target.checked)} /><span>{document}</span></label>)}</div></details>{accountId && <ServiceRequestDocuments accountId={accountId} requestId={r.id} canUpload={canSendMessages} />}</td><td className="p-3"><Badge variant={statusVariant(r.status)}>{label(r.status)}</Badge></td><td className="p-3"><div className="flex min-w-52 flex-col gap-2"><select aria-label={t.officialStatus} value={r.official_status ?? "not_submitted"} disabled={!canSendMessages} onChange={(e) => void updateOfficialStatus(r.id, e.target.value as OfficialStatus)} className="h-8 rounded-md border border-input bg-background px-2 text-xs">{OFFICIAL_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select><Input aria-label={t.officialReference} key={`${r.id}-${r.official_reference_id ?? ""}`} defaultValue={r.official_reference_id ?? ""} placeholder={t.officialReference} maxLength={120} disabled={!canSendMessages} onBlur={(e) => { if (e.target.value !== (r.official_reference_id ?? "")) void updateOfficialReference(r.id, e.target.value); }} className="h-8 text-xs" /></div></td><td className="p-3 text-muted-foreground">{new Date(r.created_at).toLocaleDateString(locale)}</td><td className="p-3"><select aria-label={t.actions} value={r.status} disabled={!canSendMessages} onChange={(e) => void updateStatus(r.id, e.target.value as ServiceStatus)} className="h-8 rounded-md border border-input bg-background px-2 text-xs">{STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></td></tr>)}</tbody></table></div>}
      </CardContent></Card>

      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-muted-foreground">{t.safety}</div>
    </div>
  );
}
