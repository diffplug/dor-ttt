import { createBrowserHistory, type RouterHistory } from "@tanstack/react-router";

import { stripDorPrefix, type DorMode } from "./dorMode";

/**
 * A browser history whose router-facing paths omit the dor prefix, so every route and every
 * pathname check in the app works unchanged, while the address bar (which Dormouse saves and
 * reloads) keeps the prefix and its capability.
 */
export function createDorBrowserHistory(mode: DorMode): RouterHistory {
  return createBrowserHistory({
    createHref: (path) => `${mode.prefix}${path.startsWith("/") ? path : `/${path}`}`,
    parseLocation: () => {
      const href = `${stripDorPrefix(window.location.pathname, mode)}${window.location.search}${window.location.hash}`;
      return parseHref(href, window.history.state);
    },
  });
}

// Mirrors @tanstack/history's parseHref, which the router package does not re-export.
function parseHref(href: string, state: unknown) {
  const hashIndex = href.indexOf("#");
  const searchIndex = href.indexOf("?");
  const pathEnd =
    hashIndex > 0
      ? searchIndex > 0
        ? Math.min(hashIndex, searchIndex)
        : hashIndex
      : searchIndex > 0
        ? searchIndex
        : href.length;
  const key = (Math.random() + 1).toString(36).substring(7);
  return {
    href,
    pathname: href.substring(0, pathEnd),
    hash: hashIndex > -1 ? href.substring(hashIndex) : "",
    search:
      searchIndex > -1 ? href.slice(searchIndex, hashIndex === -1 ? undefined : hashIndex) : "",
    state: (state as { __TSR_index: number; key: string; __TSR_key: string } | null) ?? {
      __TSR_index: 0,
      key,
      __TSR_key: key,
    },
  };
}
