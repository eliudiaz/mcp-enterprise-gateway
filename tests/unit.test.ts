import { describe, expect, it } from "vitest";
import { authorizeTool } from "../src/auth/rbac.js";
import { SlidingWindowRateLimiter } from "../src/security/rate-limit.js";
import { summarizeDocumentText } from "../src/summarize/extractive.js";
import { DemoDmsAdapter } from "../src/adapters/demo-dms/adapter.js";
import type { Principal } from "../src/types.js";

const reader: Principal = {
  subject: "alice@acme-construction.example",
  tenantId: "acme-construction",
  clientId: "demo-reader",
  roles: ["reader"],
  scopes: ["mcp:tools", "documents:read"],
  tokenId: "t1",
};

describe("unit coverage", () => {
  it("maps RBAC rules for write and sign tools", () => {
    expect(authorizeTool("search_documents", ["reader"], ["documents:read"]).allowed).toBe(true);
    expect(authorizeTool("upload_document", ["reader"], ["documents:read"]).allowed).toBe(false);
    expect(authorizeTool("sign_document", ["contributor"], ["documents:read", "documents:write"]).allowed).toBe(false);
    expect(authorizeTool("sign_document", ["signer"], ["documents:read", "documents:sign"]).allowed).toBe(true);
  });

  it("enforces a sliding window", () => {
    const limiter = new SlidingWindowRateLimiter(1_000, 2);
    expect(limiter.consume("a", 0).allowed).toBe(true);
    expect(limiter.consume("a", 10).allowed).toBe(true);
    expect(limiter.consume("a", 20).allowed).toBe(false);
    expect(limiter.consume("a", 1_021).allowed).toBe(true);
  });

  it("summarizes deterministically without an external model", () => {
    const first = summarizeDocumentText(
      "COI-1",
      "Certificate of Insurance",
      "Acme Electrical LLC holds coverage of $2,000,000. The policy expires 2027-01-15. Additional insured status applies.",
      2,
    );
    const second = summarizeDocumentText(
      "COI-1",
      "Certificate of Insurance",
      "Acme Electrical LLC holds coverage of $2,000,000. The policy expires 2027-01-15. Additional insured status applies.",
      2,
    );
    expect(first).toEqual(second);
    expect(first.keyFacts.amounts).toContain("$2,000,000");
  });

  it("keeps demo DMS reads inside the caller tenant", async () => {
    const adapter = new DemoDmsAdapter();
    const document = await adapter.readDocument(reader, "POL-SAF-014");
    expect(document.tenantId).toBe("acme-construction");
    await expect(adapter.readDocument(reader, "NW-COI-1001")).rejects.toThrow(/not found/i);
  });
});
