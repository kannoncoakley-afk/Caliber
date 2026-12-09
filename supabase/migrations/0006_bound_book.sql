-- Update 0006: the electronic bound book (the firearms acquisition and disposition record).
-- Run once in the Supabase SQL Editor, after 0001, 0002, 0003, 0004 and 0005.
--
-- One line per firearm, as 27 CFR 478.125(e) lays out a dealer's book: what the firearm is,
-- when and from whom the store received it, and when and to whom it went.
--
-- Lines are never deleted. Once written, a line changes only in two ways:
--   * book_dispose records where it went, once.
--   * book_correct fixes a mistake, by an owner or manager, with a reason. Each correction
--     keeps the values it replaced, who made it and when, so the book can show the lines as
--     first written, as corrected, or the corrections alone (ATF Ruling 2016-1).
--
-- A store's owner turns the book on in Settings. Until then nothing changes for that store.

-- Already run, or 0005 not run yet? Stop here with a plain message. (A run that stops changes nothing.)
do $$
begin
  if to_regclass('public.book_entries') is not null then
    raise exception 'Update 0006 is already in this database, so there is nothing to do.';
  end if;
  if to_regprocedure('public.delete_demo_store(uuid)') is null then
    raise exception 'Run update 0005 (0005_demo_stores.sql) first, then run this one.';
  end if;
end $$;

-- 1. Store settings -----------------------------------------------------------------

alter table public.stores
  -- Caliber is this store's A&D bound book.
  add column book_enabled boolean not null default false,
  add column book_started_at timestamptz,
  -- The store numbers its Forms 4473 and files them in that order, so a sale may be
  -- recorded with the 4473 number instead of the buyer's address (27 CFR 478.125(e)).
  add column book_numbered_4473 boolean not null default false,
  -- The store's license number, printed at the top of the book.
  add column license_number text check (license_number ~ '^[0-9A-Z][0-9A-Z-]{4,24}$');

-- Bound book settings change only through set_book_settings, by the owner.
create function public.guard_store_book() returns trigger
language plpgsql as $$
begin
  if (new.book_enabled, new.book_started_at, new.book_numbered_4473, new.license_number)
       is distinct from (old.book_enabled, old.book_started_at, old.book_numbered_4473, old.license_number)
     and current_user in ('authenticated', 'anon') then
    raise exception 'change bound book settings with set_book_settings';
  end if;
  return new;
end $$;

create trigger stores_book_guard before update on public.stores
  for each row execute function public.guard_store_book();

create function public.set_book_settings(p_store uuid, p_enabled boolean, p_numbered_4473 boolean,
                                         p_license_number text) returns void
language plpgsql security definer set search_path = public as $$
declare lic text := nullif(upper(regexp_replace(coalesce(p_license_number, ''), '\s', '', 'g')), '');
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if not public.is_store_member(p_store, array['owner']::public.member_role[]) then
    raise exception 'only the owner can change bound book settings';
  end if;
  if lic is not null and lic !~ '^[0-9A-Z][0-9A-Z-]{4,24}$' then
    raise exception 'check the license number';
  end if;
  update public.stores set
    book_enabled = coalesce(p_enabled, false),
    book_started_at = case when coalesce(p_enabled, false) then coalesce(book_started_at, now()) else book_started_at end,
    book_numbered_4473 = coalesce(p_numbered_4473, false),
    license_number = lic
  where id = p_store;
end $$;

-- Transfers get the (id, store_id) key the other tables already have, so a book line can
-- point at a transfer in its own store only.
alter table public.transfers add constraint transfers_id_store_key unique (id, store_id);

-- 2. The book -----------------------------------------------------------------------

create table public.book_entries (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  -- Line number in this store's book: 1, 2, 3...
  number integer not null,

  -- Description of the firearm. "Privately made firearm (PMF)" goes in manufacturer.
  manufacturer text not null check (length(manufacturer) between 1 and 120),
  importer text check (length(importer) between 1 and 120),
  model text not null check (length(model) between 1 and 80),
  serial text not null check (length(serial) between 1 and 60),
  type text not null check (length(type) between 2 and 40),
  caliber text not null check (length(caliber) between 1 and 40),

  -- Receipt: name and address, or name and license number, of the person received from.
  acquired_on date not null check (acquired_on >= date '1900-01-01'),
  acquired_from_name text not null check (length(acquired_from_name) between 2 and 160),
  acquired_from_address text check (length(acquired_from_address) between 5 and 300),
  acquired_from_license text check (length(acquired_from_license) between 5 and 40),

  -- Disposition: name and address, name and license number, or (for a store that numbers
  -- its 4473s) the Form 4473 number. Lost or stolen: the ATF incident number goes in the
  -- address.
  disposed_on date,
  disposed_kind text check (disposed_kind in ('sale', 'licensee', 'return', 'lost_stolen', 'other')),
  disposed_to_name text check (length(disposed_to_name) between 2 and 160),
  disposed_to_address text check (length(disposed_to_address) between 5 and 300),
  disposed_to_license text check (length(disposed_to_license) between 5 and 40),
  disposed_4473 text check (length(disposed_4473) between 1 and 40),

  -- Where the line came from in Caliber.
  transfer_id uuid,
  ticket_id uuid,
  item_id uuid,
  -- A firearm already on hand when the store switched from a paper book: where it is in
  -- that book (e.g. "Paper book page 12, line 7"). Its dates come from the paper book.
  brought_forward text check (length(brought_forward) between 2 and 200),
  note text check (length(note) between 1 and 500),

  -- Who wrote each half and when, so late entries show.
  entered_at timestamptz not null default now(),
  entered_by uuid default auth.uid(),
  disposed_entered_at timestamptz,
  disposed_entered_by uuid,

  unique (store_id, number),
  unique (id, store_id),
  foreign key (transfer_id, store_id) references public.transfers (id, store_id),
  foreign key (ticket_id, store_id) references public.work_tickets (id, store_id),
  foreign key (item_id, store_id) references public.inventory_items (id, store_id),
  constraint book_acquired_from check (acquired_from_address is not null or acquired_from_license is not null),
  constraint book_disposition_complete check (
    (disposed_on is null and disposed_kind is null and disposed_to_name is null and disposed_to_address is null
     and disposed_to_license is null and disposed_4473 is null and disposed_entered_at is null
     and disposed_entered_by is null)
    or (disposed_on is not null and disposed_kind is not null and disposed_to_name is not null
        and disposed_entered_at is not null and disposed_on >= acquired_on
        and case disposed_kind
              when 'licensee' then disposed_to_license is not null
              when 'sale' then disposed_to_address is not null or disposed_4473 is not null
              else disposed_to_address is not null or disposed_to_license is not null
            end))
);

create index book_entries_serial_idx on public.book_entries (store_id, upper(serial));
create index book_entries_on_hand_list_idx on public.book_entries (store_id, number) where disposed_on is null;
create index book_entries_transfer_idx on public.book_entries (transfer_id) where transfer_id is not null;
create index book_entries_ticket_idx on public.book_entries (ticket_id) where ticket_id is not null;
create index book_entries_item_idx on public.book_entries (item_id) where item_id is not null;
-- The same firearm can't be on hand twice. Old guns with no serial number are left out.
create unique index book_entries_on_hand_idx on public.book_entries (store_id, upper(serial), lower(manufacturer))
  where disposed_on is null
    and upper(serial) not in ('NSN', 'NONE', 'N/A', 'NA', 'NO SERIAL', 'NO SN', 'UNKNOWN');
-- An inventory firearm is on hand in the book at most once.
create unique index book_entries_item_on_hand_idx on public.book_entries (item_id)
  where disposed_on is null and item_id is not null;

-- Corrections: the values each one replaced and why. Never edited or deleted.
create table public.book_corrections (
  id bigserial primary key,
  store_id uuid not null references public.stores (id) on delete cascade,
  entry_id uuid not null,
  reason text not null check (length(reason) between 3 and 500),
  before jsonb not null,
  after jsonb not null,
  actor uuid default auth.uid(),
  at timestamptz not null default now(),
  foreign key (entry_id, store_id) references public.book_entries (id, store_id)
);

create index book_corrections_entry_idx on public.book_corrections (entry_id, at);
create index book_corrections_store_idx on public.book_corrections (store_id, at desc);

-- 3. Writing a line -----------------------------------------------------------------

-- Why a disposition can't be recorded as given, in plain words, or null when it can.
create function public.book_disposition_problem(p_kind text, p_name text, p_address text, p_license text,
                                                p_4473 text, p_numbered_4473 boolean) returns text
language sql immutable as $$
  select case
    when p_kind is null or p_kind not in ('sale', 'licensee', 'return', 'lost_stolen', 'other')
      then 'pick what happened to the firearm'
    when p_name is null or length(p_name) < 2 then 'add who it went to'
    when p_kind = 'licensee' and p_license is null then 'add their license number'
    when p_kind = 'sale' and p_address is null and p_4473 is null then 'add the buyer''s address or the 4473 number'
    when p_kind = 'sale' and p_address is null and not coalesce(p_numbered_4473, false)
      then 'add the buyer''s address (the 4473 number alone is only for stores that number and file their 4473s in order)'
    when p_kind = 'lost_stolen' and p_address is null then 'add the ATF incident number'
    when p_kind in ('return', 'other') and p_address is null and p_license is null
      then 'add their address or license number'
  end;
$$;

-- New lines: staff of the store, numbered in order, stamped now, dates not in the future.
-- In a real store the disposition is recorded later, with book_dispose. A demo store's
-- sample lines keep the dates they're made with (never later than now).
create function public.book_before_insert() returns trigger
language plpgsql as $$
declare s public.stores; today date;
begin
  if current_user in ('authenticated', 'anon') and not public.is_store_member(new.store_id) then
    raise exception 'new row violates row-level security policy for table "book_entries"' using errcode = '42501';
  end if;
  select * into s from public.stores where id = new.store_id;
  if not s.book_enabled then
    raise exception 'turn on the bound book in Settings first';
  end if;
  today := (now() at time zone s.timezone)::date;
  if new.acquired_on > today then
    raise exception 'the date received cannot be in the future';
  end if;
  perform pg_advisory_xact_lock(hashtext('book_entries:' || new.store_id::text));
  select coalesce(max(number), 0) + 1 into new.number from public.book_entries where store_id = new.store_id;
  new.entered_by := auth.uid();
  if s.is_demo then
    new.entered_at := least(coalesce(new.entered_at, now()), now());
    if new.disposed_on is not null then
      if new.disposed_on > today then raise exception 'the disposition date cannot be in the future'; end if;
      new.disposed_entered_at := least(coalesce(new.disposed_entered_at, now()), now());
      new.disposed_entered_by := auth.uid();
    end if;
  else
    new.entered_at := now();
    if num_nonnulls(new.disposed_on, new.disposed_kind, new.disposed_to_name, new.disposed_to_address,
                    new.disposed_to_license, new.disposed_4473, new.disposed_entered_at, new.disposed_entered_by) > 0 then
      raise exception 'record the disposition with book_dispose';
    end if;
  end if;
  return new;
end $$;

create trigger book_entries_a_insert before insert on public.book_entries
  for each row execute function public.book_before_insert();

-- Changes go only through book_dispose and book_correct (which set caliber.book_change
-- for their own update), and never touch a line's number, store, links or entry stamp.
create function public.guard_book_update() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('caliber.book_change', true), '') <> 'on' then
    raise exception 'bound book lines change only with book_dispose or book_correct';
  end if;
  if (new.id, new.store_id, new.number, new.entered_at, new.entered_by)
     is distinct from (old.id, old.store_id, old.number, old.entered_at, old.entered_by) then
    raise exception 'a bound book line keeps its number, store and entry time';
  end if;
  -- Links to an order, ticket or item: only book_link sets one, and only where there was none.
  if (new.transfer_id, new.ticket_id, new.item_id) is distinct from (old.transfer_id, old.ticket_id, old.item_id)
     and not (coalesce(current_setting('caliber.book_link', true), '') = 'on'
              and (old.transfer_id is null or new.transfer_id is not distinct from old.transfer_id)
              and (old.ticket_id is null or new.ticket_id is not distinct from old.ticket_id)
              and (old.item_id is null or new.item_id is not distinct from old.item_id)) then
    raise exception 'a bound book line keeps its links to orders, tickets and items';
  end if;
  return new;
end $$;

create trigger book_entries_b_update before update on public.book_entries
  for each row execute function public.guard_book_update();

-- Nothing in the book is deleted. The only exception is emptying or deleting a demo store,
-- which sets caliber.book_delete for that one step.
create function public.guard_book_delete() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('caliber.book_delete', true), '') <> 'on' then
    raise exception 'the bound book is permanent: nothing in it can be deleted';
  end if;
  return old;
end $$;

create trigger book_entries_c_delete before delete on public.book_entries
  for each row execute function public.guard_book_delete();
create trigger book_corrections_delete before delete on public.book_corrections
  for each row execute function public.guard_book_delete();

create function public.guard_book_correction_update() returns trigger
language plpgsql as $$
begin
  raise exception 'corrections are permanent';
end $$;

create trigger book_corrections_update before update on public.book_corrections
  for each row execute function public.guard_book_correction_update();

-- Activity log, and a service ticket's "logged in the A&D book" box ticks itself.
create function public.log_book_entry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (store_id, transfer_id, actor, action, detail)
  values (new.store_id, new.transfer_id, auth.uid(), 'book.entered',
          jsonb_strip_nulls(jsonb_build_object(
            'entry_id', new.id, 'number', new.number, 'manufacturer', new.manufacturer, 'model', new.model,
            'serial', new.serial, 'acquired_on', new.acquired_on, 'from', new.acquired_from_name,
            'brought_forward', case when new.brought_forward is not null then true end,
            'disposed_on', new.disposed_on)));
  if new.ticket_id is not null then
    update public.work_tickets set logged_in_book = true
     where id = new.ticket_id and store_id = new.store_id and not logged_in_book;
  end if;
  return null;
end $$;

create trigger book_entries_log after insert on public.book_entries
  for each row execute function public.log_book_entry();

-- 4. Disposition and corrections ----------------------------------------------------

-- Records where a firearm went. Once per line: after that, only a correction changes it.
create function public.book_dispose(p_entry uuid, p_on date, p_kind text, p_name text,
                                    p_address text default null, p_license text default null,
                                    p_4473 text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  e public.book_entries;
  s public.stores;
  today date;
  v_name text := nullif(btrim(p_name), '');
  v_address text := nullif(btrim(p_address), '');
  v_license text := nullif(upper(btrim(p_license)), '');
  v_4473 text := nullif(btrim(p_4473), '');
  problem text;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select * into e from public.book_entries where id = p_entry and public.is_store_member(store_id) for update;
  if not found then raise exception 'that bound book line was not found'; end if;
  if e.disposed_on is not null then
    raise exception 'line % already has a disposition: correct it instead', e.number;
  end if;
  select * into s from public.stores where id = e.store_id;
  today := (now() at time zone s.timezone)::date;
  if p_on is null or p_on > today then raise exception 'the disposition date cannot be in the future'; end if;
  if p_on < e.acquired_on then raise exception 'the disposition date cannot be before the date received'; end if;
  problem := public.book_disposition_problem(p_kind, v_name, v_address, v_license, v_4473, s.book_numbered_4473);
  if problem is not null then raise exception '%', problem; end if;
  perform set_config('caliber.book_change', 'on', true);
  update public.book_entries set
    disposed_on = p_on, disposed_kind = p_kind, disposed_to_name = v_name, disposed_to_address = v_address,
    disposed_to_license = v_license, disposed_4473 = v_4473,
    disposed_entered_at = now(), disposed_entered_by = auth.uid()
  where id = e.id;
  perform set_config('caliber.book_change', '', true);
  insert into public.audit_log (store_id, transfer_id, actor, action, detail)
  values (e.store_id, e.transfer_id, auth.uid(), 'book.disposed',
          jsonb_build_object('entry_id', e.id, 'number', e.number, 'manufacturer', e.manufacturer,
                             'model', e.model, 'serial', e.serial, 'kind', p_kind, 'to', v_name, 'on', p_on));
end $$;

-- Fixes a mistake in a line. Owners and managers only, with a reason. p_changes holds only
-- the fields to change, e.g. {"serial": "ABC1234"}. Clearing disposed_on removes a
-- disposition recorded in error (its other fields go with it).
create function public.book_correct(p_entry uuid, p_changes jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  fields text[] := array['manufacturer', 'importer', 'model', 'serial', 'type', 'caliber', 'acquired_on',
    'acquired_from_name', 'acquired_from_address', 'acquired_from_license', 'disposed_on', 'disposed_kind',
    'disposed_to_name', 'disposed_to_address', 'disposed_to_license', 'disposed_4473', 'brought_forward', 'note'];
  e public.book_entries;
  a public.book_entries;
  s public.stores;
  today date;
  old_j jsonb;
  new_j jsonb;
  before_j jsonb;
  after_j jsonb;
  k text;
  problem text;
  reason text := btrim(coalesce(p_reason, ''));
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select * into e from public.book_entries where id = p_entry and public.is_store_member(store_id) for update;
  if not found then raise exception 'that bound book line was not found'; end if;
  if not public.is_store_member(e.store_id, array['owner', 'manager']::public.member_role[]) then
    raise exception 'only an owner or manager can correct the bound book';
  end if;
  if length(reason) < 3 then raise exception 'say why this line is being corrected'; end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then raise exception 'nothing to correct'; end if;
  for k in select jsonb_object_keys(p_changes) loop
    if not k = any (fields) then raise exception 'that field cannot be corrected: %', k; end if;
  end loop;

  -- Text is trimmed, and blank means empty.
  old_j := to_jsonb(e);
  select old_j || coalesce(jsonb_object_agg(c.key,
           case when jsonb_typeof(c.value) = 'string' and btrim(c.value #>> '{}') = '' then 'null'::jsonb
                when jsonb_typeof(c.value) = 'string' then to_jsonb(btrim(c.value #>> '{}'))
                else c.value end), '{}'::jsonb)
    into new_j from jsonb_each(p_changes) c;
  a := jsonb_populate_record(e, new_j);
  a.disposed_to_license := nullif(upper(a.disposed_to_license), '');
  a.acquired_from_license := nullif(upper(a.acquired_from_license), '');

  if e.disposed_on is null and a.disposed_on is not null then
    raise exception 'record a disposition with book_dispose';
  end if;
  if a.disposed_on is null then
    a.disposed_kind := null; a.disposed_to_name := null; a.disposed_to_address := null;
    a.disposed_to_license := null; a.disposed_4473 := null;
    a.disposed_entered_at := null; a.disposed_entered_by := null;
  end if;

  select * into s from public.stores where id = e.store_id;
  today := (now() at time zone s.timezone)::date;
  if a.acquired_on is null or a.acquired_on > today then raise exception 'the date received cannot be in the future'; end if;
  if a.disposed_on > today then raise exception 'the disposition date cannot be in the future'; end if;
  if a.disposed_on < a.acquired_on then raise exception 'the disposition date cannot be before the date received'; end if;
  if a.acquired_from_address is null and a.acquired_from_license is null then
    raise exception 'add the address or license number of the person it came from';
  end if;
  if a.disposed_on is not null then
    problem := public.book_disposition_problem(a.disposed_kind, a.disposed_to_name, a.disposed_to_address,
                                               a.disposed_to_license, a.disposed_4473, s.book_numbered_4473);
    -- A line recorded with a 4473 number alone stays valid if the store later stops numbering.
    if problem is not null and not (a.disposed_kind = 'sale' and a.disposed_4473 is not null
                                    and a.disposed_to_address is null and e.disposed_4473 is not null
                                    and e.disposed_to_address is null) then
      raise exception '%', problem;
    end if;
  end if;

  -- The correction keeps every value it replaced, including when a removed disposition
  -- was first recorded and by whom.
  new_j := to_jsonb(a);
  select jsonb_object_agg(f, old_j -> f), jsonb_object_agg(f, new_j -> f)
    into before_j, after_j
  from unnest(fields || array['disposed_entered_at', 'disposed_entered_by']) f
  where (old_j -> f) is distinct from (new_j -> f);
  if before_j is null then raise exception 'nothing changed'; end if;

  perform set_config('caliber.book_change', 'on', true);
  update public.book_entries set
    manufacturer = a.manufacturer, importer = a.importer, model = a.model, serial = a.serial, type = a.type,
    caliber = a.caliber, acquired_on = a.acquired_on, acquired_from_name = a.acquired_from_name,
    acquired_from_address = a.acquired_from_address, acquired_from_license = a.acquired_from_license,
    disposed_on = a.disposed_on, disposed_kind = a.disposed_kind, disposed_to_name = a.disposed_to_name,
    disposed_to_address = a.disposed_to_address, disposed_to_license = a.disposed_to_license,
    disposed_4473 = a.disposed_4473, disposed_entered_at = a.disposed_entered_at,
    disposed_entered_by = a.disposed_entered_by, brought_forward = a.brought_forward, note = a.note
  where id = e.id;
  perform set_config('caliber.book_change', '', true);

  insert into public.book_corrections (store_id, entry_id, reason, before, after, actor)
  values (e.store_id, e.id, reason, before_j, after_j, auth.uid());
  insert into public.audit_log (store_id, transfer_id, actor, action, detail)
  values (e.store_id, e.transfer_id, auth.uid(), 'book.corrected',
          jsonb_build_object('entry_id', e.id, 'number', e.number, 'serial', a.serial,
                             'fields', (select jsonb_agg(f order by f) from jsonb_object_keys(before_j) f),
                             'serial_changed', before_j ? 'serial',
                             'disposition_removed', e.disposed_on is not null and a.disposed_on is null,
                             'reason', reason));
end $$;

-- Ties a line already in the book (for example, one brought forward from the paper book) to
-- the transfer, service ticket or inventory item it is for, so pickups and returns can
-- record its disposition. Sets one link that was empty; the A&D record itself is unchanged.
create function public.book_link(p_entry uuid, p_transfer uuid default null, p_ticket uuid default null,
                                 p_item uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  e public.book_entries;
  what text;
  target_number integer;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if num_nonnulls(p_transfer, p_ticket, p_item) <> 1 then
    raise exception 'link a line to one order, ticket or item at a time';
  end if;
  select * into e from public.book_entries where id = p_entry and public.is_store_member(store_id) for update;
  if not found then raise exception 'that bound book line was not found'; end if;
  if p_transfer is not null then
    what := 'transfer';
    if e.transfer_id is not null then raise exception 'line % is already linked to a transfer', e.number; end if;
    select number into target_number from public.transfers where id = p_transfer and store_id = e.store_id;
  elsif p_ticket is not null then
    what := 'ticket';
    if e.ticket_id is not null then raise exception 'line % is already linked to a service ticket', e.number; end if;
    select number into target_number from public.work_tickets where id = p_ticket and store_id = e.store_id;
  else
    what := 'item';
    if e.item_id is not null then raise exception 'line % is already linked to an inventory item', e.number; end if;
    if e.disposed_on is null and exists (select 1 from public.book_entries
        where item_id = p_item and store_id = e.store_id and disposed_on is null) then
      raise exception 'that inventory item already has a line on hand';
    end if;
    perform 1 from public.inventory_items where id = p_item and store_id = e.store_id;
  end if;
  if not found then raise exception 'that % was not found in this store', what; end if;
  perform set_config('caliber.book_change', 'on', true);
  perform set_config('caliber.book_link', 'on', true);
  update public.book_entries set
    transfer_id = coalesce(p_transfer, transfer_id), ticket_id = coalesce(p_ticket, ticket_id),
    item_id = coalesce(p_item, item_id)
  where id = e.id;
  perform set_config('caliber.book_link', '', true);
  perform set_config('caliber.book_change', '', true);
  if p_ticket is not null then
    update public.work_tickets set logged_in_book = true where id = p_ticket and not logged_in_book;
  end if;
  insert into public.audit_log (store_id, transfer_id, actor, action, detail)
  values (e.store_id, coalesce(p_transfer, e.transfer_id), auth.uid(), 'book.linked',
          jsonb_strip_nulls(jsonb_build_object('entry_id', e.id, 'number', e.number, 'serial', e.serial,
                                               'to', what, 'target_number', target_number)));
end $$;

-- A copy of the book was downloaded (the daily backup kept at the store).
create function public.record_book_download(p_store uuid, p_rows integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_store_member(p_store, array['owner', 'manager']::public.member_role[]) then
    raise exception 'only an owner or manager can download the bound book';
  end if;
  insert into public.audit_log (store_id, actor, action, detail)
  values (p_store, auth.uid(), 'book.downloaded', jsonb_build_object('rows', p_rows));
end $$;

-- 5. Row-level security ---------------------------------------------------------------

alter table public.book_entries enable row level security;
alter table public.book_corrections enable row level security;

create policy book_read on public.book_entries for select to authenticated
  using (public.is_store_member(store_id));
create policy book_insert on public.book_entries for insert to authenticated
  with check (public.is_store_member(store_id));
-- No update or delete policy: lines change only through book_dispose and book_correct,
-- and are never deleted.

create policy book_corrections_read on public.book_corrections for select to authenticated
  using (public.is_store_member(store_id));
-- Corrections are written only by book_correct.

revoke all on public.book_entries, public.book_corrections from anon;

-- 6. Demo stores ----------------------------------------------------------------------
-- A demo store's book is on from the start, and emptying or deleting a demo store takes
-- its sample book with it. Real stores' books can't be deleted at all. Its book "started"
-- 120 days back, before the oldest sample firearm still on hand, so the sample history
-- reads as electronic records rather than firearms to bring forward from paper.

update public.stores set book_enabled = true, book_started_at = coalesce(book_started_at, now() - interval '120 days') where is_demo;

create or replace function public.create_demo_store(p_name text, p_notice_name text, p_terms_version text)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if coalesce(p_terms_version, '') = '' then raise exception 'accept the Terms of Service first'; end if;
  if (select count(*) from public.store_members m join public.stores s on s.id = m.store_id
       where m.user_id = auth.uid() and s.is_demo) >= 3 then
    raise exception 'you already have 3 demo stores: delete one first';
  end if;
  insert into public.stores (slug, name, notice_name, phone, ffl_ship_to, is_demo,
                             terms_version, terms_accepted_at, terms_accepted_by, book_enabled, book_started_at)
    values ('demo-' || left(replace(gen_random_uuid()::text, '-', ''), 10), p_name, p_notice_name, '+15155550100',
            p_name || E'\n100 Sample Street\nAnytown, IA 50000\nFFL: sample only, not a real license',
            true, p_terms_version, now(), auth.uid(), true, now() - interval '120 days')
    returning id into sid;
  insert into public.store_members (store_id, user_id, role) values (sid, auth.uid(), 'owner');
  return sid;
end $$;

create or replace function public.clear_demo_store(p_store uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_demo_owner(p_store);
  perform set_config('caliber.book_delete', 'on', true);
  delete from public.book_corrections where store_id = p_store;
  delete from public.book_entries where store_id = p_store;
  perform set_config('caliber.book_delete', '', true);
  delete from public.inventory_moves where store_id = p_store;
  delete from public.inventory_items where store_id = p_store;
  delete from public.notices where store_id = p_store;
  delete from public.ticket_events where store_id = p_store;
  delete from public.work_tickets where store_id = p_store;
  delete from public.transfers where store_id = p_store;
  delete from public.audit_log where store_id = p_store;
  -- Sample dates are counted back from today, so the book's start moves with them.
  update public.stores set book_started_at = now() - interval '120 days' where id = p_store;
end $$;

create or replace function public.delete_demo_store(p_store uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_demo_owner(p_store);
  perform set_config('caliber.book_delete', 'on', true);
  delete from public.stores where id = p_store;
  perform set_config('caliber.book_delete', '', true);
end $$;

-- 7. Who may call the new functions -------------------------------------------------

revoke execute on function public.set_book_settings(uuid, boolean, boolean, text) from public, anon;
grant execute on function public.set_book_settings(uuid, boolean, boolean, text) to authenticated;
revoke execute on function public.book_dispose(uuid, date, text, text, text, text, text) from public, anon;
grant execute on function public.book_dispose(uuid, date, text, text, text, text, text) to authenticated;
revoke execute on function public.book_correct(uuid, jsonb, text) from public, anon;
grant execute on function public.book_correct(uuid, jsonb, text) to authenticated;
revoke execute on function public.book_link(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.book_link(uuid, uuid, uuid, uuid) to authenticated;
revoke execute on function public.record_book_download(uuid, integer) from public, anon;
grant execute on function public.record_book_download(uuid, integer) to authenticated;
revoke execute on function public.book_disposition_problem(text, text, text, text, text, boolean) from public, anon, authenticated;
