-- Different kind/limit pairs may share a half-hour. Existing plans remain valid.
-- Keep the exact-preview transaction, rights and receipts unchanged.
create or replace function public.save_schedule_plan(p_type text,p_revision integer,p_entries jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := schedule_private.plan_actor(); old_revision integer; e jsonb;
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
  end loop;
  -- Validate all half-hours together; parallel pairs are independent.
  if exists(select 1 from jsonb_array_elements(p_entries) item
    cross join lateral generate_series((item->>'start')::int,(item->>'end')::int-1) h
    group by item->>'day',item->>'variant',item->>'limit',h having count(*)>1) then
    raise invalid_parameter_value using message='overlapping-plan';
  end if;
  insert into schedule_private.personal_plans(member_id,type) values(actor,p_type) on conflict do nothing;
  select revision into old_revision from schedule_private.personal_plans where member_id=actor and type=p_type for update;
  if old_revision<>p_revision then raise exception 'plan-conflict' using errcode='PT409'; end if;
  update schedule_private.personal_plans set revision=revision+1,entries=coalesce((select jsonb_agg(value order by (value->>'day')::int,(value->>'start')::int,value->>'variant',value->>'limit') from jsonb_array_elements(p_entries)),'[]')
    where member_id=actor and type=p_type;
  return public.load_schedule_plan(p_type);
end $$;

create or replace function schedule_private.build_plan_preview(p_actor uuid,p_plan jsonb,p_month date,p_method text) returns jsonb
language plpgsql set search_path=public,pg_temp as $$
declare
  d integer; source_day integer; h integer; e jsonb; k record; caps smallint[]; own public.occupancy%rowtype;
  cap integer; free_level integer; prior jsonb; prior_by_pair jsonb := '{}'; cell jsonb; state text; shift_id text; owners jsonb;
  cells jsonb := '[]'; cells_buffer jsonb[] := '{}'; actual jsonb; missing jsonb; allowed jsonb := '{}'; queues jsonb := '{}'; q text; queue_state jsonb;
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
    for e in select value from jsonb_array_elements(p_plan->'entries') where (value->>'day')::int=source_day order by (value->>'start')::int,value->>'variant',value->>'limit' loop
      select sk.* into strict k from public.schedule_kinds sk join public.rooms r on r.id=sk.room_id and r.slug='winamax'
        where sk.variant_id=e->>'variant' and sk.limit_id=e->>'limit';
      prior := prior_by_pair->(k.variant_id||':'||k.limit_id);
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
          when cap=0 then 'closed' when free_level is null then 'occupied' else 'add' end;
        shift_id := case when (prior->>'day')::int=d and (prior->>'half')::int=h-1 and prior->>'variant'=k.variant_id and prior->>'limit'=k.limit_id
          then prior->>'shift' else d||':'||h||':'||k.variant_id||':'||k.limit_id end;
        cell := jsonb_build_object('day',d,'half',h,'variant',k.variant_id,'limit',k.limit_id,'tables',(e->>'tables')::int,
          'level',coalesce(own.level,free_level,-1),'status',state,'owners',owners,'shift',shift_id);
        cells_buffer := array_append(cells_buffer,cell); prior := cell;
      end loop;
      prior_by_pair := prior_by_pair || jsonb_build_object(k.variant_id||':'||k.limit_id,prior);
    end loop;
  end loop;
  cells := to_jsonb(cells_buffer);
  if p_method='whole' then
    -- One failure lookup per shift, instead of rescanning the full month for every cell.
    with numbered as (select value as c, ordinality as n from jsonb_array_elements(cells) with ordinality),
    failures as (select distinct on (c->>'shift') c->>'shift' as shift, c as failure
      from numbered where c->>'status' not in ('add','existing') order by c->>'shift',n)
    select coalesce(jsonb_agg(case when c->>'status'='add' and failure is not null
      then c||jsonb_build_object('status','whole','cause',failure->>'status','owners',failure->'owners') else c end order by n),'[]')
    into cells from numbered left join failures on failures.shift=numbered.c->>'shift';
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

revoke all on function public.save_schedule_plan(text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.save_schedule_plan(text,integer,jsonb) to authenticated;
