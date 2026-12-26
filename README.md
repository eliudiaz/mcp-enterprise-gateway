# MCP Enterprise Gateway

Reference architecture for a governed Model Context Protocol (MCP) gateway that exposes synthetic enterprise document and ERP records to AI agents. The process is an OAuth 2.1 resource server: every `/mcp` call is bearer-authenticated, every tool invocation is RBAC-checked, rate-limited, and written to a structured audit log.

This repository is a portfolio sandbox. Adapters use in-memory fixtures only. No customer systems, proprietary code, or production credentials are included.

[![Node.js 22](https://img.shields.io/badge/Node.js-22-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MCP SDK](https://img.shields.io/badge/MCP%20SDK-1.32-111827)](https://github.com/modelcontextprotocol/typescript-sdk)
[![Transport](https://img.shields.io/badge/transport-Streamable%20HTTP-0f2744)](https://modelcontextprotocol.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

![MCP Enterprise Gateway reference architecture](docs/diagrams/architecture.svg)

## Executive summary

Agents become useful in the enterprise only when they can reach governed systems of record without inheriting those systems' credentials or bypassing tenant boundaries. This gateway sits between Claude (or any MCP client) and two sandbox backends:

- a Document Management REST adapter (`demo-dms`)
- a SAP-style OData adapter (`odata`)

The control plane implements the controls a security review expects from an MCP resource server: RFC 9728 discovery, audience-bound RS256 tokens, per-tool authorization, per-tenant/user rate limits, Zod contracts, and JSON audit events. The local token issuer exists so the stack can be demonstrated without an external IdP. It is not a production authorization server.

## Problem statement and context-layer drivers

Enterprise AI programs stall when tool access is either too open or too brittle:

| Driver | Failure if ignored | Gateway response |
| --- | --- | --- |
| Least privilege for agents | A reader token can upload or sign | Per-tool role and scope checks in `src/auth/rbac.ts` |
| Tenant isolation | One business unit reads another unit's COIs | Adapter reads compare `principal.tenantId` and return not found |
| Token audience binding | A token minted for another API is replayed | JWT `aud` must equal `{PUBLIC_BASE_URL}/mcp` |
| Abuse and runaway loops | An agent floods document reads | Sliding window keyed by `tenantId:subject` |
| Auditability | Tool use cannot be reconstructed | One `mcp.tool.invocation` event per `tools/call` |
| Backend substitution | Each SaaS/ERP needs a new agent integration | `EnterpriseAdapter` with DMS REST and OData implementations |
| Demo without paid models | Summaries require an external LLM key | Local extractive summarizer, method `extractive-tf` |

## Architecture walkthrough

The numbered flows below match `docs/diagrams/architecture.svg`.

1. **Discover OAuth metadata.** The client reads `GET /.well-known/oauth-protected-resource` (RFC 9728) and `GET /.well-known/oauth-authorization-server` (RFC 8414). `GET /.well-known/openid-configuration` returns the same authorization-server document. `GET /.well-known/oauth-protected-resource/mcp` redirects to the root resource metadata.
2. **Mint an access token.** The demo issuer accepts `POST /oauth/token` with `grant_type=client_credentials`, using form fields or HTTP Basic. Tokens are RS256 JWTs with `iss`, `aud`, `sub`, `exp`, `jti`, `tenant_id`, `roles`, `scope`, and `client_id`. `resource`, when supplied, must equal `{PUBLIC_BASE_URL}/mcp`.
3. **Call Streamable HTTP.** The client sends `POST /mcp` with `Authorization: Bearer`. `GET /mcp` and `DELETE /mcp` require a valid token and then return `405`, because this process is stateless and JSON-only.
4. **Verify the JWT.** `requireBearerAuth` delegates to `JwtTokenVerifier`. Verification checks RS256, issuer, audience, expiry, `tenant_id`, and `client_id`. Failures return `401` with `WWW-Authenticate` including `resource_metadata`.
5. **Dispatch and validate.** Each `POST /mcp` creates a fresh `McpServer` and a `StreamableHTTPServerTransport` with JSON response mode and no session ID. Tool inputs and outputs are Zod schemas in `src/tools/schemas.ts`.
6. **Authorize the tool.** `authorizeTool` requires a matching role and either the tool scope or `mcp:tools`. Denial returns MCP `isError` and audit `decision=deny`. RBAC denials do not consume a rate-limit slot.
7. **Apply the rate limit.** `SlidingWindowRateLimiter` keys on `tenantId:subject`. Defaults are 60 calls per 60,000 ms. Excess calls return `isError` with `Rate limit exceeded` and audit `decision=rate_limited`. The HTTP status remains 200 because the failure is inside the MCP tool result.
8. **Invoke the adapter.** The active `EnterpriseAdapter` executes a tenant-scoped operation. Cross-tenant document IDs surface as `Document not found`.
9. **Emit the audit event.** `AuditLogger` writes one JSON line to stdout. Argument keys are recorded; document bodies and secrets are not.
10. **Return the tool result.** Successful calls include text JSON and `structuredContent`.

### Trust boundaries

| Zone | What crosses it | What must not cross it |
| --- | --- | --- |
| AI agents / MCP clients | Bearer tokens, MCP JSON-RPC | Adapter credentials, other tenants' IDs |
| Edge / TLS ingress | HTTPS at Cloud Run or AKS Ingress; HTTP inside the container | Unauthenticated `POST /mcp` |
| Gateway control plane | Verified principal, tool args, policy decisions | Raw client secrets after token issuance |
| Adapter layer | Tenant-scoped document operations | Cross-tenant records |
| Audit sink | Decision metadata | Document bodies, bearer tokens, client secrets |

### HTTP surface

Unauthenticated routes:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Liveness. `{ "status": "ok", "service": "mcp-enterprise-gateway" }` |
| `GET` | `/ready` | Readiness. Includes active `adapter` and MCP `resource` URL |
| `GET` | `/oauth/jwks` | Public JWK for the current RS256 key |
| `POST` | `/oauth/token` | Demo client-credentials issuer |
| `GET` | `/.well-known/oauth-protected-resource` | RFC 9728 metadata |
| `GET` | `/.well-known/oauth-protected-resource/mcp` | `302` to the root resource metadata |
| `GET` | `/.well-known/oauth-authorization-server` | RFC 8414 metadata |
| `GET` | `/.well-known/openid-configuration` | Same document as the AS metadata |

When `ADAPTER=odata`, the process also serves unauthenticated mock OData:

| Method | Path |
| --- | --- |
| `GET` | `/odata/sap/opu/odata4/sap/api_dms/srvd/sap/dms/0001/` |
| `GET` | `/odata/sap/opu/odata4/sap/api_dms/srvd/sap/dms/0001/DMSDocuments` |
| `GET` | `/odata/sap/opu/odata4/sap/api_dms/srvd/sap/dms/0001/DMSDocuments/:id` |

The collection route accepts `$filter`, `$select`, `$top`, and `$skip`. `$filter` supports `field eq 'value'` and `contains(field,'value')`, joined by `and`.

Authenticated MCP routes:

| Method | Path | Behavior |
| --- | --- | --- |
| `POST` | `/mcp` | Streamable HTTP, JSON response mode |
| `GET` | `/mcp` | `405` after bearer verification |
| `DELETE` | `/mcp` | `405` after bearer verification |

Edge middleware: Helmet (CSP and COEP disabled), CORS with reflected origin, JSON body limit 1 MB, `x-request-id` generated or echoed, `x-powered-by` disabled.

### MCP tools

| Tool | Required roles | Required scope | Notes |
| --- | --- | --- | --- |
| `search_documents` | reader, contributor, signer, admin | `documents:read` | `query` max 200 chars; `limit` 1–25, default 10 |
| `read_document` | reader, contributor, signer, admin | `documents:read` | Returns body and metadata |
| `list_permissions` | reader, contributor, signer, admin | `documents:read` | Returns stored grants; does not evaluate those grants |
| `summarize_document` | reader, contributor, signer, admin | `documents:read` | `maxSentences` 1–6, default 3; local `extractive-tf` |
| `upload_document` | contributor, admin | `documents:write` | Creates a `draft` owned by the caller |
| `sign_document` | signer, admin | `documents:sign` | SHA-256 `contentHash`; expired documents are rejected |

Roles are independent grants. A `contributor` can upload and read. A `signer` can sign and read. `admin` can both write and sign. Document `classification` is stored and returned as metadata.

Demo clients, for local evaluation only:

| Client ID | Secret | Subject | Role | Tenant |
| --- | --- | --- | --- | --- |
| `demo-reader` | `demo-reader-secret` | `alice@acme-construction.example` | reader | `acme-construction` |
| `demo-contributor` | `demo-contributor-secret` | `bob@acme-construction.example` | contributor | `acme-construction` |
| `demo-signer` | `demo-signer-secret` | `carol@acme-construction.example` | signer | `acme-construction` |
| `demo-admin` | `demo-admin-secret` | `admin@acme-construction.example` | admin | `acme-construction` |
| `demo-northwind-reader` | `demo-northwind-secret` | `dana@northwind-ops.example` | reader | `northwind-ops` |

### Adapters

Both adapters implement `EnterpriseAdapter` in `src/adapters/factory.ts`. One adapter is active per process.

**`demo-dms`** (`src/adapters/demo-dms/`) talks to an in-process REST client with `/documents`, `/documents/:id/permissions`, and `/documents/:id/signatures`. Seed IDs include `COI-2026-0142`, `SUB-8841`, `POL-SEC-001`, `NDA-2025-77`, `INV-44021`, and northwind `NW-COI-1001`. Uploaded IDs use the `DOC-` prefix.

**`odata`** (`src/adapters/odata/`) maps SAP-style `DMSDocuments` entities onto the same document model. Type codes are `COI`, `CTR`, `POL`, `INV`, `NDA`, and `PO`. Seed IDs include `SAP-COI-7001`, `SAP-PO-45000192`, `SAP-CTR-19`, `SAP-POL-SEC`, and northwind `SAP-NW-PO-1`. Uploaded IDs use the `SAP-DOC-` prefix. Search applies `$filter=TenantId eq '...'` and an optional `DocumentType` clause, then a local text match.

Document types: `coi`, `subcontract`, `policy`, `invoice`, `nda`, `purchase_order`.  
Classifications: `internal`, `confidential`, `restricted`.  
Statuses: `draft`, `active`, `signed`, `expired`.

### Authenticated tool invocation

```mermaid
sequenceDiagram
    participant Client as MCP client
    participant Edge as POST /mcp
    participant Auth as JwtTokenVerifier
    participant Tool as Tool handler
    participant RBAC as RBAC policy
    participant Limit as Rate limiter
    participant Adapter as EnterpriseAdapter
    participant Audit as stdout audit

    Client->>Edge: Authorization Bearer + tools/call
    Edge->>Auth: requireBearerAuth
    alt token missing or invalid
        Auth-->>Client: 401 WWW-Authenticate
    else token valid
        Auth->>Tool: principal on authInfo
        Tool->>Tool: Zod input validation
        Tool->>RBAC: role and scope
        alt RBAC deny
            RBAC->>Audit: decision=deny
            RBAC-->>Client: isError
        else RBAC allow
            Tool->>Limit: tenantId:subject
            alt rate limited
                Limit->>Audit: decision=rate_limited
                Limit-->>Client: isError
            else within limit
                Tool->>Adapter: tenant-scoped operation
                Adapter-->>Tool: result or AdapterError
                Tool->>Audit: decision=allow or error
                Tool-->>Client: structuredContent
            end
        end
    end
```

## AWS Well-Architected Framework alignment

This sandbox is not an AWS-hosted system by default. The table maps the six pillars to controls that exist in the code and manifests, and to residual gaps.

| Pillar | Alignment in this repository | Residual gap |
| --- | --- | --- |
| Operational Excellence | CI runs typecheck, tests, build, live smoke, and `docker build`. `/health` and `/ready` support probes. Startup and audit events are JSON. | `LOG_LEVEL` is parsed and set in the AKS ConfigMap, but the process does not filter logs with it. No runbooks beyond this README. |
| Security | OAuth 2.1 bearer verification, audience binding, RBAC, tenant isolation, timing-safe demo secret compare, Helmet, audit redaction of argument values. | Demo secrets are public fixtures. OData mock routes are unauthenticated. CORS reflects any origin. Document ACLs are listed, not enforced. |
| Reliability | Stateless MCP requests. Container and orchestrator probes. Cloud Run timeout 60s. AKS starts with 2 replicas. | Adapter data, rate-limit counters, and boot-generated RSA keys are process-local. Scale-to-zero or multi-replica deploys need shared keys. |
| Performance Efficiency | In-process adapters, JSON MCP responses, Cloud Run concurrency 80, AKS HPA on 70% CPU. | No cache, no async fan-out, no connection pool because backends are in-memory. |
| Cost Optimization | Cloud Run `minScale: 0`. Summaries need no paid model API. Alpine runtime image. | AKS keeps a minimum of 2 replicas. No budget or idle-shutdown policy is defined. |
| Sustainability | Small Node 22 Alpine image, scale-to-zero on Cloud Run, no GPU or hosted model inference. | No carbon or utilization reporting. |

**Operational Excellence.** `.github/workflows/ci.yml` is the change gate. `scripts/smoke.ts` proves health, token issuance, unauthenticated `401`, tool listing, and `search_documents`.

**Security.** The gateway is the resource server. Production should replace `LocalTokenIssuer` with the enterprise IdP and keep JWT verification, RBAC, and audit in this process.

**Reliability.** Horizontal scale is safe for MCP request handling only after `JWT_PRIVATE_KEY_PEM` and `JWT_PUBLIC_KEY_PEM` are shared. Rate limits and uploaded documents currently diverge across replicas.

**Performance Efficiency.** The hot path is CPU-light: JWT verify, policy checks, in-memory lookup, optional extractive summary.

**Cost Optimization.** Local `npm start` and Cloud Run scale-to-zero are the low-cost evaluation paths. AKS is the always-on reference.

**Sustainability.** The summarizer and adapters avoid external model calls and network hops to live SaaS during evaluation.

## Security controls, threat model, and failure modes

### Control inventory

| Control | Implementation | Enforcement point |
| --- | --- | --- |
| Bearer authentication | RS256 JWT, issuer + audience + expiry | `requireBearerAuth` on `/mcp` |
| Audience binding | `aud` = `{PUBLIC_BASE_URL}/mcp` | `JwtTokenVerifier` and `expectedResource` |
| Client authentication | Demo client secret, `timingSafeEqual` | `POST /oauth/token` |
| RBAC | Role list per tool | `guarded()` in `src/tools/register.ts` |
| Scope check | Tool scope or `mcp:tools` | `authorizeTool` |
| Tenant isolation | `assertTenant` | Both adapters |
| Rate limiting | Sliding window, default 60/60s | After RBAC, before adapter |
| Input validation | Zod schemas | MCP SDK tool registration |
| Audit | JSON stdout, argument keys only | Every `tools/call` outcome |
| Transport hardening | Helmet, 1 MB JSON limit, request IDs | `createApp` |
| Container identity | Non-root `gateway` user | `Dockerfile`; AKS also drops capabilities |

### Threat model

| Threat | Current mitigation | Residual risk |
| --- | --- | --- |
| Stolen bearer token | Short TTL (`TOKEN_TTL_SECONDS`, default 3600), audience binding | No token revocation list |
| Token replay against another API | Audience must match `/mcp` | Demo issuer is co-located and uses public client secrets |
| Privilege escalation via tool name | Per-tool role map | `mcp:tools` satisfies the scope check for any tool the role allows |
| Cross-tenant read | Tenant check returns not found | OData HTTP mock routes are not tenant-authenticated |
| Agent runaway loop | Per tenant/user sliding window | Counters stay process-local; excess calls return MCP `isError` |
| Audit evasion | Every tool path emits an event, including deny and error | Missing/invalid tokens fail at HTTP 401 and do not emit a tool audit event |
| Sensitive data in logs | Only argument keys are logged | Application errors may still print to stderr |
| Confused deputy via OData mock | MCP tools remain authenticated | Mock OData GETs are open when `ADAPTER=odata` |

### Failure modes

| Condition | Observable result |
| --- | --- |
| No `Authorization` header on `/mcp` | HTTP `401`, `WWW-Authenticate` with `resource_metadata` |
| Malformed or expired JWT | HTTP `401` `invalid_token` |
| Reader calls `upload_document` | MCP `isError`, audit `deny` |
| Contributor calls `sign_document` | MCP `isError`, audit `deny` |
| Rate limit exceeded | MCP `isError` (`Rate limit exceeded. Retry after …ms`), audit `rate_limited` |
| Unknown or cross-tenant `documentId` | MCP `isError` (`Document not found`), audit `error` |
| Invalid tool arguments | MCP schema error, `isError` |
| Wrong `PUBLIC_BASE_URL` | Tokens fail audience checks |
| Process restart without PEMs | New RSA keypair; previously issued tokens fail verification |
| `ADAPTER=odata` restart | In-memory ERP fixtures reset |

## Quickstart, live smoke test, and deployment

Requirements: Node.js 22+.

### Local process

```bash
npm ci
npm run build
PUBLIC_BASE_URL=http://localhost:8080 npm start
```

Development reload:

```bash
PUBLIC_BASE_URL=http://localhost:8080 npm run dev
```

Mint a token and inspect discovery:

```bash
npm run token -- --role admin
curl -s http://localhost:8080/health
curl -s http://localhost:8080/ready
curl -s http://localhost:8080/.well-known/oauth-protected-resource
curl -s http://localhost:8080/.well-known/oauth-authorization-server
```

`npm run token` defaults to `demo-admin`. `--role` accepts `reader`, `contributor`, `signer`, or `admin`.

### Tests

```bash
npm run typecheck
npm test
npm run build
```

The Vitest suite covers:

- `tests/tools.contract.test.ts` — six tools, DMS search/read/permissions/summarize/upload/sign, Zod rejection, OData search, mock OData collection
- `tests/security.test.ts` — unauthenticated `401`, forged token `401`, RBAC denial, rate limit, audit emission, tenant isolation
- `tests/oauth.test.ts` — resource metadata, AS metadata, JWKS, token issuance, invalid client secret
- `tests/unit.test.ts` — RBAC map, sliding window, deterministic summarizer, DMS tenant check

### Live smoke test

With the server listening:

```bash
PUBLIC_BASE_URL=http://localhost:8080 npm run smoke
```

The smoke script checks `/health`, mints a `demo-admin` token, asserts unauthenticated `/mcp` returns `401`, lists the six tools, and calls `search_documents`.

### Connect to Claude in 5 minutes

1. Start the gateway with Docker Compose or `npm start`.
2. Mint a token:

   ```bash
   curl -s -X POST http://localhost:8080/oauth/token \
     -H 'content-type: application/x-www-form-urlencoded' \
     -d 'grant_type=client_credentials&client_id=demo-admin&client_secret=demo-admin-secret&resource=http://localhost:8080/mcp'
   ```

3. Point Claude Desktop at the remote server through `mcp-remote`:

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

4. Ask Claude to search certificates of insurance and summarize the matching COI.
5. Confirm stdout contains `"event":"mcp.tool.invocation"`.

### Docker

```bash
docker compose up --build
```

The default service publishes `8080` with `ADAPTER=demo-dms`. The OData profile publishes host port `8081`:

```bash
docker compose --profile odata up --build gateway-odata
```

Image build:

```bash
docker build -t mcp-enterprise-gateway:local .
```

### Cloud Run

Manifest: `deploy/cloud-run/service.yaml`. Notes: `deploy/cloud-run/README.md`.

Replace `PROJECT_ID`, `REGION`, the image placeholder, and `PUBLIC_BASE_URL`, then:

```bash
gcloud run services replace deploy/cloud-run/service.yaml --region REGION
gcloud run services add-iam-policy-binding mcp-enterprise-gateway \
  --region REGION \
  --member="allUsers" \
  --role="roles/run.invoker"
```

The manifest sets ingress `all`, concurrency 80, timeout 60s, min instances 0, max instances 10, CPU throttling disabled, 1 CPU, 512Mi, and probes on `/health` and `/ready`. It does not mount JWT PEMs.

### AKS

Manifests: `deploy/aks/`.

```bash
kubectl apply -f deploy/aks/configmap.yaml
kubectl apply -f deploy/aks/deployment.yaml
kubectl apply -f deploy/aks/service.yaml
kubectl apply -f deploy/aks/hpa.yaml
kubectl apply -f deploy/aks/ingress.yaml
```

The Deployment runs 2 replicas of `ghcr.io/eliudiaz/mcp-enterprise-gateway:latest` as UID 100 with a read-only root filesystem. The Service is ClusterIP port 80 to container 8080. The Ingress uses class `nginx` and host `mcp.example.com`. The HPA scales from 2 to 8 replicas at 70% CPU. The AKS directory contains ConfigMap, Deployment, Service, HPA, and Ingress. Update `PUBLIC_BASE_URL` in the ConfigMap to the live origin before issuing tokens.

![Cloud Run and AKS deployment topology](docs/diagrams/deployment-topology.svg)

## Configuration

| Variable | Default | Used for |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Bind address |
| `PORT` | `8080` | HTTP port |
| `PUBLIC_BASE_URL` | `http://localhost:$PORT` | OAuth metadata, issuer, JWT audience base |
| `ADAPTER` | `demo-dms` | `demo-dms` or `odata` |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Sliding window length |
| `RATE_LIMIT_MAX` | `60` | Calls per window per `tenantId:subject` |
| `TOKEN_TTL_SECONDS` | `3600` | Demo access-token lifetime |
| `JWT_PRIVATE_KEY_PEM` | unset | Optional PKCS#8 RS256 private key; both PEMs required to load a pair |
| `JWT_PUBLIC_KEY_PEM` | unset | Optional SPKI RS256 public key |
| `LOG_LEVEL` | `info` | Parsed by `loadConfig`; not applied to runtime logging |

If either PEM is missing, the process generates an extractable RS256 keypair at boot. The JWK `kid` is `mcp-enterprise-gateway-1`.

## Repository layout

```text
src/
  adapters/          EnterpriseAdapter, demo DMS REST, SAP-style OData mock
  auth/              Demo clients, local issuer, JWT verifier, RBAC
  cli/mint-token.ts  Token helper used by npm run token
  http/app.ts        Express routes, discovery, Streamable HTTP
  logging/audit.ts   JSON audit events
  mcp/               Runtime assembly and McpServer factory
  security/          Sliding-window rate limiter
  summarize/         Deterministic extractive summarizer
  tools/             Zod schemas and governed handlers
tests/               Contract, security, OAuth, and unit tests
scripts/smoke.ts     Live MCP smoke test
docs/diagrams/       Architecture and deployment SVGs
deploy/cloud-run/    Cloud Run service manifest
deploy/aks/          ConfigMap, Deployment, Service, HPA, Ingress
.github/workflows/   CI: typecheck, test, build, smoke, docker build
```

## Maintainer

**Eliú Díaz** ([@eliudiaz](https://github.com/eliudiaz))  
Founder & CTO, [D&DD Tech](https://www.dyddtech.com)

## License

MIT © 2026 Eliú Díaz. See [LICENSE](LICENSE).
