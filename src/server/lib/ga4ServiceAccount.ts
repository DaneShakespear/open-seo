import { z } from "zod";
import { Ga4TokenError } from "@/server/lib/ga4Errors";
import { getOptionalEnvValue } from "@/server/lib/runtime-env";

/** Read-only Analytics scope used for service-account GA4 reads. */
export const GA4_SERVICE_ACCOUNT_SCOPE =
  "https://www.googleapis.com/auth/analytics.readonly";

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const JWT_LIFETIME_SECONDS = 3_600;
const TOKEN_REFRESH_SKEW_MS = 60_000;
const DEFAULT_TOKEN_TTL_SECONDS = 3_600;

const serviceAccountSchema = z.object({
  client_email: z.string().email(),
  private_key: z.string().min(1),
});

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive().optional(),
});

type CachedAccessToken = {
  json: string;
  accessToken: string;
  refreshAtMs: number;
};

let cachedAccessToken: CachedAccessToken | undefined;
let inflightAccessToken: Promise<string> | undefined;
let inflightJson: string | undefined;

/**
 * Optional Worker secret. Set with `wrangler secret put GA4_SERVICE_ACCOUNT_JSON`.
 * The service-account email must have Viewer on each GA4 property.
 */
export async function getConfiguredGa4ServiceAccountJson(): Promise<
  string | undefined
> {
  return getOptionalEnvValue("GA4_SERVICE_ACCOUNT_JSON");
}

export function resetGa4ServiceAccountTokenCache(): void {
  cachedAccessToken = undefined;
  inflightAccessToken = undefined;
  inflightJson = undefined;
}

export async function getGa4ServiceAccountAccessToken(
  serviceAccountJson: string,
): Promise<string> {
  const now = Date.now();
  if (
    cachedAccessToken &&
    cachedAccessToken.json === serviceAccountJson &&
    now < cachedAccessToken.refreshAtMs
  ) {
    return cachedAccessToken.accessToken;
  }
  if (inflightAccessToken && inflightJson === serviceAccountJson) {
    return inflightAccessToken;
  }

  inflightJson = serviceAccountJson;
  inflightAccessToken = mintGa4ServiceAccountAccessToken(serviceAccountJson)
    .then((minted) => {
      cachedAccessToken = {
        json: serviceAccountJson,
        accessToken: minted.accessToken,
        refreshAtMs: minted.refreshAtMs,
      };
      return minted.accessToken;
    })
    .finally(() => {
      inflightAccessToken = undefined;
      inflightJson = undefined;
    });
  return inflightAccessToken;
}

async function mintGa4ServiceAccountAccessToken(
  serviceAccountJson: string,
): Promise<{ accessToken: string; refreshAtMs: number }> {
  const credentials = parseServiceAccountJson(serviceAccountJson);
  const assertion = await signGa4ServiceAccountJwt(credentials);
  let response: Response;
  try {
    response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
  } catch (error) {
    throw new Ga4TokenError(
      "Could not mint a Google Analytics service-account access token.",
      error instanceof Error ? error.name : "UnknownError",
      true,
    );
  }
  if (!response.ok) {
    throw new Ga4TokenError(
      "Google Analytics service-account authentication failed.",
      undefined,
      true,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Ga4TokenError(
      "Google Analytics returned an invalid service-account token response.",
      undefined,
      true,
    );
  }
  const parsed = tokenResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Ga4TokenError(
      "Google Analytics returned no service-account access token.",
      undefined,
      true,
    );
  }

  const ttlSeconds = parsed.data.expires_in ?? DEFAULT_TOKEN_TTL_SECONDS;
  return {
    accessToken: parsed.data.access_token,
    refreshAtMs: Date.now() + ttlSeconds * 1_000 - TOKEN_REFRESH_SKEW_MS,
  };
}

function parseServiceAccountJson(serviceAccountJson: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serviceAccountJson);
  } catch {
    throw new Ga4TokenError(
      "GA4_SERVICE_ACCOUNT_JSON is not valid JSON.",
      undefined,
      true,
    );
  }
  const credentials = serviceAccountSchema.safeParse(parsed);
  if (!credentials.success) {
    throw new Ga4TokenError(
      "GA4_SERVICE_ACCOUNT_JSON is missing client_email or private_key.",
      undefined,
      true,
    );
  }
  return credentials.data;
}

async function signGa4ServiceAccountJwt(credentials: {
  client_email: string;
  private_key: string;
}): Promise<string> {
  const issuedAt = Math.floor(Date.now() / 1_000);
  const header = encodeBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = encodeBase64Url(
    JSON.stringify({
      iss: credentials.client_email,
      scope: GA4_SERVICE_ACCOUNT_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: issuedAt,
      exp: issuedAt + JWT_LIFETIME_SECONDS,
    }),
  );
  const unsigned = `${header}.${payload}`;
  let signature: ArrayBuffer;
  try {
    signature = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      await importServiceAccountKey(credentials.private_key),
      new TextEncoder().encode(unsigned),
    );
  } catch {
    throw new Ga4TokenError(
      "Could not sign a Google Analytics service-account JWT.",
      undefined,
      true,
    );
  }
  return `${unsigned}.${encodeBase64Url(new Uint8Array(signature))}`;
}

async function importServiceAccountKey(privateKeyPem: string) {
  return crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8(privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

function pemToPkcs8(privateKeyPem: string): ArrayBuffer {
  const body = privateKeyPem
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

function encodeBase64Url(value: string | Uint8Array): string {
  const bytes =
    typeof value === "string" ? new TextEncoder().encode(value) : value;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
