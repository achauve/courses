-- Ticket #127: how many days the planned period lasts, from today, for the
-- Menus view and the shopping list (7, 10, 14 or 15 on the screen; none: 7).
--
-- Two columns of the one row of settings, with their own time of gesture:
-- the length and the default store are each settled on their own, the last
-- gesture wins. Only adding, without a default: the server of the previous
-- version, after a rollback, still creates and changes the row without them,
-- and its devices, which leave them out, read 7.
alter table household_settings
  add column plan_length integer check (plan_length between 1 and 31),
  add column plan_length_chosen_at timestamptz;
