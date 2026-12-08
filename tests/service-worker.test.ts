import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "../next.config";

// Runs public/sw.js against stand-ins for the browser's cache and network, to check that it
// never stores pages, leaves everything but page loads alone, and shows the offline page only
// when there is no connection.

const ORIGIN = "https://caliber.test";
const workerSource = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const offlineHtml = readFileSync(new URL("../public/offline.html", import.meta.url), "utf8");

type Network = (url: string) => Promise<Response>;
type Handler = (event: Record<string, unknown>) => void;

const online: Network = async (url) =>
  url === `${ORIGIN}/offline.html` ? new Response(offlineHtml, { headers: { "content-type": "text/html" } }) : new Response(`live ${url}`);
const offline: Network = async () => { throw new TypeError("Failed to fetch"); };

function startWorker(start: Network = online) {
  let network = start;
  const requested: string[] = [];
  const handlers = new Map<string, Handler>();
  const stores = new Map<string, Map<string, Response>>();
  const preload = { enabled: false };
  const abs = (input: unknown) => new URL(typeof input === "string" ? input : (input as { url: string }).url, ORIGIN).href;
  const fetchStub = (input: unknown) => { requested.push(abs(input)); return network(abs(input)); };
  const caches = {
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        add: async (req: unknown) => {
          const res = await fetchStub(req);
          if (!res.ok) throw new TypeError("not saved: bad status");
          store.set(abs(req), res);
        },
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (req: unknown) => {
      for (const store of stores.values()) {
        const hit = store.get(abs(req));
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };
  class WorkerRequest extends Request {
    constructor(input: string, init?: RequestInit) { super(new URL(input, ORIGIN), init); }
  }
  const self = {
    addEventListener: (type: string, f: Handler) => handlers.set(type, f),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    registration: { navigationPreload: { enable: async () => { preload.enabled = true; } } },
  };
  runInNewContext(workerSource, { self, caches, fetch: fetchStub, Request: WorkerRequest, Response, URL });

  const lifecycle = async (type: "install" | "activate") => {
    let done: unknown;
    handlers.get(type)!({ waitUntil: (p: unknown) => { done = p; } });
    await done;
  };
  /** The worker's answer, or undefined when it leaves the request to the browser. */
  const request = (mode: string, path: string, preloadResponse: Promise<Response | undefined> = Promise.resolve(undefined)) => {
    let answer: Promise<Response> | undefined;
    handlers.get("fetch")!({
      request: { mode, url: `${ORIGIN}${path}`, method: "GET" },
      preloadResponse,
      respondWith: (p: Promise<Response>) => { answer = p; },
    });
    return answer;
  };
  return { stores, preload, requested, lifecycle, request, goOffline: () => { network = offline; } };
}

describe("service worker", () => {
  it("saves only the offline page when it installs", async () => {
    const w = startWorker();
    await w.lifecycle("install");
    expect([...w.stores.keys()]).toEqual(["caliber-offline-1"]);
    expect([...w.stores.get("caliber-offline-1")!.keys()]).toEqual([`${ORIGIN}/offline.html`]);
  });

  it("clears old copies of the offline page, and nothing else, when it starts", async () => {
    const w = startWorker();
    await w.lifecycle("install");
    w.stores.set("caliber-offline-0", new Map());
    w.stores.set("something-else", new Map());
    await w.lifecycle("activate");
    expect([...w.stores.keys()].sort()).toEqual(["caliber-offline-1", "something-else"]);
    expect(w.preload.enabled).toBe(true);
  });

  it("leaves everything except page loads to the browser", () => {
    const w = startWorker();
    for (const mode of ["cors", "no-cors", "same-origin"]) expect(w.request(mode, "/dashboard?_rsc=1")).toBeUndefined();
    expect(w.requested).toEqual([]);
  });

  it("loads pages from the network every time", async () => {
    const w = startWorker();
    await w.lifecycle("install");
    const res = await w.request("navigate", "/dashboard?store=1");
    expect(await res!.text()).toBe(`live ${ORIGIN}/dashboard?store=1`);
  });

  it("uses the request the browser already started, without asking twice", async () => {
    const w = startWorker();
    const res = await w.request("navigate", "/dashboard", Promise.resolve(new Response("preloaded")));
    expect(await res!.text()).toBe("preloaded");
    expect(w.requested).toEqual([]);
  });

  it("passes server errors through instead of hiding them", async () => {
    const w = startWorker(async () => new Response("server error", { status: 500 }));
    const res = await w.request("navigate", "/dashboard");
    expect(res!.status).toBe(500);
  });

  it("shows the offline page when there is no connection", async () => {
    const w = startWorker();
    await w.lifecycle("install");
    w.goOffline();
    const res = await w.request("navigate", "/dashboard/tickets", Promise.reject(new TypeError("Failed to fetch")));
    expect(res!.status).toBe(200);
    expect(await res!.text()).toContain("No internet connection");
  });

  it("falls back to the browser's own error page if the offline page was never saved", async () => {
    const w = startWorker(offline);
    const res = await w.request("navigate", "/dashboard");
    expect(res!.type).toBe("error");
  });
});

describe("offline page", () => {
  it("needs nothing from the network to show", () => {
    expect(offlineHtml).not.toMatch(/\s(src|href)=|url\(|@import/i);
    expect(offlineHtml).toContain('id="retry"');
  });

  it("is allowed by the site's security policy, as is the worker", () => {
    expect(contentSecurityPolicy).toContain("worker-src 'self'");
    expect(contentSecurityPolicy).toContain("script-src 'self' 'unsafe-inline'");
  });
});
