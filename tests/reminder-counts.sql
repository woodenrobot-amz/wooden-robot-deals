-- No notifications sent. All changes, including claim stamps, roll back.
begin;
do $test$
declare
  test_user uuid;
  wood_group uuid;
  dad_group uuid;
  today date := (now() at time zone 'America/New_York')::date;
  current_slot text := to_char(now() at time zone 'America/New_York','HH24:MI');
  fixture_endpoint text := 'https://fcm.googleapis.com/fcm/send/reminder-count-regression';
  claim record;
begin
  select id into strict test_user from auth.users limit 1;
  select id into strict wood_group from public.deal_posting_groups where slug='woodworking';
  select id into strict dad_group from public.deal_posting_groups where slug='dad-deals';
  -- Isolate fixture completion statuses without modifying any lasting user data.
  update public.deal_schedule_items set status='planned' where user_id=test_user
    and posting_group_id in (wood_group,dad_group);
  insert into public.posting_reminder_settings(user_id,times,dad_times)
    values(test_user,array[current_slot],array_fill(current_slot,array[9]))
    on conflict(user_id) do update set times=excluded.times,dad_times=excluded.dad_times;
  insert into public.posting_push_subscriptions(endpoint,user_id,p256dh,auth,time_zone,created_at)
    values(fixture_endpoint,test_user,'test','test','America/Los_Angeles',now()-interval '1 day');
  -- Yesterday/future queue entries marked today must not count toward today's queue.
  -- Today's queue entry marked before midnight must count.
  insert into public.deal_schedule_items(user_id,posting_group_id,schedule_date,schedule_hour,schedule_position,status,posted_at)
    values
      (test_user,wood_group,today-1,7,7,'posted',now()),
      (test_user,wood_group,today-1,8,8,'posted',now()),
      (test_user,wood_group,today+1,7,7,'posted',now()),
      (test_user,wood_group,today,7,7,'posted',now()-interval '1 day'),
      (test_user,dad_group,today-1,7,7,'posted',now()),
      (test_user,dad_group,today,7,7,'posted',now())
    on conflict(user_id,posting_group_id,schedule_date,schedule_position)
      do update set status='posted',posted_at=excluded.posted_at;
  select * into strict claim from public.claim_category_posting_reminders() where endpoint=fixture_endpoint;
  if claim.groups->0->>'slug' <> 'woodworking' or (claim.groups->0->>'posted')::int <> 1 then
    raise exception 'Woodworking count must include only the current queue: %', claim.groups;
  end if;
  if claim.groups->1->>'slug' <> 'dad-deals' or (claim.groups->1->>'posted')::int <> 1 then
    raise exception 'Dads count must include only the current queue: %', claim.groups;
  end if;
  -- Changing the status back to planned must immediately lower the next count.
  update public.deal_schedule_items set status='planned' where user_id=test_user
    and posting_group_id=wood_group and schedule_date=today;
  update public.posting_push_subscriptions set notified_woodworking_at=null,notified_dads_at=null where endpoint=fixture_endpoint;
  select * into strict claim from public.claim_category_posting_reminders() where endpoint=fixture_endpoint;
  if (claim.groups->0->>'posted')::int <> 0 or (claim.groups->1->>'posted')::int <> 1 then
    raise exception 'Status/category isolation failed: %', claim.groups;
  end if;
end $test$;
rollback;
select 'Current Eastern queue counts, previous/future day exclusion, early completion and status/category isolation passed' as verification;
