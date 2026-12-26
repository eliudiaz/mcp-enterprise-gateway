import { SignJWT } from "jose";
import type { AppConfig } from "../config.js";
import { issuerUrl, resourceUrl } from "../config.js";
import type { Role } from "../types.js";
import { findDemoClient, verifyClientSecret } from "./clients.js";
import type { SigningKeys } from "./keys.js";

export interface TokenRequest {
  grantType: string;
  clientId: string;
  clientSecret: string;
  scope?: string;
  resource?: string;
}

export interface IssuedToken {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
}

export class TokenIssuerError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly oauthError: string,
  ) {
    super(message);
    this.name = "TokenIssuerError";
  }
}

export class LocalTokenIssuer {
  constructor(
    private readonly config: AppConfig,
    private readonly keys: SigningKeys,
  ) {}

  async issueClientCredentials(request: TokenRequest): Promise<IssuedToken> {
    if (request.grantType !== "client_credentials") {
      throw new TokenIssuerError(
        "Only the client_credentials grant is enabled on the local demo issuer. OAuth 2.1 public clients should use authorization_code with PKCE against a production IdP.",
        400,
        "unsupported_grant_type",
      );
    }

    const client = findDemoClient(request.clientId);
    if (!client || !verifyClientSecret(client, request.clientSecret)) {
      throw new TokenIssuerError("Invalid client credentials", 401, "invalid_client");
    }

    const expectedResource = resourceUrl(this.config);
    if (request.resource && normalizeUrl(request.resource) !== normalizeUrl(expectedResource)) {
      throw new TokenIssuerError(
        `resource must equal ${expectedResource}`,
        400,
        "invalid_target",
      );
    }

    const grantedScopes = intersectScopes(client.scopes, request.scope);
    const now = Math.floor(Date.now() / 1000);
    const accessToken = await new SignJWT({
      tenant_id: client.tenantId,
      roles: client.roles,
      scope: grantedScopes.join(" "),
      client_id: client.clientId,
    })
      .setProtectedHeader({ alg: "RS256", kid: this.keys.kid, typ: "JWT" })
      .setIssuer(issuerUrl(this.config))
      .setAudience(expectedResource)
      .setSubject(client.subject)
      .setIssuedAt(now)
      .setExpirationTime(now + this.config.tokenTtlSeconds)
      .setJti(crypto.randomUUID())
      .sign(this.keys.privateKey);

    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: this.config.tokenTtlSeconds,
      scope: grantedScopes.join(" "),
    };
  }
}

function intersectScopes(allowed: readonly string[], requested?: string): string[] {
  if (!requested || requested.trim() === "") {
    return [...allowed];
  }
  const wanted = requested.split(/\s+/).filter(Boolean);
  const granted = wanted.filter((scope) => allowed.includes(scope));
  if (granted.length === 0) {
    throw new TokenIssuerError("Requested scopes are not granted to this client", 400, "invalid_scope");
  }
  return granted;
}

function normalizeUrl(value: string): string {
  return value.replace(/\/$/, "");
}

export function parseBasicAuth(header: string | undefined): { clientId: string; clientSecret: string } | undefined {
  if (!header?.startsWith("Basic ")) {
    return undefined;
  }
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const idx = decoded.indexOf(":");
  if (idx < 0) {
    return undefined;
  }
  return {
    clientId: decodeURIComponent(decoded.slice(0, idx)),
    clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
  };
}

export type { Role };
