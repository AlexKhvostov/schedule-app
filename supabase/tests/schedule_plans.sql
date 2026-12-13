-- Synthetic fixtures only. Transaction rollback preserves the database.
begin;
-- The production clock is server-owned. Freeze only the private boundary helper
-- inside this rolled-back test transaction, never through a client parameter.
do $$begin
 if not (select proconfig @> array['statement_timeout=45s','lock_timeout=3s'] from pg_proc where oid='public.apply_schedule_plan(uuid,uuid)'::regprocedure)
   or not (select proconfig @> array['statement_timeout=45s','lock_timeout=3s'] from pg_proc where oid='public.clear_plan_month(date,text,uuid)'::regprocedure) then raise exception 'bulk plan deadline contract'; end if;
 if schedule_private.plan_target_month()<>(date_trunc('month',timezone('Europe/Madrid',clock_timestamp()))+interval '1 month')::date then raise exception 'server CET month boundary'; end if;
end $$;
create or replace function schedule_private.plan_target_month() returns date language sql volatile set search_path='' as $$select date '2032-02-01'$$;
create function pg_temp.fail_plan_insert() returns trigger language plpgsql as $$
begin
  if current_setting('plan.test_fail',true)='yes' and new.half=23 then raise exception 'test-late-insert-failure'; end if;
  return new;
end $$;
create trigger z_test_plan_failure before insert on public.occupancy for each row execute function pg_temp.fail_plan_insert();
create function pg_temp.fail_plan_delete() returns trigger language plpgsql as $$
begin
  if current_setting('plan.test_clear_fail',true)='yes' and old.half=23 then raise exception 'test-late-delete-failure'; end if;
  return old;
end $$;
create trigger z_test_plan_clear_failure before delete on public.occupancy for each row execute function pg_temp.fail_plan_delete();
do $$
declare
  actor_auth uuid := gen_random_uuid(); other_auth uuid := gen_random_uuid(); actor uuid; other_id uuid;
  kind uuid; player uuid; plan jsonb; preview jsonb; strict_preview jsonb; op uuid; n int; events_before bigint;
  target date := date '2032-02-01'; other_preview jsonb; started timestamptz; state jsonb; clear_op uuid; hidden_kind uuid; before_count int;
begin
  if has_function_privilege('anon','public.apply_schedule_plan(uuid,uuid)','execute')
    or has_function_privilege('anon','public.clear_plan_month(date,text,uuid)','execute')
    or has_function_privilege('anon','public.load_plan_month_state(date)','execute')
    or has_table_privilege('authenticated','schedule_private.plan_clear_receipts','select')
    or has_table_privilege('authenticated','schedule_private.personal_plans','select')
    or has_function_privilege('authenticated','schedule_private.build_plan_preview(uuid,jsonb,date,text)','execute') then
    raise exception 'plan privileges exposed';
  end if;
  insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
    values('00000000-0000-0000-0000-000000000000',actor_auth,'authenticated','authenticated','plans-one@example.invalid','',now(),now(),now()),
    ('00000000-0000-0000-0000-000000000000',other_auth,'authenticated','authenticated','plans-two@example.invalid','',now(),now(),now());
  insert into public.members(auth_user_id,public_code,access_status,mark_tag) values(actor_auth,'RP-PLANONE','active','P1') returning id into actor;
  insert into public.members(auth_user_id,public_code,access_status,mark_tag) values(other_auth,'RP-PLANTWO','active','P2') returning id into other_id;
  insert into public.member_roles(member_id,role_id) values(actor,'root');
  insert into public.discord_guild_roles(role_id,name) values('plan-test-role','Plan fixture');
  insert into public.discord_role_permissions(role_id,permission_code) values('plan-test-role','schedule');
  insert into public.discord_role_schedule_limits(role_id,variant_id,limit_id) values('plan-test-role','nitro','50');
  insert into public.identities(member_id,provider,provider_uid,guild_present,discord_roles)
    select other_id,'discord',other_auth::text,true,jsonb_build_array(jsonb_build_object('id',required_discord_role_id),jsonb_build_object('id','plan-test-role')) from public.club_settings where id;
  select id into kind from public.schedule_kinds where variant_id='nitro' and limit_id='50' limit 1;
  insert into public.players(member_id,room_id) select actor,room_id from public.schedule_kinds where id=kind on conflict(member_id,room_id) do update set room_id=excluded.room_id returning id into player;
  insert into public.player_limits(player_id,variant_id,limit_id) values(player,'nitro','50') on conflict do nothing;
  insert into public.players(member_id,room_id) select other_id,room_id from public.schedule_kinds where id=kind on conflict(member_id,room_id) do update set room_id=excluded.room_id returning id into player;
  insert into public.player_limits(player_id,variant_id,limit_id) values(player,'nitro','50') on conflict do nothing;
  perform set_config('request.jwt.claim.sub',actor_auth::text,true);
  execute 'set local role authenticated';
  perform public.save_schedule_filter_limits(array['50'],array['50']);
  plan := public.save_schedule_plan('month',0,'[{"day":10,"start":20,"end":24,"variant":"nitro","limit":"50","tables":2},{"day":30,"start":20,"end":24,"variant":"nitro","limit":"50","tables":2}]');
  if plan->>'revision'<>'1' then raise exception 'plan revision'; end if;
  begin
    perform public.save_schedule_plan('month',0,'[]'); raise exception 'stale plan accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.save_schedule_plan('week',0,'[{"day":8,"start":20,"end":24,"variant":"nitro","limit":"50","tables":2}]'); raise exception 'invalid day accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.save_schedule_plan('week',0,'[{"day":2,"start":20,"end":24,"variant":"nitro","limit":"50","tables":2},{"day":2,"start":21,"end":24,"variant":"nitro","limit":"50","tables":2}]'); raise exception 'overlap accepted';
  exception when invalid_parameter_value then null; end;
  perform public.apply_own_slots(kind,other_id,jsonb_build_array(jsonb_build_object('date',target+9,'half',21,'level',0,'tables',2)),'[]');
  begin
    perform public.preview_schedule_plan('month',1,(target-interval '1 month')::date,'free'); raise exception 'current month accepted';
  exception when sqlstate 'PT422' then null; end;
  begin
    perform public.preview_schedule_plan('week',0,(target+interval '1 month')::date,'free'); raise exception 'later month accepted';
  exception when sqlstate 'PT422' then null; end;
  preview := public.preview_schedule_plan('month',1,target,'free');
  if preview->'missingDays'<>'[30]'::jsonb then raise exception 'missing dates shifted'; end if;
  if (select count(*) from jsonb_array_elements(preview->'cells') c where c->>'status'='add')<>3 then raise exception 'free preview %',preview; end if;
  strict_preview := public.preview_schedule_plan('month',1,target,'whole');
  if (select count(*) from jsonb_array_elements(strict_preview->'cells') c where c->>'status'='add')<>0 then raise exception 'broken shift accepted'; end if;
  -- A newly occupied last cell cancels all earlier cells and audit entries.
  perform public.apply_own_slots(kind,other_id,jsonb_build_array(jsonb_build_object('date',target+9,'half',23,'level',0,'tables',2)),'[]');
  select count(*) into events_before from public.occupancy_events;
  begin
    perform public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid()); raise exception 'stale schedule accepted';
  exception when sqlstate 'PT409' then null; end;
  if exists(select 1 from public.occupancy where member_id=actor and slot_date=target+9)
    or (select count(*) from public.occupancy_events)<>events_before then raise exception 'partial commit'; end if;
  preview := public.preview_schedule_plan('month',1,target,'free'); op := gen_random_uuid();
  n := public.apply_schedule_plan((preview->>'id')::uuid,op);
  if n<>2 or public.apply_schedule_plan((preview->>'id')::uuid,op)<>2 then raise exception 'receipt failed'; end if;
  if (select count(*) from public.occupancy where member_id=actor and slot_date=target+9)<>2 then raise exception 'duplicated'; end if;
  begin
    perform public.preview_schedule_plan('month',1,target,'free'); raise exception 'nonempty month accepted';
  exception when sqlstate 'PT409' then if sqlerrm<>'plan-month-has-marks' then raise; end if; end;
  state := public.load_plan_month_state(target); clear_op := gen_random_uuid();
  if (state->>'count')::int<>2 then raise exception 'own month count'; end if;
  if public.clear_plan_month(target,state->>'token',clear_op)<>2 then raise exception 'clear count'; end if;
  -- A retry returns the receipt even if new marks have since been placed.
  perform public.apply_own_slots(kind,actor,jsonb_build_array(jsonb_build_object('date',target+8,'half',20,'level',0,'tables',2)),'[]');
  if public.clear_plan_month(target,state->>'token',clear_op)<>2 or not exists(select 1 from public.occupancy where member_id=actor and slot_date=target+8) then raise exception 'clear retry deleted new marks'; end if;
  state := public.load_plan_month_state(target);
  if public.clear_plan_month(target,state->>'token',gen_random_uuid())<>1 then raise exception 'second explicit clear'; end if;
  begin
    perform public.apply_schedule_plan((strict_preview->>'id')::uuid,op); raise exception 'operation reused';
  exception when sqlstate 'PT409' then null; end;
  perform set_config('request.jwt.claim.sub',other_auth::text,true);
  if (public.load_schedule_plan('month')->>'revision')::int<>0 then raise exception 'foreign draft exposed'; end if;
  begin
    perform public.clear_plan_month(target,state->>'token',gen_random_uuid()); raise exception 'foreign clear token accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid()); raise exception 'foreign preview applied';
  exception when sqlstate 'PT409' then null; end;
  perform set_config('request.jwt.claim.sub',actor_auth::text,true);
  -- Hidden/disallowed pairs count, and a stale clear snapshot never removes new entries.
  select id into hidden_kind from public.schedule_kinds where variant_id='regular' and limit_id='250' limit 1;
  insert into public.player_limits(player_id,variant_id,limit_id) select p.id,'regular','250' from public.players p where p.member_id=actor on conflict do nothing;
  perform public.save_schedule_filter_limits(array['50'],array['50','250']);
  perform public.apply_own_slots(hidden_kind,actor,jsonb_build_array(jsonb_build_object('date',target+4,'half',0,'level',0,'tables',3)),'[]');
  perform public.save_schedule_filter_limits(array['50'],array['50']);
  state := public.load_plan_month_state(target);
  if (state->>'count')::int<>1 then raise exception 'hidden kind ignored'; end if;
  perform public.apply_own_slots(kind,actor,jsonb_build_array(jsonb_build_object('date',target+5,'half',20,'level',0,'tables',2)),'[]');
  begin
    perform public.clear_plan_month(target,state->>'token',gen_random_uuid()); raise exception 'stale clear accepted';
  exception when sqlstate 'PT409' then null; end;
  if (public.load_plan_month_state(target)->>'count')::int<>2 then raise exception 'stale clear removed entries'; end if;
  state := public.load_plan_month_state(target);
  perform public.clear_plan_month(target,state->>'token',gen_random_uuid());
  if (select count(*) from public.occupancy where member_id=other_id and slot_date>=target and slot_date<target+interval '1 month')<>2 then raise exception 'foreign marks removed'; end if;
  preview := public.preview_schedule_plan('month',1,target,'free');
  perform public.save_schedule_filter_limits(array['50'],array['50','250']);
  perform public.apply_own_slots(hidden_kind,actor,jsonb_build_array(jsonb_build_object('date',target+7,'half',2,'level',0,'tables',2)),'[]');
  perform public.save_schedule_filter_limits(array['50'],array['50']);
  begin
    perform public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid()); raise exception 'own race accepted';
  exception when sqlstate 'PT409' then if sqlerrm<>'plan-month-has-marks' then raise; end if; end;
  if (public.load_plan_month_state(target)->>'count')::int<>1 then raise exception 'own race partially applied'; end if;
  state := public.load_plan_month_state(target); perform public.clear_plan_month(target,state->>'token',gen_random_uuid());
  -- Pair selection is part of the immutable server preview, never a client-side mask.
  preview := public.preview_schedule_plan('month',1,target,'free',array['regular:50']);
  if jsonb_array_length(preview->'cells')<>0 or jsonb_array_length(public.load_schedule_plan('month')->'entries')<>2 then raise exception 'filter changed stored plan'; end if;
  if public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid())<>0 then raise exception 'excluded pair written'; end if;
  begin
    perform public.preview_schedule_plan('month',1,target,'free',array['nitro:999']); raise exception 'invalid pair accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.preview_schedule_plan('month',1,target,'free',array[]::text[]); raise exception 'empty pair selection accepted';
  exception when invalid_parameter_value then null; end;
  plan := public.save_schedule_plan('week',0,'[{"day":2,"start":20,"end":24,"variant":"nitro","limit":"50","tables":2},{"day":2,"start":24,"end":28,"variant":"regular","limit":"50","tables":2}]');
  execute 'reset role';
  execute $clock$create or replace function schedule_private.plan_target_month() returns date language sql volatile set search_path='' as 'select date ''2033-02-01'''$clock$;
  execute 'set local role authenticated';
  other_preview := public.preview_schedule_plan('week',1,date '2033-02-01','free');
  if jsonb_array_length(other_preview->'cells')<>32 then raise exception 'weekly expansion'; end if;
  preview := public.preview_schedule_plan('week',1,date '2033-02-01','free',array['nitro:50']);
  if jsonb_array_length(preview->'cells')<>16 or public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid())<>16
    or exists(select 1 from public.occupancy o join public.schedule_kinds k on k.id=o.kind_id where o.member_id=actor and o.slot_date between '2033-02-01' and '2033-02-28' and k.variant_id='regular')
    or jsonb_array_length(public.load_schedule_plan('week')->'entries')<>2 then raise exception 'selected subset not exact'; end if;
  -- Rights/config changes also invalidate a confirmation, even if no seat was taken.
  state := public.load_plan_month_state(date '2033-02-01');
  perform public.clear_plan_month(date '2033-02-01',state->>'token',gen_random_uuid());
  preview := public.preview_schedule_plan('week',1,date '2033-02-01','free');
  update public.schedule_settings set count_tables=not count_tables where id;
  begin
    perform public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid()); raise exception 'changed rules accepted';
  exception when sqlstate 'PT409' then null; end;
  preview := public.preview_schedule_plan('week',1,date '2033-02-01','free');
  execute 'reset role';
  execute $clock$create or replace function schedule_private.plan_target_month() returns date language sql volatile set search_path='' as 'select date ''2033-03-01'''$clock$;
  execute 'set local role authenticated';
  begin
    perform public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid()); raise exception 'month rollover accepted';
  exception when sqlstate 'PT422' then null; end;
  -- Maximum month: no hidden 48-cell RPC limit. Trigger audit remains atomic.
  select jsonb_agg(jsonb_build_object('day',d,'start',0,'end',48,'variant','nitro','limit','50','tables',2)) into plan from generate_series(1,31) d;
  perform public.save_schedule_plan('month',1,plan);
  execute 'reset role';
  execute $clock$create or replace function schedule_private.plan_target_month() returns date language sql volatile set search_path='' as 'select date ''2034-01-01'''$clock$;
  execute 'set local role authenticated';
  started := clock_timestamp();
  preview := public.preview_schedule_plan('month',2,date '2034-01-01','whole');
  if jsonb_array_length(preview->'cells')<>1488 then raise exception 'max expansion'; end if;
  n := public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid());
  if n<>1488 then raise exception 'max batch %',n; end if;
  raise notice 'maximum 1488-cell preview + apply: %',clock_timestamp()-started;
  state := public.load_plan_month_state(date '2034-01-01');
  select count(*) into before_count from public.occupancy where member_id=actor and not(slot_date>=date '2034-01-01' and slot_date<date '2034-02-01');
  if public.clear_plan_month(date '2034-01-01',state->>'token',gen_random_uuid())<>1488
    or (public.load_plan_month_state(date '2034-01-01')->>'count')::int<>0
    or (select count(*) from public.occupancy where member_id=actor and not(slot_date>=date '2034-01-01' and slot_date<date '2034-02-01'))<>before_count then raise exception 'maximum clear changed another month'; end if;
  perform public.save_schedule_plan('month',2,'[{"day":10,"start":20,"end":24,"variant":"nitro","limit":"50","tables":2}]');
  execute 'reset role';
  execute $clock$create or replace function schedule_private.plan_target_month() returns date language sql volatile set search_path='' as 'select date ''2036-03-01'''$clock$;
  execute 'set local role authenticated';
  preview := public.preview_schedule_plan('month',3,date '2036-03-01','free'); op := gen_random_uuid();
  select count(*) into events_before from public.occupancy_events;
  perform set_config('plan.test_fail','yes',true);
  begin
    perform public.apply_schedule_plan((preview->>'id')::uuid,op); raise exception 'late failure not reached';
  exception when raise_exception then if sqlerrm<>'test-late-insert-failure' then raise; end if; end;
  if exists(select 1 from public.occupancy where slot_date='2036-03-10') or (select count(*) from public.occupancy_events)<>events_before then raise exception 'late failure partially committed'; end if;
  perform set_config('plan.test_fail','no',true);
  if public.apply_schedule_plan((preview->>'id')::uuid,op)<>4 then raise exception 'failed transaction left receipt'; end if;
  state := public.load_plan_month_state(date '2036-03-01'); clear_op := gen_random_uuid();
  select count(*) into events_before from public.occupancy_events;
  perform set_config('plan.test_clear_fail','yes',true);
  begin
    perform public.clear_plan_month(date '2036-03-01',state->>'token',clear_op); raise exception 'late delete failure not reached';
  exception when raise_exception then if sqlerrm<>'test-late-delete-failure' then raise; end if; end;
  if (public.load_plan_month_state(date '2036-03-01')->>'count')::int<>4 or (select count(*) from public.occupancy_events)<>events_before then raise exception 'clear partially committed'; end if;
  perform set_config('plan.test_clear_fail','no',true);
  if public.clear_plan_month(date '2036-03-01',state->>'token',clear_op)<>4 then raise exception 'failed clear left receipt'; end if;
end $$;
rollback;


-- Ordinary-player permissions and queue restrictions, not a Root-only fixture.
begin;
create or replace function schedule_private.plan_target_month() returns date language sql volatile set search_path='' as $$select date '2038-04-01'$$;
do $$
declare a_auth uuid:=gen_random_uuid(); b_auth uuid:=gen_random_uuid(); r_auth uuid:=gen_random_uuid();
 a uuid; b uuid; r uuid; preview jsonb; result integer; target date:=date '2038-04-01';
begin
 insert into auth.users(id,aud,role,email,created_at,updated_at) values
 (a_auth,'authenticated','authenticated','plan-queue-a@example.invalid',now(),now()),
 (b_auth,'authenticated','authenticated','plan-queue-b@example.invalid',now(),now()),
 (r_auth,'authenticated','authenticated','plan-queue-root@example.invalid',now(),now());
 insert into public.members(auth_user_id,public_code,access_status,mark_tag,vip_nitro) values(a_auth,'RP-PLANQA','active','QA',1) returning id into a;
 insert into public.members(auth_user_id,public_code,access_status,mark_tag,vip_nitro) values(b_auth,'RP-PLANQB','active','QB',2) returning id into b;
 insert into public.members(auth_user_id,public_code,access_status,mark_tag) values(r_auth,'RP-PLANQR','active','QR') returning id into r;
 insert into public.member_roles(member_id,role_id) values(r,'root');
 insert into public.discord_guild_roles(role_id,name) values('plan-queue-test','Plan queue test');
 insert into public.discord_role_permissions(role_id,permission_code) values('plan-queue-test','schedule');
 insert into public.discord_role_schedule_limits(role_id,variant_id,limit_id) values('plan-queue-test','nitro','50');
 insert into public.identities(member_id,provider,provider_uid,guild_present,discord_roles)
 select f.member,'discord',f.auth::text,true,jsonb_build_array(jsonb_build_object('id',s.required_discord_role_id),jsonb_build_object('id','plan-queue-test'))
 from public.club_settings s cross join (values(a,a_auth),(b,b_auth)) f(member,auth) where s.id;
 insert into public.players(member_id,room_id) select f.member,k.room_id from (values(a),(b)) f(member) cross join public.schedule_kinds k on conflict do nothing;
 insert into public.player_limits(player_id,variant_id,limit_id) select id,'nitro','50' from public.players where member_id in(a,b) on conflict do nothing;
 perform set_config('request.jwt.claim.sub',r_auth::text,true);
 update public.schedule_settings set lock_fill_queue=true,filter_limits_nitro=array['50'] where id;
 perform set_config('request.jwt.claim.sub',b_auth::text,true);
 perform set_config('request.jwt.claim.sub',b_auth::text,true);execute 'set local role authenticated';
 if public.load_fill_queue(target,'nitro')->>'current' is distinct from a::text then raise exception 'plan queue fixture order'; end if;
 perform public.save_schedule_plan('month',0,'[{"day":10,"start":20,"end":24,"variant":"nitro","limit":"50","tables":2}]');
 preview:=public.preview_schedule_plan('month',1,target,'free');
 if (select count(*) from jsonb_array_elements(preview->'cells') c where c->>'status'='queue')<>4 then raise exception 'waiting player preview not blocked'; end if;
 if public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid())<>0 then raise exception 'waiting player wrote slots'; end if;
 execute 'reset role';perform set_config('request.jwt.claim.sub',r_auth::text,true);
 update public.schedule_settings set lock_fill_queue=false where id;
 perform set_config('request.jwt.claim.sub',b_auth::text,true);execute 'set local role authenticated';
 preview:=public.preview_schedule_plan('month',1,target,'free');
 if (select count(*) from jsonb_array_elements(preview->'cells') c where c->>'status'='add')<>4 then raise exception 'ordinary permitted player cannot plan'; end if;
 execute 'reset role';perform set_config('request.jwt.claim.sub',r_auth::text,true);update public.schedule_settings set lock_fill_queue=true where id;perform set_config('request.jwt.claim.sub',b_auth::text,true);execute 'set local role authenticated';
 begin perform public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid());raise exception 'changed queue accepted';exception when sqlstate 'PT409' then null;end;
 execute 'reset role';perform set_config('request.jwt.claim.sub',r_auth::text,true);update public.schedule_settings set lock_fill_queue=false where id;perform set_config('request.jwt.claim.sub',b_auth::text,true);execute 'set local role authenticated';
 preview:=public.preview_schedule_plan('month',1,target,'free');
 execute 'reset role';perform set_config('request.jwt.claim.sub',r_auth::text,true);delete from public.discord_role_schedule_limits where role_id='plan-queue-test';perform set_config('request.jwt.claim.sub',b_auth::text,true);execute 'set local role authenticated';
 begin perform public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid());raise exception 'revoked limit accepted';exception when sqlstate 'PT409' then null;end;
 preview:=public.preview_schedule_plan('month',1,target,'free');
 if (select count(*) from jsonb_array_elements(preview->'cells') c where c->>'status'='access')<>4 then raise exception 'revoked limit not shown'; end if;
 if exists(select 1 from public.occupancy where member_id=b) then raise exception 'permission failure left writes'; end if;
 execute 'reset role';perform set_config('request.jwt.claim.sub',r_auth::text,true);delete from public.discord_role_permissions where role_id='plan-queue-test';perform set_config('request.jwt.claim.sub',b_auth::text,true);execute 'set local role authenticated';
 begin perform public.load_schedule_plan('month');raise exception 'revoked schedule still readable';exception when insufficient_privilege then null;end;
end $$;
rollback;
