# dor-ttt: T3 Code's web UI as Dor Tools

Unofficial. Not affiliated with T3 Tools, Inc. This fork splits T3 Code's own web UI into two
Dormouse Tools, for use with a T3 Code server you already run:

- **`ttt`**: one thread, without the list. You can start threads in it and continue them.
- **`ttt-threads`**: the thread list, alone. Pin its Workspace as Dormouse's sidebar.

`dor ttt` starts a new thread for the folder you run it in, and `dor ttt <folder>` for that folder:

- **In a project**, the deepest T3 project holding the folder.
- **In a linked git worktree** of a project's checkout, that project, with the thread in the
  worktree on its branch.
- **Otherwise** the pane offers to add the folder's checkout as a project, or to pick another.

Picking a thread in `ttt-threads` does not navigate the list. It opens the thread in a `ttt` pane,
in the Workspace where it fits best:

1. **Already open?** If some pane shows the thread, Dormouse switches to that pane's Workspace and
   focuses it, restoring it if it was minimized.
2. **Where is its code?** Otherwise, the Workspace whose terminals work inside the thread's worktree
   wins, then one inside its project's root. On a tie, the active Workspace wins. The pinned
   sidebar is never chosen.
3. **Otherwise** the active Workspace.

In the chosen Workspace, the `ttt` pane used most recently is switched to the thread. If the
Workspace has none, a new pane opens. A new thread works the same way, so it lands in a Workspace
that holds its project.

## Install

Install from this repository's default branch, `launcher`: its README has the steps. The launcher
builds the commit approved for the T3 Code release you run and starts `bin/ttt.mjs` from it.

## How it works

Each Tool runs a small Node server (`bin/ttt.mjs`, no dependencies). It serves the patched web app
from `apps/web/dist` and forwards the app's API and WebSocket traffic to the T3 server it finds in
`~/.t3/userdata/server-runtime.json`. The changes to the web app are in `apps/web/src/dor/` and are
inert outside a Dor Tool.

**Credentials.** Dormouse's iframe proxy drops cookies, so T3's browser pairing cannot work.
Instead each Tool borrows its own bearer session with `t3 auth session issue` (2h, renewed hourly)
and revokes it on exit. Closing a Workspace can kill a Tool before that finishes, so each borrowed
session is also noted in `~/.local/state/dor-ttt/sessions/`, and the next Tool to start revokes the
ones whose Tool is gone. They show up in T3 Code's settings as "Dormouse sidebar (dor-ttt)" and
"Dormouse thread pane (dor-ttt)", with the scopes of any CLI-issued session.

The Tool's server lends that credential only to requests under a random path secret given to its
own page. It refuses requests whose `Host` is not its loopback address (DNS rebinding) or whose
`Origin` is another site. It never passes cookies either way.

**Panes and the sidebar.** Each `ttt` pane records its port, path secret and current thread in
`~/.local/state/dor-ttt/panes/` (mode 0600). `ttt-threads` reads that and `dor list` to place a thread,
then tells a pane to switch over its own server. A pane restored by Dormouse reopens the thread it
last showed.
Each pane also tells Dormouse, with OSC 367's `state`, which thread it shows, so `dor list` and
`dor chat` count the pane as showing `chat:t3_<thread>`, and whether a draft holds what the saved
storage cannot (a picture not stored yet, or a file not uploaded), which Dormouse marks as unsaved
and asks about before closing the pane. The sidebar reports neither.

**Chats.** `ttt` owns T3 Code's threads as chats ([Chat owners](https://github.com/diffplug/dor-tools/blob/main/PROTOCOL.md#chat-owners)): `dor chat` runs `bin/ttt.mjs chats` with one request, and it answers through the running server's MCP endpoint with a session it borrows for that request and revokes, with operate scope only for a fork. A chat opens as `ttt <environment> <thread>`.

## Limits

- Each pane is a separate copy of the web app with its own connection. Every pane shares one
  `localStorage`, kept on disk beside the pane registry (`storage/`), so drafts and settings
  survive closing a pane, restarting it, or Dormouse framing it again. Panes are like tabs of one
  browser: a change another pane makes arrives as a `storage` event.
- Threads cannot be dragged from one pane into another.
- Desktop-only features of T3 Code (Electron window actions, the in-app browser) are not available.
- Pane state (current thread, title) is only reported while the pane's page is running.

## Keeping up with T3 Code

Each stable T3 Code release gets its own branch, `upstream-<tag>`: T3's release tag plus this
patchset, as plain commits. The web app talks to the T3 server you have installed, so the two
should be the same release. The `launcher` branch says how the patchset moves to a new release, in
`.claude/skills/rebase-upstream/SKILL.md`, and which commit runs for each one, in `releases.json`.

The patchset stays small so that moving it stays easy. New code goes in `apps/web/src/dor/` and
`dor-tools/`. T3's own files get small hooks at most; today those are `main.tsx`, `appInit.tsx`,
`AppSidebarLayout.tsx`, `routes/__root.tsx` and `routes/_chat.index.tsx`. The web app's
translation catalogs also carry our few strings: after a conflict there, take upstream's file and
run `vp run i18n:generate` in `apps/web`, then put back our translations.

T3 internals this code depends on, and that a release may change:

- the router's routes
- the composer draft store
- `createNewThreadHandler`, and a draft's `worktree` env mode with an existing `worktreePath`
- `projectEnvironment.create`/`update` and `localEnvironmentIdAtom`, for adding a folder's project
- `state/entities`
- `EventRouter`'s bootstrap navigation
- `t3 auth session issue`/`revoke`
- `server-runtime.json`

## Development

`node --test dor-tools/ttt/test/` runs the unit tests. To work against a dev T3 server rather than
your real one, set `TTT_T3_BIN` (a `t3` that points at it), `TTT_T3_STATE_DIR` (its `userdata`),
`TTT_REGISTRY_DIR`, and `TTT_THREAD_TOOL` (the name of a `ttt` declared for it). To run a
checkout through the launcher, build its web app and set `TTT_CHECKOUT` to its path.
