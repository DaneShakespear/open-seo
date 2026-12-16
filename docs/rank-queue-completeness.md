# Rank collection completeness repair

December 16, 2026. Builds on the deployed December 12 reporting and December 15 freshness fixes.

Confirmed against the latest TSB workflow: 218 queued tasks, 15-minute collection window, 161 saved results after a one-shot live fallback fails for 57 pairs. Free re-reading of the original 76 queued stragglers returned 71 completed responses and five pending. Provider observation timestamps extend to 75 minutes after submission. The provider documents a 45-minute target and possible extended processing. The application abandoned paid tasks prematurely.

Preserve the six existing early poll step names and extend free collection to a bounded 90 minutes. Active/waiting Workflows remain protected by the existing run guard. Metered steps still have no automatic retries. No schedule, location, depth, schema or dependency change.

Explicitly request resolved Google destination URLs. An opaque google.com/goto destination cannot establish an absent target; treat it as unknown. Literal destination URLs can be decoded without network. Extract rank matching into rank-result.ts to keep the existing provider module within its line limit; its imports from serp.ts are type-only.

Accept status 40106 partial responses only when an organic target position is proven. An absent target in incomplete pages remains unknown. Preserve actual provider billing even when an unresolved live response is rejected. No new billable response is automatically replayed.

Regression cases reproduce late queued collection, positive/negative partial responses, unresolved redirects and actual live billing. Three initial new cases fail against the preceding code. Retained provider responses were also replayed through the production parser without network; the evidence packet contains that one-off harness and outputs.

Deployment, historical recovery and live acceptance are recorded in the canonical OpenSEO record and the dated evidence packet. Do not infer SEO recovery from a successful tracking repair.

## Verified live outcome

Runtime aad3bdd deployed as Worker ce83c36b-8762-4845-b631-3d93fbad9449 at 100%. Alchemy updated only the Worker; eight resources unchanged. All 39 bindings and two existing Access policies match baseline. All 1,157 tests in 139 files, TypeScript, scoped type-aware lint and selfhost build pass. Temporary environment removed.

Recovered 64 original missing observations by free retrieval of already-paid tasks and production-parser replay. Validated task tags and original provider dates. Inserted missing pairs only, retaining every existing snapshot. Updated only the three original run coverage/error summaries. Full history aggregates reconcile with the 64 insertions; no schedule/location/depth/schema changes. Final MCP: TSB 218/218, April 160/160, Lux 196/196; Kre8 remains 86/86. No error or earlier observations remain. Final TSB mobile reload shows current recovered rows and the partial-coverage banner is absent. The last five delayed observations occurred up to 85 minutes after posting, within the new 90-minute window.

The next normal scheduled run still must prove unattended completeness. OHI-20260903-openseo-lux-partial-rank-run remains MITIGATED/MEDIUM until that check. Evidence: /Users/daneshakespear/Workspace/Lux Limo/SEO/evidence/2026-12-16-rank-recovery/RESULT.json. No recovery charge or new paid tracker run; separate focused Kre8 research calls are not represented as free. A paid lost-only backlink lookup was blocked by automatic review and was not executed. No site changes or SEO recovery claimed.
