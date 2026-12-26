import type { AppConfig } from "../config.js";
import { loadConfig } from "../config.js";
import { LocalTokenIssuer } from "../auth/issuer.js";
import { loadOrCreateSigningKeys, type SigningKeys } from "../auth/keys.js";
import { JwtTokenVerifier } from "../auth/verifier.js";
import { createAdapter, type AdapterBundle } from "../adapters/factory.js";
import { AuditLogger, JsonStdoutAuditSink, type AuditSink } from "../logging/audit.js";
import { SlidingWindowRateLimiter } from "../security/rate-limit.js";
import type { EnterpriseAdapter } from "../types.js";

export interface GatewayRuntime {
  config: AppConfig;
  keys: SigningKeys;
  issuer: LocalTokenIssuer;
  verifier: JwtTokenVerifier;
  adapter: EnterpriseAdapter;
  adapterBundle: AdapterBundle;
  rateLimiter: SlidingWindowRateLimiter;
  audit: AuditLogger;
}

export async function createRuntime(
  overrides: Partial<AppConfig> = {},
  options: { auditSink?: AuditSink } = {},
): Promise<GatewayRuntime> {
  const config: AppConfig = { ...loadConfig(), ...overrides };
  const keys = await loadOrCreateSigningKeys({
    ...(config.jwtPrivateKeyPem ? { privateKeyPem: config.jwtPrivateKeyPem } : {}),
    ...(config.jwtPublicKeyPem ? { publicKeyPem: config.jwtPublicKeyPem } : {}),
  });
  const adapterBundle = createAdapter(config.adapter);
  return {
    config,
    keys,
    issuer: new LocalTokenIssuer(config, keys),
    verifier: new JwtTokenVerifier(config, keys),
    adapter: adapterBundle.adapter,
    adapterBundle,
    rateLimiter: new SlidingWindowRateLimiter(config.rateLimitWindowMs, config.rateLimitMax),
    audit: new AuditLogger(options.auditSink ?? new JsonStdoutAuditSink()),
  };
}
