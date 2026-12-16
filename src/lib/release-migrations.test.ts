import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('release migration versions', () => {
  it('adds lead stages without resetting conversation history', () => {
    const sql = readFileSync(new URL('../../supabase/migrations/072_conversation_lead_statuses.sql', import.meta.url), 'utf8');
    expect(sql).toContain("ADD COLUMN lead_stage TEXT NOT NULL DEFAULT 'pending'");
    expect(sql).toContain('conversations_lead_stage_check');
    expect(sql).not.toMatch(/UPDATE|DROP CONSTRAINT|dashboard_overview|closed_at|ALTER COLUMN status/i);
  });
  it('has one SQL migration per version after merging upstream changes', () => {
    const files = readdirSync(new URL('../../supabase/migrations/', import.meta.url))
      .filter((file) => file.endsWith('.sql'));
    const versions = files.map((file) => file.split('_')[0]);
    expect(versions.length).toBe(new Set(versions).size);
    expect(files).toContain('061_leave_account.sql');
    expect(files).toContain('070_ai_cloud_providers.sql');
  });
});
