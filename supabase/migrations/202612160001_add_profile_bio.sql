alter table public.profiles
  add column if not exists bio text not null default '';

alter table public.profiles
  add constraint profiles_bio_length
  check (char_length(bio) <= 160)
  not valid;

grant select (bio) on public.profiles to anon, authenticated;
grant update (bio) on public.profiles to authenticated;
