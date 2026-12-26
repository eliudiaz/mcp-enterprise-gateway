import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { authorizeTool } from "../auth/rbac.js";
import { principalFromAuth } from "../auth/verifier.js";
import type { GatewayRuntime } from "../mcp/runtime.js";
import { redactArgKeys } from "../logging/audit.js";
import { summarizeDocumentText } from "../summarize/extractive.js";
import { rateLimitKey } from "../security/rate-limit.js";
import { AdapterError, type Principal, type ToolName } from "../types.js";
import {
  listPermissionsInput,
  listPermissionsOutput,
  readDocumentInput,
  readDocumentOutput,
  searchDocumentsInput,
  searchDocumentsOutput,
  signDocumentInput,
  signDocumentOutput,
  summarizeDocumentInput,
  summarizeDocumentOutput,
  uploadDocumentInput,
} from "./schemas.js";

export function registerGatewayTools(server: McpServer, runtime: GatewayRuntime): void {
  server.registerTool(
    "search_documents",
    {
      title: "Search documents",
      description:
        "Search tenant-scoped enterprise documents such as certificates of insurance, subcontracts, and policies.",
      inputSchema: searchDocumentsInput,
      outputSchema: searchDocumentsOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args, extra) =>
      guarded(runtime, extra.authInfo, extra.requestId, "search_documents", args, async (principal) => {
        const hits = await runtime.adapter.searchDocuments(principal, {
          query: args.query,
          limit: args.limit,
          ...(args.type ? { type: args.type } : {}),
        });
        return { hits, count: hits.length };
      }),
  );

  server.registerTool(
    "read_document",
    {
      title: "Read document",
      description: "Read a single tenant-scoped document, including body text and metadata.",
      inputSchema: readDocumentInput,
      outputSchema: readDocumentOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args, extra) =>
      guarded(runtime, extra.authInfo, extra.requestId, "read_document", args, async (principal) => {
        return runtime.adapter.readDocument(principal, args.documentId);
      }),
  );

  server.registerTool(
    "upload_document",
    {
      title: "Upload document",
      description: "Create a draft document in the active backend adapter. Requires the contributor or admin role.",
      inputSchema: uploadDocumentInput,
      outputSchema: readDocumentOutput,
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    },
    async (args, extra) =>
      guarded(runtime, extra.authInfo, extra.requestId, "upload_document", args, async (principal) => {
        return runtime.adapter.uploadDocument(principal, {
          title: args.title,
          type: args.type,
          classification: args.classification,
          content: args.content,
          ...(args.tags ? { tags: args.tags } : {}),
          ...(args.counterparty ? { counterparty: args.counterparty } : {}),
        });
      }),
  );

  server.registerTool(
    "list_permissions",
    {
      title: "List permissions",
      description: "List the access-control grants for a document the caller is allowed to read.",
      inputSchema: listPermissionsInput,
      outputSchema: listPermissionsOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args, extra) =>
      guarded(runtime, extra.authInfo, extra.requestId, "list_permissions", args, async (principal) => {
        const grants = await runtime.adapter.listPermissions(principal, args.documentId);
        return { documentId: args.documentId, grants };
      }),
  );

  server.registerTool(
    "sign_document",
    {
      title: "Sign document",
      description: "Apply an accountable signature to a document. Requires the signer or admin role.",
      inputSchema: signDocumentInput,
      outputSchema: signDocumentOutput,
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    },
    async (args, extra) =>
      guarded(runtime, extra.authInfo, extra.requestId, "sign_document", args, async (principal) => {
        return runtime.adapter.signDocument(principal, {
          documentId: args.documentId,
          intent: args.intent,
          ...(args.comment ? { comment: args.comment } : {}),
        });
      }),
  );

  server.registerTool(
    "summarize_document",
    {
      title: "Summarize document",
      description:
        "Produce a deterministic extractive summary of a document. Runs locally and does not call a paid model API.",
      inputSchema: summarizeDocumentInput,
      outputSchema: summarizeDocumentOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args, extra) =>
      guarded(runtime, extra.authInfo, extra.requestId, "summarize_document", args, async (principal) => {
        const document = await runtime.adapter.readDocument(principal, args.documentId);
        return summarizeDocumentText(document.id, document.title, document.content, args.maxSentences);
      }),
  );
}

async function guarded<T extends object>(
  runtime: GatewayRuntime,
  authInfo: AuthInfo | undefined,
  requestId: string | number | undefined,
  tool: ToolName,
  args: unknown,
  execute: (principal: Principal) => Promise<T>,
): Promise<CallToolResult> {
  const started = Date.now();
  const id = String(requestId ?? crypto.randomUUID());
  let principal: Principal | undefined;

  try {
    principal = principalFromAuth(authInfo);
    const authz = authorizeTool(tool, principal.roles, principal.scopes);
    if (!authz.allowed) {
      runtime.audit.emit({
        requestId: id,
        tenantId: principal.tenantId,
        subject: principal.subject,
        clientId: principal.clientId,
        tool,
        decision: "deny",
        reason: authz.reason ?? "forbidden",
        durationMs: Date.now() - started,
        outcome: "failure",
        argKeys: redactArgKeys(args),
      });
      return errorResult(authz.reason ?? "Forbidden");
    }

    const limit = runtime.rateLimiter.consume(rateLimitKey(principal.tenantId, principal.subject));
    if (!limit.allowed) {
      runtime.audit.emit({
        requestId: id,
        tenantId: principal.tenantId,
        subject: principal.subject,
        clientId: principal.clientId,
        tool,
        decision: "rate_limited",
        reason: `Rate limit exceeded. Retry after ${limit.retryAfterMs}ms`,
        durationMs: Date.now() - started,
        outcome: "failure",
        argKeys: redactArgKeys(args),
      });
      return errorResult(`Rate limit exceeded. Retry after ${limit.retryAfterMs}ms`);
    }

    const output = asRecord(await execute(principal));
    runtime.audit.emit({
      requestId: id,
      tenantId: principal.tenantId,
      subject: principal.subject,
      clientId: principal.clientId,
      tool,
      decision: "allow",
      durationMs: Date.now() - started,
      outcome: "success",
      argKeys: redactArgKeys(args),
    });
    return successResult(output);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";
    const decision = error instanceof AdapterError && error.code === "forbidden" ? "deny" : "error";
    runtime.audit.emit({
      requestId: id,
      ...(principal
        ? { tenantId: principal.tenantId, subject: principal.subject, clientId: principal.clientId }
        : {}),
      tool,
      decision: principal ? decision : "unauthenticated",
      reason: message,
      durationMs: Date.now() - started,
      outcome: "failure",
      argKeys: redactArgKeys(args),
    });
    return errorResult(message);
  }
}

function successResult(output: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
    structuredContent: output,
  };
}

function asRecord(value: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function errorResult(message: string): CallToolResult {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

