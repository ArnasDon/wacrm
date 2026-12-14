# Anonymous Website Visitor cleanup preview

**Status:** preview only — **no deletes performed**  
**Account:** Danitha Digital  
**Generated:** 2026-12-14

## Definition

Anonymous candidate = contact named `Website visitor` / `Visitor` with empty phone and null email.

## Counts (live query)

| Bucket | Count | Action |
| --- | ---: | --- |
| Total anonymous contacts | 48 | Review |
| Safe delete candidates (no customer msgs, no enquiry, no active session) | 0 | None yet |
| Welcome-only + still has active session | 5 | Keep until session expires |
| Has customer messages or enquiry | 43 | **Keep** (history) |

## Relationships checked

- `conversations` / `messages` / `enquiries` / `website_visitor_sessions`
- No empty-safe rows today after validation traffic

## Proposed retention (for approval later)

1. Never delete contacts with customer messages or enquiries.
2. After session expiry + 7 days: delete anonymous contacts with **zero** customer messages and **zero** enquiries (welcome-only ghosts).
3. Prefer preventing new permanent empties: convert/associate on form submit (already implemented via merge/update).

## Approval needed

Reply with approval to run a scripted dry-run delete list, then a second approval to execute deletes.
