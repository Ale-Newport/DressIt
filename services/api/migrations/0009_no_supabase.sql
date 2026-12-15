-- Supabase is gone (no accounts ever came from it): passwords are argon2id only.
comment on column auth_identities.password_hash is 'argon2id';
