import { describe, expect, it } from "vitest";
import { matchRankedSerp, type RankSerpItem } from "./rankMatch";

const input = {
  keywordId: "kw-1",
  keyword: "tsb podiatry",
  targetDomain: "example.com",
};

function organic(
  overrides: Partial<RankSerpItem> & Pick<RankSerpItem, "url">,
): RankSerpItem {
  return {
    type: "organic",
    rank_group: 1,
    domain: "example.com",
    ...overrides,
  };
}

describe("matchRankedSerp", () => {
  it("credits a normal organic URL on the tracked domain", () => {
    const result = matchRankedSerp(input, [
      organic({
        rank_group: 4,
        domain: "example.com",
        url: "https://example.com/clinic",
      }),
    ]);

    expect(result).toMatchObject({
      outcome: "ranked",
      position: 4,
      url: "https://example.com/clinic",
    });
  });

  it("credits www and subdomain hosts of the tracked domain", () => {
    const www = matchRankedSerp(input, [
      organic({
        rank_group: 2,
        domain: "www.example.com",
        url: "https://www.example.com/clinic",
      }),
    ]);
    const blog = matchRankedSerp({ ...input, targetDomain: "Example.com" }, [
      organic({
        rank_group: 8,
        domain: "blog.example.com",
        url: "https://blog.example.com/post",
      }),
    ]);

    expect(www).toMatchObject({ outcome: "ranked", position: 2 });
    expect(blog).toMatchObject({
      outcome: "ranked",
      position: 8,
      url: "https://blog.example.com/post",
    });
  });

  it("does not credit a lookalike host", () => {
    const result = matchRankedSerp(input, [
      organic({
        rank_group: 1,
        domain: "notexample.com",
        url: "https://notexample.com/",
      }),
      organic({
        rank_group: 2,
        domain: "example.com.evil.com",
        url: "https://example.com.evil.com/",
      }),
    ]);

    expect(result.outcome).toBe("not_ranking");
    expect(result.position).toBeNull();
  });

  it("credits a google.com/url wrapper when the q parameter is the tracked URL", () => {
    const result = matchRankedSerp(input, [
      organic({
        rank_group: 3,
        domain: "google.com",
        url: "https://www.google.com/url?q=https%3A%2F%2Fwww.example.com%2Fclinic",
      }),
    ]);

    expect(result).toMatchObject({
      outcome: "ranked",
      position: 3,
      url: "https://www.example.com/clinic",
    });
  });

  it("credits a blank-domain google.com/goto wrapper when url= is a real destination", () => {
    const result = matchRankedSerp(input, [
      organic({
        rank_group: 1,
        domain: "",
        url: "https://google.com/goto?url=https://blog.example.com/hours",
      }),
    ]);

    expect(result).toMatchObject({
      outcome: "ranked",
      position: 1,
      url: "https://blog.example.com/hours",
    });
  });

  it("stores an opaque google.com/goto result as unverified, not a confirmed miss", () => {
    const result = matchRankedSerp(input, [
      organic({
        rank_group: 1,
        domain: "google.com",
        url: "https://www.google.com/goto?url=ChIJopaque-token",
      }),
      organic({
        rank_group: 2,
        domain: "other.com",
        url: "https://other.com/",
      }),
    ]);

    expect(result).toMatchObject({
      outcome: "unverified",
      position: null,
      url: null,
    });
  });

  it("stores a blank-domain opaque goto as unverified", () => {
    const result = matchRankedSerp(input, [
      organic({
        rank_group: 1,
        domain: null,
        url: "https://google.com/goto?url=opaque",
      }),
    ]);

    expect(result.outcome).toBe("unverified");
    expect(result.position).toBeNull();
  });

  it("keeps a confirmed rank when another organic result is still an opaque goto", () => {
    const result = matchRankedSerp(input, [
      organic({
        rank_group: 1,
        domain: "google.com",
        url: "https://google.com/goto?url=opaque",
      }),
      organic({
        rank_group: 6,
        domain: "google.com",
        url: "https://www.example.com/clinic",
      }),
    ]);

    expect(result).toMatchObject({
      outcome: "ranked",
      position: 6,
      url: "https://www.example.com/clinic",
    });
  });

  it("records a confirmed miss when every organic result is readable and none match", () => {
    const result = matchRankedSerp(input, [
      {
        type: "paid",
        rank_group: 1,
        domain: "example.com",
        url: "https://example.com/ad",
      },
      organic({
        rank_group: 1,
        domain: "other.com",
        url: "https://other.com/",
      }),
    ]);

    expect(result).toMatchObject({
      outcome: "not_ranking",
      position: null,
      url: null,
    });
  });

  it("records an empty SERP as a confirmed miss", () => {
    const result = matchRankedSerp(input, []);

    expect(result).toMatchObject({
      outcome: "not_ranking",
      position: null,
      url: null,
    });
  });
});
