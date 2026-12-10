-- Update 0007: bringing a store's records into Caliber from a spreadsheet.
-- Run once in the Supabase SQL Editor, after 0001, 0002, 0003, 0004, 0005 and 0006.
--
-- An owner or manager imports a file of:
--   * firearms on hand: written in the bound book as brought forward from the old book, and
--     added to inventory (each one item, linked to its line); or
--   * other stock (ammunition, optics, parts, accessories, apparel): added to inventory.
-- Rows go in through import_chunk a few hundred at a time. Each batch is all or nothing,
-- and every row meets the same rules as a line or item entered by hand. Sending a batch
-- again never writes a row twice. An import that added only inventory can be undone (its
-- items are archived, unless they've been sold, received, adjusted or put in the book since).
-- Bound book lines stay permanent, as always: a mistake is fixed with a correction.

-- Already run, or 0006 not run yet? Stop here with a plain message. (A run that stops changes nothing.)
do $$
begin
  if to_regclass('public.imports') is not null then
    raise exception 'Update 0007 is already in this database, so there is nothing to do.';
  end if;
  if to_regclass('public.book_entries') is null then
    raise exception 'Run update 0006 (0006_bound_book.sql) first, then run this one.';
  end if;
end $$;

-- 1. Imports ------------------------------------------------------------------------

create table public.imports (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  -- Import #1, #2... in each store.
  number integer not null,
  kind text not null check (kind in ('firearms', 'stock')),
  file_name text check (length(file_name) between 1 and 200),
  -- Where the firearms were recorded before, e.g. "Paper bound book" or "FastBound".
  source text check (length(source) between 2 and 120),
  to_book boolean not null default false,
  to_inventory boolean not null default false,
  -- The highest row number sent: every row's number in the file is 1 to this.
  rows_total integer not null check (rows_total between 1 and 50000),
  rows_done integer not null default 0,
  lines_written integer not null default 0,
  items_added integer not null default 0,
  -- Counted by the app when it finishes: rows left out because they were already here or
  -- already gone, and rows that had a problem to fix in the file.
  rows_skipped integer not null default 0 check (rows_skipped between 0 and 50000),
  rows_problems integer not null default 0 check (rows_problems between 0 and 50000),
  first_line integer,
  last_line integer,
  started_by uuid default auth.uid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  undone_at timestamptz,
  undone_by uuid,
  unique (store_id, number),
  unique (id, store_id),
  constraint imports_target check (to_book or to_inventory),
  constraint imports_stock_inventory check (kind = 'firearms' or (to_inventory and not to_book)),
  constraint imports_source check (not to_book or source is not null)
);

create index imports_store_idx on public.imports (store_id, number desc);

-- What each row of the file became: the item or line it added, or the ones it linked.
create table public.import_rows (
  import_id uuid not null,
  store_id uuid not null,
  row_number integer not null check (row_number >= 1),
  item_id uuid,
  entry_id uuid,
  linked_item_id uuid,
  linked_entry_id uuid,
  primary key (import_id, row_number),
  foreign key (import_id, store_id) references public.imports (id, store_id) on delete cascade,
  foreign key (item_id, store_id) references public.inventory_items (id, store_id) on delete cascade,
  foreign key (entry_id, store_id) references public.book_entries (id, store_id) on delete cascade,
  foreign key (linked_item_id, store_id) references public.inventory_items (id, store_id) on delete cascade,
  foreign key (linked_entry_id, store_id) references public.book_entries (id, store_id) on delete cascade
);

create index import_rows_item_idx on public.import_rows (item_id) where item_id is not null;
create index import_rows_entry_idx on public.import_rows (entry_id) where entry_id is not null;

alter table public.imports enable row level security;
alter table public.import_rows enable row level security;

create policy imports_read on public.imports for select to authenticated
  using (public.is_store_member(store_id));
create policy import_rows_read on public.import_rows for select to authenticated
  using (public.is_store_member(store_id));
-- No insert, update or delete policies: only the functions below write imports.

revoke all on public.imports, public.import_rows from anon;

-- An archived item no longer holds its SKU, so stock can come back in under the same SKU
-- (for example after an import is undone and the file fixed).
drop index public.inventory_items_sku_idx;
create unique index inventory_items_sku_idx on public.inventory_items (store_id, lower(sku))
  where sku is not null and not archived;

-- 2. Starting and finishing ------------------------------------------------------------

-- Imports are for the store's owners and managers.
create function public.import_check_role(p_store uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if not public.is_store_member(p_store, array['owner', 'manager']::public.member_role[]) then
    raise exception 'only an owner or manager can import';
  end if;
end $$;

create function public.import_start(p_store uuid, p_kind text, p_to_book boolean, p_to_inventory boolean,
                                    p_file_name text, p_source text, p_rows_total integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s public.stores;
  tb boolean := coalesce(p_to_book, false);
  ti boolean := coalesce(p_to_inventory, false);
  src text := nullif(btrim(p_source), '');
  fname text := left(nullif(btrim(p_file_name), ''), 200);
  n integer;
  new_id uuid;
begin
  perform public.import_check_role(p_store);
  select * into s from public.stores where id = p_store;
  if p_kind is null or p_kind not in ('firearms', 'stock') then raise exception 'choose firearms or other stock'; end if;
  if p_kind = 'stock' and (tb or not ti) then raise exception 'other stock goes into inventory only'; end if;
  if not tb and not ti then raise exception 'choose where the firearms go: the bound book, inventory or both'; end if;
  if tb and not coalesce(s.book_enabled, false) then raise exception 'turn on the bound book in Settings first'; end if;
  if tb and (src is null or length(src) not between 2 and 120) then
    raise exception 'say where these firearms are recorded now, such as your paper bound book';
  end if;
  if p_rows_total is null or p_rows_total not between 1 and 50000 then raise exception 'an import has 1 to 50,000 rows'; end if;
  perform pg_advisory_xact_lock(hashtext('imports:' || p_store::text));
  select coalesce(max(number), 0) + 1 into n from public.imports where store_id = p_store;
  insert into public.imports (store_id, number, kind, file_name, source, to_book, to_inventory, rows_total, started_by)
  values (p_store, n, p_kind, fname, case when tb then src end, tb, ti, p_rows_total, auth.uid())
  returning id into new_id;
  insert into public.audit_log (store_id, actor, action, detail)
  values (p_store, auth.uid(), 'import.started', jsonb_strip_nulls(jsonb_build_object(
    'import_id', new_id, 'number', n, 'kind', p_kind, 'rows', p_rows_total, 'file', fname,
    'to_book', tb, 'to_inventory', ti)));
  return jsonb_build_object('id', new_id, 'number', n);
end $$;

-- Done (or stopped): no more rows go in, and the activity log gets the totals.
create function public.import_finish(p_import uuid, p_skipped integer default 0, p_problems integer default 0)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare imp public.imports;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select * into imp from public.imports where id = p_import for update;
  if not found then raise exception 'that import was not found'; end if;
  perform public.import_check_role(imp.store_id);
  if imp.finished_at is null then
    update public.imports
       set finished_at = now(),
           rows_skipped = greatest(0, least(50000, coalesce(p_skipped, 0))),
           rows_problems = greatest(0, least(50000, coalesce(p_problems, 0)))
     where id = imp.id returning * into imp;
    insert into public.audit_log (store_id, actor, action, detail)
    values (imp.store_id, auth.uid(), 'import.finished', jsonb_strip_nulls(jsonb_build_object(
      'import_id', imp.id, 'number', imp.number, 'kind', imp.kind, 'file', imp.file_name, 'rows', imp.rows_total,
      'done', imp.rows_done, 'lines', imp.lines_written, 'items', imp.items_added,
      'skipped', imp.rows_skipped, 'problems', imp.rows_problems,
      'first_line', imp.first_line, 'last_line', imp.last_line)));
  end if;
  return to_jsonb(imp);
end $$;

-- 3. Rows ------------------------------------------------------------------------------

-- Adds one batch of rows, all or nothing. Each element of p_rows:
--   {"row": 12,                    the row's number in the file (1 to rows_total)
--    "item": {...},                a new inventory item (columns of inventory_items)
--    "entry": {...},               a new bound book line (columns of book_entries), brought forward
--    "link_item": "<uuid>",        an inventory firearm already here, for the new line
--    "link_entry": "<uuid>"}       a line already on hand, for the new (or linked) item
-- A row already added by this import is skipped, so a batch can be sent again safely.
-- An error names the row: "row 12: ...".
create function public.import_chunk(p_import uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  imp public.imports;
  r jsonb;
  it jsonb;
  en jsonb;
  item_rec public.inventory_items;
  rn integer;
  cur integer;
  today date;
  link_item uuid;
  link_entry uuid;
  new_item uuid;
  new_entry uuid;
  new_number integer;
  done integer := 0;
  skipped integer := 0;
  n_lines integer := 0;
  n_items integer := 0;
  first_no integer;
  last_no integer;
  lines jsonb := '[]'::jsonb;
  v_msg text;
  v_state text;
  v_constraint text;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select * into imp from public.imports where id = p_import for update;
  if not found then raise exception 'that import was not found'; end if;
  perform public.import_check_role(imp.store_id);
  if imp.started_by is distinct from auth.uid() then raise exception 'only the person who started this import can add to it'; end if;
  if imp.finished_at is not null then raise exception 'this import is finished: start a new one'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'send 1 to 500 rows at a time';
  end if;
  select (now() at time zone timezone)::date into today from public.stores where id = imp.store_id;

  begin
    for r in select value from jsonb_array_elements(p_rows) loop
      cur := null;
      if jsonb_typeof(r) is distinct from 'object' or jsonb_typeof(r->'row') is distinct from 'number' then
        raise exception 'each row needs its number in the file';
      end if;
      rn := (r->>'row')::integer;
      cur := rn;
      if rn is null or rn not between 1 and imp.rows_total then raise exception 'that row is not in this import'; end if;
      if exists (select 1 from public.import_rows where import_id = imp.id and row_number = rn) then
        skipped := skipped + 1;
        continue;
      end if;
      it := case when jsonb_typeof(r->'item') = 'object' then r->'item' end;
      en := case when jsonb_typeof(r->'entry') = 'object' then r->'entry' end;
      link_item := nullif(r->>'link_item', '')::uuid;
      link_entry := nullif(r->>'link_entry', '')::uuid;
      if it is null and en is null and (link_item is null or link_entry is null) then
        raise exception 'nothing to import in this row';
      end if;
      if en is not null and not imp.to_book then raise exception 'this import does not write the bound book'; end if;
      if it is not null and not imp.to_inventory then raise exception 'this import does not add to inventory'; end if;
      if it is not null and link_item is not null then raise exception 'a row adds an item or links one, not both'; end if;
      if en is not null and link_entry is not null then raise exception 'a row writes a line or links one, not both'; end if;
      if link_item is not null and not exists (
           select 1 from public.inventory_items
            where id = link_item and store_id = imp.store_id and kind = 'firearm' and not archived) then
        raise exception 'that inventory firearm was not found';
      end if;
      if link_entry is not null and not exists (
           select 1 from public.book_entries
            where id = link_entry and store_id = imp.store_id and disposed_on is null) then
        raise exception 'that bound book line was not found on hand';
      end if;
      new_item := null;
      new_entry := null;

      if it is not null then
        item_rec := jsonb_populate_record(null::public.inventory_items, it);
        if imp.kind = 'firearms' and (item_rec.kind is distinct from 'firearm' or item_rec.quantity is distinct from 1) then
          raise exception 'each firearm row is one firearm on hand';
        end if;
        if imp.kind = 'stock' and item_rec.kind = 'firearm' then
          raise exception 'firearms go in through a firearms import';
        end if;
        if item_rec.received_on > today then raise exception 'the date received cannot be in the future'; end if;
        insert into public.inventory_items (store_id, kind, name, brand, model, sku, upc, caliber, serial, condition,
                                            location, cost_cents, price_cents, quantity, reorder_point, received_on, notes)
        values (imp.store_id, item_rec.kind, item_rec.name, item_rec.brand, item_rec.model, item_rec.sku, item_rec.upc,
                item_rec.caliber, item_rec.serial, coalesce(item_rec.condition, 'new'), item_rec.location,
                item_rec.cost_cents, item_rec.price_cents, coalesce(item_rec.quantity, 0), item_rec.reorder_point,
                coalesce(item_rec.received_on, today), item_rec.notes)
        returning id into new_item;
        n_items := n_items + 1;
      end if;

      if en is not null then
        if length(btrim(coalesce(en->>'brought_forward', ''))) < 2 then
          raise exception 'say where this firearm is recorded in the old book';
        end if;
        insert into public.book_entries (store_id, manufacturer, importer, model, serial, type, caliber, acquired_on,
                                         acquired_from_name, acquired_from_address, acquired_from_license,
                                         brought_forward, note, item_id)
        select imp.store_id, e.manufacturer, e.importer, e.model, e.serial, e.type, e.caliber, e.acquired_on,
               e.acquired_from_name, e.acquired_from_address, e.acquired_from_license, e.brought_forward, e.note,
               coalesce(new_item, link_item)
          from jsonb_populate_record(null::public.book_entries, en) e
        returning id, number into new_entry, new_number;
        n_lines := n_lines + 1;
        first_no := least(first_no, new_number);
        last_no := greatest(last_no, new_number);
        lines := lines || jsonb_build_array(jsonb_build_array(rn, new_number));
      end if;

      if link_entry is not null then
        perform public.book_link(link_entry, p_item => coalesce(new_item, link_item));
      end if;

      insert into public.import_rows (import_id, store_id, row_number, item_id, entry_id, linked_item_id, linked_entry_id)
      values (imp.id, imp.store_id, rn, new_item, new_entry, link_item, link_entry);
      done := done + 1;
    end loop;
  exception when others then
    get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate, v_constraint = constraint_name;
    raise exception using
      message = case when cur is null then v_msg else format('row %s: %s', cur, v_msg) end,
      errcode = v_state,
      detail = coalesce(v_constraint, '');
  end;

  update public.imports
     set rows_done = rows_done + done,
         lines_written = lines_written + n_lines,
         items_added = items_added + n_items,
         first_line = least(first_line, first_no),
         last_line = greatest(last_line, last_no)
   where id = imp.id;
  return jsonb_build_object('done', done, 'skipped', skipped, 'items', n_items, 'lines', lines);
end $$;

-- 4. Undo ------------------------------------------------------------------------------

-- Archives what an inventory-only import added. Items sold, received, adjusted or put in
-- the bound book since are kept. An import that wrote bound book lines can't be undone.
create function public.import_undo(p_import uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  imp public.imports;
  ir record;
  it public.inventory_items;
  archived_n integer := 0;
  kept_n integer := 0;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select * into imp from public.imports where id = p_import for update;
  if not found then raise exception 'that import was not found'; end if;
  perform public.import_check_role(imp.store_id);
  if imp.undone_at is not null then raise exception 'import #% was already undone', imp.number; end if;
  if imp.lines_written > 0 or exists (select 1 from public.import_rows where import_id = imp.id and entry_id is not null) then
    raise exception 'import #% wrote bound book lines, and the bound book is permanent: fix a line with a correction', imp.number;
  end if;
  for ir in select item_id from public.import_rows where import_id = imp.id and item_id is not null order by row_number loop
    select * into it from public.inventory_items where id = ir.item_id for update;
    if not found or it.archived then
      continue;
    end if;
    if exists (select 1 from public.inventory_moves m where m.item_id = it.id and m.reason <> 'opening')
       or exists (select 1 from public.book_entries b where b.item_id = it.id) then
      kept_n := kept_n + 1;
      continue;
    end if;
    if it.quantity > 0 then
      insert into public.inventory_moves (store_id, item_id, delta, reason, note)
      values (it.store_id, it.id, -it.quantity, 'count', format('Import #%s undone', imp.number));
    end if;
    update public.inventory_items set archived = true where id = it.id;
    archived_n := archived_n + 1;
  end loop;
  update public.imports
     set undone_at = now(), undone_by = auth.uid(), finished_at = coalesce(finished_at, now())
   where id = imp.id;
  insert into public.audit_log (store_id, actor, action, detail)
  values (imp.store_id, auth.uid(), 'import.undone', jsonb_build_object(
    'import_id', imp.id, 'number', imp.number, 'archived', archived_n, 'kept', kept_n));
  return jsonb_build_object('archived', archived_n, 'kept', kept_n);
end $$;

-- 5. What's already here ------------------------------------------------------------------

-- Lines on hand and active items matching a file's serial numbers, SKUs, UPCs and names
-- (case doesn't matter), so the import skips or links them instead of adding them twice.
-- Lines also match on where they were brought forward from, which finds a firearm with no
-- serial number when the same file is imported again.
-- Reads as the signed-in person, so it only ever sees their own stores.
create function public.import_existing(p_store uuid, p_serials text[] default '{}', p_skus text[] default '{}',
                                       p_upcs text[] default '{}', p_names text[] default '{}',
                                       p_refs text[] default '{}') returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'number', b.number, 'serial', b.serial,
                                          'manufacturer', b.manufacturer, 'model', b.model, 'item_id', b.item_id,
                                          'brought_forward', b.brought_forward) order by b.number)
        from public.book_entries b
       where b.store_id = p_store and b.disposed_on is null
         and (upper(b.serial) in (select upper(x) from unnest(p_serials) x)
              or b.brought_forward in (select x from unnest(p_refs) x))), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'name', i.name, 'brand', i.brand,
                                          'serial', i.serial, 'sku', i.sku, 'upc', i.upc,
                                          'open_line', (select b.number from public.book_entries b
                                                         where b.item_id = i.id and b.disposed_on is null limit 1)))
        from public.inventory_items i
       where i.store_id = p_store and not i.archived
         and (upper(i.serial) in (select upper(x) from unnest(p_serials) x)
              or lower(i.sku) in (select lower(x) from unnest(p_skus) x)
              or i.upc in (select x from unnest(p_upcs) x)
              or lower(i.name) in (select lower(x) from unnest(p_names) x))), '[]'::jsonb));
$$;

-- What each row of an import wrote or tied together: for the import's page, the list for
-- closing out the old book, and the report download. A page at a time, in the file's order:
-- the rows after p_after, up to p_limit (at most 1,000). Anyone in the store can read these
-- lines and items already, so the store is checked once, for the import, rather than row by
-- row: everything an import row points to belongs to the import's store.
create function public.import_report(p_import uuid, p_after integer default 0, p_limit integer default 1000)
returns table (row_number integer, entry_id uuid, entry_number integer, manufacturer text, importer text, model text,
               serial text, type text, caliber text, acquired_on date, brought_forward text, entered_at timestamptz,
               disposed_on date, item_id uuid, item_name text, item_kind text, item_quantity integer,
               item_archived boolean, linked_entry_id uuid, linked_entry_number integer, linked_item_id uuid,
               linked_item_name text)
language sql stable security definer set search_path = public as $$
  select r.row_number, e.id, e.number, e.manufacturer, e.importer, e.model, e.serial, e.type, e.caliber, e.acquired_on,
         e.brought_forward, e.entered_at, e.disposed_on, i.id, i.name, i.kind::text, i.quantity, i.archived,
         le.id, le.number, li.id, li.name
    from public.imports imp
    join public.import_rows r on r.import_id = imp.id and r.store_id = imp.store_id
    left join public.book_entries e on e.id = r.entry_id and e.store_id = r.store_id
    left join public.inventory_items i on i.id = r.item_id and i.store_id = r.store_id
    left join public.book_entries le on le.id = r.linked_entry_id and le.store_id = r.store_id
    left join public.inventory_items li on li.id = r.linked_item_id and li.store_id = r.store_id
   where imp.id = p_import
     and public.is_store_member(imp.store_id)
     and r.row_number > coalesce(p_after, 0)
   order by r.row_number
   limit least(greatest(coalesce(p_limit, 1000), 1), 1000);
$$;

-- 6. Demo stores ---------------------------------------------------------------------------
-- Emptying a demo store empties its import history too. (Deleting one already takes it.)

create or replace function public.clear_demo_store(p_store uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_demo_owner(p_store);
  delete from public.imports where store_id = p_store;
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

-- 7. Who may call the new functions -------------------------------------------------------

revoke execute on function public.import_check_role(uuid) from public, anon, authenticated;
revoke execute on function public.import_start(uuid, text, boolean, boolean, text, text, integer) from public, anon;
grant execute on function public.import_start(uuid, text, boolean, boolean, text, text, integer) to authenticated;
revoke execute on function public.import_finish(uuid, integer, integer) from public, anon;
grant execute on function public.import_finish(uuid, integer, integer) to authenticated;
revoke execute on function public.import_chunk(uuid, jsonb) from public, anon;
grant execute on function public.import_chunk(uuid, jsonb) to authenticated;
revoke execute on function public.import_undo(uuid) from public, anon;
grant execute on function public.import_undo(uuid) to authenticated;
revoke execute on function public.import_existing(uuid, text[], text[], text[], text[], text[]) from public, anon;
grant execute on function public.import_existing(uuid, text[], text[], text[], text[], text[]) to authenticated;
revoke execute on function public.import_report(uuid, integer, integer) from public, anon;
grant execute on function public.import_report(uuid, integer, integer) to authenticated;
