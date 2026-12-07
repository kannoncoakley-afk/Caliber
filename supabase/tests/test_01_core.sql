\set ON_ERROR_STOP on
-- Two stores, one clerk each.
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
insert into public.stores (id, slug, name, notice_name) values
  ('10000000-0000-0000-0000-00000000000a', 'store-a', 'Store A', 'Store A'),
  ('10000000-0000-0000-0000-00000000000b', 'store-b', 'Store B', 'Store B');
insert into public.store_members values
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'owner', now()),
  ('10000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', 'clerk', now());
insert into public.transfers (store_id, customer_name, customer_phone, firearm_type, item_description, tracking) values
  ('10000000-0000-0000-0000-00000000000a', 'Ann Able', '+13195550101', 'handgun', 'Test pistol', '1Z999'),
  ('10000000-0000-0000-0000-00000000000a', 'Al Able', '+13195550102', 'long_gun', 'Test rifle', null),
  ('10000000-0000-0000-0000-00000000000b', 'Bo Baker', '+13195550103', 'long_gun', 'Test shotgun', null);

do $$ begin
  assert (select array_agg(number order by number) from public.transfers where store_id = '10000000-0000-0000-0000-00000000000a') = array[1001,1002], 'numbers per store';
  assert (select number from public.transfers where store_id = '10000000-0000-0000-0000-00000000000b') = 1001, 'store B starts at 1001';
end $$;

-- As clerk of store B
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from public.transfers) = 1, 'store B sees only its own transfer';
  assert (select count(*) from public.stores) = 1, 'store B sees only its store';
  assert (select count(*) from public.audit_log) = 0, 'clerks cannot read the audit log';
end $$;
-- Store B cannot change store A's transfers (0 rows updated).
update public.transfers set notes = 'x' where store_id = '10000000-0000-0000-0000-00000000000a';
do $$ begin
  reset role;
  assert (select count(*) from public.transfers where notes = 'x') = 0, 'cross-store update blocked';
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
-- Store B cannot insert into store A.
do $$ begin
  begin
    insert into public.transfers (store_id, customer_name, customer_phone, firearm_type, item_description)
      values ('10000000-0000-0000-0000-00000000000a', 'Evil', '+13195550199', 'handgun', 'x');
    raise exception 'cross-store insert should fail';
  exception when insufficient_privilege then null;
  end;
end $$;

-- As owner of store A
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ declare t uuid; begin
  assert (select count(*) from public.transfers) = 2, 'store A sees two';
  select id into t from public.transfers where number = 1001;
  update public.transfers set status = 'arrived' where id = t;
  assert (select arrived_at is not null from public.transfers where id = t), 'arrived_at stamped';
  begin
    update public.transfers set status = 'done' where id = t;
    raise exception 'pickup without checklist should fail';
  exception when raise_exception then
    if sqlerrm not like '%checklist%' then raise; end if;
  end;
  update public.transfers set checklist = '{"id_checked":true,"form_4473_done":true,"background_proceed":true}', status = 'done' where id = t;
  assert (select completed_at is not null from public.transfers where id = t), 'completed';
  begin
    update public.transfers set status = 'arrived' where id = t;
    raise exception 'reopen should fail';
  exception when raise_exception then
    if sqlerrm not like '%reopened%' then raise; end if;
  end;
  assert (select count(*) from public.audit_log where transfer_id = t) >= 3, 'audit rows written';
  begin
    delete from public.audit_log;
  exception when insufficient_privilege then null;
  end;
end $$;
-- Deletes are silently filtered by RLS (no delete policy): nothing removed.
delete from public.transfers;
reset role;
do $$ begin
  assert (select count(*) from public.transfers) = 3, 'no transfer can be deleted by staff';
  assert (select count(*) from public.audit_log) > 0, 'audit log intact';
end $$;
-- A new user can create a store and becomes its owner; anonymous users cannot.
insert into auth.users values ('00000000-0000-0000-0000-00000000000c');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ declare sid uuid; begin
  sid := public.create_store('new-shop', 'New Shop LLC', 'New Shop', '', 'test-terms');
  assert (select count(*) from public.stores) = 1, 'owner sees the new store';
  assert (select role from public.store_members where store_id = sid) = 'owner', 'creator is owner';
  assert (select count(*) from public.transfers) = 0, 'new store sees no other transfers';
end $$;
reset role;
set role anon;
do $$ begin
  begin
    perform public.create_store('anon-shop', 'Anon', 'Anon');
    raise exception 'anon should not create stores';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
\echo 'ALL DATABASE TESTS PASSED'
