---
name: deploy-stack
description: Give the owner the compose `build:` block for deploying this fork's `prod` branch, and update the README's deploy section to match. Use when asked for "the deploy", "the deploy for the stack", "the build context", or which commit to deploy.
---

# Deploy block for the stack

Fork-private workflow (Marlon154/vikunja). Never contribute this file upstream.

The owner deploys `prod` with a compose stack that builds straight from a pinned commit. When they ask for the deploy, the README on `prod` gets updated and they get the block. The owner asked for this README update standing, so it needs no extra go. It covers a README-only commit on `prod`, nothing else.

## Steps

1. Get the commit to deploy: the newest commit on `prod` that changes more than the README and agent files.

   ```bash
   git fetch origin prod
   SHA=$(git log -1 --format=%H origin/prod -- . ':!README.md' ':!.agents' ':!.claude' ':!AGENTS.md' ':!CLAUDE.md')
   ```

   If something the owner wants deployed is not on `prod` yet (a feature branch), say so and ask before moving `prod`. Moving `prod` needs the owner's go, as in the `sync-prod` skill.

2. In `README.md` on `prod`, replace the code block between `<!-- deploy-build-context:start -->` and `<!-- deploy-build-context:end -->` with:

   ```yaml
         build:
           context: https://github.com/Marlon154/vikunja.git#<full SHA>
           dockerfile: Dockerfile
           args:
             RELEASE_VERSION: "<first 7 characters of the SHA>"
   ```

   Keep the indentation: it sits under a service in the owner's compose file.

3. If the README changed, commit only `README.md` on `prod` as `docs(deploy): pin the stack build to <short SHA>` and push `prod`. If it already showed this SHA, commit nothing.

4. Reply with the block, then short deploy notes for the range since the previous pinned SHA (`git log --oneline <old>..<new>`):
   - Migrations under `pkg/migration/`: back up the database first.
   - New or changed keys in `config-raw.json`: what to set.
   - Anything to check after the restart.

   If there are none, say so in one line.
