import type { DocumentRecord, PermissionGrant, SignatureRecord } from "../../types.js";
import { AdapterError } from "../../types.js";
import { cloneDocument, defaultPermissions } from "../shared.js";
import { DEMO_DOCUMENTS } from "./seed.js";

export interface RestResponse<T> {
  status: number;
  body: T;
}

/**
 * In-process stand-in for a Document Management REST API.
 * Paths mirror a typical enterprise DMS: /documents, /documents/:id/permissions, /documents/:id/signatures.
 */
export class InMemoryDmsRestClient {
  private readonly documents = new Map<string, DocumentRecord>();
  private readonly permissions = new Map<string, PermissionGrant[]>();
  private readonly signatures = new Map<string, SignatureRecord[]>();

  constructor(seed: DocumentRecord[] = DEMO_DOCUMENTS) {
    for (const document of seed) {
      this.documents.set(document.id, cloneDocument(document));
      this.permissions.set(document.id, defaultPermissions(document));
      this.signatures.set(document.id, []);
    }
  }

  async get<T>(path: string, query: Record<string, string | undefined> = {}): Promise<RestResponse<T>> {
    if (path === "/documents") {
      const tenantId = query.tenantId;
      const items = [...this.documents.values()].filter((document) => document.tenantId === tenantId);
      return { status: 200, body: { items } as T };
    }

    const documentMatch = path.match(/^\/documents\/([^/]+)$/);
    if (documentMatch) {
      const document = this.requireDocument(decodeURIComponent(documentMatch[1] ?? ""));
      return { status: 200, body: cloneDocument(document) as T };
    }

    const permissionMatch = path.match(/^\/documents\/([^/]+)\/permissions$/);
    if (permissionMatch) {
      const id = decodeURIComponent(permissionMatch[1] ?? "");
      this.requireDocument(id);
      return { status: 200, body: { items: this.permissions.get(id) ?? [] } as T };
    }

    throw new AdapterError(`Unknown DMS route ${path}`, "not_found");
  }

  async post<T>(path: string, body: unknown): Promise<RestResponse<T>> {
    if (path === "/documents") {
      const document = body as DocumentRecord;
      if (this.documents.has(document.id)) {
        throw new AdapterError(`Document ${document.id} already exists`, "conflict");
      }
      this.documents.set(document.id, cloneDocument(document));
      this.permissions.set(document.id, defaultPermissions(document));
      this.signatures.set(document.id, []);
      return { status: 201, body: cloneDocument(document) as T };
    }

    const signatureMatch = path.match(/^\/documents\/([^/]+)\/signatures$/);
    if (signatureMatch) {
      const id = decodeURIComponent(signatureMatch[1] ?? "");
      const document = this.requireDocument(id);
      const signature = body as SignatureRecord;
      const existing = this.signatures.get(id) ?? [];
      existing.push(signature);
      this.signatures.set(id, existing);
      document.status = "signed";
      document.updatedAt = signature.signedAt;
      return { status: 201, body: signature as T };
    }

    throw new AdapterError(`Unknown DMS route ${path}`, "not_found");
  }

  private requireDocument(id: string): DocumentRecord {
    const document = this.documents.get(id);
    if (!document) {
      throw new AdapterError("Document not found", "not_found");
    }
    return document;
  }
}
