-- Esquema mínimo anterior a drizzle/0000 para ejecutar las migraciones reales en un Postgres temporal.
create role anon; create role authenticated; create role service_role;
create schema auth; create schema cron; create schema net; create schema extensions;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, email_confirmed_at timestamptz, created_at timestamptz default now(), deleted_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create table cron.job (jobid serial, jobname text unique);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job(jobname) values (n) on conflict do nothing; select 1::bigint $$;
create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname = n; select true $$;
create function net.http_post(url text, headers jsonb, body jsonb) returns bigint language sql as $$ select 1::bigint $$;
create table public.products (id uuid primary key default gen_random_uuid(), name text, slug text unique, product_type text);
create table public.bundle_items (bundle_product_id uuid references public.products(id), included_product_id uuid references public.products(id));
create table public.purchases (
  id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id), product_id uuid not null references public.products(id),
  provider text, provider_payment_id text, amount numeric, currency text default 'EUR', status text not null default 'pending'
    constraint purchases_status_check check (status in ('pending','paid','failed','refunded','cancelled')),
  purchased_at timestamptz not null default now(), total_amount numeric, buyer_currency text, email text);
create unique index purchases_provider_payment_id_unique on public.purchases(provider_payment_id) where provider_payment_id is not null;
create table public.entitlements (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), product_id uuid not null references public.products(id),
  source_purchase_id uuid references public.purchases(id), access_type text not null default 'lifetime', active boolean not null default true,
  expires_at timestamptz, created_at timestamptz not null default now());
