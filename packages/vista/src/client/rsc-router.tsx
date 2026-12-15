/**
 * Vista RSC Client Router
 *
 * Holds the current Flight response as React state and swaps it on
 * navigation by fetching a new Flight stream from /rsc{pathname}.
 *
 * Navigation is wrapped in React.startTransition so React can
 * show the old UI while the new Flight payload loads (matching
 * Next.js App Router behavior).
 */

'use client';

import * as React from 'react';

import { DefaultErrorFallback, isServerRenderError } from '../components/error-boundary';
import { HYDRATE_DOCUMENT_FLAG, SSR_ERROR_FLAG } from '../constants';
import { SERVER_ACTION_COMPLETE_EVENT, type ServerActionRevalidation } from './action-revalidation';

/**
 * A thenable that React.use() can consume.
 * React 19 defines this internally but doesn't export it from @types/react,
 * so we provide a compatible definition here.
 */
type Thenable<T> = Promise<T> & {
  status?: 'pending' | 'fulfilled' | 'rejected';
  value?: T;
  reason?: unknown;
};

// Re-use the createFromFetch from the webpack Flight client.
// At runtime, this module is bundled by webpack and available
// in the client bundle.  We import it lazily so the module is
// only required in an RSC-enabled build.
type CreateFromFetch = (
  fetchPromise: Promise<Response>,
  options?: { callServer?: (id: string, args: unknown[]) => unknown }
) => Thenable<React.ReactNode>;

let _createFromFetch: CreateFromFetch | null = null;

function getCreateFromFetch(): CreateFromFetch {
  if (!_createFromFetch) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    _createFromFetch = require('react-server-dom-webpack/client')
      .createFromFetch as CreateFromFetch;
  }
  return _createFromFetch;
}

// ---------------------------------------------------------------------------
// Navigation context (shared between RSCRouter, Link, and navigation hooks)
// ---------------------------------------------------------------------------

export interface RSCNavigationState {
  pathname: string;
  searchParams: URLSearchParams;
  /** Push a new Flight navigation */
  push: (url: string, options?: NavigationOptions) => void;
  /** Replace the current entry */
  replace: (url: string, options?: NavigationOptions) => void;
  back: () => void;
  forward: () => void;
  /** Pre-fetch the Flight stream for a URL */
  prefetch: (url: string) => void;
  /** Re-fetch the current page from the server */
  refresh: () => void;
  /** Whether a navigation is in progress (inside startTransition) */
  isPending: boolean;
}

export interface NavigationOptions {
  scroll?: boolean;
}

declare global {
  interface Window {
    __VISTA_RUNTIME_TRACE__?: {
      events: Array<{
        type: string;
        detail: Record<string, unknown>;
        at: number;
      }>;
      lastEvent: {
        type: string;
        detail: Record<string, unknown>;
        at: number;
      } | null;
      pushEvent: (type: string, detail?: Record<string, unknown>) => {
        type: string;
        detail: Record<string, unknown>;
        at: number;
      };
    };
    __VISTA_RSC_ROUTER__?: RSCNavigationState & {
      resume: (url: string) => void;
      getState: () => {
        pathname: string;
        search: string;
        isPending: boolean;
      };
    };
  }
}

function ensureRuntimeTraceStore() {
  if (typeof window === 'undefined') {
    return null;
  }

  const existing = window.__VISTA_RUNTIME_TRACE__;
  if (existing && typeof existing.pushEvent === 'function' && Array.isArray(existing.events)) {
    return existing;
  }

  const store = {
    events: [] as Array<{
      type: string;
      detail: Record<string, unknown>;
      at: number;
    }>,
    lastEvent: null as {
      type: string;
      detail: Record<string, unknown>;
      at: number;
    } | null,
    pushEvent(type: string, detail: Record<string, unknown> = {}) {
      const entry = {
        type,
        detail,
        at: Date.now(),
      };
      store.events.push(entry);
      if (store.events.length > 60) {
        store.events.shift();
      }
      store.lastEvent = entry;
      return entry;
    },
  };

  window.__VISTA_RUNTIME_TRACE__ = store;
  return store;
}

function recordRuntimeTrace(type: string, detail: Record<string, unknown> = {}) {
  return ensureRuntimeTraceStore()?.pushEvent(type, detail) ?? null;
}

function dispatchRuntimeEvent(type: string, detail: Record<string, unknown> = {}) {
  if (typeof document === 'undefined') {
    return;
  }

  document.dispatchEvent(new CustomEvent(type, { detail }));
}

export const RSCRouterContext = React.createContext<RSCNavigationState | null>(null);

/** @internal Test-only access to the Flight cache helpers. */
export const __flightCacheForTests = {
  fetch: (pathname: string, search: string, options?: { hardFallback?: boolean }) =>
    fetchFlight(pathname, search, options),
  prefetch: (pathname: string, search: string) => prefetchFlight(pathname, search),
  navigate: (pathname: string, search: string) => resolveNavigation(pathname, search),
  has: (pathname: string, search: string) => flightCache.has(cacheKey(pathname, search)),
  entry: (pathname: string, search: string) => flightCache.get(cacheKey(pathname, search)),
  clear: () => clearFlightCache(),
  markNavigation: (pathname: string, search: string) => markNavigation(pathname, search),
  setCreateFromFetch: (fn: CreateFromFetch | null) => {
    _createFromFetch = fn;
  },
  setNow: (fn: (() => number) | null) => {
    now = fn ?? Date.now;
  },
  reset: () => {
    flightCache.clear();
    activeNavigationKey = null;
    hasClientNavigated = false;
    now = Date.now;
  },
};

// ---------------------------------------------------------------------------
// Flight cache — in-memory LRU of Flight payloads keyed by pathname+search
//
// Freshness model (stale-while-revalidate):
//   - age < staleTime           → reused as is (no request)
//   - staleTime ≤ age < MAX_AGE → shown instantly, refreshed in the background
//   - age ≥ MAX_AGE             → dropped; the next visit fetches normally
// staleTime comes from the route's `export const staleTime` (x-vista-stale-time
// header) and defaults to 30s. staleTime 0 disables reuse: always fetch.
// ---------------------------------------------------------------------------

const CACHE_MAX = 50;
const DEFAULT_STALE_TIME_MS = 30_000;
const MAX_AGE_MS = 5 * 60_000;

interface FlightCacheEntry {
  response: Thenable<React.ReactNode>;
  /** When the request for this payload started. */
  fetchedAt: number;
  staleTimeMs: number;
  status: 'pending' | 'fulfilled';
  /** In-flight background refresh, if any. */
  revalidation: Thenable<React.ReactNode> | null;
}

const flightCache = new Map<string, FlightCacheEntry>();
let now: () => number = Date.now;

function cacheKey(pathname: string, search: string): string {
  return pathname + search;
}

function parseStaleTimeHeader(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
}

/** Return the cached entry for a key, dropping it once it is too old to show. */
function readEntry(key: string): FlightCacheEntry | undefined {
  const entry = flightCache.get(key);
  if (!entry) return undefined;
  if (entry.status === 'fulfilled' && now() - entry.fetchedAt >= MAX_AGE_MS) {
    flightCache.delete(key);
    return undefined;
  }
  return entry;
}

/** Pending requests count as fresh, so concurrent callers share one request. */
function isFresh(entry: FlightCacheEntry): boolean {
  if (entry.status === 'pending') return true;
  return now() - entry.fetchedAt < entry.staleTimeMs;
}

/** A stale entry that may still be shown while a fresh copy loads. */
function canServeStale(entry: FlightCacheEntry): boolean {
  return entry.status === 'fulfilled' && entry.staleTimeMs > 0;
}

function storeEntry(key: string, entry: FlightCacheEntry): void {
  flightCache.delete(key);
  if (flightCache.size >= CACHE_MAX) {
    const oldestKey = flightCache.keys().next().value;
    if (oldestKey !== undefined) flightCache.delete(oldestKey);
  }
  flightCache.set(key, entry);
}

/** Drop every cached page (after a mutation, any of them may show old data). */
function clearFlightCache(): void {
  flightCache.clear();
}

// Import callServer lazily to avoid circular dependency issues
let _callServer: ((id: string, args: unknown[]) => Promise<unknown>) | null = null;

function getCallServer(): (id: string, args: unknown[]) => Promise<unknown> {
  if (!_callServer) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      _callServer = require('./server-actions').callServer;
    } catch {
      // Fallback no-op if server-actions module isn't bundled
      _callServer = async () => {
        throw new Error(
          'Server Actions are not configured. Ensure react-server-dom-webpack is installed.'
        );
      };
    }
  }
  return _callServer!;
}

function flightRequestUrl(pathname: string, search: string): string {
  const normalized = pathname === '/' ? '' : pathname.replace(/\/$/, '');
  // Static CDNs rewrite `/rsc/docs` → `/rsc/docs.rsc`. Request the extensionless
  // URL so that rewrite is not applied twice (`/rsc/docs.rsc` → `/rsc/docs.rsc.rsc`).
  return `/rsc${normalized}${search}`;
}

function hardNavigate(url: string): void {
  if (typeof window === 'undefined') return;
  window.location.assign(url);
}

/** Cache key of the navigation the user most recently started (push/replace/popstate). */
let activeNavigationKey: string | null = null;
/** Set once the user has navigated on the client; initial-render failures are handled differently. */
let hasClientNavigated = false;

function markNavigation(pathname: string, search: string): void {
  activeNavigationKey = cacheKey(pathname, search);
  hasClientNavigated = true;
}

const RELOAD_GUARD_PREFIX = 'vista:flight-reload:';
const RELOAD_GUARD_STABLE_MS = 10_000;

/**
 * Fall back to a full document load after a Flight failure. During the initial render
 * (no client navigation yet) reload at most once per URL, so a page that always fails
 * on the client cannot trap the browser in a reload loop.
 *
 * Returns whether the browser is leaving the page.
 */
function recoverWithDocumentLoad(url: string): boolean {
  if (typeof window === 'undefined') return false;
  if (!hasClientNavigated) {
    try {
      const key = RELOAD_GUARD_PREFIX + url;
      if (window.sessionStorage.getItem(key)) {
        console.error('[vista] Flight render failed again after reload; not reloading:', url);
        return false;
      }
      window.sessionStorage.setItem(key, '1');
    } catch {
      // sessionStorage unavailable (privacy mode): never auto-reload on initial render.
      return false;
    }
  }
  hardNavigate(url);
  return true;
}

/**
 * Start a Flight request. The returned entry is not cached yet; callers decide whether
 * it replaces the current entry now (normal fetch) or only once it succeeds (refresh).
 */
function requestFlight(
  pathname: string,
  search: string,
  hardFallback: boolean
): FlightCacheEntry {
  const key = cacheKey(pathname, search);
  const create = getCreateFromFetch();
  const requestUrl = flightRequestUrl(pathname, search);
  const entry: FlightCacheEntry = {
    response: null as unknown as Thenable<React.ReactNode>,
    fetchedAt: now(),
    staleTimeMs: DEFAULT_STALE_TIME_MS,
    status: 'pending',
    revalidation: null,
  };

  entry.response = create(
    fetch(requestUrl, {
      headers: { Accept: 'text/x-component' },
    }).then((response) => {
      const contentType = response.headers.get('content-type') || '';
      if (!response.ok || contentType.includes('text/html')) {
        // Only the navigation the user is still waiting for may trigger a document load;
        // a slow failure for an abandoned navigation must not yank them elsewhere.
        if (hardFallback && activeNavigationKey === key) {
          hardNavigate(`${pathname}${search}`);
        }
        throw new Error(`Flight request failed (${response.status}): ${requestUrl}`);
      }
      const staleTimeMs = parseStaleTimeHeader(response.headers.get('x-vista-stale-time'));
      if (staleTimeMs !== null) entry.staleTimeMs = staleTimeMs;
      return response;
    }),
    { callServer: getCallServer() }
  );

  Promise.resolve(entry.response).then(
    () => {
      entry.status = 'fulfilled';
    },
    () => {
      // Never keep a failed payload: otherwise one failed prefetch (network blip, deploy
      // in progress) turns every later click on that link into a full page reload.
      if (flightCache.get(key) === entry) {
        flightCache.delete(key);
      }
    }
  );

  return entry;
}

/** Return a fresh (or in-flight) payload for a URL, fetching when there is none. */
function fetchFlight(
  pathname: string,
  search: string,
  options: { hardFallback?: boolean } = {}
): Thenable<React.ReactNode> {
  const key = cacheKey(pathname, search);
  const cached = readEntry(key);
  if (cached && isFresh(cached)) return cached.response;

  const entry = requestFlight(pathname, search, options.hardFallback !== false);
  storeEntry(key, entry);
  return entry.response;
}

/**
 * Refresh a stale entry in the background. The old payload stays cached (and visible)
 * until the new one has loaded; a failed refresh keeps the old payload.
 */
function revalidateEntry(
  pathname: string,
  search: string,
  stale: FlightCacheEntry
): Thenable<React.ReactNode> {
  if (stale.revalidation) return stale.revalidation;

  const key = cacheKey(pathname, search);
  const next = requestFlight(pathname, search, false);
  stale.revalidation = next.response;

  Promise.resolve(next.response).then(
    () => {
      stale.revalidation = null;
      // Only replace the entry we refreshed; a newer request may have taken its place.
      if (flightCache.get(key) === stale) {
        storeEntry(key, next);
      }
    },
    () => {
      stale.revalidation = null;
    }
  );

  return next.response;
}

/**
 * What a navigation should render: the payload to show now, plus a background refresh
 * to swap in when the shown payload is stale (stale-while-revalidate).
 */
function resolveNavigation(
  pathname: string,
  search: string
): { response: Thenable<React.ReactNode>; revalidation: Thenable<React.ReactNode> | null } {
  const key = cacheKey(pathname, search);
  const cached = readEntry(key);
  if (cached && !isFresh(cached) && canServeStale(cached)) {
    return { response: cached.response, revalidation: revalidateEntry(pathname, search, cached) };
  }
  return { response: fetchFlight(pathname, search), revalidation: null };
}

/** Evict a specific cache entry (used on refresh) */
function evictFlight(pathname: string, search: string): void {
  flightCache.delete(cacheKey(pathname, search));
}

/**
 * Prefetch without blocking — fire-and-forget. A stale entry is refreshed in the
 * background (keeping the old copy available) so the click shows current data.
 */
function prefetchFlight(pathname: string, search: string): void {
  const key = cacheKey(pathname, search);
  const cached = readEntry(key);
  if (cached) {
    if (isFresh(cached)) return;
    if (canServeStale(cached)) {
      revalidateEntry(pathname, search, cached);
      return;
    }
  }
  fetchFlight(pathname, search, { hardFallback: false });
}

/** Scroll to a #hash target when present, otherwise to the top (unless disabled). */
export function scrollAfterNavigation(hash: string, scroll: boolean): void {
  if (typeof window === 'undefined') return;
  if (hash && hash.length > 1) {
    let id = hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // keep raw id
    }
    const target = document.getElementById(id) || document.getElementsByName(id)[0];
    if (target) {
      target.scrollIntoView();
      return;
    }
  }
  if (scroll) {
    window.scrollTo(0, 0);
  }
}

// ---------------------------------------------------------------------------
// RSCRoot — reads the current Flight thenable
// ---------------------------------------------------------------------------

function RSCRoot({ response }: { response: Thenable<React.ReactNode> }) {
  return React.use(response as Promise<React.ReactNode>) as React.ReactElement;
}

/** Last resort, for an error no route boundary handled: it replaces the layouts as well. */
function DocumentErrorFallback({ error }: { error: Error }) {
  const content = <DefaultErrorFallback error={error} reset={() => window.location.reload()} />;
  const ownsDocument =
    (window as unknown as Record<string, unknown>)[HYDRATE_DOCUMENT_FLAG] === true;
  return ownsDocument ? (
    <html>
      <body>{content}</body>
    </html>
  ) : (
    content
  );
}

class FlightNavigationErrorBoundary extends React.Component<
  { href: string; children: React.ReactNode },
  { failed: boolean; error: Error | null }
> {
  state: { failed: boolean; error: Error | null } = { failed: false, error: null };
  private stableTimer: ReturnType<typeof setTimeout> | undefined;

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidMount(): void {
    // Once the page has stayed up for a while, allow one recovery reload again for this URL.
    // Mounting alone proves nothing: an effect or a streamed part can still fail right after.
    const guardKey = RELOAD_GUARD_PREFIX + this.props.href;
    this.stableTimer = setTimeout(() => {
      try {
        window.sessionStorage.removeItem(guardKey);
      } catch {
        // sessionStorage unavailable
      }
    }, RELOAD_GUARD_STABLE_MS);
  }

  componentWillUnmount(): void {
    clearTimeout(this.stableTimer);
  }

  componentDidCatch(error: Error): void {
    clearTimeout(this.stableTimer);
    // The document that just loaded already contains this server error: loading it again
    // would show the same thing. Any other failure may be gone after a reload.
    const reloadIsPointless = !hasClientNavigated && isServerRenderError(error);
    if (reloadIsPointless || !recoverWithDocumentLoad(this.props.href)) {
      this.setState({ error });
    }
  }

  componentDidUpdate(prevProps: { href: string }): void {
    if (prevProps.href !== this.props.href && this.state.failed) {
      this.setState({ failed: false, error: null });
    }
  }

  render(): React.ReactNode {
    if (this.state.failed) {
      // Without an error we are between the failure and the document load that follows it.
      return this.state.error ? <DocumentErrorFallback error={this.state.error} /> : null;
    }
    return this.props.children;
  }
}

// ---------------------------------------------------------------------------
// RSCRouter component
// ---------------------------------------------------------------------------

export interface RSCRouterProps {
  /** Initial Flight response created during hydration */
  initialResponse: Thenable<React.ReactNode>;
  /** Initial pathname (defaults to window.location.pathname) */
  initialPathname?: string;
  children?: React.ReactNode;
}

export function RSCRouter({ initialResponse, initialPathname }: RSCRouterProps) {
  const [flightResponse, setFlightResponse] =
    React.useState<Thenable<React.ReactNode>>(initialResponse);

  const [pathname, setPathname] = React.useState<string>(
    initialPathname || (typeof window !== 'undefined' ? window.location.pathname : '/')
  );

  const [searchParams, setSearchParams] = React.useState<URLSearchParams>(() =>
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams()
  );

  const [isPending, startTransition] = React.useTransition();
  const [navigationId, setNavigationId] = React.useState(0);
  const pendingScrollRef = React.useRef<{ scroll: boolean; hash: string } | null>(null);
  const href = `${pathname}${searchParams.toString() ? `?${searchParams.toString()}` : ''}`;

  React.useEffect(() => {
    const initialKey = cacheKey(
      initialPathname || (typeof window !== 'undefined' ? window.location.pathname : '/'),
      typeof window !== 'undefined' ? window.location.search : ''
    );
    if (!flightCache.has(initialKey)) {
      const entry: FlightCacheEntry = {
        response: initialResponse,
        fetchedAt: now(),
        staleTimeMs: DEFAULT_STALE_TIME_MS,
        status: 'pending',
        revalidation: null,
      };
      Promise.resolve(initialResponse).then(
        () => {
          entry.status = 'fulfilled';
        },
        () => {
          if (flightCache.get(initialKey) === entry) flightCache.delete(initialKey);
        }
      );
      storeEntry(initialKey, entry);
    }
  }, [initialPathname, initialResponse]);

  /** Swap in a background refresh once it loads, if the user is still on that page. */
  const swapInWhenReady = React.useCallback(
    (pathnameKey: string, revalidation: Thenable<React.ReactNode> | null) => {
      if (!revalidation) return;
      Promise.resolve(revalidation).then(
        () => {
          if (cacheKey(window.location.pathname, window.location.search) !== pathnameKey) return;
          startTransition(() => {
            setFlightResponse(revalidation);
          });
        },
        () => {
          // Keep showing the cached page; the next visit retries.
        }
      );
    },
    []
  );

  // Handle browser back/forward
  React.useEffect(() => {
    const onPopState = () => {
      const newPath = window.location.pathname;
      const newSearch = window.location.search;

      markNavigation(newPath, newSearch);
      const { response, revalidation } = resolveNavigation(newPath, newSearch);
      startTransition(() => {
        setPathname(newPath);
        setSearchParams(new URLSearchParams(newSearch));
        setFlightResponse(response);
      });
      swapInWhenReady(cacheKey(newPath, newSearch), revalidation);
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [swapInWhenReady]);

  // After a Server Action, refresh the current page and drop every cached page:
  // the mutation may have changed data shown anywhere (Remix-style revalidation).
  React.useEffect(() => {
    const onActionComplete = (event: Event) => {
      const detail = (event as CustomEvent<ServerActionRevalidation>).detail;
      if (!detail?.revalidate) return;
      const curPath = window.location.pathname;
      const curSearch = window.location.search;
      clearFlightCache();
      recordRuntimeTrace('rsc-action-revalidate', {
        url: `${curPath}${curSearch}`,
        paths: detail.paths,
        tags: detail.tags,
      });
      startTransition(() => {
        setFlightResponse(fetchFlight(curPath, curSearch, { hardFallback: false }));
      });
    };

    document.addEventListener(SERVER_ACTION_COMPLETE_EVENT, onActionComplete);
    return () => document.removeEventListener(SERVER_ACTION_COMPLETE_EVENT, onActionComplete);
  }, []);

  // Navigation methods
  const navigate = React.useCallback(
    (url: string, mode: 'push' | 'replace', options?: NavigationOptions) => {
      const parsed = new URL(url, window.location.origin);
      const newPath = parsed.pathname;
      const newSearch = parsed.search;

      if (mode === 'push') {
        window.history.pushState({}, '', url);
      } else {
        window.history.replaceState({}, '', url);
      }

      // Scroll once the new page has committed (not before, which made the old page
      // jump to the top while the next one loaded) and honour #hash targets.
      pendingScrollRef.current = { scroll: options?.scroll !== false, hash: parsed.hash };
      markNavigation(newPath, newSearch);

      // A cached page shows instantly; if it is stale, a fresh copy swaps in when ready.
      const { response, revalidation } = resolveNavigation(newPath, newSearch);
      startTransition(() => {
        setPathname(newPath);
        setSearchParams(new URLSearchParams(newSearch));
        setFlightResponse(response);
        setNavigationId((id) => id + 1);
      });
      swapInWhenReady(cacheKey(newPath, newSearch), revalidation);
    },
    [swapInWhenReady]
  );

  React.useEffect(() => {
    const pending = pendingScrollRef.current;
    if (!pending || typeof window === 'undefined') return;
    pendingScrollRef.current = null;
    scrollAfterNavigation(pending.hash, pending.scroll);
  }, [navigationId]);

  const push = React.useCallback(
    (url: string, options?: NavigationOptions) => navigate(url, 'push', options),
    [navigate]
  );

  const replace = React.useCallback(
    (url: string, options?: NavigationOptions) => navigate(url, 'replace', options),
    [navigate]
  );

  const back = React.useCallback(() => window.history.back(), []);
  const forward = React.useCallback(() => window.history.forward(), []);

  const prefetch = React.useCallback((url: string) => {
    const parsed = new URL(url, window.location.origin);
    prefetchFlight(parsed.pathname, parsed.search);
  }, []);

  const refresh = React.useCallback(() => {
    const curPath = window.location.pathname;
    const curSearch = window.location.search;
    evictFlight(curPath, curSearch);
    startTransition(() => {
      setFlightResponse(fetchFlight(curPath, curSearch));
    });
  }, []);

  const resume = React.useCallback((url: string) => {
    const parsed = new URL(url, window.location.origin);
    const nextPath = parsed.pathname;
    const nextSearch = parsed.search;
    const nextUrl = `${nextPath}${nextSearch}`;
    const nextResponse = fetchFlight(nextPath, nextSearch);

    document.documentElement.setAttribute('data-vista-ppr', 'flight-resuming');
    recordRuntimeTrace('rsc-resume-start', { url: nextUrl });
    dispatchRuntimeEvent('vista:rsc-resume-start', { url: nextUrl });
    startTransition(() => {
      setPathname(nextPath);
      setSearchParams(new URLSearchParams(nextSearch));
      setFlightResponse(nextResponse);
    });

    Promise.resolve(nextResponse)
      .then(() => {
        recordRuntimeTrace('rsc-resume-complete', { url: nextUrl });
        dispatchRuntimeEvent('vista:rsc-resume-complete', { url: nextUrl });
      })
      .catch((error) => {
        const message =
          error && typeof error === 'object' && 'message' in error
            ? String((error as any).message || error)
            : String(error || 'Unknown RSC resume error');
        recordRuntimeTrace('rsc-resume-error', { url: nextUrl, message });
        dispatchRuntimeEvent('vista:rsc-resume-error', { url: nextUrl, message });
      });
  }, []);

  const contextValue = React.useMemo<RSCNavigationState>(
    () => ({
      pathname,
      searchParams,
      push,
      replace,
      back,
      forward,
      prefetch,
      refresh,
      isPending,
    }),
    [pathname, searchParams, push, replace, back, forward, prefetch, refresh, isPending]
  );

  if (typeof window !== 'undefined') {
    window.__VISTA_RSC_ROUTER__ = {
      ...contextValue,
      resume,
      getState: () => ({
        pathname,
        search: searchParams.toString() ? `?${searchParams.toString()}` : '',
        isPending,
      }),
    };
  }

  React.useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    recordRuntimeTrace('rsc-router-ready', {
      pathname,
      search: searchParams.toString() ? `?${searchParams.toString()}` : '',
    });
    document.dispatchEvent(new CustomEvent('vista:rsc-router-ready'));
    // It describes the HTML that was just hydrated, not the pages rendered from now on.
    delete (window as unknown as Record<string, unknown>)[SSR_ERROR_FLAG];

    return () => {
      delete window.__VISTA_RSC_ROUTER__;
    };
  }, []);

  return (
    <RSCRouterContext.Provider value={contextValue}>
      <FlightNavigationErrorBoundary href={href}>
        <RSCRoot response={flightResponse} />
      </FlightNavigationErrorBoundary>
    </RSCRouterContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Hooks — unified versions that work in both RSC and legacy modes
// ---------------------------------------------------------------------------

/**
 * Returns the RSC router instance if inside an RSCRouter,
 * otherwise falls back to null.
 */
export function useRSCRouter(): RSCNavigationState | null {
  const ctx = React.useContext(RSCRouterContext);
  if (ctx) return ctx;
  if (typeof window !== 'undefined' && typeof window.__VISTA_RSC_ROUTER__?.push === 'function') {
    return window.__VISTA_RSC_ROUTER__;
  }
  return null;
}
