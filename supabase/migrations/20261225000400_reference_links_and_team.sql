-- Public links the founder pasted (marketing site, help pages), with the text Brag read from them.
alter table public.project_briefs
  add column reference_links jsonb not null default '[]' check (char_length(reference_links::text) <= 200000);
grant update (reference_links) on public.project_briefs to authenticated;

-- The team's own accounts (the invited ones) see technical status. Everyone else sees plain words.
create function public.am_team() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u join private.invites i on i.email = lower(u.email) where u.id = (select auth.uid()))
$$;
revoke all on function public.am_team() from public, anon;
grant execute on function public.am_team() to authenticated;
