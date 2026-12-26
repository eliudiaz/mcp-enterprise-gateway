import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mintToken, startGateway, toolText, withClient, type TestGateway } from "./helpers.js";

describe("MCP tool contracts", () => {
  let gateway: TestGateway;
  let adminToken: string;

  beforeAll(async () => {
    gateway = await startGateway();
    adminToken = await mintToken(gateway.baseUrl);
  });

  afterAll(async () => {
    await gateway.close();
  });

  it("lists the six governed tools", async () => {
    await withClient(gateway.baseUrl, adminToken, async (client) => {
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name).sort()).toEqual([
        "list_permissions",
        "read_document",
        "search_documents",
        "sign_document",
        "summarize_document",
        "upload_document",
      ]);
    });
  });

  it("searches, reads, lists permissions, and summarizes a COI", async () => {
    await withClient(gateway.baseUrl, adminToken, async (client) => {
      const search = await client.callTool({
        name: "search_documents",
        arguments: { query: "insurance electrical", type: "coi", limit: 5 },
      });
      expect(search.isError).toBeFalsy();
      const searchBody = JSON.parse(toolText(search)) as { count: number; hits: Array<{ id: string }> };
      expect(searchBody.count).toBeGreaterThan(0);
      expect(searchBody.hits.some((hit) => hit.id === "COI-2026-0142")).toBe(true);

      const read = await client.callTool({
        name: "read_document",
        arguments: { documentId: "COI-2026-0142" },
      });
      expect(read.isError).toBeFalsy();
      const document = JSON.parse(toolText(read)) as { title: string; content: string };
      expect(document.title).toContain("Acme Electrical");
      expect(document.content).toContain("$2,000,000");

      const permissions = await client.callTool({
        name: "list_permissions",
        arguments: { documentId: "COI-2026-0142" },
      });
      expect(permissions.isError).toBeFalsy();
      const grants = JSON.parse(toolText(permissions)) as { grants: unknown[] };
      expect(grants.grants.length).toBeGreaterThan(0);

      const summary = await client.callTool({
        name: "summarize_document",
        arguments: { documentId: "COI-2026-0142", maxSentences: 2 },
      });
      expect(summary.isError).toBeFalsy();
      const summarized = JSON.parse(toolText(summary)) as { summary: string; method: string; keyFacts: { amounts: string[] } };
      expect(summarized.method).toBe("extractive-tf");
      expect(summarized.summary.length).toBeGreaterThan(20);
      expect(summarized.keyFacts.amounts).toContain("$2,000,000");
    });
  });

  it("uploads and signs a document with an admin token", async () => {
    await withClient(gateway.baseUrl, adminToken, async (client) => {
      const uploaded = await client.callTool({
        name: "upload_document",
        arguments: {
          title: "Temporary traffic control plan",
          type: "policy",
          classification: "internal",
          content: "This temporary traffic control plan covers the Midtown Clinic curb lane closure for 2026-04-12.",
          tags: ["traffic", "clinic"],
        },
      });
      expect(uploaded.isError).toBeFalsy();
      const document = JSON.parse(toolText(uploaded)) as { id: string; status: string };
      expect(document.status).toBe("draft");

      const signed = await client.callTool({
        name: "sign_document",
        arguments: {
          documentId: document.id,
          intent: "approved for field use",
          comment: "Reviewed by project controls",
        },
      });
      expect(signed.isError).toBeFalsy();
      const signature = JSON.parse(toolText(signed)) as { documentId: string; contentHash: string };
      expect(signature.documentId).toBe(document.id);
      expect(signature.contentHash).toHaveLength(64);
    });
  });

  it("rejects invalid tool input through schema validation", async () => {
    await withClient(gateway.baseUrl, adminToken, async (client) => {
      const result = await client.callTool({
        name: "search_documents",
        arguments: { query: "ok", limit: 0 },
      });
      expect(result.isError).toBe(true);
    });
  });
});

describe("OData adapter contracts", () => {
  let gateway: TestGateway;
  let adminToken: string;

  beforeAll(async () => {
    gateway = await startGateway({ adapter: "odata" });
    adminToken = await mintToken(gateway.baseUrl);
  });

  afterAll(async () => {
    await gateway.close();
  });

  it("searches SAP-style ERP documents through the OData adapter", async () => {
    await withClient(gateway.baseUrl, adminToken, async (client) => {
      const search = await client.callTool({
        name: "search_documents",
        arguments: { query: "steel", type: "purchase_order", limit: 5 },
      });
      expect(search.isError).toBeFalsy();
      const body = JSON.parse(toolText(search)) as { hits: Array<{ id: string; source: string }> };
      expect(body.hits.some((hit) => hit.id === "SAP-PO-45000192" && hit.source === "odata")).toBe(true);
    });
  });

  it("exposes a local mock OData collection", async () => {
    const response = await fetch(
      `${gateway.baseUrl}/odata/sap/opu/odata4/sap/api_dms/srvd/sap/dms/0001/DMSDocuments?$filter=TenantId eq 'acme-construction'&$top=2`,
    );
    expect(response.ok).toBe(true);
    const payload = (await response.json()) as { value: unknown[] };
    expect(payload.value.length).toBe(2);
  });
});
