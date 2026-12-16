do $$
declare
  auth_user record;
  username_candidate text;
  username_suffix integer;
  user_id_compact text;
begin
  for auth_user in
    select u.id, u.raw_user_meta_data
    from auth.users as u
    left join public.profiles as p on p.id = u.id
    where p.id is null
  loop
    user_id_compact := replace(auth_user.id::text, '-', '');
    username_suffix := 0;

    loop
      username_candidate := 'user_' || substr(user_id_compact, 1, 12)
        || case when username_suffix = 0 then '' else '_' || username_suffix::text end;

      begin
        insert into public.profiles (id, username, display_name)
        values (
          auth_user.id,
          username_candidate,
          coalesce(
            nullif(left(auth_user.raw_user_meta_data ->> 'display_name', 80), ''),
            'New creator'
          )
        )
        on conflict (id) do nothing;
        exit;
      exception when unique_violation then
        username_suffix := username_suffix + 1;
      end;
    end loop;
  end loop;
end;
$$;
