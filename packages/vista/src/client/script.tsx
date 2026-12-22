/**
 * Vista Script Component
 * 
 * Optimized script loading with different strategies.
 * Similar to Next.js Script component.
 */

'use client';

import * as React from 'react';

export type ScriptStrategy =
    | 'beforeInteractive'
    | 'afterInteractive'
    | 'lazyOnload'
    | 'worker';

export interface ScriptProps {
    /**
     * URL of the script
     */
    src?: string;

    /**
     * Inline script content
     */
    dangerouslySetInnerHTML?: { __html: string };

    /**
     * Loading strategy
     * - beforeInteractive: Load before page becomes interactive
     * - afterInteractive: Load after hydration (default)
     * - lazyOnload: Load during idle time
     * - worker: Load in a web worker (experimental)
     */
    strategy?: ScriptStrategy;

    /**
     * Callback when script loads
     */
    onLoad?: () => void;

    /**
     * Callback when script errors
     */
    onError?: () => void;

    /**
     * Callback when script is ready (for inline scripts)
     */
    onReady?: () => void;

    /**
     * Script ID for deduplication
     */
    id?: string;

    /**
     * Additional script attributes
     */
    [key: string]: any;
}

// Track loaded and in-flight scripts to prevent duplicates
const loadedScripts = new Set<string>();
const pendingScripts = new Set<string>();

/**
 * Script component for optimized script loading
 */
export default function Script({
    src,
    dangerouslySetInnerHTML,
    strategy = 'afterInteractive',
    onLoad,
    onError,
    onReady,
    id,
    ...rest
}: ScriptProps) {
    const scriptId = id || src;
    const isInline = !src && !!dangerouslySetInnerHTML;

    React.useEffect(() => {
        // Invoke the matching callback for an already-loaded script without
        // appending a duplicate tag. Inline scripts notify via onReady,
        // external scripts via onLoad.
        const notifyLoaded = () => {
            if (isInline) {
                onReady?.();
            } else {
                onLoad?.();
            }
        };

        if (strategy === 'beforeInteractive') {
            // Only external beforeInteractive scripts are emitted in SSR;
            // never falsely fire onReady for an inline beforeInteractive script.
            if (src && scriptId) {
                loadedScripts.add(scriptId);
            }
            return;
        }

        // Skip if already loaded or currently in flight
        if (scriptId && loadedScripts.has(scriptId)) {
            notifyLoaded();
            return;
        }
        if (scriptId && pendingScripts.has(scriptId)) {
            return;
        }

        let idleHandle: any;
        let timeoutHandle: any;

        const loadScript = () => {
            // Re-check: a queued lazyOnload/idle callback may run after another
            // instance already appended (or finished loading) this script id.
            if (scriptId && loadedScripts.has(scriptId)) {
                notifyLoaded();
                return;
            }
            if (scriptId && pendingScripts.has(scriptId)) {
                return;
            }

            const script = document.createElement('script');

            if (id) {
                script.id = id;
            }

            if (src) {
                script.src = src;
                script.async = true;
                if (scriptId) pendingScripts.add(scriptId);

                script.onload = () => {
                    if (scriptId) {
                        pendingScripts.delete(scriptId);
                        loadedScripts.add(scriptId);
                    }
                    onLoad?.();
                };

                script.onerror = () => {
                    if (scriptId) pendingScripts.delete(scriptId);
                    onError?.();
                };
            } else if (dangerouslySetInnerHTML) {
                script.innerHTML = dangerouslySetInnerHTML.__html;
            }

            // Apply additional attributes
            Object.entries(rest).forEach(([key, value]) => {
                if (typeof value === 'string') {
                    script.setAttribute(key, value);
                }
            });

            document.body.appendChild(script);

            if (dangerouslySetInnerHTML && !src) {
                // Mark inline scripts as loaded so a keyed remount with the same
                // id does not execute the inline body a second time.
                if (scriptId) loadedScripts.add(scriptId);
                onReady?.();
            }
        };

        switch (strategy) {
            case 'afterInteractive':
                // Load immediately after hydration
                loadScript();
                break;

            case 'lazyOnload':
                // Load during idle time
                if ('requestIdleCallback' in window) {
                    idleHandle = (window as any).requestIdleCallback(loadScript);
                } else {
                    timeoutHandle = setTimeout(loadScript, 200);
                }
                break;

            case 'worker':
                // Web worker loading (simplified - would need full worker setup)
                console.warn('[Vista Script] strategy="worker" is experimental');
                loadScript();
                break;
        }

        return () => {
            // Cancel a pending lazy load so an unmounted script never fires stale.
            if (idleHandle !== undefined) {
                const cancelIdle = (window as any).cancelIdleCallback;
                if (typeof cancelIdle === 'function') {
                    cancelIdle(idleHandle);
                }
            }
            if (timeoutHandle !== undefined) {
                clearTimeout(timeoutHandle);
            }
        };
    }, [src, strategy, scriptId]);

    // beforeInteractive scripts are rendered in SSR
    if (strategy === 'beforeInteractive' && src) {
        return <script src={src} {...rest} />;
    }

    return null;
}
