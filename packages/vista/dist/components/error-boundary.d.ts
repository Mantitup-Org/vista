/**
 * Vista Route Error Boundary
 *
 * React class component that catches errors thrown by route segments.
 * Each layout segment gets its own ErrorBoundary so errors are isolated
 * to the nearest boundary (matching Next.js App Router behavior).
 *
 * The user's `error.tsx` receives:
 *   - error: Error — the thrown error
 *   - reset: () => void — callback to re-render the boundary
 */
import React from 'react';
import { ShellErrorContext, type ShellError } from './ssr-error-context';
export interface ErrorBoundaryProps {
    /** The user's error.tsx component (default export) */
    fallbackComponent?: React.ComponentType<{
        error: Error;
        reset: () => void;
    }>;
    /** Static fallback element when no error component is provided */
    fallback?: React.ReactNode;
    /**
     * Handle only errors thrown by Server Components and pass everything else to the next
     * boundary up. Vista sets this on the boundary it adds to routes without an `error.tsx`.
     */
    serverErrorsOnly?: boolean;
    /** Children to render (the route segment) */
    children?: React.ReactNode;
}
interface ErrorBoundaryState {
    hasError: boolean;
    error: Error | null;
}
/**
 * True for an error that was thrown by a Server Component and reached the browser through
 * the Flight payload. React puts a `digest` on those and on nothing else it throws.
 */
export declare function isServerRenderError(error: unknown): boolean;
export declare class RouteErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
    static contextType: React.Context<ShellError>;
    context: React.ContextType<typeof ShellErrorContext>;
    /** Set when this boundary is hydrating HTML that the server rendered from its fallback. */
    private hydratedShellError;
    constructor(props: ErrorBoundaryProps);
    static getDerivedStateFromError(error: Error): ErrorBoundaryState;
    componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void;
    componentDidUpdate(prevProps: ErrorBoundaryProps): void;
    private clearError;
    reset: () => void;
    private renderFallback;
    render(): React.ReactNode;
}
/**
 * Default error UI, used when a route has no error.tsx
 */
export declare function DefaultErrorFallback({ error, reset, }: {
    error: Error & {
        digest?: string;
    };
    reset: () => void;
}): React.ReactElement;
export {};
