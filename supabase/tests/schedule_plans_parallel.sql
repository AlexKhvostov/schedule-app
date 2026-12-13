-- Parallel plans: real RPCs, rollback-only synthetic fixtures.
begin;
create or replace function schedule_private.plan_target_month() returns date language sql volatile set search_path='' as $$select date '2032-02-01'$$;
do $$
declare
 auth_id uuid:=gen_random_uuid(); other_auth uuid:=gen_random_uuid(); actor uuid; other_id uuid;
 target date:=date '2032-02-01'; kind uuid; plan jsonb; preview jsonb; state jsonb; op uuid; n int; before_events bigint;
begin
 insert into auth.users(id,aud,role,email,created_at,updated_at) values
  (auth_id,'authenticated','authenticated','parallel-one@example.invalid',now(),now()),
  (other_auth,'authenticated','authenticated','parallel-two@example.invalid',now(),now());
 insert into public.members(auth_user_id,public_code,access_status,mark_tag) values(auth_id,'RP-PARALLEL-A','active','PA') returning id into actor;
 insert into public.members(auth_user_id,public_code,access_status,mark_tag) values(other_auth,'RP-PARALLEL-B','active','PB') returning id into other_id;
 insert into public.member_roles(member_id,role_id) values(actor,'root');
 insert into public.discord_guild_roles(role_id,name) values('parallel-test-role','Parallel fixture');
 insert into public.discord_role_permissions(role_id,permission_code) values('parallel-test-role','schedule');
 insert into public.discord_role_schedule_limits(role_id,variant_id,limit_id) values('parallel-test-role','nitro','50');
 insert into public.identities(member_id,provider,provider_uid,guild_present,discord_roles)
  select other_id,'discord',other_auth::text,true,jsonb_build_array(jsonb_build_object('id',required_discord_role_id),jsonb_build_object('id','parallel-test-role')) from public.club_settings where id;
 insert into public.players(member_id,room_id) select m,k.room_id from unnest(array[actor,other_id]) m cross join public.schedule_kinds k on conflict do nothing;
 insert into public.player_limits(player_id,variant_id,limit_id) select p.id,k.variant_id,k.limit_id from public.players p join public.schedule_kinds k on k.room_id=p.room_id where p.member_id in(actor,other_id) on conflict do nothing;
 perform set_config('request.jwt.claim.sub',auth_id::text,true);
 execute 'set local role authenticated';
 perform public.save_schedule_filter_limits(array['50','100'],array['50','100']);
 select id into kind from public.schedule_kinds where variant_id='nitro' and limit_id='50';
 perform public.apply_own_slots(kind,other_id,jsonb_build_array(jsonb_build_object('date',target+9,'half',21,'level',0,'tables',2)),'[]');
 plan:=public.save_schedule_plan('month',0,'[
  {"day":10,"start":20,"end":22,"variant":"nitro","limit":"50","tables":2},
  {"day":10,"start":20,"end":24,"variant":"nitro","limit":"100","tables":3},
  {"day":10,"start":22,"end":24,"variant":"nitro","limit":"50","tables":4},
  {"day":10,"start":20,"end":24,"variant":"regular","limit":"50","tables":2}
 ]');
 if jsonb_array_length(public.load_schedule_plan('month')->'entries')<>4 then raise exception 'parallel draft lost'; end if;
 begin
  perform public.save_schedule_plan('month',1,'[
   {"day":10,"start":20,"end":24,"variant":"nitro","limit":"50","tables":2},
   {"day":10,"start":21,"end":23,"variant":"nitro","limit":"50","tables":3}]');
  raise exception 'same pair overlap accepted';
 exception when invalid_parameter_value then null; end;
 preview:=public.preview_schedule_plan('month',1,target,'whole');
 if (select count(*) from jsonb_array_elements(preview->'cells') c where c->>'status'='add')<>8
  or (select count(*) from jsonb_array_elements(preview->'cells') c where c->>'status'='whole')<>3 then raise exception 'whole shift crossed pair boundary: %',preview; end if;
 preview:=public.preview_schedule_plan('month',1,target,'free',array['nitro:100']);
 if jsonb_array_length(preview->'cells')<>4 then raise exception 'pair filter'; end if;
 preview:=public.preview_schedule_plan('month',1,target,'free');
 if (select count(*) from jsonb_array_elements(preview->'cells') c where c->>'status'='add')<>11 then raise exception 'parallel free preview'; end if;
 -- A change in one limit invalidates the entire parallel package.
 select count(*) into before_events from public.occupancy_events;
 perform public.apply_own_slots(kind,other_id,jsonb_build_array(jsonb_build_object('date',target+9,'half',23,'level',0,'tables',2)),'[]');
 begin
  perform public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid());raise exception 'stale parallel preview accepted';
 exception when sqlstate 'PT409' then null; end;
 if exists(select 1 from public.occupancy where member_id=actor) then raise exception 'partial parallel write'; end if;
 if (select count(*) from public.occupancy_events)<>before_events+1 then raise exception 'partial parallel audit'; end if;
 preview:=public.preview_schedule_plan('month',1,target,'free');op:=gen_random_uuid();
 n:=public.apply_schedule_plan((preview->>'id')::uuid,op);
 if n<>10 or public.apply_schedule_plan((preview->>'id')::uuid,op)<>10 then raise exception 'parallel receipt'; end if;
 if (select count(*) from public.occupancy where member_id=actor and slot_date=target+9 and half=20)<>3 then raise exception 'parallel records lost'; end if;
 state:=public.load_plan_month_state(target);
 if public.clear_plan_month(target,state->>'token',gen_random_uuid())<>10 then raise exception 'parallel clear'; end if;
 if (select count(*) from public.occupancy where member_id=other_id)<>2 then raise exception 'parallel clear deleted another player'; end if;
 -- Weekly expansion preserves both limits on each Wednesday of leap February.
 plan:=public.save_schedule_plan('week',0,'[
  {"day":3,"start":20,"end":24,"variant":"nitro","limit":"50","tables":2},
  {"day":3,"start":20,"end":24,"variant":"nitro","limit":"100","tables":3}]');
 preview:=public.preview_schedule_plan('week',1,target,'whole');
 if jsonb_array_length(preview->'cells')<>32 then raise exception 'parallel weekly expansion'; end if;
 if public.apply_schedule_plan((preview->>'id')::uuid,gen_random_uuid())<>32 then raise exception 'weekly parallel application'; end if;
 raise notice 'PASS parallel month/week, same-pair validation, whole/free, filter, exact atomic apply, receipt, scoped clear';
end $$;
rollback;
