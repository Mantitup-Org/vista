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
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.__flightCacheForTests = exports.RSCRouterContext = void 0;
exports.scrollAfterNavigation = scrollAfterNavigation;
exports.RSCRouter = RSCRouter;
exports.useRSCRouter = useRSCRouter;
const jsx_runtime_1 = require("react/jsx-runtime");
const React = __importStar(require("react"));
let _createFromFetch = null;
function getCreateFromFetch() {
    if (!_createFromFetch) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        _createFromFetch = require('react-server-dom-webpack/client')
            .createFromFetch;
    }
    return _createFromFetch;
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
        events: [],
        lastEvent: null,
        pushEvent(type, detail = {}) {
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
function recordRuntimeTrace(type, detail = {}) {
    return ensureRuntimeTraceStore()?.pushEvent(type, detail) ?? null;
}
function dispatchRuntimeEvent(type, detail = {}) {
    if (typeof document === 'undefined') {
        return;
    }
    document.dispatchEvent(new CustomEvent(type, { detail }));
}
exports.RSCRouterContext = React.createContext(null);
/** @internal Test-only access to the Flight cache helpers. */
exports.__flightCacheForTests = {
    fetch: (pathname, search, options) => fetchFlight(pathname, search, options),
    prefetch: (pathname, search) => prefetchFlight(pathname, search),
    has: (pathname, search) => flightCache.has(cacheKey(pathname, search)),
    markNavigation: (pathname, search) => markNavigation(pathname, search),
    setCreateFromFetch: (fn) => {
        _createFromFetch = fn;
    },
    reset: () => {
        flightCache.clear();
        activeNavigationKey = null;
        hasClientNavigated = false;
    },
};
// ---------------------------------------------------------------------------
// Flight cache — simple in-memory LRU cache keyed by pathname+search
// ---------------------------------------------------------------------------
const CACHE_MAX = 50;
const flightCache = new Map();
function cacheKey(pathname, search) {
    return pathname + search;
}
// Import callServer lazily to avoid circular dependency issues
let _callServer = null;
function getCallServer() {
    if (!_callServer) {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            _callServer = require('./server-actions').callServer;
        }
        catch {
            // Fallback no-op if server-actions module isn't bundled
            _callServer = async () => {
                throw new Error('Server Actions are not configured. Ensure react-server-dom-webpack is installed.');
            };
        }
    }
    return _callServer;
}
function flightRequestUrl(pathname, search) {
    const normalized = pathname === '/' ? '' : pathname.replace(/\/$/, '');
    // Static CDNs rewrite `/rsc/docs` → `/rsc/docs.rsc`. Request the extensionless
    // URL so that rewrite is not applied twice (`/rsc/docs.rsc` → `/rsc/docs.rsc.rsc`).
    return `/rsc${normalized}${search}`;
}
function hardNavigate(url) {
    if (typeof window === 'undefined')
        return;
    window.location.assign(url);
}
/** Cache key of the navigation the user most recently started (push/replace/popstate). */
let activeNavigationKey = null;
/** Set once the user has navigated on the client; initial-render failures are handled differently. */
let hasClientNavigated = false;
function markNavigation(pathname, search) {
    activeNavigationKey = cacheKey(pathname, search);
    hasClientNavigated = true;
}
const RELOAD_GUARD_PREFIX = 'vista:flight-reload:';
/**
 * Fall back to a full document load after a Flight failure. During the initial render
 * (no client navigation yet) reload at most once per URL, so a page that always fails
 * on the client cannot trap the browser in a reload loop.
 */
function recoverWithDocumentLoad(url) {
    if (typeof window === 'undefined')
        return;
    if (!hasClientNavigated) {
        try {
            const key = RELOAD_GUARD_PREFIX + url;
            if (window.sessionStorage.getItem(key)) {
                console.error('[vista] Flight render failed again after reload; not reloading:', url);
                return;
            }
            window.sessionStorage.setItem(key, '1');
        }
        catch {
            // sessionStorage unavailable (privacy mode): never auto-reload on initial render.
            return;
        }
    }
    hardNavigate(url);
}
function fetchFlight(pathname, search, options = {}) {
    const key = cacheKey(pathname, search);
    const cached = flightCache.get(key);
    if (cached)
        return cached;
    const create = getCreateFromFetch();
    const requestUrl = flightRequestUrl(pathname, search);
    const hardFallback = options.hardFallback !== false;
    const thenable = create(fetch(requestUrl, {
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
        return response;
    }), { callServer: getCallServer() });
    // Never keep a failed payload: otherwise one failed prefetch (network blip, deploy in
    // progress) turns every later click on that link into a full page reload.
    Promise.resolve(thenable).catch(() => {
        if (flightCache.get(key) === thenable) {
            flightCache.delete(key);
        }
    });
    // Evict oldest if over limit
    if (flightCache.size >= CACHE_MAX) {
        const firstKey = flightCache.keys().next().value;
        if (firstKey !== undefined)
            flightCache.delete(firstKey);
    }
    flightCache.set(key, thenable);
    return thenable;
}
/** Evict a specific cache entry (used on refresh) */
function evictFlight(pathname, search) {
    flightCache.delete(cacheKey(pathname, search));
}
/** Prefetch without blocking — fire-and-forget */
function prefetchFlight(pathname, search) {
    const key = cacheKey(pathname, search);
    if (flightCache.has(key))
        return;
    fetchFlight(pathname, search, { hardFallback: false });
}
/** Scroll to a #hash target when present, otherwise to the top (unless disabled). */
function scrollAfterNavigation(hash, scroll) {
    if (typeof window === 'undefined')
        return;
    if (hash && hash.length > 1) {
        let id = hash.slice(1);
        try {
            id = decodeURIComponent(id);
        }
        catch {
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
function RSCRoot({ response }) {
    return React.use(response);
}
class FlightNavigationErrorBoundary extends React.Component {
    state = { failed: false };
    static getDerivedStateFromError() {
        return { failed: true };
    }
    componentDidMount() {
        // A clean first render: allow one recovery reload again for this URL in future.
        if (!this.state.failed && typeof window !== 'undefined') {
            try {
                window.sessionStorage.removeItem(RELOAD_GUARD_PREFIX + this.props.href);
            }
            catch {
                // sessionStorage unavailable
            }
        }
    }
    componentDidCatch() {
        recoverWithDocumentLoad(this.props.href);
    }
    componentDidUpdate(prevProps) {
        if (prevProps.href !== this.props.href && this.state.failed) {
            this.setState({ failed: false });
        }
    }
    render() {
        if (this.state.failed) {
            return null;
        }
        return this.props.children;
    }
}
function RSCRouter({ initialResponse, initialPathname }) {
    const [flightResponse, setFlightResponse] = React.useState(initialResponse);
    const [pathname, setPathname] = React.useState(initialPathname || (typeof window !== 'undefined' ? window.location.pathname : '/'));
    const [searchParams, setSearchParams] = React.useState(() => typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search)
        : new URLSearchParams());
    const [isPending, startTransition] = React.useTransition();
    const [navigationId, setNavigationId] = React.useState(0);
    const pendingScrollRef = React.useRef(null);
    const href = `${pathname}${searchParams.toString() ? `?${searchParams.toString()}` : ''}`;
    React.useEffect(() => {
        const initialKey = cacheKey(initialPathname || (typeof window !== 'undefined' ? window.location.pathname : '/'), typeof window !== 'undefined' ? window.location.search : '');
        if (!flightCache.has(initialKey)) {
            flightCache.set(initialKey, initialResponse);
        }
    }, [initialPathname, initialResponse]);
    // Handle browser back/forward
    React.useEffect(() => {
        const onPopState = () => {
            const newPath = window.location.pathname;
            const newSearch = window.location.search;
            markNavigation(newPath, newSearch);
            startTransition(() => {
                setPathname(newPath);
                setSearchParams(new URLSearchParams(newSearch));
                setFlightResponse(fetchFlight(newPath, newSearch));
            });
        };
        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
    }, []);
    // Navigation methods
    const navigate = React.useCallback((url, mode, options) => {
        const parsed = new URL(url, window.location.origin);
        const newPath = parsed.pathname;
        const newSearch = parsed.search;
        if (mode === 'push') {
            window.history.pushState({}, '', url);
        }
        else {
            window.history.replaceState({}, '', url);
        }
        // Scroll once the new page has committed (not before, which made the old page
        // jump to the top while the next one loaded) and honour #hash targets.
        pendingScrollRef.current = { scroll: options?.scroll !== false, hash: parsed.hash };
        markNavigation(newPath, newSearch);
        startTransition(() => {
            setPathname(newPath);
            setSearchParams(new URLSearchParams(newSearch));
            setFlightResponse(fetchFlight(newPath, newSearch));
            setNavigationId((id) => id + 1);
        });
    }, []);
    React.useEffect(() => {
        const pending = pendingScrollRef.current;
        if (!pending || typeof window === 'undefined')
            return;
        pendingScrollRef.current = null;
        scrollAfterNavigation(pending.hash, pending.scroll);
    }, [navigationId]);
    const push = React.useCallback((url, options) => navigate(url, 'push', options), [navigate]);
    const replace = React.useCallback((url, options) => navigate(url, 'replace', options), [navigate]);
    const back = React.useCallback(() => window.history.back(), []);
    const forward = React.useCallback(() => window.history.forward(), []);
    const prefetch = React.useCallback((url) => {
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
    const resume = React.useCallback((url) => {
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
            const message = error && typeof error === 'object' && 'message' in error
                ? String(error.message || error)
                : String(error || 'Unknown RSC resume error');
            recordRuntimeTrace('rsc-resume-error', { url: nextUrl, message });
            dispatchRuntimeEvent('vista:rsc-resume-error', { url: nextUrl, message });
        });
    }, []);
    const contextValue = React.useMemo(() => ({
        pathname,
        searchParams,
        push,
        replace,
        back,
        forward,
        prefetch,
        refresh,
        isPending,
    }), [pathname, searchParams, push, replace, back, forward, prefetch, refresh, isPending]);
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
        return () => {
            delete window.__VISTA_RSC_ROUTER__;
        };
    }, []);
    return ((0, jsx_runtime_1.jsx)(exports.RSCRouterContext.Provider, { value: contextValue, children: (0, jsx_runtime_1.jsx)(FlightNavigationErrorBoundary, { href: href, children: (0, jsx_runtime_1.jsx)(RSCRoot, { response: flightResponse }) }) }));
}
// ---------------------------------------------------------------------------
// Hooks — unified versions that work in both RSC and legacy modes
// ---------------------------------------------------------------------------
/**
 * Returns the RSC router instance if inside an RSCRouter,
 * otherwise falls back to null.
 */
function useRSCRouter() {
    const ctx = React.useContext(exports.RSCRouterContext);
    if (ctx)
        return ctx;
    if (typeof window !== 'undefined' && typeof window.__VISTA_RSC_ROUTER__?.push === 'function') {
        return window.__VISTA_RSC_ROUTER__;
    }
    return null;
}
