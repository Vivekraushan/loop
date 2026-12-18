-- Private one-to-one messaging. Apply only after staging privacy tests.
create table public.chat_blocks (
 blocker_id uuid not null references public.profiles(id) on delete cascade,
 blocked_id uuid not null references public.profiles(id) on delete cascade,
 primary key (blocker_id, blocked_id), check (blocker_id <> blocked_id)
);
create table public.chat_conversations (
 id uuid primary key default gen_random_uuid(),
 requester_id uuid not null references public.profiles(id) on delete cascade,
 recipient_id uuid not null references public.profiles(id) on delete cascade,
 status text not null default 'pending' check (status in ('pending','accepted','declined')),
 created_at timestamptz not null default now(),
 check (requester_id <> recipient_id)
);
create unique index chat_unique_pair on public.chat_conversations (least(requester_id,recipient_id),greatest(requester_id,recipient_id));
create index chat_recipient_idx on public.chat_conversations(recipient_id);
create index chat_requester_idx on public.chat_conversations(requester_id);
create table public.chat_messages (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
 sender_id uuid not null references public.profiles(id) on delete cascade,
 body text not null check (char_length(trim(body)) between 1 and 2000),
 created_at timestamptz not null default now()
);
create index chat_messages_conversation_idx on public.chat_messages(conversation_id,created_at desc);
create index chat_messages_sender_idx on public.chat_messages(sender_id,created_at desc);
alter table public.chat_blocks enable row level security;
alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;
revoke all on public.chat_blocks,public.chat_conversations,public.chat_messages from anon,authenticated;
grant select,insert,delete on public.chat_blocks to authenticated;
grant select on public.chat_conversations,public.chat_messages to authenticated;
create policy chat_blocks_own on public.chat_blocks for all to authenticated using (blocker_id=(select auth.uid())) with check (blocker_id=(select auth.uid()));
create policy chat_participant_read on public.chat_conversations for select to authenticated using ((select auth.uid()) in (requester_id,recipient_id));
create policy chat_message_read on public.chat_messages for select to authenticated using (exists (select 1 from public.chat_conversations c where c.id=conversation_id and (select auth.uid()) in (c.requester_id,c.recipient_id)));
-- Writes to conversations and messages intentionally disabled until transactional
-- request, acceptance, block and rate-limit enforcement RPCs are implemented.

-- Serialize writes per participant pair, including block changes.
create function public.chat_pair_lock(a uuid,b uuid) returns void
language sql set search_path='' as $$
 select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(least(a,b)::text || greatest(a,b)::text,0));
$$;
revoke all on function public.chat_pair_lock(uuid,uuid) from public,anon,authenticated;
create function public.chat_block_lock() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' then perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(least(old.blocker_id,old.blocked_id)::text || greatest(old.blocker_id,old.blocked_id)::text,0)); return old; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(least(new.blocker_id,new.blocked_id)::text || greatest(new.blocker_id,new.blocked_id)::text,0)); return new;
end $$;
create trigger chat_block_serial before insert or delete on public.chat_blocks for each row execute function public.chat_block_lock();
create function public.chat_start(p_recipient uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare me uuid := auth.uid(); cid uuid; mutual boolean;
begin
 if me is null or p_recipient is null or me=p_recipient then raise exception 'Invalid recipient'; end if;
 perform public.chat_pair_lock(me,p_recipient);
 if exists(select 1 from public.chat_blocks where (blocker_id=me and blocked_id=p_recipient) or (blocker_id=p_recipient and blocked_id=me)) then raise exception 'Messaging unavailable'; end if;
 select id into cid from public.chat_conversations where least(requester_id,recipient_id)=least(me,p_recipient) and greatest(requester_id,recipient_id)=greatest(me,p_recipient);
 if cid is not null then return cid; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('chat-start:'||me::text,0));
 if (select count(*) from public.chat_conversations where requester_id=me and created_at>now()-interval '1 hour')>=10 then raise exception 'Too many requests'; end if;
 mutual := exists(select 1 from public.follows where follower_id=me and followed_id=p_recipient) and exists(select 1 from public.follows where follower_id=p_recipient and followed_id=me);
 insert into public.chat_conversations(requester_id,recipient_id,status) values(me,p_recipient,case when mutual then 'accepted' else 'pending' end) returning id into cid;
 return cid;
end $$;
create function public.chat_respond(p_conversation uuid,p_accept boolean) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); other uuid;
begin
 select requester_id into other from public.chat_conversations where id=p_conversation and recipient_id=me;
 if other is null or p_accept is null then raise exception 'Request unavailable'; end if;
 perform public.chat_pair_lock(me,other);
 if p_accept and exists(select 1 from public.chat_blocks where (blocker_id=me and blocked_id=other) or (blocker_id=other and blocked_id=me)) then raise exception 'Messaging unavailable'; end if;
 update public.chat_conversations set status=case when p_accept then 'accepted' else 'declined' end where id=p_conversation and recipient_id=me and status='pending';
 if not found then raise exception 'Request unavailable'; end if;
end $$;
create function public.chat_send(p_conversation uuid,p_body text) returns uuid
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); c public.chat_conversations%rowtype; other uuid; mid uuid;
begin
 if me is null or p_body is null or char_length(trim(p_body)) not between 1 and 2000 then raise exception 'Invalid message'; end if;
 select * into c from public.chat_conversations where id=p_conversation and me in (requester_id,recipient_id);
 if not found then raise exception 'Conversation unavailable'; end if;
 other:=case when c.requester_id=me then c.recipient_id else c.requester_id end;
 perform public.chat_pair_lock(me,other);
 select * into c from public.chat_conversations where id=p_conversation;
 if exists(select 1 from public.chat_blocks where (blocker_id=me and blocked_id=other) or (blocker_id=other and blocked_id=me)) then raise exception 'Messaging unavailable'; end if;
 if c.status<>'accepted' and not (c.status='pending' and c.requester_id=me and not exists(select 1 from public.chat_messages where conversation_id=c.id)) then raise exception 'Message request not accepted'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('chat-send:'||me::text,0));
 if (select count(*) from public.chat_messages where sender_id=me and created_at>now()-interval '1 minute')>=30 then raise exception 'Too many messages'; end if;
 insert into public.chat_messages(conversation_id,sender_id,body) values(c.id,me,trim(p_body)) returning id into mid;
 return mid;
end $$;
revoke all on function public.chat_start(uuid),public.chat_respond(uuid,boolean),public.chat_send(uuid,text) from public,anon,authenticated;
grant execute on function public.chat_start(uuid),public.chat_respond(uuid,boolean),public.chat_send(uuid,text) to authenticated;

create table public.chat_reads (
 conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 read_at timestamptz not null default now(),
 primary key(conversation_id,user_id)
);
alter table public.chat_reads enable row level security;
revoke all on public.chat_reads from anon,authenticated;
grant select,insert,update on public.chat_reads to authenticated;
create policy chat_reads_own on public.chat_reads for all to authenticated
using (user_id=(select auth.uid()))
with check (user_id=(select auth.uid()) and exists(select 1 from public.chat_conversations c where c.id=conversation_id and (select auth.uid()) in (c.requester_id,c.recipient_id)));
create table public.chat_reports (
 id uuid primary key default gen_random_uuid(),
 message_id uuid not null references public.chat_messages(id) on delete cascade,
 reporter_id uuid not null references public.profiles(id) on delete cascade,
 reason text not null check(char_length(trim(reason)) between 1 and 500),
 created_at timestamptz not null default now(),
 unique(message_id,reporter_id)
);
alter table public.chat_reports enable row level security;
revoke all on public.chat_reports from anon,authenticated;
grant insert on public.chat_reports to authenticated;
create policy chat_report_participant on public.chat_reports for insert to authenticated
with check (reporter_id=(select auth.uid()) and exists(select 1 from public.chat_messages m where m.id=message_id and m.sender_id<>(select auth.uid())));
alter publication supabase_realtime add table public.chat_conversations,public.chat_messages;

create function public.chat_unread_counts()
returns table(conversation_id uuid,unread_count bigint)
language sql stable security invoker set search_path='' as $$
 select m.conversation_id,count(*) from public.chat_messages m
 left join public.chat_reads r on r.conversation_id=m.conversation_id and r.user_id=auth.uid()
 where m.sender_id<>auth.uid() and m.created_at>coalesce(r.read_at,'-infinity'::timestamptz)
 group by m.conversation_id;
$$;
revoke all on function public.chat_unread_counts() from public,anon,authenticated;
grant execute on function public.chat_unread_counts() to authenticated;
