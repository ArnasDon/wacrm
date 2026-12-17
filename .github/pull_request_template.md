<!--
Keep this short and specific. The commit message is where the "why"
lives; this is where the reviewer gets the "what" and "how to try it".
How changes are proposed: CONTRIBUTING.md.
-->

## Summary

<!-- One or two sentences. What does this PR do? -->

## What changed

<!-- Bullet list of the actual changes. Link file paths when useful. -->

## Test plan

<!--
How did you verify this works? How should the reviewer verify it?
Tick the boxes as you go.
-->

- [ ] `pnpm run typecheck` clean.
- [ ] `pnpm run lint` — no new errors.
- [ ] `pnpm format:changed` — the files you changed are formatted (only those).
- [ ] `pnpm run build` succeeds.
- [ ] `pnpm test` passes (needs a local Supabase for the `db` project; `pnpm run test:unit` otherwise).
- [ ] Feature / fix manually exercised in the browser (or the reason it can't be).

## Related

<!-- Link the issue this closes, or "Part of #N" for multi-PR work. -->

<!--
Heads up:
- Security issues: do not disclose here; see .github/SECURITY.md.
- New migration: bundles in `docs/deploy` regenerated and `pnpm gen:types` run.
- Dependencies changed: `pnpm licenses` run.
- New deps: please justify briefly in the commit message or PR body.
- Behaviour changes that affect whoever runs this: update `docs/`.
-->
