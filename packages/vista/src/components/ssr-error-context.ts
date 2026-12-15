import React from 'react';

/** The part of a render error that may be shown to the browser. */
export interface ShellError {
  message: string;
  digest?: string;
}

// The HTML renderer and the app's client modules can load separate copies of this file, so
// the context has to live on globalThis for both to see the same one.
const CONTEXT_KEY = Symbol.for('vista.ssr-error-context');

type ShellErrorContextType = React.Context<ShellError | null>;

const registry = globalThis as unknown as Record<symbol, ShellErrorContextType | undefined>;

/**
 * Set while the server re-renders a page whose first attempt failed before any HTML was
 * sent. Error boundaries do not run on the server, so `RouteErrorBoundary` reads this to
 * know it must render its fallback into the HTML.
 */
export const ShellErrorContext: ShellErrorContextType = (registry[CONTEXT_KEY] ??=
  React.createContext<ShellError | null>(null));
