-- Text consent, Terms acceptance, and short retention for spam-limit records.

-- Text consent on each transfer ----------------------------------------------
-- Customers get texts only after they opt in. Each opt-in keeps the exact wording
-- they saw, when, and where it happened. Opting out is kept too.

alter table public.transfers
  add column sms_consent boolean not null default false,
  add column sms_consent_at timestamptz,
  add column sms_consent_source text
    check (sms_consent_source in ('booking_page', 'tracking_page', 'staff', 'legacy_notice')),
  add column sms_consent_text text check (length(sms_consent_text) <= 1000),
  add column sms_opted_out_at timestamptz;

-- Bookings made before the opt-in box agreed to texts through this notice on the
-- booking page. Triggers are paused so old rows keep their updated_at.
alter table public.transfers disable trigger transfers_rules;
update public.transfers
   set sms_consent = true, sms_consent_at = booked_at, sms_consent_source = 'legacy_notice',
       sms_consent_text = 'By booking you agree to receive order updates by text. Reply STOP to opt out.';
alter table public.transfers enable trigger transfers_rules;

-- Consent is never on without a record of when, where and what was agreed to.
alter table public.transfers add constraint transfers_sms_consent_recorded
  check (not sms_consent or (sms_consent_at is not null and sms_consent_source is not null and sms_consent_text is not null));

-- Consent changes go in the audit log with everything else.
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
     or new.sms_opted_out_at is distinct from old.sms_opted_out_at then
    insert into public.audit_log (store_id, transfer_id, actor, action, detail)
    values (new.store_id, new.id, auth.uid(), 'transfer.updated',
            jsonb_build_object('from', old.status, 'to', new.status,
                               'pickup_at', new.pickup_at, 'checklist', new.checklist,
                               'tracking_changed', new.tracking is distinct from old.tracking,
                               'notes_changed', new.notes is distinct from old.notes,
                               'fee_paid', new.fee_paid,
                               'sms_consent', new.sms_consent,
                               'sms_consent_source', new.sms_consent_source,
                               'sms_opted_out', new.sms_opted_out_at is not null));
  end if;
  return new;
end $$;

-- Terms acceptance per store ---------------------------------------------------

alter table public.stores
  add column terms_version text check (length(terms_version) <= 40),
  add column terms_accepted_at timestamptz,
  add column terms_accepted_by uuid references auth.users (id) on delete set null;

-- Owners and managers can edit store settings, but the Terms record changes only
-- through create_store or accept_terms (both run as the function owner).
create function public.guard_terms_record() returns trigger
language plpgsql as $$
begin
  if (new.terms_version, new.terms_accepted_at, new.terms_accepted_by)
       is distinct from (old.terms_version, old.terms_accepted_at, old.terms_accepted_by)
     and current_user in ('authenticated', 'anon') then
    raise exception 'record Terms acceptance with accept_terms';
  end if;
  return new;
end $$;

create trigger stores_terms_guard before update on public.stores
  for each row execute function public.guard_terms_record();

-- Store creation now records which Terms version the owner accepted.
drop function public.create_store(text, text, text, text);
create function public.create_store(p_slug text, p_name text, p_notice_name text,
                                    p_ffl_ship_to text default '', p_terms_version text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if coalesce(p_terms_version, '') = '' then raise exception 'accept the Terms of Service first'; end if;
  insert into public.stores (slug, name, notice_name, ffl_ship_to, terms_version, terms_accepted_at, terms_accepted_by)
    values (lower(p_slug), p_name, p_notice_name, coalesce(p_ffl_ship_to, ''), p_terms_version, now(), auth.uid())
    returning id into sid;
  insert into public.store_members (store_id, user_id, role) values (sid, auth.uid(), 'owner');
  return sid;
end $$;

revoke execute on function public.create_store(text, text, text, text, text) from public, anon;
grant execute on function public.create_store(text, text, text, text, text) to authenticated;

-- An owner accepts the current Terms (existing stores, and whenever the Terms change).
create function public.accept_terms(p_store uuid, p_version text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if coalesce(p_version, '') = '' then raise exception 'terms version required'; end if;
  if not public.is_store_member(p_store, array['owner']::public.member_role[]) then
    raise exception 'only a store owner can accept the Terms';
  end if;
  update public.stores
     set terms_version = p_version, terms_accepted_at = now(), terms_accepted_by = auth.uid()
   where id = p_store;
end $$;

revoke execute on function public.accept_terms(uuid, text) from public, anon;
grant execute on function public.accept_terms(uuid, text) to authenticated;

-- Spam-limit records ---------------------------------------------------------
-- Keys can include an IP address. Keep none longer than 2 days (the longest
-- limit window is 1 day). Only one caller cleans up at a time.

create index rate_events_at_idx on public.rate_events (at);

create or replace function public.rate_limit_hit(p_key text, p_limit int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext(p_key));
  delete from public.rate_events where key = p_key and at < now() - make_interval(secs => p_window_seconds);
  if pg_try_advisory_xact_lock(hashtext('rate_events:cleanup')) then
    delete from public.rate_events where at < now() - interval '2 days';
  end if;
  select count(*) into n from public.rate_events where key = p_key;
  if n >= p_limit then return false; end if;
  insert into public.rate_events (key) values (p_key);
  return true;
end $$;
