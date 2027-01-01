# dor-ttt: T3 Code's web UI as Dor Tools

[![maintained with tend](https://img.shields.io/badge/maintained_with-tend-bba580?logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxNiAxNiI+PGcgdHJhbnNmb3JtPSJ0cmFuc2xhdGUoMCwxNikgc2NhbGUoMC4wMTI1LC0wLjAxMjUpIiBmaWxsPSIjZmZmIiBzdHJva2U9Im5vbmUiPjxwYXRoIGQ9Ik02ODAgMTEyOCBjNjIgLTk2IDY5IC0xNzggMjAgLTI0MSAtMTcgLTIyIC0yMCAtNDAgLTIwIC0xMzQgbDEgLTEwOCAyMSAyOCBjMTEgMTYgMzAgNDcgNDIgNzAgMTIgMjIgMzIgNDkgNDYgNTkgMzcgMjcgMTE0IDM4IDE4NCAyNyA5MyAtMTUgOTQgLTE4IDQ0IC03OSAtNzIgLTg4IC0xMDkgLTExMyAtMTc2IC0xMTcgLTMxIC0yIC02NCAxIC03MiA2IC0yMyAxNSAyMSA1NiAxMDcgOTggNDAgMjAgNzEgMzggNjkgNDAgLTYgNyAtODggLTE3IC0xMjYgLTM3IC00OSAtMjUgLTEwMCAtNzggLTEyMSAtMTI1IC0xNSAtMzMgLTE5IC02NiAtMTkgLTE4OCAwIC0xNTcgOCAtMTk1IDUwIC0yMzIgMTcgLTE2IDM2IC0yMCA4NSAtMTkgNjIgMSA2MyAxIDczIC0zMiA5IC0zMiA5IC0zMyAtMjIgLTQwIC01MCAtMTIgLTEzMiAtNyAtMTY0IDEwIC00MCAyMSAtNzkgNjkgLTkyIDExNCAtNSAyMCAtMTAgMTAyIC0xMCAxODIgMCA4MCAtNSAxNjIgLTExIDE4NCAtMjIgNzkgLTEzNSAxNjYgLTIzNCAxODEgLTM3IDYgLTM1IDMgMzAgLTI4IDc4IC0zOSAxNDQgLTkxIDEzMiAtMTA0IC01IC00IC0zNyAtOCAtNzEgLTggLTc3IDAgLTExNyAyNCAtMTgyIDEwOSAtNTIgNjggLTUxIDcwIDQyIDg1IDcxIDExIDE0MyAwIDE4MyAtMjkgMTYgLTExIDQwIC00MyA1NCAtNzMgMTMgLTI5IDMyIC01OSA0MSAtNjYgMTQgLTEyIDE2IC03IDE2IDU4IDAgNTkgNCA3NyAyMyAxMDIgMTkgMjYgMjMgNDYgMjUgMTMwIDMgNjcgMCA5OSAtNyA5OSAtNyAwIC0xMSAtMjMgLTEyIC01NyAwIC0zMiAtNiAtNzYgLTEyIC05NyBsLTEyIC00MCAtMjcgMzIgYy0zNCA0MSAtNDMgOTYgLTI0IDE1MSAxNCA0MSA3NSAxNDEgODYgMTQxIDMgMCAyMSAtMjQgNDAgLTUyeiIvPjwvZz48L3N2Zz4K)](https://github.com/max-sixty/tend)

Unofficial. Not affiliated with T3 Tools, Inc. This repository splits [T3 Code](https://github.com/pingdotgg/t3code)'s own web UI into two [Dormouse](https://dormouse.sh) Tools, for use with a T3 Code server you already run:

- **`ttt`**: one thread, without the list. `dor ttt` starts a new thread for the folder you run it in, or `dor ttt <folder>` for that folder.
- **`ttt-threads`**: the thread list, alone. Pin its Workspace as Dormouse's sidebar. Picking a thread opens it in a `ttt` pane.

## Install

You need T3 Code (the desktop app or `t3`) and its `t3` command, plus git, [Node.js](https://nodejs.org) 22 or newer, and [pnpm](https://pnpm.io).

```sh
git clone --single-branch https://github.com/diffplug/dor-ttt
```

Then import both Tools in your user file, `~/.config/dormouse/dormouse.yml`, with an absolute path:

```yaml
tools:
  ttt:
    from: /absolute/path/to/dor-ttt
  ttt-threads:
    from: /absolute/path/to/dor-ttt
```

Open `ttt-threads` with `dor tool --global ttt-threads` and pin its Workspace as the sidebar. `ttt` also makes T3 Code's threads chats that `dor chat` lists, reads, opens and forks beside Claude Code's and Codex's, as `chat:t3_<thread>`. `git pull` in the clone brings support for newer T3 Code releases.

## Which version runs

Each time a Tool starts, it asks the running T3 Code for its version and runs the build of our patched web UI made for that version.

- **The first start of a version builds it**, which takes about a minute and prints its progress in the pane. Later starts use that build. Panes that start together share one build.
- **When there is no build for your version yet**, it runs the newest older one and says so in the pane.
- **T3 Code updated while a Tool was open?** Restart the Tool to pick up the new version.

Builds are kept in `~/.cache/dor-ttt`. You can delete that folder whenever no `ttt` pane is open.

## How this repository is laid out

| Branch | Holds |
| --- | --- |
| `launcher` (default) | The launcher and `releases.json`. None of T3 Code's own source. |
| `upstream-v<version>` | T3 Code's release tag plus our patches, one branch per stable release. The patches are described in `dor-tools/ttt/README.md` there. |

**`releases.json` maps each T3 Code version to the one commit the launcher may run for it.** The launcher never runs a branch's newest commit, because pushing to a branch is not a review. A commit goes live when a pull request adding it to `releases.json` is merged here. That includes a change to the patches of a version already listed.

Moving the patches to a new T3 Code release is described in [`.claude/skills/rebase-upstream/SKILL.md`](.claude/skills/rebase-upstream/SKILL.md).

## Development

New features and fixes go on the newest `upstream-v*` branch only. Older branches are never backported, so an older T3 Code release keeps the features it had when it was current.

`npm test` runs the launcher's tests. To try a change to the patches, build the web app in a checkout of an `upstream-v*` branch and start the Tool with `TTT_CHECKOUT` set to that checkout's path. It then runs that build and ignores `releases.json`.
