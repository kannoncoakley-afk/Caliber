\set ON_ERROR_STOP on
-- Two-step sign-in, safety settings, sign-in records, pickup safety, work tickets, inventory.
-- Local test only. Never run this file in Supabase.
insert into auth.users (id, email) values
  ('60000000-0000-0000-0000-000000000001', 'owner-a@safety.test'),
  ('60000000-0000-0000-0000-000000000002', 'clerk-a@safety.test'),
  ('60000000-0000-0000-0000-000000000003', 'owner-b@safety.test'),
  ('60000000-0000-0000-0000-000000000004', 'clerk-both@safety.test'),
  ('60000000-0000-0000-0000-000000000005', 'manager-a@safety.test');
insert into public.stores (id, slug, name, notice_name) values
  ('70000000-0000-0000-0000-00000000000a', 'safety-a', 'Safety A', 'Safety A'),
  ('70000000-0000-0000-0000-00000000000b', 'safety-b', 'Safety B', 'Safety B');
insert into public.store_members (store_id, user_id, role) values
  ('70000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-000000000001', 'owner'),
  ('70000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-000000000002', 'clerk'),
  ('70000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-000000000004', 'clerk'),
  ('70000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-000000000005', 'manager'),
  ('70000000-0000-0000-0000-00000000000b', '60000000-0000-0000-0000-000000000003', 'owner'),
  ('70000000-0000-0000-0000-00000000000b', '60000000-0000-0000-0000-000000000004', 'clerk');
insert into public.transfers (store_id, customer_name, customer_phone, firearm_type, item_description) values
  ('70000000-0000-0000-0000-00000000000a', 'Alma Archer', '+13195550401', 'handgun', 'Test item A'),
  ('70000000-0000-0000-0000-00000000000b', 'Bert Baker', '+13195550402', 'long_gun', 'Test item B');

do $$ begin
  assert exists (select 1 from public.audit_log where action = 'member.added'
                 and detail->>'email' = 'clerk-a@safety.test'), 'new members are in the activity log';
end $$;

-- 1. Two-step sign-in ------------------------------------------------------------

-- A clerk without two-step sees the store as before.
set role authenticated;
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000002';
set request.jwt.claims = '';
do $$ begin
  assert (select count(*) from public.transfers) = 1, 'clerk without two-step sees store A';
end $$;

-- Once the clerk sets up an authenticator, a password-only session sees nothing,
-- but still sees its own membership so the app can ask for a code.
reset role;
insert into auth.mfa_factors (user_id, status) values ('60000000-0000-0000-0000-000000000002', 'verified');
insert into auth.mfa_factors (user_id, status) values ('60000000-0000-0000-0000-000000000005', 'unverified');
set role authenticated;
do $$ begin
  assert (select count(*) from public.transfers) = 0, 'password alone opens nothing once two-step is on';
  assert (select count(*) from public.stores) = 0, 'store hidden without the code';
  assert (select count(*) from public.store_members) = 1, 'own membership still visible';
  assert (select count(*) from public.my_memberships()) = 1, 'my_memberships lists the store';
end $$;
set request.jwt.claims = '{"aal":"aal2"}';
do $$ begin
  assert (select count(*) from public.transfers) = 1, 'with the code the clerk sees store A again';
end $$;

-- An authenticator that was never confirmed does not count.
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000005';
set request.jwt.claims = '';
do $$ begin
  assert (select count(*) from public.transfers) = 1, 'unconfirmed authenticator changes nothing';
end $$;

-- Only owners change safety settings, and only with two-step on themselves to require it.
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000002';
set request.jwt.claims = '{"aal":"aal2"}';
do $$ begin
  begin
    perform public.set_store_safety('70000000-0000-0000-0000-00000000000a', false, 30, false);
    raise exception 'a clerk changing safety settings should fail';
  exception when raise_exception then
    if sqlerrm not like '%only a store owner%' then raise; end if;
  end;
end $$;
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000001';
set request.jwt.claims = '';
do $$ begin
  begin
    perform public.set_store_safety('70000000-0000-0000-0000-00000000000a', true, 0, false);
    raise exception 'requiring two-step without having it should fail';
  exception when raise_exception then
    if sqlerrm not like '%for yourself first%' then raise; end if;
  end;
  begin
    perform public.set_store_safety('70000000-0000-0000-0000-00000000000a', false, 7, false);
    raise exception 'an odd sign-out time should fail';
  exception when raise_exception then
    if sqlerrm not like '%from the list%' then raise; end if;
  end;
  begin
    update public.stores set require_mfa = true where id = '70000000-0000-0000-0000-00000000000a';
    raise exception 'a direct safety change should fail';
  exception when raise_exception then
    if sqlerrm not like '%with set_store_safety%' then raise; end if;
  end;
  perform public.set_store_safety('70000000-0000-0000-0000-00000000000a', false, 30, false);
  assert (select idle_timeout_minutes from public.stores where id = '70000000-0000-0000-0000-00000000000a') = 30, 'auto sign-out saved';
end $$;
reset role;
insert into auth.mfa_factors (user_id, status) values ('60000000-0000-0000-0000-000000000001', 'verified');
set role authenticated;
set request.jwt.claims = '{"aal":"aal2"}';
do $$ begin
  perform public.set_store_safety('70000000-0000-0000-0000-00000000000a', true, 15, false);
  assert (select require_mfa from public.stores where id = '70000000-0000-0000-0000-00000000000a'), 'two-step required';
end $$;

-- With the store requiring two-step, staff without it see nothing there, but still see other stores.
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000005';
set request.jwt.claims = '';
do $$ begin
  assert (select count(*) from public.transfers) = 0, 'manager without two-step is locked out of store A';
  assert (select require_mfa from public.my_memberships()), 'the app can say why';
end $$;
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000004';
do $$ begin
  assert (select count(*) from public.transfers) = 1, 'clerk of both stores still sees store B';
  assert (select store_id from public.transfers) = '70000000-0000-0000-0000-00000000000b', 'only store B';
end $$;

-- Owners see who has two-step; clerks do not.
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000001';
set request.jwt.claims = '{"aal":"aal2"}';
do $$ begin
  assert (select count(*) from public.store_team_safety('70000000-0000-0000-0000-00000000000a')) = 4, 'owner sees the team';
  assert (select count(*) from public.store_team_safety('70000000-0000-0000-0000-00000000000a') where has_two_step) = 2, 'two have two-step';
end $$;
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000002';
do $$ begin
  assert (select count(*) from public.store_team_safety('70000000-0000-0000-0000-00000000000a')) = 0, 'clerks cannot list it';
end $$;

-- Owners reset a lost authenticator only for non-owners who work only at their stores.
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000001';
do $$ begin
  assert public.can_reset_two_step('70000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-000000000002'), 'own clerk';
  assert not public.can_reset_two_step('70000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-000000000004'), 'clerk who also works elsewhere';
  assert not public.can_reset_two_step('70000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-000000000001'), 'not yourself';
  assert public.begin_two_step_reset('70000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-000000000002') = 'clerk-a@safety.test', 'reset allowed';
  begin
    perform public.begin_two_step_reset('70000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-000000000004');
    raise exception 'resetting a clerk of another store should fail';
  exception when raise_exception then
    if sqlerrm not like '%cannot reset%' then raise; end if;
  end;
end $$;
set request.jwt.claims = '';
do $$ begin
  assert not public.can_reset_two_step('70000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-000000000002'), 'owner needs a code this session';
end $$;

-- Sign-ins are recorded in every store the person works at.
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000004';
do $$ begin
  perform public.record_security_event('sign_in', '203.0.113.9', 'Chrome on Windows');
  begin
    perform public.record_security_event('made_up', null, null);
    raise exception 'an unknown event should fail';
  exception when raise_exception then
    if sqlerrm not like '%unknown security event%' then raise; end if;
  end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.audit_log where action = 'auth.sign_in'
          and actor = '60000000-0000-0000-0000-000000000004') = 2, 'one sign-in row per store';
  assert (select detail->>'device' from public.audit_log where action = 'auth.sign_in' limit 1) = 'Chrome on Windows', 'device kept';
  assert exists (select 1 from public.audit_log where action = 'member.two_step_reset'
                 and detail->>'email' = 'clerk-a@safety.test'), 'reset is in the activity log';
  assert exists (select 1 from public.audit_log where action = 'store.updated'
                 and store_id = '70000000-0000-0000-0000-00000000000a'
                 and detail->'changes'->>'require_mfa' = 'true'), 'safety change is in the activity log';
end $$;

-- Role changes and invites are in the activity log.
set role authenticated;
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000001';
set request.jwt.claims = '{"aal":"aal2"}';
update public.store_members set role = 'clerk'
  where store_id = '70000000-0000-0000-0000-00000000000a' and user_id = '60000000-0000-0000-0000-000000000005';
insert into public.store_invites (store_id, email, role, created_by)
  values ('70000000-0000-0000-0000-00000000000a', 'new-hire@safety.test', 'clerk', '60000000-0000-0000-0000-000000000001');
delete from public.store_invites where email = 'new-hire@safety.test';
reset role;
do $$ begin
  assert exists (select 1 from public.audit_log where action = 'member.role_changed'
                 and detail->>'from' = 'manager' and detail->>'to' = 'clerk'), 'role change logged';
  assert exists (select 1 from public.audit_log where action = 'invite.sent' and detail->>'email' = 'new-hire@safety.test'), 'invite logged';
  assert exists (select 1 from public.audit_log where action = 'invite.cancelled' and detail->>'email' = 'new-hire@safety.test'), 'cancel logged';
end $$;

-- 2. Pickup safety checks ---------------------------------------------------------
-- Store B: owner without two-step, password session.

set role authenticated;
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000003';
set request.jwt.claims = '';
insert into public.transfers (store_id, customer_name, customer_phone, firearm_type, item_description)
select '70000000-0000-0000-0000-00000000000b', 'Pickup ' || n, '+1319555050' || n, 'handgun', 'Test item'
from generate_series(1, 6) n;
update public.transfers set status = 'arrived',
  checklist = '{"id_checked":true,"form_4473_done":true,"background_proceed":true}'
  where store_id = '70000000-0000-0000-0000-00000000000b' and customer_name like 'Pickup %';

do $$
declare today date := (now() at time zone 'America/Chicago')::date;
begin
  -- A denial blocks the pickup.
  update public.transfers set nics_result = 'denied', nics_contacted_on = today where customer_name = 'Pickup 1';
  begin
    update public.transfers set status = 'done' where customer_name = 'Pickup 1';
    raise exception 'a denied pickup should fail';
  exception when raise_exception then
    if sqlerrm not like '%denied background check%' then raise; end if;
  end;
  -- A check is good for 30 days from the first contact.
  update public.transfers set nics_result = 'proceed', nics_contacted_on = today - 31 where customer_name = 'Pickup 2';
  begin
    update public.transfers set status = 'done' where customer_name = 'Pickup 2';
    raise exception 'an old check should fail';
  exception when raise_exception then
    if sqlerrm not like '%more than 30 days%' then raise; end if;
  end;
  update public.transfers set nics_result = 'proceed', nics_contacted_on = today - 30, status = 'done' where customer_name = 'Pickup 3';
  assert (select status from public.transfers where customer_name = 'Pickup 3') = 'done', 'day 30 is still good';
  -- A delayed check waits for a proceed unless the owner allows release on the transfer date.
  update public.transfers set nics_result = 'delayed', nics_contacted_on = today - 5, nics_transfer_date = today - 1
    where customer_name = 'Pickup 4';
  begin
    update public.transfers set status = 'done' where customer_name = 'Pickup 4';
    raise exception 'a delayed pickup should wait for a proceed';
  exception when raise_exception then
    if sqlerrm not like '%needs a proceed%' then raise; end if;
  end;
  perform public.set_store_safety('70000000-0000-0000-0000-00000000000b', false, 0, true);
  update public.transfers set nics_result = 'delayed', nics_contacted_on = today - 2, nics_transfer_date = today + 1
    where customer_name = 'Pickup 5';
  begin
    update public.transfers set status = 'done' where customer_name = 'Pickup 5';
    raise exception 'release before the transfer date should fail';
  exception when raise_exception then
    if sqlerrm not like '%before its transfer date%' then raise; end if;
  end;
  update public.transfers set status = 'done' where customer_name = 'Pickup 4';
  assert (select status from public.transfers where customer_name = 'Pickup 4') = 'done', 'released on its transfer date';
  -- A qualifying permit needs no check date.
  update public.transfers set nics_result = 'permit', status = 'done' where customer_name = 'Pickup 6';
  assert (select completed_at is not null from public.transfers where customer_name = 'Pickup 6'), 'permit pickup done';
  -- Dates in the future are refused, and every result needs its date.
  begin
    update public.transfers set nics_result = 'proceed', nics_contacted_on = today + 2 where customer_name = 'Pickup 5';
    raise exception 'a future date should fail';
  exception when raise_exception then
    if sqlerrm not like '%cannot be in the future%' then raise; end if;
  end;
  begin
    update public.transfers set nics_result = 'proceed', nics_contacted_on = null where customer_name = 'Pickup 5';
    raise exception 'a result without its date should fail';
  exception when check_violation then null;
  end;
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.audit_log a join public.transfers t on t.id = a.transfer_id
                 where t.customer_name = 'Pickup 1' and a.detail->>'nics_result' = 'denied'), 'result is in the activity log';
end $$;

-- 3. Work tickets ------------------------------------------------------------------

set role authenticated;
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000003';
set request.jwt.claims = '';
insert into public.work_tickets (store_id, customer_name, customer_phone, item_description, work_requested)
  values ('70000000-0000-0000-0000-00000000000b', 'Tess Ticket', '+13195550601', 'Test shotgun', 'Replace the extractor');
insert into public.work_tickets (store_id, customer_name, customer_phone, item_description, work_requested, is_firearm)
  values ('70000000-0000-0000-0000-00000000000b', 'Sam Scope', '+13195550602', 'Test optic', 'Mount and bore sight', false);
do $$
declare t uuid;
begin
  assert (select array_agg(number order by number) from public.work_tickets) = array[1001, 1002], 'tickets numbered from 1001';
  select id into t from public.work_tickets where customer_name = 'Tess Ticket';
  assert exists (select 1 from public.ticket_events where ticket_id = t and kind = 'created'), 'work log starts';
  begin
    insert into public.work_tickets (store_id, customer_name, customer_phone, item_description, work_requested, status)
      values ('70000000-0000-0000-0000-00000000000b', 'Too Late', '+13195550603', 'Test item', 'Nothing', 'picked_up');
    raise exception 'a ticket cannot start closed';
  exception when raise_exception then
    if sqlerrm not like '%starts open%' then raise; end if;
  end;
  update public.work_tickets set status = 'in_progress' where id = t;
  update public.work_tickets set status = 'ready' where id = t;
  assert (select ready_at is not null from public.work_tickets where id = t), 'ready time stamped';
  begin
    update public.work_tickets set status = 'picked_up' where id = t;
    raise exception 'a firearm return without the ID check should fail';
  exception when raise_exception then
    if sqlerrm not like '%person who left it%' then raise; end if;
  end;
  begin
    update public.work_tickets set assigned_to = '60000000-0000-0000-0000-000000000001' where id = t;
    raise exception 'assigning someone from another store should fail';
  exception when raise_exception then
    if sqlerrm not like '%someone on your team%' then raise; end if;
  end;
  update public.work_tickets set assigned_to = '60000000-0000-0000-0000-000000000004' where id = t;
  assert (select body from public.ticket_events where ticket_id = t and kind = 'assigned') = 'clerk-both@safety.test', 'assignment logged';
  update public.work_tickets set returned_to_owner_checked = true, status = 'picked_up', final_cents = 4500, paid = true where id = t;
  assert (select closed_at is not null from public.work_tickets where id = t), 'closed';
  begin
    update public.work_tickets set status = 'ready' where id = t;
    raise exception 'reopening should fail';
  exception when raise_exception then
    if sqlerrm not like '%cannot be reopened%' then raise; end if;
  end;
  update public.work_tickets set status = 'picked_up' where customer_name = 'Sam Scope';
  assert (select status from public.work_tickets where customer_name = 'Sam Scope') = 'picked_up', 'non-firearm needs no ID step';
  insert into public.ticket_events (store_id, ticket_id, kind, body) values ('70000000-0000-0000-0000-00000000000b', t, 'note', 'Test fired, all good');
  begin
    insert into public.ticket_events (store_id, ticket_id, kind, body) values ('70000000-0000-0000-0000-00000000000b', t, 'status', 'ready');
    raise exception 'staff writing status events should fail';
  exception when insufficient_privilege then null;
  end;
end $$;
delete from public.work_tickets;
reset role;
do $$ begin
  assert (select count(*) from public.work_tickets) = 2, 'tickets are never deleted';
  assert (select count(*) from public.audit_log where action = 'ticket.created') = 2, 'ticket creation logged';
  assert exists (select 1 from public.audit_log where action = 'ticket.updated' and detail->>'to' = 'picked_up'), 'ticket updates logged';
end $$;

-- Store A's ticket numbers start on their own, and store B cannot touch store A's tickets.
set role authenticated;
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000001';
set request.jwt.claims = '{"aal":"aal2"}';
insert into public.work_tickets (store_id, customer_name, customer_phone, item_description, work_requested)
  values ('70000000-0000-0000-0000-00000000000a', 'Ann Other', '+13195550604', 'Test rifle', 'Clean');
do $$ begin
  assert (select number from public.work_tickets) = 1001, 'store A starts at 1001';
end $$;
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000003';
set request.jwt.claims = '';
do $$
declare a_ticket uuid;
begin
  assert (select count(*) from public.work_tickets) = 2, 'store B sees only its own tickets';
  execute 'reset role';
  select id into a_ticket from public.work_tickets where customer_name = 'Ann Other';
  execute 'set role authenticated';
  begin
    insert into public.ticket_events (store_id, ticket_id, kind, body) values ('70000000-0000-0000-0000-00000000000b', a_ticket, 'note', 'sneaky');
    raise exception 'a note on another store''s ticket should fail';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.notices (store_id, ticket_id, channel, template, body)
      values ('70000000-0000-0000-0000-00000000000b', a_ticket, 'sms', 'ticket_ready', 'x');
    raise exception 'a notice on another store''s ticket should fail';
  exception when foreign_key_violation then null;
  end;
end $$;

-- 4. Inventory ----------------------------------------------------------------------

insert into public.inventory_items (store_id, kind, name, sku, quantity, cost_cents, price_cents)
  values ('70000000-0000-0000-0000-00000000000b', 'accessory', 'Test cleaning kit', 'KIT-1', 5, 1000, 2499);
do $$
declare kit uuid; gun uuid; t uuid;
begin
  select id into kit from public.inventory_items where sku = 'KIT-1';
  assert (select quantity from public.inventory_items where id = kit) = 5, 'opening stock';
  assert (select reason || ':' || delta || ':' || quantity_after from public.inventory_moves where item_id = kit) = 'opening:5:5', 'opening move';
  begin
    update public.inventory_items set quantity = 50 where id = kit;
    raise exception 'a direct stock change should fail';
  exception when raise_exception then
    if sqlerrm not like '%with an adjustment%' then raise; end if;
  end;
  insert into public.inventory_moves (store_id, item_id, delta, reason) values ('70000000-0000-0000-0000-00000000000b', kit, -2, 'sold');
  assert (select quantity from public.inventory_items where id = kit) = 3, 'sale lowers stock';
  assert (select quantity_after from public.inventory_moves where item_id = kit and reason = 'sold') = 3, 'move records the count after';
  assert (select actor from public.inventory_moves where item_id = kit and reason = 'sold') = '60000000-0000-0000-0000-000000000003', 'actor recorded';
  begin
    insert into public.inventory_moves (store_id, item_id, delta, reason) values ('70000000-0000-0000-0000-00000000000b', kit, -4, 'sold');
    raise exception 'selling more than on hand should fail';
  exception when raise_exception then
    if sqlerrm not like '%not enough stock%' then raise; end if;
  end;
  begin
    insert into public.inventory_moves (store_id, item_id, delta, reason) values ('70000000-0000-0000-0000-00000000000b', kit, 1, 'sold');
    raise exception 'a sale that adds stock should fail';
  exception when check_violation then null;
  end;
  begin
    insert into public.inventory_moves (store_id, item_id, delta, reason) values ('70000000-0000-0000-0000-00000000000b', kit, 9, 'opening');
    raise exception 'staff writing an opening count should fail';
  exception when raise_exception then
    if sqlerrm not like '%as received%' then raise; end if;
  end;
  begin
    insert into public.inventory_items (store_id, kind, name, quantity) values ('70000000-0000-0000-0000-00000000000b', 'firearm', 'No serial', 1);
    raise exception 'a firearm without a serial should fail';
  exception when check_violation then null;
  end;
  begin
    insert into public.inventory_items (store_id, name, sku) values ('70000000-0000-0000-0000-00000000000b', 'Same SKU', 'kit-1');
    raise exception 'a duplicate SKU should fail';
  exception when unique_violation then null;
  end;
  insert into public.inventory_items (store_id, kind, name, serial, quantity, price_cents)
    values ('70000000-0000-0000-0000-00000000000b', 'firearm', 'Test pistol', 'TST123', 1, 49900) returning id into gun;
  begin
    insert into public.inventory_moves (store_id, item_id, delta, reason) values ('70000000-0000-0000-0000-00000000000b', gun, 1, 'received');
    raise exception 'two of one serial should fail';
  exception when raise_exception then
    if sqlerrm not like '%quantity 0 or 1%' then raise; end if;
  end;
  insert into public.inventory_moves (store_id, item_id, delta, reason, note)
    values ('70000000-0000-0000-0000-00000000000b', gun, -1, 'lost_stolen', 'Missing at count');
  -- Parts used on a ticket show in its work log.
  select id into t from public.work_tickets where customer_name = 'Tess Ticket';
  insert into public.inventory_moves (store_id, item_id, delta, reason, ticket_id)
    values ('70000000-0000-0000-0000-00000000000b', kit, -1, 'used_in_repair', t);
  assert (select body from public.ticket_events where ticket_id = t and kind = 'part') = 'Used 1 x Test cleaning kit', 'part in work log';
  begin
    insert into public.inventory_moves (store_id, item_id, delta, reason, ticket_id)
      values ('70000000-0000-0000-0000-00000000000b', kit, -1, 'sold', t);
    raise exception 'a sale tied to a ticket should fail';
  exception when check_violation then null;
  end;
  update public.inventory_items set price_cents = 1999 where id = kit;
end $$;
-- Moves are permanent; items are archived, not deleted.
update public.inventory_moves set delta = 100;
delete from public.inventory_moves;
delete from public.inventory_items;
reset role;
do $$ begin
  assert (select count(*) from public.inventory_moves where delta = 100) = 0, 'moves cannot be edited';
  assert (select count(*) from public.inventory_moves) = 5, 'moves cannot be deleted';
  assert (select count(*) from public.inventory_items) = 2, 'items cannot be deleted';
  assert exists (select 1 from public.audit_log where action = 'item.lost_stolen' and detail->>'serial' = 'TST123'), 'loss logged with serial';
  assert exists (select 1 from public.audit_log where action = 'item.updated'
                 and detail->'changes'->'price_cents'->>'from' = '2499'
                 and detail->'changes'->'price_cents'->>'to' = '1999'), 'price change logged';
end $$;

-- A clerk of both stores adds stock in store B; store A's items stay out of reach.
reset role;
insert into public.inventory_items (store_id, name, quantity) values ('70000000-0000-0000-0000-00000000000a', 'Store A item', 2);
set role authenticated;
set request.jwt.claim.sub = '60000000-0000-0000-0000-000000000004';
set request.jwt.claims = '';
do $$
declare a_item uuid; kit uuid;
begin
  assert (select count(*) from public.inventory_items) = 2, 'only store B items (store A needs a code)';
  select id into kit from public.inventory_items where sku = 'KIT-1';
  insert into public.inventory_moves (store_id, item_id, delta, reason) values ('70000000-0000-0000-0000-00000000000b', kit, 6, 'received');
  execute 'reset role';
  select id into a_item from public.inventory_items where name = 'Store A item';
  execute 'set role authenticated';
  begin
    insert into public.inventory_moves (store_id, item_id, delta, reason) values ('70000000-0000-0000-0000-00000000000b', a_item, -1, 'sold');
    raise exception 'moving another store''s stock should fail';
  exception when raise_exception then
    if sqlerrm not like '%item not found%' then raise; end if;
  end;
  begin
    insert into public.inventory_moves (store_id, item_id, delta, reason) values ('70000000-0000-0000-0000-00000000000a', a_item, -1, 'sold');
    raise exception 'store A without a code should fail';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$ begin
  assert (select quantity from public.inventory_items where sku = 'KIT-1') = 8, 'received stock added';
  assert (select quantity from public.inventory_items where name = 'Store A item') = 2, 'store A stock untouched';
end $$;
\echo 'SECURITY, PICKUP SAFETY, TICKETS AND INVENTORY TESTS PASSED'
