#!/usr/bin/env node
// Runs the approved build that matches the T3 Code you have running (see ../README.md).
// Its arguments are the build's own: `sidebar`, `chats`, or `pane [...]`.
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { ensureBuild, findBuilt } from "../lib/install.mjs";
import { parseReleases, pickRelease, runningT3 } from "../lib/releases.mjs";

async function waitForT3() {
  for (let announced = false; ; announced = true) {
    const running = await runningT3();
    if (running) return running;
    if (!announced) console.log("Waiting for T3 Code to start.");
    await new Promise((done) => setTimeout(done, 3_000));
  }
}

async function chooseFolder() {
  // A working copy of an upstream-v* branch, built by hand, for changing the patches.
  if (process.env.TTT_CHECKOUT) return path.resolve(process.env.TTT_CHECKOUT);

  const releases = parseReleases(
    JSON.parse(await fs.readFile(new URL("../releases.json", import.meta.url), "utf8")),
  );
  const { version: running } = await waitForT3();
  const release = pickRelease(releases, running);
  if (running !== release.version) {
    console.log(
      `T3 Code ${running ?? "(unknown version)"} is running, and dor-ttt has no build for it yet. ` +
        `Using ${release.version}, so some things may not work.`,
    );
  }
  try {
    return await ensureBuild(release);
  } catch (error) {
    const fallback = await findBuilt(releases);
    if (!fallback) throw error;
    console.error(`Could not build ${release.version}: ${error.message}`);
    console.log(`Using ${fallback.release.version}, which is already built.`);
    return fallback.folder;
  }
}

/**
 * `chats` answers a host's chat request now, so it never waits for T3 Code or builds: while T3 is
 * down, or no build for it exists yet, it answers that T3 Code's chats are unavailable.
 */
async function chatsFolder() {
  if (process.env.TTT_CHECKOUT) return path.resolve(process.env.TTT_CHECKOUT);
  const running = await runningT3();
  if (!running) return { unavailable: "T3 Code is not running" };
  const releases = parseReleases(
    JSON.parse(await fs.readFile(new URL("../releases.json", import.meta.url), "utf8")),
  );
  const release = pickRelease(releases, running.version);
  // Newest first, so from `release` on: never a build made for a newer T3 than the one running, and
  // only one that answers `chats`.
  const from = releases.slice(releases.indexOf(release));
  const built = await findBuilt(from, undefined, path.join("dor-tools", "ttt", "lib", "chats.mjs"));
  if (built) return built.folder;
  return {
    unavailable: (await findBuilt(from))
      ? `dor-ttt's build for T3 Code ${release.version} predates dor chat; update T3 Code`
      : `dor-ttt has not built T3 Code ${release.version} yet; open a ttt pane once to build it`,
  };
}

// The build's scripts are third-party code, so they never see the key that speaks for this pane.
const toolKey = process.env.DOR_TOOL_KEY;
delete process.env.DOR_TOOL_KEY;

try {
  const folder = process.argv[2] === "chats" ? await chatsFolder() : await chooseFolder();
  if (typeof folder !== "string") {
    const error = { code: "unavailable", message: folder.unavailable };
    process.stdout.write(`${JSON.stringify({ v: 1, error })}\n`);
  } else {
    const entry = path.join(folder, "dor-tools", "ttt", "bin", "ttt.mjs");
    await fs.access(entry);
    if (toolKey !== undefined) process.env.DOR_TOOL_KEY = toolKey;
    // In this process, so signals, the terminal, and the pid all belong to the Tool itself.
    await import(pathToFileURL(entry).href);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
