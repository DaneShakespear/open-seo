import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGa4AdminClient, createGa4DataClient } from "./ga4Client";
import { resetGa4ServiceAccountTokenCache } from "./ga4ServiceAccount";

const mocks = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
}));

vi.mock("@/lib/auth", () => ({
  getAuth: () => ({ api: { getAccessToken: mocks.getAccessToken } }),
}));

const reportRequest = {
  dateRanges: [{ startDate: "2026-07-01", endDate: "2026-07-28" }],
  dimensions: [{ name: "hostName" }],
  metrics: [{ name: "sessions" }],
  offset: "0",
  limit: "100",
  orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
  keepEmptyRows: false as const,
  returnPropertyQuota: true as const,
};

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status });
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

async function generateServiceAccountJson(): Promise<string> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", keyPair.privateKey),
  );
  let binary = "";
  for (const byte of pkcs8) binary += String.fromCharCode(byte);
  return JSON.stringify({
    client_email: "ga4-reader@example.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----\n${btoa(binary)}\n-----END PRIVATE KEY-----\n`,
  });
}

describe("ga4Client service-account auth", () => {
  beforeEach(() => {
    delete process.env.GA4_SERVICE_ACCOUNT_JSON;
    resetGa4ServiceAccountTokenCache();
    mocks.getAccessToken.mockResolvedValue({ accessToken: "oauth-token" });
    vi.stubGlobal("fetch", mocks.fetch);
  });

  afterEach(() => {
    delete process.env.GA4_SERVICE_ACCOUNT_JSON;
    resetGa4ServiceAccountTokenCache();
    vi.unstubAllGlobals();
  });

  it("falls back to the stored user OAuth token when the service-account secret is absent", async () => {
    mocks.fetch.mockResolvedValue(
      Response.json({
        dimensionHeaders: [{ name: "hostName" }],
        metricHeaders: [{ name: "sessions", type: "TYPE_INTEGER" }],
        rowCount: 0,
      }),
    );

    await createGa4DataClient({
      userId: "user_1",
      ga4AccountId: "account_1",
      propertyId: "properties/123",
    }).runReport(reportRequest);

    expect(mocks.getAccessToken).toHaveBeenCalledTimes(1);
    expect(requestUrl(mocks.fetch.mock.calls[0]?.[0] ?? "")).toBe(
      "https://analyticsdata.googleapis.com/v1beta/properties/123:runReport",
    );
  });

  it("uses the service-account token for Data API reads when the secret is set", async () => {
    process.env.GA4_SERVICE_ACCOUNT_JSON = await generateServiceAccountJson();
    mocks.fetch.mockImplementation(async (input) => {
      if (requestUrl(input) === "https://oauth2.googleapis.com/token") {
        return Response.json({
          access_token: "sa-access-token",
          expires_in: 3600,
        });
      }
      return Response.json({
        dimensionHeaders: [{ name: "hostName" }],
        metricHeaders: [{ name: "sessions", type: "TYPE_INTEGER" }],
        rowCount: 0,
      });
    });

    await createGa4DataClient({
      userId: "user_1",
      ga4AccountId: "account_1",
      propertyId: "properties/123",
    }).runReport(reportRequest);

    expect(mocks.getAccessToken).not.toHaveBeenCalled();
    expect(mocks.fetch.mock.calls.map((call) => requestUrl(call[0]))).toEqual([
      "https://oauth2.googleapis.com/token",
      "https://analyticsdata.googleapis.com/v1beta/properties/123:runReport",
    ]);
    expect(mocks.fetch.mock.calls[1]?.[1]).toMatchObject({
      headers: {
        Authorization: "Bearer sa-access-token",
        "Content-Type": "application/json",
      },
    });
  });

  it("keeps Admin discovery on user OAuth even when the service-account secret is set", async () => {
    process.env.GA4_SERVICE_ACCOUNT_JSON = await generateServiceAccountJson();
    mocks.fetch.mockResolvedValue(jsonResponse({ accountSummaries: [] }));

    await createGa4AdminClient({
      userId: "u1",
      ga4AccountId: "google-sub-a",
    }).listProperties();

    expect(mocks.getAccessToken).toHaveBeenCalledTimes(1);
    expect(requestUrl(mocks.fetch.mock.calls[0]?.[0] ?? "")).toContain(
      "https://analyticsadmin.googleapis.com/v1beta/accountSummaries",
    );
  });

  it("uses the service-account token for mapped Admin reads when requested", async () => {
    process.env.GA4_SERVICE_ACCOUNT_JSON = await generateServiceAccountJson();
    mocks.fetch.mockImplementation(async (input) => {
      if (requestUrl(input) === "https://oauth2.googleapis.com/token") {
        return Response.json({
          access_token: "sa-access-token",
          expires_in: 3600,
        });
      }
      return jsonResponse({ dataStreams: [] });
    });

    await createGa4AdminClient({
      userId: "u1",
      ga4AccountId: "google-sub-a",
      preferServiceAccount: true,
    }).listDataStreams("properties/11");

    expect(mocks.getAccessToken).not.toHaveBeenCalled();
    expect(mocks.fetch.mock.calls[1]?.[1]).toMatchObject({
      headers: { Authorization: "Bearer sa-access-token" },
    });
  });

  it("surfaces a clear error when the service account cannot access the property", async () => {
    process.env.GA4_SERVICE_ACCOUNT_JSON = await generateServiceAccountJson();
    mocks.fetch.mockImplementation(async (input) => {
      if (requestUrl(input) === "https://oauth2.googleapis.com/token") {
        return Response.json({
          access_token: "sa-access-token",
          expires_in: 3600,
        });
      }
      return jsonResponse({ error: { status: "PERMISSION_DENIED" } }, 403);
    });

    await expect(
      createGa4DataClient({
        userId: "user_1",
        ga4AccountId: "account_1",
        propertyId: "properties/123",
      }).runReport(reportRequest),
    ).rejects.toMatchObject({
      status: 403,
      serviceAccountAuth: true,
      message:
        "The Google Analytics service account does not have access to this property. Grant the service account email Viewer on the GA4 property.",
    });
  });
});
