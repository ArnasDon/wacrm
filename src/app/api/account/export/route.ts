import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getT } from "@/lib/i18n/translate";
import {
  AccountExportError,
  exportFileName,
  isAccountExportFormat,
  streamAccountExport,
  streamContactsCsv,
  supabaseExportReader,
  toByteStream,
} from "@/lib/account-data/export";
import {
  accountMediaPrefixes,
  listObjectPaths,
  StorageOperationError,
} from "@/lib/storage/account-objects";

const t = getT("Api");

const CONTENT_TYPES = {
  json: "application/json; charset=utf-8",
  "contacts-csv": "text/csv; charset=utf-8",
} as const;

function logExportFailure(accountId: string) {
  return (err: unknown) => {
    const reason =
      err instanceof AccountExportError
        ? `table:${err.table}`
        : err instanceof StorageOperationError
          ? "storage"
          : "unknown";
    console.error(
      "[account.export]",
      JSON.stringify({ event: "account.export_failed", account_id: accountId, reason }),
    );
  };
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("admin");

    const format = new URL(request.url).searchParams.get("format") ?? "json";
    if (!isAccountExportFormat(format)) {
      return NextResponse.json(
        { error: t("account.export.formatInvalid") },
        { status: 400 },
      );
    }

    const limit = checkRateLimit(
      `account:export:${format}:${ctx.accountId}`,
      RATE_LIMITS.accountExport,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const now = new Date();
    const reader = supabaseExportReader(ctx.supabase);
    const chunks =
      format === "json"
        ? streamAccountExport({
            reader,
            accountId: ctx.accountId,
            now,
            mediaObjects: async function* () {
              for (const prefix of accountMediaPrefixes(ctx.accountId)) {
                yield* listObjectPaths(ctx.supabase.storage, prefix);
              }
            },
          })
        : streamContactsCsv(reader, ctx.accountId);

    console.info(
      "[account.export]",
      JSON.stringify({ event: "account.export_started", account_id: ctx.accountId, format }),
    );

    return new Response(toByteStream(chunks, logExportFailure(ctx.accountId)), {
      headers: {
        "Content-Type": CONTENT_TYPES[format],
        "Content-Disposition": `attachment; filename="${exportFileName(format, now)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
