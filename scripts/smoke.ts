import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const baseUrl = (process.env.PUBLIC_BASE_URL ?? "http://localhost:8080").replace(/\/$/, "");

async function main(): Promise<void> {
  const health = await fetch(`${baseUrl}/health`);
  if (!health.ok) {
    throw new Error(`Health check failed: ${health.status}`);
  }

  const tokenResponse = await fetch(`${baseUrl}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: "demo-admin",
      client_secret: "demo-admin-secret",
      resource: `${baseUrl}/mcp`,
    }),
  });
  const tokenBody = (await tokenResponse.json()) as { access_token?: string };
  if (!tokenResponse.ok || !tokenBody.access_token) {
    throw new Error("Token issuance failed");
  }

  const unauthenticated = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
  });
  if (unauthenticated.status !== 401) {
    throw new Error(`Expected 401 without a token, got ${unauthenticated.status}`);
  }

  const client = new Client({ name: "smoke-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: { Authorization: `Bearer ${tokenBody.access_token}` },
    },
  });
  await client.connect(transport);
  const tools = await client.listTools();
  const names = tools.tools.map((tool) => tool.name).sort();
  const expected = [
    "list_permissions",
    "read_document",
    "search_documents",
    "sign_document",
    "summarize_document",
    "upload_document",
  ];
  if (JSON.stringify(names) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected tools: ${names.join(", ")}`);
  }

  const search = await client.callTool({
    name: "search_documents",
    arguments: { query: "insurance", limit: 5 },
  });
  if (search.isError) {
    throw new Error("search_documents failed");
  }

  await client.close();
  process.stdout.write("smoke ok\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
