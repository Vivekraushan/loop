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
