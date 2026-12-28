-- ====================================================================
-- LUMEN - PERSONAL FINANCIAL CONTROLLER
-- DATABASE SCHEMA MIGRATION SCRIPT (POSTGRESQL / SUPABASE)
-- Synchronized with production schema, RLS, RBAC RPCs, Realtime & Indexes
-- ====================================================================

-- Enable UUID Extension
create extension if not exists "uuid-ossp";

-- ====================================================================
-- 1. TABLES
-- ====================================================================

-- 1.1 Accounts Table
create table if not exists public.accounts (
    id text primary key,
    name text not null,
    initial_balance numeric not null default 0,
    is_active boolean not null default true,
    allowed_emails text[] default '{}'::text[],
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    created_by_user text,
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade
);

-- 1.2 Categories Table
create table if not exists public.categories (
    id text primary key,
    name text not null,
    type text not null check (type in ('income', 'expense')),
    is_active boolean not null default true,
    created_by_user text,
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade
);

-- 1.3 Batches Table
create table if not exists public.batches (
    id text primary key,
    filename text not null,
    imported_at timestamptz not null default now(),
    status text not null,
    transaction_ids text[] not null default '{}',
    created_by_user text,
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade
);

-- 1.4 Transactions Table (Append-Only Versioned Ledger)
create table if not exists public.transactions (
    id text not null,
    version integer not null default 1,
    account_id text not null,
    category_id text not null,
    description text not null,
    amount numeric not null,
    date text not null, -- Format YYYY-MM-DD
    status text not null check (status in ('planned', 'confirmed')),
    is_active boolean not null default true,
    is_deleted boolean not null default false,
    parent_id text,
    import_batch_id text,
    replaced_by_version integer,
    member text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    created_by_user text,
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    primary key (id, version)
);

-- 1.5 Settings Table
create table if not exists public.settings (
    key text primary key,
    value jsonb not null,
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade
);

-- 1.6 Scenarios Table
create table if not exists public.scenarios (
    id text primary key,
    name text not null,
    description text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    archived_at timestamptz,
    created_by_user text,
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade
);

-- 1.7 Scenario Items Table
create table if not exists public.scenario_items (
    id text primary key,
    scenario_id text not null references public.scenarios(id) on delete cascade,
    type text not null check (type in ('expense', 'income')),
    amount numeric not null check (amount > 0),
    description text not null,
    date text not null, -- Format YYYY-MM-DD
    category_id text,
    account_id text,
    member text,
    status text not null default 'draft' check (status in ('draft', 'materialized')),
    materialized_transaction_id text,
    valor_orcado numeric,
    data_orcada text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    created_by_user text,
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade
);

-- ====================================================================
-- 2. PRIVATE RBAC HELPER (NON-EXPOSED SCHEMA)
-- ====================================================================

create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon;
grant usage on schema private to authenticated;

create or replace function private.current_user_role()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_roles jsonb;
  v_role text;
begin
  if auth.uid() is null then
    return 'anon';
  end if;

  v_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  if v_email = '' then
    return 'viewer';
  end if;

  if v_email in ('neto_gurgel@hotmail.com', 'alcides@lumen.com.br') then
    return 'admin';
  end if;

  select value into v_roles
  from public.settings
  where key = 'user_roles'
  limit 1;

  if v_roles is not null and jsonb_typeof(v_roles) = 'object' then
    v_role := lower(trim(coalesce(v_roles ->> v_email, '')));
    if v_role in ('admin', 'editor', 'viewer') then
      return v_role;
    end if;
  end if;

  if v_email = 'paula@lumen.com.br' then
    return 'editor';
  end if;

  return 'viewer';
end;
$$;

revoke all on function private.current_user_role() from public;
revoke all on function private.current_user_role() from anon;
grant execute on function private.current_user_role() to authenticated;

-- ====================================================================
-- 3. RPC FUNCTIONS
-- ====================================================================

create or replace function public.get_users_list()
returns table(id uuid, email text, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or private.current_user_role() <> 'admin' then
    raise exception 'Permissão negada: apenas administradores podem listar usuários.'
      using errcode = '42501';
  end if;

  return query
  select
    u.id,
    u.email::text,
    u.created_at,
    u.last_sign_in_at
  from auth.users u
  order by u.created_at desc;
end;
$$;

revoke all on function public.get_users_list() from public;
revoke all on function public.get_users_list() from anon;
grant execute on function public.get_users_list() to authenticated;

create or replace function public.delete_user_by_id(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or private.current_user_role() <> 'admin' then
    raise exception 'Permissão negada: apenas administradores podem remover usuários.'
      using errcode = '42501';
  end if;

  if target_user_id = auth.uid() then
    raise exception 'Operação bloqueada: não é possível excluir o próprio usuário autenticado.'
      using errcode = '42501';
  end if;

  delete from auth.users where id = target_user_id;
end;
$$;

revoke all on function public.delete_user_by_id(uuid) from public;
revoke all on function public.delete_user_by_id(uuid) from anon;
grant execute on function public.delete_user_by_id(uuid) to authenticated;

create or replace function public.rollback_import_batch(target_batch_id text, active_user_email text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_batch record;
  v_tx_id text;
  v_latest record;
  v_prev record;
  v_next_version integer;
  v_actor_email text;
begin
  if auth.uid() is null or private.current_user_role() not in ('admin', 'editor') then
    raise exception 'Permissão negada: apenas administradores ou editores podem reverter lotes.'
      using errcode = '42501';
  end if;

  v_actor_email := coalesce(nullif(trim(auth.jwt() ->> 'email'), ''), nullif(trim(active_user_email), ''), 'system');

  select * into v_batch
  from public.batches
  where id = target_batch_id
  for update;

  if not found then
    raise exception 'Lote % não encontrado.', target_batch_id;
  end if;

  if v_batch.status = 'rolled_back' then
    raise exception 'Lote % já foi revertido anteriormente.', target_batch_id;
  end if;

  update public.batches
  set status = 'rolled_back',
      created_by_user = v_actor_email
  where id = target_batch_id;

  for v_tx_id in
    select distinct tx_id from (
      select t.id as tx_id
      from public.transactions t
      where t.import_batch_id = target_batch_id
      union
      select unnest(coalesce(v_batch.transaction_ids, '{}'::text[])) as tx_id
    ) combined
  loop
    select * into v_latest
    from public.transactions
    where id = v_tx_id
    order by version desc
    limit 1
    for update;

    if not found or v_latest.is_deleted then
      continue;
    end if;

    v_next_version := v_latest.version + 1;

    select * into v_prev
    from public.transactions
    where id = v_tx_id
      and version < v_latest.version
      and coalesce(import_batch_id, '') <> target_batch_id
    order by version desc
    limit 1;

    update public.transactions
    set is_active = false,
        replaced_by_version = v_next_version,
        updated_at = now()
    where id = v_tx_id and version = v_latest.version;

    if found and v_prev.id is not null then
      insert into public.transactions (
        id, version, account_id, category_id, description, amount, date, status,
        is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
        member, created_at, updated_at, created_by_user, user_id
      )
      values (
        v_prev.id, v_next_version, v_prev.account_id, v_prev.category_id, v_prev.description,
        v_prev.amount, v_prev.date, v_prev.status,
        true, false, v_prev.parent_id, v_prev.import_batch_id, null,
        v_prev.member, v_prev.created_at, now(), v_actor_email, coalesce(v_prev.user_id, auth.uid())
      );
    else
      insert into public.transactions (
        id, version, account_id, category_id, description, amount, date, status,
        is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
        member, created_at, updated_at, created_by_user, user_id
      )
      values (
        v_latest.id, v_next_version, v_latest.account_id, v_latest.category_id, v_latest.description,
        v_latest.amount, v_latest.date, v_latest.status,
        false, true, v_latest.parent_id, v_latest.import_batch_id, null,
        v_latest.member, v_latest.created_at, now(), v_actor_email, coalesce(v_latest.user_id, auth.uid())
      );
    end if;
  end loop;
end;
$$;

revoke all on function public.rollback_import_batch(text, text) from public;
revoke all on function public.rollback_import_batch(text, text) from anon;
grant execute on function public.rollback_import_batch(text, text) to authenticated;

-- ====================================================================
-- 4. ROW LEVEL SECURITY (RLS) POLICIES
-- ====================================================================

alter table public.accounts enable row level security;
alter table public.categories enable row level security;
alter table public.batches enable row level security;
alter table public.transactions enable row level security;
alter table public.settings enable row level security;
alter table public.scenarios enable row level security;
alter table public.scenario_items enable row level security;

-- Accounts
create policy "accounts_select_authenticated" on public.accounts
  for select to authenticated
  using (
    (select private.current_user_role()) = 'admin'
    or allowed_emails is null
    or cardinality(allowed_emails) = 0
    or exists (
      select 1 from unnest(allowed_emails) as e
      where lower(trim(e)) = lower(trim(coalesce((select auth.jwt()) ->> 'email', '')))
    )
  );

create policy "accounts_insert_editors" on public.accounts
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "accounts_update_editors" on public.accounts
  for update to authenticated
  using (
    (select private.current_user_role()) = 'admin'
    or (
      (select private.current_user_role()) = 'editor'
      and (
        allowed_emails is null
        or cardinality(allowed_emails) = 0
        or exists (
          select 1 from unnest(allowed_emails) as e
          where lower(trim(e)) = lower(trim(coalesce((select auth.jwt()) ->> 'email', '')))
        )
      )
    )
  )
  with check (
    (select private.current_user_role()) = 'admin'
    or (
      (select private.current_user_role()) = 'editor'
      and (
        allowed_emails is null
        or cardinality(allowed_emails) = 0
        or exists (
          select 1 from unnest(allowed_emails) as e
          where lower(trim(e)) = lower(trim(coalesce((select auth.jwt()) ->> 'email', '')))
        )
      )
    )
  );

create policy "accounts_delete_admin" on public.accounts
  for delete to authenticated
  using ((select private.current_user_role()) = 'admin');

-- Categories
create policy "categories_select_authenticated" on public.categories
  for select to authenticated
  using ((select auth.uid()) is not null);

create policy "categories_insert_editors" on public.categories
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "categories_update_editors" on public.categories
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'editor'))
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "categories_delete_admin" on public.categories
  for delete to authenticated
  using ((select private.current_user_role()) = 'admin');

-- Batches
create policy "batches_select_authenticated" on public.batches
  for select to authenticated
  using ((select auth.uid()) is not null);

create policy "batches_insert_editors" on public.batches
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "batches_update_editors" on public.batches
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'editor'))
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "batches_delete_admin" on public.batches
  for delete to authenticated
  using ((select private.current_user_role()) = 'admin');

-- Transactions
create policy "transactions_select_accessible" on public.transactions
  for select to authenticated
  using (exists (select 1 from public.accounts a where a.id = transactions.account_id));

create policy "transactions_insert_editors" on public.transactions
  for insert to authenticated
  with check (
    (select private.current_user_role()) in ('admin', 'editor')
    and exists (select 1 from public.accounts a where a.id = transactions.account_id)
  );

create policy "transactions_update_editors" on public.transactions
  for update to authenticated
  using (
    (select private.current_user_role()) in ('admin', 'editor')
    and exists (select 1 from public.accounts a where a.id = transactions.account_id)
  )
  with check (
    (select private.current_user_role()) in ('admin', 'editor')
    and exists (select 1 from public.accounts a where a.id = transactions.account_id)
  );

create policy "transactions_delete_admin" on public.transactions
  for delete to authenticated
  using ((select private.current_user_role()) = 'admin');

-- Settings
create policy "settings_select_authenticated" on public.settings
  for select to authenticated
  using (
    key <> 'admin_master_password'
    or (select private.current_user_role()) = 'admin'
  );

create policy "settings_insert_authorized" on public.settings
  for insert to authenticated
  with check (
    (select private.current_user_role()) = 'admin'
    or (
      (select private.current_user_role()) = 'editor'
      and key not in ('admin_master_password', 'user_roles')
    )
  );

create policy "settings_update_authorized" on public.settings
  for update to authenticated
  using (
    (select private.current_user_role()) = 'admin'
    or (
      (select private.current_user_role()) = 'editor'
      and key not in ('admin_master_password', 'user_roles')
    )
  )
  with check (
    (select private.current_user_role()) = 'admin'
    or (
      (select private.current_user_role()) = 'editor'
      and key not in ('admin_master_password', 'user_roles')
    )
  );

create policy "settings_delete_admin" on public.settings
  for delete to authenticated
  using ((select private.current_user_role()) = 'admin');

-- Scenarios & Scenario Items
create policy "scenarios_select_authenticated" on public.scenarios
  for select to authenticated
  using ((select auth.uid()) is not null);

create policy "scenarios_insert_editors" on public.scenarios
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "scenarios_update_editors" on public.scenarios
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'editor'))
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "scenarios_delete_editors" on public.scenarios
  for delete to authenticated
  using ((select private.current_user_role()) in ('admin', 'editor'));

create policy "scenario_items_select_authenticated" on public.scenario_items
  for select to authenticated
  using ((select auth.uid()) is not null);

create policy "scenario_items_insert_editors" on public.scenario_items
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "scenario_items_update_editors" on public.scenario_items
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'editor'))
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "scenario_items_delete_editors" on public.scenario_items
  for delete to authenticated
  using ((select private.current_user_role()) in ('admin', 'editor'));

-- ====================================================================
-- 5. REALTIME & INDEXES
-- ====================================================================

alter publication supabase_realtime add table public.accounts;
alter publication supabase_realtime add table public.categories;
alter publication supabase_realtime add table public.batches;
alter publication supabase_realtime add table public.transactions;
alter publication supabase_realtime add table public.settings;
alter publication supabase_realtime add table public.scenarios;
alter publication supabase_realtime add table public.scenario_items;

create index if not exists idx_accounts_user_id on public.accounts (user_id);
create index if not exists idx_categories_user_id on public.categories (user_id);
create index if not exists idx_batches_user_id on public.batches (user_id);
create index if not exists idx_transactions_user_id on public.transactions (user_id);
create index if not exists idx_settings_user_id on public.settings (user_id);
create index if not exists idx_scenarios_user_id on public.scenarios (user_id);
create index if not exists idx_scenario_items_user_id on public.scenario_items (user_id);
create index if not exists idx_scenario_items_scenario_id on public.scenario_items (scenario_id);
create index if not exists idx_scenario_items_status on public.scenario_items (status);
create index if not exists idx_transactions_account_active on public.transactions (account_id, is_active, is_deleted);
create index if not exists idx_transactions_import_batch_id on public.transactions (import_batch_id) where import_batch_id is not null;
