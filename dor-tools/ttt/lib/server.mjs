// One Tool's loopback server: the built web app, and the app's requests forwarded to T3.
// Only a request under the run's capability prefix gets the T3 credential; anything else reaches
// T3 as it would directly, without one. Host must be loopback and Origin absent or our own
// (Dormouse's iframe proxy sends our own), against DNS rebinding and cross-site requests.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodePath from "node:path";

import { storageScript } from "./storage.mjs";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

// RFC 7230 hop-by-hop headers, plus what this proxy owns.
const DROPPED_REQUEST_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "origin",
  "referer",
  "cookie",
  "authorization",
]);
const DROPPED_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "set-cookie",
  "x-frame-options",
  "content-security-policy",
]);

export function newCapability() {
  return NodeCrypto.randomBytes(24).toString("base64url");
}

function sameSecret(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && NodeCrypto.timingSafeEqual(left, right);
}

// A page's storage holds its drafts, pictures included, so it may be far larger than a control post.
const STORAGE_BODY_LIMIT = 32 * 1024 * 1024;

/**
 * `control(name, body, res)` answers the page's posts to `<prefix>/~ttt/<name>`. With `storage`
 * (`openPageStorage`), every page starts from, and saves its localStorage to, that one store.
 */
export async function startServer({ kind, distDir, t3, control, storage = null }) {
  const cap = newCapability();
  const prefix = `/__ttt/${kind}/${cap}`;
  const sseClients = new Set();
  let port = 0;
  let lastInvalidate = 0;

  const allowedHosts = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = () => new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);

  function guard(req) {
    if (!allowedHosts().has(String(req.headers.host ?? "").toLowerCase())) return "host";
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedOrigins().has(String(origin).toLowerCase()))
      return "origin";
    return null;
  }

  /** Splits a request path into its credential and the path T3 or the app sees. */
  function classify(rawPath) {
    const url = new URL(rawPath, "http://ttt.invalid");
    const path = url.pathname;
    const underPrefix = path === prefix || path.startsWith(`${prefix}/`);
    if (!underPrefix) {
      const otherTtt = path.startsWith("/__ttt/");
      return { kind: otherTtt ? "refused" : "plain", path, search: url.search };
    }
    // The capability compares in constant time even though it arrived in the path.
    const presented = path.slice(`/__ttt/${kind}/`.length).split("/")[0] ?? "";
    if (!sameSecret(presented, cap)) return { kind: "refused", path, search: url.search };
    const rest = path.slice(prefix.length) || "/";
    if (rest.startsWith("/~ttt/"))
      return { kind: "control", path: rest.slice(6), search: url.search };
    if (rest.startsWith("/~/"))
      return { kind: "upstream", path: rest.slice(2), search: url.search };
    return { kind: "page", path: rest, search: url.search };
  }

  async function distFile(path) {
    let decoded;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return null;
    }
    const file = NodePath.normalize(NodePath.join(distDir, decoded));
    if (!file.startsWith(distDir + NodePath.sep)) return null;
    try {
      const info = await NodeFSP.stat(file);
      return info.isFile() ? file : null;
    } catch {
      return null;
    }
  }

  function sendFile(res, file, method) {
    const type = MIME[NodePath.extname(file).toLowerCase()] ?? "application/octet-stream";
    const immutable = file.includes(`${NodePath.sep}assets${NodePath.sep}`);
    res.writeHead(200, {
      "content-type": type,
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      "x-content-type-options": "nosniff",
    });
    if (method === "HEAD") return res.end();
    NodeFS.createReadStream(file).pipe(res);
  }

  /** The app's page, with the storage script ahead of the app's own, which read localStorage. */
  async function sendIndex(res, file, method) {
    const html = await NodeFSP.readFile(file, "utf8");
    const tag = `<script src="${prefix}/~ttt/storage.js"></script>`;
    const head = html.match(/<head[^>]*>/i);
    const page = head ? html.replace(head[0], `${head[0]}${tag}`) : `${tag}${html}`;
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
    });
    res.end(method === "HEAD" ? undefined : page);
  }

  function sendText(res, status, text) {
    res.writeHead(status, {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(text);
  }

  function upstreamHeaders(req, origin, token) {
    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (!DROPPED_REQUEST_HEADERS.has(name)) headers[name] = value;
    }
    headers.host = origin.host;
    if (req.headers.origin !== undefined) headers.origin = origin.origin;
    if (token) headers.authorization = `Bearer ${token}`;
    return headers;
  }

  async function upstreamTarget(credentialed) {
    if (credentialed) {
      const session = await t3.current();
      return { origin: session.origin, token: session.token };
    }
    const session = await t3.current().catch(() => null);
    if (!session) throw new Error("T3 Code is not running.");
    return { origin: session.origin, token: null };
  }

  function noteUnauthorized(status, credentialed) {
    // The server may have restarted, revoking every session. Issue at most one new one a minute.
    if (status === 401 && credentialed && Date.now() - lastInvalidate > 60_000) {
      lastInvalidate = Date.now();
      t3.invalidate();
    }
  }

  async function proxy(req, res, path, search, credentialed) {
    let target;
    try {
      target = await upstreamTarget(credentialed);
    } catch (error) {
      return sendText(res, 502, error.message);
    }
    const client = target.origin.protocol === "https:" ? NodeHttps : NodeHttp;
    const upstream = client.request(
      {
        protocol: target.origin.protocol,
        hostname: target.origin.hostname,
        port: target.origin.port,
        method: req.method,
        path: `${path}${search}`,
        headers: upstreamHeaders(req, target.origin, target.token),
      },
      (upstreamRes) => {
        noteUnauthorized(upstreamRes.statusCode, credentialed);
        const headers = {};
        for (const [name, value] of Object.entries(upstreamRes.headers)) {
          if (!DROPPED_RESPONSE_HEADERS.has(name)) headers[name] = value;
        }
        res.writeHead(upstreamRes.statusCode ?? 502, headers);
        upstreamRes.pipe(res);
      },
    );
    upstream.on("error", (error) => {
      if (!res.headersSent) sendText(res, 502, `T3 Code did not answer: ${error.message}`);
      else res.destroy();
    });
    req.pipe(upstream);
  }

  async function readJson(req, limit = 64 * 1024) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new Error("Body too large.");
      chunks.push(chunk);
    }
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
  }

  async function handle(req, res) {
    const refusal = guard(req);
    if (refusal) return sendText(res, 403, `Refused (${refusal}).`);
    const route = classify(req.url ?? "/");
    switch (route.kind) {
      case "refused":
        return sendText(res, 403, "This page belongs to an earlier run. Reopen the Tool.");
      case "control": {
        if (route.path === "events" && req.method === "GET") {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
            connection: "keep-alive",
          });
          res.write(": ttt\n\n");
          sseClients.add(res);
          req.on("close", () => sseClients.delete(res));
          return;
        }
        if (storage && route.path === "storage.js" && req.method === "GET") {
          const script = storageScript(`${prefix}/~ttt/`, await storage.snapshot());
          res.writeHead(200, {
            "content-type": "text/javascript; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          });
          return res.end(script);
        }
        if (req.method !== "POST") return sendText(res, 405, "POST only.");
        // A JSON body from a page means a CORS preflight for any foreign caller, on top of the guard.
        if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
          return sendText(res, 415, "JSON only.");
        }
        const saving = storage !== null && route.path === "storage";
        let body;
        try {
          body = await readJson(req, saving ? STORAGE_BODY_LIMIT : undefined);
        } catch (error) {
          return sendText(res, 400, error.message);
        }
        if (saving) {
          if (!storage.apply(body)) return sendText(res, 400, "Not a storage change.");
          res.writeHead(204);
          return res.end();
        }
        try {
          await control(route.path, body, res);
        } catch (error) {
          if (!res.headersSent) sendText(res, 500, error.message);
        }
        if (!res.headersSent) {
          res.writeHead(204);
          res.end();
        }
        return;
      }
      case "upstream": {
        const file =
          req.method === "GET" || req.method === "HEAD" ? await distFile(route.path) : null;
        if (file) return sendFile(res, file, req.method);
        return proxy(req, res, route.path, route.search, true);
      }
      case "page": {
        const file = await distFile(route.path);
        if (file && route.path !== "/index.html") return sendFile(res, file, req.method);
        const index = await distFile("/index.html");
        if (!index) return sendText(res, 500, `The web app is not built: ${distDir}`);
        if (!storage) return sendFile(res, index, req.method);
        return sendIndex(res, index, req.method);
      }
      case "plain": {
        const file =
          req.method === "GET" || req.method === "HEAD" ? await distFile(route.path) : null;
        if (file) return sendFile(res, file, req.method);
        // Signed asset URLs the app puts in <img src> authenticate themselves.
        if (route.path.startsWith("/api/")) return proxy(req, res, route.path, route.search, false);
        return sendText(res, 404, "Not found.");
      }
    }
  }

  async function handleUpgrade(req, socket, head) {
    const refuse = (status) => {
      socket.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    if (guard(req)) return refuse(403);
    const route = classify(req.url ?? "/");
    if (route.kind !== "upstream") return refuse(403);
    const credentialed = true;
    let target;
    try {
      target = await upstreamTarget(credentialed);
    } catch {
      return refuse(502);
    }
    const headers = upstreamHeaders(req, target.origin, target.token);
    headers.connection = "Upgrade";
    headers.upgrade = req.headers.upgrade;
    const client = target.origin.protocol === "https:" ? NodeHttps : NodeHttp;
    const upstream = client.request({
      protocol: target.origin.protocol,
      hostname: target.origin.hostname,
      port: target.origin.port,
      method: "GET",
      path: `${route.path}${route.search}`,
      headers,
    });
    upstream.on("upgrade", (upstreamRes, upstreamSocket, upstreamHead) => {
      const lines = [`HTTP/1.1 ${upstreamRes.statusCode} ${upstreamRes.statusMessage}`];
      for (let i = 0; i < upstreamRes.rawHeaders.length; i += 2) {
        const name = upstreamRes.rawHeaders[i];
        if (name.toLowerCase() === "set-cookie") continue;
        lines.push(`${name}: ${upstreamRes.rawHeaders[i + 1]}`);
      }
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (upstreamHead?.length) socket.write(upstreamHead);
      if (head?.length) upstreamSocket.write(head);
      upstreamSocket.pipe(socket).pipe(upstreamSocket);
      const close = () => {
        socket.destroy();
        upstreamSocket.destroy();
      };
      socket.on("error", close);
      upstreamSocket.on("error", close);
      socket.on("close", close);
      upstreamSocket.on("close", close);
    });
    upstream.on("response", (upstreamRes) => {
      noteUnauthorized(upstreamRes.statusCode, credentialed);
      refuse(upstreamRes.statusCode ?? 502);
      upstreamRes.resume();
    });
    upstream.on("error", () => refuse(502));
    upstream.end();
  }

  const server = NodeHttp.createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (!res.headersSent) sendText(res, 500, error.message);
      else res.destroy();
    });
  });
  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    handleUpgrade(req, socket, head).catch(() => socket.destroy());
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  port = server.address().port;

  // Keeps event streams open through idle proxies.
  const heartbeat = setInterval(() => {
    for (const client of sseClients) client.write(": ping\n\n");
  }, 25_000);
  heartbeat.unref();

  const broadcast = (event, data) => {
    const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) client.write(message);
    return sseClients.size;
  };
  const unwatch = storage?.watch((key, value) => broadcast("storage", { key, value })) ?? null;

  return {
    port,
    cap,
    prefix,
    /** Sends an event to every page of this run. */
    broadcast,
    close() {
      clearInterval(heartbeat);
      unwatch?.();
      for (const client of sseClients) client.end();
      server.closeAllConnections?.();
      server.close();
    },
  };
}
