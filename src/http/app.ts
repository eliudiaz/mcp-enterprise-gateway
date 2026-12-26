import { randomUUID } from "node:crypto";
import cors from "cors";
import express, { type Request, type Response } from "express";
import helmet from "helmet";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { issuerUrl, resourceUrl } from "../config.js";
import { parseBasicAuth, TokenIssuerError } from "../auth/issuer.js";
import { createGatewayMcpServer } from "../mcp/server.js";
import type { GatewayRuntime } from "../mcp/runtime.js";

export function createApp(runtime: GatewayRuntime): express.Express {
  const app = express();
  const mcpResource = resourceUrl(runtime.config);
  const issuer = issuerUrl(runtime.config);
  const metadataUrl = `${runtime.config.publicBaseUrl}/.well-known/oauth-protected-resource`;

  app.disable("x-powered-by");
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(cors({ origin: true, credentials: false }));
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    const requestId = req.header("x-request-id") ?? randomUUID();
    res.setHeader("x-request-id", requestId);
    next();
  });

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "mcp-enterprise-gateway" });
  });

  app.get("/ready", (_req, res) => {
    res.json({
      status: "ready",
      adapter: runtime.adapter.kind,
      resource: mcpResource,
    });
  });

  app.get("/.well-known/oauth-protected-resource", (_req, res) => {
    res.json({
      resource: mcpResource,
      authorization_servers: [issuer],
      bearer_methods_supported: ["header"],
      scopes_supported: ["mcp:tools", "documents:read", "documents:write", "documents:sign"],
      resource_name: "MCP Enterprise Gateway",
    });
  });

  app.get("/.well-known/oauth-protected-resource/mcp", (_req, res) => {
    res.redirect(302, "/.well-known/oauth-protected-resource");
  });

  app.get("/.well-known/oauth-authorization-server", (_req, res) => {
    res.json(authorizationServerMetadata(runtime));
  });

  app.get("/.well-known/openid-configuration", (_req, res) => {
    res.json(authorizationServerMetadata(runtime));
  });

  app.get("/oauth/jwks", (_req, res) => {
    res.json({ keys: [runtime.keys.publicJwk] });
  });

  app.post("/oauth/token", async (req, res) => {
    try {
      const basic = parseBasicAuth(req.header("authorization"));
      const body = req.body as Record<string, unknown>;
      const issued = await runtime.issuer.issueClientCredentials({
        grantType: String(body.grant_type ?? ""),
        clientId: basic?.clientId ?? String(body.client_id ?? ""),
        clientSecret: basic?.clientSecret ?? String(body.client_secret ?? ""),
        ...(typeof body.scope === "string" ? { scope: body.scope } : {}),
        ...(typeof body.resource === "string" ? { resource: body.resource } : {}),
      });
      res.setHeader("cache-control", "no-store");
      res.json(issued);
    } catch (error) {
      if (error instanceof TokenIssuerError) {
        res.status(error.status).json({
          error: error.oauthError,
          error_description: error.message,
        });
        return;
      }
      res.status(500).json({ error: "server_error", error_description: "Token issuance failed" });
    }
  });

  if (runtime.adapterBundle.odata) {
    const odata = runtime.adapterBundle.odata;
    app.get("/odata/sap/opu/odata4/sap/api_dms/srvd/sap/dms/0001/", (_req, res) => {
      res.json(odata.serviceDocument());
    });
    app.get("/odata/sap/opu/odata4/sap/api_dms/srvd/sap/dms/0001/DMSDocuments", (req, res) => {
      const top = req.query.$top ? Number(req.query.$top) : undefined;
      const skip = req.query.$skip ? Number(req.query.$skip) : undefined;
      res.json(
        odata.list({
          ...(typeof req.query.$filter === "string" ? { $filter: req.query.$filter } : {}),
          ...(typeof req.query.$select === "string" ? { $select: req.query.$select } : {}),
          ...(top !== undefined && Number.isFinite(top) ? { $top: top } : {}),
          ...(skip !== undefined && Number.isFinite(skip) ? { $skip: skip } : {}),
        }),
      );
    });
    app.get("/odata/sap/opu/odata4/sap/api_dms/srvd/sap/dms/0001/DMSDocuments/:id", (req, res) => {
      try {
        const rawId = req.params.id.replace(/^'|'$/g, "").replace(/^\(|\)$/g, "").replace(/^'|'$/g, "");
        res.json(odata.get(rawId));
      } catch {
        res.status(404).json({ error: { code: "not_found", message: "Document not found" } });
      }
    });
  }

  const auth = requireBearerAuth({
    verifier: runtime.verifier,
    requiredScopes: [],
    resourceMetadataUrl: metadataUrl,
    expectedResource: new URL(mcpResource),
  });

  app.post("/mcp", auth, async (req: Request, res: Response) => {
    const server = createGatewayMcpServer(runtime);
    try {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
    } catch (error) {
      console.error("MCP request failed", error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  });

  app.get("/mcp", auth, (_req, res) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed. This gateway uses stateless Streamable HTTP POST." },
      id: null,
    });
  });

  app.delete("/mcp", auth, (_req, res) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed." },
      id: null,
    });
  });

  return app;
}

function authorizationServerMetadata(runtime: GatewayRuntime): Record<string, unknown> {
  const issuer = issuerUrl(runtime.config);
  return {
    issuer,
    token_endpoint: `${issuer}/oauth/token`,
    jwks_uri: `${issuer}/oauth/jwks`,
    grant_types_supported: ["client_credentials"],
    token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
    response_types_supported: ["token"],
    scopes_supported: ["mcp:tools", "documents:read", "documents:write", "documents:sign"],
    code_challenge_methods_supported: ["S256"],
    service_documentation: "https://www.dyddtech.com",
  };
}
