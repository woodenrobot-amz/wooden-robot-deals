-- HQ push enrollment and reversible legacy delivery pause. Defaults preserve existing delivery.
alter table public.posting_push_subscriptions add column if not exists app_source text not null default 'legacy' check (app_source in ('legacy','hq'));
alter table public.posting_reminder_settings add column if not exists legacy_push_paused boolean not null default false;

CREATE OR REPLACE FUNCTION public.claim_category_posting_reminders()
 RETURNS TABLE(endpoint text, p256dh text, auth text, woodworking_at timestamp with time zone, dads_at timestamp with time zone, expires_at timestamp with time zone, groups jsonb, sound_enabled boolean, vibration_enabled boolean)
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  with due as materialized (
    select s.endpoint, category.slug, category.name, cardinality(category.times) as total,
      occurrence.due_at, coalesce(settings.sound_enabled, true) as sound_enabled,
      coalesce(settings.vibration_enabled, true) as vibration_enabled,
      (select count(*) from public.deal_schedule_items i
       join public.deal_posting_groups g on g.id = i.posting_group_id
       where i.user_id = s.user_id and g.slug = category.slug and i.status = 'posted'
         and i.schedule_date = (now() at time zone 'America/New_York')::date) as posted
    from public.posting_push_subscriptions s
    left join public.posting_reminder_settings settings on settings.user_id = s.user_id
    cross join lateral (values
      ('woodworking', 'Woodworking', coalesce(settings.times, array['07:30','08:30','09:30','10:30','11:30','12:45','14:15','15:45','17:15','19:20','20:00','20:40','21:30']), s.notified_woodworking_at),
      ('dad-deals', 'Dads', coalesce(settings.dad_times, array['08:30','10:30','11:30','12:45','14:15','15:45','17:15','19:20','20:40']), s.notified_dads_at)
    ) category(slug, name, times, notified_at)
    cross join lateral (
      select max(((now() at time zone 'America/New_York')::date + slot::time) at time zone 'America/New_York') as due_at
      from unnest(category.times) slot
      where ((now() at time zone 'America/New_York')::date + slot::time) at time zone 'America/New_York' <= now()
    ) occurrence
    where (s.app_source = 'hq' or not coalesce(settings.legacy_push_paused,false))
      and occurrence.due_at > now() - interval '5 minutes'
      and s.created_at <= occurrence.due_at
      and (category.notified_at is null or category.notified_at < occurrence.due_at)
      and exists (select 1 from public.deal_posting_groups g
        where g.slug = category.slug and g.is_active and (g.owner_id is null or g.owner_id = s.user_id))
  ), bundled as (
    select due.endpoint,
      max(due_at) filter (where slug = 'woodworking') as woodworking_at,
      max(due_at) filter (where slug = 'dad-deals') as dads_at,
      min(due_at) + interval '5 minutes' as expires_at,
      jsonb_agg(jsonb_build_object('slug',slug,'name',name,'posted',posted,'total',total)
        order by case when slug = 'woodworking' then 0 else 1 end) as groups,
      bool_and(due.sound_enabled) as sound_enabled, bool_and(due.vibration_enabled) as vibration_enabled
    from due group by due.endpoint
  )
  update public.posting_push_subscriptions s
    set notified_woodworking_at = coalesce(b.woodworking_at, s.notified_woodworking_at),
        notified_dads_at = coalesce(b.dads_at, s.notified_dads_at)
  from bundled b where s.endpoint = b.endpoint
    and (b.woodworking_at is null or s.notified_woodworking_at is null or s.notified_woodworking_at < b.woodworking_at)
    and (b.dads_at is null or s.notified_dads_at is null or s.notified_dads_at < b.dads_at)
  returning s.endpoint, s.p256dh, s.auth, b.woodworking_at, b.dads_at, b.expires_at, b.groups, b.sound_enabled, b.vibration_enabled;
$function$
;

CREATE OR REPLACE FUNCTION public.claim_missed_post_followups()
 RETURNS TABLE(endpoint text, p256dh text, auth text, woodworking_at timestamp with time zone, dads_at timestamp with time zone, expires_at timestamp with time zone, groups jsonb, sound_enabled boolean, vibration_enabled boolean)
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  with due as materialized (
    select s.endpoint, category.slug, category.name, cardinality(category.times) as total,
      occurrence.due_at, occurrence.deal_number, occurrence.schedule_date,
      coalesce(settings.sound_enabled, true) as sound_enabled,
      coalesce(settings.vibration_enabled, true) as vibration_enabled,
      (select count(*) from public.deal_schedule_items i
       where i.user_id = s.user_id and i.posting_group_id = g.id
         and i.schedule_date = occurrence.schedule_date and i.status = 'posted') as posted
    from public.posting_push_subscriptions s
    left join public.posting_reminder_settings settings on settings.user_id = s.user_id
    cross join lateral (values
      ('woodworking', 'Woodworking', coalesce(settings.times, array['07:30','08:30','09:30','10:30','11:30','12:45','14:15','15:45','17:15','19:20','20:00','20:40','21:30']), s.notified_woodworking_followup_at),
      ('dad-deals', 'Dads', coalesce(settings.dad_times, array['08:30','10:30','11:30','12:45','14:15','15:45','17:15','19:20','20:40']), s.notified_dads_followup_at)
    ) category(slug, name, times, notified_at)
    join public.deal_posting_groups g on g.slug = category.slug and g.is_active
      and (g.owner_id is null or g.owner_id = s.user_id)
    cross join lateral (
      select scheduled.schedule_date, slots.deal_number,
        (scheduled.schedule_date + slots.slot::time) at time zone 'America/New_York' as scheduled_at,
        ((scheduled.schedule_date + slots.slot::time) at time zone 'America/New_York') + interval '10 minutes' as due_at
      from (values ((now() at time zone 'America/New_York')::date),
                   ((now() at time zone 'America/New_York')::date - 1)) scheduled(schedule_date)
      cross join (
        select slot, row_number() over (order by slot) as deal_number
        from (select distinct unnest(category.times) as slot) unique_slots
      ) slots
    ) occurrence
    where (s.app_source = 'hq' or not coalesce(settings.legacy_push_paused,false))
      and occurrence.due_at <= now() and occurrence.due_at > now() - interval '5 minutes'
      and s.created_at <= occurrence.scheduled_at
      and (category.notified_at is null or category.notified_at < occurrence.due_at)
      and not exists (
        select 1 from public.deal_schedule_items i
        where i.user_id = s.user_id and i.posting_group_id = g.id
          and i.schedule_date = occurrence.schedule_date and i.status = 'posted'
          -- Numbered hourly queues retain their historical 7–19 storage positions.
          and i.schedule_position = occurrence.deal_number + case when g.schedule_type = 'hourly' then 6 else 0 end
      )
  ), bundled as (
    select due.endpoint,
      max(due_at) filter (where slug = 'woodworking') as woodworking_at,
      max(due_at) filter (where slug = 'dad-deals') as dads_at,
      min(due_at) + interval '5 minutes' as expires_at,
      jsonb_agg(jsonb_build_object('slug',slug,'name',name,'posted',posted,'total',total,
        'dealNumber',deal_number,'scheduleDate',schedule_date)
        order by case when slug = 'woodworking' then 0 else 1 end, deal_number) as groups,
      bool_and(due.sound_enabled) as sound_enabled, bool_and(due.vibration_enabled) as vibration_enabled
    from due group by due.endpoint
  )
  update public.posting_push_subscriptions s
    set notified_woodworking_followup_at = coalesce(b.woodworking_at, s.notified_woodworking_followup_at),
        notified_dads_followup_at = coalesce(b.dads_at, s.notified_dads_followup_at)
  from bundled b where s.endpoint = b.endpoint
    and (b.woodworking_at is null or s.notified_woodworking_followup_at is null or s.notified_woodworking_followup_at < b.woodworking_at)
    and (b.dads_at is null or s.notified_dads_followup_at is null or s.notified_dads_followup_at < b.dads_at)
  returning s.endpoint, s.p256dh, s.auth, b.woodworking_at, b.dads_at, b.expires_at, b.groups, b.sound_enabled, b.vibration_enabled;
$function$
;
