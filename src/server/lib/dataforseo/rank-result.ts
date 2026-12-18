import type { RankCheckResult, SerpLiveItem } from "./serp";
import { matchRankedSerp } from "./rankMatch";

/**
 * Rank matching lives here so the provider module stays small. Matching itself
 * is in rankMatch.ts: readable Google wrappers are decoded locally, and an
 * opaque wrapper is unverified rather than a confirmed miss.
 */
export function buildRankCheckResult(
  input: { keywordId: string; keyword: string; targetDomain: string },
  items: SerpLiveItem[],
): RankCheckResult {
  return matchRankedSerp(input, items);
}
