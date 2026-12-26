import { createHash } from "node:crypto";
import type { DocumentRecord, DocumentSummary, PermissionGrant, Principal } from "../types.js";
import { AdapterError } from "../types.js";

export function snippet(content: string, max = 180): string {
  const compact = content.replace(/\s+/g, " ").trim();
  return compact.length <= max ? compact : `${compact.slice(0, max - 1)}…`;
}

export function toSummary(document: DocumentRecord): DocumentSummary {
  return {
    id: document.id,
    title: document.title,
    type: document.type,
    classification: document.classification,
    status: document.status,
    owner: document.owner,
    ...(document.counterparty ? { counterparty: document.counterparty } : {}),
    ...(document.expiryDate ? { expiryDate: document.expiryDate } : {}),
    tags: document.tags,
    snippet: snippet(document.content),
    source: document.source,
  };
}

export function assertTenant(principal: Principal, document: DocumentRecord): void {
  if (document.tenantId !== principal.tenantId) {
    throw new AdapterError("Document not found", "not_found");
  }
}

export function matchesQuery(document: DocumentRecord, query: string): boolean {
  if (!query.trim()) {
    return true;
  }
  const haystack = [
    document.id,
    document.title,
    document.type,
    document.owner,
    document.counterparty ?? "",
    document.tags.join(" "),
    document.content,
  ]
    .join(" ")
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term));
}

export function contentHash(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

export function defaultPermissions(document: DocumentRecord): PermissionGrant[] {
  return [
    { principal: document.owner, principalType: "user", actions: ["read", "write", "sign", "admin"] },
    { principal: "reader", principalType: "role", actions: ["read"] },
    { principal: "contributor", principalType: "role", actions: ["read", "write"] },
    { principal: "signer", principalType: "role", actions: ["read", "sign"] },
    { principal: "admin", principalType: "role", actions: ["read", "write", "sign", "admin"] },
    { principal: `${document.tenantId}-compliance`, principalType: "group", actions: ["read"] },
  ];
}

export function cloneDocument(document: DocumentRecord): DocumentRecord {
  return { ...document, tags: [...document.tags] };
}
