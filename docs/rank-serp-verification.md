# Scoped organic-result verification

Prepared December 17, 2026. Not deployed or live-validated.

Google can return normal-looking automated search pages with unrelated organic listings, while local panels remain correct. DataForSEO's documented `resolve_poisoned_results` option compares the organic list against Google's Web mode and marks restored rows `from_web`.

The installed SDK predates this option. Add it after serialization, alongside the existing resolved-destination protection. Enable it only for the exact normalized `tsbpodiatry.com` domain through the shared `verifyRankOrganicResults` rollout policy. Other domains and research calls retain their existing requests. This is a deliberately bounded repair rollout, not a general client settings interface. Do not expand it without scope and cost approval.

Both queued and live/manual requests use the same policy. Queue callers pass the target domain; the workflow, service/MCP estimates and browser estimates use it too. Estimates add one base-price verification page per task, including clean tasks. No schema, dependency, schedule, location, depth, history or Access-policy change is required.

Tests inspect the actual SDK-serialized desktop/mobile queued/live payloads, corrected organic result acceptance, actual billing preservation, untouched other-domain requests and TSB cost increments. Existing credit-ceiling/race/failure tests remain intact.

Limitations: the provider can return the original page when its reference fetch fails. Merely enabling the flag does not prove accuracy. Old observations cannot be retrospectively repaired; preserve history and explain its quality limits. Never turn a local test pass into a live-repair claim.

Release acceptance: approved cost limit; controlled comparison of failing queries with correction enabled/disabled; ordinary localized Google comparison; fresh deployment-state/Access/binding guard; Worker-only deployment; complete TSB refresh and current table readback; preserve all unrelated clients and prior collector/reporting repairs. Do not automatically retry an ambiguous paid request.

Documentation: https://dataforseo.com/update/detect-and-resolve-poisoned-google-results-with-dataforseo-serp-api and https://docs.dataforseo.com/v3/serp/google/organic/task_post/.
