#!/usr/bin/env node

const DEFAULT_BASE_URL = process.env.PUBLIC_BASE_URL ?? "http://localhost:8080";

interface Args {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  scope?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    clientId: "demo-admin",
    clientSecret: "demo-admin-secret",
    baseUrl: DEFAULT_BASE_URL,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === "--client-id" && value) {
      args.clientId = value;
      i += 1;
    } else if (flag === "--client-secret" && value) {
      args.clientSecret = value;
      i += 1;
    } else if (flag === "--base-url" && value) {
      args.baseUrl = value.replace(/\/$/, "");
      i += 1;
    } else if (flag === "--scope" && value) {
      args.scope = value;
      i += 1;
    } else if (flag === "--role" && value) {
      const mapped = roleToClient(value);
      args.clientId = mapped.clientId;
      args.clientSecret = mapped.clientSecret;
      i += 1;
    }
  }

  return args;
}

function roleToClient(role: string): { clientId: string; clientSecret: string } {
  switch (role) {
    case "reader":
      return { clientId: "demo-reader", clientSecret: "demo-reader-secret" };
    case "contributor":
      return { clientId: "demo-contributor", clientSecret: "demo-contributor-secret" };
    case "signer":
      return { clientId: "demo-signer", clientSecret: "demo-signer-secret" };
    case "admin":
      return { clientId: "demo-admin", clientSecret: "demo-admin-secret" };
    default:
      throw new Error(`Unknown role ${role}. Use reader, contributor, signer, or admin.`);
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: args.clientId,
    client_secret: args.clientSecret,
    resource: `${args.baseUrl}/mcp`,
  });
  if (args.scope) {
    body.set("scope", args.scope);
  }

  const response = await fetch(`${args.baseUrl}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const payload = (await response.json()) as { access_token?: string; error_description?: string };
  if (!response.ok || !payload.access_token) {
    throw new Error(payload.error_description ?? `Token request failed with HTTP ${response.status}`);
  }
  process.stdout.write(`${payload.access_token}\n`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
