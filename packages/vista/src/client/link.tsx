'use client';

import React, {
  AnchorHTMLAttributes,
  useEffect,
  useRef,
  useCallback,
  useState,
  useMemo,
  useContext,
} from 'react';
import { RouterContext, usePathname } from './router';
import { useRSCRouter } from './rsc-router';

/*
 * Vista Link Component
 * Next.js 15-compatible Link with:
 *  - IntersectionObserver viewport prefetch
 *  - Hover + touchstart prefetch
 *  - Flight-based RSC navigation (zero full-page reloads)
 *  - Active link detection with aria-current + data-active
 *  - External / hash / mailto / tel link passthrough
 *  - Cmd/Ctrl+click native new-tab behaviour
 */

type QueryValue = string | number | boolean | null | undefined | Array<string | number | boolean>;

/** Next.js-compatible URL object (`pathname` form) plus Vista's legacy `href` form. */
export interface UrlObject {
  href?: string;
  pathname?: string;
  query?: Record<string, QueryValue> | string;
  search?: string;
  hash?: string;
}

type Url = string | UrlObject;

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  /** Destination URL (string or URL object) */
  href: Url;
  /** Resolved URL override (like Next.js `as`) */
  as?: Url;
  /** Use history.replaceState instead of pushState */
  replace?: boolean;
  /** Scroll to top after navigation (default: true) */
  scroll?: boolean;
  /** Client-side only transition (no SSR refetch) */
  shallow?: boolean;
  /** Force href on child element */
  passHref?: boolean;
  /** Prefetch strategy: true = always, 'auto' = production-only (Next-like), false/null = off */
  prefetch?: boolean | 'auto' | null;
  /** Locale for internationalised routing */
  locale?: string | false;
  /** Render as legacy <a> with child element */
  legacyBehavior?: boolean;
  /** Callback fired when navigation starts */
  onNavigate?: () => void;
}

function queryToString(query: UrlObject['query']): string {
  if (!query) return '';
  if (typeof query === 'string') return query.replace(/^\?/, '');
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, String(item));
    } else {
      params.append(key, String(value));
    }
  }
  return params.toString();
}

/**
 * Normalize href (string or URL object) to a string. Query parameters are always
 * placed before the fragment, even when the base `href` already carries a `#hash`.
 */
export const formatUrl = (url: Url): string => {
  if (typeof url === 'string') return url;
  if (typeof url !== 'object' || url === null) return '';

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

/**
 * Comparable pathname for a link target: same-origin absolute URLs are reduced to
 * their path, query/hash are dropped and a trailing slash is ignored (static hosts
 * such as Cloudflare Pages redirect `/docs` to `/docs/`).
 */
export function comparablePath(url: string): string {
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
    } catch {
      return path;
    }
  }
  path = path.split(/[?#]/)[0] || '/';
  if (!path.startsWith('/')) path = `/${path}`;
  return path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
}

// Set of URLs that have been prefetched
const prefetchedUrls = new Set<string>();

// Prefetch a URL by creating a hidden link element
const prefetchUrl = (url: string) => {
  if (prefetchedUrls.has(url)) return;
  if (typeof window === 'undefined') return;

  // Don't prefetch external URLs
  if (!isInternalUrl(url)) return;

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
function isInternalUrl(url: string): boolean {
  if (!url) return false;
  // Hash-only links
  if (url.startsWith('#')) return false;
  // Protocol-relative URLs are only internal when matching the active browser origin
  if (url.startsWith('//')) {
    if (typeof window === 'undefined' || !window.location?.origin) return false;
    try {
      return new URL(url, window.location.href).origin === window.location.origin;
    } catch {
      return false;
    }
  }
  // Scheme-prefixed URLs
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
    if (/^https?:\/\//i.test(url)) {
      if (typeof window === 'undefined' || !window.location?.origin) return false;
      try {
        return new URL(url).origin === window.location.origin;
      } catch {
        return false;
      }
    }
    return false; // mailto:, tel:, ftp:, etc.
  }
  return true;
}

function resolvePrefetchBehavior(prefetch: LinkProps['prefetch']): {
  viewport: boolean;
  intent: boolean;
} {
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

export const Link = React.forwardRef<HTMLAnchorElement, LinkProps>(
  (
    {
      href,
      as,
      replace,
      scroll = true,
      shallow,
      passHref,
      prefetch = 'auto',
      legacyBehavior,
      children,
      onClick,
      onMouseEnter,
      onTouchStart,
      onNavigate,
      target,
      ...props
    },
    ref
  ) => {
    // Try the RSC router first — if we're inside an RSCRouter, use
    // Flight-based navigation. Otherwise fall back to the legacy router.
    const rscRouter = useRSCRouter();
    const legacyRouter = useContext(RouterContext);
    const fallbackPathname = usePathname();
    const rawPathname =
      rscRouter?.pathname ??
      legacyRouter?.pathname ??
      (fallbackPathname || (typeof window !== 'undefined' ? window.location.pathname : ''));
    const pathname = useMemo(() => (rawPathname ? comparablePath(rawPathname) : ''), [rawPathname]);
    const linkRef = useRef<HTMLAnchorElement | null>(null);
    const targetPath = formatUrl(as || href);
    const targetPathname = useMemo(() => comparablePath(targetPath), [targetPath]);
    const [isActive, setIsActive] = useState(false);
    const internal = useMemo(() => isInternalUrl(targetPath), [targetPath]);
    const prefetchBehavior = useMemo(() => resolvePrefetchBehavior(prefetch), [prefetch]);

    // Combine refs
    const setRefs = useCallback(
      (node: HTMLAnchorElement | null) => {
        linkRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref) {
          (ref as React.MutableRefObject<HTMLAnchorElement | null>).current = node;
        }
      },
      [ref]
    );

    // Check if link is active (current route)
    useEffect(() => {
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
    useEffect(() => {
      if (!prefetchBehavior.viewport) return;
      if (!internal) return;
      if (typeof window === 'undefined') return;
      if (pathname === targetPathname) return;

      const element = linkRef.current;
      if (!element) return;

      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              if (rscRouter) {
                rscRouter.prefetch(targetPath);
              } else {
                prefetchUrl(targetPath);
              }
              observer.disconnect();
            }
          });
        },
        {
          rootMargin: '200px',
          threshold: 0,
        }
      );

      observer.observe(element);

      return () => observer.disconnect();
    }, [prefetchBehavior.viewport, targetPath, targetPathname, pathname, rscRouter, internal]);

    // Prefetch on hover
    const handleMouseEnter = useCallback(
      (e: React.MouseEvent<HTMLAnchorElement>) => {
        if (onMouseEnter) onMouseEnter(e);
        if (prefetchBehavior.intent && internal && pathname !== targetPathname) {
          if (rscRouter) {
            rscRouter.prefetch(targetPath);
          } else {
            prefetchUrl(targetPath);
          }
        }
      },
      [onMouseEnter, prefetchBehavior.intent, targetPath, targetPathname, pathname, rscRouter, internal]
    );

    // Prefetch on touch (mobile devices)
    const handleTouchStart = useCallback(
      (e: React.TouchEvent<HTMLAnchorElement>) => {
        if (onTouchStart) onTouchStart(e);
        if (prefetchBehavior.intent && internal && pathname !== targetPathname) {
          if (rscRouter) {
            rscRouter.prefetch(targetPath);
          } else {
            prefetchUrl(targetPath);
          }
        }
      },
      [onTouchStart, prefetchBehavior.intent, targetPath, targetPathname, pathname, rscRouter, internal]
    );

    // Handle navigation
    const handleClick = useCallback(
      (e: React.MouseEvent<HTMLAnchorElement>) => {
        if (onClick) onClick(e);

        // Standard link behavior checks
        if (e.defaultPrevented) return;
        if (e.button !== 0) return; // only left-click
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // modifier = new tab
        if (target && target !== '_self') return; // non-self target: browser handles frame/window
        if (props.download != null && props.download !== false) return; // download attribute: browser handles download
        if (!href) return;
        if (!internal) return; // external / mailto / tel

        // Same-page hash navigation: allow native anchor scrolling without Flight RSC refetch
        const hashIndex = targetPath.indexOf('#');
        if (hashIndex >= 0) {
          const targetBase = targetPath.slice(0, hashIndex);
          const currentSearch = typeof window !== 'undefined' ? window.location.search : '';
          const baseSearch = targetBase.includes('?') ? targetBase.slice(targetBase.indexOf('?')) : '';
          if (
            targetBase === '' ||
            (comparablePath(targetBase) === pathname && (baseSearch === '' || baseSearch === currentSearch))
          ) {
            return;
          }
        }

        if (!rscRouter && !legacyRouter) return; // No router provider -> allow native navigation

        e.preventDefault();

        if (onNavigate) onNavigate();

        // Use RSC router if available, otherwise legacy
        if (rscRouter) {
          if (replace) {
            rscRouter.replace(targetPath, { scroll });
          } else {
            rscRouter.push(targetPath, { scroll });
          }
        } else if (legacyRouter) {
          if (replace) {
            legacyRouter.replace(targetPath, { scroll });
          } else {
            legacyRouter.push(targetPath, { scroll });
          }
        }
      },
      [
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
      ]
    );

    // Data + Aria attributes for styling active links
    const dataProps: Record<string, string | undefined> = {
      'data-active': isActive ? 'true' : undefined,
      'aria-current': isActive ? 'page' : undefined,
    };

    // legacyBehavior: Next.js renders the single child element (usually an <a>) and
    // injects href + handlers into it instead of wrapping it in another anchor.
    if (legacyBehavior && React.isValidElement(children)) {
      const child = children as React.ReactElement<any>;
      const childProps = child.props || {};
      return React.cloneElement(child, {
        ...dataProps,
        href: childProps.href ?? targetPath,
        ref: setRefs,
        onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
          if (typeof childProps.onClick === 'function') childProps.onClick(e);
          handleClick(e);
        },
        onMouseEnter: (e: React.MouseEvent<HTMLAnchorElement>) => {
          if (typeof childProps.onMouseEnter === 'function') childProps.onMouseEnter(e);
          handleMouseEnter(e);
        },
        onTouchStart: (e: React.TouchEvent<HTMLAnchorElement>) => {
          if (typeof childProps.onTouchStart === 'function') childProps.onTouchStart(e);
          handleTouchStart(e);
        },
      });
    }

    return (
      <a
        href={targetPath}
        onClick={handleClick}
        onMouseEnter={handleMouseEnter}
        onTouchStart={handleTouchStart}
        ref={setRefs}
        target={target}
        {...dataProps}
        {...props}
      >
        {children}
      </a>
    );
  }
);

Link.displayName = 'Link';

/**
 * Hook to check link navigation status.
 * Returns `{ pending: true }` while a Flight navigation is in progress.
 */
export const useLinkStatus = () => {
  const rscRouter = useRSCRouter();
  if (rscRouter) {
    return { pending: rscRouter.isPending };
  }
  return { pending: false };
};

/**
 * Hook to check if a path is active
 */
export const useIsActive = (path: string): boolean => {
  // Prefer the RSC router (the default runtime); the legacy router hook returns ''
  // outside a legacy RouterContext, which made this always false in RSC mode.
  const rscRouter = useRSCRouter();
  const legacyPathname = usePathname();
  const pathname =
    rscRouter?.pathname ||
    legacyPathname ||
    (typeof window !== 'undefined' ? window.location.pathname : '');
  if (!pathname || !isInternalUrl(path)) return false;
  return comparablePath(pathname) === comparablePath(path);
};

export default Link;
