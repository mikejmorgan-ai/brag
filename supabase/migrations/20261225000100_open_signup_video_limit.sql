-- Anyone can create an account. Accounts that aren't invited get two videos, so strangers can't run up AI and voice bills.
create table if not exists private.invites (email text primary key);
revoke all on table private.invites from public, anon, authenticated;

-- Invited accounts have no limit. Only the server's secret key can add one.
create function public.invite_account(p_email text) returns void language sql security definer set search_path = '' as $$
  insert into private.invites (email) values (lower(p_email)) on conflict do nothing
$$;
revoke all on function public.invite_account from public, anon, authenticated;
grant execute on function public.invite_account to service_role;

-- One row per project that has used a video slot. No foreign key to projects: deleting a project must not free a slot.
create table private.video_slots (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, project_id)
);

create function private.enforce_video_limit() returns trigger language plpgsql security definer set search_path = '' as $$
declare lifetime int;
begin
  if exists (select 1 from public.workspaces w join auth.users u on u.id = w.created_by
             join private.invites i on i.email = lower(u.email) where w.id = new.workspace_id) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.workspace_id::text, 1));
  if not exists (select 1 from private.video_slots where workspace_id = new.workspace_id and project_id = new.project_id) then
    if (select count(*) from private.video_slots where workspace_id = new.workspace_id) >= 2 then
      raise exception 'video_limit_reached' using errcode = '53400';
    end if;
    insert into private.video_slots (workspace_id, project_id) values (new.workspace_id, new.project_id);
  end if;
  -- Redoing one project forever would still cost money, so each step also has a lifetime allowance (about three tries per video).
  lifetime := case new.kind when 'explore' then 6 when 'plan_concepts' then 6 when 'draft_storyboard' then 6 when 'regenerate_scene' then 30
    when 'synthesize_voice' then 60 when 'preview_voice' then 10 when 'render_video' then 6 when 'process_recording' then 30 else 60 end;
  if (select count(*) from public.job_usage where workspace_id = new.workspace_id and kind = new.kind) >= lifetime then
    raise exception 'video_limit_reached' using errcode = '53400';
  end if;
  return new;
end $$;
revoke all on function private.enforce_video_limit from public, anon, authenticated;
create trigger jobs_video_limit before insert on public.jobs for each row execute function private.enforce_video_limit();

-- The private preview's invite-only gate, added by hand to the hosted database.
drop trigger if exists preview_invite_only on auth.users;
drop function if exists private.require_invite();
