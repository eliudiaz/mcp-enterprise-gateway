import type {
  DocumentRecord,
  DocumentSummary,
  EnterpriseAdapter,
  PermissionGrant,
  Principal,
  SearchQuery,
  SignInput,
  SignatureRecord,
  UploadInput,
} from "../../types.js";
import { AdapterError } from "../../types.js";
import { assertTenant, contentHash, defaultPermissions, matchesQuery, toSummary } from "../shared.js";
import { fromDocumentRecord, MockODataService, toDocumentRecord } from "./mock-service.js";

/**
 * Sample OData adapter for ERP/SAP-style document entities.
 * Local mock mode talks to MockODataService using OData query conventions
 * ($filter, $top) instead of a live SAP Gateway.
 */
export class ODataErpAdapter implements EnterpriseAdapter {
  readonly kind = "odata" as const;
  private readonly signatures = new Map<string, SignatureRecord[]>();

  constructor(private readonly odata: MockODataService = new MockODataService()) {}

  async searchDocuments(principal: Principal, query: SearchQuery): Promise<DocumentSummary[]> {
    const filters = [`TenantId eq '${escapeOData(principal.tenantId)}'`];
    if (query.type) {
      filters.push(`DocumentType eq '${toSapType(query.type)}'`);
    }
    const payload = this.odata.list({
      $filter: filters.join(" and "),
      $top: 100,
    });
    return payload.value
      .map((row) => toDocumentRecord(this.odata.get(String(row.DocumentInfoRecord))))
      .filter((document) => matchesQuery(document, query.query))
      .slice(0, query.limit)
      .map(toSummary);
  }

  async readDocument(principal: Principal, documentId: string): Promise<DocumentRecord> {
    const document = toDocumentRecord(this.odata.get(documentId));
    assertTenant(principal, document);
    return document;
  }

  async uploadDocument(principal: Principal, input: UploadInput): Promise<DocumentRecord> {
    const now = new Date().toISOString();
    const document: DocumentRecord = {
      id: `SAP-DOC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      tenantId: principal.tenantId,
      title: input.title,
      type: input.type,
      classification: input.classification,
      status: "draft",
      owner: principal.subject,
      ...(input.counterparty ? { counterparty: input.counterparty } : {}),
      tags: input.tags ?? [],
      content: input.content,
      createdAt: now,
      updatedAt: now,
      source: "odata",
    };
    this.odata.create(fromDocumentRecord(document));
    return document;
  }

  async listPermissions(principal: Principal, documentId: string): Promise<PermissionGrant[]> {
    const document = await this.readDocument(principal, documentId);
    return defaultPermissions(document);
  }

  async signDocument(principal: Principal, input: SignInput): Promise<SignatureRecord> {
    const document = await this.readDocument(principal, input.documentId);
    if (document.status === "expired") {
      throw new AdapterError("Expired documents cannot be signed", "conflict");
    }
    const signature: SignatureRecord = {
      documentId: document.id,
      signer: principal.subject,
      intent: input.intent,
      ...(input.comment ? { comment: input.comment } : {}),
      contentHash: contentHash(document.content),
      signedAt: new Date().toISOString(),
    };
    const existing = this.signatures.get(document.id) ?? [];
    existing.push(signature);
    this.signatures.set(document.id, existing);
    this.odata.update(document.id, {
      DocumentStatus: "SIGNED",
      UpdatedAt: signature.signedAt,
    });
    return signature;
  }
}

function escapeOData(value: string): string {
  return value.replace(/'/g, "''");
}

function toSapType(type: DocumentRecord["type"]): string {
  switch (type) {
    case "coi":
      return "COI";
    case "subcontract":
      return "CTR";
    case "policy":
      return "POL";
    case "invoice":
      return "INV";
    case "nda":
      return "NDA";
    case "purchase_order":
      return "PO";
  }
}
