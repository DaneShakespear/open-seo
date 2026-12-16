/**
 * ranked: organic position for the tracked domain.
 * not_ranking: readable SERP, domain not inside the tracked depth.
 * unverified: the check finished, but a Google wrapper (or a row with no host)
 * meant the domain could not be confirmed.
 * unknown: a stored null from before this distinction, or no snapshot yet.
 * Unknown is never written back over old rows.
 */
export type RankSnapshotOutcome =
  | "ranked"
  | "not_ranking"
  | "unverified"
  | "unknown";

export function readRankOutcome(
  stored: string | null | undefined,
  position: number | null,
): RankSnapshotOutcome {
  if (
    stored === "ranked" ||
    stored === "not_ranking" ||
    stored === "unverified"
  ) {
    return stored;
  }
  // A historical row with a position was a real match. A historical null was
  // not, and we do not guess which of those nulls were wrapper failures.
  return position != null ? "ranked" : "unknown";
}
