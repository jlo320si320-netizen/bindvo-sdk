// Node 18 may not expose Web Crypto globally. Edge runtimes use the first branch.
export async function webCrypto(): Promise<Crypto> {
  if (globalThis.crypto?.subtle) return globalThis.crypto;
  const moduleName = "node:crypto";
  return (await import(moduleName)).webcrypto;
}

export interface SignatureOptions {
  payload: string | Uint8Array | ArrayBuffer;
  signatureHeader: string | null;
  secret: string;
  previousSecret?: string;
  toleranceSeconds?: number;
}

export async function verifyWebhookSignature({
  payload, signatureHeader, secret, previousSecret, toleranceSeconds = 300,
}: SignatureOptions): Promise<boolean> {
  if (!secret || !signatureHeader || !/^t=\d+(,v1=[a-f0-9]{64})+$/.test(signatureHeader)) return false;
  const [time, ...values] = signatureHeader.split(",");
  const timestamp = Number(time.slice(2));
  if (!Number.isSafeInteger(timestamp) || !Number.isFinite(toleranceSeconds) ||
      Math.abs(Math.floor(Date.now() / 1000) - timestamp) > toleranceSeconds) return false;

  const encoder = new TextEncoder();
  const prefix = encoder.encode(timestamp + ".");
  const bytes = typeof payload === "string" ? encoder.encode(payload) : new Uint8Array(payload);
  const input = new Uint8Array(prefix.length + bytes.length);
  input.set(prefix);
  input.set(bytes, prefix.length);
  const signatures = values.map(value => Uint8Array.from(value.slice(3).match(/../g)!, pair => parseInt(pair, 16)));
  const { subtle } = await webCrypto();
  // Delegate constant-time MAC comparison to Web Crypto and check every pair.
  const matches = await Promise.all([secret, previousSecret].map(async value => {
    if (!value) return false;
    const key = await subtle.importKey("raw", encoder.encode(value), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const results = await Promise.all(signatures.map(mac => subtle.verify("HMAC", key, mac, input)));
    return results.includes(true);
  }));
  return matches.includes(true);
}
