-- Transactional integration checks: no pushes are sent and all fixture writes roll back.
begin;
do $test$
declare
  test_user uuid;
  endpoint_fixture text := 'https://fcm.googleapis.com/fcm/send/missed-post-followup-test';
  scheduled timestamp := date_trunc('minute', now() at time zone 'America/New_York') - interval '10 minutes';
  wood_times text[];
  dad_times text[];
  wood_group uuid;
  dad_group uuid;
  wood_position int;
  dad_position int;
  claim record;
  repeated int;
begin
  select id into strict test_user from auth.users limit 1;
  select id into strict wood_group from public.deal_posting_groups where slug='woodworking';
  select id into strict dad_group from public.deal_posting_groups where slug='dad-deals';
  select array_agg(to_char(scheduled - n * interval '1 hour','HH24:MI') order by n) into wood_times from generate_series(0,12) n;
  select array_agg(to_char(scheduled - n * interval '1 hour','HH24:MI') order by n) into dad_times from generate_series(0,8) n;
  select count(*) + 6 into wood_position from unnest(wood_times) t where t <= to_char(scheduled,'HH24:MI');
  select count(*) + 6 into dad_position from unnest(dad_times) t where t <= to_char(scheduled,'HH24:MI');
  insert into public.posting_reminder_settings(user_id,times,dad_times)
    values(test_user,wood_times,dad_times) on conflict(user_id) do update set times=excluded.times,dad_times=excluded.dad_times;
  insert into public.posting_push_subscriptions(endpoint,user_id,p256dh,auth,time_zone,created_at)
    values(endpoint_fixture,test_user,'test','test','America/New_York',now()-interval '2 days');
  -- Clear relevant completion states only within this rolled-back transaction.
  update public.deal_schedule_items set status='planned',posted_at=null
    where user_id=test_user and schedule_date=scheduled::date
      and ((posting_group_id=wood_group and schedule_position=wood_position)
        or (posting_group_id=dad_group and schedule_position=dad_position));
  select * into strict claim from public.claim_missed_post_followups() where endpoint=endpoint_fixture;
  if jsonb_array_length(claim.groups) <> 2 then raise exception 'Expected combined followup'; end if;
  if (claim.groups->0->>'dealNumber')::int <> wood_position-6 then raise exception 'Wrong sorted deal mapping'; end if;
  select count(*) into repeated from public.claim_missed_post_followups() where endpoint=endpoint_fixture;
  if repeated <> 0 then raise exception 'Duplicate followup'; end if;
  update public.posting_push_subscriptions set notified_woodworking_followup_at=null,notified_dads_followup_at=null where endpoint=endpoint_fixture;
  -- Mark the exact Woodworking deal posted early. Only Dads must remain due.
  insert into public.deal_schedule_items(user_id,posting_group_id,schedule_date,schedule_hour,schedule_position,status,posted_at)
    values(test_user,wood_group,scheduled::date,wood_position,wood_position,'posted',now()-interval '1 hour')
    on conflict(user_id,posting_group_id,schedule_date,schedule_position) do update set status='posted',posted_at=excluded.posted_at;
  select * into strict claim from public.claim_missed_post_followups() where endpoint=endpoint_fixture;
  if jsonb_array_length(claim.groups) <> 1 or claim.groups->0->>'slug' <> 'dad-deals' then raise exception 'Completion did not suppress exact category'; end if;
  -- Dads early completion suppresses that category too.
  insert into public.deal_schedule_items(user_id,posting_group_id,schedule_date,schedule_hour,schedule_position,status,posted_at)
    values(test_user,dad_group,scheduled::date,dad_position,dad_position,'posted',now()-interval '1 hour')
    on conflict(user_id,posting_group_id,schedule_date,schedule_position) do update set status='posted',posted_at=excluded.posted_at;
  update public.posting_push_subscriptions set notified_dads_followup_at=null where endpoint=endpoint_fixture;
  select count(*) into repeated from public.claim_missed_post_followups() where endpoint=endpoint_fixture;
  if repeated <> 0 then raise exception 'Posted deals still reminded'; end if;
  -- A reminder not yet ten minutes old must not be claimed.
  update public.posting_reminder_settings set times=array(select to_char(scheduled + interval '1 minute' - n * interval '1 hour','HH24:MI') from generate_series(0,12) n),
    dad_times=array(select to_char(scheduled + interval '1 minute' - n * interval '1 hour','HH24:MI') from generate_series(0,8) n) where user_id=test_user;
  update public.posting_push_subscriptions set notified_woodworking_followup_at=null,notified_dads_followup_at=null where endpoint=endpoint_fixture;
  select count(*) into repeated from public.claim_missed_post_followups() where endpoint=endpoint_fixture;
  if repeated <> 0 then raise exception 'Followup arrived before ten minutes'; end if;
  -- Six minutes beyond the followup is stale, not an all-day nag.
  update public.posting_reminder_settings set times=array(select to_char(scheduled - interval '6 minutes' - n * interval '1 hour','HH24:MI') from generate_series(0,12) n),
    dad_times=array(select to_char(scheduled - interval '6 minutes' - n * interval '1 hour','HH24:MI') from generate_series(0,8) n) where user_id=test_user;
  select count(*) into repeated from public.claim_missed_post_followups() where endpoint=endpoint_fixture;
  if repeated <> 0 then raise exception 'Stale followup'; end if;
end $test$;
rollback;
select 'Followup timing, sorted deal mapping, early Posted suppression, category isolation, deduplication and stale expiry passed' as verification;
