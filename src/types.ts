export const ROLES = ["reader", "contributor", "signer", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const TOOL_NAMES = [
  "search_documents",
  "read_document",
  "upload_document",
  "list_permissions",
  "sign_document",
  "summarize_document",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export const DOCUMENT_TYPES = [
  "coi",
  "subcontract",
  "policy",
  "invoice",
  "nda",
  "purchase_order",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const CLASSIFICATIONS = ["internal", "confidential", "restricted"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export interface Principal {
  subject: string;
  tenantId: string;
  clientId: string;
  roles: Role[];
  scopes: string[];
  tokenId: string;
}

export interface DocumentRecord {
  id: string;
  tenantId: string;
  title: string;
  type: DocumentType;
  classification: Classification;
  status: "draft" | "active" | "signed" | "expired";
  owner: string;
  counterparty?: string;
  effectiveDate?: string;
  expiryDate?: string;
  amountUsd?: number;
  tags: string[];
  content: string;
  createdAt: string;
  updatedAt: string;
  source: "demo-dms" | "odata";
}

export interface DocumentSummary {
  id: string;
  title: string;
  type: DocumentType;
  classification: Classification;
  status: DocumentRecord["status"];
  owner: string;
  counterparty?: string;
  expiryDate?: string;
  tags: string[];
  snippet: string;
  source: DocumentRecord["source"];
}

export interface PermissionGrant {
  principal: string;
  principalType: "user" | "role" | "group";
  actions: Array<"read" | "write" | "sign" | "admin">;
}

export interface SignatureRecord {
  documentId: string;
  signer: string;
  intent: string;
  comment?: string;
  contentHash: string;
  signedAt: string;
}

export interface SearchQuery {
  query: string;
  type?: DocumentType;
  limit: number;
}

export interface UploadInput {
  title: string;
  type: DocumentType;
  classification: Classification;
  content: string;
  tags?: string[];
  counterparty?: string;
}

export interface SignInput {
  documentId: string;
  intent: string;
  comment?: string;
}

export type AdapterKind = "demo-dms" | "odata";

export interface EnterpriseAdapter {
  readonly kind: AdapterKind;
  searchDocuments(principal: Principal, query: SearchQuery): Promise<DocumentSummary[]>;
  readDocument(principal: Principal, documentId: string): Promise<DocumentRecord>;
  uploadDocument(principal: Principal, input: UploadInput): Promise<DocumentRecord>;
  listPermissions(principal: Principal, documentId: string): Promise<PermissionGrant[]>;
  signDocument(principal: Principal, input: SignInput): Promise<SignatureRecord>;
}

export class AdapterError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "forbidden" | "conflict" | "invalid",
  ) {
    super(message);
    this.name = "AdapterError";
  }
}
