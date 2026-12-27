---
name: deploy-stack
description: Give the owner the compose `build:` block for deploying this fork's `prod` branch, and update the README's deploy section to match. Use when asked for "the deploy", "the deploy for the stack", "the build context", or which commit to deploy.
---

# Deploy block for the stack

Fork-private workflow (Marlon154/vikunja). Never contribute this file upstream.

The owner deploys `prod` with a compose stack that builds straight from a pinned tag. When they ask for the deploy, the README on `prod` gets updated and they get the block. The owner asked for this README update standing, so it needs no extra go. It covers a README-only commit on `prod`, nothing else. Pushing the tag needs the owner's go.

## Steps

1. Get the commit to deploy: the newest commit on `prod` that changes more than the README and agent files.

   ```bash
   git fetch origin prod
   SHA=$(git log -1 --format=%H origin/prod -- . ':!README.md' ':!.agents' ':!.claude' ':!AGENTS.md' ':!CLAUDE.md')
   ```

   If something the owner wants deployed is not on `prod` yet (a feature branch), say so and ask before moving `prod`. Moving `prod` needs the owner's go, as in the `sync-prod` skill.

2. Pick the version: `<upstream release>-prod.<n>`, for example `2.9.1-prod.1`.
   - The upstream release is the newest one in `CHANGELOG.md` at that commit.
   - `<n>` starts at 1 for each upstream release and goes up by one per deploy. Take the highest from `git ls-remote --tags origin '*-prod.*'` and from the README.
   - If the commit already has such a tag, or the README pins this exact commit with such a version, reuse that version.
   - No leading `v`: `v*` tags start the upstream release workflow.
   - Never use a commit hash as the version. Restoring a dump and importing an export parse it, and fail when it is not a version number.

   Tag the commit and push only the tag. Never move or reuse a pushed tag:

   ```bash
   git tag -a <version> "$SHA" -m "Deploy <version>"
   git push origin refs/tags/<version>
   ```

   If the tag can't be pushed, use the full SHA in `context` instead of the tag, keep the version in `RELEASE_VERSION`, and give the owner the two commands.

3. In `README.md` on `prod`, replace the code block between `<!-- deploy-build-context:start -->` and `<!-- deploy-build-context:end -->` with:

   ```yaml
         build:
           context: https://github.com/Marlon154/vikunja.git#<version>
           dockerfile: Dockerfile
           args:
             RELEASE_VERSION: "<version>"
   ```

   Keep the indentation: it sits under a service in the owner's compose file.

4. If the README changed, commit only `README.md` on `prod` as `docs(deploy): pin the stack build to <version>` and push `prod`. If it already showed this version, commit nothing.

5. Reply with the block, then short deploy notes for the range since the previous pinned version (`git log --oneline <old>..<new>`):
   - Migrations under `pkg/migration/`: back up the database first.
   - New or changed keys in `config-raw.json`: what to set.
   - Anything to check after the restart.

   If there are none, say so in one line.
