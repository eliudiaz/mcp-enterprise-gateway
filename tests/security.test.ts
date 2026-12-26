import { afterEach, describe, expect, it } from "vitest";
import { mintToken, startGateway, toolText, withClient, type TestGateway } from "./helpers.js";

describe("security controls", () => {
  let gateway: TestGateway | undefined;

  afterEach(async () => {
    if (gateway) {
      await gateway.close();
      gateway = undefined;
    }
  });

  it("rejects unauthenticated MCP calls with 401 and resource metadata", async () => {
    gateway = await startGateway();
    const response = await fetch(`${gateway.baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "anon", version: "0.0.1" },
        },
      }),
    });
    expect(response.status).toBe(401);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain("Bearer");
    expect(challenge).toContain("resource_metadata");
  });

  it("rejects a forged bearer token", async () => {
    gateway = await startGateway();
    const response = await fetch(`${gateway.baseUrl}/mcp`, {
      method: "POST",
      headers: {
        authorization: "Bearer not-a-real-token",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(response.status).toBe(401);
  });

  it("denies upload_document for a reader role and writes an audit event", async () => {
    gateway = await startGateway();
    const token = await mintToken(gateway.baseUrl, "demo-reader", "demo-reader-secret");
    await withClient(gateway.baseUrl, token, async (client) => {
      const result = await client.callTool({
        name: "upload_document",
        arguments: {
          title: "Unauthorized upload",
          type: "policy",
          content: "A reader must not be able to create this document.",
        },
      });
      expect(result.isError).toBe(true);
      expect(toolText(result)).toMatch(/Role denied|Scope denied/);
    });

    const denial = gateway.audit.events.find((event) => event.tool === "upload_document");
    expect(denial).toMatchObject({
      event: "mcp.tool.invocation",
      decision: "deny",
      outcome: "failure",
      subject: "alice@acme-construction.example",
      tenantId: "acme-construction",
    });
  });

  it("denies sign_document for a contributor role", async () => {
    gateway = await startGateway();
    const token = await mintToken(gateway.baseUrl, "demo-contributor", "demo-contributor-secret");
    await withClient(gateway.baseUrl, token, async (client) => {
      const result = await client.callTool({
        name: "sign_document",
        arguments: { documentId: "SUB-8841", intent: "approved" },
      });
      expect(result.isError).toBe(true);
      expect(toolText(result)).toMatch(/denied/);
    });
  });

  it("enforces per-tenant per-user rate limits", async () => {
    gateway = await startGateway({ rateLimitMax: 2, rateLimitWindowMs: 60_000 });
    const token = await mintToken(gateway.baseUrl, "demo-reader", "demo-reader-secret");
    await withClient(gateway.baseUrl, token, async (client) => {
      const first = await client.callTool({ name: "search_documents", arguments: { query: "policy" } });
      const second = await client.callTool({ name: "search_documents", arguments: { query: "policy" } });
      const third = await client.callTool({ name: "search_documents", arguments: { query: "policy" } });
      expect(first.isError).toBeFalsy();
      expect(second.isError).toBeFalsy();
      expect(third.isError).toBe(true);
      expect(toolText(third)).toContain("Rate limit exceeded");
    });

    expect(gateway.audit.events.some((event) => event.decision === "rate_limited")).toBe(true);
  });

  it("emits a structured audit event for every successful tool invocation", async () => {
    gateway = await startGateway();
    const token = await mintToken(gateway.baseUrl, "demo-reader", "demo-reader-secret");
    await withClient(gateway.baseUrl, token, async (client) => {
      await client.callTool({ name: "read_document", arguments: { documentId: "POL-SEC-001" } });
    });

    const event = gateway.audit.events.find((item) => item.tool === "read_document");
    expect(event).toMatchObject({
      event: "mcp.tool.invocation",
      decision: "allow",
      outcome: "success",
      tool: "read_document",
      subject: "alice@acme-construction.example",
    });
    expect(event?.argKeys).toEqual(["documentId"]);
    expect(event?.timestamp).toBeTruthy();
    expect(event?.requestId).toBeTruthy();
  });

  it("isolates documents by tenant", async () => {
    gateway = await startGateway();
    const token = await mintToken(gateway.baseUrl, "demo-northwind-reader", "demo-northwind-secret");
    await withClient(gateway.baseUrl, token, async (client) => {
      const hidden = await client.callTool({
        name: "read_document",
        arguments: { documentId: "COI-2026-0142" },
      });
      expect(hidden.isError).toBe(true);

      const visible = await client.callTool({
        name: "search_documents",
        arguments: { query: "Polar", limit: 5 },
      });
      expect(visible.isError).toBeFalsy();
      expect(toolText(visible)).toContain("NW-COI-1001");
    });
  });
});
