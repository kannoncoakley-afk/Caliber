\set ON_ERROR_STOP on
-- The bound book: off until the owner turns it on, numbered lines, nothing deleted, changes
-- only through a disposition (once) or a correction (owner or manager, with a reason, and
-- the replaced values kept), and demo stores' sample books.
-- Local test only. Never run this file in Supabase.
insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'owner@book.test'),
  ('a0000000-0000-0000-0000-000000000002', 'clerk@book.test'),
  ('a0000000-0000-0000-0000-000000000003', 'manager@book.test'),
  ('a0000000-0000-0000-0000-000000000004', 'other@book.test');
insert into public.stores (id, slug, name, notice_name, timezone) values
  ('b0000000-0000-0000-0000-00000000000a', 'book-a', 'Book A', 'Book A', 'America/Chicago'),
  ('b0000000-0000-0000-0000-00000000000b', 'book-b', 'Book B', 'Book B', 'America/Chicago');
insert into public.store_members (store_id, user_id, role) values
  ('b0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'owner'),
  ('b0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000002', 'clerk'),
  ('b0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000003', 'manager'),
  ('b0000000-0000-0000-0000-00000000000b', 'a0000000-0000-0000-0000-000000000004', 'owner');
insert into public.transfers (id, store_id, customer_name, customer_phone, firearm_type, item_description) values
  ('c0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-00000000000a', 'Alma Archer', '+13195550601', 'handgun', 'Glock 19 9mm'),
  ('c0000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-00000000000b', 'Bert Baker', '+13195550602', 'long_gun', 'Ruger 10/22'),
  ('c0000000-0000-0000-0000-00000000000c', 'b0000000-0000-0000-0000-00000000000a', 'Hal Hughes', '+13195550604', 'long_gun', 'Marlin 60');
insert into public.work_tickets (id, store_id, customer_name, customer_phone, item_description, work_requested, is_firearm) values
  ('d0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-00000000000a', 'Cal Carter', '+13195550603',
   'Remington 870 12 ga', 'Clean it', true),
  ('d0000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-00000000000a', 'Ida Irwin', '+13195550605',
   'Marlin 60 .22', 'Fix the feed', true);

-- Helper: today in the stores' time zone.
create temp table day as select (now() at time zone 'America/Chicago')::date as today;
grant select on day to authenticated;

set role authenticated;
set request.jwt.claims = '';

-- 1. Off until the owner turns it on -------------------------------------------------
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                     acquired_from_name, acquired_from_license)
    values ('b0000000-0000-0000-0000-00000000000a', 'Glock', '19', 'ABC123', 'Pistol', '9mm', (select today from day),
            'Big Distributor', '1-23-456-78-9A-12345');
    raise exception 'a line before the book is on should fail';
  exception when raise_exception then
    if sqlerrm not like '%turn on the bound book%' then raise; end if;
  end;
  begin
    perform public.set_book_settings('b0000000-0000-0000-0000-00000000000a', true, false, null);
    raise exception 'a clerk turning the book on should fail';
  exception when raise_exception then
    if sqlerrm not like '%only the owner%' then raise; end if;
  end;
end $$;

set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000003';
do $$ begin
  begin
    perform public.set_book_settings('b0000000-0000-0000-0000-00000000000a', true, false, null);
    raise exception 'a manager turning the book on should fail';
  exception when raise_exception then
    if sqlerrm not like '%only the owner%' then raise; end if;
  end;
  begin
    update public.stores set book_enabled = true where id = 'b0000000-0000-0000-0000-00000000000a';
    raise exception 'switching the book on by editing the store should fail';
  exception when raise_exception then
    if sqlerrm not like '%set_book_settings%' then raise; end if;
  end;
end $$;

set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
do $$ begin
  begin
    perform public.set_book_settings('b0000000-0000-0000-0000-00000000000a', true, false, 'not a license!');
    raise exception 'a bad license number should fail';
  exception when raise_exception then
    if sqlerrm not like '%check the license number%' then raise; end if;
  end;
  perform public.set_book_settings('b0000000-0000-0000-0000-00000000000a', true, false, ' 1-42-123-01-6a-54321 ');
  assert (select book_enabled and book_started_at is not null and license_number = '1-42-123-01-6A-54321'
          from public.stores where id = 'b0000000-0000-0000-0000-00000000000a'), 'book on, start time and license saved';
  assert exists (select 1 from public.audit_log where store_id = 'b0000000-0000-0000-0000-00000000000a'
                 and action = 'store.updated' and detail->'changes' ? 'book_enabled'), 'turning it on is in the activity log';
end $$;

-- 2. Writing lines ------------------------------------------------------------------
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000002';
create temp table line1 (id uuid);
grant all on line1 to authenticated;
do $$
declare e public.book_entries;
begin
  insert into public.book_entries (store_id, number, manufacturer, model, serial, type, caliber, acquired_on,
                                   acquired_from_name, acquired_from_license, transfer_id, entered_at, entered_by)
  values ('b0000000-0000-0000-0000-00000000000a', 77, 'Glock', '19', 'ABC123', 'Pistol', '9mm', (select today from day) - 1,
          'Big Distributor', '1-23-456-78-9A-12345', 'c0000000-0000-0000-0000-00000000000a',
          now() - interval '30 days', 'a0000000-0000-0000-0000-000000000001')
  returning * into e;
  insert into line1 values (e.id);
  assert e.number = 1, 'the first line is number 1, whatever number is sent';
  assert e.entered_at > now() - interval '1 minute', 'a real line is stamped now';
  assert e.entered_by = 'a0000000-0000-0000-0000-000000000002', 'the clerk who wrote it is recorded';
  assert e.disposed_on is null, 'on hand';
end $$;

do $$ begin
  -- No future dates.
  begin
    insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                     acquired_from_name, acquired_from_license)
    values ('b0000000-0000-0000-0000-00000000000a', 'Ruger', 'LCP', 'XYZ1', 'Pistol', '.380', (select today from day) + 1,
            'Big Distributor', '1-23-456-78-9A-12345');
    raise exception 'a future date received should fail';
  exception when raise_exception then
    if sqlerrm not like '%cannot be in the future%' then raise; end if;
  end;
  -- Name and address, or name and license number.
  begin
    insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on, acquired_from_name)
    values ('b0000000-0000-0000-0000-00000000000a', 'Ruger', 'LCP', 'XYZ1', 'Pistol', '.380', (select today from day), 'Someone');
    raise exception 'a line without an address or license should fail';
  exception when check_violation then
    if sqlerrm not like '%book_acquired_from%' then raise; end if;
  end;
  -- A real store records the disposition later, with book_dispose.
  begin
    insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                     acquired_from_name, acquired_from_license, disposed_on, disposed_kind, disposed_to_name,
                                     disposed_to_address, disposed_entered_at)
    values ('b0000000-0000-0000-0000-00000000000a', 'Ruger', 'LCP', 'XYZ1', 'Pistol', '.380', (select today from day),
            'Big Distributor', '1-23-456-78-9A-12345', (select today from day), 'sale', 'Dee Dawson', '1 Main St, Town, IA',
            now());
    raise exception 'a disposition written with the line should fail';
  exception when raise_exception then
    if sqlerrm not like '%book_dispose%' then raise; end if;
  end;
  -- The same firearm can't be on hand twice (case doesn't matter)...
  begin
    insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                     acquired_from_name, acquired_from_license)
    values ('b0000000-0000-0000-0000-00000000000a', 'GLOCK', '19', 'abc123', 'Pistol', '9mm', (select today from day),
            'Big Distributor', '1-23-456-78-9A-12345');
    raise exception 'the same firearm on hand twice should fail';
  exception when unique_violation then null;
  end;
end $$;

-- ...but another maker's gun with the same serial is fine, as are guns with no serial.
insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                 acquired_from_name, acquired_from_address)
values ('b0000000-0000-0000-0000-00000000000a', 'Smith & Wesson', 'M&P9', 'ABC123', 'Pistol', '9mm', (select today from day),
        'Ed Evans', '2 Oak St, Town, IA 50000'),
       ('b0000000-0000-0000-0000-00000000000a', 'Marlin', '60', 'NSN', 'Rifle', '.22 LR', (select today from day),
        'Fay Fox', '3 Elm St, Town, IA 50000'),
       ('b0000000-0000-0000-0000-00000000000a', 'Marlin', '60', 'NSN', 'Rifle', '.22 LR', (select today from day),
        'Fay Fox', '3 Elm St, Town, IA 50000');
do $$ begin
  assert (select array_agg(number order by number) from public.book_entries
          where store_id = 'b0000000-0000-0000-0000-00000000000a') = array[1, 2, 3, 4], 'lines are numbered in order';
end $$;

-- Lines point only at their own store's transfers, and a service ticket's box ticks itself.
do $$ begin
  begin
    insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                     acquired_from_name, acquired_from_license, transfer_id)
    values ('b0000000-0000-0000-0000-00000000000a', 'Ruger', '10/22', 'R1', 'Rifle', '.22 LR', (select today from day),
            'Big Distributor', '1-23-456-78-9A-12345', 'c0000000-0000-0000-0000-00000000000b');
    raise exception 'a line pointing at another store''s transfer should fail';
  exception when foreign_key_violation then null;
  end;
  assert not (select logged_in_book from public.work_tickets where id = 'd0000000-0000-0000-0000-00000000000a'), 'not logged yet';
  insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                   acquired_from_name, acquired_from_address, ticket_id)
  values ('b0000000-0000-0000-0000-00000000000a', 'Remington', '870', 'RS12345', 'Shotgun', '12 GA', (select today from day),
          'Cal Carter', '4 Pine St, Town, IA 50000', 'd0000000-0000-0000-0000-00000000000a');
  assert (select logged_in_book from public.work_tickets where id = 'd0000000-0000-0000-0000-00000000000a'),
    'the ticket shows it is in the bound book';
end $$;

-- An inventory firearm is on hand in the book once.
do $$
declare item uuid;
begin
  insert into public.inventory_items (store_id, kind, name, serial, quantity)
    values ('b0000000-0000-0000-0000-00000000000a', 'firearm', 'Sig P365', 'SIG1', 1) returning id into item;
  insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                   acquired_from_name, acquired_from_license, item_id)
  values ('b0000000-0000-0000-0000-00000000000a', 'Sig Sauer', 'P365', 'SIG1', 'Pistol', '9mm', (select today from day),
          'Big Distributor', '1-23-456-78-9A-12345', item);
  begin
    insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                     acquired_from_name, acquired_from_license, item_id)
    values ('b0000000-0000-0000-0000-00000000000a', 'Sig', 'P365', 'SIG1-X', 'Pistol', '9mm', (select today from day),
            'Big Distributor', '1-23-456-78-9A-12345', item);
    raise exception 'an item on hand twice should fail';
  exception when unique_violation then null;
  end;
end $$;

-- 3. Nothing is edited or deleted directly ------------------------------------------------
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
update public.book_entries set serial = 'CHANGED' where id = (select id from line1);
delete from public.book_entries where id = (select id from line1);
do $$ begin
  assert (select serial from public.book_entries where id = (select id from line1)) = 'ABC123',
    'even the owner cannot edit a line directly';
  assert exists (select 1 from public.audit_log where action = 'book.entered'
                 and detail->>'entry_id' = (select id from line1)::text and detail->>'serial' = 'ABC123'),
    'new lines are in the activity log';
end $$;
reset role;
do $$ begin
  begin
    update public.book_entries set serial = 'CHANGED' where id = (select id from line1);
    raise exception 'a direct edit by the database owner should fail too';
  exception when raise_exception then
    if sqlerrm not like '%book_dispose or book_correct%' then raise; end if;
  end;
  begin
    delete from public.book_entries where id = (select id from line1);
    raise exception 'deleting a line should fail';
  exception when raise_exception then
    if sqlerrm not like '%permanent%' then raise; end if;
  end;
  begin
    delete from public.stores where id = 'b0000000-0000-0000-0000-00000000000a';
    raise exception 'deleting a real store with a bound book should fail';
  exception when raise_exception then
    if sqlerrm not like '%permanent%' then raise; end if;
  end;
  begin
    delete from public.transfers where id = 'c0000000-0000-0000-0000-00000000000a';
    raise exception 'deleting a transfer that is in the book should fail';
  exception when foreign_key_violation then null;
  end;
end $$;

-- Other stores see nothing and can't write here.
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000004';
do $$ begin
  assert (select count(*) from public.book_entries) = 0, 'another store sees none of these lines';
  begin
    insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on,
                                     acquired_from_name, acquired_from_license)
    values ('b0000000-0000-0000-0000-00000000000a', 'Ruger', 'LCP', 'XYZ9', 'Pistol', '.380', (select today from day),
            'Big Distributor', '1-23-456-78-9A-12345');
    raise exception 'writing in another store''s book should fail';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.book_dispose((select id from line1), (select today from day), 'sale', 'Mallory', '1 Main St, Town, IA');
    raise exception 'disposing another store''s line should fail';
  exception when raise_exception then
    if sqlerrm not like '%not found%' then raise; end if;
  end;
  begin
    perform public.book_correct((select id from line1), '{"serial": "X"}', 'just because');
    raise exception 'correcting another store''s line should fail';
  exception when raise_exception then
    if sqlerrm not like '%not found%' then raise; end if;
  end;
end $$;

-- 4. Dispositions -------------------------------------------------------------------
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000002';
do $$
declare id1 uuid := (select id from line1); t date := (select today from day);
begin
  begin
    perform public.book_dispose(id1, t, 'sale', 'Dee Dawson');
    raise exception 'a sale without the buyer''s address should fail';
  exception when raise_exception then
    if sqlerrm not like '%address or the 4473 number%' then raise; end if;
  end;
  begin
    perform public.book_dispose(id1, t, 'sale', 'Dee Dawson', null, null, '2026-0042');
    raise exception 'a 4473 number alone should fail unless the store numbers its 4473s';
  exception when raise_exception then
    if sqlerrm not like '%only for stores that number%' then raise; end if;
  end;
  begin
    perform public.book_dispose(id1, t, 'licensee', 'Other Gun Shop', '9 Gun Rd, Town, IA');
    raise exception 'a transfer to a licensee without their license should fail';
  exception when raise_exception then
    if sqlerrm not like '%license number%' then raise; end if;
  end;
  begin
    perform public.book_dispose(id1, t - 5, 'sale', 'Dee Dawson', '5 Main St, Town, IA 50000');
    raise exception 'a disposition before the date received should fail';
  exception when raise_exception then
    if sqlerrm not like '%before the date received%' then raise; end if;
  end;
  begin
    perform public.book_dispose(id1, t + 1, 'sale', 'Dee Dawson', '5 Main St, Town, IA 50000');
    raise exception 'a future disposition should fail';
  exception when raise_exception then
    if sqlerrm not like '%cannot be in the future%' then raise; end if;
  end;
  begin
    perform public.book_dispose(id1, t, 'lost_stolen', 'Lost or stolen');
    raise exception 'lost or stolen without the ATF incident number should fail';
  exception when raise_exception then
    if sqlerrm not like '%ATF incident number%' then raise; end if;
  end;
  perform public.book_dispose(id1, t, 'sale', '  Dee Dawson ', ' 5 Main St, Town, IA 50000 ', null, '4473-0042');
  assert (select disposed_on = t and disposed_kind = 'sale' and disposed_to_name = 'Dee Dawson'
                 and disposed_to_address = '5 Main St, Town, IA 50000' and disposed_4473 = '4473-0042'
                 and disposed_entered_by = 'a0000000-0000-0000-0000-000000000002' and disposed_entered_at > now() - interval '1 minute'
          from public.book_entries where id = id1), 'the sale is recorded, trimmed, with who and when';
  begin
    perform public.book_dispose(id1, t, 'sale', 'Someone Else', '6 Main St, Town, IA 50000');
    raise exception 'a second disposition should fail';
  exception when raise_exception then
    if sqlerrm not like '%already has a disposition%' then raise; end if;
  end;
end $$;

-- Once the owner says the store numbers its 4473s, the number alone is enough.
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
do $$ begin
  perform public.set_book_settings('b0000000-0000-0000-0000-00000000000a', true, true, '1-42-123-01-6A-54321');
end $$;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000002';
do $$
declare e2 uuid := (select id from public.book_entries where number = 2 and store_id = 'b0000000-0000-0000-0000-00000000000a');
begin
  perform public.book_dispose(e2, (select today from day), 'sale', 'Gil Gray', null, null, '4473-0043');
  assert (select disposed_4473 = '4473-0043' and disposed_to_address is null from public.book_entries where id = e2),
    'a numbered 4473 stands in for the address';
end $$;

-- A line already in the book (say, brought forward from paper) can be tied to its order,
-- ticket or item once. The A&D record itself doesn't change.
do $$
declare
  l3 uuid := (select id from public.book_entries where number = 3 and store_id = 'b0000000-0000-0000-0000-00000000000a');
  l4 uuid := (select id from public.book_entries where number = 4 and store_id = 'b0000000-0000-0000-0000-00000000000a');
  item uuid := (select item_id from public.book_entries where number = 6 and store_id = 'b0000000-0000-0000-0000-00000000000a');
begin
  begin
    perform public.book_link(l3, 'c0000000-0000-0000-0000-00000000000c', 'd0000000-0000-0000-0000-00000000000b');
    raise exception 'two links at once should fail';
  exception when raise_exception then
    if sqlerrm not like '%one order, ticket or item%' then raise; end if;
  end;
  perform public.book_link(l3, p_transfer => 'c0000000-0000-0000-0000-00000000000c');
  assert (select transfer_id = 'c0000000-0000-0000-0000-00000000000c' and serial = 'NSN' and number = 3
          from public.book_entries where id = l3), 'the line is linked and otherwise unchanged';
  begin
    perform public.book_link(l3, p_transfer => 'c0000000-0000-0000-0000-00000000000a');
    raise exception 'changing a link should fail';
  exception when raise_exception then
    if sqlerrm not like '%already linked to a transfer%' then raise; end if;
  end;
  begin
    perform public.book_link(l4, p_transfer => 'c0000000-0000-0000-0000-00000000000b');
    raise exception 'linking to another store''s transfer should fail';
  exception when raise_exception then
    if sqlerrm not like '%not found in this store%' then raise; end if;
  end;
  begin
    perform public.book_link(l4, p_item => item);
    raise exception 'an item with a line on hand should not get a second one';
  exception when raise_exception then
    if sqlerrm not like '%already has a line on hand%' then raise; end if;
  end;
  assert not (select logged_in_book from public.work_tickets where id = 'd0000000-0000-0000-0000-00000000000b'), 'ticket not logged yet';
  perform public.book_link(l4, p_ticket => 'd0000000-0000-0000-0000-00000000000b');
  assert (select logged_in_book from public.work_tickets where id = 'd0000000-0000-0000-0000-00000000000b'),
    'linking ticks the ticket''s bound book box';
end $$;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000004';
do $$ begin
  begin
    perform public.book_link((select id from line1), p_ticket => 'd0000000-0000-0000-0000-00000000000b');
    raise exception 'linking another store''s line should fail';
  exception when raise_exception then
    if sqlerrm not like '%not found%' then raise; end if;
  end;
end $$;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
do $$ begin
  assert exists (select 1 from public.audit_log where action = 'book.linked' and detail->>'number' = '3'
                 and detail->>'to' = 'transfer' and transfer_id = 'c0000000-0000-0000-0000-00000000000c'),
    'links are in the activity log';
end $$;
reset role;
do $$ begin
  perform set_config('caliber.book_change', 'on', true);
  begin
    update public.book_entries set ticket_id = null where number = 5 and store_id = 'b0000000-0000-0000-0000-00000000000a';
    raise exception 'removing a link directly should fail';
  exception when raise_exception then
    if sqlerrm not like '%keeps its links%' then raise; end if;
  end;
  perform set_config('caliber.book_link', 'on', true);
  begin
    update public.book_entries set transfer_id = 'c0000000-0000-0000-0000-00000000000a' where number = 3 and store_id = 'b0000000-0000-0000-0000-00000000000a';
    raise exception 'replacing a link should fail even with the flag';
  exception when raise_exception then
    if sqlerrm not like '%keeps its links%' then raise; end if;
  end;
  perform set_config('caliber.book_link', '', true);
  perform set_config('caliber.book_change', '', true);
end $$;
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000002';

-- 5. Corrections --------------------------------------------------------------------
do $$ begin
  begin
    perform public.book_correct((select id from line1), '{"serial": "ABC124"}', 'typo');
    raise exception 'a clerk correcting the book should fail';
  exception when raise_exception then
    if sqlerrm not like '%only an owner or manager%' then raise; end if;
  end;
end $$;

set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000003';
do $$
declare id1 uuid := (select id from line1); c public.book_corrections;
begin
  begin
    perform public.book_correct(id1, '{"serial": "ABC124"}', ' ');
    raise exception 'a correction without a reason should fail';
  exception when raise_exception then
    if sqlerrm not like '%say why%' then raise; end if;
  end;
  begin
    perform public.book_correct(id1, '{"number": 99}', 'renumber');
    raise exception 'correcting the line number should fail';
  exception when raise_exception then
    if sqlerrm not like '%cannot be corrected%' then raise; end if;
  end;
  begin
    perform public.book_correct(id1, '{"serial": "ABC123"}', 'no change');
    raise exception 'a correction that changes nothing should fail';
  exception when raise_exception then
    if sqlerrm not like '%nothing changed%' then raise; end if;
  end;
  begin
    perform public.book_correct(id1, '{"acquired_from_license": ""}', 'remove it');
    raise exception 'removing the only way to identify the source should fail';
  exception when raise_exception then
    if sqlerrm not like '%address or license number%' then raise; end if;
  end;
  assert exists (select 1 from public.audit_log where action = 'book.disposed' and detail->>'entry_id' = id1::text
                 and detail->>'to' = 'Dee Dawson'), 'dispositions are in the activity log';
  perform public.book_correct(id1, '{"serial": " ABC124 ", "caliber": "9mm Luger"}', 'Serial misread at check-in');
  assert (select serial = 'ABC124' and caliber = '9mm Luger' from public.book_entries where id = id1), 'corrected';
  select * into c from public.book_corrections where entry_id = id1;
  assert c.before = '{"serial": "ABC123", "caliber": "9mm"}'::jsonb, format('the replaced values are kept (got %s)', c.before);
  assert c.after = '{"serial": "ABC124", "caliber": "9mm Luger"}'::jsonb, 'the new values are kept';
  assert c.actor = 'a0000000-0000-0000-0000-000000000003' and c.reason = 'Serial misread at check-in', 'who and why';
  assert exists (select 1 from public.audit_log where action = 'book.corrected' and (detail->>'serial_changed')::boolean),
    'a serial correction is in the activity log';

  -- A disposition recorded in error comes off, with its details kept in the correction.
  perform public.book_correct(id1, '{"disposed_on": ""}', 'Recorded on the wrong line');
  assert (select disposed_on is null and disposed_kind is null and disposed_to_name is null and disposed_entered_at is null
          from public.book_entries where id = id1), 'the line is back on hand';
  select * into c from public.book_corrections where entry_id = id1 order by id desc limit 1;
  assert c.before->>'disposed_to_name' = 'Dee Dawson' and c.before ? 'disposed_entered_at'
     and c.before->>'disposed_entered_by' = 'a0000000-0000-0000-0000-000000000002',
    'the removed disposition is kept in the correction';
  assert (select (detail->>'disposition_removed')::boolean from public.audit_log
          where action = 'book.corrected' order by id desc limit 1), 'removing a disposition shows in the activity log';
  begin
    perform public.book_correct(id1, '{"disposed_on": "2026-01-01"}', 'add one');
    raise exception 'adding a disposition with a correction should fail';
  exception when raise_exception then
    if sqlerrm not like '%book_dispose%' then raise; end if;
  end;
  -- Disposed again, properly.
  perform public.book_dispose(id1, (select today from day), 'licensee', 'Other Gun Shop', null, '1-42-999-01-6a-11111');
  assert (select disposed_to_license from public.book_entries where id = id1) = '1-42-999-01-6A-11111', 'license saved in capitals';
end $$;

-- Corrections are permanent too.
update public.book_corrections set reason = 'changed';
do $$ begin
  assert not exists (select 1 from public.book_corrections where reason = 'changed'), 'staff cannot edit corrections';
end $$;
reset role;
do $$ begin
  begin
    update public.book_corrections set reason = 'changed';
    raise exception 'editing a correction should fail';
  exception when raise_exception then
    if sqlerrm not like '%permanent%' then raise; end if;
  end;
  begin
    delete from public.book_corrections;
    raise exception 'deleting a correction should fail';
  exception when raise_exception then
    if sqlerrm not like '%permanent%' then raise; end if;
  end;
end $$;

-- 6. Backups --------------------------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    perform public.record_book_download('b0000000-0000-0000-0000-00000000000a', 10);
    raise exception 'a clerk downloading the book should fail';
  exception when raise_exception then
    if sqlerrm not like '%owner or manager%' then raise; end if;
  end;
  begin
    perform public.book_disposition_problem('sale', 'x', null, null, null, false);
    raise exception 'staff should not call the internal check';
  exception when insufficient_privilege then null;
  end;
end $$;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
do $$ begin
  perform public.record_book_download('b0000000-0000-0000-0000-00000000000a', 6);
  assert exists (select 1 from public.audit_log where action = 'book.downloaded' and (detail->>'rows')::int = 6), 'download recorded';
end $$;

-- 7. Demo stores ------------------------------------------------------------------------
create temp table demo as select public.create_demo_store('Sample Shop', 'Sample Shop', '2026-12-01') as id;
do $$
declare d uuid := (select id from demo); e public.book_entries; tr uuid;
begin
  assert (select book_enabled and book_started_at < now() - interval '119 days' from public.stores where id = d),
    'a demo store''s book is on from the start, and started before its oldest sample firearm';
  insert into public.transfers (store_id, customer_name, customer_phone, firearm_type, item_description)
    values (d, 'Sample Buyer', '+15155550199', 'handgun', 'Sample pistol') returning id into tr;
  insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on, acquired_from_name,
                                   acquired_from_license, transfer_id, entered_at, disposed_on, disposed_kind,
                                   disposed_to_name, disposed_to_address, disposed_entered_at)
  values (d, 'Glock', '19', 'DEMO1', 'Pistol', '9mm', (select today from day) - 9, 'Sample Distributor', '1-00-000-00-0A-00000',
          tr, now() - interval '9 days', (select today from day) - 2, 'sale', 'Sample Buyer', '1 Sample St, Anytown, IA 50000',
          now() - interval '2 days')
  returning * into e;
  assert e.entered_at < now() - interval '8 days' and e.disposed_entered_at < now() - interval '1 day',
    'sample lines keep their dates';
  insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on, acquired_from_name,
                                   acquired_from_license, entered_at)
  values (d, 'Ruger', 'LCP', 'DEMO2', 'Pistol', '.380', (select today from day), 'Sample Distributor', '1-00-000-00-0A-00000',
          now() + interval '3 days')
  returning * into e;
  assert e.entered_at <= now(), 'never dated in the future';
end $$;

reset role;
update public.stores set book_started_at = now() where id = (select id from demo);
set role authenticated;
do $$ begin
  perform public.clear_demo_store((select id from demo));
  assert (select book_started_at < now() - interval '119 days' from public.stores where id = (select id from demo)),
    'emptying moves the book''s start back with the sample dates';
  assert (select count(*) from public.book_entries where store_id = (select id from demo)) = 0, 'emptying takes the sample book';
  assert (select count(*) from public.book_entries where store_id = 'b0000000-0000-0000-0000-00000000000a') = 6,
    'the real book is untouched';
end $$;

-- Deleting a demo store takes its book, even with lines tied to its orders.
do $$
declare d uuid := (select id from demo); tr uuid; e uuid;
begin
  insert into public.transfers (store_id, customer_name, customer_phone, firearm_type, item_description)
    values (d, 'Sample Buyer', '+15155550199', 'handgun', 'Sample pistol') returning id into tr;
  insert into public.book_entries (store_id, manufacturer, model, serial, type, caliber, acquired_on, acquired_from_name,
                                   acquired_from_license, transfer_id)
  values (d, 'Glock', '19', 'DEMO1', 'Pistol', '9mm', (select today from day), 'Sample Distributor', '1-00-000-00-0A-00000', tr)
  returning id into e;
  perform public.book_correct(e, '{"model": "19 Gen5"}', 'Sample correction');
  perform public.delete_demo_store(d);
  assert not exists (select 1 from public.stores where id = d), 'demo store deleted';
  assert (select count(*) from public.book_entries where store_id = 'b0000000-0000-0000-0000-00000000000a') = 6,
    'the real book is still there';
end $$;

-- After those steps, deleting is blocked again.
reset role;
do $$ begin
  begin
    delete from public.book_entries where store_id = 'b0000000-0000-0000-0000-00000000000a';
    raise exception 'the delete permission must not outlive the demo step';
  exception when raise_exception then
    if sqlerrm not like '%permanent%' then raise; end if;
  end;
end $$;

-- Visitors who aren't signed in get nothing.
set role anon;
do $$ begin
  begin
    perform count(*) from public.book_entries;
    raise exception 'anon reading the book should fail';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.book_dispose((select id from line1), current_date, 'sale', 'x', 'y y y y');
    raise exception 'anon disposing should fail';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
\echo BOUND BOOK TESTS PASSED
