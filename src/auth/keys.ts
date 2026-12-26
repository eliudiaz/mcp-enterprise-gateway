import { exportJWK, exportPKCS8, exportSPKI, generateKeyPair, importPKCS8, importSPKI } from "jose";
import type { JWK } from "jose";

export interface SigningKeys {
  kid: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicJwk: JWK;
}

export async function loadOrCreateSigningKeys(options: {
  privateKeyPem?: string;
  publicKeyPem?: string;
}): Promise<SigningKeys> {
  const kid = "mcp-enterprise-gateway-1";

  if (options.privateKeyPem && options.publicKeyPem) {
    const privateKey = await importPKCS8(options.privateKeyPem, "RS256");
    const publicKey = await importSPKI(options.publicKeyPem, "RS256");
    const publicJwk = await exportJWK(publicKey);
    return {
      kid,
      privateKey,
      publicKey,
      publicJwk: { ...publicJwk, kid, alg: "RS256", use: "sig" },
    };
  }

  const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
  const publicJwk = await exportJWK(publicKey);
  return {
    kid,
    privateKey,
    publicKey,
    publicJwk: { ...publicJwk, kid, alg: "RS256", use: "sig" },
  };
}

export async function exportPemPair(keys: SigningKeys): Promise<{ privateKeyPem: string; publicKeyPem: string }> {
  return {
    privateKeyPem: await exportPKCS8(keys.privateKey),
    publicKeyPem: await exportSPKI(keys.publicKey),
  };
}
