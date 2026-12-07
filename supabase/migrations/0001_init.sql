-- Caliber Stage 1 schema: stores, staff, transfers, notices, audit log.
-- Every row belongs to one store. Row-level security lets signed-in staff
-- see only the stores they belong to. The public booking and tracking pages
-- run on the server with the service role and validate every input.

create extension if not exists pgcrypto;

create type public.transfer_status as enum ('expected', 'arrived', 'scheduled', 'done', 'cancelled');
create type public.member_role as enum ('owner', 'manager', 'clerk');

-- Stores --------------------------------------------------------------------

create table public.stores (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
  name text not null check (length(name) between 2 and 120),
  -- Name used inside texts and emails. Keep firearm words out (e.g. "Cedar Valley" not
  -- "Cedar Valley Firearms"): carriers filter firearm content.
  notice_name text not null check (length(notice_name) between 2 and 40),
  phone text,
  -- Shipping block the customer forwards to the seller (name, address, license number).
  ffl_ship_to text not null default '',
  timezone text not null default 'America/Chicago',
  transfer_fee_cents integer not null default 3500 check (transfer_fee_cents between 0 and 100000),
  free_storage_days integer not null default 14 check (free_storage_days between 0 and 365),
  -- Pickup start times by weekday, local time, e.g. {"mon":["11:00","16:30"]}
  pickup_hours jsonb not null default
    '{"mon":["11:00","16:30"],"tue":["11:00","16:30"],"wed":["11:00","16:30"],"thu":["11:00","16:30"],"fri":["11:00","16:30"],"sat":["10:00","13:00"]}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.store_members (
  store_id uuid not null references public.stores (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null default 'clerk',
  created_at timestamptz not null default now(),
  primary key (store_id, user_id)
);

-- Transfers -----------------------------------------------------------------

create table public.transfers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  number integer not null,
  -- Unguessable token for the customer's tracking link.
  public_token text not null unique default encode(gen_random_bytes(16), 'hex'),
  customer_name text not null check (length(customer_name) between 2 and 120),
  customer_phone text not null check (customer_phone ~ '^\+1[0-9]{10}$'),
  customer_email text check (customer_email is null or customer_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  firearm_type text not null check (firearm_type in ('handgun', 'long_gun')),
  item_description text not null check (length(item_description) between 2 and 200),
  source text check (length(source) <= 120),
  tracking text check (length(tracking) <= 80),
  status public.transfer_status not null default 'expected',
  pickup_at timestamptz,
  booked_at timestamptz not null default now(),
  arrived_at timestamptz,
  completed_at timestamptz,
  fee_cents integer not null default 0,
  fee_paid boolean not null default false,
  -- Counter checklist. Caliber stores only that each step was confirmed, never
  -- the Form 4473 or background check contents, which stay in the store's compliance system.
  checklist jsonb not null default '{"id_checked":false,"form_4473_done":false,"background_proceed":false}'::jsonb,
  notes text check (length(notes) <= 2000),
  updated_at timestamptz not null default now(),
  unique (store_id, number)
);

create index transfers_store_status_idx on public.transfers (store_id, status);
create index transfers_store_tracking_idx on public.transfers (store_id, upper(replace(tracking, ' ', '')));

-- Per-store transfer numbers starting at 1001.
create function public.assign_transfer_number() returns trigger
language plpgsql as $$
begin
  if new.number is null then
    perform pg_advisory_xact_lock(hashtext(new.store_id::text));
    select coalesce(max(number), 1000) + 1 into new.number
      from public.transfers where store_id = new.store_id;
  end if;
  return new;
end $$;

create trigger transfers_number before insert on public.transfers
  for each row execute function public.assign_transfer_number();

-- Status rules: only forward moves, and pickup only with a complete checklist.
create function public.check_transfer_update() returns trigger
language plpgsql as $$
declare
  rank_old int := array_position(array['expected','arrived','scheduled','done'], old.status::text);
  rank_new int := array_position(array['expected','arrived','scheduled','done'], new.status::text);
begin
  if new.store_id <> old.store_id or new.number <> old.number or new.public_token <> old.public_token then
    raise exception 'store, number and token cannot change';
  end if;
  if old.status in ('done', 'cancelled') and new.status <> old.status then
    raise exception 'closed transfers cannot be reopened';
  end if;
  if new.status <> 'cancelled' and rank_new < rank_old then
    raise exception 'status can only move forward';
  end if;
  if new.status = 'arrived' and old.status = 'expected' then
    new.arrived_at := coalesce(new.arrived_at, now());
  end if;
  if new.status = 'scheduled' and new.pickup_at is null then
    raise exception 'a scheduled pickup needs a time';
  end if;
  if new.status = 'done' and old.status <> 'done' then
    if not (coalesce((new.checklist->>'id_checked')::boolean, false)
        and coalesce((new.checklist->>'form_4473_done')::boolean, false)
        and coalesce((new.checklist->>'background_proceed')::boolean, false)) then
      raise exception 'complete the counter checklist before pickup';
    end if;
    new.arrived_at := coalesce(new.arrived_at, now());
    new.completed_at := now();
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger transfers_rules before update on public.transfers
  for each row execute function public.check_transfer_update();

-- Notices and audit log -----------------------------------------------------

create table public.notices (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  transfer_id uuid references public.transfers (id) on delete cascade,
  channel text not null check (channel in ('sms', 'email')),
  template text not null,
  body text not null,
  status text not null default 'sent' check (status in ('sent', 'failed', 'skipped')),
  error text,
  sent_at timestamptz not null default now()
);

create index notices_transfer_idx on public.notices (transfer_id, sent_at);

create table public.audit_log (
  id bigserial primary key,
  store_id uuid not null references public.stores (id) on delete cascade,
  transfer_id uuid references public.transfers (id) on delete set null,
  actor uuid,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);

create index audit_store_at_idx on public.audit_log (store_id, at desc);

create function public.audit_transfer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.audit_log (store_id, transfer_id, actor, action, detail)
    values (new.store_id, new.id, auth.uid(), 'transfer.created',
            jsonb_build_object('number', new.number, 'status', new.status));
  elsif new.status is distinct from old.status
     or new.pickup_at is distinct from old.pickup_at
     or new.checklist is distinct from old.checklist
     or new.tracking is distinct from old.tracking then
    insert into public.audit_log (store_id, transfer_id, actor, action, detail)
    values (new.store_id, new.id, auth.uid(), 'transfer.updated',
            jsonb_build_object('from', old.status, 'to', new.status,
                               'pickup_at', new.pickup_at, 'checklist', new.checklist,
                               'tracking_changed', new.tracking is distinct from old.tracking));
  end if;
  return new;
end $$;

create trigger transfers_audit after insert or update on public.transfers
  for each row execute function public.audit_transfer();

-- Row-level security --------------------------------------------------------

create function public.is_store_member(target uuid, roles public.member_role[] default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.store_members m
    where m.store_id = target and m.user_id = auth.uid()
      and (roles is null or m.role = any (roles))
  );
$$;

alter table public.stores enable row level security;
alter table public.store_members enable row level security;
alter table public.transfers enable row level security;
alter table public.notices enable row level security;
alter table public.audit_log enable row level security;

create policy stores_read on public.stores for select to authenticated
  using (public.is_store_member(id));
create policy stores_edit on public.stores for update to authenticated
  using (public.is_store_member(id, array['owner','manager']::public.member_role[]))
  with check (public.is_store_member(id, array['owner','manager']::public.member_role[]));

create policy members_read on public.store_members for select to authenticated
  using (public.is_store_member(store_id));
create policy members_manage on public.store_members for all to authenticated
  using (public.is_store_member(store_id, array['owner']::public.member_role[]))
  with check (public.is_store_member(store_id, array['owner']::public.member_role[]));

create policy transfers_read on public.transfers for select to authenticated
  using (public.is_store_member(store_id));
create policy transfers_insert on public.transfers for insert to authenticated
  with check (public.is_store_member(store_id));
create policy transfers_update on public.transfers for update to authenticated
  using (public.is_store_member(store_id))
  with check (public.is_store_member(store_id));
-- No delete policy: transfers are cancelled, never deleted.

create policy notices_read on public.notices for select to authenticated
  using (public.is_store_member(store_id));
create policy notices_insert on public.notices for insert to authenticated
  with check (public.is_store_member(store_id));

create policy audit_read on public.audit_log for select to authenticated
  using (public.is_store_member(store_id, array['owner','manager']::public.member_role[]));
-- Audit rows are written only by the trigger above; no insert, update or delete policy.

-- Store creation: the signed-in user becomes the owner. Runs as definer so the
-- membership row can be written before the user is a member.
create function public.create_store(p_slug text, p_name text, p_notice_name text, p_ffl_ship_to text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  insert into public.stores (slug, name, notice_name, ffl_ship_to)
    values (lower(p_slug), p_name, p_notice_name, coalesce(p_ffl_ship_to, ''))
    returning id into sid;
  insert into public.store_members (store_id, user_id, role) values (sid, auth.uid(), 'owner');
  return sid;
end $$;

revoke execute on function public.create_store(text, text, text, text) from public, anon;
grant execute on function public.create_store(text, text, text, text) to authenticated;

revoke all on public.audit_log from anon;
revoke all on public.transfers, public.notices, public.store_members, public.stores from anon;
