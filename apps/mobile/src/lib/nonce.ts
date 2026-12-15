import * as Crypto from 'expo-crypto';

/**
 * Sign in with Apple: Apple puts `hashed` (SHA-256 hex of `raw`) into the identity token; the DressIt API
 * gets `raw` (POST /v1/auth/apple), hashes it and compares, so an intercepted token cannot be replayed.
 */
export async function appleNonce(): Promise<{ raw: string; hashed: string }> {
  const raw = Array.from(Crypto.getRandomBytes(32), (b) => b.toString(16).padStart(2, '0')).join('');
  const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, raw, { encoding: Crypto.CryptoEncoding.HEX });
  return { raw, hashed };
}
