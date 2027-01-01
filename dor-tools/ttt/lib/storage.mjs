// One localStorage for every ttt page, kept on disk. Dormouse frames each page at an origin of its
// own and clears it for each new frame, so without this a pane's drafts and settings go with it.
// Each key is a file, renamed into place: panes writing different keys never clobber each other,
// and the same key is last writer wins, as near as separate processes get to one browser's tabs.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { registryDir } from "./registry.mjs";

export function storageDir() {
  return NodePath.join(NodePath.dirname(registryDir()), "storage");
}

const fileName = (key) => NodeCrypto.createHash("sha256").update(key).digest("hex");

function validChange(change) {
  return (
    typeof change?.key === "string" &&
    (typeof change.value === "string" || change.value === null) &&
    Number.isSafeInteger(change.seq)
  );
}

/** The user's saved page storage in `dir`, and how this run's pages read, write, and follow it. */
export async function openPageStorage(dir = storageDir()) {
  await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
  const run = NodeCrypto.randomUUID();
  // Each key's value as this run last wrote or reported it, so a change is reported once.
  const known = new Map();
  // Keys this run is still writing: what the watcher reads for them is not yet final.
  const pending = new Map();
  const keysByName = new Map();
  // A page's writes can arrive out of order; only its latest for a key counts.
  const latest = new Map();
  let writing = Promise.resolve();
  let temps = 0;

  async function readName(name) {
    try {
      const entry = JSON.parse(await NodeFSP.readFile(NodePath.join(dir, name), "utf8"));
      return typeof entry?.key === "string" && typeof entry.value === "string" ? entry : null;
    } catch {
      return null;
    }
  }

  async function store(key, value) {
    const file = NodePath.join(dir, fileName(key));
    if (value === null) return NodeFSP.rm(file, { force: true });
    const temp = NodePath.join(dir, `.${fileName(key)}.${process.pid}.${temps++}.tmp`);
    await NodeFSP.writeFile(temp, JSON.stringify({ key, value, run }), { mode: 0o600 });
    await NodeFSP.rename(temp, file);
  }

  return {
    /** Every saved key, for a page about to start. */
    async snapshot() {
      const saved = {};
      for (const name of await NodeFSP.readdir(dir)) {
        if (name.startsWith(".")) continue;
        const entry = await readName(name);
        if (!entry) continue;
        saved[entry.key] = entry.value;
        known.set(entry.key, entry.value);
        keysByName.set(name, entry.key);
      }
      return saved;
    },
    /** A page's `{ page, changes: [{ key, value | null, seq }] }`; false when it is malformed. */
    apply(body) {
      if (typeof body?.page !== "string" || !Array.isArray(body.changes)) return false;
      if (!body.changes.every(validChange)) return false;
      for (const { key, value, seq } of body.changes) {
        const id = `${body.page}\n${key}`;
        if ((latest.get(id) ?? -1) >= seq) continue;
        latest.set(id, seq);
        known.set(key, value);
        keysByName.set(fileName(key), key);
        pending.set(key, (pending.get(key) ?? 0) + 1);
        writing = writing
          .then(() => store(key, value))
          .catch(() => undefined)
          .finally(() => pending.set(key, pending.get(key) - 1));
      }
      return true;
    },
    /** Writes not yet on disk; resolves once they are. */
    settled: () => writing,
    /** Calls `onChange(key, value | null)` for each change another run makes. */
    watch(onChange) {
      const watcher = NodeFS.watch(dir, (_event, name) => {
        if (typeof name !== "string" || name.startsWith(".")) return;
        void readName(name).then((entry) => {
          const key = entry?.key ?? keysByName.get(name);
          if (key === undefined || pending.get(key) > 0 || entry?.run === run) return;
          const value = entry?.value ?? null;
          keysByName.set(name, key);
          if (known.has(key) ? known.get(key) === value : value === null) return;
          known.set(key, value);
          onChange(key, value);
        });
      });
      watcher.on("error", () => undefined);
      return () => watcher.close();
    },
  };
}

/**
 * The page's first script: it fills localStorage from `saved` before the app reads it, sends each
 * change to `base + "storage"`, and applies other panes' changes from `base + "events"`.
 */
export function storageScript(base, saved) {
  return `(() => {
  const base = ${JSON.stringify(base)};
  const store = window.localStorage;
  const proto = Storage.prototype;
  const { setItem, removeItem, clear } = proto;
  clear.call(store);
  for (const [key, value] of Object.entries(${JSON.stringify(saved)})) {
    try { setItem.call(store, key, value); } catch {}
  }
  const page = crypto.randomUUID();
  let seq = 0;
  // keepalive lets a write made while the pane closes finish, but browsers reject one that would
  // take the page's keepalive bodies in flight past 64 KiB, so a write sent past that goes without.
  const encoder = new TextEncoder();
  let inFlight = 0;
  const send = (changes) => {
    const body = JSON.stringify({ page, changes: changes.map(([key, value]) => ({ key, value, seq: seq++ })) });
    const size = encoder.encode(body).byteLength;
    const keepalive = inFlight + size <= 60000;
    if (keepalive) inFlight += size;
    fetch(base + "storage", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive })
      .catch(() => {})
      .finally(() => { if (keepalive) inFlight -= size; });
  };
  proto.setItem = function (key, value) {
    setItem.call(this, key, value);
    if (this === store) send([[String(key), String(value)]]);
  };
  proto.removeItem = function (key) {
    removeItem.call(this, key);
    if (this === store) send([[String(key), null]]);
  };
  proto.clear = function () {
    const keys = this === store ? Array.from({ length: store.length }, (_, i) => store.key(i)) : [];
    clear.call(this);
    if (keys.length) send(keys.map((key) => [key, null]));
  };
  new EventSource(base + "events").addEventListener("storage", (event) => {
    const { key, value } = JSON.parse(event.data);
    const oldValue = store.getItem(key);
    if (oldValue === value) return;
    try { value === null ? removeItem.call(store, key) : setItem.call(store, key, value); } catch { return; }
    window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue: value, storageArea: store, url: location.href }));
  });
  // Removing a frame fires pagehide but not beforeunload, where the app flushes its pending saves.
  let unloading = false;
  window.addEventListener("beforeunload", () => { unloading = true; });
  window.addEventListener("pagehide", () => {
    if (!unloading) window.dispatchEvent(new Event("beforeunload"));
  });
})();
`;
}
