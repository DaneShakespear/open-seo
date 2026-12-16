import type { RankSnapshotOutcome } from "@/types/schemas/rank-tracking";

export interface DistributionBucket {
  key:
    | "top3"
    | "top4to10"
    | "top11to20"
    | "rankedDeeper"
    | "notRanking"
    | "unverified"
    | "unknown";
  label: string;
  color: string;
}

/** Legend for the position-distribution chart. "Not in top N" uses this tracker's depth. */
export function distributionBuckets(serpDepth: number): DistributionBucket[] {
  return [
    { key: "top3", label: "Top 3", color: "#16a34a" },
    { key: "top4to10", label: "4–10", color: "#2563eb" },
    { key: "top11to20", label: "11–20", color: "#f59e0b" },
    {
      key: "rankedDeeper",
      label: serpDepth > 20 ? `21–${serpDepth}` : "21+",
      color: "#0d9488",
    },
    {
      key: "notRanking",
      label: `Not in top ${serpDepth}`,
      color: "#6b7280",
    },
    { key: "unverified", label: "Unverified", color: "#7c3aed" },
    { key: "unknown", label: "Unknown", color: "#94a3b8" },
  ];
}

/** Label for a check that has no confirmed position. */
export function absentRankLabel(
  outcome: RankSnapshotOutcome,
  serpDepth: number,
): string {
  if (outcome === "unverified") return "Unverified";
  if (outcome === "unknown") return "Unknown";
  return `Not in top ${serpDepth}`;
}

/**
 * Value for the inverted rank chart. Only a confirmed miss sits in the bottom
 * "not in top N" band. Unverified and unknown stay off the line.
 */
export function chartRankValue(
  position: number | null,
  outcome: RankSnapshotOutcome,
  serpDepth: number,
): number | null {
  if (outcome === "not_ranking") return serpDepth;
  if (position != null && outcome !== "unverified") return position;
  return null;
}
