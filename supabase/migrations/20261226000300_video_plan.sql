-- How the founder wants the video told: format, the two people in a conversation, the customer story, and which parts to show.
alter table public.project_briefs
  add column video_plan jsonb not null default '{}'::jsonb check (jsonb_typeof(video_plan) = 'object' and pg_column_size(video_plan) <= 20000);
grant update (video_plan) on public.project_briefs to authenticated;
