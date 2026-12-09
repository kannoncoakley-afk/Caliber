-- Update 0005: demo stores, for sales visits and staff practice.
-- Run once in the Supabase SQL Editor, after 0001, 0002, 0003 and 0004.
--
-- A demo store is a separate store filled with made-up sample data. The app never sends
-- its texts or emails, and its customer pages say it's a demo. Its owner can empty it to
-- refill it with fresh sample data, or delete it. Whether a store is a demo is set when
-- the store is made and never changes, so none of this can touch a real store.
--
-- Real stores keep every rule from 0004. The only differences, for demo stores alone:
-- sample service tickets keep the dates and steps they're made with, and sample stock
-- changes keep their dates, so the demo's reports show weeks of history.

-- Already run? Stop here with a plain message. (A run that stops changes nothing.)
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'stores' and column_name = 'is_demo') then
    raise exception 'Update 0005 is already in this database, so there is nothing to do. Go on to the next update.';
  end if;
end $$;

alter table public.stores add column is_demo boolean not null default false;

create function public.guard_store_demo() returns trigger
language plpgsql as $$
begin
  if new.is_demo is distinct from old.is_demo then
    raise exception 'a store cannot become a demo store, or stop being one';
  end if;
  return new;
end $$;

create trigger stores_demo_guard before update on public.stores
  for each row execute function public.guard_store_demo();

-- Makes a demo store. The signed-in person becomes its owner. At most 3 each.
create function public.create_demo_store(p_name text, p_notice_name text, p_terms_version text)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if coalesce(p_terms_version, '') = '' then raise exception 'accept the Terms of Service first'; end if;
  if (select count(*) from public.store_members m join public.stores s on s.id = m.store_id
       where m.user_id = auth.uid() and s.is_demo) >= 3 then
    raise exception 'you already have 3 demo stores: delete one first';
  end if;
  insert into public.stores (slug, name, notice_name, phone, ffl_ship_to, is_demo,
                             terms_version, terms_accepted_at, terms_accepted_by)
    values ('demo-' || left(replace(gen_random_uuid()::text, '-', ''), 10), p_name, p_notice_name, '+15155550100',
            p_name || E'\n100 Sample Street\nAnytown, IA 50000\nFFL: sample only, not a real license',
            true, p_terms_version, now(), auth.uid())
    returning id into sid;
  insert into public.store_members (store_id, user_id, role) values (sid, auth.uid(), 'owner');
  return sid;
end $$;

-- Owner of a demo store, signed in as the store requires. Raises otherwise.
create function public.check_demo_owner(p_store uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if not exists (select 1 from public.stores where id = p_store and is_demo) then
    raise exception 'only a demo store can be emptied or deleted';
  end if;
  if not public.is_store_member(p_store, array['owner']::public.member_role[]) then
    raise exception 'only the demo store''s owner can do this';
  end if;
end $$;

-- Empties a demo store (orders, tickets, stock, messages, activity) so it can be filled
-- again. Its settings and team stay.
create function public.clear_demo_store(p_store uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_demo_owner(p_store);
  delete from public.inventory_moves where store_id = p_store;
  delete from public.inventory_items where store_id = p_store;
  delete from public.notices where store_id = p_store;
  delete from public.ticket_events where store_id = p_store;
  delete from public.work_tickets where store_id = p_store;
  delete from public.transfers where store_id = p_store;
  delete from public.audit_log where store_id = p_store;
end $$;

-- Deletes a demo store and everything in it.
create function public.delete_demo_store(p_store uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_demo_owner(p_store);
  delete from public.stores where id = p_store;
end $$;

-- Sample service tickets in a demo store keep the status and dates they're made with.
-- Real stores: unchanged from 0004 (a new ticket starts open, stamped now).
create or replace function public.ticket_before_insert() returns trigger
language plpgsql as $$
declare demo boolean := exists (select 1 from public.stores s where s.id = new.store_id and s.is_demo);
begin
  if new.number is null then
    perform pg_advisory_xact_lock(hashtext('work_tickets:' || new.store_id::text));
    select coalesce(max(number), 1000) + 1 into new.number
      from public.work_tickets where store_id = new.store_id;
  end if;
  if not demo and new.status not in ('open', 'in_progress', 'waiting_parts') then
    raise exception 'a new ticket starts open';
  end if;
  if new.assigned_to is not null and not exists (
       select 1 from public.store_members m where m.store_id = new.store_id and m.user_id = new.assigned_to) then
    raise exception 'assign the ticket to someone on your team';
  end if;
  if not demo then
    new.received_at := now();
    new.ready_at := null;
    new.closed_at := null;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- The work log of a sample ticket starts when it was dropped off and shows the steps it
-- was made with. Real stores: unchanged from 0004.
create or replace function public.log_ticket() returns trigger
language plpgsql security definer set search_path = public as $$
declare demo boolean;
begin
  if tg_op = 'INSERT' then
    demo := exists (select 1 from public.stores s where s.id = new.store_id and s.is_demo);
    insert into public.ticket_events (store_id, ticket_id, kind, actor, at)
    values (new.store_id, new.id, 'created', auth.uid(), case when demo then new.received_at else now() end);
    if demo and new.status <> 'open' then
      insert into public.ticket_events (store_id, ticket_id, kind, body, actor, at)
      select new.store_id, new.id, 'status', s.status, auth.uid(), s.at
      from (values
              ('in_progress', new.received_at + interval '1 hour', new.status <> 'cancelled'),
              ('waiting_parts', new.received_at + interval '1 day', new.status = 'waiting_parts'),
              ('ready', new.ready_at, new.ready_at is not null),
              ('picked_up', new.closed_at, new.status = 'picked_up'),
              ('cancelled', new.closed_at, new.status = 'cancelled')) as s (status, at, shown)
      where s.shown and s.at is not null and s.at <= now();
    end if;
    insert into public.audit_log (store_id, actor, action, detail)
    values (new.store_id, auth.uid(), 'ticket.created',
            jsonb_build_object('ticket_id', new.id, 'number', new.number, 'category', new.category,
                               'sms_consent', new.sms_consent));
    return null;
  end if;
  if new.status is distinct from old.status then
    insert into public.ticket_events (store_id, ticket_id, kind, body, actor)
    values (new.store_id, new.id, 'status', new.status, auth.uid());
  end if;
  if new.assigned_to is distinct from old.assigned_to then
    insert into public.ticket_events (store_id, ticket_id, kind, body, actor)
    values (new.store_id, new.id, 'assigned',
            coalesce((select email from auth.users where id = new.assigned_to), 'nobody'), auth.uid());
  end if;
  if (new.status, new.assigned_to, new.promised_on, new.estimate_cents, new.final_cents, new.paid,
      new.logged_in_book, new.returned_to_owner_checked, new.work_done, new.sms_consent, new.sms_opted_out_at)
     is distinct from
     (old.status, old.assigned_to, old.promised_on, old.estimate_cents, old.final_cents, old.paid,
      old.logged_in_book, old.returned_to_owner_checked, old.work_done, old.sms_consent, old.sms_opted_out_at) then
    insert into public.audit_log (store_id, actor, action, detail)
    values (new.store_id, auth.uid(), 'ticket.updated',
            jsonb_build_object('ticket_id', new.id, 'number', new.number, 'from', old.status, 'to', new.status,
                               'promised_on', new.promised_on, 'estimate_cents', new.estimate_cents,
                               'final_cents', new.final_cents, 'paid', new.paid,
                               'logged_in_book', new.logged_in_book,
                               'returned_to_owner_checked', new.returned_to_owner_checked,
                               'work_done_changed', new.work_done is distinct from old.work_done,
                               'sms_consent', new.sms_consent,
                               'sms_opted_out', new.sms_opted_out_at is not null));
  end if;
  return null;
end $$;

-- Sample stock changes in a demo store keep their dates (never later than now).
-- Real stores: unchanged from 0004 (every change is stamped now).
create or replace function public.apply_inventory_move() returns trigger
language plpgsql security definer set search_path = public as $$
declare item public.inventory_items;
begin
  select * into item from public.inventory_items
   where id = new.item_id and store_id = new.store_id for update;
  if not found then raise exception 'item not found'; end if;
  new.actor := auth.uid();
  if not exists (select 1 from public.stores s where s.id = new.store_id and s.is_demo) or new.at > now() then
    new.at := now();
  end if;
  if new.reason = 'opening' then
    new.quantity_after := item.quantity;
    return new;
  end if;
  if item.quantity + new.delta < 0 then
    raise exception 'not enough stock: % on hand', item.quantity;
  end if;
  if item.kind = 'firearm' and item.quantity + new.delta > 1 then
    raise exception 'a serialized firearm is one item: quantity 0 or 1';
  end if;
  update public.inventory_items set quantity = quantity + new.delta where id = item.id;
  new.quantity_after := item.quantity + new.delta;
  return new;
end $$;

revoke execute on function public.create_demo_store(text, text, text) from public, anon;
grant execute on function public.create_demo_store(text, text, text) to authenticated;
revoke execute on function public.check_demo_owner(uuid) from public, anon, authenticated;
revoke execute on function public.clear_demo_store(uuid) from public, anon;
grant execute on function public.clear_demo_store(uuid) to authenticated;
revoke execute on function public.delete_demo_store(uuid) from public, anon;
grant execute on function public.delete_demo_store(uuid) to authenticated;
