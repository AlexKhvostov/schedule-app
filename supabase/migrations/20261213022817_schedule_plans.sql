-- Personal drafts never mutate occupancy. Apply consumes an immutable server preview.
create table schedule_private.personal_plans (
  member_id uuid not null references public.members(id) on delete cascade,
  type text not null check(type in ('month','week')),
  revision integer not null default 0,
  entries jsonb not null default '[]',
  primary key(member_id,type)
);
create table schedule_private.plan_previews (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  payload jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create index plan_previews_member_time on schedule_private.plan_previews(member_id,created_at);
create table schedule_private.plan_receipts (
  member_id uuid not null references public.members(id) on delete cascade,
  operation_id uuid not null,
  preview_id uuid not null,
  affected integer not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key(member_id,operation_id)
);
create table schedule_private.plan_clear_receipts (
  member_id uuid not null references public.members(id) on delete cascade,
  operation_id uuid not null,
  month date not null,
  token text not null,
  affected integer not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key(member_id,operation_id)
);
alter table schedule_private.personal_plans enable row level security;
alter table schedule_private.plan_previews enable row level security;
alter table schedule_private.plan_receipts enable row level security;
alter table schedule_private.plan_clear_receipts enable row level security;
revoke all on schedule_private.personal_plans,schedule_private.plan_previews,schedule_private.plan_receipts,schedule_private.plan_clear_receipts from public,anon,authenticated;

create function schedule_private.plan_actor() returns uuid
language plpgsql stable set search_path='' as $$
declare actor uuid := public.current_member_id();
begin
  if auth.uid() is null or actor is null or not exists(select 1 from public.members where id=actor and access_status='active')
    or not public.current_has_permission('schedule') then
    raise insufficient_privilege using message='plan-forbidden';
  end if;
  return actor;
end $$;
revoke all on function schedule_private.plan_actor() from public,anon,authenticated;

create function schedule_private.plan_target_month() returns date
language sql volatile set search_path='' as $$
  select (date_trunc('month',timezone('Europe/Madrid',clock_timestamp()))+interval '1 month')::date
$$;
create function schedule_private.assert_plan_month(p_month date) returns void
language plpgsql set search_path='' as $$
begin
  if p_month is distinct from schedule_private.plan_target_month() then
    raise exception 'plan-month-not-next' using errcode='PT422';
  end if;
end $$;
create function schedule_private.plan_month_state(p_actor uuid,p_month date) returns jsonb
language sql set search_path='' as $$
  select jsonb_build_object('month',to_char(p_month,'YYYY-MM'),'count',count(*),
    'token',encode(extensions.digest(jsonb_build_array(p_actor,p_month,coalesce(jsonb_agg(to_jsonb(o) order by o.id),'[]'))::text,'sha256'),'hex'))
  from public.occupancy o where o.member_id=p_actor and o.slot_date>=p_month and o.slot_date<(p_month+interval '1 month')::date
$$;
create function schedule_private.assert_plan_month_empty(p_actor uuid,p_month date) returns void
language plpgsql set search_path='' as $$
begin
  if exists(select 1 from public.occupancy where member_id=p_actor and slot_date>=p_month and slot_date<(p_month+interval '1 month')::date) then
    raise exception 'plan-month-has-marks' using errcode='PT409';
  end if;
end $$;
revoke all on function schedule_private.plan_target_month(),schedule_private.assert_plan_month(date),
  schedule_private.plan_month_state(uuid,date),schedule_private.assert_plan_month_empty(uuid,date) from public,anon,authenticated;

create function public.load_plan_month_state(p_month date) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare actor uuid := schedule_private.plan_actor();
begin
  lock table public.occupancy in share mode;
  perform schedule_private.assert_plan_month(p_month);
  return schedule_private.plan_month_state(actor,p_month);
end $$;

-- Explicit clear is independent of apply: never delete on preview/confirmation.
-- The own-row token protects against deleting edits made since the dialog opened.
create function public.clear_plan_month(p_month date,p_token text,p_operation_id uuid) returns integer
language plpgsql security definer set search_path='' set lock_timeout='3s' set statement_timeout='45s' as $$
declare actor uuid := public.current_member_id(); receipt schedule_private.plan_clear_receipts%rowtype; affected integer;
begin
  if auth.uid() is null or actor is null then raise insufficient_privilege using message='plan-forbidden'; end if;
  if p_month is null or p_token is null or p_operation_id is null then raise invalid_parameter_value using message='invalid-plan'; end if;
  perform pg_advisory_xact_lock(hashtextextended('plan-clear-op:'||actor||':'||p_operation_id,0));
  select * into receipt from schedule_private.plan_clear_receipts where member_id=actor and operation_id=p_operation_id;
  if found then
    if receipt.month<>p_month or receipt.token<>p_token then raise exception 'schedule-conflict' using errcode='PT409'; end if;
    return receipt.affected;
  end if;
  perform schedule_private.plan_actor();
  perform schedule_private.lock_plan_context(p_month,true);
  perform schedule_private.plan_actor();
  perform schedule_private.assert_plan_month(p_month);
  if (schedule_private.plan_month_state(actor,p_month)->>'token')<>p_token then raise exception 'schedule-conflict' using errcode='PT409'; end if;
  delete from public.occupancy where member_id=actor and slot_date>=p_month and slot_date<(p_month+interval '1 month')::date;
  get diagnostics affected=row_count;
  insert into schedule_private.plan_clear_receipts(member_id,operation_id,month,token,affected) values(actor,p_operation_id,p_month,p_token,affected);
  return affected;
exception when deadlock_detected or lock_not_available then
  raise exception 'schedule-conflict' using errcode='PT409';
end $$;
revoke all on function public.load_plan_month_state(date),public.clear_plan_month(date,text,uuid) from public,anon,authenticated;
grant execute on function public.load_plan_month_state(date),public.clear_plan_month(date,text,uuid) to authenticated;

create function public.load_schedule_plan(p_type text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := schedule_private.plan_actor(); result jsonb;
begin
  if p_type is null or p_type not in ('month','week') then raise invalid_parameter_value using message='invalid-plan'; end if;
  select jsonb_build_object('type',type,'revision',revision,'entries',entries) into result
    from schedule_private.personal_plans where member_id=actor and type=p_type;
  return coalesce(result,jsonb_build_object('type',p_type,'revision',0,'entries','[]'::jsonb));
end $$;

create function public.save_schedule_plan(p_type text,p_revision integer,p_entries jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := schedule_private.plan_actor(); old_revision integer; e jsonb; cells text[] := '{}'; h integer; cell text;
begin
  if p_type is null or p_type not in ('month','week') or p_revision is null or p_revision<0
    or jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries)>1488 then
    raise invalid_parameter_value using message='invalid-plan';
  end if;
  for e in select value from jsonb_array_elements(p_entries) loop
    if jsonb_typeof(e) is distinct from 'object' or not(e ?& array['day','start','end','variant','limit','tables'])
      or (e-array['day','start','end','variant','limit','tables'])<>'{}'::jsonb
      or exists(select 1 from unnest(array['day','start','end','tables']) k
        where jsonb_typeof(e->k) is distinct from 'number' or (e->>k)!~'^[0-9]+$')
      or jsonb_typeof(e->'limit') is distinct from 'string'
      or (e->>'day')::int not between 1 and (case when p_type='week' then 7 else 31 end)
      or (e->>'start')::int not between 0 and 47 or (e->>'end')::int not between 1 and 48
      or (e->>'start')::int >= (e->>'end')::int or (e->>'tables')::int not between 1 and 30
      or e->>'variant' not in ('nitro','regular') or not exists(select 1 from public.schedule_kinds k
        join public.rooms r on r.id=k.room_id and r.slug='winamax' where k.variant_id=e->>'variant' and k.limit_id=e->>'limit') then
      raise invalid_parameter_value using message='invalid-plan';
    end if;
    for h in (e->>'start')::int..(e->>'end')::int-1 loop
      cell := (e->>'day')||':'||h;
      if cell=any(cells) then raise invalid_parameter_value using message='overlapping-plan'; end if;
      cells := array_append(cells,cell);
    end loop;
  end loop;
  insert into schedule_private.personal_plans(member_id,type) values(actor,p_type) on conflict do nothing;
  select revision into old_revision from schedule_private.personal_plans where member_id=actor and type=p_type for update;
  if old_revision<>p_revision then raise exception 'plan-conflict' using errcode='PT409'; end if;
  update schedule_private.personal_plans set revision=revision+1,entries=coalesce((select jsonb_agg(value order by (value->>'day')::int,(value->>'start')::int) from jsonb_array_elements(p_entries)),'[]')
    where member_id=actor and type=p_type;
  return public.load_schedule_plan(p_type);
end $$;

-- Read under the same locks for preview and apply. No locks survive the RPC.
-- The occupancy table lock also coordinates legacy writers without changing them.
create function schedule_private.lock_plan_context(p_month date,p_write boolean) returns void
language plpgsql set search_path='' as $$
begin
  lock table public.schedule_settings,public.capacity_flags,public.capacity_rules,public.schedule_kinds,
    public.members,public.member_roles,public.identities,public.club_settings,
    public.discord_role_permissions,public.discord_role_schedule_limits,public.players,public.player_limits in share mode;
  perform pg_advisory_xact_lock_shared(hashtext('fill-queue:'||q),(p_month-date '2000-01-01'))
    from unnest(array['both','nitro','regular']) q;
  if p_write then lock table public.occupancy in share row exclusive mode;
  else lock table public.occupancy in share mode; end if;
end $$;
revoke all on function schedule_private.lock_plan_context(date,boolean) from public,anon,authenticated;

create function schedule_private.build_plan_preview(p_actor uuid,p_plan jsonb,p_month date,p_method text) returns jsonb
language plpgsql set search_path=public,pg_temp as $$
declare
  d integer; source_day integer; h integer; e jsonb; k record; caps smallint[]; own public.occupancy%rowtype;
  cap integer; free_level integer; prior jsonb; cell jsonb; state text; shift_id text; owners jsonb;
  cells jsonb := '[]'; actual jsonb; missing jsonb; allowed jsonb := '{}'; queues jsonb := '{}'; q text; queue_state jsonb;
  settings public.schedule_settings%rowtype; cet timestamp := timezone('Europe/Madrid',clock_timestamp());
  slot_day date; next_month date := (p_month+interval '1 month')::date; stamp jsonb;
begin
  select * into settings from public.schedule_settings where id;
  if settings.lock_fill_queue then
    foreach q in array array['nitro','regular','both'] loop
      queue_state := public.load_fill_queue(p_month,q);
      queues := queues || jsonb_build_object(q,queue_state);
    end loop;
  end if;
  for k in select sk.* from public.schedule_kinds sk join public.rooms r on r.id=sk.room_id and r.slug='winamax' loop
    allowed := allowed || jsonb_build_object(k.id::text,
      public.member_has_schedule_limit(p_actor,k.variant_id,k.limit_id)
      and k.limit_id=any(case when k.variant_id='nitro' then settings.filter_limits_nitro else settings.filter_limits_regular end)
      and exists(select 1 from public.players p join public.player_limits pl on pl.player_id=p.id
        where p.member_id=p_actor and p.room_id=k.room_id and pl.variant_id=k.variant_id and pl.limit_id=k.limit_id)
      and exists(select 1 from public.members m where m.id=p_actor and length(trim(coalesce(m.mark_tag,'')))>0));
  end loop;
  for d in 1..(next_month-p_month) loop
    slot_day := p_month+d-1;
    source_day := case when p_plan->>'type'='week' then extract(isodow from slot_day)::int else d end;
    for e in select value from jsonb_array_elements(p_plan->'entries') where (value->>'day')::int=source_day order by (value->>'start')::int loop
      select sk.* into strict k from public.schedule_kinds sk join public.rooms r on r.id=sk.room_id and r.slug='winamax'
        where sk.variant_id=e->>'variant' and sk.limit_id=e->>'limit';
      caps := public.hours_of(k.id,slot_day);
      q := case when k.limit_id in ('50','100') then k.variant_id when k.limit_id in ('250','500') then 'both' end;
      queue_state := queues->q;
      for h in (e->>'start')::int..(e->>'end')::int-1 loop
        cap := coalesce(caps[h/2+1],0);
        select * into own from public.occupancy where kind_id=k.id and slot_date=slot_day and half=h and member_id=p_actor order by level limit 1;
        select s into free_level from generate_series(0,cap-1) s where not exists(select 1 from public.occupancy o
          where o.kind_id=k.id and o.slot_date=slot_day and o.half=h and o.level=s)
          order by case when prior->>'variant'=k.variant_id and prior->>'limit'=k.limit_id and (prior->>'day')::int=d and (prior->>'half')::int=h-1 and s=(prior->>'level')::int then 0 else 1 end,s limit 1;
        select coalesce(jsonb_agg(name order by name),'[]') into owners from (
          select distinct coalesce(nullif(p.display_name,''),nullif(m.mark_tag,''),m.public_code) name
          from public.occupancy o join public.members m on m.id=o.member_id left join public.profiles p on p.member_id=m.id
          where o.kind_id=k.id and o.slot_date=slot_day and o.half=h) names;
        state := case
          when own.id is not null then case when settings.count_tables and own.tables<>(e->>'tables')::int then 'tables' else 'existing' end
          when slot_day<cet::date or (slot_day=cet::date and h<extract(hour from cet)::int*2+floor(extract(minute from cet)/30)::int) then 'past'
          when not coalesce((allowed->>k.id::text)::boolean,false) then 'access'
          when queue_state->>'current' is not null and queue_state->>'current'<>p_actor::text
            and (queue_state->'order') ? p_actor::text and (not((queue_state->'done') ? p_actor::text) or (queue_state->'skipped') ? p_actor::text) then 'queue'
          when exists(select 1 from public.occupancy where member_id=p_actor and slot_date=slot_day and half=h and kind_id<>k.id) then 'ownOther'
          when cap=0 then 'closed' when free_level is null then 'occupied' else 'add' end;
        shift_id := case when (prior->>'day')::int=d and (prior->>'half')::int=h-1 and prior->>'variant'=k.variant_id and prior->>'limit'=k.limit_id
          then prior->>'shift' else d||':'||h||':'||k.variant_id||':'||k.limit_id end;
        cell := jsonb_build_object('day',d,'half',h,'variant',k.variant_id,'limit',k.limit_id,'tables',(e->>'tables')::int,
          'level',coalesce(own.level,free_level,-1),'status',state,'owners',owners,'shift',shift_id);
        cells := cells||jsonb_build_array(cell); prior := cell;
      end loop;
    end loop;
  end loop;
  if p_method='whole' then
    select coalesce(jsonb_agg(case when c->>'status'='add' and failure is not null then c||jsonb_build_object('status','whole','cause',failure->>'status','owners',failure->'owners') else c end order by n),'[]')
    into cells from jsonb_array_elements(cells) with ordinality x(c,n)
    left join lateral(select f as failure from jsonb_array_elements(cells) f where f->>'shift'=c->>'shift' and f->>'status' not in ('add','existing') limit 1) failed on true;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('day',extract(day from o.slot_date)::int,'half',o.half,'variant',actual_kind.variant_id,'limit',actual_kind.limit_id,
    'tables',o.tables,'level',o.level,'status','existing','owners','[]'::jsonb,'shift','actual:'||o.id) order by o.slot_date,o.half,actual_kind.id,o.level),'[]') into actual
    from public.occupancy o join public.schedule_kinds actual_kind on actual_kind.id=o.kind_id where o.member_id=p_actor and o.slot_date>=p_month and o.slot_date<next_month;
  select coalesce(jsonb_agg(day_no order by day_no),'[]') into missing from (select distinct (value->>'day')::int as day_no from jsonb_array_elements(p_plan->'entries')
    where p_plan->>'type'='month' and (value->>'day')::int>next_month-p_month) missing_days;
  stamp := jsonb_build_array(to_jsonb(settings),public.load_schedule_versions(extract(year from p_month)::int,extract(month from p_month)::int),queues,allowed,
    (select coalesce(jsonb_agg(to_jsonb(o) order by o.kind_id,o.slot_date,o.half,o.level),'[]') from public.occupancy o where o.slot_date>=p_month and o.slot_date<next_month));
  return jsonb_build_object('month',to_char(p_month,'YYYY-MM'),'type',p_plan->>'type','revision',p_plan->'revision','method',p_method,
    'cells',cells,'actual',actual,'missingDays',missing,'fingerprint',encode(extensions.digest(stamp::text,'sha256'),'hex'));
end $$;
revoke all on function schedule_private.build_plan_preview(uuid,jsonb,date,text) from public,anon,authenticated;

create function schedule_private.select_plan_pairs(p_plan jsonb,p_pairs text[]) returns jsonb
language plpgsql set search_path='' as $$
begin
  if p_pairs is null then return p_plan; end if;
  if cardinality(p_pairs) not between 1 and 22 or exists(select 1 from unnest(p_pairs) pair
    where pair is null or pair !~ '^(nitro|regular):(0\.25|0\.50|1|2|5|10|25|50|100|250|500)$') then
    raise invalid_parameter_value using message='invalid-plan-pairs';
  end if;
  return p_plan||jsonb_build_object('entries',coalesce((select jsonb_agg(e order by n)
    from jsonb_array_elements(p_plan->'entries') with ordinality x(e,n)
    where ((e->>'variant')||':'||(e->>'limit'))=any(p_pairs)),'[]'::jsonb));
end $$;
revoke all on function schedule_private.select_plan_pairs(jsonb,text[]) from public,anon,authenticated;

create function public.preview_schedule_plan(p_type text,p_revision integer,p_month date,p_method text,p_pairs text[] default null) returns jsonb
language plpgsql security definer set search_path=public,pg_temp set lock_timeout='3s' as $$
declare actor uuid := schedule_private.plan_actor(); plan jsonb; payload jsonb; preview_id uuid := gen_random_uuid();
begin
  if p_month is null or extract(day from p_month)<>1 or extract(year from p_month) not between 2000 and 2100
    or p_method is null or p_method not in ('free','whole') then raise invalid_parameter_value using message='invalid-plan'; end if;
  perform schedule_private.lock_plan_context(p_month,false);
  perform schedule_private.plan_actor();
  perform schedule_private.assert_plan_month(p_month);
  perform schedule_private.assert_plan_month_empty(actor,p_month);
  plan := public.load_schedule_plan(p_type);
  if (plan->>'revision')::int is distinct from p_revision then raise exception 'plan-conflict' using errcode='PT409'; end if;
  payload := schedule_private.build_plan_preview(actor,schedule_private.select_plan_pairs(plan,p_pairs),p_month,p_method)||jsonb_build_object('selectedPairs',to_jsonb(p_pairs),'id',preview_id,'createdAt',floor(extract(epoch from clock_timestamp())*1000));
  delete from schedule_private.plan_previews where member_id=actor and created_at<clock_timestamp()-interval '1 day';
  insert into schedule_private.plan_previews(id,member_id,payload) values(preview_id,actor,payload);
  return payload;
end $$;

create function public.apply_schedule_plan(p_preview_id uuid,p_operation_id uuid) returns integer
language plpgsql security definer set search_path=public,pg_temp set lock_timeout='3s' set statement_timeout='45s' as $$
declare actor uuid := public.current_member_id(); receipt schedule_private.plan_receipts%rowtype;
  saved schedule_private.plan_previews%rowtype; current_preview jsonb; plan jsonb; target_month date; affected integer;
begin
  if auth.uid() is null or actor is null then raise insufficient_privilege using message='plan-forbidden'; end if;
  if p_preview_id is null or p_operation_id is null then raise invalid_parameter_value using message='invalid-plan'; end if;
  perform pg_advisory_xact_lock(hashtextextended('plan-op:'||actor||':'||p_operation_id,0));
  select * into receipt from schedule_private.plan_receipts where member_id=actor and operation_id=p_operation_id;
  if found then
    if receipt.preview_id<>p_preview_id then raise exception 'schedule-conflict' using errcode='PT409'; end if;
    return receipt.affected;
  end if;
  perform schedule_private.plan_actor();
  select * into saved from schedule_private.plan_previews where id=p_preview_id and member_id=actor;
  if not found or saved.created_at<clock_timestamp()-interval '15 minutes' then raise exception 'schedule-conflict' using errcode='PT409'; end if;
  target_month := ((saved.payload->>'month')||'-01')::date;
  perform schedule_private.lock_plan_context(target_month,true);
  perform schedule_private.plan_actor();
  perform schedule_private.assert_plan_month(target_month);
  perform schedule_private.assert_plan_month_empty(actor,target_month);
  perform 1 from schedule_private.personal_plans where member_id=actor and type=saved.payload->>'type' for share;
  plan := public.load_schedule_plan(saved.payload->>'type');
  current_preview := schedule_private.build_plan_preview(actor,schedule_private.select_plan_pairs(plan,case when jsonb_typeof(saved.payload->'selectedPairs')='array' then array(select jsonb_array_elements_text(saved.payload->'selectedPairs')) end),target_month,saved.payload->>'method')||jsonb_build_object('selectedPairs',saved.payload->'selectedPairs');
  if current_preview is distinct from (saved.payload-array['id','createdAt']) then raise exception 'schedule-conflict' using errcode='PT409'; end if;
  perform schedule_private.assert_plan_month(target_month);
  insert into public.occupancy(member_id,kind_id,slot_date,half,level,tables)
    select actor,k.id,target_month+c.day-1,c.half::smallint,c.level::smallint,c.tables::smallint
    from jsonb_to_recordset(current_preview->'cells') c(day int,half int,variant text,"limit" text,tables int,level int,status text)
    join public.schedule_kinds k on k.variant_id=c.variant and k.limit_id=c."limit"
    join public.rooms r on r.id=k.room_id and r.slug='winamax' where c.status='add'
    order by k.id,c.day,c.half,c.level;
  get diagnostics affected=row_count;
  insert into schedule_private.plan_receipts(member_id,operation_id,preview_id,affected) values(actor,p_operation_id,p_preview_id,affected);
  return affected;
exception when unique_violation or deadlock_detected or lock_not_available then
  raise exception 'schedule-conflict' using errcode='PT409';
end $$;

revoke all on function public.load_schedule_plan(text),public.save_schedule_plan(text,integer,jsonb),
  public.preview_schedule_plan(text,integer,date,text,text[]),public.apply_schedule_plan(uuid,uuid) from public,anon,authenticated;
grant execute on function public.load_schedule_plan(text),public.save_schedule_plan(text,integer,jsonb),
  public.preview_schedule_plan(text,integer,date,text,text[]),public.apply_schedule_plan(uuid,uuid) to authenticated;
