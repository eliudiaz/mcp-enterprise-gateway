import { jwtVerify } from "jose";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AppConfig } from "../config.js";
import { issuerUrl, resourceUrl } from "../config.js";
import { ROLES, type Principal, type Role } from "../types.js";
import type { SigningKeys } from "./keys.js";

export class JwtTokenVerifier implements OAuthTokenVerifier {
  constructor(
    private readonly config: AppConfig,
    private readonly keys: SigningKeys,
  ) {}

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const expectedAudience = resourceUrl(this.config);
    let payload;
    try {
      ({ payload } = await jwtVerify(token, this.keys.publicKey, {
        issuer: issuerUrl(this.config),
        audience: expectedAudience,
        algorithms: ["RS256"],
      }));
    } catch {
      throw new InvalidTokenError("Invalid or expired access token");
    }

    if (!payload.sub || typeof payload.sub !== "string") {
      throw new InvalidTokenError("Token is missing subject");
    }

    const tenantId = payload.tenant_id;
    const clientId = payload.client_id;
    if (typeof tenantId !== "string" || typeof clientId !== "string") {
      throw new InvalidTokenError("Token is missing tenant_id or client_id");
    }

    const roles = parseRoles(payload.roles);
    const scopes = typeof payload.scope === "string" ? payload.scope.split(/\s+/).filter(Boolean) : [];
    const principal: Principal = {
      subject: payload.sub,
      tenantId,
      clientId,
      roles,
      scopes,
      tokenId: typeof payload.jti === "string" ? payload.jti : "unknown",
    };

    return {
      token,
      clientId,
      scopes,
      ...(typeof payload.exp === "number" ? { expiresAt: payload.exp } : {}),
      resource: new URL(expectedAudience),
      extra: { principal },
    };
  }
}

export function principalFromAuth(auth: AuthInfo | undefined): Principal {
  const principal = auth?.extra?.principal;
  if (!isPrincipal(principal)) {
    throw new Error("Authenticated request is missing a gateway principal");
  }
  return principal;
}

function parseRoles(value: unknown): Role[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((role): role is Role => typeof role === "string" && (ROLES as readonly string[]).includes(role));
}

function isPrincipal(value: unknown): value is Principal {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Partial<Principal>;
  return (
    typeof candidate.subject === "string" &&
    typeof candidate.tenantId === "string" &&
    typeof candidate.clientId === "string" &&
    Array.isArray(candidate.roles) &&
    Array.isArray(candidate.scopes) &&
    typeof candidate.tokenId === "string"
  );
}
