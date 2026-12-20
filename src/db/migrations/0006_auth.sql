-- Ticket #10: sign-in by email, with a link and a one-time code. Nothing here
-- holds an email address, a code or a token in clear: members come from the
-- environment and are known by their identifier only, codes and tokens are
-- stored hashed.

-- One sign-in email: its link and its code, valid for a short time, used once.
create table auth_challenges (
  id uuid primary key,
  member_id uuid not null,
  link_hash text not null unique,
  code_hash text not null,
  attempts_left integer not null check (attempts_left >= 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz
);
create index auth_challenges_member_idx on auth_challenges (member_id, created_at);

-- A signed-in browser: the cookie carries the token, the table its hash.
create table auth_sessions (
  id uuid primary key,
  member_id uuid not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index auth_sessions_member_idx on auth_sessions (member_id);

-- Every request for a sign-in email, allowed address or not, to limit their
-- pace by address and by origin. Keys are keyed hashes (HMAC), never the
-- address or the network address itself.
create table auth_requests (
  kind text not null check (kind in ('address', 'origin')),
  key_hash text not null,
  requested_at timestamptz not null default now()
);
create index auth_requests_key_idx on auth_requests (kind, key_hash, requested_at);
