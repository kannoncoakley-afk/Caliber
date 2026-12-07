\set ON_ERROR_STOP on
-- Text consent, Terms acceptance, spam-limit cleanup.
insert into auth.users values
  ('40000000-0000-0000-0000-000000000001', 'owner@consent.test'),
  ('40000000-0000-0000-0000-000000000002', 'manager@consent.test'),
  ('40000000-0000-0000-0000-000000000003', 'new@consent.test');
insert into public.stores (id, slug, name, notice_name) values
  ('50000000-0000-0000-0000-000000000001', 'consent-shop', 'Consent Shop', 'Consent Shop');
insert into public.store_members (store_id, user_id, role) values
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'owner'),
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000002', 'manager');

-- Texts are off by default, and consent cannot be on without a record of it.
do $$ begin
  begin
    insert into public.transfers (store_id, customer_name, customer_phone, firearm_type, item_description, sms_consent)
      values ('50000000-0000-0000-0000-000000000001', 'No Record', '+13195550301', 'handgun', 'Test item', true);
    raise exception 'consent without a record should fail';
  exception when check_violation then null;
  end;
end $$;
insert into public.transfers (store_id, customer_name, customer_phone, firearm_type, item_description)
  values ('50000000-0000-0000-0000-000000000001', 'Quiet Customer', '+13195550302', 'handgun', 'Test item');
insert into public.transfers (store_id, customer_name, customer_phone, firearm_type, item_description,
                              sms_consent, sms_consent_at, sms_consent_source, sms_consent_text)
  values ('50000000-0000-0000-0000-000000000001', 'Text Customer', '+13195550303', 'long_gun', 'Test item',
          true, now(), 'booking_page', 'Text me updates about this order from Consent Shop.');
do $$ begin
  assert (select sms_consent from public.transfers where customer_name = 'Quiet Customer') = false, 'texts off by default';
  assert (select a.detail->>'sms_consent' from public.audit_log a join public.transfers t on t.id = a.transfer_id
          where t.customer_name = 'Text Customer' and a.action = 'transfer.created') = 'true', 'opt-in is audited';
end $$;

-- Opting out is audited.
update public.transfers set sms_opted_out_at = now() where customer_name = 'Text Customer';
do $$ begin
  assert exists (select 1 from public.audit_log a join public.transfers t on t.id = a.transfer_id
                 where t.customer_name = 'Text Customer' and a.action = 'transfer.updated'
                   and a.detail->>'sms_opted_out' = 'true'), 'opt-out is audited';
end $$;

-- A new store needs a Terms version, and records who accepted it and when.
set role authenticated;
set request.jwt.claim.sub = '40000000-0000-0000-0000-000000000003';
do $$ declare sid uuid; begin
  begin
    perform public.create_store('no-terms', 'No Terms LLC', 'No Terms');
    raise exception 'a store without Terms should fail';
  exception when raise_exception then
    if sqlerrm not like '%accept the Terms%' then raise; end if;
  end;
  sid := public.create_store('with-terms', 'With Terms LLC', 'With Terms', '', 'test-v1');
  assert (select terms_version from public.stores where id = sid) = 'test-v1', 'version recorded';
  assert (select terms_accepted_by from public.stores where id = sid) = '40000000-0000-0000-0000-000000000003', 'acceptor recorded';
  assert (select terms_accepted_at from public.stores where id = sid) is not null, 'time recorded';
end $$;

-- Managers edit settings but cannot touch the Terms record; only owners accept Terms.
set request.jwt.claim.sub = '40000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    update public.stores set terms_version = 'forged' where id = '50000000-0000-0000-0000-000000000001';
    raise exception 'a direct Terms change should fail';
  exception when raise_exception then
    if sqlerrm not like '%with accept_terms%' then raise; end if;
  end;
  begin
    perform public.accept_terms('50000000-0000-0000-0000-000000000001', 'test-v1');
    raise exception 'a manager accepting Terms should fail';
  exception when raise_exception then
    if sqlerrm not like '%only a store owner%' then raise; end if;
  end;
  update public.stores set free_storage_days = 21 where id = '50000000-0000-0000-0000-000000000001';
end $$;
set request.jwt.claim.sub = '40000000-0000-0000-0000-000000000001';
do $$ begin
  perform public.accept_terms('50000000-0000-0000-0000-000000000001', 'test-v2');
  assert (select terms_version from public.stores where id = '50000000-0000-0000-0000-000000000001') = 'test-v2', 'owner accepted';
  assert (select terms_accepted_by from public.stores where id = '50000000-0000-0000-0000-000000000001') = '40000000-0000-0000-0000-000000000001', 'owner recorded';
  assert (select free_storage_days from public.stores where id = '50000000-0000-0000-0000-000000000001') = 21, 'manager could edit settings';
end $$;
reset role;

-- Spam-limit records older than 2 days are removed on the next check.
insert into public.rate_events (key, at) values ('book:ip:9.9.9.9', now() - interval '3 days');
set role service_role;
do $$ begin
  assert public.rate_limit_hit('book:ip:1.1.1.1', 5, 60), 'hit allowed';
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.rate_events where key = 'book:ip:9.9.9.9'), 'old IP records removed';
  assert exists (select 1 from public.rate_events where key = 'book:ip:1.1.1.1'), 'new record kept';
end $$;
\echo 'CONSENT AND TERMS TESTS PASSED'
