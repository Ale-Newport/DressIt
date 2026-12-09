/**
 * Creates every DressIt account in Supabase Auth with the SAME id, email and password (docs/cloud.md,
 * "Migración"). Supabase Auth accepts the API's argon2id hashes as they are, so nobody has to reset a
 * password; the email counts as confirmed (it was the account's sign-in already).
 *
 *   SOURCE_DB_URL=postgres://localhost:5432/dressit SUPABASE_URL=https://<project>.supabase.co \
 *   SUPABASE_SECRET_KEY=sb_secret_… node scripts/cloud-migrate-auth.ts            # dry run: lists, changes nothing
 *   … node scripts/cloud-migrate-auth.ts --apply                                   # creates the accounts
 *
 * Safe to run again: an account that already exists with the same id and email is left as it is. The
 * report (stdout) has ids and outcomes only: no email, no hash. The secret key comes from the environment
 * and is never written anywhere.
 */
import pg from 'pg';

const apply = process.argv.includes('--apply');
const source = process.env.SOURCE_DB_URL ?? 'postgres://localhost:5432/dressit';
const base = process.env.SUPABASE_URL?.replace(/\/+$/, '');
const key = process.env.SUPABASE_SECRET_KEY;
if (!base || !key) {
  console.error('Faltan SUPABASE_URL y SUPABASE_SECRET_KEY');
  process.exit(1);
}
const headers = { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' };

interface Account {
  id: string;
  email: string;
  display_name: string;
  password_hash: string | null;
  created_at: Date;
}

const db = new pg.Client({ connectionString: source });
await db.connect();
// Every account and its password identity (read as the database owner: no user scope).
await db.query('set row_security = off');
const { rows } = await db.query<Account>(`
  select u.id, u.email::text as email, u.display_name, i.password_hash, u.created_at
  from users u left join auth_identities i on i.user_id = u.id and i.provider = 'password'
  order by u.created_at`);
await db.end();

async function existing(id: string): Promise<{ email: string } | null> {
  const r = await fetch(`${base}/auth/v1/admin/users/${id}`, { headers, signal: AbortSignal.timeout(15_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GET ${r.status}`);
  return (await r.json()) as { email: string };
}

const outcome: Record<string, number> = {};
let failed = 0;
for (const a of rows) {
  let result: string;
  try {
    const there = await existing(a.id);
    if (there) {
      result = there.email?.toLowerCase() === a.email.toLowerCase() ? 'already-there' : 'CONFLICT-different-email';
    } else if (!apply) {
      result = a.password_hash ? 'would-create' : 'would-create-without-password';
    } else {
      const r = await fetch(`${base}/auth/v1/admin/users`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          id: a.id,
          email: a.email,
          email_confirm: true,
          ...(a.password_hash ? { password_hash: a.password_hash } : {}),
          user_metadata: { display_name: a.display_name },
        }),
      });
      result = r.ok ? 'created' : `ERROR-${r.status}`;
      if (!r.ok) console.error(a.id, r.status, (await r.text()).slice(0, 200).replaceAll(a.email, '<email>'));
    }
  } catch (e) {
    result = `ERROR-${(e as Error).message}`;
  }
  if (result.startsWith('ERROR') || result.startsWith('CONFLICT')) failed++;
  outcome[result] = (outcome[result] ?? 0) + 1;
  console.log(`${a.id}\t${result}`);
}
console.log(`\n${rows.length} cuentas${apply ? '' : ' (simulación: no se ha creado nada)'}:`, outcome);
if (failed) process.exit(1);
