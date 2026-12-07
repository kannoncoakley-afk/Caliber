-- Module 1: staff invites and team management, rate limiting for public forms.

-- Invites ------------------------------------------------------------------

create table public.store_invites (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role public.member_role not null default 'clerk',
  token text not null unique default encode(gen_random_bytes(24), 'hex'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null
);

create index store_invites_store_idx on public.store_invites (store_id, created_at desc);

alter table public.store_invites enable row level security;

-- Owners and managers see their store's invites.
create policy invites_read on public.store_invites for select to authenticated
  using (public.is_store_member(store_id, array['owner','manager']::public.member_role[]));
-- Owners invite anyone; managers invite clerks only.
create policy invites_create on public.store_invites for insert to authenticated
  with check (
    created_by = auth.uid() and accepted_at is null and (
      public.is_store_member(store_id, array['owner']::public.member_role[])
      or (role = 'clerk' and public.is_store_member(store_id, array['manager']::public.member_role[]))
    ));
create policy invites_revoke on public.store_invites for delete to authenticated
  using (accepted_at is null and public.is_store_member(store_id, array['owner','manager']::public.member_role[]));

revoke all on public.store_invites from anon;

-- Accepting checks that the signed-in user's email matches the invite.
create function public.accept_invite(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare inv public.store_invites; uemail text;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select email into uemail from auth.users where id = auth.uid();
  select * into inv from public.store_invites
    where token = p_token and accepted_at is null and expires_at > now() for update;
  if not found then raise exception 'invite not found or expired'; end if;
  if lower(inv.email) <> lower(coalesce(uemail, '')) then
    raise exception 'this invite was sent to a different email';
  end if;
  insert into public.store_members (store_id, user_id, role) values (inv.store_id, auth.uid(), inv.role)
    on conflict (store_id, user_id) do update set role = excluded.role;
  update public.store_invites set accepted_at = now(), accepted_by = auth.uid() where id = inv.id;
  return inv.store_id;
end $$;

revoke execute on function public.accept_invite(text) from public, anon;
grant execute on function public.accept_invite(text) to authenticated;

-- Team list with emails, for members of the store only.
create function public.store_team(p_store uuid)
returns table (user_id uuid, email text, role public.member_role, joined_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.user_id, u.email::text, m.role, m.created_at
  from public.store_members m join auth.users u on u.id = m.user_id
  where m.store_id = p_store and public.is_store_member(p_store)
  order by m.created_at;
$$;

revoke execute on function public.store_team(uuid) from public, anon;
grant execute on function public.store_team(uuid) to authenticated;

-- A store always keeps at least one owner.
create function public.keep_an_owner() returns trigger
language plpgsql security definer set search_path = public as $$
declare sid uuid := coalesce(old.store_id, new.store_id);
begin
  if not exists (select 1 from public.store_members where store_id = sid and role = 'owner')
     and exists (select 1 from public.stores where id = sid) then
    raise exception 'a store needs at least one owner';
  end if;
  return null;
end $$;

create constraint trigger store_members_keep_owner
  after update or delete on public.store_members
  deferrable initially immediate
  for each row execute function public.keep_an_owner();

-- Staff may edit notes on transfers; record note changes in the audit log too.
create or replace function public.audit_transfer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.audit_log (store_id, transfer_id, actor, action, detail)
    values (new.store_id, new.id, auth.uid(), 'transfer.created',
            jsonb_build_object('number', new.number, 'status', new.status));
  elsif new.status is distinct from old.status
     or new.pickup_at is distinct from old.pickup_at
     or new.checklist is distinct from old.checklist
     or new.tracking is distinct from old.tracking
     or new.notes is distinct from old.notes
     or new.fee_paid is distinct from old.fee_paid then
    insert into public.audit_log (store_id, transfer_id, actor, action, detail)
    values (new.store_id, new.id, auth.uid(), 'transfer.updated',
            jsonb_build_object('from', old.status, 'to', new.status,
                               'pickup_at', new.pickup_at, 'checklist', new.checklist,
                               'tracking_changed', new.tracking is distinct from old.tracking,
                               'notes_changed', new.notes is distinct from old.notes,
                               'fee_paid', new.fee_paid));
  end if;
  return new;
end $$;

-- Rate limiting for public forms (server-side, service role only) ------------

create table public.rate_events (
  key text not null,
  at timestamptz not null default now()
);
create index rate_events_key_at_idx on public.rate_events (key, at);
alter table public.rate_events enable row level security;
revoke all on public.rate_events from anon, authenticated;

-- Returns true and records a hit when under the limit, false when over it.
create function public.rate_limit_hit(p_key text, p_limit int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext(p_key));
  delete from public.rate_events where key = p_key and at < now() - make_interval(secs => p_window_seconds);
  select count(*) into n from public.rate_events where key = p_key;
  if n >= p_limit then return false; end if;
  insert into public.rate_events (key) values (p_key);
  return true;
end $$;

revoke execute on function public.rate_limit_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, int, int) to service_role;
