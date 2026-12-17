/**
 * A page served by `dor-tools/ttt` lives under `/__ttt/<kind>/<cap>`. Its server lends T3's
 * credential only to requests under that per-run capability, so the app's own requests are
 * rewritten into it (installDorNetwork) and the router never sees it (createDorBrowserHistory).
 */

export type DorModeKind = "sidebar" | "thread";

export interface DorMode {
  readonly kind: DorModeKind;
  readonly cap: string;
  /** `/__ttt/<kind>/<cap>`, with no trailing slash. */
  readonly prefix: string;
}

const PREFIX_PATTERN = /^\/__ttt\/(sidebar|thread)\/([A-Za-z0-9_-]{16,128})(?=\/|$)/;

function parseDorMode(pathname: string): DorMode | null {
  const match = PREFIX_PATTERN.exec(pathname);
  if (!match) return null;
  const kind = match[1] as DorModeKind;
  const cap = match[2]!;
  return { kind, cap, prefix: `/__ttt/${kind}/${cap}` };
}

export const dorMode: DorMode | null =
  typeof window === "undefined" ? null : parseDorMode(window.location.pathname);

export const isDorSidebar = dorMode?.kind === "sidebar";
export const isDorThread = dorMode?.kind === "thread";

/** The app path the router should see for a page path, prefix removed. */
export function stripDorPrefix(pathname: string, mode: DorMode): string {
  if (!pathname.startsWith(mode.prefix)) return pathname;
  const rest = pathname.slice(mode.prefix.length);
  return rest.length === 0 ? "/" : rest;
}

/** A path the Tool's own server answers, never forwarded to T3. */
export function dorControlUrl(path: string): string {
  if (!dorMode) throw new Error("Not running as a Dor Tool.");
  return `${dorMode.prefix}/~ttt/${path}`;
}

/**
 * Rewrites a same-origin URL so the Tool's server lends it T3's credential. URLs already under
 * the prefix, and URLs on other origins, are returned unchanged.
 */
export function rewriteDorUrl(raw: string, base: string, mode: DorMode): string | null {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  const page = new URL(base);
  const sameHost = url.host === page.host;
  const httpLike = url.protocol === "http:" || url.protocol === "https:";
  const wsLike = url.protocol === "ws:" || url.protocol === "wss:";
  if (!sameHost || !(httpLike || wsLike)) return null;
  if (url.pathname.startsWith("/__ttt/")) return null;
  url.pathname = `${mode.prefix}/~${url.pathname}`;
  return url.toString();
}
