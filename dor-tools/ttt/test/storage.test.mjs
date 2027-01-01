import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeVM from "node:vm";

import { startServer } from "../lib/server.mjs";
import { openPageStorage, storageScript } from "../lib/storage.mjs";

const change = (key, value, seq, page = "p") => ({ page, changes: [{ key, value, seq }] });

/** The next change `storage` reports. */
function nextChange(storage) {
  return new Promise((resolve) => {
    const stop = storage.watch((key, value) => {
      stop();
      resolve({ key, value });
    });
  });
}

NodeTest.test("two runs share one store, each hearing only the other's changes", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "ttt-storage-"));
  try {
    const one = await openPageStorage(dir);
    const two = await openPageStorage(dir);
    NodeAssert.deepEqual(await one.snapshot(), {});

    const heardByTwo = nextChange(two);
    const heardByOne = nextChange(one);
    NodeAssert.equal(one.apply(change("t3code:composer-drafts:v1", "draft", 0)), true);
    await one.settled();
    NodeAssert.deepEqual(await heardByTwo, { key: "t3code:composer-drafts:v1", value: "draft" });
    NodeAssert.deepEqual(await two.snapshot(), { "t3code:composer-drafts:v1": "draft" });
    // The first change the writer hears is the other run's, never its own write coming back.
    two.apply(change("theme", "dark", 0, "q"));
    NodeAssert.deepEqual(await heardByOne, { key: "theme", value: "dark" });
    await two.settled();

    const removed = nextChange(one);
    two.apply(change("t3code:composer-drafts:v1", null, 1, "q"));
    await two.settled();
    NodeAssert.deepEqual(await removed, { key: "t3code:composer-drafts:v1", value: null });
    NodeAssert.deepEqual(await (await openPageStorage(dir)).snapshot(), { theme: "dark" });
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

NodeTest.test("a page's older write for a key never lands over its newer one", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "ttt-storage-"));
  try {
    const storage = await openPageStorage(dir);
    storage.apply(change("theme", "dark", 2));
    storage.apply(change("theme", "light", 1));
    storage.apply(change("layout", "wide", 0));
    await storage.settled();
    NodeAssert.deepEqual(await (await openPageStorage(dir)).snapshot(), {
      theme: "dark",
      layout: "wide",
    });
    NodeAssert.equal(
      storage.apply({ page: "p", changes: [{ key: "x", value: 1, seq: 3 }] }),
      false,
    );
    NodeAssert.equal(storage.apply({ changes: [] }), false);
    const files = await NodeFSP.readdir(dir);
    NodeAssert.equal(files.length, 2, "one file per key, no temp files left");
    NodeAssert.equal((await NodeFSP.stat(NodePath.join(dir, files[0]))).mode & 0o777, 0o600);
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

NodeTest.test("the server fills a page's storage first and saves what it changes", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "ttt-storage-"));
  const dist = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "ttt-dist-"));
  await NodeFSP.writeFile(
    NodePath.join(dist, "index.html"),
    "<!doctype html><html><head><script>read()</script></head></html>",
  );
  const storage = await openPageStorage(dir);
  storage.apply(change("theme", "dark", 0));
  await storage.settled();
  const tool = await startServer({
    kind: "thread",
    distDir: dist,
    t3: {
      current: async () => ({ origin: new URL("http://127.0.0.1:1"), token: "t" }),
      invalidate() {},
    },
    control: () => {},
    storage,
  });
  const at = (path) => `http://127.0.0.1:${tool.port}${tool.prefix}${path}`;
  try {
    const page = await (await fetch(at("/"))).text();
    NodeAssert.match(
      page,
      new RegExp(`<head><script src="${tool.prefix}/~ttt/storage.js"></script><script>read\\(\\)`),
    );
    const script = await fetch(at("/~ttt/storage.js"));
    NodeAssert.equal(script.headers.get("cache-control"), "no-store");
    NodeAssert.match(await script.text(), /"theme":"dark"/);

    const big = "x".repeat(200 * 1024);
    const saved = await fetch(at("/~ttt/storage"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(change("t3code:composer-drafts:v1", big, 1, "page")),
    });
    NodeAssert.equal(saved.status, 204, "a draft with pictures is larger than a control post");
    const bad = await fetch(at("/~ttt/storage"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ page: "page" }),
    });
    NodeAssert.equal(bad.status, 400);
    await storage.settled();
    NodeAssert.equal(
      (await (await openPageStorage(dir)).snapshot())["t3code:composer-drafts:v1"],
      big,
    );
  } finally {
    tool.close();
    await NodeFSP.rm(dir, { recursive: true, force: true });
    await NodeFSP.rm(dist, { recursive: true, force: true });
  }
});

/** The page script run against a stand-in browser: its storage, requests, and events. */
function runScript(saved) {
  class Storage {
    #items = new Map();
    get length() {
      return this.#items.size;
    }
    key(index) {
      return [...this.#items.keys()][index] ?? null;
    }
    getItem(key) {
      return this.#items.get(key) ?? null;
    }
    setItem(key, value) {
      this.#items.set(String(key), String(value));
    }
    removeItem(key) {
      this.#items.delete(String(key));
    }
    clear() {
      this.#items.clear();
    }
  }
  const localStorage = new Storage();
  localStorage.setItem("left-over", "from an earlier frame");
  const sessionStorage = new Storage();
  const sent = [];
  const listeners = {};
  const streams = [];
  const window = {
    localStorage,
    addEventListener: (type, listener) => (listeners[type] ??= []).push(listener),
    dispatchEvent: (event) => (listeners[event.type] ?? []).forEach((listener) => listener(event)),
  };
  class EventSource {
    constructor(url) {
      this.url = url;
      this.handlers = {};
      streams.push(this);
    }
    addEventListener(type, handler) {
      this.handlers[type] = handler;
    }
  }
  NodeVM.runInNewContext(storageScript("/cap/~ttt/", saved), {
    window,
    Storage,
    EventSource,
    Event: class {
      type = "";
      constructor(type) {
        this.type = type;
      }
    },
    StorageEvent: class {
      type = "";
      constructor(type, init) {
        Object.assign(this, init, { type });
      }
    },
    crypto: { randomUUID: () => "page-1" },
    location: { href: "http://127.0.0.1:9/cap/" },
    TextEncoder,
    fetch: (url, init) =>
      new Promise((resolve) => {
        sent.push({ url, ...JSON.parse(init.body), keepalive: init.keepalive, settle: resolve });
      }),
  });
  return { localStorage, sessionStorage, sent, listeners, window, stream: streams[0] };
}

NodeTest.test(
  "the page script restores storage, mirrors each change, and follows other panes",
  () => {
    const page = runScript({ theme: "dark" });
    NodeAssert.equal(page.localStorage.getItem("left-over"), null);
    NodeAssert.equal(page.localStorage.getItem("theme"), "dark");
    NodeAssert.deepEqual(page.sent, [], "restoring sends nothing");

    page.localStorage.setItem("draft", "hi");
    page.localStorage.removeItem("theme");
    page.sessionStorage.setItem("tab", "only here");
    page.localStorage.clear();
    NodeAssert.deepEqual(
      page.sent.map(({ url, page: id, changes, keepalive }) => ({ url, id, changes, keepalive })),
      [
        {
          url: "/cap/~ttt/storage",
          id: "page-1",
          changes: [{ key: "draft", value: "hi", seq: 0 }],
          keepalive: true,
        },
        {
          url: "/cap/~ttt/storage",
          id: "page-1",
          changes: [{ key: "theme", value: null, seq: 1 }],
          keepalive: true,
        },
        {
          url: "/cap/~ttt/storage",
          id: "page-1",
          changes: [{ key: "draft", value: null, seq: 2 }],
          keepalive: true,
        },
      ],
      "sessionStorage stays the tab's own",
    );

    NodeAssert.equal(page.stream.url, "/cap/~ttt/events");
    const heard = [];
    page.window.addEventListener("storage", (event) =>
      heard.push([event.key, event.oldValue, event.newValue]),
    );
    page.stream.handlers.storage({ data: JSON.stringify({ key: "theme", value: "light" }) });
    page.stream.handlers.storage({ data: JSON.stringify({ key: "theme", value: "light" }) });
    NodeAssert.equal(page.localStorage.getItem("theme"), "light");
    NodeAssert.deepEqual(heard, [["theme", null, "light"]], "one event per real change");
    NodeAssert.equal(page.sent.length, 3, "another pane's change is not sent back");

    let flushed = 0;
    page.window.addEventListener("beforeunload", () => flushed++);
    page.window.dispatchEvent({ type: "pagehide" });
    NodeAssert.equal(flushed, 1, "a removed frame still flushes the app's pending saves");
  },
);

NodeTest.test("keepalive goes only to writes that fit the page's 64 KiB in flight", async () => {
  const page = runScript({});
  const keepalive = () => page.sent.map((write) => write.keepalive);
  // 20,000 characters, but 40,000 bytes once encoded.
  page.localStorage.setItem("a", "é".repeat(20000));
  page.localStorage.setItem("b", "é".repeat(20000));
  NodeAssert.deepEqual(keepalive(), [true, false], "the second would pass 64 KiB in bytes");
  page.sent[0].settle();
  await new Promise(setImmediate);
  page.localStorage.setItem("c", "é".repeat(20000));
  NodeAssert.deepEqual(keepalive(), [true, false, true], "a finished write frees its share");
});
