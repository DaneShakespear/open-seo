import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/server/lib/runtime-env", () => ({
  getRequiredEnvValue: vi.fn(async () => "test-api-key"),
}));
import { fetchRankCheckSerp } from "@/server/lib/dataforseo/serp";
type SerpItem = {
  type: string;
  rank_group?: number;
  rank_absolute?: number;
  domain?: string;
  url?: string;
};

function liveResponse(items: SerpItem[], cost: number, status = 20000) {
  return Response.json({
    status_code: 20000,
    tasks: [
      {
        status_code: status,
        cost,
        path: ["v3", "serp", "google", "organic", "live", "advanced"],
        result: [{ items }],
      },
    ],
  });
}

function parseDataforseoRequestBody(init: RequestInit | undefined): unknown {
  const body = init?.body;
  if (typeof body !== "string") {
    throw new Error("Expected DataForSEO request body to be a string");
  }
  return JSON.parse(body) as unknown;
}

describe("live rank check request", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("retains a partial positive live rank and its actual charge", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        liveResponse(
          [
            {
              type: "organic",
              rank_group: 3,
              domain: "example.com",
              url: "https://example.com/",
            },
          ],
          0.002,
          40106,
        ),
      ),
    );
    const result = await fetchRankCheckSerp({
      keyword: "alpha",
      keywordId: "kw-1",
      locationCode: 2840,
      languageCode: "en",
      device: "desktop",
      targetDomain: "example.com",
      depth: 20,
    });
    expect(result.data.position).toBe(3);
    expect(result.billing.costUsd).toBe(0.002);
  });

  it("stores an unresolved live response as unverified and keeps its charge", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        liveResponse(
          [
            {
              type: "organic",
              rank_group: 1,
              domain: "google.com",
              url: "https://google.com/goto?url=opaque",
            },
          ],
          0.002,
        ),
      ),
    );
    const result = await fetchRankCheckSerp({
      keyword: "alpha",
      keywordId: "kw-1",
      locationCode: 2840,
      languageCode: "en",
      device: "desktop",
      targetDomain: "example.com",
      depth: 20,
    });
    expect(result.data.outcome).toBe("unverified");
    expect(result.data.position).toBeNull();
    expect(result.billing.costUsd).toBe(0.002);
  });

  it("sends the requested depth and neither retired crawl parameter", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      liveResponse(
        [
          {
            type: "organic",
            rank_group: 2,
            domain: "shop.example.com",
            url: "https://shop.example.com/boots",
          },
        ],
        0.0035,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchRankCheckSerp({
      keyword: "podiatry clinic",
      keywordId: "kw-1",
      locationCode: 2840,
      languageCode: "en",
      device: "mobile",
      targetDomain: "example.com",
      depth: 20,
    });

    const parsed = parseDataforseoRequestBody(fetchMock.mock.calls[0]?.[1]);
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain("stop_crawl_on_match");
    expect(serialized).not.toContain("find_targets_in");
    expect(parsed).toEqual([
      {
        keyword: "podiatry clinic",
        location_code: 2840,
        language_code: "en",
        device: "mobile",
        os: "android",
        depth: 20,
        resolve_goto_urls: true,
        resolve_poisoned_results: false,
      },
    ]);
    expect(result.data.position).toBe(2);
    expect(result.data.outcome).toBe("ranked");
    expect(result.data.url).toBe("https://shop.example.com/boots");
    expect(result.billing.costUsd).toBe(0.0035);
  });

  it("stores no rank when the domain appears only outside organic results", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        liveResponse(
          [
            {
              type: "paid",
              rank_group: 1,
              domain: "example.com",
              url: "https://example.com/ad",
            },
            {
              type: "organic",
              rank_group: 1,
              domain: "other.com",
              url: "https://other.com/",
            },
          ],
          0.002,
        ),
      ),
    );

    const result = await fetchRankCheckSerp({
      keyword: "podiatry clinic",
      keywordId: "kw-1",
      locationCode: 2840,
      languageCode: "en",
      device: "desktop",
      targetDomain: "example.com",
      depth: 10,
    });

    expect(result.data.position).toBeNull();
    expect(result.data.url).toBeNull();
    expect(result.data.outcome).toBe("not_ranking");
  });
});
