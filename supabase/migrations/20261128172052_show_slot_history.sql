-- Club-wide presentation flag. It does not stop recording or alter history RPC permissions.
alter table public.schedule_settings add column show_slot_history boolean not null default true;
comment on column public.schedule_settings.show_slot_history is
  'Show the slot-history button in tooltips for everyone; recording and history RPC access stay unchanged.';
grant update (show_slot_history) on public.schedule_settings to authenticated;

-- Keep the explicit configuration allowlist and its existing access guard.
create or replace function public.load_schedule_configuration()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare can_schedule boolean;
begin
  if auth.uid() is null or not exists(select 1 from public.members where id=public.current_member_id() and access_status='active') then
    raise exception 'forbidden' using errcode='42501';
  end if;
  can_schedule:=public.current_has_permission('schedule') or public.current_has_permission('schedule.manage');
  return jsonb_build_object('settings',(select jsonb_build_object(
    'allow_overwrite_marks',s.allow_overwrite_marks,'allow_act_as',s.allow_act_as,'count_tables',s.count_tables,
    'lock_fill_queue',s.lock_fill_queue,'edit_by_button',s.edit_by_button,'merge_adjacent_slots',s.merge_adjacent_slots,
    'show_slot_history',s.show_slot_history,
    'filter_limits_nitro',s.filter_limits_nitro,'filter_limits_regular',s.filter_limits_regular,
    'limit_palette',s.limit_palette,'slot_tint',s.slot_tint,'locked_slot_appearance',s.locked_slot_appearance,
    'hour_load',s.hour_load,'sync_fallback_enabled',s.sync_fallback_enabled,'sync_fallback_minutes',s.sync_fallback_minutes)
    from public.schedule_settings s where s.id),
    'kinds',case when can_schedule then coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'variant_id',k.variant_id,'limit_id',k.limit_id) order by k.id)
      from public.schedule_kinds k join public.rooms r on r.id=k.room_id where r.slug='winamax'),'[]'::jsonb) else '[]'::jsonb end,
    'deadTimeIntervals',case when can_schedule then coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'variant_id',d.variant_id,'limit_id',d.limit_id,'start_half',d.start_half,'end_half',d.end_half) order by d.id)
      from public.schedule_dead_intervals d),'[]'::jsonb) else '[]'::jsonb end,
    'capacityFlags',case when can_schedule then coalesce((select jsonb_agg(to_jsonb(f) order by f.kind_id) from public.capacity_flags f),'[]'::jsonb) else '[]'::jsonb end,
    'capacityRules',case when can_schedule then coalesce((select jsonb_agg(to_jsonb(r)-'id' order by r.kind_id,r.layer,r.day_of_month,r.weekday) from public.capacity_rules r),'[]'::jsonb) else '[]'::jsonb end,
    'revision',(select revision::text from schedule_private.sync_versions where key='config'));
end;
$$;
