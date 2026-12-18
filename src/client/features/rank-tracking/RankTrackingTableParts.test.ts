import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildRankTrackingExport,
  DeviceRankCell,
} from "./RankTrackingTableParts";
import type { RankTrackingRow } from "@/types/schemas/rank-tracking";
vi.mock("@/client/lib/posthog", () => ({ captureClientEvent: vi.fn() }));
vi.mock("@/client/lib/exportToSheets", () => ({
  exportTableToSheets: vi.fn(),
}));
const base = {
  position: null,
  previousPosition: 4,
  rankingUrl: null,
  serpFeatures: [],
  outcome: "not_ranking" as const,
  previousOutcome: "ranked" as const,
};
describe("rank observation reporting", () => {
  it("labels an earlier observation and suppresses its apparent current movement", () => {
    const result = { ...base, position: 8, checked: true, isHistorical: true };
    const html = renderToStaticMarkup(
      createElement(DeviceRankCell, { result }),
    );
    expect(html).toContain("Earlier check");
    expect(html).not.toContain("→");
    const row: RankTrackingRow = {
      trackingKeywordId: "kw",
      keyword: "billboard",
      searchVolume: null,
      keywordDifficulty: null,
      cpc: null,
      desktop: result,
      mobile: { ...base, checked: false },
    };
    const exported = buildRankTrackingExport([row], true, false);
    expect(exported.rows[0][exported.headers.indexOf("Desktop Status")]).toBe(
      "Earlier observation (ranked)",
    );
    expect(exported.rows[0][exported.headers.indexOf("Desktop Change")]).toBe(
      "",
    );
  });
  it("never presents a missing check as a lost position", () => {
    const html = renderToStaticMarkup(
      createElement(DeviceRankCell, { result: { ...base, checked: false } }),
    );
    expect(html).toContain("Unknown");
    expect(html).not.toContain("lost");
    expect(
      renderToStaticMarkup(
        createElement(DeviceRankCell, {
          result: {
            ...base,
            checked: true,
            outcome: "not_ranking",
            previousOutcome: "ranked",
          },
        }),
      ),
    ).toContain("not found");
  });
  it("exports checked-null and missing results with distinct statuses and observation dates", () => {
    const row: RankTrackingRow = {
      trackingKeywordId: "kw",
      keyword: "billboard",
      searchVolume: null,
      keywordDifficulty: null,
      cpc: null,
      desktop: { ...base, checked: true, checkedAt: "2026-12-07 04:30:00" },
      mobile: { ...base, checked: false, checkedAt: null },
    };
    const { headers, rows } = buildRankTrackingExport([row], true, true);
    expect(rows[0]).toHaveLength(headers.length);
    expect(rows[0][headers.indexOf("Desktop Status")]).toBe(
      "Not found in returned organic results",
    );
    expect(rows[0][headers.indexOf("Desktop Checked At")]).toBe(
      "2026-12-07 04:30:00",
    );
    expect(rows[0][headers.indexOf("Mobile Status")]).toBe("Unknown");
    expect(rows[0][headers.indexOf("Mobile Change")]).toBe("");
  });
});
