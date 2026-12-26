import type { Classification, DocumentRecord, DocumentType } from "../../types.js";
import { AdapterError } from "../../types.js";
import { cloneDocument } from "../shared.js";

export interface ODataDocumentEntity {
  DocumentInfoRecord: string;
  TenantId: string;
  DocumentDescription: string;
  DocumentType: string;
  DocumentStatus: string;
  Classification: Classification;
  Owner: string;
  Counterparty?: string;
  EffectiveDate?: string;
  ExpiryDate?: string;
  AmountUsd?: number;
  Tags: string;
  Content: string;
  CreatedAt: string;
  UpdatedAt: string;
}

export interface ODataQuery {
  $filter?: string;
  $select?: string;
  $top?: number;
  $skip?: number;
}

const TYPE_MAP: Record<string, DocumentType> = {
  COI: "coi",
  CTR: "subcontract",
  POL: "policy",
  INV: "invoice",
  NDA: "nda",
  PO: "purchase_order",
};

const TYPE_REVERSE: Record<DocumentType, string> = {
  coi: "COI",
  subcontract: "CTR",
  policy: "POL",
  invoice: "INV",
  nda: "NDA",
  purchase_order: "PO",
};

const SEED: ODataDocumentEntity[] = [
  entity({
    id: "SAP-COI-7001",
    tenantId: "acme-construction",
    title: "SAP DMS — Certificate of Insurance, Steelworks Ltd",
    type: "COI",
    status: "ACTIVE",
    classification: "confidential",
    owner: "MM_RISK",
    counterparty: "Steelworks Ltd",
    effectiveDate: "2026-01-20",
    expiryDate: "2027-01-20",
    amountUsd: 3000000,
    tags: "insurance,steel,sap",
    content:
      "Steelworks Ltd certificate of insurance is stored in SAP DMS as document SAP-COI-7001. Coverage of $3,000,000 is effective 2026-01-20 and expires 2027-01-20. The purchasing organization requires this certificate before goods receipt.",
  }),
  entity({
    id: "SAP-PO-45000192",
    tenantId: "acme-construction",
    title: "SAP Purchase Order 45000192 — structural steel",
    type: "PO",
    status: "ACTIVE",
    classification: "internal",
    owner: "MM_BUYER",
    counterparty: "Steelworks Ltd",
    effectiveDate: "2026-02-11",
    amountUsd: 154200,
    tags: "purchase-order,steel,sap",
    content:
      "Purchase order 45000192 authorizes Steelworks Ltd to deliver structural steel for Harbor Medical Plaza at a net value of $154,200. Delivery is requested for 2026-02-11. The PO references contract CTR-SAP-19 and requires a matching certificate of insurance.",
  }),
  entity({
    id: "SAP-CTR-19",
    tenantId: "acme-construction",
    title: "SAP Outline Agreement — Steelworks Ltd",
    type: "CTR",
    status: "ACTIVE",
    classification: "restricted",
    owner: "MM_CONTR",
    counterparty: "Steelworks Ltd",
    effectiveDate: "2026-01-05",
    expiryDate: "2026-12-31",
    amountUsd: 900000,
    tags: "contract,steel,sap",
    content:
      "Outline agreement CTR-SAP-19 covers structural steel supply from Steelworks Ltd through 2026-12-31 with a target value of $900,000. Releases are created as purchase orders. Quality certificates must be attached to each goods receipt.",
  }),
  entity({
    id: "SAP-POL-SEC",
    tenantId: "acme-construction",
    title: "SAP GRC — Vendor master data policy",
    type: "POL",
    status: "ACTIVE",
    classification: "internal",
    owner: "GRC_OWNER",
    tags: "policy,vendor,sap",
    content:
      "Vendor master records in SAP may be changed only by the master-data team. Bank account changes require dual control. Certificates of insurance are linked to the vendor business partner before a purchase order is released.",
  }),
  entity({
    id: "SAP-NW-PO-1",
    tenantId: "northwind-ops",
    title: "SAP Purchase Order — cold chain packaging",
    type: "PO",
    status: "ACTIVE",
    classification: "internal",
    owner: "NW_BUYER",
    counterparty: "Polar Freight LLC",
    amountUsd: 22100,
    tags: "purchase-order,northwind,sap",
    content:
      "Northwind Ops purchase order for cold chain packaging from Polar Freight LLC totaling $22,100. This ERP record is isolated to the northwind-ops tenant.",
  }),
];

export class MockODataService {
  private readonly records = new Map<string, ODataDocumentEntity>();

  constructor(seed: ODataDocumentEntity[] = SEED) {
    for (const record of seed) {
      this.records.set(record.DocumentInfoRecord, { ...record });
    }
  }

  serviceDocument(): Record<string, unknown> {
    return {
      "@odata.context": "$metadata",
      value: [
        { name: "DMSDocuments", url: "DMSDocuments" },
        { name: "PurchaseOrders", url: "DMSDocuments" },
      ],
    };
  }

  list(query: ODataQuery = {}): { "@odata.context": string; value: Array<Record<string, unknown>> } {
    let items = [...this.records.values()];
    if (query.$filter) {
      items = items.filter((item) => evaluateFilter(item, query.$filter ?? ""));
    }
    const skip = query.$skip ?? 0;
    const top = query.$top ?? items.length;
    const sliced = items.slice(skip, skip + top).map((item) => project(item, query.$select));
    return {
      "@odata.context": "$metadata#DMSDocuments",
      value: sliced,
    };
  }

  get(id: string): ODataDocumentEntity {
    const record = this.records.get(id);
    if (!record) {
      throw new AdapterError("Document not found", "not_found");
    }
    return { ...record };
  }

  create(record: ODataDocumentEntity): ODataDocumentEntity {
    if (this.records.has(record.DocumentInfoRecord)) {
      throw new AdapterError("Document already exists", "conflict");
    }
    this.records.set(record.DocumentInfoRecord, { ...record });
    return { ...record };
  }

  update(id: string, patch: Partial<ODataDocumentEntity>): ODataDocumentEntity {
    const current = this.get(id);
    const next = { ...current, ...patch };
    this.records.set(id, next);
    return { ...next };
  }
}

export function toDocumentRecord(entity: ODataDocumentEntity): DocumentRecord {
  const type = TYPE_MAP[entity.DocumentType] ?? "policy";
  return {
    id: entity.DocumentInfoRecord,
    tenantId: entity.TenantId,
    title: entity.DocumentDescription,
    type,
    classification: entity.Classification,
    status: mapStatus(entity.DocumentStatus),
    owner: entity.Owner,
    ...(entity.Counterparty ? { counterparty: entity.Counterparty } : {}),
    ...(entity.EffectiveDate ? { effectiveDate: entity.EffectiveDate } : {}),
    ...(entity.ExpiryDate ? { expiryDate: entity.ExpiryDate } : {}),
    ...(entity.AmountUsd !== undefined ? { amountUsd: entity.AmountUsd } : {}),
    tags: entity.Tags.split(",").map((tag) => tag.trim()).filter(Boolean),
    content: entity.Content,
    createdAt: entity.CreatedAt,
    updatedAt: entity.UpdatedAt,
    source: "odata",
  };
}

export function fromDocumentRecord(document: DocumentRecord): ODataDocumentEntity {
  return {
    DocumentInfoRecord: document.id,
    TenantId: document.tenantId,
    DocumentDescription: document.title,
    DocumentType: TYPE_REVERSE[document.type],
    DocumentStatus: document.status.toUpperCase(),
    Classification: document.classification,
    Owner: document.owner,
    ...(document.counterparty ? { Counterparty: document.counterparty } : {}),
    ...(document.effectiveDate ? { EffectiveDate: document.effectiveDate } : {}),
    ...(document.expiryDate ? { ExpiryDate: document.expiryDate } : {}),
    ...(document.amountUsd !== undefined ? { AmountUsd: document.amountUsd } : {}),
    Tags: document.tags.join(","),
    Content: document.content,
    CreatedAt: document.createdAt,
    UpdatedAt: document.updatedAt,
  };
}

function entity(input: {
  id: string;
  tenantId: string;
  title: string;
  type: string;
  status: string;
  classification: Classification;
  owner: string;
  counterparty?: string;
  effectiveDate?: string;
  expiryDate?: string;
  amountUsd?: number;
  tags: string;
  content: string;
}): ODataDocumentEntity {
  return {
    DocumentInfoRecord: input.id,
    TenantId: input.tenantId,
    DocumentDescription: input.title,
    DocumentType: input.type,
    DocumentStatus: input.status,
    Classification: input.classification,
    Owner: input.owner,
    ...(input.counterparty ? { Counterparty: input.counterparty } : {}),
    ...(input.effectiveDate ? { EffectiveDate: input.effectiveDate } : {}),
    ...(input.expiryDate ? { ExpiryDate: input.expiryDate } : {}),
    ...(input.amountUsd !== undefined ? { AmountUsd: input.amountUsd } : {}),
    Tags: input.tags,
    Content: input.content,
    CreatedAt: "2026-01-20T00:00:00.000Z",
    UpdatedAt: "2026-01-20T00:00:00.000Z",
  };
}

function mapStatus(status: string): DocumentRecord["status"] {
  switch (status.toUpperCase()) {
    case "DRAFT":
      return "draft";
    case "SIGNED":
      return "signed";
    case "EXPIRED":
      return "expired";
    default:
      return "active";
  }
}

function evaluateFilter(item: ODataDocumentEntity, filter: string): boolean {
  const clauses = filter.split(/\s+and\s+/i);
  return clauses.every((clause) => evaluateClause(item, clause.trim()));
}

function evaluateClause(item: ODataDocumentEntity, clause: string): boolean {
  const eq = clause.match(/^(\w+)\s+eq\s+'([^']*)'$/i);
  if (eq) {
    const field = eq[1] ?? "";
    const value = eq[2] ?? "";
    return String(readField(item, field) ?? "") === value;
  }

  const contains = clause.match(/^contains\((\w+),\s*'([^']*)'\)$/i);
  if (contains) {
    const field = contains[1] ?? "";
    const value = (contains[2] ?? "").toLowerCase();
    return String(readField(item, field) ?? "")
      .toLowerCase()
      .includes(value);
  }

  return true;
}

function readField(item: ODataDocumentEntity, field: string): unknown {
  return (item as unknown as Record<string, unknown>)[field];
}

function project(item: ODataDocumentEntity, select?: string): Record<string, unknown> {
  if (!select) {
    return { ...item };
  }
  const fields = select.split(",").map((field) => field.trim());
  const projected: Record<string, unknown> = {};
  for (const field of fields) {
    projected[field] = readField(item, field);
  }
  return projected;
}

export function cloneODataDocument(document: DocumentRecord): DocumentRecord {
  return cloneDocument(document);
}
