-- Update 0004: two-step sign-in, safety settings, sign-in records, pickup safety checks,
-- inventory, and repair and gunsmithing work tickets.
-- Run once in the Supabase SQL Editor, after 0001, 0002 and 0003.

-- This update reads Supabase's two-step sign-in records. If it can't, it stops here
-- and nothing is changed.
do $$ begin
  perform 1 from auth.mfa_factors limit 1;
  perform auth.jwt();
end $$;

-- 1. Two-step sign-in and store safety settings ---------------------------------

alter table public.stores
  -- Every staff member must enter a code from an authenticator app to open this store.
  add column require_mfa boolean not null default false,
  -- Sign staff out after this many minutes without activity (0 = off). For shared counter computers.
  add column idle_timeout_minutes integer not null default 0 check (idle_timeout_minutes between 0 and 480),
  -- Release a delayed background check on its transfer date without waiting for a proceed.
  add column allow_default_proceed boolean not null default false;

-- 'aal2' once the person entered an authenticator code this session, otherwise 'aal1'.
create function public.session_aal() returns text
language sql stable set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1');
$$;

-- Whether someone has a working authenticator app set up.
create function public.has_two_step(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from auth.mfa_factors f where f.user_id = uid and f.status = 'verified');
$$;

-- Store access also needs an authenticator code this session when the store requires one,
-- or when the person has set up two-step sign-in, so a stolen password alone opens nothing.
-- Every row-level security rule goes through this function.
create or replace function public.is_store_member(target uuid, roles public.member_role[] default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.store_members m join public.stores s on s.id = m.store_id
    where m.store_id = target and m.user_id = auth.uid()
      and (roles is null or m.role = any (roles))
      and (public.session_aal() = 'aal2' or not (s.require_mfa or public.has_two_step(m.user_id)))
  );
$$;

-- People always see their own memberships, so the app can ask for a code first.
create policy members_read_self on public.store_members for select to authenticated
  using (user_id = auth.uid());

-- The signed-in person's stores, including ones that need an authenticator code first.
create function public.my_memberships()
returns table (store_id uuid, store_name text, role public.member_role, require_mfa boolean)
language sql stable security definer set search_path = public as $$
  select m.store_id, s.name, m.role, s.require_mfa
  from public.store_members m join public.stores s on s.id = m.store_id
  where m.user_id = auth.uid()
  order by m.created_at;
$$;

-- Safety settings change only through set_store_safety, by an owner.
create function public.guard_store_safety() returns trigger
language plpgsql as $$
begin
  if (new.require_mfa, new.idle_timeout_minutes, new.allow_default_proceed)
       is distinct from (old.require_mfa, old.idle_timeout_minutes, old.allow_default_proceed)
     and current_user in ('authenticated', 'anon') then
    raise exception 'change safety settings with set_store_safety';
  end if;
  return new;
end $$;

create trigger stores_safety_guard before update on public.stores
  for each row execute function public.guard_store_safety();

create function public.set_store_safety(p_store uuid, p_require_mfa boolean, p_idle_minutes integer,
                                        p_allow_default_proceed boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if not public.is_store_member(p_store, array['owner']::public.member_role[]) then
    raise exception 'only a store owner can change safety settings';
  end if;
  if coalesce(p_require_mfa, false) and public.session_aal() <> 'aal2' then
    raise exception 'set up two-step sign-in for yourself first';
  end if;
  if p_idle_minutes is null or p_idle_minutes not in (0, 5, 10, 15, 30, 60, 120, 240) then
    raise exception 'pick an auto sign-out time from the list';
  end if;
  update public.stores
     set require_mfa = coalesce(p_require_mfa, false),
         idle_timeout_minutes = p_idle_minutes,
         allow_default_proceed = coalesce(p_allow_default_proceed, false)
   where id = p_store;
end $$;

-- Team list with two-step status and last sign-in, for owners and managers.
create function public.store_team_safety(p_store uuid)
returns table (user_id uuid, email text, role public.member_role, has_two_step boolean, last_sign_in_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.user_id, u.email::text, m.role, public.has_two_step(m.user_id), u.last_sign_in_at
  from public.store_members m join auth.users u on u.id = m.user_id
  where m.store_id = p_store
    and public.is_store_member(p_store, array['owner','manager']::public.member_role[])
  order by m.created_at;
$$;

-- Whether the signed-in owner may clear a staff member's authenticator (a lost phone).
-- Owners must have two-step on themselves. Only for people who are not owners and who
-- work only at stores this owner owns.
create function public.can_reset_two_step(p_store uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.session_aal() = 'aal2'
     and public.is_store_member(p_store, array['owner']::public.member_role[])
     and p_user is distinct from auth.uid()
     and exists (select 1 from public.store_members m
                 where m.store_id = p_store and m.user_id = p_user and m.role <> 'owner')
     and not exists (
       select 1 from public.store_members m
       where m.user_id = p_user
         and not exists (select 1 from public.store_members o
                         where o.store_id = m.store_id and o.user_id = auth.uid() and o.role = 'owner'));
$$;

-- Checks the reset is allowed and records it. Returns the person's email.
create function public.begin_two_step_reset(p_store uuid, p_user uuid) returns text
language plpgsql security definer set search_path = public as $$
declare target_email text;
begin
  if not public.can_reset_two_step(p_store, p_user) then
    raise exception 'you cannot reset two-step sign-in for this person';
  end if;
  select email into target_email from auth.users where id = p_user;
  insert into public.audit_log (store_id, actor, action, detail)
  values (p_store, auth.uid(), 'member.two_step_reset', jsonb_build_object('email', target_email));
  return target_email;
end $$;

-- 2. Sign-in records -------------------------------------------------------------

-- Sign-ins and two-step changes go in the activity log of each of the person's stores.
create function public.record_security_event(p_event text, p_ip text default null, p_device text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if p_event not in ('sign_in', 'two_step_ok', 'two_step_failed', 'two_step_added', 'two_step_removed', 'idle_sign_out') then
    raise exception 'unknown security event';
  end if;
  insert into public.audit_log (store_id, actor, action, detail)
  select m.store_id, auth.uid(), 'auth.' || p_event,
         jsonb_strip_nulls(jsonb_build_object('ip', left(p_ip, 64), 'device', left(p_device, 120)))
  from public.store_members m where m.user_id = auth.uid();
end $$;

-- 3. Activity log for settings, team and invites ---------------------------------

create function public.audit_store() returns trigger
language plpgsql security definer set search_path = public as $$
declare changes jsonb;
begin
  select jsonb_object_agg(n.key,
           case when n.key in ('ffl_ship_to', 'pickup_hours') then to_jsonb('changed'::text) else n.value end)
    into changes
  from jsonb_each(to_jsonb(new)) n
  where n.value is distinct from (to_jsonb(old) -> n.key);
  if changes is not null then
    insert into public.audit_log (store_id, actor, action, detail)
    values (new.id, auth.uid(), 'store.updated', jsonb_build_object('changes', changes));
  end if;
  return null;
end $$;

create trigger stores_audit after update on public.stores
  for each row execute function public.audit_store();

create function public.audit_member() returns trigger
language plpgsql security definer set search_path = public as $$
declare sid uuid := coalesce(new.store_id, old.store_id); uemail text;
begin
  if not exists (select 1 from public.stores where id = sid) then return null; end if;
  select email into uemail from auth.users where id = coalesce(new.user_id, old.user_id);
  if tg_op = 'INSERT' then
    insert into public.audit_log (store_id, actor, action, detail)
    values (sid, auth.uid(), 'member.added', jsonb_build_object('email', uemail, 'role', new.role));
  elsif tg_op = 'UPDATE' then
    if new.role is distinct from old.role then
      insert into public.audit_log (store_id, actor, action, detail)
      values (sid, auth.uid(), 'member.role_changed', jsonb_build_object('email', uemail, 'from', old.role, 'to', new.role));
    end if;
  else
    insert into public.audit_log (store_id, actor, action, detail)
    values (sid, auth.uid(), 'member.removed', jsonb_build_object('email', uemail, 'role', old.role));
  end if;
  return null;
end $$;

create trigger store_members_audit after insert or update or delete on public.store_members
  for each row execute function public.audit_member();

create function public.audit_invite() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.audit_log (store_id, actor, action, detail)
    values (new.store_id, auth.uid(), 'invite.sent', jsonb_build_object('email', new.email, 'role', new.role));
  elsif old.accepted_at is null and exists (select 1 from public.stores where id = old.store_id) then
    insert into public.audit_log (store_id, actor, action, detail)
    values (old.store_id, auth.uid(), 'invite.cancelled', jsonb_build_object('email', old.email, 'role', old.role));
  end if;
  return null;
end $$;

create trigger store_invites_audit after insert or delete on public.store_invites
  for each row execute function public.audit_invite();

-- 4. Pickup safety checks ----------------------------------------------------------
-- The background check result locks the pickup: a denial blocks it, a check is good for
-- 30 days from the first contact (27 CFR 478.102), and a delayed check waits for a
-- proceed unless the owner allows release on its transfer date.

alter table public.transfers
  add column nics_result text check (nics_result in ('proceed', 'delayed', 'denied', 'permit')),
  add column nics_contacted_on date,
  add column nics_transfer_date date,
  add constraint transfers_nics_date_recorded
    check (nics_result is null or nics_result = 'permit' or nics_contacted_on is not null);

create or replace function public.check_transfer_update() returns trigger
language plpgsql as $$
declare
  rank_old int := array_position(array['expected','arrived','scheduled','done'], old.status::text);
  rank_new int := array_position(array['expected','arrived','scheduled','done'], new.status::text);
  today date;
  default_ok boolean;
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
  select (now() at time zone s.timezone)::date, s.allow_default_proceed into today, default_ok
    from public.stores s where s.id = new.store_id;
  today := coalesce(today, current_date);
  default_ok := coalesce(default_ok, false);
  if new.nics_contacted_on is distinct from old.nics_contacted_on and new.nics_contacted_on > today then
    raise exception 'the background check date cannot be in the future';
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
    if new.nics_result = 'denied' then
      raise exception 'a denied background check blocks this pickup';
    end if;
    if new.nics_result in ('proceed', 'delayed') and today - new.nics_contacted_on > 30 then
      raise exception 'the background check is more than 30 days old: run a new one';
    end if;
    if new.nics_result = 'delayed' then
      if not default_ok then
        raise exception 'a delayed background check needs a proceed before pickup';
      end if;
      if new.nics_transfer_date is null or today < new.nics_transfer_date then
        raise exception 'a delayed background check cannot be released before its transfer date';
      end if;
    end if;
    new.arrived_at := coalesce(new.arrived_at, now());
    new.completed_at := now();
  end if;
  new.updated_at := now();
  return new;
end $$;

create or replace function public.audit_transfer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.audit_log (store_id, transfer_id, actor, action, detail)
    values (new.store_id, new.id, auth.uid(), 'transfer.created',
            jsonb_build_object('number', new.number, 'status', new.status, 'sms_consent', new.sms_consent,
                               'sms_consent_source', new.sms_consent_source));
  elsif new.status is distinct from old.status
     or new.pickup_at is distinct from old.pickup_at
     or new.checklist is distinct from old.checklist
     or new.tracking is distinct from old.tracking
     or new.notes is distinct from old.notes
     or new.fee_paid is distinct from old.fee_paid
     or new.sms_consent is distinct from old.sms_consent
     or new.sms_opted_out_at is distinct from old.sms_opted_out_at
     or new.nics_result is distinct from old.nics_result
     or new.nics_contacted_on is distinct from old.nics_contacted_on
     or new.nics_transfer_date is distinct from old.nics_transfer_date then
    insert into public.audit_log (store_id, transfer_id, actor, action, detail)
    values (new.store_id, new.id, auth.uid(), 'transfer.updated',
            jsonb_build_object('number', new.number, 'from', old.status, 'to', new.status,
                               'pickup_at', new.pickup_at, 'checklist', new.checklist,
                               'tracking_changed', new.tracking is distinct from old.tracking,
                               'notes_changed', new.notes is distinct from old.notes,
                               'fee_paid', new.fee_paid,
                               'sms_consent', new.sms_consent,
                               'sms_consent_source', new.sms_consent_source,
                               'sms_opted_out', new.sms_opted_out_at is not null,
                               'nics_result', new.nics_result,
                               'nics_contacted_on', new.nics_contacted_on,
                               'nics_transfer_date', new.nics_transfer_date));
  end if;
  return new;
end $$;

-- 5. Work tickets (repairs, gunsmithing, cleaning, installs) ----------------------

create table public.work_tickets (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  number integer not null,
  -- Unguessable token for the customer's status link.
  public_token text not null unique default encode(gen_random_bytes(16), 'hex'),
  status text not null default 'open'
    check (status in ('open', 'in_progress', 'waiting_parts', 'ready', 'picked_up', 'cancelled')),
  category text not null default 'repair'
    check (category in ('repair', 'gunsmithing', 'cleaning', 'install', 'custom', 'other')),
  customer_name text not null check (length(customer_name) between 2 and 120),
  customer_phone text not null check (customer_phone ~ '^\+1[0-9]{10}$'),
  customer_email text check (customer_email is null or customer_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  item_description text not null check (length(item_description) between 2 and 200),
  serial text check (length(serial) <= 60),
  -- A firearm (not just a part or optic): held overnight it goes in the A&D book, and it
  -- goes back only to the person who left it.
  is_firearm boolean not null default true,
  work_requested text not null check (length(work_requested) between 2 and 2000),
  work_done text check (length(work_done) <= 4000),
  assigned_to uuid references auth.users (id) on delete set null,
  promised_on date,
  estimate_cents integer check (estimate_cents between 0 and 10000000),
  final_cents integer check (final_cents between 0 and 10000000),
  paid boolean not null default false,
  logged_in_book boolean not null default false,
  returned_to_owner_checked boolean not null default false,
  received_at timestamptz not null default now(),
  ready_at timestamptz,
  closed_at timestamptz,
  updated_at timestamptz not null default now(),
  sms_consent boolean not null default false,
  sms_consent_at timestamptz,
  sms_consent_source text check (sms_consent_source in ('booking_page', 'tracking_page', 'staff')),
  sms_consent_text text check (length(sms_consent_text) <= 1000),
  sms_opted_out_at timestamptz,
  unique (store_id, number),
  unique (id, store_id),
  constraint work_tickets_sms_consent_recorded
    check (not sms_consent or (sms_consent_at is not null and sms_consent_source is not null and sms_consent_text is not null))
);

create index work_tickets_store_status_idx on public.work_tickets (store_id, status);

create function public.ticket_before_insert() returns trigger
language plpgsql as $$
begin
  if new.number is null then
    perform pg_advisory_xact_lock(hashtext('work_tickets:' || new.store_id::text));
    select coalesce(max(number), 1000) + 1 into new.number
      from public.work_tickets where store_id = new.store_id;
  end if;
  if new.status not in ('open', 'in_progress', 'waiting_parts') then
    raise exception 'a new ticket starts open';
  end if;
  if new.assigned_to is not null and not exists (
       select 1 from public.store_members m where m.store_id = new.store_id and m.user_id = new.assigned_to) then
    raise exception 'assign the ticket to someone on your team';
  end if;
  new.received_at := now();
  new.ready_at := null;
  new.closed_at := null;
  new.updated_at := now();
  return new;
end $$;

create trigger work_tickets_insert before insert on public.work_tickets
  for each row execute function public.ticket_before_insert();

create function public.check_ticket_update() returns trigger
language plpgsql as $$
begin
  if new.store_id <> old.store_id or new.number <> old.number or new.public_token <> old.public_token
     or new.received_at <> old.received_at then
    raise exception 'store, number, token and drop-off time cannot change';
  end if;
  if old.status in ('picked_up', 'cancelled') and new.status <> old.status then
    raise exception 'closed tickets cannot be reopened';
  end if;
  if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null and not exists (
       select 1 from public.store_members m where m.store_id = new.store_id and m.user_id = new.assigned_to) then
    raise exception 'assign the ticket to someone on your team';
  end if;
  if new.status = 'ready' and old.status <> 'ready' then
    new.ready_at := now();
  end if;
  if new.status = 'picked_up' and old.status <> 'picked_up' then
    if new.is_firearm and not new.returned_to_owner_checked then
      raise exception 'check ID: a firearm goes back only to the person who left it';
    end if;
    new.ready_at := coalesce(new.ready_at, now());
    new.closed_at := now();
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    new.closed_at := now();
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger work_tickets_rules before update on public.work_tickets
  for each row execute function public.check_ticket_update();

-- The work log a ticket keeps: status changes, assignments, staff notes and parts used.
create table public.ticket_events (
  id bigserial primary key,
  store_id uuid not null references public.stores (id) on delete cascade,
  ticket_id uuid not null,
  kind text not null check (kind in ('created', 'status', 'assigned', 'note', 'part')),
  body text check (length(body) <= 2000),
  actor uuid default auth.uid(),
  at timestamptz not null default now(),
  foreign key (ticket_id, store_id) references public.work_tickets (id, store_id) on delete cascade
);

create index ticket_events_ticket_idx on public.ticket_events (ticket_id, at);

create function public.log_ticket() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.ticket_events (store_id, ticket_id, kind, actor)
    values (new.store_id, new.id, 'created', auth.uid());
    insert into public.audit_log (store_id, actor, action, detail)
    values (new.store_id, auth.uid(), 'ticket.created',
            jsonb_build_object('ticket_id', new.id, 'number', new.number, 'category', new.category,
                               'sms_consent', new.sms_consent));
    return null;
  end if;
  if new.status is distinct from old.status then
    insert into public.ticket_events (store_id, ticket_id, kind, body, actor)
    values (new.store_id, new.id, 'status', new.status, auth.uid());
  end if;
  if new.assigned_to is distinct from old.assigned_to then
    insert into public.ticket_events (store_id, ticket_id, kind, body, actor)
    values (new.store_id, new.id, 'assigned',
            coalesce((select email from auth.users where id = new.assigned_to), 'nobody'), auth.uid());
  end if;
  if (new.status, new.assigned_to, new.promised_on, new.estimate_cents, new.final_cents, new.paid,
      new.logged_in_book, new.returned_to_owner_checked, new.work_done, new.sms_consent, new.sms_opted_out_at)
     is distinct from
     (old.status, old.assigned_to, old.promised_on, old.estimate_cents, old.final_cents, old.paid,
      old.logged_in_book, old.returned_to_owner_checked, old.work_done, old.sms_consent, old.sms_opted_out_at) then
    insert into public.audit_log (store_id, actor, action, detail)
    values (new.store_id, auth.uid(), 'ticket.updated',
            jsonb_build_object('ticket_id', new.id, 'number', new.number, 'from', old.status, 'to', new.status,
                               'promised_on', new.promised_on, 'estimate_cents', new.estimate_cents,
                               'final_cents', new.final_cents, 'paid', new.paid,
                               'logged_in_book', new.logged_in_book,
                               'returned_to_owner_checked', new.returned_to_owner_checked,
                               'work_done_changed', new.work_done is distinct from old.work_done,
                               'sms_consent', new.sms_consent,
                               'sms_opted_out', new.sms_opted_out_at is not null));
  end if;
  return null;
end $$;

create trigger work_tickets_log after insert or update on public.work_tickets
  for each row execute function public.log_ticket();

-- Ticket notices sit with the transfer notices.
alter table public.notices
  add column ticket_id uuid,
  add constraint notices_ticket_fk foreign key (ticket_id, store_id)
    references public.work_tickets (id, store_id) on delete cascade;

create index notices_ticket_idx on public.notices (ticket_id, sent_at);

-- 6. Inventory ---------------------------------------------------------------------
-- Stock on hand, prices and locations. This is not the A&D bound book: firearms still
-- go in the store's bound book, which stays the official record.

create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  kind text not null default 'accessory'
    check (kind in ('firearm', 'ammunition', 'optic', 'part', 'accessory', 'apparel', 'other')),
  name text not null check (length(name) between 2 and 160),
  brand text check (length(brand) <= 80),
  model text check (length(model) <= 80),
  sku text check (length(sku) between 1 and 40),
  upc text check (upc ~ '^[0-9]{6,14}$'),
  caliber text check (length(caliber) <= 40),
  serial text check (length(serial) between 1 and 60),
  condition text not null default 'new' check (condition in ('new', 'used')),
  location text check (length(location) <= 60),
  cost_cents integer check (cost_cents between 0 and 100000000),
  price_cents integer check (price_cents between 0 and 100000000),
  quantity integer not null default 0 check (quantity >= 0),
  reorder_point integer check (reorder_point between 0 and 100000),
  received_on date not null default current_date,
  archived boolean not null default false,
  notes text check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, store_id),
  -- A firearm is one serialized item.
  constraint inventory_firearm_serial check (kind <> 'firearm' or (serial is not null and quantity <= 1))
);

create unique index inventory_items_sku_idx on public.inventory_items (store_id, lower(sku)) where sku is not null;
create index inventory_items_store_idx on public.inventory_items (store_id, archived, kind);
create index inventory_items_upc_idx on public.inventory_items (store_id, upc);
create index inventory_items_serial_idx on public.inventory_items (store_id, upper(serial));

-- Every change in stock is a move. Moves are never edited or deleted.
create table public.inventory_moves (
  id bigserial primary key,
  store_id uuid not null references public.stores (id) on delete cascade,
  item_id uuid not null,
  delta integer not null check (delta <> 0 and delta between -100000 and 100000),
  reason text not null check (reason in ('opening', 'received', 'returned', 'sold', 'used_in_repair', 'damaged',
                                         'lost_stolen', 'transferred_out', 'count', 'other')),
  note text check (length(note) <= 500),
  ticket_id uuid,
  unit_cost_cents integer check (unit_cost_cents between 0 and 100000000),
  quantity_after integer,
  actor uuid default auth.uid(),
  at timestamptz not null default now(),
  foreign key (item_id, store_id) references public.inventory_items (id, store_id) on delete cascade,
  foreign key (ticket_id, store_id) references public.work_tickets (id, store_id) on delete set null (ticket_id),
  constraint inventory_moves_sign check (
    (reason in ('opening', 'received', 'returned') and delta > 0)
    or (reason in ('sold', 'used_in_repair', 'damaged', 'lost_stolen', 'transferred_out') and delta < 0)
    or reason in ('count', 'other')),
  constraint inventory_moves_ticket check (ticket_id is null or reason in ('used_in_repair', 'returned'))
);

create index inventory_moves_item_idx on public.inventory_moves (item_id, at desc);
create index inventory_moves_store_idx on public.inventory_moves (store_id, at desc);

-- Stock changes only through moves; the opening count is written by the item's own trigger.
create function public.guard_inventory_item() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.store_id <> old.store_id then raise exception 'items cannot move between stores'; end if;
    if new.quantity <> old.quantity and current_user in ('authenticated', 'anon') then
      raise exception 'change stock with an adjustment';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger inventory_items_guard before insert or update on public.inventory_items
  for each row execute function public.guard_inventory_item();

create function public.audit_inventory_item() returns trigger
language plpgsql security definer set search_path = public as $$
declare changes jsonb;
begin
  if tg_op = 'INSERT' then
    if new.quantity > 0 then
      insert into public.inventory_moves (store_id, item_id, delta, reason, unit_cost_cents)
      values (new.store_id, new.id, new.quantity, 'opening', new.cost_cents);
    end if;
    insert into public.audit_log (store_id, actor, action, detail)
    values (new.store_id, auth.uid(), 'item.created',
            jsonb_strip_nulls(jsonb_build_object('item_id', new.id, 'name', new.name, 'kind', new.kind,
                                                 'serial', new.serial, 'quantity', new.quantity)));
    return null;
  end if;
  select jsonb_object_agg(n.key, jsonb_build_object('from', to_jsonb(old) -> n.key, 'to', n.value))
    into changes
  from jsonb_each(to_jsonb(new)) n
  where n.key not in ('quantity', 'updated_at', 'notes')
    and n.value is distinct from (to_jsonb(old) -> n.key);
  if changes is not null then
    insert into public.audit_log (store_id, actor, action, detail)
    values (new.store_id, auth.uid(), 'item.updated',
            jsonb_build_object('item_id', new.id, 'name', new.name, 'changes', changes));
  end if;
  return null;
end $$;

create trigger inventory_items_audit after insert or update on public.inventory_items
  for each row execute function public.audit_inventory_item();

-- Staff move stock only in their own stores (checked first, so nothing about another
-- store's stock shows in an error), and opening counts come only from the item's trigger.
create function public.guard_inventory_move() returns trigger
language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    if not public.is_store_member(new.store_id) then
      raise exception 'new row violates row-level security policy for table "inventory_moves"' using errcode = '42501';
    end if;
    if new.reason = 'opening' then
      raise exception 'record new stock as received';
    end if;
  end if;
  return new;
end $$;

create trigger inventory_moves_a_guard before insert on public.inventory_moves
  for each row execute function public.guard_inventory_move();

create function public.apply_inventory_move() returns trigger
language plpgsql security definer set search_path = public as $$
declare item public.inventory_items;
begin
  select * into item from public.inventory_items
   where id = new.item_id and store_id = new.store_id for update;
  if not found then raise exception 'item not found'; end if;
  new.actor := auth.uid();
  new.at := now();
  if new.reason = 'opening' then
    new.quantity_after := item.quantity;
    return new;
  end if;
  if item.quantity + new.delta < 0 then
    raise exception 'not enough stock: % on hand', item.quantity;
  end if;
  if item.kind = 'firearm' and item.quantity + new.delta > 1 then
    raise exception 'a serialized firearm is one item: quantity 0 or 1';
  end if;
  update public.inventory_items set quantity = quantity + new.delta where id = item.id;
  new.quantity_after := item.quantity + new.delta;
  return new;
end $$;

create trigger inventory_moves_b_apply before insert on public.inventory_moves
  for each row execute function public.apply_inventory_move();

create function public.log_inventory_move() returns trigger
language plpgsql security definer set search_path = public as $$
declare item public.inventory_items;
begin
  if new.reason = 'opening' then return null; end if;
  select * into item from public.inventory_items where id = new.item_id;
  insert into public.audit_log (store_id, actor, action, detail)
  values (new.store_id, new.actor,
          case when new.reason = 'lost_stolen' then 'item.lost_stolen' else 'item.stock' end,
          jsonb_strip_nulls(jsonb_build_object('item_id', item.id, 'name', item.name, 'kind', item.kind,
                                               'serial', item.serial, 'delta', new.delta, 'reason', new.reason,
                                               'quantity_after', new.quantity_after, 'ticket_id', new.ticket_id)));
  if new.ticket_id is not null then
    insert into public.ticket_events (store_id, ticket_id, kind, body, actor)
    values (new.store_id, new.ticket_id, 'part',
            case when new.delta < 0 then 'Used ' || (-new.delta) || ' x ' || item.name
                 else 'Returned ' || new.delta || ' x ' || item.name || ' to stock' end,
            new.actor);
  end if;
  return null;
end $$;

create trigger inventory_moves_log after insert on public.inventory_moves
  for each row execute function public.log_inventory_move();

-- 7. Row-level security for the new tables ------------------------------------------

alter table public.work_tickets enable row level security;
alter table public.ticket_events enable row level security;
alter table public.inventory_items enable row level security;
alter table public.inventory_moves enable row level security;

create policy tickets_read on public.work_tickets for select to authenticated
  using (public.is_store_member(store_id));
create policy tickets_insert on public.work_tickets for insert to authenticated
  with check (public.is_store_member(store_id));
create policy tickets_update on public.work_tickets for update to authenticated
  using (public.is_store_member(store_id))
  with check (public.is_store_member(store_id));
-- No delete policy: tickets are cancelled, never deleted.

create policy ticket_events_read on public.ticket_events for select to authenticated
  using (public.is_store_member(store_id));
-- Staff add notes; everything else in the work log is written by triggers.
create policy ticket_events_note on public.ticket_events for insert to authenticated
  with check (kind = 'note' and actor = auth.uid() and public.is_store_member(store_id));

create policy inventory_read on public.inventory_items for select to authenticated
  using (public.is_store_member(store_id));
create policy inventory_insert on public.inventory_items for insert to authenticated
  with check (public.is_store_member(store_id));
create policy inventory_update on public.inventory_items for update to authenticated
  using (public.is_store_member(store_id))
  with check (public.is_store_member(store_id));
-- No delete policy: items are archived, never deleted.

create policy inventory_moves_read on public.inventory_moves for select to authenticated
  using (public.is_store_member(store_id));
create policy inventory_moves_insert on public.inventory_moves for insert to authenticated
  with check (public.is_store_member(store_id));
-- No update or delete policy: moves are permanent.

revoke all on public.work_tickets, public.ticket_events, public.inventory_items, public.inventory_moves from anon;

-- 8. Who may call the new functions -------------------------------------------------

revoke execute on function public.has_two_step(uuid) from public, anon, authenticated;
revoke execute on function public.session_aal() from public, anon;
grant execute on function public.session_aal() to authenticated;

revoke execute on function public.my_memberships() from public, anon;
grant execute on function public.my_memberships() to authenticated;
revoke execute on function public.set_store_safety(uuid, boolean, integer, boolean) from public, anon;
grant execute on function public.set_store_safety(uuid, boolean, integer, boolean) to authenticated;
revoke execute on function public.store_team_safety(uuid) from public, anon;
grant execute on function public.store_team_safety(uuid) to authenticated;
revoke execute on function public.can_reset_two_step(uuid, uuid) from public, anon;
grant execute on function public.can_reset_two_step(uuid, uuid) to authenticated;
revoke execute on function public.begin_two_step_reset(uuid, uuid) from public, anon;
grant execute on function public.begin_two_step_reset(uuid, uuid) to authenticated;
revoke execute on function public.record_security_event(text, text, text) from public, anon;
grant execute on function public.record_security_event(text, text, text) to authenticated;
