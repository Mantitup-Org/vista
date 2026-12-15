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
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RouteErrorBoundary = void 0;
exports.isServerRenderError = isServerRenderError;
exports.DefaultErrorFallback = DefaultErrorFallback;
const react_1 = __importDefault(require("react"));
const constants_1 = require("../constants");
const ssr_error_context_1 = require("./ssr-error-context");
/**
 * True for an error that was thrown by a Server Component and reached the browser through
 * the Flight payload. React puts a `digest` on those and on nothing else it throws.
 */
function isServerRenderError(error) {
    return typeof error === 'object' && error !== null && 'digest' in error;
}
function toError(shellError) {
    const error = new Error(shellError.message);
    if (shellError.digest !== undefined) {
        error.digest = shellError.digest;
    }
    return error;
}
class RouteErrorBoundary extends react_1.default.Component {
    static contextType = ssr_error_context_1.ShellErrorContext;
    /** Set when this boundary is hydrating HTML that the server rendered from its fallback. */
    hydratedShellError;
    constructor(props) {
        super(props);
        this.state = { hasError: false, error: null };
        this.hydratedShellError =
            typeof window === 'undefined' ? null : (window[constants_1.SSR_ERROR_FLAG] ?? null);
    }
    static getDerivedStateFromError(error) {
        return { hasError: true, error };
    }
    componentDidCatch(error, errorInfo) {
        console.error('[vista:error-boundary] Caught error:', error, errorInfo);
    }
    componentDidUpdate(prevProps) {
        // New children mean a navigation or a refresh: the old error no longer applies.
        if (this.state.hasError && prevProps.children !== this.props.children) {
            this.clearError();
        }
    }
    clearError() {
        this.hydratedShellError = null;
        this.setState({ hasError: false, error: null });
    }
    reset = () => {
        // A Server Component error is part of the payload, so rendering the same payload again
        // can only fail again. Fetch a new one; its children clear the error when they arrive.
        const router = typeof window === 'undefined' ? undefined : window.__VISTA_RSC_ROUTER__;
        if (isServerRenderError(this.state.error) && typeof router?.refresh === 'function') {
            router.refresh();
            return;
        }
        this.clearError();
    };
    renderFallback(error) {
        const { fallbackComponent: FallbackComponent, fallback } = this.props;
        if (FallbackComponent) {
            return react_1.default.createElement(FallbackComponent, { error, reset: this.reset });
        }
        if (fallback !== undefined) {
            return fallback;
        }
        return react_1.default.createElement(DefaultErrorFallback, { error, reset: this.reset });
    }
    render() {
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
            return react_1.default.createElement(react_1.default.Suspense, { fallback: this.renderFallback(toError(shellError)) }, this.props.children);
        }
        return this.props.children;
    }
}
exports.RouteErrorBoundary = RouteErrorBoundary;
/**
 * Default error UI, used when a route has no error.tsx
 */
function DefaultErrorFallback({ error, reset, }) {
    return react_1.default.createElement('div', {
        role: 'alert',
        style: {
            padding: '2rem',
            fontFamily: 'system-ui, sans-serif',
        },
    }, react_1.default.createElement('h2', { style: { color: '#dc2626' } }, 'Something went wrong'), process.env.NODE_ENV === 'production'
        ? null
        : react_1.default.createElement('p', null, error.message), error.digest ? react_1.default.createElement('p', null, `Error ID: ${error.digest}`) : null, react_1.default.createElement('button', { type: 'button', onClick: reset, style: { marginTop: '0.5rem', cursor: 'pointer' } }, 'Try again'));
}
