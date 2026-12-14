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
export declare const SERVER_ACTION_COMPLETE_EVENT = "vista:server-action-complete";
export interface ServerActionRevalidation {
    /** Whether the browser should refresh the current page and drop cached pages. */
    revalidate: boolean;
    paths: string[];
    tags: string[];
}
interface HeaderReader {
    get(name: string): string | null | undefined;
}
/** Decide from an action response whether the page should revalidate. */
export declare function getActionRevalidation(response: {
    ok: boolean;
    headers: HeaderReader;
}): ServerActionRevalidation;
export declare function dispatchServerActionComplete(detail: ServerActionRevalidation): void;
export {};
