import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { Ga4TokenError } from "./ga4Errors";
import {
  GA4_SERVICE_ACCOUNT_SCOPE,
  getGa4ServiceAccountAccessToken,
  resetGa4ServiceAccountTokenCache,
} from "./ga4ServiceAccount";

const TOKEN_URL = "https://oauth2.googleapis.com/token";

type TestServiceAccount = {
  json: string;
  publicKey: CryptoKey;
  clientEmail: string;
};

async function generateServiceAccount(): Promise<TestServiceAccount> {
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
  const clientEmail = "ga4-reader@example.iam.gserviceaccount.com";
  return {
    json: JSON.stringify({
      client_email: clientEmail,
      private_key: pkcs8ToPem(pkcs8),
    }),
    publicKey: keyPair.publicKey,
    clientEmail,
  };
}

function pkcs8ToPem(pkcs8: Uint8Array): string {
  let binary = "";
  for (const byte of pkcs8) binary += String.fromCharCode(byte);
  const body = btoa(binary).replace(/(.{64})/g, "$1\n");
  return `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`;
}

function decodeBase64Url(value: string): ArrayBuffer {
  const padded = `${value}${"=".repeat((4 - (value.length % 4)) % 4)}`;
  const binary = atob(padded.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

const jwtPartSchema = z.record(z.string(), z.unknown());

function decodeJwtJson(part: string): Record<string, unknown> {
  return jwtPartSchema.parse(
    JSON.parse(new TextDecoder().decode(new Uint8Array(decodeBase64Url(part)))),
  );
}

function formBody(body: BodyInit | null | undefined): string {
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  throw new Error("Expected a form-encoded token request body.");
}

describe("ga4ServiceAccount", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    resetGa4ServiceAccountTokenCache();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValue(
      Response.json({ access_token: "sa-token", expires_in: 3600 }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    resetGa4ServiceAccountTokenCache();
  });

  it("signs an RS256 JWT with the Analytics readonly scope and exchanges it", async () => {
    const account = await generateServiceAccount();
    const issuedAt = Math.floor(Date.now() / 1_000);

    await expect(getGa4ServiceAccountAccessToken(account.json)).resolves.toBe(
      "sa-token",
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(TOKEN_URL);
    expect(init).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    const body = new URLSearchParams(formBody(init?.body));
    expect(body.get("grant_type")).toBe(
      "urn:ietf:params:oauth:grant-type:jwt-bearer",
    );
    const assertion = body.get("assertion");
    expect(assertion).toBeTruthy();
    if (!assertion) throw new Error("Missing JWT assertion.");
    const [headerPart, payloadPart, signaturePart] = assertion.split(".");
    if (!headerPart || !payloadPart || !signaturePart) {
      throw new Error("JWT assertion is missing a part.");
    }
    expect(decodeJwtJson(headerPart)).toEqual({ alg: "RS256", typ: "JWT" });
    const payload = decodeJwtJson(payloadPart);
    expect(payload).toMatchObject({
      iss: account.clientEmail,
      scope: GA4_SERVICE_ACCOUNT_SCOPE,
      aud: TOKEN_URL,
    });
    expect(payload.scope).toBe(
      "https://www.googleapis.com/auth/analytics.readonly",
    );
    expect(payload.iat).toBeGreaterThanOrEqual(issuedAt);
    expect(payload.exp).toBe(Number(payload.iat) + 3600);

    const verified = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      account.publicKey,
      decodeBase64Url(signaturePart),
      new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    );
    expect(verified).toBe(true);
  });

  it("reuses a cached access token until shortly before expiry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-06T15:00:00Z"));
    const account = await generateServiceAccount();

    await expect(getGa4ServiceAccountAccessToken(account.json)).resolves.toBe(
      "sa-token",
    );
    fetchMock.mockResolvedValue(
      Response.json({ access_token: "sa-token-2", expires_in: 3600 }),
    );

    vi.setSystemTime(new Date("2026-08-06T15:58:59Z"));
    await expect(getGa4ServiceAccountAccessToken(account.json)).resolves.toBe(
      "sa-token",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date("2026-08-06T15:59:00Z"));
    await expect(getGa4ServiceAccountAccessToken(account.json)).resolves.toBe(
      "sa-token-2",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid service-account JSON without echoing the secret", async () => {
    const secret = '{"private_key":"super-secret-key-material"';
    await expect(getGa4ServiceAccountAccessToken(secret)).rejects.toEqual(
      expect.objectContaining({
        name: "Ga4TokenError",
        message: "GA4_SERVICE_ACCOUNT_JSON is not valid JSON.",
        serviceAccountAuth: true,
      }),
    );
    await expect(getGa4ServiceAccountAccessToken(secret)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof Ga4TokenError &&
        !error.message.includes("super-secret-key-material") &&
        error.cause === undefined,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
