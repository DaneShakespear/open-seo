# Scoped organic-result verification

Approved December 22, 2026. Controlled six-observation provider comparison passed ($0.02); deployment and full tracker verification pending.

Google can return normal-looking automated search pages with unrelated organic listings, while local panels remain correct. DataForSEO's documented `resolve_poisoned_results` option compares the organic list against Google's Web mode and marks restored rows `from_web`.

The installed SDK predates this option. Add it after serialization, alongside the existing resolved-destination protection. Enable it only for the exact normalized `tsbpodiatry.com` domain through the shared `verifyRankOrganicResults` rollout policy. Other domains and research calls retain their existing provider-default requests. The provider independently changed its default on December21; this repair must not disable protection for other clients. This is a deliberately bounded repair rollout, not a general client settings interface. Do not expand it without scope and cost approval.

Both queued and live/manual requests use the same policy. Queue callers pass the target domain; the workflow, service/MCP estimates and browser estimates use it too. Estimates add one base-price verification page per task, including clean tasks. No schema, dependency, schedule, location, depth, history or Access-policy change is required.

Tests inspect the actual SDK-serialized desktop/mobile queued/live payloads, corrected organic result acceptance, actual billing preservation, untouched other-domain requests and TSB cost increments. Existing credit-ceiling/race/failure tests remain intact.

Limitations: the provider can return the original page when its reference fetch fails. Merely enabling the flag does not prove accuracy. Old observations cannot be retrospectively repaired; preserve history and explain its quality limits. Never turn a local test pass into a live-repair claim.

Release acceptance: approved cost limit; controlled comparison of failing queries with correction enabled/disabled; ordinary localized Google comparison; fresh deployment-state/Access/binding guard; Worker-only deployment; complete TSB refresh and current table readback; preserve all unrelated clients and prior collector/reporting repairs. Do not automatically retry an ambiguous paid request.

Documentation: https://dataforseo.com/update/detect-and-resolve-poisoned-google-results-with-dataforseo-serp-api and https://docs.dataforseo.com/v3/serp/google/organic/task_post/.

December22 integration retains main PR4 nullable observation outcomes, unverified handling and the 270-second resolved-URL live timeout. Candidate rebased by cherry-pick onto deployed main9cd844b. Current approval: up to$3 once for proof and one fullrefresh, about$4/month incremental TSB verification. Test matched ordinary provider desktop absence against corrected core#2/brand#1 on both devices; all four corrected pages carry from_web. Ordinary localized Chrome confirms TSB prominence, with account/time ordinal variation. All1,177tests/143files, types, scopedlint andselfhostbuild pass. Historical observations are preserved.

Final scope review: do not pin other clients/research false merely to freeze old vendor prices. That changes behavior beyond the approved TSB repair. Preserve their original omitted parameter and provider defaults; only TSB has the explicit true override and surcharge estimate in this bounded release. Portfolio pricing reconciliation remains a separately recorded provider-default issue.
