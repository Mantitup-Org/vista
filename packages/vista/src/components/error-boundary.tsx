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

'use client';

import React from 'react';
import { SSR_ERROR_FLAG } from '../constants';
import { ShellErrorContext, type ShellError } from './ssr-error-context';

export interface ErrorBoundaryProps {
  /** The user's error.tsx component (default export) */
  fallbackComponent?: React.ComponentType<{ error: Error; reset: () => void }>;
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
export function isServerRenderError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'digest' in error;
}

function toError(shellError: ShellError): Error {
  const error = new Error(shellError.message) as Error & { digest?: string };
  if (shellError.digest !== undefined) {
    error.digest = shellError.digest;
  }
  return error;
}

export class RouteErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  static contextType = ShellErrorContext;
  declare context: React.ContextType<typeof ShellErrorContext>;

  /** Set when this boundary is hydrating HTML that the server rendered from its fallback. */
  private hydratedShellError: ShellError | null;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
    this.hydratedShellError =
      typeof window === 'undefined' ? null : ((window as any)[SSR_ERROR_FLAG] ?? null);
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('[vista:error-boundary] Caught error:', error, errorInfo);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    // New children mean a navigation or a refresh: the old error no longer applies.
    if (this.state.hasError && prevProps.children !== this.props.children) {
      this.clearError();
    }
  }

  private clearError(): void {
    this.hydratedShellError = null;
    this.setState({ hasError: false, error: null });
  }

  reset = (): void => {
    // A Server Component error is part of the payload, so rendering the same payload again
    // can only fail again. Fetch a new one; its children clear the error when they arrive.
    const router = typeof window === 'undefined' ? undefined : window.__VISTA_RSC_ROUTER__;
    if (isServerRenderError(this.state.error) && typeof router?.refresh === 'function') {
      router.refresh();
      return;
    }
    this.clearError();
  };

  private renderFallback(error: Error): React.ReactNode {
    const { fallbackComponent: FallbackComponent, fallback } = this.props;

    if (FallbackComponent) {
      return React.createElement(FallbackComponent, { error, reset: this.reset });
    }

    if (fallback !== undefined) {
      return fallback;
    }

    return React.createElement(DefaultErrorFallback, { error, reset: this.reset });
  }

  render(): React.ReactNode {
    if (this.state.hasError && this.state.error) {
      if (this.props.serverErrorsOnly && !isServerRenderError(this.state.error)) {
        throw this.state.error;
      }
      return this.renderFallback(this.state.error);
    }

    // Suspense is the only way to put a fallback into server HTML. The browser has to render
    // the same boundary to hydrate it; it then retries the children and, if they fail there
    // too, the error is caught above.
    const shellError = this.context ?? this.hydratedShellError;
    if (shellError) {
      return React.createElement(
        React.Suspense,
        { fallback: this.renderFallback(toError(shellError)) },
        this.props.children
      );
    }

    return this.props.children;
  }
}

/**
 * Default error UI, used when a route has no error.tsx
 */
export function DefaultErrorFallback({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): React.ReactElement {
  return React.createElement(
    'div',
    {
      role: 'alert',
      style: {
        padding: '2rem',
        fontFamily: 'system-ui, sans-serif',
      },
    },
    React.createElement('h2', { style: { color: '#dc2626' } }, 'Something went wrong'),
    process.env.NODE_ENV === 'production'
      ? null
      : React.createElement('p', null, error.message),
    error.digest ? React.createElement('p', null, `Error ID: ${error.digest}`) : null,
    React.createElement(
      'button',
      { type: 'button', onClick: reset, style: { marginTop: '0.5rem', cursor: 'pointer' } },
      'Try again'
    )
  );
}
