import { describe, expect, it } from "vitest";
import {
  absentRankLabel,
  chartRankValue,
  distributionBuckets,
} from "./rankDisplay";

describe("rank display", () => {
  it("labels a confirmed miss with the tracker's depth", () => {
    expect(
      distributionBuckets(30).find((b) => b.key === "notRanking")?.label,
    ).toBe("Not in top 30");
    expect(
      distributionBuckets(20).find((b) => b.key === "rankedDeeper")?.label,
    ).toBe("21+");
    expect(
      distributionBuckets(30).find((b) => b.key === "rankedDeeper")?.label,
    ).toBe("21–30");
    expect(distributionBuckets(30).map((b) => b.key)).toEqual([
      "top3",
      "top4to10",
      "top11to20",
      "rankedDeeper",
      "notRanking",
      "unverified",
      "unknown",
    ]);
  });

  it("does not plot unverified or unknown checks as a miss", () => {
    expect(chartRankValue(4, "ranked", 30)).toBe(4);
    expect(chartRankValue(null, "not_ranking", 30)).toBe(30);
    expect(chartRankValue(null, "unverified", 30)).toBeNull();
    expect(chartRankValue(null, "unknown", 30)).toBeNull();
    expect(absentRankLabel("not_ranking", 30)).toBe("Not in top 30");
    expect(absentRankLabel("unverified", 30)).toBe("Unverified");
    expect(absentRankLabel("unknown", 30)).toBe("Unknown");
  });
});
