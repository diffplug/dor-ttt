// Talking to Dormouse: OSC 367 announcements (dor-tools/PROTOCOL.md), OSC 9 alerts, and the
// `dor` CLI. A Tool writes its messages to its controlling terminal, never to stdout.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";

// Taken out of the environment at import, so no child of this Tool inherits the run's key.
const toolKey = process.env.DOR_TOOL_KEY ?? null;
delete process.env.DOR_TOOL_KEY;

const KEY_PATTERN = /^[A-Za-z0-9_-]{22}$/;

function writeTerminal(text) {
  let fd;
  try {
    // oxlint-disable-next-line t3code/no-global-process-runtime -- a plain Node Tool, outside Effect
    fd = NodeFS.openSync(NodeOS.platform() === "win32" ? "\\\\.\\CONOUT$" : "/dev/tty", "r+");
    NodeFS.writeSync(fd, text);
  } catch {
    // No controlling terminal: not running in a host.
  } finally {
    if (fd !== undefined) NodeFS.closeSync(fd);
  }
}

// JSON escapes C0; C1 and DEL could end the sequence early, so escape them too.
function encodeJson(value) {
  return JSON.stringify(value).replace(
    /[\u007f-\u009f]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

export function tellHost(verb, payload) {
  if (!toolKey || !KEY_PATTERN.test(toolKey)) return false;
  writeTerminal(`\u001b]367;${verb};${encodeJson({ v: 1, ...payload })};${toolKey}\u001b\\`);
  return true;
}

export function announceServe({ port, path, dehydrate = true }) {
  return tellHost("serve", { port, path, dehydrate });
}

export function announceDehydrate() {
  return tellHost("dehydrate", {});
}

// The ids a `state` report's `chat` carries; any other thread is reported as none.
const CHAT_ID = /^[\w.:-]{1,256}$/;

/**
 * Tells the host what this pane holds: `dirty` while its composer has a prompt not yet sent, and
 * the T3 thread it shows, so `dor` counts the pane as showing that chat.
 */
export function reportState({ dirty, threadId }) {
  const shown = typeof threadId === "string" && CHAT_ID.test(threadId);
  return tellHost("state", { dirty, ...(shown ? { chat: { owner: "t3", id: threadId } } : {}) });
}

/** Raises an alert on this Tool's pane, as any terminal program can. */
export function notify(message) {
  const clean = String(message)
    .replace(/[\u0000-\u001f\u007f-\u009f;]/g, " ")
    .slice(0, 200);
  if (clean.trim()) writeTerminal(`\u001b]9;${clean}\u001b\\`);
}

export const surfaceId = process.env.DORMOUSE_SURFACE_ID ?? null;
export const inDormouse = Boolean(process.env.DORMOUSE_CONTROL_SOCKET && surfaceId);

/** Runs `dor` with --json and parses its one JSON object, success or failure alike. */
export function dor(args, { timeoutMs = 20_000 } = {}) {
  const bin = process.env.TTT_DOR_BIN || "dor";
  // After `--`, everything is the command's own argument list.
  const separator = args.indexOf("--");
  const argv =
    separator === -1
      ? [...args, "--json"]
      : [...args.slice(0, separator), "--json", ...args.slice(separator)];
  return new Promise((resolve) => {
    NodeChildProcess.execFile(bin, argv, { timeout: timeoutMs }, (error, stdout, stderr) => {
      let json = null;
      try {
        json = JSON.parse(stdout);
      } catch {
        // dor prints one JSON object even on failure; anything else is a launch failure.
      }
      resolve({ ok: !error, json, stderr: String(stderr ?? "").trim(), error });
    });
  });
}
