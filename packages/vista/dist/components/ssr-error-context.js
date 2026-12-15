"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ShellErrorContext = void 0;
const react_1 = __importDefault(require("react"));
// The HTML renderer and the app's client modules can load separate copies of this file, so
// the context has to live on globalThis for both to see the same one.
const CONTEXT_KEY = Symbol.for('vista.ssr-error-context');
const registry = globalThis;
/**
 * Set while the server re-renders a page whose first attempt failed before any HTML was
 * sent. Error boundaries do not run on the server, so `RouteErrorBoundary` reads this to
 * know it must render its fallback into the HTML.
 */
exports.ShellErrorContext = (registry[CONTEXT_KEY] ??=
    react_1.default.createContext(null));
