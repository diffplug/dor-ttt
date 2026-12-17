import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

import { startServer } from "../lib/server.mjs";

let upstream;
let upstreamOrigin;
let tool;
const controls = [];

NodeTest.before(async () => {
  upstream = NodeHttp.createServer((req, res) => {
    res.writeHead(200, {
      "content-type": "application/json",
      "set-cookie": "leak=1",
      "x-frame-options": "DENY",
    });
    res.end(
      JSON.stringify({
        path: req.url,
        authorization: req.headers.authorization ?? null,
        host: req.headers.host,
        origin: req.headers.origin ?? null,
        cookie: req.headers.cookie ?? null,
      }),
    );
  });
  upstream.on("upgrade", (req, socket) => {
    socket.end(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        `X-Auth: ${req.headers.authorization ?? "none"}\r\nX-Path: ${req.url}\r\n\r\n`,
    );
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  upstreamOrigin = new URL(`http://127.0.0.1:${upstream.address().port}`);

  const dist = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "ttt-dist-"));
  await NodeFSP.mkdir(NodePath.join(dist, "assets"));
  await NodeFSP.writeFile(NodePath.join(dist, "index.html"), "<!doctype html><title>app</title>");
  await NodeFSP.writeFile(NodePath.join(dist, "assets", "app.js"), "console.log(1)");

  tool = await startServer({
    kind: "thread",
    distDir: dist,
    t3: {
      current: async () => ({ origin: upstreamOrigin, token: "secret-token" }),
      invalidate() {},
    },
    control: (name, body) => {
      controls.push({ name, body });
    },
  });
});

NodeTest.after(() => {
  tool.close();
  upstream.close();
});

function request(path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = NodeHttp.request(
      {
        hostname: "127.0.0.1",
        port: tool.port,
        path,
        method,
        headers: { host: `127.0.0.1:${tool.port}`, ...headers },
      },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

NodeTest.test("lends the credential only under the run's capability", async () => {
  const credentialed = await request(`${tool.prefix}/~/api/thing?x=1`);
  NodeAssert.equal(credentialed.status, 200);
  const seen = JSON.parse(credentialed.text);
  NodeAssert.equal(seen.path, "/api/thing?x=1");
  NodeAssert.equal(seen.authorization, "Bearer secret-token");
  NodeAssert.equal(seen.host, upstreamOrigin.host);

  const plain = JSON.parse((await request("/api/thing")).text);
  NodeAssert.equal(plain.authorization, null);

  const wrongCap = await request(`/__ttt/thread/${"A".repeat(32)}/~/api/thing`);
  NodeAssert.equal(wrongCap.status, 403);
});

NodeTest.test("never passes cookies or framing refusals through", async () => {
  const res = await request(`${tool.prefix}/~/api/thing`, {
    headers: { cookie: "t3_session=abc", authorization: "Bearer forged" },
  });
  const seen = JSON.parse(res.text);
  NodeAssert.equal(seen.cookie, null);
  NodeAssert.equal(seen.authorization, "Bearer secret-token");
  NodeAssert.equal(res.headers["set-cookie"], undefined);
  NodeAssert.equal(res.headers["x-frame-options"], undefined);
});

NodeTest.test("refuses a foreign Host or Origin", async () => {
  const rebound = await request(`${tool.prefix}/~/api/thing`, {
    headers: { host: `evil.example:${tool.port}` },
  });
  NodeAssert.equal(rebound.status, 403);
  const foreign = await request(`${tool.prefix}/~/api/thing`, {
    headers: { origin: "http://evil.example" },
  });
  NodeAssert.equal(foreign.status, 403);
  const own = JSON.parse(
    (
      await request(`${tool.prefix}/~/api/thing`, {
        headers: { origin: `http://127.0.0.1:${tool.port}` },
      })
    ).text,
  );
  NodeAssert.equal(own.origin, upstreamOrigin.origin);
});

NodeTest.test(
  "serves the app for any page path and static files without the capability",
  async () => {
    const page = await request(`${tool.prefix}/env/thread`);
    NodeAssert.equal(page.status, 200);
    NodeAssert.match(page.text, /<title>app<\/title>/);
    const asset = await request("/assets/app.js");
    NodeAssert.equal(asset.status, 200);
    NodeAssert.match(asset.headers["content-type"], /javascript/);
    const escape = await request("/assets/..%2f..%2fetc%2fpasswd");
    NodeAssert.equal(escape.status, 404);
    NodeAssert.equal((await request("/")).status, 404);
  },
);

NodeTest.test("takes JSON control posts only", async () => {
  const ok = await request(`${tool.prefix}/~ttt/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "/a" }),
  });
  NodeAssert.equal(ok.status, 204);
  NodeAssert.deepEqual(controls.at(-1), { name: "state", body: { path: "/a" } });
  const form = await request(`${tool.prefix}/~ttt/state`, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: "{}",
  });
  NodeAssert.equal(form.status, 415);
});

function upgrade(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const socket = NodeNet.connect(tool.port, "127.0.0.1", () => {
      const lines = [
        `GET ${path} HTTP/1.1`,
        `Host: 127.0.0.1:${tool.port}`,
        "Connection: Upgrade",
        "Upgrade: websocket",
        "Sec-WebSocket-Version: 13",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
      ];
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    });
    let text = "";
    socket.on("data", (chunk) => (text += chunk));
    socket.on("close", () => resolve(text));
    socket.on("error", reject);
  });
}

NodeTest.test(
  "forwards WebSocket upgrades with the credential, only under the capability",
  async () => {
    const ok = await upgrade(`${tool.prefix}/~/ws?x=1`);
    NodeAssert.match(ok, /^HTTP\/1\.1 101/);
    NodeAssert.match(ok, /X-Auth: Bearer secret-token/);
    NodeAssert.match(ok, /X-Path: \/ws\?x=1/);
    NodeAssert.match(await upgrade("/ws"), /^HTTP\/1\.1 403/);
    NodeAssert.match(
      await upgrade(`${tool.prefix}/~/ws`, { Origin: "http://evil.example" }),
      /^HTTP\/1\.1 403/,
    );
  },
);
