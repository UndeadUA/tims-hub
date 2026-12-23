-- Run after schema.sql, once both accounts exist under Authentication > Users.
-- Replace the emails and the friend's name in the SQL Editor only. Don't save real emails in this public repo.
insert into public.members (user_id, name, role)
select id, 'Tim', 'owner' from auth.users where email = 'YOUR-EMAIL'
union all
select id, 'FRIEND-NAME', 'friend' from auth.users where email = 'FRIEND-EMAIL'
on conflict (user_id) do update set name = excluded.name, role = excluded.role;

select name, role from public.members; -- should list two people
