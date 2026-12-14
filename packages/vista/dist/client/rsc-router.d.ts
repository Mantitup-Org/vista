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
import * as React from 'react';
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
type CreateFromFetch = (fetchPromise: Promise<Response>, options?: {
    callServer?: (id: string, args: unknown[]) => unknown;
}) => Thenable<React.ReactNode>;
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
export declare const RSCRouterContext: React.Context<RSCNavigationState>;
/** @internal Test-only access to the Flight cache helpers. */
export declare const __flightCacheForTests: {
    fetch: (pathname: string, search: string, options?: {
        hardFallback?: boolean;
    }) => Thenable<React.ReactNode>;
    prefetch: (pathname: string, search: string) => void;
    navigate: (pathname: string, search: string) => {
        response: Thenable<React.ReactNode>;
        revalidation: Thenable<React.ReactNode> | null;
    };
    has: (pathname: string, search: string) => boolean;
    entry: (pathname: string, search: string) => FlightCacheEntry;
    clear: () => void;
    markNavigation: (pathname: string, search: string) => void;
    setCreateFromFetch: (fn: CreateFromFetch | null) => void;
    setNow: (fn: (() => number) | null) => void;
    reset: () => void;
};
interface FlightCacheEntry {
    response: Thenable<React.ReactNode>;
    /** When the request for this payload started. */
    fetchedAt: number;
    staleTimeMs: number;
    status: 'pending' | 'fulfilled';
    /** In-flight background refresh, if any. */
    revalidation: Thenable<React.ReactNode> | null;
}
/** Scroll to a #hash target when present, otherwise to the top (unless disabled). */
export declare function scrollAfterNavigation(hash: string, scroll: boolean): void;
export interface RSCRouterProps {
    /** Initial Flight response created during hydration */
    initialResponse: Thenable<React.ReactNode>;
    /** Initial pathname (defaults to window.location.pathname) */
    initialPathname?: string;
    children?: React.ReactNode;
}
export declare function RSCRouter({ initialResponse, initialPathname }: RSCRouterProps): import("react/jsx-runtime").JSX.Element;
/**
 * Returns the RSC router instance if inside an RSCRouter,
 * otherwise falls back to null.
 */
export declare function useRSCRouter(): RSCNavigationState | null;
export {};
