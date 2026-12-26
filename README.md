# MCP Enterprise Gateway

Production-style [Model Context Protocol](https://modelcontextprotocol.io) gateway that exposes enterprise document and ERP data to AI agents such as Claude. Every tool call is authenticated with OAuth 2.1 bearer tokens, authorized per tool, rate-limited per tenant and user, and written to a structured audit log.

This repository is a portfolio project. Adapters use synthetic sandbox data only. No customer systems, proprietary code, or real credentials are included.

## Why this exists

Agents are useful only when they can reach governed enterprise data. This gateway sits between Claude (or any MCP client) and backend systems, and it enforces the controls a security team expects:

- OAuth 2.1 resource-server token verification with audience binding
- Per-tool role-based access control
- Per-tenant, per-user rate limits
- JSON audit events for every invocation
- Pluggable adapters behind one interface

## Architecture

```mermaid
flowchart LR
  Claude["Claude / MCP client"] -->|"HTTPS + Bearer token"| GW["MCP Enterprise Gateway"]
  GW --> Auth["OAuth 2.1 verifier"]
  GW --> RBAC["Per-tool RBAC"]
  GW --> RL["Tenant/user rate limiter"]
  GW --> Audit["JSON audit log"]
  GW --> Tools["Six MCP tools"]
  Tools --> Adapter{"Adapter interface"}
  Adapter --> DMS["Demo DMS REST adapter"]
  Adapter --> OData["SAP-style OData adapter"]
  Issuer["Local demo token issuer"] -->|"RS256 JWT"| Claude
  Auth --> Issuer
```

Request path:

1. The client discovers `/.well-known/oauth-protected-resource` and the authorization server metadata.
2. The local demo issuer mints an audience-bound RS256 access token, or a production IdP does the same.
3. `POST /mcp` requires `Authorization: Bearer`. Invalid tokens receive `401` with `WWW-Authenticate`.
4. The Streamable HTTP transport dispatches the MCP request.
5. Each tool checks RBAC, consumes a rate-limit token, calls the adapter, and emits an audit event.

## Tools

| Tool | Purpose | Roles |
| --- | --- | --- |
| `search_documents` | Search tenant-scoped documents | reader, contributor, signer, admin |
| `read_document` | Read metadata and body | reader, contributor, signer, admin |
| `list_permissions` | List document ACL grants | reader, contributor, signer, admin |
| `summarize_document` | Deterministic extractive summary | reader, contributor, signer, admin |
| `upload_document` | Create a draft document | contributor, admin |
| `sign_document` | Apply an accountable signature | signer, admin |

`summarize_document` runs locally with term-frequency extractive summarization. It does not call a paid model API.

## Adapters

Both adapters implement `EnterpriseAdapter`.

- **`demo-dms`**: in-memory Document Management REST adapter with synthetic certificates of insurance, subcontracts, policies, NDAs, and invoices.
- **`odata`**: SAP-style OData adapter with a local mock service at `/odata/sap/opu/odata4/sap/api_dms/srvd/sap/dms/0001/DMSDocuments`.

Select the adapter with `ADAPTER=demo-dms` or `ADAPTER=odata`.

Tenants in the seed data:

- `acme-construction`
- `northwind-ops`

A token for one tenant cannot read the other tenant's documents.

## Quick start

Requirements: Node.js 22+.

```bash
npm install
npm run build
PUBLIC_BASE_URL=http://localhost:8080 npm start
```

In another terminal:

```bash
npm run token -- --role admin
```

Health and discovery:

```bash
curl -s http://localhost:8080/health
curl -s http://localhost:8080/.well-known/oauth-protected-resource
curl -s http://localhost:8080/.well-known/oauth-authorization-server
```

Docker:

```bash
docker compose up --build
```

## Connect to Claude in 5 minutes

1. Start the gateway:

   ```bash
   docker compose up --build
   ```

2. Mint a demo admin token:

   ```bash
   curl -s -X POST http://localhost:8080/oauth/token \
     -H 'content-type: application/x-www-form-urlencoded' \
     -d 'grant_type=client_credentials&client_id=demo-admin&client_secret=demo-admin-secret&resource=http://localhost:8080/mcp'
   ```

   Copy `access_token` from the JSON response.

3. Add the remote server to Claude Desktop (`claude_desktop_config.json`):

   ```json
   {
     "mcpServers": {
       "enterprise-gateway": {
         "command": "npx",
         "args": [
           "-y",
           "mcp-remote",
           "http://localhost:8080/mcp",
           "--header",
           "Authorization: Bearer ${MCP_GATEWAY_TOKEN}"
         ],
         "env": {
           "MCP_GATEWAY_TOKEN": "PASTE_ACCESS_TOKEN_HERE"
         }
       }
     }
   }
   ```

4. Restart Claude Desktop and ask: `Search certificates of insurance for Acme Electrical, then summarize the matching COI.`

5. Watch the gateway stdout for JSON audit events such as `"event":"mcp.tool.invocation"`.

Demo clients (local evaluation only):

| Client ID | Secret | Role | Tenant |
| --- | --- | --- | --- |
| `demo-reader` | `demo-reader-secret` | reader | acme-construction |
| `demo-contributor` | `demo-contributor-secret` | contributor | acme-construction |
| `demo-signer` | `demo-signer-secret` | signer | acme-construction |
| `demo-admin` | `demo-admin-secret` | admin | acme-construction |
| `demo-northwind-reader` | `demo-northwind-secret` | reader | northwind-ops |

The local issuer supports the OAuth 2.1 `client_credentials` grant for confidential demo clients. A production deployment should replace it with the enterprise authorization server and keep this gateway as the resource server.

## Security model

- Access tokens are RS256 JWTs with `iss`, `aud`, `sub`, `tenant_id`, `roles`, `scope`, and `exp`.
- Audience must equal `{PUBLIC_BASE_URL}/mcp` (RFC 8707).
- `/mcp` uses the MCP SDK `requireBearerAuth` middleware.
- RBAC is evaluated on every `tools/call`.
- Rate limits are keyed by `tenantId:subject`.
- Audit events record decision, actor, tool, argument keys, and duration. Document bodies and secrets are not written to the log.

## Tests

```bash
npm test
npm run typecheck
npm run build
```

The suite covers all six tools, Zod validation, RBAC denial, rate limits, tenant isolation, OAuth discovery, and audit emission.

With the server running:

```bash
npm run smoke
```

## Deployment

- Container: `Dockerfile` and `docker-compose.yml`
- Google Cloud Run: `deploy/cloud-run/`
- Azure Kubernetes Service: `deploy/aks/`

Set `PUBLIC_BASE_URL` to the public origin so token audience checks match the URL clients call.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Bind address |
| `PORT` | `8080` | HTTP port |
| `PUBLIC_BASE_URL` | `http://localhost:$PORT` | Public origin used in OAuth metadata and JWT audience |
| `ADAPTER` | `demo-dms` | `demo-dms` or `odata` |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Sliding window |
| `RATE_LIMIT_MAX` | `60` | Calls per window per tenant/user |
| `TOKEN_TTL_SECONDS` | `3600` | Demo token lifetime |
| `JWT_PRIVATE_KEY_PEM` / `JWT_PUBLIC_KEY_PEM` | generated at boot | Optional persistent signing keys |

## Project layout

```text
src/
  adapters/     Demo DMS REST adapter and OData ERP adapter
  auth/         Token issuer, JWT verifier, RBAC
  http/         Express app, discovery, Streamable HTTP
  mcp/          Runtime and MCP server factory
  tools/        Zod schemas and governed tool handlers
  security/     Rate limiter
  summarize/    Deterministic summarizer
tests/          Contract, security, and OAuth tests
deploy/         Cloud Run and AKS manifests
```

## Author & Maintainer

**Eliú Díaz** ([@eliudiaz](https://github.com/eliudiaz))  
Founder & CTO, [D&DD Tech](https://www.dyddtech.com)

This project is maintained as a public portfolio reference for secure MCP gateways.

## License

MIT © 2026 Eliú Díaz. See [LICENSE](LICENSE).
