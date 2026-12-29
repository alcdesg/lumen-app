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
    user_id uuid default auth.uid() references auth.users(id) on delete set null
);

-- 1.2 Categories Table
create table if not exists public.categories (
    id text primary key,
    name text not null,
    type text not null check (type in ('income', 'expense')),
    is_active boolean not null default true,
    created_by_user text,
    user_id uuid default auth.uid() references auth.users(id) on delete set null
);

-- 1.3 Batches Table
create table if not exists public.batches (
    id text primary key,
    filename text not null,
    imported_at timestamptz not null default now(),
    status text not null,
    transaction_ids text[] not null default '{}',
    created_by_user text,
    user_id uuid default auth.uid() references auth.users(id) on delete set null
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
    transfer_group_id text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    created_by_user text,
    user_id uuid default auth.uid() references auth.users(id) on delete set null,
    primary key (id, version)
);

-- 1.5 Settings Table
create table if not exists public.settings (
    key text primary key,
    value jsonb not null,
    user_id uuid default auth.uid() references auth.users(id) on delete set null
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
    user_id uuid default auth.uid() references auth.users(id) on delete set null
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
    user_id uuid default auth.uid() references auth.users(id) on delete set null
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
  v_batch public.batches%rowtype;
  v_tx_id text;
  v_latest public.transactions%rowtype;
  v_prev public.transactions%rowtype;
  v_has_prev boolean := false;
  v_next_version integer;
  v_actor_email text;
begin
  if auth.uid() is null or private.current_user_role() not in ('admin', 'editor') then
    raise exception 'Permissão negada: apenas administradores ou editores podem reverter lotes.'
      using errcode = '42501';
  end if;

  if not private.can_access_batch(target_batch_id) then
    raise exception 'Lote % não encontrado ou sem permissão.', target_batch_id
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
    order by tx_id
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
      and is_deleted = false
      and coalesce(import_batch_id, '') <> target_batch_id
    order by version desc
    limit 1;
    v_has_prev := found;

    update public.transactions
    set is_active = false,
        replaced_by_version = v_next_version,
        updated_at = now()
    where id = v_tx_id and version = v_latest.version;

    if v_has_prev then
      insert into public.transactions (
        id, version, account_id, category_id, description, amount, date, status,
        is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
        member, transfer_group_id, created_at, updated_at, created_by_user, user_id
      )
      values (
        v_prev.id, v_next_version, v_prev.account_id, v_prev.category_id, v_prev.description,
        v_prev.amount, v_prev.date, v_prev.status,
        true, false, v_prev.parent_id, v_prev.import_batch_id, null,
        v_prev.member, v_prev.transfer_group_id, v_prev.created_at, now(), v_actor_email, coalesce(v_prev.user_id, auth.uid())
      );
    else
      insert into public.transactions (
        id, version, account_id, category_id, description, amount, date, status,
        is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
        member, transfer_group_id, created_at, updated_at, created_by_user, user_id
      )
      values (
        v_latest.id, v_next_version, v_latest.account_id, v_latest.category_id, v_latest.description,
        v_latest.amount, v_latest.date, v_latest.status,
        false, true, v_latest.parent_id, v_latest.import_batch_id, null,
        v_latest.member, v_latest.transfer_group_id, v_latest.created_at, now(), v_actor_email, coalesce(v_latest.user_id, auth.uid())
      );
    end if;
  end loop;
end;
$$;

revoke all on function public.rollback_import_batch(text, text) from public;
revoke all on function public.rollback_import_batch(text, text) from anon;
grant execute on function public.rollback_import_batch(text, text) to authenticated;

-- Service-role-only ACID RPCs used by lumen-mcp Edge Function
create or replace function public.mcp_commit_transaction_batch(
  p_updates jsonb,
  p_creations jsonb,
  p_actor_label text,
  p_user_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_upd jsonb;
  v_cr jsonb;
  v_latest public.transactions%rowtype;
  v_inserted public.transactions%rowtype;
  v_tx_id text;
  v_expected_version integer;
  v_allow_confirmed boolean;
  v_is_restore boolean;
  v_next_deleted boolean;
  v_next_active boolean;
  v_next_version integer;
  v_updated_rows jsonb := '[]'::jsonb;
  v_created_rows jsonb := '[]'::jsonb;
begin
  if current_user not in ('service_role', 'postgres') then
    raise exception 'Permissão negada: função restrita ao serviço interno.'
      using errcode = '42501';
  end if;

  for v_upd in
    select value from jsonb_array_elements(coalesce(p_updates, '[]'::jsonb))
  loop
    v_tx_id := v_upd ->> 'id';
    v_expected_version := (v_upd ->> 'expected_version')::integer;
    v_allow_confirmed := coalesce((v_upd ->> 'allow_confirmed')::boolean, false);
    v_is_restore := coalesce((v_upd ->> 'is_restore')::boolean, false);

    select * into v_latest
    from public.transactions
    where id = v_tx_id
    order by version desc
    limit 1
    for update;

    if not found then
      raise exception 'CONFLICT: Transação % não encontrada.', v_tx_id;
    end if;
    if v_latest.version <> v_expected_version then
      raise exception 'CONFLICT: Transação % foi alterada concorrentemente (esperada v%, atual v%). Recarregue e tente novamente.',
        v_tx_id, v_expected_version, v_latest.version;
    end if;
    if v_latest.replaced_by_version is not null then
      raise exception 'CONFLICT: Transação % (v%) já foi substituída.', v_tx_id, v_latest.version;
    end if;

    if v_is_restore then
      if not v_latest.is_deleted then
        raise exception 'CONFLICT: Transação % não está na lixeira.', v_tx_id;
      end if;
    else
      if not v_latest.is_active or v_latest.is_deleted then
        raise exception 'CONFLICT: Transação % não está mais ativa.', v_tx_id;
      end if;
      if v_latest.status = 'confirmed' and not v_allow_confirmed then
        raise exception 'CONFLICT: Transação % já está confirmada e exige allow_confirmed: true.', v_tx_id;
      end if;
    end if;

    v_next_version := v_latest.version + 1;
    v_next_deleted := coalesce((v_upd ->> 'is_deleted')::boolean, false);
    v_next_active := case when v_next_deleted then false else coalesce((v_upd ->> 'is_active')::boolean, true) end;

    update public.transactions
    set is_active = false,
        replaced_by_version = v_next_version,
        updated_at = v_now
    where id = v_latest.id and version = v_latest.version;

    insert into public.transactions (
      id, version, account_id, category_id, description, amount, date, status,
      is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
      member, transfer_group_id, created_at, updated_at, created_by_user, user_id
    )
    values (
      v_latest.id, v_next_version,
      coalesce(v_upd ->> 'account_id', v_latest.account_id),
      coalesce(v_upd ->> 'category_id', v_latest.category_id),
      coalesce(v_upd ->> 'description', v_latest.description),
      coalesce((v_upd ->> 'amount')::numeric, v_latest.amount),
      coalesce(v_upd ->> 'date', v_latest.date),
      coalesce(v_upd ->> 'status', v_latest.status),
      v_next_active, v_next_deleted, v_latest.parent_id,
      coalesce(v_upd ->> 'import_batch_id', v_latest.import_batch_id),
      null,
      coalesce(v_upd ->> 'member', v_latest.member),
      coalesce(v_upd ->> 'transfer_group_id', v_latest.transfer_group_id),
      v_latest.created_at, v_now, p_actor_label, coalesce(v_latest.user_id, p_user_id)
    )
    returning * into v_inserted;

    v_updated_rows := v_updated_rows || jsonb_build_array(to_jsonb(v_inserted));
  end loop;

  for v_cr in
    select value from jsonb_array_elements(coalesce(p_creations, '[]'::jsonb))
  loop
    insert into public.transactions (
      id, version, account_id, category_id, description, amount, date, status,
      is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
      member, transfer_group_id, created_at, updated_at, created_by_user, user_id
    )
    values (
      v_cr ->> 'id', 1, v_cr ->> 'account_id', v_cr ->> 'category_id',
      v_cr ->> 'description', (v_cr ->> 'amount')::numeric, v_cr ->> 'date',
      v_cr ->> 'status', true, false, null, v_cr ->> 'import_batch_id', null,
      coalesce(v_cr ->> 'member', 'Casal'),
      v_cr ->> 'transfer_group_id',
      v_now, v_now, p_actor_label, p_user_id
    )
    returning * into v_inserted;

    v_created_rows := v_created_rows || jsonb_build_array(to_jsonb(v_inserted));
  end loop;

  return jsonb_build_object('updated', v_updated_rows, 'created', v_created_rows);
end;
$$;

revoke all on function public.mcp_commit_transaction_batch(jsonb, jsonb, text, uuid) from public;
revoke all on function public.mcp_commit_transaction_batch(jsonb, jsonb, text, uuid) from anon;
revoke all on function public.mcp_commit_transaction_batch(jsonb, jsonb, text, uuid) from authenticated;
grant execute on function public.mcp_commit_transaction_batch(jsonb, jsonb, text, uuid) to service_role;

create or replace function public.mcp_promote_scenario_items(
  p_scenario_id text,
  p_items jsonb,
  p_actor_label text,
  p_user_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_scen public.scenarios%rowtype;
  v_entry jsonb;
  v_item public.scenario_items%rowtype;
  v_tx public.transactions%rowtype;
  v_promoted jsonb := '[]'::jsonb;
begin
  if current_user not in ('service_role', 'postgres') then
    raise exception 'Permissão negada: função restrita ao serviço interno.'
      using errcode = '42501';
  end if;

  select * into v_scen from public.scenarios where id = p_scenario_id for update;
  if not found then
    raise exception 'CONFLICT: Cenário % não encontrado.', p_scenario_id;
  end if;
  if v_scen.archived_at is not null then
    raise exception 'CONFLICT: Não é possível promover itens de um cenário arquivado.';
  end if;

  for v_entry in
    select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    select * into v_item
    from public.scenario_items
    where id = (v_entry ->> 'item_id') and scenario_id = p_scenario_id
    for update;

    if not found then
      raise exception 'CONFLICT: Item % não encontrado no cenário.', (v_entry ->> 'item_id');
    end if;
    if v_item.status <> 'draft' then
      raise exception 'CONFLICT: Item "%" já foi materializado anteriormente.', v_item.description;
    end if;

    insert into public.transactions (
      id, version, account_id, category_id, description, amount, date, status,
      is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
      member, created_at, updated_at, created_by_user, user_id
    )
    values (
      v_entry ->> 'tx_id', 1, v_entry ->> 'account_id', v_entry ->> 'category_id',
      v_item.description,
      case when v_item.type = 'income' then abs(v_item.amount) else -abs(v_item.amount) end,
      v_item.date,
      v_entry ->> 'tx_status', true, false, null, null, null,
      coalesce(v_entry ->> 'member', 'Casal'), v_now, v_now, p_actor_label, p_user_id
    )
    returning * into v_tx;

    update public.scenario_items
    set status = 'materialized',
        materialized_transaction_id = v_tx.id,
        valor_orcado = v_item.amount,
        data_orcada = v_item.date,
        account_id = v_tx.account_id,
        category_id = v_tx.category_id,
        updated_at = v_now
    where id = v_item.id;

    v_promoted := v_promoted || jsonb_build_array(
      jsonb_build_object(
        'scenario_item_id', v_item.id,
        'transaction_id', v_tx.id,
        'description', v_tx.description,
        'amount', v_tx.amount,
        'date', v_tx.date,
        'status', v_tx.status
      )
    );
  end loop;

  return jsonb_build_object('promoted', v_promoted);
end;
$$;

revoke all on function public.mcp_promote_scenario_items(text, jsonb, text, uuid) from public;
revoke all on function public.mcp_promote_scenario_items(text, jsonb, text, uuid) from anon;
revoke all on function public.mcp_promote_scenario_items(text, jsonb, text, uuid) from authenticated;
grant execute on function public.mcp_promote_scenario_items(text, jsonb, text, uuid) to service_role;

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
  with check (
    (select private.current_user_role()) in ('admin', 'editor')
    and (
      (select private.current_user_role()) = 'admin'
      or allowed_emails is null
      or cardinality(allowed_emails) = 0
    )
  );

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

-- Batches (Fail-Closed Privacy Helper + RLS)
create or replace function private.can_access_batch(p_batch_id text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_email text;
  v_batch public.batches%rowtype;
  v_total_txs integer := 0;
  v_inaccessible_txs integer := 0;
  v_unresolved_ids integer := 0;
begin
  if auth.uid() is null then
    return false;
  end if;

  v_role := private.current_user_role();
  if v_role = 'admin' then
    return true;
  end if;

  select * into v_batch from public.batches where id = p_batch_id;
  if not found then
    return false;
  end if;

  v_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));

  with linked_ids as (
    select distinct tx_id from (
      select t.id as tx_id from public.transactions t where t.import_batch_id = p_batch_id
      union
      select unnest(coalesce(v_batch.transaction_ids, '{}'::text[])) as tx_id
    ) u
  ),
  checked as (
    select
      l.tx_id,
      exists (select 1 from public.transactions t where t.id = l.tx_id) as has_rows,
      exists (
        select 1
        from public.transactions t
        left join public.accounts a on a.id = t.account_id
        where t.id = l.tx_id
          and (
            a.id is null
            or (
              coalesce(array_length(a.allowed_emails, 1), 0) > 0
              and not exists (
                select 1 from unnest(a.allowed_emails) as e
                where lower(trim(e)) = v_email
              )
            )
          )
      ) as has_inaccessible
    from linked_ids l
  )
  select
    count(*),
    count(*) filter (where has_inaccessible),
    count(*) filter (where not has_rows)
  into v_total_txs, v_inaccessible_txs, v_unresolved_ids
  from checked;

  if v_inaccessible_txs > 0 then
    return false;
  end if;

  if v_total_txs = 0 or v_unresolved_ids > 0 then
    return v_batch.user_id = auth.uid();
  end if;

  return true;
end;
$$;

revoke all on function private.can_access_batch(text) from public;
revoke all on function private.can_access_batch(text) from anon;
grant execute on function private.can_access_batch(text) to authenticated;

create policy "batches_select_authenticated" on public.batches
  for select to authenticated
  using (private.can_access_batch(id));

create policy "batches_insert_editors" on public.batches
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "batches_update_editors" on public.batches
  for update to authenticated
  using (
    (select private.current_user_role()) in ('admin', 'editor')
    and private.can_access_batch(id)
  )
  with check (
    (select private.current_user_role()) in ('admin', 'editor')
    and private.can_access_batch(id)
  );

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
    key not in ('admin_master_password', 'user_roles')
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
  using (
    (select auth.uid()) is not null
    and (
      account_id is null
      or exists (select 1 from public.accounts a where a.id = scenario_items.account_id)
    )
  );

create policy "scenario_items_insert_editors" on public.scenario_items
  for insert to authenticated
  with check (
    (select private.current_user_role()) in ('admin', 'editor')
    and (
      account_id is null
      or exists (select 1 from public.accounts a where a.id = scenario_items.account_id)
    )
  );

create policy "scenario_items_update_editors" on public.scenario_items
  for update to authenticated
  using (
    (select private.current_user_role()) in ('admin', 'editor')
    and (
      account_id is null
      or exists (select 1 from public.accounts a where a.id = scenario_items.account_id)
    )
  )
  with check (
    (select private.current_user_role()) in ('admin', 'editor')
    and (
      account_id is null
      or exists (select 1 from public.accounts a where a.id = scenario_items.account_id)
    )
  );

create policy "scenario_items_delete_editors" on public.scenario_items
  for delete to authenticated
  using (
    (select private.current_user_role()) in ('admin', 'editor')
    and (
      account_id is null
      or exists (select 1 from public.accounts a where a.id = scenario_items.account_id)
    )
  );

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

-- ====================================================================
-- 6. SELF-SERVICE PERSONAL MCP TOKENS (META MUSE IA / MCP CLIENTS)
-- ====================================================================

create table if not exists public.mcp_tokens (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    user_email text not null,
    label text not null check (char_length(trim(label)) between 1 and 80),
    token_prefix text not null check (char_length(token_prefix) between 4 and 24),
    token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
    created_at timestamptz not null default now(),
    last_used_at timestamptz,
    revoked_at timestamptz
);

create index if not exists idx_mcp_tokens_user_id on public.mcp_tokens (user_id);
create index if not exists idx_mcp_tokens_user_active
  on public.mcp_tokens (user_id, created_at desc)
  where revoked_at is null;

create or replace function private.enforce_mcp_token_quota()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_active_count integer;
begin
  new.label := trim(new.label);
  new.user_email := lower(trim(new.user_email));

  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));

  select count(*) into v_active_count
  from public.mcp_tokens
  where user_id = new.user_id
    and revoked_at is null;

  if v_active_count >= 20 then
    raise exception 'Limite atingido: máximo de 20 chaves MCP ativas por usuário. Revogue uma chave antiga antes de criar outra.'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_mcp_token_quota() from public;
revoke all on function private.enforce_mcp_token_quota() from anon;
grant execute on function private.enforce_mcp_token_quota() to authenticated;

drop trigger if exists trg_mcp_tokens_quota on public.mcp_tokens;
create trigger trg_mcp_tokens_quota
  before insert on public.mcp_tokens
  for each row
  execute function private.enforce_mcp_token_quota();

alter table public.mcp_tokens enable row level security;

revoke all on table public.mcp_tokens from public;
revoke all on table public.mcp_tokens from anon;
revoke all on table public.mcp_tokens from authenticated;

grant select (id, user_id, user_email, label, token_prefix, created_at, last_used_at, revoked_at)
  on table public.mcp_tokens to authenticated;
grant insert (user_id, user_email, label, token_prefix, token_hash)
  on table public.mcp_tokens to authenticated;
grant update (revoked_at)
  on table public.mcp_tokens to authenticated;
grant all on table public.mcp_tokens to service_role;

drop policy if exists "mcp_tokens_select_own_or_admin" on public.mcp_tokens;
drop policy if exists "mcp_tokens_insert_own" on public.mcp_tokens;
drop policy if exists "mcp_tokens_revoke_own_or_admin" on public.mcp_tokens;

create policy "mcp_tokens_select_own_or_admin" on public.mcp_tokens
  for select to authenticated
  using (
    (select auth.uid()) = user_id
    or (select private.current_user_role()) = 'admin'
  );

create policy "mcp_tokens_insert_own" on public.mcp_tokens
  for insert to authenticated
  with check (
    (select auth.uid()) is not null
    and (select auth.uid()) = user_id
    and revoked_at is null
    and nullif(trim(coalesce((select auth.jwt()) ->> 'email', '')), '') is not null
    and lower(trim(user_email)) = lower(trim(coalesce((select auth.jwt()) ->> 'email', '')))
  );

create policy "mcp_tokens_revoke_own_or_admin" on public.mcp_tokens
  for update to authenticated
  using (
    revoked_at is null
    and (
      (select auth.uid()) = user_id
      or (select private.current_user_role()) = 'admin'
    )
  )
  with check (
    revoked_at is not null
    and (
      (select auth.uid()) = user_id
      or (select private.current_user_role()) = 'admin'
    )
  );

-- ====================================================================
-- 7. WEB ACID RPCs, VERSION IMMUTABILITY GUARD & NORMALIZED UNIQUENESS
-- ====================================================================

create or replace function public.get_my_role()
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select private.current_user_role();
$$;

revoke all on function public.get_my_role() from public;
revoke all on function public.get_my_role() from anon;
grant execute on function public.get_my_role() to authenticated;

create unique index if not exists uq_accounts_active_name
  on public.accounts (lower(regexp_replace(trim(name), '\s+', ' ', 'g')))
  where is_active = true;

create unique index if not exists uq_categories_active_name_type
  on public.categories (lower(regexp_replace(trim(name), '\s+', ' ', 'g')), type)
  where is_active = true;

create or replace function private.guard_transaction_version_immutability()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new is not distinct from old then
    return new;
  end if;

  if old.replaced_by_version is not null then
    raise exception 'CONFLICT: A versão v% da transação % já foi substituída (por v%) e é imutável.',
      old.version, old.id, old.replaced_by_version;
  end if;

  if new.account_id is distinct from old.account_id
     or new.category_id is distinct from old.category_id
     or new.description is distinct from old.description
     or new.amount is distinct from old.amount
     or new.date is distinct from old.date
     or new.status is distinct from old.status
     or new.member is distinct from old.member
     or new.is_deleted is distinct from old.is_deleted
     or new.transfer_group_id is distinct from old.transfer_group_id
     or new.created_at is distinct from old.created_at
     or new.created_by_user is distinct from old.created_by_user then
    raise exception 'CONFLICT: Versão v% da transação % é imutável; crie uma nova versão em vez de sobrescrever.',
      old.version, old.id;
  end if;

  if new.is_active <> false or new.replaced_by_version is null or new.replaced_by_version <= old.version then
    raise exception 'CONFLICT: Transição de estado inválida na versão v% da transação %.',
      old.version, old.id;
  end if;

  return new;
end;
$$;

revoke all on function private.guard_transaction_version_immutability() from public;
revoke all on function private.guard_transaction_version_immutability() from anon;
grant execute on function private.guard_transaction_version_immutability() to authenticated;
grant execute on function private.guard_transaction_version_immutability() to service_role;

drop trigger if exists trg_transactions_immutability on public.transactions;
create trigger trg_transactions_immutability
  before update on public.transactions
  for each row
  execute function private.guard_transaction_version_immutability();

create or replace function public.web_commit_transaction_batch(
  p_updates jsonb,
  p_creations jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_actor_email text;
  v_upd jsonb;
  v_cr jsonb;
  v_latest public.transactions%rowtype;
  v_inserted public.transactions%rowtype;
  v_tx_id text;
  v_expected_version integer;
  v_allow_confirmed boolean;
  v_is_restore boolean;
  v_next_deleted boolean;
  v_next_active boolean;
  v_next_version integer;
  v_updated_rows jsonb := '[]'::jsonb;
  v_created_rows jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or private.current_user_role() not in ('admin', 'editor') then
    raise exception 'Permissão negada: apenas administradores ou editores podem salvar movimentações.'
      using errcode = '42501';
  end if;
  v_actor_email := coalesce(nullif(trim(auth.jwt() ->> 'email'), ''), 'unknown');

  for v_upd in select value from jsonb_array_elements(coalesce(p_updates, '[]'::jsonb)) loop
    v_tx_id := v_upd ->> 'id';
    v_expected_version := (v_upd ->> 'expected_version')::integer;
    v_allow_confirmed := coalesce((v_upd ->> 'allow_confirmed')::boolean, false);
    v_is_restore := coalesce((v_upd ->> 'is_restore')::boolean, false);

    select * into v_latest from public.transactions where id = v_tx_id order by version desc limit 1 for update;
    if not found then
      raise exception 'CONFLICT: Transação % não encontrada ou sem permissão.', v_tx_id;
    end if;
    if v_latest.version <> v_expected_version then
      raise exception 'CONFLICT: Transação % foi alterada por outro acesso (esperada v%, atual v%). Recarregue e tente novamente.',
        v_tx_id, v_expected_version, v_latest.version;
    end if;
    if v_latest.replaced_by_version is not null then
      raise exception 'CONFLICT: Transação % (v%) já foi substituída.', v_tx_id, v_latest.version;
    end if;
    if v_is_restore then
      if not v_latest.is_deleted then
        raise exception 'CONFLICT: Transação % não está na lixeira.', v_tx_id;
      end if;
    else
      if not v_latest.is_active or v_latest.is_deleted then
        raise exception 'CONFLICT: Transação % não está mais ativa.', v_tx_id;
      end if;
      if v_latest.status = 'confirmed' and not v_allow_confirmed then
        raise exception 'CONFLICT: Transação % já está confirmada e exige desbloqueio explícito.', v_tx_id;
      end if;
    end if;

    v_next_version := v_latest.version + 1;
    v_next_deleted := coalesce((v_upd ->> 'is_deleted')::boolean, false);
    v_next_active := case when v_next_deleted then false else coalesce((v_upd ->> 'is_active')::boolean, true) end;

    update public.transactions
    set is_active = false, replaced_by_version = v_next_version, updated_at = v_now
    where id = v_latest.id and version = v_latest.version;

    insert into public.transactions (
      id, version, account_id, category_id, description, amount, date, status,
      is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
      member, transfer_group_id, created_at, updated_at, created_by_user, user_id
    ) values (
      v_latest.id, v_next_version,
      coalesce(v_upd ->> 'account_id', v_latest.account_id),
      coalesce(v_upd ->> 'category_id', v_latest.category_id),
      coalesce(v_upd ->> 'description', v_latest.description),
      coalesce((v_upd ->> 'amount')::numeric, v_latest.amount),
      coalesce(v_upd ->> 'date', v_latest.date),
      coalesce(v_upd ->> 'status', v_latest.status),
      v_next_active, v_next_deleted, v_latest.parent_id,
      coalesce(v_upd ->> 'import_batch_id', v_latest.import_batch_id),
      null, coalesce(v_upd ->> 'member', v_latest.member),
      coalesce(v_upd ->> 'transfer_group_id', v_latest.transfer_group_id),
      v_latest.created_at, v_now, v_actor_email, coalesce(v_latest.user_id, auth.uid())
    ) returning * into v_inserted;

    v_updated_rows := v_updated_rows || jsonb_build_array(to_jsonb(v_inserted));
  end loop;

  for v_cr in select value from jsonb_array_elements(coalesce(p_creations, '[]'::jsonb)) loop
    insert into public.transactions (
      id, version, account_id, category_id, description, amount, date, status,
      is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
      member, transfer_group_id, created_at, updated_at, created_by_user, user_id
    ) values (
      v_cr ->> 'id', 1, v_cr ->> 'account_id', v_cr ->> 'category_id', v_cr ->> 'description',
      (v_cr ->> 'amount')::numeric, v_cr ->> 'date', v_cr ->> 'status', true, false,
      v_cr ->> 'parent_id', v_cr ->> 'import_batch_id', null, coalesce(v_cr ->> 'member', 'Casal'),
      v_cr ->> 'transfer_group_id',
      coalesce((v_cr ->> 'created_at')::timestamptz, v_now), v_now, v_actor_email, auth.uid()
    ) returning * into v_inserted;

    v_created_rows := v_created_rows || jsonb_build_array(to_jsonb(v_inserted));
  end loop;

  return jsonb_build_object('updated', v_updated_rows, 'created', v_created_rows);
end;
$$;

revoke all on function public.web_commit_transaction_batch(jsonb, jsonb) from public;
revoke all on function public.web_commit_transaction_batch(jsonb, jsonb) from anon;
grant execute on function public.web_commit_transaction_batch(jsonb, jsonb) to authenticated;

create or replace function public.web_promote_scenario_items(
  p_scenario_id text,
  p_items jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_actor_email text;
  v_scen public.scenarios%rowtype;
  v_entry jsonb;
  v_item public.scenario_items%rowtype;
  v_tx public.transactions%rowtype;
  v_final_amount numeric;
  v_final_date text;
  v_final_desc text;
  v_promoted jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or private.current_user_role() not in ('admin', 'editor') then
    raise exception 'Permissão negada: apenas administradores ou editores podem promover cenários.'
      using errcode = '42501';
  end if;
  v_actor_email := coalesce(nullif(trim(auth.jwt() ->> 'email'), ''), 'unknown');

  select * into v_scen from public.scenarios where id = p_scenario_id for update;
  if not found then
    raise exception 'CONFLICT: Cenário % não encontrado.', p_scenario_id;
  end if;
  if v_scen.archived_at is not null then
    raise exception 'CONFLICT: Não é possível promover itens de um cenário arquivado.';
  end if;

  for v_entry in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    select * into v_item
    from public.scenario_items
    where id = (v_entry ->> 'item_id') and scenario_id = p_scenario_id
    for update;

    if not found then
      raise exception 'CONFLICT: Item % não encontrado no cenário.', (v_entry ->> 'item_id');
    end if;
    if v_item.status <> 'draft' then
      raise exception 'CONFLICT: Item "%" já foi materializado anteriormente.', v_item.description;
    end if;

    v_final_amount := coalesce((v_entry ->> 'final_amount')::numeric, v_item.amount);
    v_final_date := coalesce(v_entry ->> 'final_date', v_item.date);
    v_final_desc := coalesce(nullif(trim(v_entry ->> 'final_description'), ''), v_item.description);

    insert into public.transactions (
      id, version, account_id, category_id, description, amount, date, status,
      is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
      member, created_at, updated_at, created_by_user, user_id
    ) values (
      v_entry ->> 'tx_id', 1, v_entry ->> 'account_id', v_entry ->> 'category_id', v_final_desc,
      case when v_item.type = 'income' then abs(v_final_amount) else -abs(v_final_amount) end,
      v_final_date, v_entry ->> 'tx_status', true, false, null, null, null,
      coalesce(v_entry ->> 'member', v_item.member, 'Casal'), v_now, v_now, v_actor_email, auth.uid()
    ) returning * into v_tx;

    update public.scenario_items
    set status = 'materialized', materialized_transaction_id = v_tx.id,
        valor_orcado = v_item.amount, data_orcada = v_item.date,
        account_id = v_tx.account_id, category_id = v_tx.category_id, updated_at = v_now
    where id = v_item.id;

    v_promoted := v_promoted || jsonb_build_array(jsonb_build_object(
      'scenario_item_id', v_item.id, 'transaction_id', v_tx.id,
      'description', v_tx.description, 'amount', v_tx.amount,
      'date', v_tx.date, 'status', v_tx.status
    ));
  end loop;

  return jsonb_build_object('promoted', v_promoted);
end;
$$;

revoke all on function public.web_promote_scenario_items(text, jsonb) from public;
revoke all on function public.web_promote_scenario_items(text, jsonb) from anon;
grant execute on function public.web_promote_scenario_items(text, jsonb) to authenticated;

grant usage on schema private to service_role;

create or replace function private.guard_accounts_allowed_emails()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user not in ('service_role', 'postgres')
     and new.allowed_emails is distinct from old.allowed_emails
     and private.current_user_role() <> 'admin' then
    raise exception 'Permissão negada: apenas administradores podem alterar a privacidade (allowed_emails) de contas.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_accounts_allowed_emails() from public;
revoke all on function private.guard_accounts_allowed_emails() from anon;
grant execute on function private.guard_accounts_allowed_emails() to authenticated;
grant execute on function private.guard_accounts_allowed_emails() to service_role;

drop trigger if exists trg_accounts_allowed_emails_admin_only on public.accounts;
create trigger trg_accounts_allowed_emails_admin_only
  before update on public.accounts
  for each row
  execute function private.guard_accounts_allowed_emails();

create or replace function private.guard_materialized_scenario_item()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.status = 'materialized' then
    if tg_op = 'DELETE' then
      if (current_user in ('service_role', 'postgres') or private.current_user_role() = 'admin')
         and not exists (select 1 from public.scenarios s where s.id = old.scenario_id) then
        return old;
      end if;
      raise exception 'CONFLICT: Itens já promovidos ao fluxo real não podem ser excluídos do cenário.';
    end if;
    if new is distinct from old then
      raise exception 'CONFLICT: Item "%" já foi promovido ao fluxo real e está congelado.', old.description;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_materialized_scenario_item() from public;
revoke all on function private.guard_materialized_scenario_item() from anon;
grant execute on function private.guard_materialized_scenario_item() to authenticated;
grant execute on function private.guard_materialized_scenario_item() to service_role;

drop trigger if exists trg_scenario_items_freeze_materialized on public.scenario_items;
create trigger trg_scenario_items_freeze_materialized
  before update or delete on public.scenario_items
  for each row
  execute function private.guard_materialized_scenario_item();

-- ====================================================================
-- BLOCK 1 MIGRATIONS: TRANSFERS & MCP IDEMPOTENCY KEYS
-- ====================================================================

alter table public.transactions
  add column if not exists transfer_group_id text;

create index if not exists idx_transactions_transfer_group_id
  on public.transactions (transfer_group_id)
  where transfer_group_id is not null;

create table if not exists public.mcp_idempotency_keys (
  user_id uuid not null references auth.users(id) on delete cascade,
  tool_name text not null,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 128),
  request_hash text not null,
  status text not null check (status in ('in_progress', 'completed')),
  response_json jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  primary key (user_id, tool_name, idempotency_key)
);

create index if not exists idx_mcp_idempotency_keys_expires_at
  on public.mcp_idempotency_keys (expires_at);

alter table public.mcp_idempotency_keys enable row level security;

revoke all on table public.mcp_idempotency_keys from public;
revoke all on table public.mcp_idempotency_keys from anon;
revoke all on table public.mcp_idempotency_keys from authenticated;
grant select, insert, update, delete on table public.mcp_idempotency_keys to service_role;

-- ====================================================================
-- BLOCK 2 MIGRATIONS: SERVICE-ROLE ACID BATCH ROLLBACK RPC
-- ====================================================================

create or replace function public.mcp_rollback_import_batch(
  target_batch_id text,
  p_actor_label text,
  p_user_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_batch public.batches%rowtype;
  v_tx_id text;
  v_latest public.transactions%rowtype;
  v_prev public.transactions%rowtype;
  v_has_prev boolean := false;
  v_next_version integer;
  v_now timestamptz := now();
  v_restored_count integer := 0;
  v_deleted_count integer := 0;
begin
  if current_user not in ('service_role', 'postgres') then
    raise exception 'Permissão negada: função restrita ao serviço interno.'
      using errcode = '42501';
  end if;

  select * into v_batch
  from public.batches
  where id = target_batch_id
  for update;

  if not found then
    raise exception 'CONFLICT: Lote % não encontrado.', target_batch_id;
  end if;

  if v_batch.status = 'rolled_back' then
    raise exception 'CONFLICT: Lote % já foi revertido anteriormente.', target_batch_id;
  end if;

  update public.batches
  set status = 'rolled_back',
      created_by_user = p_actor_label
  where id = target_batch_id;

  for v_tx_id in
    select distinct tx_id from (
      select t.id as tx_id
      from public.transactions t
      where t.import_batch_id = target_batch_id
      union
      select unnest(coalesce(v_batch.transaction_ids, '{}'::text[])) as tx_id
    ) combined
    order by tx_id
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
      and is_deleted = false
      and coalesce(import_batch_id, '') <> target_batch_id
    order by version desc
    limit 1;
    v_has_prev := found;

    update public.transactions
    set is_active = false,
        replaced_by_version = v_next_version,
        updated_at = v_now
    where id = v_tx_id and version = v_latest.version;

    if v_has_prev then
      insert into public.transactions (
        id, version, account_id, category_id, description, amount, date, status,
        is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
        member, transfer_group_id, created_at, updated_at, created_by_user, user_id
      )
      values (
        v_prev.id, v_next_version, v_prev.account_id, v_prev.category_id, v_prev.description,
        v_prev.amount, v_prev.date, v_prev.status,
        true, false, v_prev.parent_id, v_prev.import_batch_id, null,
        v_prev.member, v_prev.transfer_group_id, v_prev.created_at, v_now, p_actor_label, coalesce(v_prev.user_id, p_user_id)
      );
      v_restored_count := v_restored_count + 1;
    else
      insert into public.transactions (
        id, version, account_id, category_id, description, amount, date, status,
        is_active, is_deleted, parent_id, import_batch_id, replaced_by_version,
        member, transfer_group_id, created_at, updated_at, created_by_user, user_id
      )
      values (
        v_latest.id, v_next_version, v_latest.account_id, v_latest.category_id, v_latest.description,
        v_latest.amount, v_latest.date, v_latest.status,
        false, true, v_latest.parent_id, v_latest.import_batch_id, null,
        v_latest.member, v_latest.transfer_group_id, v_latest.created_at, v_now, p_actor_label, coalesce(v_latest.user_id, p_user_id)
      );
      v_deleted_count := v_deleted_count + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'batch_id', target_batch_id,
    'filename', v_batch.filename,
    'status', 'rolled_back',
    'restored_planned_count', v_restored_count,
    'deleted_created_count', v_deleted_count
  );
end;
$$;

revoke all on function public.mcp_rollback_import_batch(text, text, uuid) from public;
revoke all on function public.mcp_rollback_import_batch(text, text, uuid) from anon;
revoke all on function public.mcp_rollback_import_batch(text, text, uuid) from authenticated;
grant execute on function public.mcp_rollback_import_batch(text, text, uuid) to service_role;

-- ====================================================================
-- BLOCK 3 MIGRATIONS: MONTHLY CATEGORY BUDGETS
-- ====================================================================

create table if not exists public.budgets (
  id text primary key,
  category_id text not null references public.categories(id) on delete cascade,
  member text not null default 'all' check (char_length(trim(member)) between 1 and 40),
  month_key text not null default '' check (month_key = '' or month_key ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  limit_amount numeric not null check (limit_amount > 0),
  alert_threshold integer not null default 80 check (alert_threshold between 1 and 100),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by_user text,
  user_id uuid default auth.uid() references auth.users(id) on delete set null
);

create unique index if not exists uq_budgets_active_scope
  on public.budgets (category_id, lower(trim(member)), month_key)
  where is_active = true;

create index if not exists idx_budgets_user_id on public.budgets (user_id);
create index if not exists idx_budgets_category_id on public.budgets (category_id);

alter table public.budgets enable row level security;

drop policy if exists "budgets_select_authenticated" on public.budgets;
drop policy if exists "budgets_insert_editors" on public.budgets;
drop policy if exists "budgets_update_editors" on public.budgets;
drop policy if exists "budgets_delete_editors" on public.budgets;

create policy "budgets_select_authenticated" on public.budgets
  for select to authenticated
  using ((select auth.uid()) is not null);

create policy "budgets_insert_editors" on public.budgets
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "budgets_update_editors" on public.budgets
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'editor'))
  with check ((select private.current_user_role()) in ('admin', 'editor'));

create policy "budgets_delete_editors" on public.budgets
  for delete to authenticated
  using ((select private.current_user_role()) in ('admin', 'editor'));

alter publication supabase_realtime add table public.budgets;
