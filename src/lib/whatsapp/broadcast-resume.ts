export type ResumeScope = 'pending' | 'failed' | 'all';

export const RESUME_SCOPES: readonly ResumeScope[] = [
  'pending',
  'failed',
  'all',
];

export const RESUME_MAX_PER_REQUEST = 1000;
export const RESUME_MAX_SCAN_PAGES = 25;
