-- Each brand kit can remember the website it was made from, so one login can hold many brands.
alter table public.brand_kits
  add column website text not null default '' check (char_length(website) <= 300);
