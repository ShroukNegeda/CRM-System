# Codex Prompt Template — Execute a CRM Phase

Copy this prompt and replace the bracketed phase information. Read-only audit tasks should not use this execution prompt.

---

You are implementing **Phase [NUMBER] — [PHASE NAME]** in the existing CRM at `C:\CRM-System`.

## Required starting context

Before planning edits, read these repository documents:

1. `docs/CRM_HANDOFF_CONTEXT.md`
2. `docs/CRM_IMPLEMENTATION_AUDIT.md` — especially Phase [NUMBER] and upstream dependencies
3. `docs/CRM_IMPLEMENTATION_STATUS.json`
4. `docs/CRM_EXECUTION_ROADMAP.md`
5. The original detailed implementation plan / phase requirements for Phase [NUMBER]

Do not rely on chat history or previous reports when the current source, migrations, environment status, or these documents disagree. Reinspect the actual working tree and report the discrepancy.

## Scope and preservation

- Implement only missing/incomplete requirements for Phase [NUMBER]. First inspect current UI, backend, schema/migrations, permission model, tests and related existing workflows.
- Reuse existing code and architecture. Do not create duplicate routes, pages, models, permissions or migrations.
- Preserve all existing work, including uncommitted Security, Treasury, Meta, Docker and package-lock changes. Inspect `git status` and targeted diffs before edits; never reset, clean, revert or overwrite unrelated work.
- Preserve these business rules: team/department data isolation; server-side permission checks; Customer has many Customer Files; each File has at most one Contract; contract total may include separate translation fees; employee commission base is service amount only; only confirmed receipts affect Treasury balances; no cross-currency aggregation without exchange-rate rules.
- Do not expose or print `.env` values, access tokens, app secrets, webhook tokens, passwords, or private customer information.

## Database safety

- Inspect migration history and current target without revealing connection credentials.
- Do not apply migrations, run seeds/demo data, reset/truncate/drop tables, or run any test/helper that may touch/reset a database unless the task explicitly authorizes it and you have verified a dedicated disposable database.
- `apps/api/tests/helpers.ts::resetDb()` truncates all public tables. Treat any API integration suite importing it as destructive unless isolated `crm_test` is proven.
- Do not use `prisma migrate reset`. Do not alter existing migration history. Migrations must be forward-only and reviewed.
- If an isolated test database is unavailable, run only database-free tests and report integration tests as not executed.

## Implementation process

1. Restate the phase's exact requirements and current status from the audit.
2. Trace each relevant user workflow from UI event through API/authz/service/database/audit/notification.
3. Identify existing implementation to retain and exact missing/broken parts; do not rewrite completed features.
4. Implement the smallest complete change for this phase using existing conventions.
5. Add/update focused tests for requirements and regressions. Do not weaken auth, role scope, financial validations or data privacy.
6. Run safe focused tests, typechecks, schema validation/builds and `git diff --check`. Do not claim a check passed unless its command completed successfully.
7. Reinspect the final diff and ensure unrelated user changes remain intact.
8. After successful implementation, update `CRM_IMPLEMENTATION_AUDIT.md`, `CRM_IMPLEMENTATION_STATUS.json`, `CRM_EXECUTION_ROADMAP.md`, and `CRM_HANDOFF_CONTEXT.md` with evidence, test execution status, remaining blockers and migration state. Preserve unresolved findings.

## Completion criteria

Do not mark Phase [NUMBER] `COMPLETE` unless every requirement has implementation evidence and appropriate tests/runtime verification. Mark individual requirements `UNVERIFIED`, `BLOCKED`, or `EXTERNAL ACTION REQUIRED` where appropriate. Separate code work from external administrator actions.

## Final report

Report:

- Requirements completed, partial and blocked.
- Files/modules changed and exact APIs/models/migrations.
- Permissions and resource scopes enforced.
- Tests run with actual results, tests not run and why.
- Migration created/applied/pending state; never imply it was applied if it was not.
- External actions/credentials/hosting needed.
- Remaining risks and the next phase dependency.
- Confirmation that existing changes were preserved and no destructive DB action occurred.

Do not commit or push unless explicitly requested. Stop after Phase [NUMBER]; do not begin another phase without approval.
