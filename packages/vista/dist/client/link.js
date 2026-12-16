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
exports.useIsActive = exports.useLinkStatus = exports.Link = exports.formatUrl = void 0;
exports.comparablePath = comparablePath;
const jsx_runtime_1 = require("react/jsx-runtime");
const react_1 = __importStar(require("react"));
const router_1 = require("./router");
const rsc_router_1 = require("./rsc-router");
function queryToString(query) {
    if (!query)
        return '';
    if (typeof query === 'string')
        return query.replace(/^\?/, '');
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null)
            continue;
        if (Array.isArray(value)) {
            for (const item of value)
                params.append(key, String(item));
        }
        else {
            params.append(key, String(value));
        }
    }
    return params.toString();
}
/**
 * Normalize href (string or URL object) to a string. Query parameters are always
 * placed before the fragment, even when the base `href` already carries a `#hash`.
 */
const formatUrl = (url) => {
    if (typeof url === 'string')
        return url;
    if (typeof url !== 'object' || url === null)
        return '';
    let base = url.href ?? url.pathname ?? '';
    let hash = '';
    const hashIndex = base.indexOf('#');
    if (hashIndex >= 0) {
        hash = base.slice(hashIndex);
        base = base.slice(0, hashIndex);
    }
    const extra = url.query !== undefined ? queryToString(url.query) : (url.search || '').replace(/^\?/, '');
    if (extra) {
        base += (base.includes('?') ? '&' : '?') + extra;
    }
    if (url.hash) {
        hash = url.hash.startsWith('#') ? url.hash : `#${url.hash}`;
    }
    return base + hash;
};
exports.formatUrl = formatUrl;
/**
 * Comparable pathname for a link target: same-origin absolute URLs are reduced to
 * their path, query/hash are dropped and a trailing slash is ignored (static hosts
 * such as Cloudflare Pages redirect `/docs` to `/docs/`).
 */
function comparablePath(url) {
    let path = url;
    const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path) || (origin && path.startsWith('//'))) {
        try {
            const parsed = path.startsWith('//') ? new URL(path, window.location.href) : new URL(path);
            if (origin && parsed.origin !== origin) {
                const extPath = parsed.pathname || '/';
                const normalizedExt = extPath.length > 1 ? extPath.replace(/\/+$/, '') || '/' : extPath;
                return `${parsed.origin}${normalizedExt}`;
            }
            path = parsed.pathname;
        }
        catch {
            return path;
        }
    }
    path = path.split(/[?#]/)[0] || '/';
    if (!path.startsWith('/'))
        path = `/${path}`;
    return path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
}
// Set of URLs that have been prefetched
const prefetchedUrls = new Set();
// Prefetch a URL by creating a hidden link element
const prefetchUrl = (url) => {
    if (prefetchedUrls.has(url))
        return;
    if (typeof window === 'undefined')
        return;
    // Don't prefetch external URLs
    if (!isInternalUrl(url))
        return;
    prefetchedUrls.add(url);
    // Create prefetch link
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.href = url;
    link.as = 'document';
    document.head.appendChild(link);
};
/**
 * Check whether a URL should be handled by the client-side router.
 * Returns `false` for external, mailto:, tel:, hash-only, and download links.
 */
function isInternalUrl(url) {
    if (!url)
        return false;
    // Hash-only links
    if (url.startsWith('#'))
        return false;
    // Protocol-relative URLs are only internal when matching the active browser origin
    if (url.startsWith('//')) {
        if (typeof window === 'undefined' || !window.location?.origin)
            return false;
        try {
            return new URL(url, window.location.href).origin === window.location.origin;
        }
        catch {
            return false;
        }
    }
    // Scheme-prefixed URLs
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
        if (/^https?:\/\//i.test(url)) {
            if (typeof window === 'undefined' || !window.location?.origin)
                return false;
            try {
                return new URL(url).origin === window.location.origin;
            }
            catch {
                return false;
            }
        }
        return false; // mailto:, tel:, ftp:, etc.
    }
    return true;
}
function resolvePrefetchBehavior(prefetch) {
    if (prefetch === false || prefetch === null) {
        return { viewport: false, intent: false };
    }
    if (prefetch === true) {
        return { viewport: true, intent: true };
    }
    const isProduction = process.env.NODE_ENV === 'production';
    return {
        viewport: isProduction,
        intent: isProduction,
    };
}
exports.Link = react_1.default.forwardRef(({ href, as, replace, scroll = true, shallow, passHref, prefetch = 'auto', legacyBehavior, children, onClick, onMouseEnter, onTouchStart, onNavigate, target, ...props }, ref) => {
    // Try the RSC router first — if we're inside an RSCRouter, use
    // Flight-based navigation. Otherwise fall back to the legacy router.
    const rscRouter = (0, rsc_router_1.useRSCRouter)();
    const legacyRouter = (0, react_1.useContext)(router_1.RouterContext);
    const fallbackPathname = (0, router_1.usePathname)();
    const rawPathname = rscRouter?.pathname ??
        legacyRouter?.pathname ??
        (fallbackPathname || (typeof window !== 'undefined' ? window.location.pathname : ''));
    const pathname = (0, react_1.useMemo)(() => (rawPathname ? comparablePath(rawPathname) : ''), [rawPathname]);
    const linkRef = (0, react_1.useRef)(null);
    const targetPath = (0, exports.formatUrl)(as || href);
    const targetPathname = (0, react_1.useMemo)(() => comparablePath(targetPath), [targetPath]);
    const [isActive, setIsActive] = (0, react_1.useState)(false);
    const internal = (0, react_1.useMemo)(() => isInternalUrl(targetPath), [targetPath]);
    const prefetchBehavior = (0, react_1.useMemo)(() => resolvePrefetchBehavior(prefetch), [prefetch]);
    // Combine refs
    const setRefs = (0, react_1.useCallback)((node) => {
        linkRef.current = node;
        if (typeof ref === 'function') {
            ref(node);
        }
        else if (ref) {
            ref.current = node;
        }
    }, [ref]);
    // Check if link is active (current route)
    (0, react_1.useEffect)(() => {
        if (typeof window !== 'undefined') {
            if (!internal) {
                setIsActive(false);
                return;
            }
            // Exact match or starts-with for nested routes (excluding query/hash)
            const exact = pathname === targetPathname;
            const partial = targetPathname !== '/' && pathname.startsWith(targetPathname + '/');
            setIsActive(exact || partial);
        }
    }, [internal, targetPathname, pathname]);
    // Prefetch on viewport intersection (skip for external links & auto mode)
    (0, react_1.useEffect)(() => {
        if (!prefetchBehavior.viewport)
            return;
        if (!internal)
            return;
        if (typeof window === 'undefined')
            return;
        if (pathname === targetPathname)
            return;
        const element = linkRef.current;
        if (!element)
            return;
        const observer = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    if (rscRouter) {
                        rscRouter.prefetch(targetPath);
                    }
                    else {
                        prefetchUrl(targetPath);
                    }
                    observer.disconnect();
                }
            });
        }, {
            rootMargin: '200px',
            threshold: 0,
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [prefetchBehavior.viewport, targetPath, targetPathname, pathname, rscRouter, internal]);
    // Prefetch on hover
    const handleMouseEnter = (0, react_1.useCallback)((e) => {
        if (onMouseEnter)
            onMouseEnter(e);
        if (prefetchBehavior.intent && internal && pathname !== targetPathname) {
            if (rscRouter) {
                rscRouter.prefetch(targetPath);
            }
            else {
                prefetchUrl(targetPath);
            }
        }
    }, [onMouseEnter, prefetchBehavior.intent, targetPath, targetPathname, pathname, rscRouter, internal]);
    // Prefetch on touch (mobile devices)
    const handleTouchStart = (0, react_1.useCallback)((e) => {
        if (onTouchStart)
            onTouchStart(e);
        if (prefetchBehavior.intent && internal && pathname !== targetPathname) {
            if (rscRouter) {
                rscRouter.prefetch(targetPath);
            }
            else {
                prefetchUrl(targetPath);
            }
        }
    }, [onTouchStart, prefetchBehavior.intent, targetPath, targetPathname, pathname, rscRouter, internal]);
    // Handle navigation
    const handleClick = (0, react_1.useCallback)((e) => {
        if (onClick)
            onClick(e);
        // Standard link behavior checks
        if (e.defaultPrevented)
            return;
        if (e.button !== 0)
            return; // only left-click
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
            return; // modifier = new tab
        if (target && target !== '_self')
            return; // non-self target: browser handles frame/window
        if (props.download != null && props.download !== false)
            return; // download attribute: browser handles download
        if (!href)
            return;
        if (!internal)
            return; // external / mailto / tel
        // Same-page hash navigation: allow native anchor scrolling without Flight RSC refetch
        const hashIndex = targetPath.indexOf('#');
        if (hashIndex >= 0) {
            const targetBase = targetPath.slice(0, hashIndex);
            const currentSearch = typeof window !== 'undefined' ? window.location.search : '';
            const baseSearch = targetBase.includes('?') ? targetBase.slice(targetBase.indexOf('?')) : '';
            if (targetBase === '' ||
                (comparablePath(targetBase) === pathname && (baseSearch === '' || baseSearch === currentSearch))) {
                return;
            }
        }
        if (!rscRouter && !legacyRouter)
            return; // No router provider -> allow native navigation
        e.preventDefault();
        if (onNavigate)
            onNavigate();
        // Use RSC router if available, otherwise legacy
        if (rscRouter) {
            if (replace) {
                rscRouter.replace(targetPath, { scroll });
            }
            else {
                rscRouter.push(targetPath, { scroll });
            }
        }
        else if (legacyRouter) {
            if (replace) {
                legacyRouter.replace(targetPath, { scroll });
            }
            else {
                legacyRouter.push(targetPath, { scroll });
            }
        }
    }, [
        onClick,
        href,
        targetPath,
        pathname,
        replace,
        scroll,
        rscRouter,
        legacyRouter,
        onNavigate,
        target,
        props.download,
        internal,
    ]);
    // Data + Aria attributes for styling active links
    const dataProps = {
        'data-active': isActive ? 'true' : undefined,
        'aria-current': isActive ? 'page' : undefined,
    };
    // legacyBehavior: Next.js renders the single child element (usually an <a>) and
    // injects href + handlers into it instead of wrapping it in another anchor.
    if (legacyBehavior && react_1.default.isValidElement(children)) {
        const child = children;
        const childProps = child.props || {};
        return react_1.default.cloneElement(child, {
            ...dataProps,
            href: childProps.href ?? targetPath,
            ref: setRefs,
            onClick: (e) => {
                if (typeof childProps.onClick === 'function')
                    childProps.onClick(e);
                handleClick(e);
            },
            onMouseEnter: (e) => {
                if (typeof childProps.onMouseEnter === 'function')
                    childProps.onMouseEnter(e);
                handleMouseEnter(e);
            },
            onTouchStart: (e) => {
                if (typeof childProps.onTouchStart === 'function')
                    childProps.onTouchStart(e);
                handleTouchStart(e);
            },
        });
    }
    return ((0, jsx_runtime_1.jsx)("a", { href: targetPath, onClick: handleClick, onMouseEnter: handleMouseEnter, onTouchStart: handleTouchStart, ref: setRefs, target: target, ...dataProps, ...props, children: children }));
});
exports.Link.displayName = 'Link';
/**
 * Hook to check link navigation status.
 * Returns `{ pending: true }` while a Flight navigation is in progress.
 */
const useLinkStatus = () => {
    const rscRouter = (0, rsc_router_1.useRSCRouter)();
    if (rscRouter) {
        return { pending: rscRouter.isPending };
    }
    return { pending: false };
};
exports.useLinkStatus = useLinkStatus;
/**
 * Hook to check if a path is active
 */
const useIsActive = (path) => {
    // Prefer the RSC router (the default runtime); the legacy router hook returns ''
    // outside a legacy RouterContext, which made this always false in RSC mode.
    const rscRouter = (0, rsc_router_1.useRSCRouter)();
    const legacyPathname = (0, router_1.usePathname)();
    const pathname = rscRouter?.pathname ||
        legacyPathname ||
        (typeof window !== 'undefined' ? window.location.pathname : '');
    if (!pathname || !isInternalUrl(path))
        return false;
    return comparablePath(pathname) === comparablePath(path);
};
exports.useIsActive = useIsActive;
exports.default = exports.Link;
