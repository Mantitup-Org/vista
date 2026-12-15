import React from 'react';
/** The part of a render error that may be shown to the browser. */
export interface ShellError {
    message: string;
    digest?: string;
}
type ShellErrorContextType = React.Context<ShellError | null>;
/**
 * Set while the server re-renders a page whose first attempt failed before any HTML was
 * sent. Error boundaries do not run on the server, so `RouteErrorBoundary` reads this to
 * know it must render its fallback into the HTML.
 */
export declare const ShellErrorContext: ShellErrorContextType;
export {};
