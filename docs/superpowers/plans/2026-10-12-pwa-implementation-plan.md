# Implementation Plan — PWA Integration for WARCM WhatsApp CRM

This plan implements a production-ready Progressive Web App (PWA) for WARCM WhatsApp CRM, ensuring installability, offline fallback support, and strict security/caching boundaries that protect sensitive CRM data.

---

## User Review Required

> [!IMPORTANT]
> Critical security boundary: The service worker will **never** cache API endpoints, Supabase authentication state, messages, contacts, or private CRM pages.

---

## Proposed Changes

### 1. Web App Manifest & Meta Tags
- **File:** `src/app/manifest.ts` (Next.js dynamic metadata manifest)
- **File:** `src/app/layout.tsx` (Add apple-touch-icon, mobile web app meta tags)
- **Assets:** Ensure app icons (192x192, 512x512) and apple-touch-icon are available.

### 2. Offline Fallback Page
- **File:** `src/app/offline/page.tsx`
- Branded offline notification page with a "Try Again" button.

### 3. Service Worker
- **File:** `public/sw.js`
- Caches immutable static assets (`_next/static`, icons).
- Intercepts navigation requests and returns `/offline` when offline.
- Strictly bypasses all `/api/`, authentication, and CRM routes (Network-only).

### 4. Client-side PWA Registration & Install Banner
- **File:** `src/components/pwa/pwa-register.tsx`
- Registers service worker and handles `beforeinstallprompt` for installation UX.

---

## Verification Plan

1. Run `npm run lint` and `npm run typecheck`.
2. Run `npm run build` to confirm static export / production bundle generation succeeds.
3. Test manifest and service worker loading.
