# dor-ttt: T3 Code's web UI as Dor Tools

Unofficial. Not affiliated with T3 Tools, Inc. This fork splits T3 Code's own web UI into two
Dormouse Tools, for use with a T3 Code server you already run:

- **`ttt`**: the thread list, alone. Pin its Workspace as Dormouse's sidebar.
- **`ttt-thread`**: one thread, without the list. You can start threads in it and continue them.

Picking a thread in `ttt` does not navigate the list. It opens the thread in a `ttt-thread` pane,
in the Workspace where it fits best:

1. **Already open?** If some pane shows the thread, Dormouse switches to that pane's Workspace and
   focuses it, restoring it if it was minimized.
2. **Where is its code?** Otherwise, the Workspace whose terminals work inside the thread's worktree
   wins, then one inside its project's root. On a tie, the active Workspace wins. The pinned
   sidebar is never chosen.
3. **Otherwise** the active Workspace.

In the chosen Workspace, the `ttt-thread` pane used most recently is switched to the thread. If the
Workspace has none, a new pane opens. A new thread works the same way, so it lands in a Workspace
that holds its project.

## Install

```sh
git clone https://github.com/diffplug/dor-ttt && cd dor-ttt   # the newest upstream-<tag> branch
pnpm install && (cd apps/web && pnpm run build)
```

Then import both Tools in your user file, `~/.config/dormouse/dormouse.yml`, with an absolute path:

```yaml
tools:
  ttt:
    from: /absolute/path/to/dor-ttt/dor-tools/ttt
  ttt-thread:
    from: /absolute/path/to/dor-ttt/dor-tools/ttt
```

Open `ttt` with `dor tool --global ttt` and pin its Workspace as the sidebar.
`ttt-thread` with no arguments starts a new thread in the most recent project.
`ttt-thread <environment-id> <thread-id>` opens that thread.

It needs T3 Code running (desktop app or `t3`) and the `t3` command on your `PATH`.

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

**Panes and the sidebar.** Each `ttt-thread` records its port, path secret and current thread in
`~/.local/state/dor-ttt/panes/` (mode 0600). `ttt` reads that and `dor list` to place a thread,
then tells a pane to switch over its own server. A pane restored by Dormouse reopens the thread it
last showed.

## Limits

- Each pane is a separate copy of the web app with its own connection and its own browser storage.
  Drafts, UI settings and the composer's model choice are not shared between panes.
- Threads cannot be dragged from one pane into another.
- Desktop-only features of T3 Code (Electron window actions, the in-app browser) are not available.
- Pane state (current thread, title) is only reported while the pane's page is running.

## Keeping up with T3 Code

Each stable T3 Code release gets its own branch here, named `upstream-<tag>`, such as
`upstream-v0.1.16`. Stable means the release GitHub marks Latest on
[pingdotgg/t3code releases](https://github.com/pingdotgg/t3code/releases), not nightlies and not
`main`. Each branch is T3's release tag plus our patchset. The default branch is the newest one.
`main` stays a plain mirror of upstream.

Use the branch that matches your T3 Code desktop app. The web app built from it talks to the T3
server you have installed, so the two should be the same release.

The patchset stays small so moving it to a new release stays easy. New code goes in
`apps/web/src/dor/` and `dor-tools/`. T3's own files get one-line hooks at most; today those are
`main.tsx`, `appInit.tsx`, `AppSidebarLayout.tsx`, `routes/__root.tsx` and
`routes/_chat.index.tsx`. Merge PRs by rebase or squash, so each branch stays the tag plus
plain commits.

When a new stable release comes out:

```sh
git fetch upstream --tags && git fetch origin
old=v0.1.16                                                               # the current newest line
new=$(gh release view --repo pingdotgg/t3code --json tagName -q .tagName) # latest stable
git push origin "$new^{commit}:refs/heads/upstream-$new"                  # the new line, at the tag
git switch -c "move-to-$new" "origin/upstream-$old"
git rebase --onto "$new" "$old"                                           # replay our patchset
pnpm install && (cd apps/web && pnpm run build)
node --test dor-tools/ttt/test/ && vp run check:changed
git push -u origin "move-to-$new"
gh pr create --repo diffplug/dor-ttt --base "upstream-$new" --head "move-to-$new"
```

After merging, make `upstream-$new` the default branch
(`gh repo edit diffplug/dor-ttt --default-branch upstream-$new`). Before merging, try it in
Dormouse against a dev server (see Development): open a thread from the sidebar, start one, and
continue it. T3 internals this code depends on, and that a release may change:

- the router's routes
- the composer draft store
- `createNewThreadHandler`
- `state/entities`
- `EventRouter`'s bootstrap navigation
- `t3 auth session issue`/`revoke`
- `server-runtime.json`

## Development

`node --test dor-tools/ttt/test/` runs the unit tests. To work against a dev T3 server rather than
your real one, set `TTT_T3_BIN` (a `t3` that points at it), `TTT_T3_STATE_DIR` (its `userdata`),
`TTT_REGISTRY_DIR`, and `TTT_THREAD_TOOL` (the name of a `ttt-thread` declared for it).
