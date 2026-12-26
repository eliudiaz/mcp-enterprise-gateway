export type AuditDecision = "allow" | "deny" | "rate_limited" | "unauthenticated" | "error";

export interface AuditEvent {
  event: "mcp.tool.invocation";
  timestamp: string;
  requestId: string;
  tenantId?: string;
  subject?: string;
  clientId?: string;
  tool: string;
  decision: AuditDecision;
  reason?: string;
  durationMs: number;
  outcome: "success" | "failure";
  argKeys: string[];
}

export interface AuditSink {
  write(event: AuditEvent): void;
}

export class JsonStdoutAuditSink implements AuditSink {
  write(event: AuditEvent): void {
    process.stdout.write(`${JSON.stringify(event)}\n`);
  }
}

export class MemoryAuditSink implements AuditSink {
  readonly events: AuditEvent[] = [];

  write(event: AuditEvent): void {
    this.events.push(event);
  }
}

export class AuditLogger {
  constructor(private readonly sink: AuditSink) {}

  emit(event: Omit<AuditEvent, "event" | "timestamp">): AuditEvent {
    const full: AuditEvent = {
      event: "mcp.tool.invocation",
      timestamp: new Date().toISOString(),
      ...event,
    };
    this.sink.write(full);
    return full;
  }
}

export function redactArgKeys(args: unknown): string[] {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return [];
  }
  return Object.keys(args as Record<string, unknown>).sort();
}
