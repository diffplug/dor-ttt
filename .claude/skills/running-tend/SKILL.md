---
name: running-tend
description: Project-specific instructions for tend workflows running on this repo.
---

Project-specific guidance for tend workflows. Add to it as needed; tend workflows load this file alongside the project's instruction file, if it has one.

## New T3 Code releases

**`tend-nightly`: before Step 4, follow `.claude/skills/rebase-upstream/SKILL.md`; load it.** It starts by checking whether there is anything to do, and most nights there is not. A maintainer merges its pull request.

When that pull request gets review comments, or T3 Code releases again before it merges, continue it by the same skill.

The runner has Google Chrome for looking at the pages, for example through `playwright-core` with `channel: "chrome"`.

## What to leave alone

- **The `upstream-v*` branches hold T3 Code's source.** Survey, review, and clean up only the `launcher` branch and our patches: `apps/web/src/dor/`, `dor-tools/ttt/`, and our lines in T3's files. Never fix T3's own code here.
- Never open an issue, pull request, or comment on `pingdotgg/t3code`.
- This branch has no dependencies to update.
