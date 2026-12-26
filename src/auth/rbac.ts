import type { Role, ToolName } from "../types.js";

const TOOL_ROLES: Record<ToolName, readonly Role[]> = {
  search_documents: ["reader", "contributor", "signer", "admin"],
  read_document: ["reader", "contributor", "signer", "admin"],
  summarize_document: ["reader", "contributor", "signer", "admin"],
  list_permissions: ["reader", "contributor", "signer", "admin"],
  upload_document: ["contributor", "admin"],
  sign_document: ["signer", "admin"],
};

const TOOL_SCOPES: Record<ToolName, readonly string[]> = {
  search_documents: ["documents:read"],
  read_document: ["documents:read"],
  summarize_document: ["documents:read"],
  list_permissions: ["documents:read"],
  upload_document: ["documents:write"],
  sign_document: ["documents:sign"],
};

export function isToolName(value: string): value is ToolName {
  return value in TOOL_ROLES;
}

export function authorizeTool(tool: ToolName, roles: readonly Role[], scopes: readonly string[]): {
  allowed: boolean;
  reason?: string;
} {
  const allowedRoles = TOOL_ROLES[tool];
  const hasRole = roles.some((role) => allowedRoles.includes(role));
  if (!hasRole) {
    return {
      allowed: false,
      reason: `Role denied for ${tool}. Required one of: ${allowedRoles.join(", ")}`,
    };
  }

  const requiredScopes = TOOL_SCOPES[tool];
  const hasScope = requiredScopes.every(
    (scope) => scopes.includes(scope) || scopes.includes("mcp:tools"),
  );
  if (!hasScope) {
    return {
      allowed: false,
      reason: `Scope denied for ${tool}. Required: ${requiredScopes.join(", ")}`,
    };
  }

  return { allowed: true };
}

export function rolesForTool(tool: ToolName): readonly Role[] {
  return TOOL_ROLES[tool];
}
