/**
 * Attribute one SERP to a tracked domain.
 *
 * Google sometimes returns organic links as google.com/url or google.com/goto
 * wrappers. When the destination is already in the query string we read it
 * here. Opaque goto tokens stay unresolved: DataForSEO's `resolve_goto_urls`
 * is what follows those, and a leftover wrapper must not be stored as a
 * confirmed miss. This module never requests the wrapper URL.
 */

export interface RankSerpItem {
  type: string;
  rank_group?: number | null;
  rank_absolute?: number | null;
  domain?: string | null;
  url?: string | null;
}

export type RankMatchOutcome = "ranked" | "not_ranking" | "unverified";

interface RankMatchResult {
  keywordId: string;
  keyword: string;
  position: number | null;
  url: string | null;
  serpFeatures: string[];
  outcome: RankMatchOutcome;
}

const DESTINATION_PARAMS = ["url", "q", "u"] as const;

function canonicalHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "")
    .replace(/^www\./, "");
}

function matchesTargetDomain(host: string, target: string): boolean {
  const normalized = canonicalHost(host);
  if (!normalized || !target) return false;
  return normalized === target || normalized.endsWith(`.${target}`);
}

function isGoogleSerpHost(host: string): boolean {
  const normalized = canonicalHost(host);
  return (
    normalized === "google.com" ||
    normalized.endsWith(".google.com") ||
    normalized.startsWith("google.")
  );
}

function isGoogleRedirect(url: URL): boolean {
  const path = url.pathname.replace(/\/+$/, "").toLowerCase();
  if (path !== "/url" && path !== "/goto") return false;
  const host = url.hostname.toLowerCase();
  return (
    host === "google.com" ||
    host.startsWith("www.google.") ||
    host.startsWith("google.")
  );
}

function httpUrl(value: string): URL | null {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return null;
    return parsed;
  } catch {
    return null;
  }
}

type InspectedUrl =
  | { kind: "direct"; href: string; host: string }
  | { kind: "unresolved" };

/**
 * Read a result URL. A Google /url or /goto link whose query already contains
 * an http(s) destination is replaced with that destination. An opaque token
 * stays unresolved — we do not fetch it.
 */
function inspectUrl(raw: string): InspectedUrl | null {
  let current = raw.trim();
  if (!current) return null;

  for (let hop = 0; hop < 3; hop++) {
    const parsed = httpUrl(current);
    if (!parsed) return null;
    if (!isGoogleRedirect(parsed)) {
      return { kind: "direct", href: parsed.href, host: parsed.hostname };
    }

    let destination: URL | null = null;
    for (const key of DESTINATION_PARAMS) {
      const value = parsed.searchParams.get(key);
      if (!value) continue;
      destination = httpUrl(value);
      if (destination) break;
    }
    if (!destination) return { kind: "unresolved" };
    current = destination.href;
  }

  return { kind: "unresolved" };
}

function positiveRank(item: RankSerpItem): number | null {
  const rank = item.rank_group ?? item.rank_absolute;
  return typeof rank === "number" && rank >= 1 ? rank : null;
}

export function matchRankedSerp(
  input: { keywordId: string; keyword: string; targetDomain: string },
  items: RankSerpItem[],
): RankMatchResult {
  const target = canonicalHost(input.targetDomain);
  let matched: { position: number; url: string | null } | null = null;
  let sawUnreadableOrganic = false;

  for (const item of items) {
    if (item.type !== "organic") continue;

    const inspected = item.url ? inspectUrl(item.url) : null;
    const domain = item.domain?.trim() ? item.domain : null;
    const direct = inspected?.kind === "direct" ? inspected : null;
    const domainHost = domain && !isGoogleSerpHost(domain) ? domain : null;
    const host = direct?.host ?? domainHost;

    if (host && matchesTargetDomain(host, target)) {
      const position = positiveRank(item);
      if (position != null && !matched) {
        matched = {
          position,
          url: direct?.href ?? null,
        };
      }
      continue;
    }

    const unresolvedWrapper = inspected?.kind === "unresolved";
    const missingHost = !direct && !domainHost;
    if (unresolvedWrapper || missingHost) {
      sawUnreadableOrganic = true;
    }
  }

  const serpFeatures = [
    ...new Set(items.map((item) => item.type).filter(Boolean)),
  ];
  const base = {
    keywordId: input.keywordId,
    keyword: input.keyword,
    serpFeatures,
  };

  if (matched) {
    return {
      ...base,
      outcome: "ranked",
      position: matched.position,
      url: matched.url,
    };
  }

  if (sawUnreadableOrganic) {
    return { ...base, outcome: "unverified", position: null, url: null };
  }

  return { ...base, outcome: "not_ranking", position: null, url: null };
}
