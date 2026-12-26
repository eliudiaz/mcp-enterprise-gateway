import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startGateway, type TestGateway } from "./helpers.js";

describe("OAuth 2.1 discovery and local issuer", () => {
  let gateway: TestGateway;

  beforeAll(async () => {
    gateway = await startGateway();
  });

  afterAll(async () => {
    await gateway.close();
  });

  it("publishes protected resource metadata", async () => {
    const response = await fetch(`${gateway.baseUrl}/.well-known/oauth-protected-resource`);
    expect(response.ok).toBe(true);
    const body = (await response.json()) as { resource: string; authorization_servers: string[] };
    expect(body.resource).toBe(`${gateway.baseUrl}/mcp`);
    expect(body.authorization_servers).toEqual([gateway.baseUrl]);
  });

  it("publishes authorization server metadata and JWKS", async () => {
    const metadata = await fetch(`${gateway.baseUrl}/.well-known/oauth-authorization-server`);
    const jwks = await fetch(`${gateway.baseUrl}/oauth/jwks`);
    expect(metadata.ok).toBe(true);
    expect(jwks.ok).toBe(true);
    const metadataBody = (await metadata.json()) as { token_endpoint: string; grant_types_supported: string[] };
    const jwksBody = (await jwks.json()) as { keys: Array<{ kty: string; alg: string }> };
    expect(metadataBody.token_endpoint).toBe(`${gateway.baseUrl}/oauth/token`);
    expect(metadataBody.grant_types_supported).toContain("client_credentials");
    expect(jwksBody.keys[0]?.kty).toBe("RSA");
    expect(jwksBody.keys[0]?.alg).toBe("RS256");
  });

  it("issues an audience-bound access token for demo clients", async () => {
    const response = await fetch(`${gateway.baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: "demo-reader",
        client_secret: "demo-reader-secret",
        resource: `${gateway.baseUrl}/mcp`,
      }),
    });
    expect(response.ok).toBe(true);
    const body = (await response.json()) as { access_token: string; token_type: string; scope: string };
    expect(body.token_type).toBe("Bearer");
    expect(body.access_token.split(".")).toHaveLength(3);
    expect(body.scope).toContain("documents:read");
  });

  it("rejects invalid client secrets", async () => {
    const response = await fetch(`${gateway.baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: "demo-reader",
        client_secret: "wrong",
      }),
    });
    expect(response.status).toBe(401);
  });
});
