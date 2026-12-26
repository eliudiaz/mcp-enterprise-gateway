import { z } from "zod";
import type { AdapterKind } from "./types.js";

const adapterSchema = z.enum(["demo-dms", "odata"]);

const envSchema = z.object({
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().default(8080),
  PUBLIC_BASE_URL: z.string().url().optional(),
  ADAPTER: adapterSchema.default("demo-dms"),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
  TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  JWT_PRIVATE_KEY_PEM: z.string().optional(),
  JWT_PUBLIC_KEY_PEM: z.string().optional(),
});

export interface AppConfig {
  host: string;
  port: number;
  publicBaseUrl: string;
  adapter: AdapterKind;
  rateLimitWindowMs: number;
  rateLimitMax: number;
  tokenTtlSeconds: number;
  logLevel: "debug" | "info" | "warn" | "error";
  jwtPrivateKeyPem?: string;
  jwtPublicKeyPem?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  const publicBaseUrl = parsed.PUBLIC_BASE_URL ?? `http://localhost:${parsed.PORT}`;
  return {
    host: parsed.HOST,
    port: parsed.PORT,
    publicBaseUrl: publicBaseUrl.replace(/\/$/, ""),
    adapter: parsed.ADAPTER,
    rateLimitWindowMs: parsed.RATE_LIMIT_WINDOW_MS,
    rateLimitMax: parsed.RATE_LIMIT_MAX,
    tokenTtlSeconds: parsed.TOKEN_TTL_SECONDS,
    logLevel: parsed.LOG_LEVEL,
    ...(parsed.JWT_PRIVATE_KEY_PEM ? { jwtPrivateKeyPem: parsed.JWT_PRIVATE_KEY_PEM } : {}),
    ...(parsed.JWT_PUBLIC_KEY_PEM ? { jwtPublicKeyPem: parsed.JWT_PUBLIC_KEY_PEM } : {}),
  };
}

export function resourceUrl(config: AppConfig): string {
  return `${config.publicBaseUrl}/mcp`;
}

export function issuerUrl(config: AppConfig): string {
  return config.publicBaseUrl;
}
