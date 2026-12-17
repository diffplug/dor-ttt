/**
 * Imported first by main.tsx. In dor mode, rewrites the page's own requests into the Tool's
 * capability prefix. Loads the browser starts itself (<img src>) reach T3 uncredentialed, so
 * only self-authenticating URLs, such as signed asset URLs, load that way.
 */
import { dorMode, rewriteDorUrl, type DorMode } from "./dorMode";

function install(mode: DorMode) {
  const rewrite = (raw: string): string => rewriteDorUrl(raw, window.location.href, mode) ?? raw;

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (input instanceof Request) {
      const next = rewrite(input.url);
      return nativeFetch(next === input.url ? input : new Request(next, input), init);
    }
    return nativeFetch(rewrite(input instanceof URL ? input.toString() : input), init);
  };

  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function open(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: [boolean?, string?, string?]
  ) {
    const next = rewrite(url instanceof URL ? url.toString() : url);
    return (nativeOpen as (...args: unknown[]) => void).call(this, method, next, ...rest);
  } as typeof XMLHttpRequest.prototype.open;

  const NativeWebSocket = window.WebSocket;
  class DorWebSocket extends NativeWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(rewrite(url instanceof URL ? url.toString() : url), protocols);
    }
  }
  window.WebSocket = DorWebSocket;

  if (typeof window.EventSource === "function") {
    const NativeEventSource = window.EventSource;
    class DorEventSource extends NativeEventSource {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(rewrite(url instanceof URL ? url.toString() : url), init);
      }
    }
    window.EventSource = DorEventSource;
  }
}

if (dorMode) install(dorMode);
