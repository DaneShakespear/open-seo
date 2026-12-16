# Rank observation freshness repair

Scope: latest-result presentation and its existing UI, CSV and MCP consumers. Based on the deployed December 12 reporting repair, preserving that repair and all provider/history behavior.

## Confirmed defect

`getLatestResults` selects the latest saved snapshot per keyword/device across completed runs. When a later run partially fails, some snapshots come from older runs. Previously all saved snapshots were `checked: true`; the UI and export computed apparent current movement from those older positions. The date was visible, but no explicit warning distinguished an earlier observation from one collected by the latest attempt.

Production example at diagnosis: TSB December 15 run saved 182/218 device results. April's latest run saved 154/160; Lux saved 195/196. Provider failures are unknown observations, not organic losses.

## Dependency trace

- Primary read path: server function → RankTrackingService → rankTrackingResults → RankTrackingRepository snapshot/run reads.
- Shared contract: RankTrackingDeviceResult, with optional additive `isHistorical`.
- Consumers: DomainDetail partial coverage notice, DeviceRankCell, existing CSV/Sheets exporter, and get_rank_tracker text/structured output.
- No schema, provider request, credential, schedule, payment, ranking parser or stored-history change.

## Repair

- Mark observations whose run differs from the latest attempt as historical, including checked-null observations.
- Keep saved values and dates, label them Earlier check, and suppress apparent current movement in UI/exports.
- Report observed/expected device-result counts for the latest attempt; show incomplete coverage above the table.
- Include observation status/date and coverage in MCP text, retaining additive structured fields.
- A targeted subset can legitimately leave earlier observations for other keywords; Earlier check describes their provenance without asserting those keywords failed.

## Verification

Two new regression cases failed against the previous implementation and passed after repair. The complete suite passes 1,151 tests in 139 files with two workers. Type check, scoped type-aware lint and selfhost build passed. Initial unrestricted full-suite concurrency caused four unrelated import/hook timeouts; all passed in bounded reruns. Two MCP fixture failures were corrected to assert the new coverage/status/date contract.

Deployment and live acceptance remain to be recorded after execution. Require a Worker-only canonical Alchemy plan; preserve Access, bindings and existing rank history. Verify live TSB coverage and earlier labels through authenticated UI and self-hosted MCP, plus unchanged complete Kre8 behavior. No new paid rank check is needed.
