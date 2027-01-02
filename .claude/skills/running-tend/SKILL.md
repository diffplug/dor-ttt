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

## CI on pull requests into `upstream-v*`

These branches carry T3 Code's own `CI` workflow. Its jobs ask for Blacksmith runners this repo doesn't have, so they stay queued and never finish. Reviews don't wait for CI here (`await_ci: false` in `.config/tend.yaml`). Anywhere else you would poll on a pull request into an `upstream-v*` branch, read the checks once with `tend runtime poll-pr-checks poll <number> <sha> --no-wait`. Act on a check that has already failed, and report the rest as not run.

A `CI` run with no jobs yet doesn't show up in the poll, which can then say green. So on these pull requests a green result never means T3's CI passed.

Verify such a change locally instead. Set up as in **Check** in `.claude/skills/rebase-upstream/SKILL.md`, then run `node --test dor-tools/ttt/test/` and `node scripts/check-changed.ts origin/<base branch> --compact`. Pass the base branch: without a ref the script compares against a remote `main`, which this repo doesn't have. Say what you ran, and say that T3's CI can't run here.
