import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("@/server/lib/runtime-env", () => ({
  getRequiredEnvValue: vi.fn(async () => "test-api-key"),
}));
import {
  fetchLiveSerp,
  fetchRankCheckSerp,
  postRankCheckTasks,
} from "@/server/lib/dataforseo/serp";
import {
  estimateRankCheckCredits,
  verifyRankOrganicResults,
} from "@/shared/rank-tracking";

function requestBody(init: RequestInit | undefined) {
  if (typeof init?.body !== "string") throw new Error("Expected JSON body");
  return z
    .array(z.record(z.string(), z.unknown()))
    .parse(JSON.parse(init.body));
}

describe("Approved organic-result verification rollout", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(["desktop", "mobile"] as const)(
    "verifies approved %s queued and live requests only",
    async (device) => {
      for (const domain of [
        "tsbpodiatry.com",
        "kre8media.com",
        "example.com",
      ]) {
        const fetchMock = vi
          .fn<typeof fetch>()
          .mockImplementation(async (_url, init) => {
            const requests = requestBody(init);
            const url =
              typeof _url === "string"
                ? _url
                : _url instanceof URL
                  ? _url.href
                  : _url.url;
            return Response.json({
              status_code: 20000,
              tasks: requests.map((request) => ({
                id: "task-1",
                status_code: url.endsWith("task_post") ? 20100 : 20000,
                cost: 0.004,
                path: ["v3", "serp", "google", "organic", "live", "advanced"],
                data: request,
                result: [
                  {
                    items: [
                      {
                        type: "organic",
                        domain,
                        url: `https://${domain}/`,
                        rank_group: 2,
                        checks: ["from_web"],
                      },
                    ],
                  },
                ],
              })),
            });
          });
        vi.stubGlobal("fetch", fetchMock);
        await postRankCheckTasks({
          tasks: [
            { keyword: "podiatrist prosper tx", keywordId: "kw-1", device },
          ],
          targetDomain: domain,
          locationCode: 2840,
          locationName: "Prosper,Texas,United States",
          languageCode: "en",
          depth: 30,
        });
        const result = await fetchRankCheckSerp({
          keyword: "podiatrist prosper tx",
          keywordId: "kw-1",
          device,
          targetDomain: domain,
          locationCode: 2840,
          locationName: "Prosper,Texas,United States",
          languageCode: "en",
          depth: 30,
        });
        expect(result.data.position).toBe(2);
        expect(result.data.url).toBe(`https://${domain}/`);
        expect(result.billing.costUsd).toBe(0.004);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        for (const [, init] of fetchMock.mock.calls) {
          const request = requestBody(init)[0];
          expect(request).toMatchObject({
            keyword: "podiatrist prosper tx",
            device,
            location_name: "Prosper,Texas,United States",
            depth: 30,
            resolve_goto_urls: true,
          });
          if (domain !== "example.com")
            expect(request.resolve_poisoned_results).toBe(true);
          else expect(request).not.toHaveProperty("resolve_poisoned_results");
        }
      }
    },
  );

  it("keeps research requests outside the paid verification rollout", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        status_code: 20000,
        tasks: [
          {
            status_code: 20000,
            cost: 0.002,
            path: ["v3", "serp", "google", "organic", "live", "advanced"],
            result: [{ items: [] }],
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await fetchLiveSerp({
      keyword: "podiatry clinic",
      locationCode: 2840,
      languageCode: "en",
    });
    const request = requestBody(fetchMock.mock.calls[0]?.[1])[0];
    expect(request).not.toHaveProperty("resolve_goto_urls");
    expect(request).not.toHaveProperty("resolve_poisoned_results");
  });

  it("matches Kre8 exactly and prices all 86 weekly observations with verification", () => {
    expect(verifyRankOrganicResults(" WWW.KRE8MEDIA.COM ")).toBe(true);
    expect(verifyRankOrganicResults("fake-kre8media.com")).toBe(false);
    expect(verifyRankOrganicResults("kre8media.com.example.com")).toBe(false);
    expect(
      estimateRankCheckCredits(43, "both", 20, "queued", "kre8media.com"),
    ).toEqual({ costUsd: 0.18163, costCredits: 182 });
    expect(
      estimateRankCheckCredits(43, "both", 20, "live", "kre8media.com"),
    ).toEqual({ costUsd: 0.60544, costCredits: 688 });
  });

  it("adds exactly one verification page to TSB estimates, preserving other domains", () => {
    expect(verifyRankOrganicResults("WWW.TSBPODIATRY.COM")).toBe(true);
    expect(verifyRankOrganicResults("fake-tsbpodiatry.com")).toBe(false);
    expect(
      estimateRankCheckCredits(1, "desktop", 10, "queued", "tsbpodiatry.com")
        .costUsd,
    ).toBe(0.00154);
    expect(
      estimateRankCheckCredits(1, "desktop", 10, "live", "tsbpodiatry.com")
        .costUsd,
    ).toBe(0.00512);
    expect(
      estimateRankCheckCredits(1, "desktop", 10, "queued", "example.com"),
    ).toEqual(estimateRankCheckCredits(1, "desktop", 10, "queued"));
    expect(
      estimateRankCheckCredits(109, "both", 30, "queued", "tsbpodiatry.com")
        .costUsd,
    ).toBeCloseTo(0.58598, 4);
  });
});
