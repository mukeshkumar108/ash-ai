import 'server-only';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { mayCreateAccount } from '@/lib/access';
import { createUser, getUser } from '@/lib/db/queries';
import { generateUUID } from '@/lib/utils';

/**
 * Google and Apple sign-in for the mobile app. Clerk proves who the person is; the account stays Sophie's own "User" row,
 * found by the verified email, so their conversations and memory are the ones they already had.
 */
// The issuer is public (it is encoded in the app's publishable key). Set CLERK_ISSUER to move to a production instance.
const issuer = () => process.env.CLERK_ISSUER || 'https://moral-bedbug-10.clerk.accounts.dev';

let keys: ReturnType<typeof createRemoteJWKSet> | undefined;

export async function verifiedClerkEmail(token: string): Promise<string | null> {
  try {
    keys ??= createRemoteJWKSet(new URL(`${issuer()}/.well-known/jwks.json`));
    const { payload } = await jwtVerify(token, keys, { issuer: issuer(), algorithms: ['RS256'], clockTolerance: 5 });
    // `email` and `email_verified` are session token claims configured on the Clerk instance.
    const verified = payload.email_verified === true || payload.email_verified === 'true';
    return verified && typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function userForClerkToken(token: string) {
  const email = await verifiedClerkEmail(token);
  if (!email) return null;
  let [user] = await getUser(email);
  if (!user) {
    if (!mayCreateAccount(email)) return null;
    await createUser(email, generateUUID());
    [user] = await getUser(email);
  }
  return user ?? null;
}
