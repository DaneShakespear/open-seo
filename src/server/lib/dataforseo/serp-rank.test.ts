import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/lib/runtime-env", () => ({
  getRequiredEnvValue: vi.fn(async () => "test-api-key"),
}));

import {
  fetchLiveSerp,
  fetchRankCheckSerp,
  fetchRankCheckTaskResult,
} from "@/server/lib/dataforseo/serp";

type SerpItem = {
  type: string;
  rank_group?: number;
  rank_absolute?: number;
  domain?: string;
  url?: string;
};

const queueTask = {
  taskId: "task-a",
  keywordId: "kw-1",
  keyword: "alpha",
  targetDomain: "example.com",
};

function taskGetResponse(items: SerpItem[], status = 20000) {
  return Response.json({
    status_code: 20000,
    tasks: [
      {
        id: "task-a",
        status_code: status,
        status_message:
          status === 40106 ? "Task completed with partial results." : "Ok.",
        cost: 0,
        path: ["v3", "serp", "google", "organic", "task_get", "advanced"],
        result: [{ items }],
      },
    ],
  });
}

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

function completedRank(position: number, url: string, serpFeatures: string[]) {
  return {
    status: "completed" as const,
    result: {
      keywordId: "kw-1",
      keyword: "alpha",
      position,
      url,
      serpFeatures,
      outcome: "ranked" as const,
    },
  };
}

describe("rank extraction", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("retains a proven organic position from a partial response", async () => {
    const response = taskGetResponse(
      [
        {
          type: "organic",
          rank_group: 3,
          domain: "example.com",
          url: "https://example.com/",
        },
      ],
      40106,
    );
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(response));
    await expect(fetchRankCheckTaskResult(queueTask)).resolves.toEqual(
      completedRank(3, "https://example.com/", ["organic"]),
    );
  });

  it("does not turn a partial response without a match into a negative rank", async () => {
    const response = taskGetResponse(
      [{ type: "organic", rank_group: 1, domain: "other.com" }],
      40106,
    );
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(response));
    await expect(fetchRankCheckTaskResult(queueTask)).resolves.toMatchObject({
      status: "failed",
      message: "Task completed with partial results.",
    });
  });

  it("stores an unresolved Google redirect as unverified instead of inventing absence", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        taskGetResponse([
          {
            type: "organic",
            rank_group: 1,
            domain: "google.com",
            url: "https://google.com/goto?url=opaque",
          },
        ]),
      ),
    );
    await expect(fetchRankCheckTaskResult(queueTask)).resolves.toMatchObject({
      status: "completed",
      result: { position: null, outcome: "unverified" },
    });
  });

  it("uses the organic rank_group of a subdomain match", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        taskGetResponse([
          {
            type: "organic",
            rank_group: 3,
            rank_absolute: 4,
            domain: "www.example.com",
            url: "https://www.example.com/page",
          },
        ]),
      ),
    );

    await expect(fetchRankCheckTaskResult(queueTask)).resolves.toEqual(
      completedRank(3, "https://www.example.com/page", ["organic"]),
    );
  });

  it("skips non-organic mentions and keeps the first organic target", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        taskGetResponse([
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
          {
            type: "people_also_ask",
            rank_group: 1,
            domain: "example.com",
            url: "https://example.com/paa",
          },
          {
            type: "organic",
            rank_group: 4,
            rank_absolute: 7,
            domain: "www.example.com",
            url: "https://www.example.com/page",
          },
          {
            type: "organic",
            rank_group: 9,
            domain: "blog.example.com",
            url: "https://blog.example.com/later",
          },
        ]),
      ),
    );

    await expect(
      fetchRankCheckTaskResult({ ...queueTask, targetDomain: "Example.com" }),
    ).resolves.toEqual(
      completedRank(4, "https://www.example.com/page", [
        "paid",
        "organic",
        "people_also_ask",
      ]),
    );
  });

  it("matches a resolved URL when the domain field is the Google redirect", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        taskGetResponse([
          {
            type: "organic",
            rank_group: 1,
            domain: "google.com",
            url: "https://www.google.com/goto?url=https://other.com",
          },
          {
            type: "organic",
            rank_group: 6,
            domain: "google.com",
            url: "https://www.example.com/clinic",
          },
        ]),
      ),
    );

    await expect(fetchRankCheckTaskResult(queueTask)).resolves.toEqual(
      completedRank(6, "https://www.example.com/clinic", ["organic"]),
    );
  });

  it("keeps a provider task failure distinct from a confirmed miss", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          status_code: 20000,
          tasks: [
            {
              id: "task-a",
              status_code: 50000,
              status_message: "Internal Error.",
            },
          ],
        }),
      ),
    );

    await expect(fetchRankCheckTaskResult(queueTask)).resolves.toMatchObject({
      status: "failed",
      message: "Internal Error.",
    });
  });

  it("stores an opaque google goto from a completed task as unverified", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        taskGetResponse([
          {
            type: "organic",
            rank_group: 1,
            domain: "google.com",
            url: "https://www.google.com/goto?url=opaque-token",
          },
        ]),
      ),
    );

    await expect(fetchRankCheckTaskResult(queueTask)).resolves.toEqual({
      status: "completed",
      result: {
        keywordId: "kw-1",
        keyword: "alpha",
        position: null,
        url: null,
        serpFeatures: ["organic"],
        outcome: "unverified",
      },
    });
  });
});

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

  it("does not enable goto resolution on the interactive SERP read", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      liveResponse(
        [
          {
            type: "organic",
            rank_group: 1,
            domain: "example.com",
            url: "https://example.com/",
          },
        ],
        0.002,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await fetchLiveSerp({
      keyword: "podiatry clinic",
      locationCode: 2840,
      languageCode: "en",
    });

    const parsed = parseDataforseoRequestBody(fetchMock.mock.calls[0]?.[1]);
    expect(JSON.stringify(parsed)).not.toContain("resolve_goto_urls");
  });
});
