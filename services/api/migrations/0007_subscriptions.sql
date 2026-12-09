-- DressIt Premium (docs/suscripciones.md): the subscription state RevenueCat reports through its webhook,
-- the only source the API trusts. users.plan is kept in step with it for the endpoints that read the plan.
create table subscriptions (
  user_id uuid primary key references users(id) on delete cascade,
  entitlement text not null default 'premium',
  product_id text,
  store text,
  environment text not null default 'PRODUCTION' check (environment in ('PRODUCTION', 'SANDBOX')),
  active boolean not null default false,
  expires_at timestamptz,
  will_renew boolean,
  updated_at timestamptz not null default now()
);

alter table subscriptions enable row level security;
alter table subscriptions force row level security;
create policy subscriptions_owner on subscriptions using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());
-- The API role only reads; apply_subscription() below (the webhook) is the only writer.
grant select on subscriptions to dressit_app;

-- Webhook deliveries already applied: RevenueCat retries (up to 5 times), each event is applied once.
create table billing_events (
  id text primary key,
  user_id uuid,
  type text not null,
  received_at timestamptz not null default now()
);
-- Not user data: no RLS, written by the webhook only.
grant select, insert on billing_events to dressit_app;

-- The webhook is not a user's request: a SECURITY DEFINER function applies RevenueCat's state to the
-- subscriber's rows without opening the user's RLS scope to the API role.
create or replace function apply_subscription(
  p_user_id uuid, p_active boolean, p_expires_at timestamptz, p_will_renew boolean,
  p_product_id text, p_store text, p_environment text
) returns void
language plpgsql security definer set search_path = public as $$
begin
  -- users and subscriptions force RLS even for their owner: act inside this user's scope.
  perform set_config('app.user_id', p_user_id::text, true);
  if not exists (select 1 from users where id = p_user_id) then
    return; -- an App Store purchase from someone without a DressIt account: nothing to unlock
  end if;
  insert into subscriptions (user_id, active, expires_at, will_renew, product_id, store, environment, updated_at)
  values (p_user_id, p_active, p_expires_at, p_will_renew, p_product_id, p_store, p_environment, now())
  on conflict (user_id) do update set
    active = excluded.active, expires_at = excluded.expires_at, will_renew = excluded.will_renew,
    product_id = excluded.product_id, store = excluded.store, environment = excluded.environment, updated_at = now();
  update users set plan = case when p_active then 'premium' else 'free' end where id = p_user_id;
end $$;
revoke all on function apply_subscription(uuid, boolean, timestamptz, boolean, text, text, text) from public;
grant execute on function apply_subscription(uuid, boolean, timestamptz, boolean, text, text, text) to dressit_app;

-- Supabase exposes the public schema through its Data API to the `anon` and `authenticated` roles. DressIt's
-- app never uses it (every query goes through the API with RLS by app_current_user_id()), so those roles get
-- nothing here, now or for tables created later. Locally these roles do not exist and this is skipped.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon, authenticated';
    execute 'revoke all on all sequences in schema public from anon, authenticated';
    execute 'revoke all on all functions in schema public from anon, authenticated';
    execute 'alter default privileges in schema public revoke all on tables from anon, authenticated';
    execute 'alter default privileges in schema public revoke all on sequences from anon, authenticated';
    execute 'alter default privileges in schema public revoke all on functions from anon, authenticated';
  end if;
end $$;
