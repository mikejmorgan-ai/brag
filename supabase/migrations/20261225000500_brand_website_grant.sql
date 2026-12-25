-- The website column was added without the update grant the other brand columns have, so saving a brand failed.
grant update (website) on public.brand_kits to authenticated;
