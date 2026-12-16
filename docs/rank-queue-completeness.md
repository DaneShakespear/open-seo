# Rank collection completeness repair

December 16, 2026. Builds on the deployed December 12 reporting and December 15 freshness fixes.

Confirmed against the latest TSB workflow: 218 queued tasks, 15-minute collection window, 161 saved results after a one-shot live fallback fails for 57 pairs. Free re-reading of the original 76 queued stragglers returned 71 completed responses and five pending. Provider observation timestamps extend to 75 minutes after submission. The provider documents a 45-minute target and possible extended processing. The application abandoned paid tasks prematurely.

Preserve the six existing early poll step names and extend free collection to a bounded 90 minutes. Active/waiting Workflows remain protected by the existing run guard. Metered steps still have no automatic retries. No schedule, location, depth, schema or dependency change.

Explicitly request resolved Google destination URLs. An opaque google.com/goto destination cannot establish an absent target; treat it as unknown. Literal destination URLs can be decoded without network. Extract rank matching into rank-result.ts to keep the existing provider module within its line limit; its imports from serp.ts are type-only.

Accept status 40106 partial responses only when an organic target position is proven. An absent target in incomplete pages remains unknown. Preserve actual provider billing even when an unresolved live response is rejected. No new billable response is automatically replayed.

Regression cases reproduce late queued collection, positive/negative partial responses, unresolved redirects and actual live billing. Three initial new cases fail against the preceding code. Retained provider responses were also replayed through the production parser without network; the evidence packet contains that one-off harness and outputs.

Deployment, historical recovery and live acceptance are recorded in the canonical OpenSEO record and the dated evidence packet. Do not infer SEO recovery from a successful tracking repair.
