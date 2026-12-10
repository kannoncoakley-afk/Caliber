\set ON_ERROR_STOP on
-- Imports: owners and managers only; each batch all or nothing, with the row named in any
-- error; safe to send again; the same rules as entering by hand; links to lines and items
-- already here; undo for inventory-only imports; and nothing from another store.
-- Local test only. Never run this file in Supabase.
insert into auth.users (id, email) values
  ('a7000000-0000-0000-0000-000000000001', 'owner@import.test'),
  ('a7000000-0000-0000-0000-000000000002', 'clerk@import.test'),
  ('a7000000-0000-0000-0000-000000000003', 'manager@import.test'),
  ('a7000000-0000-0000-0000-000000000004', 'other@import.test');
insert into public.stores (id, slug, name, notice_name, timezone) values
  ('b7000000-0000-0000-0000-00000000000a', 'import-a', 'Import A', 'Import A', 'America/Chicago'),
  ('b7000000-0000-0000-0000-00000000000b', 'import-b', 'Import B', 'Import B', 'America/Chicago');
insert into public.store_members (store_id, user_id, role) values
  ('b7000000-0000-0000-0000-00000000000a', 'a7000000-0000-0000-0000-000000000001', 'owner'),
  ('b7000000-0000-0000-0000-00000000000a', 'a7000000-0000-0000-0000-000000000002', 'clerk'),
  ('b7000000-0000-0000-0000-00000000000a', 'a7000000-0000-0000-0000-000000000003', 'manager'),
  ('b7000000-0000-0000-0000-00000000000b', 'a7000000-0000-0000-0000-000000000004', 'owner');

create temp table day7 as select (now() at time zone 'America/Chicago')::date as today;
create temp table ids7 (k text primary key, id uuid);
grant select on day7 to authenticated;
grant all on ids7 to authenticated;

-- A row of a firearms import: the inventory item and the bound book line for one firearm.
create function pg_temp.gun(rn int, maker text, serial text, days_ago int,
                            bf text default 'Paper bound book, page 1, line 1') returns jsonb
language sql as $$
  select jsonb_build_object('row', rn,
    'item', jsonb_build_object('kind', 'firearm', 'name', maker || ' Sample', 'brand', maker, 'model', 'Sample',
                               'caliber', '9mm', 'serial', serial, 'quantity', 1, 'condition', 'used',
                               'received_on', (select today from day7) - days_ago),
    'entry', jsonb_build_object('manufacturer', maker, 'model', 'Sample', 'serial', serial, 'type', 'Pistol',
                                'caliber', '9mm', 'acquired_on', (select today from day7) - days_ago,
                                'acquired_from_name', 'Sample Distributing',
                                'acquired_from_license', '1-23-456-78-9A-12345', 'brought_forward', bf));
$$;
-- A row of a stock import.
create function pg_temp.stock(rn int, kind text, name text, sku text, qty int) returns jsonb
language sql as $$
  select jsonb_build_object('row', rn, 'item', jsonb_build_object('kind', kind, 'name', name, 'sku', sku,
                                                                   'quantity', qty, 'cost_cents', 1250,
                                                                   'price_cents', 1999));
$$;

set role authenticated;
set request.jwt.claims = '';

-- 1. Who can import, and what ---------------------------------------------------------
set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    perform public.import_start('b7000000-0000-0000-0000-00000000000a', 'stock', false, true, 'stock.csv', null, 3);
    raise exception 'a clerk starting an import should fail';
  exception when raise_exception then
    if sqlerrm not like '%only an owner or manager can import%' then raise; end if;
  end;
end $$;

set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000004';
do $$ begin
  begin
    perform public.import_start('b7000000-0000-0000-0000-00000000000a', 'stock', false, true, 'stock.csv', null, 3);
    raise exception 'another store''s owner importing should fail';
  exception when raise_exception then
    if sqlerrm not like '%only an owner or manager can import%' then raise; end if;
  end;
end $$;

set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000001';
do $$
declare a uuid := 'b7000000-0000-0000-0000-00000000000a';
begin
  begin
    perform public.import_start(a, 'firearms', true, true, 'book.csv', 'Paper bound book', 3);
    raise exception 'writing the book while it is off should fail';
  exception when raise_exception then
    if sqlerrm not like '%turn on the bound book%' then raise; end if;
  end;
  perform public.set_book_settings(a, true, false, '1-42-123-01-6A-54321');
  begin
    perform public.import_start(a, 'firearms', true, true, 'book.csv', '  ', 3);
    raise exception 'a firearms import into the book needs to say where they come from';
  exception when raise_exception then
    if sqlerrm not like '%say where these firearms are recorded%' then raise; end if;
  end;
  begin
    perform public.import_start(a, 'stock', true, true, 'x.csv', 'Paper', 3);
    raise exception 'stock into the book should fail';
  exception when raise_exception then
    if sqlerrm not like '%inventory only%' then raise; end if;
  end;
  begin
    perform public.import_start(a, 'firearms', false, false, 'x.csv', null, 3);
    raise exception 'an import going nowhere should fail';
  exception when raise_exception then
    if sqlerrm not like '%choose where the firearms go%' then raise; end if;
  end;
  begin
    perform public.import_start(a, 'stock', false, true, 'x.csv', null, 0);
    raise exception 'an empty import should fail';
  exception when raise_exception then
    if sqlerrm not like '%1 to 50,000 rows%' then raise; end if;
  end;
  begin
    perform public.import_start(a, 'stock', false, true, 'x.csv', null, 50001);
    raise exception 'an import over 50,000 rows should fail';
  exception when raise_exception then
    if sqlerrm not like '%1 to 50,000 rows%' then raise; end if;
  end;
  begin
    perform public.import_start(a, 'guns', false, true, 'x.csv', null, 3);
    raise exception 'an unknown kind should fail';
  exception when raise_exception then
    if sqlerrm not like '%choose firearms or other stock%' then raise; end if;
  end;
  begin
    insert into public.imports (store_id, number, kind, to_inventory, rows_total) values (a, 99, 'stock', true, 1);
    raise exception 'writing an import directly should fail';
  exception when insufficient_privilege then null;
  end;
  assert not exists (select 1 from public.imports where store_id = a), 'none of those started an import';
end $$;

-- 2. Firearms into the book and inventory ------------------------------------------------
do $$
declare
  a uuid := 'b7000000-0000-0000-0000-00000000000a';
  imp jsonb;
  res jsonb;
  batch jsonb := jsonb_build_array(pg_temp.gun(2, 'Glock', 'GLK001', 400, 'Paper bound book, page 3, line 7'),
                                   pg_temp.gun(3, 'Ruger', 'RUG001', 30, 'Paper bound book, page 9, line 2'));
  i uuid;
begin
  imp := public.import_start(a, 'firearms', true, true, ' old-book.xlsx ', ' Paper bound book ', 6);
  i := (imp->>'id')::uuid;
  insert into ids7 values ('guns', i);
  assert (imp->>'number')::int = 1, 'the store''s first import is #1';
  assert (select file_name = 'old-book.xlsx' and source = 'Paper bound book' and started_by = auth.uid()
          from public.imports where id = i), 'file name and source trimmed, started by the owner';

  res := public.import_chunk(i, batch);
  assert (res->>'done')::int = 2 and (res->>'items')::int = 2 and (res->>'skipped')::int = 0, 'two rows in';
  assert res->'lines' = '[[2, 1], [3, 2]]'::jsonb, 'each row''s line number comes back';
  assert (select count(*) from public.book_entries where store_id = a) = 2, 'two lines';
  assert (select number from public.book_entries where store_id = a and serial = 'GLK001') = 1
     and (select number from public.book_entries where store_id = a and serial = 'RUG001') = 2, 'numbered in the order sent';
  assert (select bool_and(item_id is not null and brought_forward like 'Paper bound book, page %'
                          and entered_by = auth.uid() and disposed_on is null)
          from public.book_entries where store_id = a), 'lines tied to their items, brought forward, entered by the importer';
  assert (select acquired_on from public.book_entries where serial = 'GLK001') = (select today from day7) - 400,
    'the original date received is kept';
  assert (select count(*) from public.inventory_items where store_id = a and kind = 'firearm' and quantity = 1) = 2,
    'two firearms in inventory';
  assert (select count(*) from public.inventory_moves m join public.inventory_items t on t.id = m.item_id
          where t.store_id = a and m.reason = 'opening') = 2, 'each with its opening count';
  assert (select count(*) from public.import_rows where import_id = i and item_id is not null and entry_id is not null) = 2,
    'what each row became is kept';
  assert (select rows_done = 2 and lines_written = 2 and items_added = 2 and first_line = 1 and last_line = 2
          and finished_at is null from public.imports where id = i), 'the import''s totals';
  assert exists (select 1 from public.audit_log where store_id = a and action = 'import.started'
                 and detail->>'number' = '1' and detail->>'file' = 'old-book.xlsx'), 'starting is in the activity log';
  assert (select count(*) from public.audit_log where store_id = a and action = 'book.entered') = 2,
    'each line is in the activity log';

  -- Sending the same batch again (say the answer was lost) adds nothing.
  res := public.import_chunk(i, batch);
  assert (res->>'done')::int = 0 and (res->>'skipped')::int = 2, 'already added rows are skipped';
  assert (select count(*) from public.book_entries where store_id = a) = 2, 'still two lines';
  assert (select count(*) from public.inventory_items where store_id = a) = 2, 'still two items';
end $$;

-- 3. A batch is all or nothing, and the error names the row --------------------------------
do $$
declare
  a uuid := 'b7000000-0000-0000-0000-00000000000a';
  i uuid := (select id from ids7 where k = 'guns');
begin
  begin
    perform public.import_chunk(i, jsonb_build_array(pg_temp.gun(4, 'Henry', 'HEN001', 10), pg_temp.gun(5, 'Colt', 'COL001', -2)));
    raise exception 'a date in the future should fail';
  exception when raise_exception then
    if sqlerrm not like 'row 5: %future%' then raise; end if;
  end;
  assert (select count(*) from public.book_entries where store_id = a) = 2, 'nothing from a failed batch is written';
  assert (select count(*) from public.inventory_items where store_id = a) = 2, 'no items from a failed batch';

  begin
    perform public.import_chunk(i, jsonb_build_array(
      jsonb_set(pg_temp.gun(4, 'GLOCK', 'glk001', 10), '{item,serial}', '"OTHER1"')));
    raise exception 'a firearm already on hand should fail';
  exception when unique_violation then
    if sqlerrm not like 'row 4:%' then raise; end if;
  end;

  begin
    perform public.import_chunk(i, jsonb_build_array(pg_temp.gun(4, 'Henry', 'HEN001', 10) #- '{entry,brought_forward}'));
    raise exception 'a line that doesn''t say where it was should fail';
  exception when raise_exception then
    if sqlerrm not like 'row 4: say where this firearm is recorded%' then raise; end if;
  end;

  begin
    perform public.import_chunk(i, jsonb_build_array(
      pg_temp.gun(4, 'Henry', 'HEN001', 10) #- '{entry,acquired_from_license}'));
    raise exception 'a line with no address or license should fail, as by hand';
  exception when check_violation then
    if sqlerrm not like 'row 4:%' then raise; end if;
  end;

  begin
    perform public.import_chunk(i, jsonb_build_array(jsonb_set(pg_temp.gun(4, 'Henry', 'HEN001', 10), '{item,kind}', '"ammunition"')));
    raise exception 'a stock item in a firearms import should fail';
  exception when raise_exception then
    if sqlerrm not like 'row 4: each firearm row is one firearm on hand' then raise; end if;
  end;

  begin
    perform public.import_chunk(i, jsonb_build_array(pg_temp.gun(9, 'Henry', 'HEN001', 10)));
    raise exception 'a row outside the import should fail';
  exception when raise_exception then
    if sqlerrm not like 'row 9: that row is not in this import' then raise; end if;
  end;

  begin
    perform public.import_chunk(i, jsonb_build_array(jsonb_build_object('item', null)));
    raise exception 'a row without its number should fail';
  exception when raise_exception then
    if sqlerrm not like 'each row needs its number in the file' then raise; end if;
  end;

  begin
    perform public.import_chunk(i, '[]');
    raise exception 'an empty batch should fail';
  exception when raise_exception then
    if sqlerrm not like 'send 1 to 500 rows at a time' then raise; end if;
  end;
  assert (select rows_done from public.imports where id = i) = 2, 'failed batches don''t count';
end $$;

-- 4. Nobody else adds to it ---------------------------------------------------------------
set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000003';
do $$ begin
  begin
    perform public.import_chunk((select id from ids7 where k = 'guns'), jsonb_build_array(pg_temp.gun(4, 'Henry', 'HEN001', 10)));
    raise exception 'a manager adding to the owner''s import should fail';
  exception when raise_exception then
    if sqlerrm not like '%only the person who started this import%' then raise; end if;
  end;
end $$;

set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000002';
do $$ begin
  assert (select count(*) from public.imports where store_id = 'b7000000-0000-0000-0000-00000000000a') = 1,
    'staff can see the store''s imports';
  begin
    perform public.import_chunk((select id from ids7 where k = 'guns'), jsonb_build_array(pg_temp.gun(4, 'Henry', 'HEN001', 10)));
    raise exception 'a clerk adding rows should fail';
  exception when raise_exception then
    if sqlerrm not like '%only an owner or manager can import%' then raise; end if;
  end;
end $$;

set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000004';
do $$
declare i uuid := (select id from ids7 where k = 'guns'); found jsonb;
begin
  assert (select count(*) from public.imports) = 0 and (select count(*) from public.import_rows) = 0,
    'another store sees none of these imports';
  found := public.import_existing('b7000000-0000-0000-0000-00000000000a', array['GLK001'], array[]::text[], array[]::text[], array[]::text[]);
  assert found = '{"lines": [], "items": []}'::jsonb, 'nor what''s in their book or inventory';
  begin
    perform public.import_chunk(i, jsonb_build_array(pg_temp.gun(4, 'Henry', 'HEN001', 10)));
    raise exception 'another store adding rows should fail';
  exception when raise_exception then
    if sqlerrm not like '%only an owner or manager can import%' then raise; end if;
  end;
  begin
    perform public.import_finish(i);
    raise exception 'another store finishing it should fail';
  exception when raise_exception then
    if sqlerrm not like '%only an owner or manager can import%' then raise; end if;
  end;
  begin
    perform public.import_undo(i);
    raise exception 'another store undoing it should fail';
  exception when raise_exception then
    if sqlerrm not like '%only an owner or manager can import%' then raise; end if;
  end;
end $$;

-- 5. Linking to what's already here --------------------------------------------------------
set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000001';
do $$
declare
  a uuid := 'b7000000-0000-0000-0000-00000000000a';
  line_only uuid; item_only uuid; both_line uuid; both_item uuid;
  found jsonb; imp jsonb; i uuid; res jsonb; linked_before int;
begin
  -- A line logged by hand with no item; an item with no line; and one of each, not yet tied.
  insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                   acquired_from_name, acquired_from_license)
  values (a, 'Henry', 'Golden Boy', 'LINK01', 'Rifle', '.22 LR', (select today from day7) - 5,
          'Sample Distributing', '1-23-456-78-9A-12345') returning id into line_only;
  insert into public.inventory_items (store_id, kind, name, brand, serial, quantity)
  values (a, 'firearm', 'Marlin 1895', 'Marlin', 'LINK02', 1) returning id into item_only;
  insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                   acquired_from_name, acquired_from_license)
  values (a, 'Savage', '110', 'LINK03', 'Rifle', '.308 Win', (select today from day7) - 5,
          'Sample Distributing', '1-23-456-78-9A-12345') returning id into both_line;
  insert into public.inventory_items (store_id, kind, name, brand, serial, quantity)
  values (a, 'firearm', 'Savage 110', 'Savage', 'LINK03', 1) returning id into both_item;

  found := public.import_existing(a, array['link01', 'LINK02', 'Link03', 'glk001', 'NOPE'], array[]::text[], array[]::text[], array[]::text[]);
  assert jsonb_array_length(found->'lines') = 3, 'lines on hand match whatever the case: LINK01, LINK03 and GLK001';
  assert (select count(*) from jsonb_array_elements(found->'items') x where x->>'serial' in ('LINK02', 'LINK03')) = 2,
    'items match too';
  assert (select x->>'open_line' from jsonb_array_elements(found->'items') x where x->>'serial' = 'GLK001') is not null,
    'an item already tied to a line on hand says so';
  found := public.import_existing(a, array[]::text[], array[]::text[], array[]::text[], array[]::text[],
                                  array['Paper bound book, page 3, line 7', 'Paper bound book, page 99, line 1']);
  assert jsonb_array_length(found->'lines') = 1 and found->'lines'->0->>'serial' = 'GLK001'
         and found->'lines'->0->>'brought_forward' = 'Paper bound book, page 3, line 7',
    'a line also matches on where it was brought forward from (how a firearm with no serial is found again)';

  imp := public.import_start(a, 'firearms', true, true, 'links.csv', 'FastBound', 3);
  i := (imp->>'id')::uuid;
  insert into ids7 values ('links', i);
  assert (imp->>'number')::int = 2, 'the next import is #2';
  linked_before := (select count(*) from public.audit_log where store_id = a and action = 'book.linked');
  res := public.import_chunk(i, jsonb_build_array(
    -- The line is there: add the item and tie them.
    jsonb_build_object('row', 1, 'link_entry', line_only, 'item', pg_temp.gun(1, 'Henry', 'LINK01', 5)->'item'),
    -- The item is there: write the line, tied to it.
    jsonb_build_object('row', 2, 'link_item', item_only, 'entry', pg_temp.gun(2, 'Marlin', 'LINK02', 5, 'FastBound, item 88')->'entry'),
    -- Both are there: just tie them.
    jsonb_build_object('row', 3, 'link_entry', both_line, 'link_item', both_item)));
  assert (res->>'done')::int = 3 and (res->>'items')::int = 1 and jsonb_array_length(res->'lines') = 1, 'one item and one line added';
  assert (select t.serial from public.book_entries b join public.inventory_items t on t.id = b.item_id where b.id = line_only) = 'LINK01',
    'the existing line is tied to its new item';
  assert (select item_id from public.book_entries where store_id = a and serial = 'LINK02') = item_only,
    'the new line is tied to the existing item';
  assert (select item_id from public.book_entries where id = both_line) = both_item, 'the two already here are tied';
  assert (select count(*) from public.audit_log where store_id = a and action = 'book.linked') = linked_before + 2,
    'tying lines is in the activity log';
  assert (select linked_entry_id = line_only and item_id is not null and entry_id is null
          from public.import_rows where import_id = i and row_number = 1), 'row 1 added an item and linked a line';
  assert (select linked_item_id = item_only and entry_id is not null and item_id is null
          from public.import_rows where import_id = i and row_number = 2), 'row 2 added a line and linked an item';

  -- Tying an item that already has a line on hand fails, as it does by hand.
  imp := public.import_start(a, 'firearms', true, true, 'again.csv', 'FastBound', 1);
  begin
    perform public.import_chunk((imp->>'id')::uuid, jsonb_build_array(
      jsonb_build_object('row', 1, 'link_item', item_only, 'entry', pg_temp.gun(1, 'Marlin', 'LINK04', 5, 'FastBound, item 89')->'entry')));
    raise exception 'a second line on hand for one item should fail';
  exception when unique_violation then
    if sqlerrm not like 'row 1:%' then raise; end if;
  end;
  perform public.import_finish((imp->>'id')::uuid);
  perform public.import_finish(i);
end $$;

-- 6. Finishing ---------------------------------------------------------------------------
do $$
declare a uuid := 'b7000000-0000-0000-0000-00000000000a'; i uuid := (select id from ids7 where k = 'guns'); r jsonb;
begin
  r := public.import_finish(i, 5, 2);
  assert r->>'finished_at' is not null, 'finished';
  assert (r->>'rows_skipped')::int = 5 and (r->>'rows_problems')::int = 2, 'skipped rows and problem rows are kept';
  assert (select detail->>'lines' = '2' and detail->>'done' = '2' and detail->>'first_line' = '1'
                 and detail->>'skipped' = '5' and detail->>'problems' = '2'
          from public.audit_log where store_id = a and action = 'import.finished' and detail->>'number' = '1'),
    'the totals are in the activity log';
  r := public.import_finish(i, 9, 9);
  assert (r->>'rows_skipped')::int = 5, 'finishing again changes no counts';
  assert (select count(*) from public.audit_log where store_id = a and action = 'import.finished' and detail->>'number' = '1') = 1,
    'finishing twice changes nothing';
  begin
    perform public.import_chunk(i, jsonb_build_array(pg_temp.gun(4, 'Henry', 'HEN001', 10)));
    raise exception 'adding to a finished import should fail';
  exception when raise_exception then
    if sqlerrm not like '%this import is finished%' then raise; end if;
  end;
end $$;

-- What an import wrote: its page, the close-out list and the report.
do $$
declare guns uuid := (select id from ids7 where k = 'guns'); links uuid := (select id from ids7 where k = 'links');
begin
  assert (select count(*) from public.import_report(guns)) = 2, 'one report row per row imported';
  assert (select array_agg(entry_number order by row_number) from public.import_report(guns)) = array[1, 2],
    'each row''s new line, in the file''s order';
  assert (select bool_and(item_id is not null and item_kind = 'firearm' and item_quantity = 1 and not item_archived
                          and brought_forward like 'Paper bound book, page %' and disposed_on is null and entered_at is not null)
          from public.import_report(guns)), 'with its item and where it was brought forward from';
  assert (select entry_id is null and item_name = 'Henry Sample' and linked_entry_number is not null and linked_item_id is null
          from public.import_report(links) where row_number = 1), 'a row that added an item to a line already here';
  assert (select entry_number is not null and item_id is null and linked_item_name = 'Marlin 1895'
          from public.import_report(links) where row_number = 2), 'a row that wrote a line for an item already here';
  assert (select entry_id is null and item_id is null and linked_entry_id is not null and linked_item_name = 'Savage 110'
          from public.import_report(links) where row_number = 3), 'a row that tied two records already here';
  -- A page at a time, picking up after the last row read.
  assert (select array_agg(row_number order by row_number) from public.import_report(links, 0, 2)) = array[1, 2], 'the first page';
  assert (select array_agg(row_number order by row_number) from public.import_report(links, 2, 2)) = array[3], 'the next page';
  assert (select count(*) from public.import_report(links, 3, 2)) = 0, 'nothing after the last row';
  assert (select count(*) from public.import_report(links, 0, 0)) = 1, 'at least one row a page';
  assert (select count(*) from public.import_report(links, null, null)) = 3, 'blanks read as the start and a full page';
  assert (select count(*) from public.import_report(gen_random_uuid())) = 0, 'an import that isn''t there';
end $$;
set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000004';
do $$ begin
  assert (select count(*) from public.import_report((select id from ids7 where k = 'guns'))) = 0,
    'another store''s owner sees nothing of this import';
end $$;
set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000002';
do $$ begin
  assert (select count(*) from public.import_report((select id from ids7 where k = 'guns'))) = 2,
    'the store''s clerks can see what it wrote';
end $$;

-- 7. Other stock, and undo ------------------------------------------------------------------
set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000003';
do $$
declare a uuid := 'b7000000-0000-0000-0000-00000000000a'; imp jsonb; i uuid; res jsonb;
begin
  imp := public.import_start(a, 'stock', false, true, 'stock.xlsx', 'ignored', 4);
  i := (imp->>'id')::uuid;
  insert into ids7 values ('stock', i);
  assert (select source is null and not to_book from public.imports where id = i), 'stock has no book source';
  begin
    perform public.import_chunk(i, jsonb_build_array(pg_temp.stock(1, 'firearm', 'Glock 17', 'G17', 1)));
    raise exception 'a firearm in a stock import should fail';
  exception when raise_exception then
    if sqlerrm not like 'row 1: firearms go in through a firearms import' then raise; end if;
  end;
  begin
    perform public.import_chunk(i, jsonb_build_array(
      jsonb_build_object('row', 1, 'entry', pg_temp.gun(1, 'Henry', 'HEN002', 5)->'entry')));
    raise exception 'a line in a stock import should fail';
  exception when raise_exception then
    if sqlerrm not like 'row 1: this import does not write the bound book' then raise; end if;
  end;
  begin
    perform public.import_chunk(i, jsonb_build_array(pg_temp.stock(1, 'ammunition', '9mm 115gr FMJ', 'OPT-1', 10),
                                                     pg_temp.stock(2, 'optic', 'Red dot', 'opt-1', 1)));
    raise exception 'two items with one SKU should fail';
  exception when unique_violation then
    if sqlerrm not like 'row 2:%' then raise; end if;
  end;
  res := public.import_chunk(i, jsonb_build_array(
    pg_temp.stock(1, 'ammunition', '9mm 115gr FMJ, 50 rounds', 'AMMO-9', 10),
    pg_temp.stock(2, 'accessory', 'IWB holster', 'HOL-1', 0),
    pg_temp.stock(3, 'optic', 'Red dot sight', 'OPT-1', 2)));
  assert (res->>'done')::int = 3 and (res->>'items')::int = 3 and res->'lines' = '[]'::jsonb, 'three items in, no lines';
  assert (select quantity from public.inventory_items where store_id = a and sku = 'AMMO-9') = 10, 'with their counts';
  assert (select received_on from public.inventory_items where store_id = a and sku = 'HOL-1') = (select today from day7),
    'received today when the file has no date';
  perform public.import_finish(i);
end $$;

-- A clerk sells one of the red dots.
set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000002';
insert into public.inventory_moves (store_id, item_id, delta, reason)
select store_id, id, -1, 'sold' from public.inventory_items where sku = 'OPT-1' and store_id = 'b7000000-0000-0000-0000-00000000000a';
do $$ begin
  begin
    perform public.import_undo((select id from ids7 where k = 'stock'));
    raise exception 'a clerk undoing an import should fail';
  exception when raise_exception then
    if sqlerrm not like '%only an owner or manager can import%' then raise; end if;
  end;
end $$;

set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000003';
do $$
declare a uuid := 'b7000000-0000-0000-0000-00000000000a'; i uuid := (select id from ids7 where k = 'stock'); res jsonb;
begin
  res := public.import_undo(i);
  assert res = '{"archived": 2, "kept": 1}'::jsonb, 'two archived; the red dots, sold since, are kept';
  assert (select archived and quantity = 0 from public.inventory_items where store_id = a and sku = 'AMMO-9'), 'ammo archived at 0';
  assert exists (select 1 from public.inventory_moves m join public.inventory_items t on t.id = m.item_id
                 where t.sku = 'AMMO-9' and m.reason = 'count' and m.delta = -10 and m.note = 'Import #4 undone'),
    'its stock leaves with a recorded move';
  assert (select archived from public.inventory_items where store_id = a and sku = 'HOL-1'), 'the holster archived';
  assert (select not archived and quantity = 1 from public.inventory_items where store_id = a and sku = 'OPT-1'), 'red dots kept';
  assert (select undone_at is not null and undone_by = auth.uid() from public.imports where id = i), 'marked undone';
  assert exists (select 1 from public.audit_log where store_id = a and action = 'import.undone'
                 and detail->>'archived' = '2' and detail->>'kept' = '1'), 'undoing is in the activity log';
  begin
    perform public.import_undo(i);
    raise exception 'undoing twice should fail';
  exception when raise_exception then
    if sqlerrm not like '%already undone%' then raise; end if;
  end;
  begin
    perform public.import_undo((select id from ids7 where k = 'guns'));
    raise exception 'undoing an import that wrote the book should fail';
  exception when raise_exception then
    if sqlerrm not like '%the bound book is permanent%' then raise; end if;
  end;
  -- The archived ammo no longer holds its SKU; the red dots, still active, do.
  insert into public.inventory_items (store_id, kind, name, sku, quantity) values (a, 'ammunition', '9mm FMJ', 'ammo-9', 5);
  begin
    insert into public.inventory_items (store_id, kind, name, sku, quantity) values (a, 'optic', 'Another red dot', 'opt-1', 1);
    raise exception 'an active SKU should still be one item';
  exception when unique_violation then null;
  end;
end $$;

-- 8. Firearms into inventory only, for a store without the book ----------------------------
set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000004';
do $$
declare b uuid := 'b7000000-0000-0000-0000-00000000000b'; imp jsonb; res jsonb;
begin
  imp := public.import_start(b, 'firearms', false, true, 'guns.csv', 'Paper bound book', 2);
  assert (imp->>'number')::int = 1, 'numbered per store';
  assert (select source is null from public.imports where id = (imp->>'id')::uuid), 'no source without the book';
  begin
    perform public.import_chunk((imp->>'id')::uuid, jsonb_build_array(pg_temp.gun(1, 'Glock', 'B001', 3)));
    raise exception 'a line in an inventory-only import should fail';
  exception when raise_exception then
    if sqlerrm not like 'row 1: this import does not write the bound book' then raise; end if;
  end;
  res := public.import_chunk((imp->>'id')::uuid, jsonb_build_array(pg_temp.gun(1, 'Glock', 'B001', 3) - 'entry'));
  assert (res->>'items')::int = 1 and (select count(*) from public.inventory_items where store_id = b) = 1, 'item added';
  begin
    perform public.import_chunk((imp->>'id')::uuid, jsonb_build_array(
      jsonb_set(pg_temp.gun(2, 'Glock', 'B002', 3) - 'entry', '{item,quantity}', '2')));
    raise exception 'a firearm row of two should fail';
  exception when raise_exception then
    if sqlerrm not like 'row 2: each firearm row is one firearm on hand' then raise; end if;
  end;
  res := public.import_undo((imp->>'id')::uuid);
  assert res = '{"archived": 1, "kept": 0}'::jsonb, 'an inventory-only firearms import can be undone';
end $$;

-- 9. Demo stores -------------------------------------------------------------------------
set request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000001';
create temp table demo7 as select public.create_demo_store('Import Demo', 'Import Demo', '2026-12-01') as id;
do $$
declare d uuid := (select id from demo7); imp jsonb;
begin
  imp := public.import_start(d, 'firearms', true, true, 'practice.csv', 'Paper bound book', 1);
  perform public.import_chunk((imp->>'id')::uuid, jsonb_build_array(pg_temp.gun(1, 'Glock', 'DEMO-IMP1', 3)));
  perform public.import_finish((imp->>'id')::uuid);
  perform public.clear_demo_store(d);
  assert not exists (select 1 from public.imports where store_id = d), 'emptying a demo store empties its imports';
  assert not exists (select 1 from public.import_rows where store_id = d), 'and what they added';
  imp := public.import_start(d, 'stock', false, true, 'practice.csv', null, 1);
  perform public.import_chunk((imp->>'id')::uuid, jsonb_build_array(pg_temp.stock(1, 'ammunition', 'Practice ammo', 'P-1', 3)));
  perform public.delete_demo_store(d);
  assert not exists (select 1 from public.stores where id = d), 'a demo store with imports can still be deleted';
  assert (select count(*) from public.imports where store_id = 'b7000000-0000-0000-0000-00000000000a') = 4,
    'the real store''s imports are untouched';
end $$;

-- Visitors who aren't signed in get nothing.
reset role;
set role anon;
do $$ begin
  begin
    perform count(*) from public.imports;
    raise exception 'anon reading imports should fail';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.import_start('b7000000-0000-0000-0000-00000000000a', 'stock', false, true, 'x.csv', null, 1);
    raise exception 'anon starting an import should fail';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.import_report((select id from public.imports limit 1));
    raise exception 'anon reading an import report should fail';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
\echo IMPORT TESTS PASSED
