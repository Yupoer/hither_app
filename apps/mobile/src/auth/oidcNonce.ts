import * as Crypto from 'expo-crypto';

declare const nonceKind: unique symbol;

export type RawNonce = string & { readonly [nonceKind]: 'raw' };
export type HashedNonce = string & { readonly [nonceKind]: 'hashed' };
export type OidcNonce = { raw: RawNonce; hashed: HashedNonce };

export async function createOidcNonce(): Promise<OidcNonce> {
  const raw = Crypto.randomUUID();
  const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, raw);
  return { raw: raw as RawNonce, hashed: hashed as HashedNonce };
}
