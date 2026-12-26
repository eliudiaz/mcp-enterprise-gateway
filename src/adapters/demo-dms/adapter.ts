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
import { assertTenant, contentHash, matchesQuery, toSummary } from "../shared.js";
import { InMemoryDmsRestClient } from "./rest-client.js";

export class DemoDmsAdapter implements EnterpriseAdapter {
  readonly kind = "demo-dms" as const;

  constructor(private readonly rest: InMemoryDmsRestClient = new InMemoryDmsRestClient()) {}

  async searchDocuments(principal: Principal, query: SearchQuery): Promise<DocumentSummary[]> {
    const response = await this.rest.get<{ items: DocumentRecord[] }>("/documents", {
      tenantId: principal.tenantId,
    });
    return response.body.items
      .filter((document) => (query.type ? document.type === query.type : true))
      .filter((document) => matchesQuery(document, query.query))
      .slice(0, query.limit)
      .map(toSummary);
  }

  async readDocument(principal: Principal, documentId: string): Promise<DocumentRecord> {
    const response = await this.rest.get<DocumentRecord>(`/documents/${encodeURIComponent(documentId)}`);
    assertTenant(principal, response.body);
    return response.body;
  }

  async uploadDocument(principal: Principal, input: UploadInput): Promise<DocumentRecord> {
    const now = new Date().toISOString();
    const document: DocumentRecord = {
      id: `DOC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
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
      source: "demo-dms",
    };
    const response = await this.rest.post<DocumentRecord>("/documents", document);
    return response.body;
  }

  async listPermissions(principal: Principal, documentId: string): Promise<PermissionGrant[]> {
    await this.readDocument(principal, documentId);
    const response = await this.rest.get<{ items: PermissionGrant[] }>(
      `/documents/${encodeURIComponent(documentId)}/permissions`,
    );
    return response.body.items;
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
    const response = await this.rest.post<SignatureRecord>(
      `/documents/${encodeURIComponent(document.id)}/signatures`,
      signature,
    );
    return response.body;
  }
}
