"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FileText, Download, Trash2, Upload, Loader2 } from "lucide-react";

const BUCKET = "csc-documents";
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_TYPES = ["application/pdf", "image/jpeg", "image/png"];

type StoredDocument = {
  id: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
  created_at: string;
};

type Props = {
  accountId: string;
  requestId: string;
  canUpload: boolean;
};

export function ServiceRequestDocuments({ accountId, requestId, canUpload }: Props) {
  const supabase = createClient();
  const [documents, setDocuments] = useState<StoredDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);

  const loadDocuments = useCallback(async () => {
    const { data, error } = await supabase
      .from("service_request_documents")
      .select("id,storage_path,file_name,mime_type,file_size_bytes,created_at")
      .eq("account_id", accountId)
      .eq("service_request_id", requestId)
      .order("created_at", { ascending: false });

    if (error) {
      toast.error("Could not load documents. Check your account access.");
    } else {
      setDocuments((data ?? []) as StoredDocument[]);
    }
    setLoading(false);
  }, [accountId, requestId, supabase]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  async function uploadDocument() {
    if (!selectedFile || !consent || uploading) return;
    if (!ALLOWED_TYPES.includes(selectedFile.type)) {
      toast.error("Only PDF, JPG and PNG files are allowed.");
      return;
    }
    if (selectedFile.size < 1 || selectedFile.size > MAX_FILE_SIZE) {
      toast.error("File must be smaller than 10 MB.");
      return;
    }

    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) {
      toast.error("Please sign in again before uploading.");
      return;
    }

    setUploading(true);
    const extension = selectedFile.type === "application/pdf" ? "pdf" : selectedFile.type === "image/jpeg" ? "jpg" : "png";
    const storagePath = `${accountId}/${requestId}/${crypto.randomUUID()}.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from(BUCKET)
      .upload(storagePath, selectedFile, {
        cacheControl: "0",
        contentType: selectedFile.type,
        upsert: false,
      });

    if (uploadError) {
      setUploading(false);
      toast.error(uploadError.message || "File upload failed.");
      return;
    }

    const { error: recordError } = await supabase.from("service_request_documents").insert({
      account_id: accountId,
      service_request_id: requestId,
      storage_path: storagePath,
      file_name: selectedFile.name.slice(0, 255),
      mime_type: selectedFile.type,
      file_size_bytes: selectedFile.size,
      uploaded_by_user_id: authData.user.id,
      consent_confirmed: true,
    });

    if (recordError) {
      await supabase.storage.from(BUCKET).remove([storagePath]);
      setUploading(false);
      toast.error(recordError.message || "Document record could not be saved.");
      return;
    }

    setSelectedFile(null);
    setConsent(false);
    setUploading(false);
    toast.success("Document securely uploaded.");
    await loadDocuments();
  }

  async function downloadDocument(document: StoredDocument) {
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(document.storage_path, 60, { download: document.file_name });

    if (error || !data?.signedUrl) {
      toast.error("You do not have permission to access this document.");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  async function deleteDocument(document: StoredDocument) {
    if (!window.confirm(`Permanently delete "${document.file_name}"?`)) return;
    const { error: storageError } = await supabase.storage.from(BUCKET).remove([document.storage_path]);
    if (storageError) {
      toast.error("Delete denied. Only CSC administrators can remove stored documents.");
      return;
    }
    const { error: recordError } = await supabase
      .from("service_request_documents")
      .delete()
      .eq("id", document.id)
      .eq("account_id", accountId);
    if (recordError) {
      toast.error("The file was removed, but its record could not be cleared. Contact an administrator.");
      return;
    }
    setDocuments((current) => current.filter((item) => item.id !== document.id));
    toast.success("Document permanently deleted.");
  }

  return (
    <div className="mt-3 min-w-52 space-y-2 rounded-md border border-border p-2">
      <p className="text-xs font-medium">Citizen documents (private)</p>
      <div className="space-y-1">
        {loading ? <p className="text-xs text-muted-foreground">Loading files…</p> : documents.length === 0 ? (
          <p className="text-xs text-muted-foreground">No uploaded documents.</p>
        ) : documents.map((document) => (
          <div key={document.id} className="flex items-center gap-2 rounded bg-muted/40 p-2">
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium" title={document.file_name}>{document.file_name}</p>
              <p className="text-[10px] text-muted-foreground">{(document.file_size_bytes / 1024 / 1024).toFixed(2)} MB · {new Date(document.created_at).toLocaleDateString()}</p>
            </div>
            <Button type="button" size="icon" variant="ghost" className="h-7 w-7" title="Download (60-second link)" onClick={() => void downloadDocument(document)}>
              <Download className="h-3.5 w-3.5" />
            </Button>
            <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-destructive" title="Delete (admin only)" onClick={() => void deleteDocument(document)}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ))}
      </div>
{canUpload && <>
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          className="block w-full text-xs file:mr-2 file:rounded file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs"
          onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)}
          disabled={uploading}
        />
        <p className="text-[10px] text-muted-foreground">PDF, JPG or PNG · Maximum 10 MB per file.</p>
        {selectedFile && (
          <div className="flex items-start gap-2">
            <Checkbox id={`consent-${requestId}`} checked={consent} onCheckedChange={(value) => setConsent(value === true)} />
            <label htmlFor={`consent-${requestId}`} className="text-[11px] leading-4 text-muted-foreground">
              I confirm the applicant has given permission for this document to be stored for this service request.
            </label>
          </div>
        )}
        <Button type="button" size="sm" className="w-full" disabled={!selectedFile || !consent || uploading} onClick={() => void uploadDocument()}>
          {uploading ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-2 h-3.5 w-3.5" />}
          {uploading ? "Uploading…" : "Upload document"}
        </Button>
      </>}
    </div>
  );
}
