alter table public.posting_reminder_settings
  add column dad_times text[] not null default array['08:30','10:30','11:30','12:45','14:15','15:45','17:15','19:20','20:40'],
  add column sound_enabled boolean not null default true,
  add column vibration_enabled boolean not null default true,
  add constraint valid_dad_reminder_times check (
    cardinality(dad_times) between 8 and 10 and array_position(dad_times, null) is null
    and array_to_string(dad_times, ',') ~ '^([01][0-9]|2[0-3]):[0-5][0-9](,([01][0-9]|2[0-3]):[0-5][0-9])*$'
  );

alter table public.posting_push_subscriptions
  add column notified_woodworking_at timestamptz,
  add column notified_dads_at timestamptz;
-- Preserve the most recent existing alert during the rollout.
update public.posting_push_subscriptions set notified_woodworking_at = notified_posted_at;

create function public.claim_category_posting_reminders()
returns table (endpoint text, p256dh text, auth text, woodworking_at timestamptz, dads_at timestamptz,
  expires_at timestamptz, groups jsonb, sound_enabled boolean, vibration_enabled boolean)
language sql security invoker set search_path = '' as $$
  with due as materialized (
    select s.endpoint, category.slug, category.name, cardinality(category.times) as total,
      occurrence.due_at, coalesce(settings.sound_enabled, true) as sound_enabled,
      coalesce(settings.vibration_enabled, true) as vibration_enabled,
      (select count(*) from public.deal_schedule_items i
       join public.deal_posting_groups g on g.id = i.posting_group_id
       where i.user_id = s.user_id and g.slug = category.slug and i.status = 'posted'
         and i.posted_at >= ((now() at time zone 'America/New_York')::date at time zone 'America/New_York')
         and i.posted_at < (((now() at time zone 'America/New_York')::date + 1) at time zone 'America/New_York')) as posted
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
    where occurrence.due_at > now() - interval '5 minutes'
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
$$;
revoke all on function public.claim_category_posting_reminders() from public, anon, authenticated;
grant execute on function public.claim_category_posting_reminders() to service_role;
