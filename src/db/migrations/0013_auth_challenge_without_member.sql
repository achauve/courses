-- Ticket #114: an address without account gets the same answer as one with
-- an account, and the same handling of its code. Its request creates a
-- challenge like the others, with no member: its code and its link are
-- random and never sent, so it can only run out of tries or expire. Nothing
-- of the address is kept beyond what `auth_requests` already holds (its
-- hash).
--
-- Only loosening: the previous version of the application reads a challenge
-- without member as one that no longer holds, and opens no session with it.
alter table auth_challenges alter column member_id drop not null;
