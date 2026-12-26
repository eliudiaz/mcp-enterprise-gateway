import { createServer, type Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../src/http/app.js";
import { createRuntime, type GatewayRuntime } from "../src/mcp/runtime.js";
import { MemoryAuditSink } from "../src/logging/audit.js";
import type { AdapterKind } from "../src/types.js";

export interface TestGateway {
  baseUrl: string;
  runtime: GatewayRuntime;
  audit: MemoryAuditSink;
  close: () => Promise<void>;
}

export async function startGateway(options: {
  adapter?: AdapterKind;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
} = {}): Promise<TestGateway> {
  const audit = new MemoryAuditSink();
  const server: Server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind test server");
  }

  const runtime = await createRuntime(
    {
      host: "127.0.0.1",
      port: address.port,
      publicBaseUrl: `http://127.0.0.1:${address.port}`,
      adapter: options.adapter ?? "demo-dms",
      rateLimitMax: options.rateLimitMax ?? 60,
      rateLimitWindowMs: options.rateLimitWindowMs ?? 60_000,
      tokenTtlSeconds: 3600,
      logLevel: "error",
    },
    { auditSink: audit },
  );

  const app = createApp(runtime);
  server.on("request", app);

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    runtime,
    audit,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export async function mintToken(
  baseUrl: string,
  clientId = "demo-admin",
  clientSecret = "demo-admin-secret",
): Promise<string> {
  const response = await fetch(`${baseUrl}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
      resource: `${baseUrl}/mcp`,
    }),
  });
  const body = (await response.json()) as { access_token?: string; error_description?: string };
  if (!response.ok || !body.access_token) {
    throw new Error(body.error_description ?? "Failed to mint token");
  }
  return body.access_token;
}

export async function withClient<T>(baseUrl: string, token: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: "gateway-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: { Authorization: `Bearer ${token}` },
    },
  });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

export function toolText(result: unknown): string {
  if (!result || typeof result !== "object" || !("content" in result)) {
    return "";
  }
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content;
  const first = content?.[0];
  return first?.text ?? "";
}
