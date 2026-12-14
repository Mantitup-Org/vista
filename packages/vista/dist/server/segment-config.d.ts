export declare const SEGMENT_CONFIG_EXPORTS: readonly ["dynamic", "revalidate", "runtime", "preferredRegion", "maxDuration", "fetchCache", "staleTime"];
export type SegmentConfigExportName = (typeof SEGMENT_CONFIG_EXPORTS)[number];
export type SegmentDynamicMode = 'auto' | 'force-dynamic' | 'force-static' | 'error';
export type SegmentRuntime = 'nodejs' | 'edge' | 'experimental-edge';
export type SegmentFetchCache = 'auto' | 'default-cache' | 'only-cache' | 'force-cache' | 'default-no-store' | 'only-no-store' | 'force-no-store';
export interface SegmentConfig {
    dynamic?: SegmentDynamicMode;
    revalidate?: number | false;
    runtime?: SegmentRuntime;
    preferredRegion?: string | string[];
    maxDuration?: number;
    fetchCache?: SegmentFetchCache;
    /**
     * Seconds the browser reuses this page from the client router cache before
     * refetching it. After that it is still shown instantly while a fresh copy loads.
     * `0` means never show a cached copy: always fetch (real-time pages).
     * Defaults to 30 when not set.
     */
    staleTime?: number;
}
export interface SegmentConfigIssue {
    filePath: string;
    exportName: SegmentConfigExportName;
    message: string;
    fix?: string;
}
export interface SegmentConfigParseResult {
    config: SegmentConfig;
    issues: SegmentConfigIssue[];
}
export interface ResolvedSegmentConfig extends SegmentConfig {
    runtime: SegmentRuntime;
    fetchCache: SegmentFetchCache;
    dynamic: SegmentDynamicMode;
}
export interface RouteSegmentComponent {
    absolutePath: string;
    segmentConfig?: SegmentConfig;
}
export declare function hasUseClientDirective(source: string): boolean;
export declare function hasUseServerDirective(source: string): boolean;
export declare function parseSegmentConfig(source: string, filePath: string): SegmentConfigParseResult;
export declare function mergeSegmentConfigs(components: Array<RouteSegmentComponent | undefined>): ResolvedSegmentConfig;
export declare function getSegmentConfigExportNames(source: string): SegmentConfigExportName[];
