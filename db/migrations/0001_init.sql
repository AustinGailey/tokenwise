-- Tokenwise initial schema (Supabase / Postgres)
-- Run via supabase db push or psql.

create extension if not exists "pgcrypto";

-- Organizations (one per customer; solo users get an implicit org)
create table orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan text not null default 'free' check (plan in ('free','starter','growth','scale')),
  stripe_customer_id text,
  created_at timestamptz not null default now()
);

create table org_members (
  org_id uuid not null references orgs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','admin','member')),
  primary key (org_id, user_id)
);

create table projects (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  name text not null,
  -- optimization config
  l1_enabled boolean not null default false,
  l1_ttl_seconds int not null default 3600,
  prompt_cache_enabled boolean not null default true,
  created_at timestamptz not null default now()
);

-- Tokenwise API keys (twk_...). Hash only; plaintext shown once at creation.
create table api_keys (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  key_hash text not null unique,        -- sha256 of full key
  key_prefix text not null,             -- first 12 chars for display
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

-- Provider keys (BYOK), encrypted with app-level key before insert.
create table provider_keys (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  provider text not null check (provider in ('openai','anthropic')),
  encrypted_key text not null,
  created_at timestamptz not null default now(),
  unique (project_id, provider)
);

-- The verified-savings ledger: one row per proxied request.
-- High-volume: partition by month when needed; move to ClickHouse/Tinybird at scale.
create table ledger_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  api_key_id uuid references api_keys(id) on delete set null,
  ts timestamptz not null default now(),
  provider text not null,
  model text not null,
  status int not null,
  latency_ms int not null default 0,
  paid_usd numeric(14,8) not null,
  would_have_paid_usd numeric(14,8) not null,
  saved_usd numeric(14,8) not null,
  levers text[] not null default '{}',
  input_tokens bigint not null default 0,
  cached_input_tokens bigint not null default 0,
  cache_write_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  tag text
);

create index ledger_events_project_ts on ledger_events (project_id, ts desc);
create index ledger_events_tag on ledger_events (project_id, tag) where tag is not null;

-- Budgets & alerts
create table budgets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  monthly_limit_usd numeric(12,2) not null,
  alert_thresholds int[] not null default '{50,80,100}', -- percent
  slack_webhook_url text,
  alert_email text,
  created_at timestamptz not null default now()
);

create table alert_log (
  id uuid primary key default gen_random_uuid(),
  budget_id uuid not null references budgets(id) on delete cascade,
  threshold int not null,
  month text not null, -- YYYY-MM
  fired_at timestamptz not null default now(),
  unique (budget_id, threshold, month)
);

-- Daily rollups (materialized by cron) keep dashboard queries cheap.
create table daily_rollups (
  project_id uuid not null references projects(id) on delete cascade,
  day date not null,
  provider text not null,
  model text not null,
  requests bigint not null default 0,
  paid_usd numeric(14,6) not null default 0,
  saved_usd numeric(14,6) not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  primary key (project_id, day, provider, model)
);

-- RLS
alter table orgs enable row level security;
alter table org_members enable row level security;
alter table projects enable row level security;
alter table api_keys enable row level security;
alter table provider_keys enable row level security;
alter table ledger_events enable row level security;
alter table budgets enable row level security;
alter table daily_rollups enable row level security;

create policy org_read on orgs for select
  using (id in (select org_id from org_members where user_id = auth.uid()));
create policy member_read on org_members for select
  using (user_id = auth.uid()
         or org_id in (select org_id from org_members where user_id = auth.uid()));
create policy project_rw on projects for all
  using (org_id in (select org_id from org_members where user_id = auth.uid()));
create policy api_keys_rw on api_keys for all
  using (project_id in (select p.id from projects p
         join org_members m on m.org_id = p.org_id where m.user_id = auth.uid()));
create policy provider_keys_rw on provider_keys for all
  using (project_id in (select p.id from projects p
         join org_members m on m.org_id = p.org_id where m.user_id = auth.uid()));
create policy ledger_read on ledger_events for select
  using (project_id in (select p.id from projects p
         join org_members m on m.org_id = p.org_id where m.user_id = auth.uid()));
create policy budgets_rw on budgets for all
  using (project_id in (select p.id from projects p
         join org_members m on m.org_id = p.org_id where m.user_id = auth.uid()));
create policy rollups_read on daily_rollups for select
  using (project_id in (select p.id from projects p
         join org_members m on m.org_id = p.org_id where m.user_id = auth.uid()));

-- Ingest (proxy -> web API route -> here) uses the service-role key and bypasses RLS.
