# 0029: CalDAV accounts, choose from all calendars

- **Status:** In prod
- **Date:** 2027-01-02
- **Branch:** `feature/caldav-accounts`
- **Upstream:** Upstream candidate, not offered. Builds on [0021](0021-integration-accounts.md) and
  [0028](0028-caldav-calendar-import.md).
- **Commits:** merge `b69bb946e`; `046692fba` (accounts, migration, search for calendars), `79ee21973` (settings pages,
  English and German). Two fixes for all integrations came with it: `df8af3384` ([0017](0017-outlook-calendar-import.md))
  and `2d3df7a2c` ([0018](0018-gitea-issue-import.md), [0028](0028-caldav-calendar-import.md))
- **Touches:** **Migration** `20270101175043` (new columns `username` and `calendar_servers` in `integration_accounts`). New
  route `GET /api/v2/user/integration-accounts/{account}/calendars`, new account field `username`. New error code 20007. New
  frontend route `user.settings.integrations.calendars`. No new config key.

## Context

Every calendar needed its own address and password in the settings of a project ([0028](0028-caldav-calendar-import.md)). The
owner wanted CalDAV in the integrations of the user settings, with all valid calendars of an account to choose from, and a
security check.

## Decision

- A user saves the server, username and password of a CalDAV account. Vikunja looks for the calendars there and lists those
  which can contain events or tasks. Several can be added to a project at once, each as its own integration. The form for a
  single calendar can use an account too.
- The server tells where its calendars are, so it also decides where the password goes. It is only sent to the server of the
  account, or to another https host on the same domain after the server of the account listed calendars there. iCloud keeps
  calendars on such hosts. Calendars on other domains are left out.
- Server and username of an account can't be changed, because that would send the saved password somewhere else.
- A Vikunja API token can't create an integration with a CalDAV account, or change what one reads. Otherwise a token which may
  only change integrations could read every calendar of the account. GitHub and Gitea accounts still allow it.

## Alternatives

- Tested with Radicale 3.9.4 and sabre/dav 4.7.1, and the migration with Postgres 16 and MariaDB 10.11. Not tested: iCloud, a
  full Nextcloud, MySQL.
- Open: whether only the owner of a project may manage its integrations, and has to allow others to. Everyone with write
  access can now, and can also turn an integration back on which its owner turned off.

## Upstream impact

Same as [0015](0015-github-issue-import.md). Error code 20007 could collide with an upstream one.
