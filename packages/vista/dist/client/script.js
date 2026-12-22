/**
 * Vista Script Component
 *
 * Optimized script loading with different strategies.
 * Similar to Next.js Script component.
 */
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
exports.default = Script;
const jsx_runtime_1 = require("react/jsx-runtime");
const React = __importStar(require("react"));
// Track loaded and in-flight scripts to prevent duplicates
const loadedScripts = new Set();
const pendingScripts = new Set();
/**
 * Script component for optimized script loading
 */
function Script({ src, dangerouslySetInnerHTML, strategy = 'afterInteractive', onLoad, onError, onReady, id, ...rest }) {
    const scriptId = id || src;
    const isInline = !src && !!dangerouslySetInnerHTML;
    React.useEffect(() => {
        // Invoke the matching callback for an already-loaded script without
        // appending a duplicate tag. Inline scripts notify via onReady,
        // external scripts via onLoad.
        const notifyLoaded = () => {
            if (isInline) {
                onReady?.();
            }
            else {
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
        let idleHandle;
        let timeoutHandle;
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
                if (scriptId)
                    pendingScripts.add(scriptId);
                script.onload = () => {
                    if (scriptId) {
                        pendingScripts.delete(scriptId);
                        loadedScripts.add(scriptId);
                    }
                    onLoad?.();
                };
                script.onerror = () => {
                    if (scriptId)
                        pendingScripts.delete(scriptId);
                    onError?.();
                };
            }
            else if (dangerouslySetInnerHTML) {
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
                if (scriptId)
                    loadedScripts.add(scriptId);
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
                    idleHandle = window.requestIdleCallback(loadScript);
                }
                else {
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
                const cancelIdle = window.cancelIdleCallback;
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
        return (0, jsx_runtime_1.jsx)("script", { src: src, ...rest });
    }
    return null;
}
