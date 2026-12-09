\set ON_ERROR_STOP on
-- Demo stores: made only through create_demo_store, never switched on or off, sample
-- dates kept only in demo stores, and only the demo store's owner can empty or delete it.
-- Local test only. Never run this file in Supabase.
insert into auth.users (id, email) values
  ('80000000-0000-0000-0000-000000000001', 'owner@demo.test'),
  ('80000000-0000-0000-0000-000000000002', 'other@demo.test');
insert into public.stores (id, slug, name, notice_name) values
  ('90000000-0000-0000-0000-00000000000a', 'real-shop', 'Real Shop', 'Real Shop');
insert into public.store_members (store_id, user_id, role) values
  ('90000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-000000000001', 'owner');

set role authenticated;
set request.jwt.claim.sub = '80000000-0000-0000-0000-000000000001';
set request.jwt.claims = '';

-- Making a demo store ---------------------------------------------------------------
create temp table demo as select public.create_demo_store('Sample Shop', 'Sample Shop', '2026-12-01') as id;
do $$
declare s public.stores;
begin
  select * into s from public.stores where id = (select id from demo);
  assert s.is_demo, 'the new store is a demo store';
  assert s.slug like 'demo-%', 'demo booking links start with demo-';
  assert s.terms_version = '2026-12-01', 'Terms are recorded';
  assert (select role from public.store_members where store_id = s.id and user_id = auth.uid()) = 'owner',
    'the person who made it owns it';
  assert not (select is_demo from public.stores where id = '90000000-0000-0000-0000-00000000000a'), 'real stores are not demos';
end $$;

-- Demo or not never changes.
do $$ begin
  begin
    update public.stores set is_demo = true where id = '90000000-0000-0000-0000-00000000000a';
    raise exception 'turning a real store into a demo should fail';
  exception when raise_exception then
    if sqlerrm not like '%cannot become a demo store%' then raise; end if;
  end;
  begin
    update public.stores set is_demo = false where id = (select id from demo);
    raise exception 'turning a demo into a real store should fail';
  exception when raise_exception then
    if sqlerrm not like '%cannot become a demo store%' then raise; end if;
  end;
end $$;

-- Renaming a demo store (for a sales visit) is fine.
update public.stores set name = 'Visit Shop' where id = (select id from demo);
do $$ begin
  assert (select name from public.stores where id = (select id from demo)) = 'Visit Shop', 'demo store renamed';
end $$;

-- Sample dates: demo stores only -------------------------------------------------------
do $$
declare tid uuid; ev int;
begin
  -- A real store's new ticket still starts open and is stamped now.
  begin
    insert into public.work_tickets (store_id, customer_name, customer_phone, item_description, work_requested, status)
    values ('90000000-0000-0000-0000-00000000000a', 'Real Customer', '+15155550111', 'Real item', 'Clean it', 'ready');
    raise exception 'a real ticket starting as ready should fail';
  exception when raise_exception then
    if sqlerrm not like '%a new ticket starts open%' then raise; end if;
  end;
  insert into public.work_tickets (store_id, customer_name, customer_phone, item_description, work_requested, received_at)
  values ('90000000-0000-0000-0000-00000000000a', 'Real Customer', '+15155550111', 'Real item', 'Clean it', now() - interval '20 days')
  returning id into tid;
  assert (select received_at from public.work_tickets where id = tid) > now() - interval '1 minute',
    'a real ticket is stamped now, whatever date is sent';

  -- A demo ticket keeps its status and dates, and its work log follows them.
  insert into public.work_tickets (store_id, customer_name, customer_phone, item_description, work_requested,
                                   status, is_firearm, returned_to_owner_checked, received_at, ready_at, closed_at)
  values ((select id from demo), 'Sample Customer', '+15155550112', 'Sample item', 'Clean it', 'picked_up', true, true,
          now() - interval '10 days', now() - interval '3 days', now() - interval '2 days')
  returning id into tid;
  assert (select received_at from public.work_tickets where id = tid) < now() - interval '9 days', 'demo drop-off date kept';
  assert (select status from public.work_tickets where id = tid) = 'picked_up', 'demo status kept';
  assert (select at from public.ticket_events where ticket_id = tid and kind = 'created') < now() - interval '9 days',
    'the work log starts at the drop-off';
  select count(*) into ev from public.ticket_events where ticket_id = tid and kind = 'status';
  assert ev = 3, format('in progress, ready and picked up are in the work log (got %s)', ev);
end $$;

do $$
declare real_item uuid; demo_item uuid;
begin
  insert into public.inventory_items (store_id, kind, name, quantity) values ('90000000-0000-0000-0000-00000000000a', 'accessory', 'Real holster', 0)
    returning id into real_item;
  insert into public.inventory_items (store_id, kind, name, quantity) values ((select id from demo), 'accessory', 'Sample holster', 0)
    returning id into demo_item;
  insert into public.inventory_moves (store_id, item_id, delta, reason, at)
    values ('90000000-0000-0000-0000-00000000000a', real_item, 5, 'received', now() - interval '30 days');
  insert into public.inventory_moves (store_id, item_id, delta, reason, at)
    values ((select id from demo), demo_item, 5, 'received', now() - interval '30 days');
  insert into public.inventory_moves (store_id, item_id, delta, reason, at)
    values ((select id from demo), demo_item, -1, 'sold', now() + interval '5 days');
  assert (select at from public.inventory_moves where item_id = real_item) > now() - interval '1 minute',
    'a real stock change is stamped now';
  assert (select at from public.inventory_moves where item_id = demo_item and reason = 'received') < now() - interval '29 days',
    'a sample stock change keeps its date';
  assert (select at from public.inventory_moves where item_id = demo_item and reason = 'sold') <= now(),
    'a sample stock change is never dated in the future';
  assert (select quantity from public.inventory_items where id = demo_item) = 4, 'stock still follows the changes';
end $$;

-- Emptying and deleting --------------------------------------------------------------
insert into public.transfers (store_id, customer_name, customer_phone, firearm_type, item_description, status, booked_at)
values ((select id from demo), 'Sample Buyer', '+15155550113', 'handgun', 'Sample item', 'expected', now() - interval '4 days');

do $$ begin
  begin
    perform public.clear_demo_store('90000000-0000-0000-0000-00000000000a');
    raise exception 'emptying a real store should fail';
  exception when raise_exception then
    if sqlerrm not like '%only a demo store%' then raise; end if;
  end;
  begin
    perform public.delete_demo_store('90000000-0000-0000-0000-00000000000a');
    raise exception 'deleting a real store should fail';
  exception when raise_exception then
    if sqlerrm not like '%only a demo store%' then raise; end if;
  end;
  begin
    perform public.check_demo_owner((select id from demo));
    raise exception 'staff should not call the owner check directly';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Someone else can't touch the demo.
set request.jwt.claim.sub = '80000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    perform public.clear_demo_store((select id from demo));
    raise exception 'emptying someone else''s demo should fail';
  exception when raise_exception then
    if sqlerrm not like '%only the demo store''s owner%' then raise; end if;
  end;
  begin
    perform public.delete_demo_store((select id from demo));
    raise exception 'deleting someone else''s demo should fail';
  exception when raise_exception then
    if sqlerrm not like '%only the demo store''s owner%' then raise; end if;
  end;
end $$;

set request.jwt.claim.sub = '80000000-0000-0000-0000-000000000001';
do $$ begin perform public.clear_demo_store((select id from demo)); end $$;
do $$ begin
  assert (select count(*) from public.transfers where store_id = (select id from demo)) = 0, 'orders emptied';
  assert (select count(*) from public.work_tickets where store_id = (select id from demo)) = 0, 'tickets emptied';
  assert (select count(*) from public.inventory_items where store_id = (select id from demo)) = 0, 'stock emptied';
  assert (select name from public.stores where id = (select id from demo)) = 'Visit Shop', 'settings stay';
  assert (select count(*) from public.transfers where store_id = '90000000-0000-0000-0000-00000000000a') = 0
     and (select count(*) from public.work_tickets where store_id = '90000000-0000-0000-0000-00000000000a') = 1,
    'the real store is untouched';
end $$;

-- Numbers start again at 1001 after emptying.
insert into public.transfers (store_id, customer_name, customer_phone, firearm_type, item_description)
values ((select id from demo), 'Sample Buyer', '+15155550113', 'handgun', 'Sample item');
do $$ begin
  assert (select number from public.transfers where store_id = (select id from demo)) = 1001, 'numbering restarts';
end $$;

do $$ begin perform public.delete_demo_store((select id from demo)); end $$;
do $$ begin
  assert not exists (select 1 from public.stores where id = (select id from demo)), 'demo store deleted';
  assert (select count(*) from public.store_members where user_id = auth.uid()) = 1, 'only the real store is left';
  assert exists (select 1 from public.stores where id = '90000000-0000-0000-0000-00000000000a'), 'real store still there';
end $$;

-- At most 3 demo stores each.
do $$ begin
  perform public.create_demo_store('One', 'One', '2026-12-01');
  perform public.create_demo_store('Two', 'Two', '2026-12-01');
  perform public.create_demo_store('Three', 'Three', '2026-12-01');
end $$;
do $$ begin
  begin
    perform public.create_demo_store('Four', 'Four', '2026-12-01');
    raise exception 'a fourth demo store should fail';
  exception when raise_exception then
    if sqlerrm not like '%already have 3 demo stores%' then raise; end if;
  end;
end $$;

-- Visitors who aren't signed in can't make one.
reset role;
set role anon;
do $$ begin
  begin
    perform public.create_demo_store('Five', 'Five', '2026-12-01');
    raise exception 'anon making a demo store should fail';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
\echo DEMO STORE TESTS PASSED
