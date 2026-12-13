# OpenSEO reporting repair

Status: deployed and live-verified on December 12, 2026 (America/Los_Angeles).

Active Worker: `08d9ca73-4a3e-4ff3-a276-512103259692`. Runtime source: local commit `0c52185`, remote code commit `a99e56417b828518c13af1798d7092454048a39d` on `fix/rank-reporting-gaps`. Main was not changed. Future deployments must retain this repair branch or integrate it first. The original dirty Infrastructure/open-seo checkout was preserved.

The prior OAuth scope set was restored after explicit user approval. Compared requested scopes with the existing profile: only Access read/write restored, no other additions or removals. The accepted Alchemy plan updated only the Worker; eight resources remained unchanged. Both existing Access rules, all 39 bindings and all 1,051 Kre8 rank observations match the pre-deployment baseline. No paid rank check or historical database rewrite occurred. Temporary deployment secrets were removed.

## Verified behavior

- Failed, empty and incomplete full-run dates remain explicit unknown gaps. Desktop has seven incomplete checks and three area segments; mobile has eight incomplete checks and two segments. Point markers make isolated valid checks visible. No continuous rank movement is inferred through missing checks.
- The history matrix retains the five October 15 through November 12 failure dates and labels their cells Unknown. Checked-null results say not found in returned organic results. Keyword history retains imported August observations that predate keyword creation in this app.
- Reporting explains organic-only scope, excluded panels/Maps, provider coverage limits and the changing 33–43 keyword cohort. Latest results include observation dates.
- Live keyword-history Copy CSV returned 41 rows with explicit Status, including 12 missing-check rows, October 15 and imported August 19 history. Latest-result CSV status/date mapping passed its regression tests. CSV download was clicked, but the browser download waiter timed out and a local download path was not available; do not claim inspection of that downloaded file. CSV contents were verified through the app's Copy control instead. The copied report remains on the clipboard.
- No browser console errors during the signed-in desktop/mobile checks. The live tracker was left open.

## Deployment startup repair

The initial upload was rejected by Cloudflare's script-startup CPU validation; its previous active Worker stayed available. Enabling existing esbuild minification for the SSR Worker reduced JS from about 16.8 MB to 8.75 MB. Local Wrangler startup profiles measured 1097.0 ms before and 548.5 ms after; these compare local builds and are not production timing guarantees. The existing eager-dependency build guard remains active. Both optimized uploads succeeded.

Validation: all 1,149 tests passed across 139 files; final TypeScript checks, scoped type-aware lint and production builds passed. The final marker-only correction passed type-aware lint and the full build/type-check deployment pipeline, then live SVG and screenshot verification.

Evidence: `/Users/daneshakespear/Workspace/Kre8Media/SEO/evidence/2026-12-12-reporting-repair/`, including deployment logs, unchanged-data verification, live UI/export receipts and startup profiles.

Resolved: OHI-20261211-openseo-deploy-oauth; OHI-20261212-openseo-worker-startup-cpu; OHI-20261202-kre8-rank-history-discrepancy. Separate local Git HTTPS, OpenSEO MCP and browser download-wait limitations remain tracked and do not imply an unhealthy live tracker. No PR was opened; automatic review rejected that optional repository action.

References: [Cloudflare startup limit](https://developers.cloudflare.com/workers/platform/limits/#worker-startup-time), [Vite 7 minification](https://v7.vite.dev/config/build-options.html#build-minify).
