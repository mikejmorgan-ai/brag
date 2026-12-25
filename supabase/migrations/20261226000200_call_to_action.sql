-- What the video asks viewers to do next, and where they go to do it.
alter table public.project_briefs
  add column cta_kind text not null default '' check (cta_kind in ('', 'demo', 'register', 'free', 'paid', 'contact')),
  add column cta_url text not null default '' check (char_length(cta_url) <= 300);
grant update (cta_kind, cta_url) on public.project_briefs to authenticated;
