# dor-ttt: T3 Code's web UI as Dor Tools

Unofficial. Not affiliated with T3 Tools, Inc. This repository splits [T3 Code](https://github.com/pingdotgg/t3code)'s own web UI into two [Dormouse](https://dormouse.sh) Tools, for use with a T3 Code server you already run:

- **`ttt`**: the thread list, alone. Pin its Workspace as Dormouse's sidebar.
- **`ttt-thread`**: one thread, without the list. Picking a thread in `ttt` opens it here.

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
  ttt-thread:
    from: /absolute/path/to/dor-ttt
```

Open `ttt` with `dor tool --global ttt` and pin its Workspace as the sidebar. `git pull` in the clone brings support for newer T3 Code releases.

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
| `main` | A plain mirror of T3 Code. |

**`releases.json` maps each T3 Code version to the one commit the launcher may run for it.** The launcher never runs a branch's newest commit, because pushing to a branch is not a review. A commit goes live when a pull request adding it to `releases.json` is merged here. That includes a change to the patches of a version already listed.

Moving the patches to a new T3 Code release is described in [`.claude/skills/rebase-upstream/SKILL.md`](.claude/skills/rebase-upstream/SKILL.md).

## Development

`npm test` runs the launcher's tests. To try a change to the patches, build the web app in a checkout of an `upstream-v*` branch and start the Tool with `TTT_CHECKOUT` set to that checkout's path. It then runs that build and ignores `releases.json`.
