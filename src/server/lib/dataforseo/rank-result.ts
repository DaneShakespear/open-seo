import { AppError } from "@/server/lib/errors";
import type { RankCheckResult, SerpLiveItem } from "./serp";

function matchesTargetDomain(host: string, target: string): boolean {
  return host === target || host.endsWith(`.${target}`);
}

function hostnameOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function buildRankCheckResult(
  input: { keywordId: string; keyword: string; targetDomain: string },
  items: SerpLiveItem[],
): RankCheckResult {
  items = items.map((item) => {
    if (item.type !== "organic" || !item.url) return item;
    try {
      const url = new URL(item.url);
      const destination = url.searchParams.get("url");
      if (
        /(^|\.)google\.com$/.test(url.hostname) &&
        url.pathname === "/goto" &&
        destination &&
        /^https?:\/\//i.test(destination)
      ) {
        return {
          ...item,
          url: destination,
          domain: new URL(destination).hostname,
        };
      }
    } catch {
      /* Invalid destinations remain unknown below. */
    }
    return item;
  });
  if (
    items.some((item) => {
      if (item.type !== "organic" || !item.url) return false;
      try {
        const url = new URL(item.url);
        return (
          /(^|\.)google\.com$/.test(url.hostname) && url.pathname === "/goto"
        );
      } catch {
        return false;
      }
    })
  ) {
    throw new AppError(
      "UPSTREAM_UNAVAILABLE",
      "DataForSEO returned unresolved Google organic destinations; ranking is unknown",
    );
  }
  const target = input.targetDomain.toLowerCase();
  // Organic items only: a paid or PAA mention of the domain is not a ranking.
  // Google's goto redirects can leave `domain` as google.com while the
  // resolved `url` carries the destination, so check that hostname too.
  const organicMatch = items.find((item) => {
    if (item.type !== "organic") return false;
    const domain = item.domain?.toLowerCase();
    if (domain != null && matchesTargetDomain(domain, target)) return true;
    const host = hostnameOf(item.url);
    return host != null && matchesTargetDomain(host, target);
  });

  return {
    keywordId: input.keywordId,
    keyword: input.keyword,
    // rank_group = position among organic results only (what users count as
    // "my ranking"). rank_absolute would also count SERP features (local
    // pack, PAA, AI overviews) and reads as worse than what users see.
    position: organicMatch
      ? (organicMatch.rank_group ?? organicMatch.rank_absolute ?? null)
      : null,
    url: organicMatch?.url ?? null,
    serpFeatures: [...new Set(items.map((item) => item.type).filter(Boolean))],
  };
}
