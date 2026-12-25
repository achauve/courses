-- Ticket #220: what tells one signed-in device from another in the list of a
-- member. Short codes the server draws from the request (`safari`,
-- `iphone`…, « unknown » for anything else), never the text of the browser,
-- nor a network address.
--
-- Only adding: empty for the sessions opened before, until they are next
-- renewed. The previous version of the application does not name the columns.
alter table auth_sessions
  add column device_browser text,
  add column device_system text,
  -- Runs from the home screen. Empty while the device has not said.
  add column device_installed boolean;
