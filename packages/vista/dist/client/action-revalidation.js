"use strict";
/**
 * Vista — post-action revalidation signal
 *
 * After a Server Action, Vista refreshes the current page in the browser so the UI
 * shows the mutated data (the same default Remix uses for form actions). `callServer`
 * reads the action response headers and dispatches SERVER_ACTION_COMPLETE_EVENT on
 * `document`; the RSC router listens and revalidates.
 *
 * Headers set by the server (see server/rsc-upstream.ts):
 *   x-vista-revalidate: 0           action called skipRevalidation()
 *   x-vista-revalidated-paths: [..] paths passed to revalidatePath()
 *   x-vista-revalidated-tags: [..]  tags passed to revalidateTag()
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SERVER_ACTION_COMPLETE_EVENT = void 0;
exports.getActionRevalidation = getActionRevalidation;
exports.dispatchServerActionComplete = dispatchServerActionComplete;
exports.SERVER_ACTION_COMPLETE_EVENT = 'vista:server-action-complete';
function parseList(raw) {
    if (!raw)
        return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed)
            ? parsed.map((entry) => String(entry ?? '').trim()).filter(Boolean)
            : [];
    }
    catch {
        return [];
    }
}
/** Decide from an action response whether the page should revalidate. */
function getActionRevalidation(response) {
    const paths = parseList(response.headers.get('x-vista-revalidated-paths'));
    const tags = parseList(response.headers.get('x-vista-revalidated-tags'));
    // A failed action changed nothing we can rely on; keep the current page as is.
    if (!response.ok) {
        return { revalidate: false, paths, tags };
    }
    const skipped = response.headers.get('x-vista-revalidate') === '0';
    return { revalidate: !skipped || paths.length > 0 || tags.length > 0, paths, tags };
}
function dispatchServerActionComplete(detail) {
    if (typeof document === 'undefined')
        return;
    document.dispatchEvent(new CustomEvent(exports.SERVER_ACTION_COMPLETE_EVENT, { detail }));
}
