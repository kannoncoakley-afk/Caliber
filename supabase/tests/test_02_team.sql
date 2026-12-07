\set ON_ERROR_STOP on
-- Fresh data for this file.
insert into auth.users values
  ('20000000-0000-0000-0000-000000000001', 'owner@shop.test'),
  ('20000000-0000-0000-0000-000000000002', 'manager@shop.test'),
  ('20000000-0000-0000-0000-000000000003', 'clerk@shop.test'),
  ('20000000-0000-0000-0000-000000000004', 'stranger@other.test');
insert into public.stores (id, slug, name, notice_name) values ('30000000-0000-0000-0000-000000000001', 'team-shop', 'Team Shop', 'Team Shop');
insert into public.store_members (store_id, user_id, role) values
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'owner'),
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'manager');

set role authenticated;

-- Manager can invite a clerk but not another manager.
set request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
insert into public.store_invites (store_id, email, role, created_by, token)
  values ('30000000-0000-0000-0000-000000000001', 'clerk@shop.test', 'clerk', '20000000-0000-0000-0000-000000000002', 'tok-clerk');
do $$ begin
  begin
    insert into public.store_invites (store_id, email, role, created_by)
      values ('30000000-0000-0000-0000-000000000001', 'x@shop.test', 'manager', '20000000-0000-0000-0000-000000000002');
    raise exception 'manager inviting a manager should fail';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Owner invites a manager-to-be with a known token.
set request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
insert into public.store_invites (store_id, email, role, created_by, token)
  values ('30000000-0000-0000-0000-000000000001', 'stranger@other.test', 'clerk', '20000000-0000-0000-0000-000000000001', 'tok-stranger');

-- A different email cannot use someone else's invite.
set request.jwt.claim.sub = '20000000-0000-0000-0000-000000000004';
do $$ begin
  begin
    perform public.accept_invite('tok-clerk');
    raise exception 'wrong email should fail';
  exception when raise_exception then
    if sqlerrm not like '%different email%' then raise; end if;
  end;
  assert (select count(*) from public.store_invites) = 0, 'non-members cannot see invites';
  assert (select count(*) from public.store_team('30000000-0000-0000-0000-000000000001')) = 0, 'non-members cannot list the team';
end $$;

-- The right person accepts and becomes a clerk; the invite cannot be reused.
set request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
do $$ begin
  assert public.accept_invite('tok-clerk') = '30000000-0000-0000-0000-000000000001', 'accept returns store';
  assert (select role from public.store_members where user_id = '20000000-0000-0000-0000-000000000003') = 'clerk', 'now a clerk';
  assert (select count(*) from public.store_team('30000000-0000-0000-0000-000000000001')) = 3, 'clerk sees team of 3';
  assert (select count(*) from public.store_invites) = 0, 'clerks cannot see invites';
  begin
    perform public.accept_invite('tok-clerk');
    raise exception 'reuse should fail';
  exception when raise_exception then
    if sqlerrm not like '%expired%' then raise; end if;
  end;
end $$;
-- Clerk cannot promote themselves (0 rows changed).
update public.store_members set role = 'owner' where user_id = '20000000-0000-0000-0000-000000000003';
reset role;
do $$ begin
  assert (select role from public.store_members where user_id = '20000000-0000-0000-0000-000000000003') = 'clerk', 'self-promotion blocked';
end $$;

-- The last owner cannot be removed.
set role authenticated;
set request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
do $$ begin
  begin
    delete from public.store_members where user_id = '20000000-0000-0000-0000-000000000001';
    raise exception 'removing last owner should fail';
  exception when raise_exception then
    if sqlerrm not like '%at least one owner%' then raise; end if;
  end;
end $$;
-- Owner can remove a clerk.
delete from public.store_members where user_id = '20000000-0000-0000-0000-000000000003';
reset role;
do $$ begin
  assert not exists (select 1 from public.store_members where user_id = '20000000-0000-0000-0000-000000000003'), 'owner removed clerk';
end $$;

-- Rate limiting: service role only, blocks after the limit.
set role authenticated;
do $$ begin
  begin
    perform public.rate_limit_hit('k', 1, 60);
    raise exception 'staff should not call rate_limit_hit';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set role service_role;
do $$ begin
  assert public.rate_limit_hit('book:1.2.3.4', 2, 3600), 'first ok';
  assert public.rate_limit_hit('book:1.2.3.4', 2, 3600), 'second ok';
  assert not public.rate_limit_hit('book:1.2.3.4', 2, 3600), 'third blocked';
  assert public.rate_limit_hit('book:5.6.7.8', 2, 3600), 'other key ok';
end $$;
reset role;
\echo 'TEAM AND RATE LIMIT TESTS PASSED'
