import { timingSafeEqual } from "node:crypto";
import type { Role } from "../types.js";

export interface DemoClient {
  clientId: string;
  clientSecret: string;
  subject: string;
  tenantId: string;
  roles: Role[];
  scopes: string[];
  displayName: string;
}

/**
 * Synthetic demo identities only. These secrets are public fixtures for local
 * evaluation and must never be reused in a real deployment.
 */
export const DEMO_CLIENTS: readonly DemoClient[] = [
  {
    clientId: "demo-reader",
    clientSecret: "demo-reader-secret",
    subject: "alice@acme-construction.example",
    tenantId: "acme-construction",
    roles: ["reader"],
    scopes: ["mcp:tools", "documents:read"],
    displayName: "Alice Reader",
  },
  {
    clientId: "demo-contributor",
    clientSecret: "demo-contributor-secret",
    subject: "bob@acme-construction.example",
    tenantId: "acme-construction",
    roles: ["contributor"],
    scopes: ["mcp:tools", "documents:read", "documents:write"],
    displayName: "Bob Contributor",
  },
  {
    clientId: "demo-signer",
    clientSecret: "demo-signer-secret",
    subject: "carol@acme-construction.example",
    tenantId: "acme-construction",
    roles: ["signer"],
    scopes: ["mcp:tools", "documents:read", "documents:sign"],
    displayName: "Carol Signer",
  },
  {
    clientId: "demo-admin",
    clientSecret: "demo-admin-secret",
    subject: "admin@acme-construction.example",
    tenantId: "acme-construction",
    roles: ["admin"],
    scopes: ["mcp:tools", "documents:read", "documents:write", "documents:sign"],
    displayName: "Acme Admin",
  },
  {
    clientId: "demo-northwind-reader",
    clientSecret: "demo-northwind-secret",
    subject: "dana@northwind-ops.example",
    tenantId: "northwind-ops",
    roles: ["reader"],
    scopes: ["mcp:tools", "documents:read"],
    displayName: "Dana Northwind Reader",
  },
];

export function findDemoClient(clientId: string): DemoClient | undefined {
  return DEMO_CLIENTS.find((client) => client.clientId === clientId);
}

export function verifyClientSecret(client: DemoClient, secret: string): boolean {
  const expected = Buffer.from(client.clientSecret);
  const actual = Buffer.from(secret);
  if (expected.length !== actual.length) {
    return false;
  }
  return timingSafeEqual(expected, actual);
}

export function scopesForRoles(roles: readonly Role[]): string[] {
  const scopes = new Set<string>(["mcp:tools", "documents:read"]);
  if (roles.includes("contributor") || roles.includes("admin")) {
    scopes.add("documents:write");
  }
  if (roles.includes("signer") || roles.includes("admin")) {
    scopes.add("documents:sign");
  }
  return [...scopes];
}
