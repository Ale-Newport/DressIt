/** Sign in with Apple: Apple signs the SHA-256 (hex) of the nonce, Supabase gets the raw nonce to compare. */
jest.mock('expo-crypto', () => {
  const { createHash } = require('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    CryptoEncoding: { HEX: 'hex' },
    getRandomBytes: jest.fn((n: number) => Uint8Array.from({ length: n }, (_, i) => i)),
    digestStringAsync: jest.fn(async (alg: string, data: string, opts?: { encoding?: string }) => {
      if (alg !== 'SHA-256' || opts?.encoding !== 'hex') throw new Error('expected SHA-256 hex');
      return createHash('sha256').update(data).digest('hex');
    }),
  };
});

import { appleNonce } from '@/lib/nonce';

describe('appleNonce', () => {
  it('makes a 32-byte random nonce and its SHA-256 in hex', async () => {
    const { raw, hashed } = await appleNonce();
    expect(raw).toBe('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
    expect(hashed).toBe('6c86c6aac5fb24bcf5d9939cb7d7d5645ce39418f449e03b262dd4fa14b4b92b');
  });
});
