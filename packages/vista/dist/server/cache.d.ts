export interface CacheLifeOptions {
    revalidate?: number | false;
    tags?: string[];
}
export declare function unstable_cache<TArgs extends unknown[], TResult>(callback: (...args: TArgs) => Promise<TResult> | TResult, keyParts?: string[], options?: CacheLifeOptions): (...args: TArgs) => Promise<TResult>;
export declare function cacheTag(...tags: string[]): void;
export declare function cacheLife(profile?: number | false | CacheLifeOptions | undefined): void;
export declare function wrapModuleUseCacheExport<T>(value: T, filePath: string, exportName: string): T;
export declare function revalidateTag(tag: string): void;
export declare function revalidatePath(urlPath: string): void;
/**
 * Call inside a Server Action that only reads data (search, suggestions, lookups).
 *
 * By default, Vista refreshes the current page in the browser after every Server
 * Action, so mutations show up without a manual `router.refresh()`. Read-only
 * actions don't need that refresh; `skipRevalidation()` turns it off for this call.
 * An explicit `revalidatePath()` / `revalidateTag()` in the same action still wins.
 */
export declare function skipRevalidation(): void;
