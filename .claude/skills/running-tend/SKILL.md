---
name: running-tend
description: Project-specific instructions for tend workflows running on this repo.
---

Project-specific guidance for tend workflows. Add to it as needed; tend workflows load this file alongside the project's instruction file, if it has one.

## New T3 Code releases

**`tend-nightly`: before Step 4, follow `.claude/skills/rebase-upstream/SKILL.md`; load it.** It starts by checking whether there is anything to do, and most nights there is not. A maintainer merges its pull request.

When that pull request gets review comments, or T3 Code releases again before it merges, continue it by the same skill.

To look at the pages in CI, use Chrome's headless shell. The installed Google Chrome aborts at startup in the agent's sandbox, which refuses the Unix socket Chrome opens first. Fetch the shell with `NODE_USE_ENV_PROXY=1 npx -y @puppeteer/browsers install chrome-headless-shell@stable --path "$TMPDIR/browsers"`, which prints its path, and launch it from `playwright-core` with `executablePath` set to that path and `args: ["--no-sandbox"]`.

## Only the newest release gets new features

New features and fixes go on the newest `upstream-v*` branch only. Never backport them to older branches, and never ask for, review for, or add shims or notes for older builds. Older branches stay as they were when their release was current.

## What to leave alone

- **The `upstream-v*` branches hold T3 Code's source.** Survey, review, and clean up only the `launcher` branch and our patches: `apps/web/src/dor/`, `dor-tools/ttt/`, and our lines in T3's files. Never fix T3's own code here.
- Never open an issue, pull request, or comment on `pingdotgg/t3code`.
- This branch has no dependencies to update.
