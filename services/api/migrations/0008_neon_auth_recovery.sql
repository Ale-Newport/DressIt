-- DressIt 0.3: Postgres on Neon, accounts in the API again (Supabase Auth dropped, docs/neon.md).
--
-- Password recovery by email code: one live code per account, stored as a SHA-256 hash, valid 15 minutes,
-- at most 5 attempts. Like auth_sessions, not user-scoped (the user is not signed in when it is used).
create table password_reset_codes (
  user_id uuid primary key references users(id) on delete cascade,
  code_hash text not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
grant select, insert, update, delete on password_reset_codes to dressit_app;

-- Accounts brought over from Supabase Auth keep its bcrypt hash until their first sign-in, when the API
-- verifies it and stores argon2id instead (password_hash is text: nothing to change in the table).
comment on column auth_identities.password_hash is 'argon2id; bcrypt ($2a$/$2b$) only for accounts imported from Supabase Auth, replaced at their next sign-in';
