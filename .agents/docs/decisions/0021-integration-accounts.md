# 0021: Accounts for GitHub and Gitea, import of selected issues

- **Status:** In prod
- **Date:** 2026-12-28
- **Branch:** `feature/integration-accounts` (Marlon154/vikunja#6)
- **Upstream:** Upstream candidate, not offered. Builds on [0015](0015-github-issue-import.md) and
  [0018](0018-gitea-issue-import.md).
- **Commits:** merge `85e46cb`; `eee5969` (accounts, migration, sync), `44e5bdf` (GitHub and Gitea), `cba7b81` (API),
  `5ba30e0` (settings pages, English and German)
- **Touches:** **Migration** `20261228072833` (new table `integration_accounts`, new columns `account_id` and
  `only_selected` in `project_integrations`). New routes under `/api/v2/user/integration-accounts`. New error codes 20005
  and 20006. No new config key.

## Context

Every imported repository needed its own token in the settings of a project ([0015](0015-github-issue-import.md),
[0018](0018-gitea-issue-import.md)), and an import always took all issues that match the filters. The owner wanted one token
for all repositories in the user settings, and to choose the issues to import.

## Decision

- A user saves one token per GitHub or Gitea account in their settings. It is encrypted like the tokens of the project
  integrations, and only its owner can use it. The integrations in the settings of a project can use a saved account too.
- The account routes don't work with Vikunja API tokens, only when signed in.
- The issues page lists the open issues of all repositories an account can read. Selected issues become tasks and stay up to
  date. Both services are only read, never written to.
- An import creates one project integration per repository which only follows the selected issues (`only_selected`). Another
  import from the same repository continues it. If it was turned off or failing, it switches to the account of the import and
  is turned on again.
- If a project also imports the whole repository, both integrations follow the same task instead of creating a second one.
- When a service rejects the token of an account, all integrations of the account pause until a new token is saved. Services
  can block the server after too many attempts with a wrong token.
- Deleting an account keeps its integrations and tasks, but the tasks are not updated until the integrations get another
  token.
- Up to 50 integrations are synced per minute instead of 5, because one import can create many.

## Alternatives

- Not tested: a real GitHub token. GitHub is only covered by simulated responses. Gitea was tested with a 1.27.3 server.
- Known limits: a fine-grained GitHub token covers one owner. Without a filter, the GitHub list searches the six owners with
  the latest changes and returns at most 1,000 results. Without a filter, the Gitea list also has the public issues of
  everyone on that server.
- An issue which is moved to another repository does not complete its task.
- Two imports at the same time through two accounts of the same user can create two integrations for one repository.

## Upstream impact

Same as [0015](0015-github-issue-import.md). Error codes 20005 and 20006 could collide with upstream ones.
