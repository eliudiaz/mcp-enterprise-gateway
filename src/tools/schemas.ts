import { z } from "zod";
import { CLASSIFICATIONS, DOCUMENT_TYPES } from "../types.js";

export const searchDocumentsInput = z.object({
  query: z.string().max(200).describe("Free-text query across title, tags, counterparty, and content"),
  type: z.enum(DOCUMENT_TYPES).optional().describe("Optional document type filter"),
  limit: z.number().int().min(1).max(25).default(10).describe("Maximum number of hits to return"),
});

export const searchDocumentsOutput = z.object({
  hits: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      type: z.enum(DOCUMENT_TYPES),
      classification: z.enum(CLASSIFICATIONS),
      status: z.enum(["draft", "active", "signed", "expired"]),
      owner: z.string(),
      counterparty: z.string().optional(),
      expiryDate: z.string().optional(),
      tags: z.array(z.string()),
      snippet: z.string(),
      source: z.enum(["demo-dms", "odata"]),
    }),
  ),
  count: z.number().int(),
});

export const readDocumentInput = z.object({
  documentId: z.string().min(1).max(80).describe("Document identifier, for example COI-2026-0142"),
});

export const readDocumentOutput = z.object({
  id: z.string(),
  tenantId: z.string(),
  title: z.string(),
  type: z.enum(DOCUMENT_TYPES),
  classification: z.enum(CLASSIFICATIONS),
  status: z.enum(["draft", "active", "signed", "expired"]),
  owner: z.string(),
  counterparty: z.string().optional(),
  effectiveDate: z.string().optional(),
  expiryDate: z.string().optional(),
  amountUsd: z.number().optional(),
  tags: z.array(z.string()),
  content: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  source: z.enum(["demo-dms", "odata"]),
});

export const uploadDocumentInput = z.object({
  title: z.string().min(3).max(160),
  type: z.enum(DOCUMENT_TYPES),
  classification: z.enum(CLASSIFICATIONS).default("internal"),
  content: z.string().min(10).max(20_000),
  tags: z.array(z.string().min(1).max(40)).max(12).optional(),
  counterparty: z.string().min(2).max(120).optional(),
});

export const listPermissionsInput = z.object({
  documentId: z.string().min(1).max(80),
});

export const listPermissionsOutput = z.object({
  documentId: z.string(),
  grants: z.array(
    z.object({
      principal: z.string(),
      principalType: z.enum(["user", "role", "group"]),
      actions: z.array(z.enum(["read", "write", "sign", "admin"])),
    }),
  ),
});

export const signDocumentInput = z.object({
  documentId: z.string().min(1).max(80),
  intent: z.string().min(3).max(200).describe("Business intent, for example 'approved for site mobilization'"),
  comment: z.string().max(500).optional(),
});

export const signDocumentOutput = z.object({
  documentId: z.string(),
  signer: z.string(),
  intent: z.string(),
  comment: z.string().optional(),
  contentHash: z.string(),
  signedAt: z.string(),
});

export const summarizeDocumentInput = z.object({
  documentId: z.string().min(1).max(80),
  maxSentences: z.number().int().min(1).max(6).default(3),
});

export const summarizeDocumentOutput = z.object({
  documentId: z.string(),
  title: z.string(),
  sentenceCount: z.number().int(),
  summary: z.string(),
  keyFacts: z.object({
    parties: z.array(z.string()),
    dates: z.array(z.string()),
    amounts: z.array(z.string()),
  }),
  method: z.literal("extractive-tf"),
});
