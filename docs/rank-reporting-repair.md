# Rank reporting repair, 2026-12-11

Scope: reporting and chart correctness only. No rank recalculation, provider purchases, or historical database rewrites.

Dependency map: snapshotQueries (run and observation history) -> serverFunctions/rank-tracking -> overview, keyword trend and history matrix; rankTrackingResults -> table and exports.

Diagnosis: snapshot-first inner joins omit failed and legacy zero-result runs. The distribution connects across their dates. Null positions are labeled as beyond a guaranteed organic depth despite providers returning fewer organic listings. Missing observations have the same presentation as checked nulls.

Repair: retain terminal full-run dates using left joins; represent incomplete distribution samples as null gaps; keep checked-null distinct from missing observations; label organic scope and changing cohorts; give exports observation status and date. Normalize legacy zero-result success only in read responses. Preserve source records.

Acceptance: real SQL fixtures retain failed/empty intervals; charts break across them; keyword history never plots an invented numeric rank for a null observation; no panel or Maps result is counted as organic; current production data and signed-in UI verify the deployed behavior.

Verification: all 1,147 existing and initial regression tests passed across 138 files. Two additional UI/export regression tests pass. Type check, targeted type-aware lint and selfhost production build passed. The original dirty Infrastructure/open-seo checkout remains untouched.

Deployment is not applied. The old Alchemy OAuth refresh failed. A routine browser OAuth renewal succeeded with defaults; this omitted the previously present access:read/access:write scopes. Automatic approval review rejected restoring those exact scopes without explicit user approval. The approval question is pending. Do not use a plan that deletes SelfHostAccess or SelfHostAllowUsers: passing explicit TEAM_DOMAIN/POLICY_AUD omitted those managed resources and the dry-run correctly exposed deletion. No such plan was applied. Restore prior Access scopes, derive the managed policy inputs from current live state, and require an existing-resource-only update plan before deployment.

Operational record: OHI-20261211-openseo-deploy-oauth OPEN/MEDIUM. OHI-20261202-kre8-rank-history-discrepancy stays OPEN/MEDIUM until deployment and live verification. No historical database writes, paid rank probes, or live rank configuration changes were performed.
