import { randomInt, randomUUID } from 'node:crypto';
import type { AuthResponse, AuthTokens, UserDto } from '@dressit/shared';
import { sql } from 'kysely';
import type { AppContext } from '../../context.ts';
import { withUser, type Tx } from '../../db/index.ts';
import { AppError, badRequest, conflict, unauthorized } from '../../lib/errors.ts';
import { ACCESS_TTL_SECONDS, REFRESH_TTL_DAYS, hashPassword, isLegacyBcrypt, newRefreshToken, sha256, verifyPassword } from '../../lib/tokens.ts';
import { verifyAppleIdentityToken, type AppleIdentity } from '../../lib/apple-signin.ts';
import { sendMail, mailConfigured } from '../../lib/mail.ts';
import { audit } from '../../lib/audit.ts';

const MAX_FAILED = 8;
const LOCK_MINUTES = 15;
export const CURRENT_TERMS_VERSION = '2026-11';

export async function loadUser(trx: Tx, userId: string): Promise<UserDto> {
  const u = await trx.selectFrom('users').selectAll().where('id', '=', userId).executeTakeFirstOrThrow();
  const providers = await trx.selectFrom('auth_identities').select('provider').where('user_id', '=', userId).execute();
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    locale: u.locale,
    timezone: u.timezone,
    plan: u.plan as UserDto['plan'],
    location:
      u.location_lat !== null && u.location_lon !== null && u.location_name
        ? { name: u.location_name, lat: Number(u.location_lat), lon: Number(u.location_lon), countryCode: u.country_code }
        : null,
    onboardingCompleted: u.onboarding_completed_at !== null,
    createdAt: u.created_at.toISOString(),
    authProviders: [...new Set(providers.map((p) => p.provider).filter((p): p is 'password' | 'apple' => p === 'password' || p === 'apple'))].sort(),
  };
}

async function issueTokens(ctx: AppContext, userId: string, familyId: string, userAgent: string | undefined): Promise<AuthTokens> {
  const refresh = newRefreshToken();
  await ctx.db
    .insertInto('auth_sessions')
    .values({ user_id: userId, refresh_token_hash: refresh.hash, family_id: familyId, user_agent: userAgent?.slice(0, 200) ?? null, expires_at: new Date(Date.now() + REFRESH_TTL_DAYS * 86_400_000) })
    .execute();
  return { accessToken: await ctx.tokens.signAccess(userId), refreshToken: refresh.token, expiresIn: ACCESS_TTL_SECONDS };
}

/** The rows every new DressIt account starts with (terms and privacy accepted when the account is created). */
async function createAccountRows(trx: Tx, userId: string, email: string, displayName: string): Promise<void> {
  await trx.insertInto('users').values({ id: userId, email, display_name: displayName }).execute();
  await trx.insertInto('user_preferences').values({ user_id: userId }).execute();
  await trx.insertInto('style_profiles').values({ user_id: userId }).execute();
  await trx.insertInto('wardrobes').values({ user_id: userId, name: 'Mi armario', is_default: true }).execute();
  await trx.insertInto('wishlists').values({ user_id: userId, name: 'Lista de deseos', is_default: true }).execute();
  await trx
    .insertInto('consents')
    .values([
      { user_id: userId, kind: 'terms', granted: true, version: CURRENT_TERMS_VERSION },
      { user_id: userId, kind: 'privacy', granted: true, version: CURRENT_TERMS_VERSION },
    ])
    .execute();
}

export async function register(ctx: AppContext, input: { email: string; password: string; displayName: string }, userAgent?: string): Promise<AuthResponse> {
  const email = input.email.trim().toLowerCase();
  const exists = await ctx.db.selectFrom('auth_identities').select('id').where('provider', '=', 'password').where('subject', '=', email).executeTakeFirst();
  if (exists) throw conflict('Ya existe una cuenta con ese correo.');
  const passwordHash = await hashPassword(input.password);
  const userId = randomUUID();
  const user = await withUser(ctx.db, userId, async (trx) => {
    await createAccountRows(trx, userId, email, input.displayName.trim());
    await trx.insertInto('auth_identities').values({ user_id: userId, provider: 'password', subject: email, password_hash: passwordHash }).execute();
    await audit(trx, userId, 'user.registered');
    return loadUser(trx, userId);
  });
  return { user, tokens: await issueTokens(ctx, userId, randomUUID(), userAgent) };
}

export async function login(ctx: AppContext, input: { email: string; password: string }, userAgent?: string): Promise<AuthResponse> {
  const email = input.email.trim().toLowerCase();
  const identity = await ctx.db.selectFrom('auth_identities').selectAll().where('provider', '=', 'password').where('subject', '=', email).executeTakeFirst();
  // Same error for unknown email and bad password (no account enumeration); hash anyway to equalise timing.
  if (!identity?.password_hash) {
    await hashPassword(input.password);
    throw unauthorized('Correo o contraseña incorrectos.');
  }
  if (identity.locked_until && identity.locked_until > new Date()) {
    throw new AppError(429, 'account_locked', 'Demasiados intentos fallidos. Inténtalo de nuevo en unos minutos.');
  }
  const ok = await verifyPassword(identity.password_hash, input.password);
  if (!ok) {
    const failed = identity.failed_attempts + 1;
    await ctx.db
      .updateTable('auth_identities')
      .set({ failed_attempts: failed, locked_until: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null })
      .where('id', '=', identity.id)
      .execute();
    throw unauthorized('Correo o contraseña incorrectos.');
  }
  // Accounts imported from Supabase Auth arrive with bcrypt: replaced by argon2id at the first good sign-in.
  const rehash = isLegacyBcrypt(identity.password_hash) ? { password_hash: await hashPassword(input.password) } : {};
  await ctx.db.updateTable('auth_identities').set({ failed_attempts: 0, locked_until: null, ...rehash }).where('id', '=', identity.id).execute();
  const user = await withUser(ctx.db, identity.user_id, async (trx) => {
    await audit(trx, identity.user_id, 'user.login');
    return loadUser(trx, identity.user_id);
  });
  return { user, tokens: await issueTokens(ctx, identity.user_id, randomUUID(), userAgent) };
}

/**
 * Refresh-token rotation with reuse detection: presenting an already-rotated token
 * revokes the whole token family (likely theft).
 */
export async function refresh(ctx: AppContext, refreshToken: string, userAgent?: string): Promise<AuthTokens> {
  const hash = sha256(refreshToken);
  const session = await ctx.db.selectFrom('auth_sessions').selectAll().where('refresh_token_hash', '=', hash).executeTakeFirst();
  if (!session) throw unauthorized();
  if (session.rotated_at || session.revoked_at) {
    await ctx.db.updateTable('auth_sessions').set({ revoked_at: new Date() }).where('family_id', '=', session.family_id).where('revoked_at', 'is', null).execute();
    throw unauthorized('La sesión ya no es válida. Inicia sesión de nuevo.');
  }
  if (session.expires_at < new Date()) throw unauthorized('La sesión ha caducado. Inicia sesión de nuevo.');
  const rotated = await ctx.db
    .updateTable('auth_sessions')
    .set({ rotated_at: new Date() })
    .where('id', '=', session.id)
    .where('rotated_at', 'is', null)
    .returning('id')
    .executeTakeFirst();
  if (!rotated) throw unauthorized();
  return issueTokens(ctx, session.user_id, session.family_id, userAgent);
}

export async function logout(ctx: AppContext, refreshToken: string): Promise<void> {
  const hash = sha256(refreshToken);
  const session = await ctx.db.selectFrom('auth_sessions').select('family_id').where('refresh_token_hash', '=', hash).executeTakeFirst();
  if (session) await ctx.db.updateTable('auth_sessions').set({ revoked_at: new Date() }).where('family_id', '=', session.family_id).execute();
}

export async function verifyUserPassword(ctx: AppContext, userId: string, password: string): Promise<boolean> {
  const identity = await ctx.db.selectFrom('auth_identities').select('password_hash').where('user_id', '=', userId).where('provider', '=', 'password').executeTakeFirst();
  return identity?.password_hash ? verifyPassword(identity.password_hash, password) : false;
}

export async function purgeExpiredSessions(ctx: AppContext): Promise<void> {
  await ctx.db.deleteFrom('auth_sessions').where(sql<boolean>`expires_at < now() - interval '7 days'`).execute();
  await ctx.db.deleteFrom('password_reset_codes').where(sql<boolean>`expires_at < now()`).execute();
}

// --- Sign in with Apple ----------------------------------------------------------------------------------

/**
 * Signs in with an Apple identity token (verified here against Apple's keys, this app's bundle id and the
 * nonce). An Apple id already linked signs in to its account; otherwise a verified email that already has a
 * DressIt password account gets Apple linked to it (Apple only issues verified addresses it controls);
 * otherwise a new account is created, which needs the terms accepted.
 */
export async function appleSignIn(
  ctx: AppContext,
  input: { identityToken: string; rawNonce: string; fullName?: string; acceptTerms?: true },
  userAgent?: string,
  verify: (token: string, nonce: string, clientId: string) => Promise<AppleIdentity> = verifyAppleIdentityToken,
): Promise<AuthResponse> {
  const clientId = ctx.cfg.APPLE_CLIENT_ID;
  if (!clientId) throw new AppError(503, 'apple_unavailable', 'Iniciar sesión con Apple no está disponible en este servidor.');
  const apple = await verify(input.identityToken, input.rawNonce, clientId);
  const linked = await ctx.db.selectFrom('auth_identities').select('user_id').where('provider', '=', 'apple').where('subject', '=', apple.subject).executeTakeFirst();
  let userId = linked?.user_id;
  if (!userId && apple.email && apple.emailVerified) {
    const byEmail = await ctx.db.selectFrom('auth_identities').select('user_id').where('provider', '=', 'password').where('subject', '=', apple.email).executeTakeFirst();
    if (byEmail) {
      userId = byEmail.user_id;
      await withUser(ctx.db, userId, async (trx) => {
        await trx.insertInto('auth_identities').values({ user_id: userId!, provider: 'apple', subject: apple.subject }).execute();
        await audit(trx, userId!, 'auth.apple_linked');
      });
    }
  }
  if (!userId) {
    if (input.acceptTerms !== true) throw new AppError(409, 'terms_required', 'Acepta los términos y la política de privacidad para crear tu cuenta.');
    const newId = randomUUID();
    const email = apple.email || `${newId}@users.dressit.invalid`;
    // users forces RLS (invisible from here): an unverified address that matches a password account is refused.
    const sameEmail = apple.email ? await ctx.db.selectFrom('auth_identities').select('id').where('provider', '=', 'password').where('subject', '=', apple.email).executeTakeFirst() : undefined;
    if (sameEmail) throw conflict('Ya existe una cuenta con ese correo. Inicia sesión con tu contraseña.');
    const displayName = (input.fullName?.trim() || apple.email.split('@')[0] || 'DressIt').slice(0, 80);
    await withUser(ctx.db, newId, async (trx) => {
      await createAccountRows(trx, newId, email, displayName);
      await trx.insertInto('auth_identities').values({ user_id: newId, provider: 'apple', subject: apple.subject }).execute();
      await audit(trx, newId, 'user.registered', undefined, { provider: 'apple' });
    });
    userId = newId;
  }
  const id = userId;
  const user = await withUser(ctx.db, id, async (trx) => {
    await audit(trx, id, 'user.login', undefined, { provider: 'apple' });
    return loadUser(trx, id);
  });
  return { user, tokens: await issueTokens(ctx, id, randomUUID(), userAgent) };
}

// --- Password recovery by email code --------------------------------------------------------------------

const RESET_TTL_MINUTES = 15;
const RESET_MAX_ATTEMPTS = 5;

/**
 * Emails a 6-digit code to a password account. Answers the same whether or not the address has an account
 * (no enumeration); 503 when this server cannot send email.
 */
export async function requestPasswordReset(ctx: AppContext, rawEmail: string, send: typeof sendMail = sendMail): Promise<void> {
  if (!mailConfigured(ctx.cfg)) throw new AppError(503, 'mail_unavailable', 'Ahora mismo no podemos enviar correos. Escríbenos desde Soporte para recuperar tu cuenta.');
  const email = rawEmail.trim().toLowerCase();
  const identity = await ctx.db.selectFrom('auth_identities').select('user_id').where('provider', '=', 'password').where('subject', '=', email).executeTakeFirst();
  if (!identity) return;
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await ctx.db
    .insertInto('password_reset_codes')
    .values({ user_id: identity.user_id, code_hash: sha256(`${identity.user_id}:${code}`), expires_at: new Date(Date.now() + RESET_TTL_MINUTES * 60_000) })
    .onConflict((oc) => oc.column('user_id').doUpdateSet((eb) => ({ code_hash: eb.ref('excluded.code_hash'), expires_at: eb.ref('excluded.expires_at'), attempts: 0, created_at: new Date() })))
    .execute();
  await send(ctx.cfg, {
    to: email,
    subject: 'Tu código para cambiar la contraseña de DressIt',
    text: `Tu código es ${code}.\n\nEscríbelo en DressIt para elegir una contraseña nueva. Caduca en ${RESET_TTL_MINUTES} minutos.\n\nSi no lo has pedido tú, ignora este correo: tu contraseña no cambia.`,
  });
}

/** Checks the code, sets the new password, signs out every other session and signs this device in. */
export async function resetPassword(ctx: AppContext, input: { email: string; code: string; password: string }, userAgent?: string): Promise<AuthResponse> {
  const email = input.email.trim().toLowerCase();
  const wrong = () => badRequest('El código no es correcto o ha caducado. Pide uno nuevo.');
  const identity = await ctx.db.selectFrom('auth_identities').select(['id', 'user_id']).where('provider', '=', 'password').where('subject', '=', email).executeTakeFirst();
  if (!identity) throw wrong();
  const row = await ctx.db.selectFrom('password_reset_codes').selectAll().where('user_id', '=', identity.user_id).executeTakeFirst();
  if (!row || row.expires_at < new Date()) throw wrong();
  if (row.attempts >= RESET_MAX_ATTEMPTS) throw new AppError(429, 'too_many_attempts', 'Demasiados intentos. Pide un código nuevo.');
  if (row.code_hash !== sha256(`${identity.user_id}:${input.code}`)) {
    await ctx.db.updateTable('password_reset_codes').set({ attempts: row.attempts + 1 }).where('user_id', '=', identity.user_id).execute();
    throw wrong();
  }
  const passwordHash = await hashPassword(input.password);
  await ctx.db.transaction().execute(async (trx) => {
    await trx.deleteFrom('password_reset_codes').where('user_id', '=', identity.user_id).execute();
    await trx.updateTable('auth_identities').set({ password_hash: passwordHash, failed_attempts: 0, locked_until: null }).where('id', '=', identity.id).execute();
    await trx.updateTable('auth_sessions').set({ revoked_at: new Date() }).where('user_id', '=', identity.user_id).where('revoked_at', 'is', null).execute();
  });
  const user = await withUser(ctx.db, identity.user_id, async (trx) => {
    await audit(trx, identity.user_id, 'auth.password_reset');
    return loadUser(trx, identity.user_id);
  });
  return { user, tokens: await issueTokens(ctx, identity.user_id, randomUUID(), userAgent) };
}
