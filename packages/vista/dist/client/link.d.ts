import React, { AnchorHTMLAttributes } from 'react';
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
/**
 * Normalize href (string or URL object) to a string. Query parameters are always
 * placed before the fragment, even when the base `href` already carries a `#hash`.
 */
export declare const formatUrl: (url: Url) => string;
/**
 * Comparable pathname for a link target: same-origin absolute URLs are reduced to
 * their path, query/hash are dropped and a trailing slash is ignored (static hosts
 * such as Cloudflare Pages redirect `/docs` to `/docs/`).
 */
export declare function comparablePath(url: string): string;
export declare const Link: React.ForwardRefExoticComponent<LinkProps & React.RefAttributes<HTMLAnchorElement>>;
/**
 * Hook to check link navigation status.
 * Returns `{ pending: true }` while a Flight navigation is in progress.
 */
export declare const useLinkStatus: () => {
    pending: boolean;
};
/**
 * Hook to check if a path is active
 */
export declare const useIsActive: (path: string) => boolean;
export default Link;
