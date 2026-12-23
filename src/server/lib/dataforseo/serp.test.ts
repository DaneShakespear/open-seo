import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/lib/runtime-env", () => ({
  getRequiredEnvValue: vi.fn(async () => "test-api-key"),
}));

import {
  fetchRankCheckTaskResult,
  postRankCheckTasks,
} from "@/server/lib/dataforseo/serp";

function parseDataforseoRequestBody(init: RequestInit | undefined): unknown {
  const body = init?.body;
  if (typeof body !== "string") {
    throw new Error("Expected DataForSEO request body to be a string");
  }
  return JSON.parse(body) as unknown;
}

function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const entry of value) collectKeys(entry, keys);
    return keys;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      keys.add(key);
      collectKeys(child, keys);
    }
  }
  return keys;
}

function expectNoDeprecatedSerpParams(body: unknown) {
  const keys = collectKeys(body);
  expect(keys.has("stop_crawl_on_match")).toBe(false);
  expect(keys.has("find_targets_in")).toBe(false);
}

function postedTask(
  keyword: string,
  device: "desktop" | "mobile",
  tag: string,
) {
  return {
    keyword,
    location_code: 2840,
    language_code: "en",
    device,
    os: device === "desktop" ? "windows" : "android",
    depth: 20,
    resolve_goto_urls: true,
    resolve_poisoned_results: false,
    tag,
  };
}

const queueTask = {
  taskId: "task-a",
  keywordId: "kw-1",
  keyword: "alpha",
  targetDomain: "example.com",
};

describe("rank check task queue", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("posts queued tasks at the requested depth without retired crawl params", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        status_code: 20000,
        tasks: [
          {
            id: "task-a",
            status_code: 20100,
            cost: 0.0006,
            data: { tag: "kw-1:desktop" },
          },
          {
            id: "task-b",
            status_code: 20100,
            cost: 0.0006,
            data: { tag: "kw-1:mobile" },
          },
          {
            id: "task-c",
            status_code: 40006,
            status_message: "Task Limit Exceeded",
            cost: 0.0006,
            data: { tag: "kw-2:desktop" },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await postRankCheckTasks({
      tasks: [
        { keyword: "alpha", keywordId: "kw-1", device: "desktop" },
        { keyword: "alpha", keywordId: "kw-1", device: "mobile" },
        { keyword: "beta", keywordId: "kw-2", device: "desktop" },
      ],
      locationCode: 2840,
      languageCode: "en",
      depth: 20,
    });

    expect(
      fetchMock.mock.calls.map(([url]) =>
        typeof url === "string" || url instanceof URL
          ? url.toString()
          : url.url,
      ),
    ).toEqual(["https://api.dataforseo.com/v3/serp/google/organic/task_post"]);
    const body = parseDataforseoRequestBody(fetchMock.mock.calls[0]?.[1]);
    expectNoDeprecatedSerpParams(body);
    expect(body).toEqual([
      postedTask("alpha", "desktop", "kw-1:desktop"),
      postedTask("alpha", "mobile", "kw-1:mobile"),
      postedTask("beta", "desktop", "kw-2:desktop"),
    ]);
    expect(result.data).toEqual([
      {
        keyword: "alpha",
        keywordId: "kw-1",
        device: "desktop",
        taskId: "task-a",
      },
      {
        keyword: "alpha",
        keywordId: "kw-1",
        device: "mobile",
        taskId: "task-b",
      },
    ]);
    // The rejected entry's cost is still metered: a charge is a charge.
    expect(result.billing.costUsd).toBeCloseTo(0.0018, 10);
    expect(result.billing.path).toEqual([
      "v3",
      "serp",
      "google",
      "organic",
      "task_post",
    ]);
  });

  it("reports a queued task still in progress as pending", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          status_code: 20000,
          tasks: [{ id: "task-a", status_code: 40602 }],
        }),
      ),
    );

    await expect(fetchRankCheckTaskResult(queueTask)).resolves.toEqual({
      status: "pending",
    });
  });

  it("surfaces an HTTP 402 from task_post as a payment-required error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            status_code: 40200,
            status_message: "Payment Required.",
          }),
          { status: 402, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    await expect(
      postRankCheckTasks({
        tasks: [{ keyword: "alpha", keywordId: "kw-1", device: "desktop" }],
        locationCode: 2840,
        languageCode: "en",
        depth: 10,
      }),
    ).rejects.toMatchObject({ code: "DATAFORSEO_PAYMENT_REQUIRED" });
  });

  it("surfaces a body status 40200 as a payment-required error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          status_code: 20000,
          status_message: "Ok.",
          tasks: [
            {
              status_code: 40200,
              status_message: "Payment Required.",
              data: { tag: "kw-1:desktop" },
            },
          ],
        }),
      ),
    );

    await expect(
      postRankCheckTasks({
        tasks: [{ keyword: "alpha", keywordId: "kw-1", device: "desktop" }],
        locationCode: 2840,
        languageCode: "en",
        depth: 10,
      }),
    ).rejects.toMatchObject({ code: "DATAFORSEO_PAYMENT_REQUIRED" });
  });

  it("surfaces a queued task_get status 40200 instead of dropping it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          status_code: 20000,
          tasks: [
            {
              id: "task-a",
              status_code: 40200,
              status_message: "Payment Required.",
            },
          ],
        }),
      ),
    );

    await expect(fetchRankCheckTaskResult(queueTask)).resolves.toMatchObject({
      status: "failed",
      code: "DATAFORSEO_PAYMENT_REQUIRED",
    });
  });
});
