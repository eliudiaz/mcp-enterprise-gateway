import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GatewayRuntime } from "./runtime.js";
import { registerGatewayTools } from "../tools/register.js";

export function createGatewayMcpServer(runtime: GatewayRuntime): McpServer {
  const server = new McpServer(
    {
      name: "mcp-enterprise-gateway",
      version: "1.0.0",
      websiteUrl: "https://www.dyddtech.com",
    },
    {
      capabilities: { logging: {} },
      instructions:
        "Enterprise MCP gateway. Every tool call is authenticated, authorized, rate-limited, and audit-logged. Use search_documents before read_document.",
    },
  );
  registerGatewayTools(server, runtime);
  return server;
}
