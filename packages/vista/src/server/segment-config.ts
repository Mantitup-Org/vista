import path from 'path';

export const SEGMENT_CONFIG_EXPORTS = [
  'dynamic',
  'revalidate',
  'runtime',
  'preferredRegion',
  'maxDuration',
  'fetchCache',
  'staleTime',
] as const;

export type SegmentConfigExportName = (typeof SEGMENT_CONFIG_EXPORTS)[number];

export type SegmentDynamicMode = 'auto' | 'force-dynamic' | 'force-static' | 'error';
export type SegmentRuntime = 'nodejs' | 'edge' | 'experimental-edge';
export type SegmentFetchCache =
  | 'auto'
  | 'default-cache'
  | 'only-cache'
  | 'force-cache'
  | 'default-no-store'
  | 'only-no-store'
  | 'force-no-store';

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

const VALID_DYNAMIC_VALUES = new Set<SegmentDynamicMode>([
  'auto',
  'force-dynamic',
  'force-static',
  'error',
]);
const VALID_RUNTIME_VALUES = new Set<SegmentRuntime>(['nodejs', 'edge', 'experimental-edge']);
const VALID_FETCH_CACHE_VALUES = new Set<SegmentFetchCache>([
  'auto',
  'default-cache',
  'only-cache',
  'force-cache',
  'default-no-store',
  'only-no-store',
  'force-no-store',
]);

function stripCommentsAndWhitespace(source: string): string {
  let remaining = source;
  while (true) {
    remaining = remaining.trimStart();
    if (remaining.startsWith('//')) {
      const newlineIndex = remaining.indexOf('\n');
      remaining = newlineIndex === -1 ? '' : remaining.slice(newlineIndex + 1);
      continue;
    }
    if (remaining.startsWith('/*')) {
      const commentEndIndex = remaining.indexOf('*/');
      if (commentEndIndex === -1) {
        return remaining;
      }
      remaining = remaining.slice(commentEndIndex + 2);
      continue;
    }
    return remaining;
  }
}

function normalizeSource(source: string): string {
  return stripCommentsAndWhitespace(source);
}

/**
 * Removes comments from a source file while preserving newlines and line
 * positions, returning both the comment-stripped source (`code`) and a
 * same-length copy (`masked`) whose string literal interiors are replaced with
 * spaces (preserving newlines).
 *
 * Matching export declarations against `masked` prevents export-like text or
 * semicolons inside string/template literals from shadowing an active export
 * (see #277), and scanning the value terminator against `masked` prevents a
 * semicolon inside a literal value from truncating it prematurely.
 *
 * - `'...'`, `"..."` and `` `...` `` are copied verbatim into `code` (backslash
 *   escapes honoured); their interiors are masked with spaces in `masked`.
 * - `// ...` is dropped from both, but the terminating newline is kept.
 * - `/* ... *\/` has each non-newline character replaced by a space in both, so
 *   tokens on either side cannot merge and newlines/column positions survive.
 * - An unterminated `/*` is stripped to end of file.
 */
function stripCommentsAndMaskStrings(source: string): { code: string; masked: string } {
  let code = '';
  let masked = '';
  let index = 0;
  const length = source.length;

  while (index < length) {
    const char = source[index];
    const next = index + 1 < length ? source[index + 1] : '';

    if (char === '/' && next === '/') {
      index += 2;
      while (index < length && source[index] !== '\n') {
        index += 1;
      }
      // Leave the newline itself for the next iteration to copy.
      continue;
    }

    if (char === '/' && next === '*') {
      index += 2;
      while (index < length) {
        if (source[index] === '*' && source[index + 1] === '/') {
          index += 2;
          break;
        }
        // Preserve newlines so line structure (and `^` anchoring) survives.
        const ch = source[index] === '\n' ? '\n' : ' ';
        code += ch;
        masked += ch;
        index += 1;
      }
      continue;
    }

    if (char === "'" || char === '"' || char === '`') {
      const quote = char;
      code += char;
      masked += char;
      index += 1;
      while (index < length) {
        const inner = source[index];
        if (inner === '\\' && index + 1 < length) {
          const escaped = source[index + 1];
          code += inner + escaped;
          masked += ' ' + (escaped === '\n' ? '\n' : ' ');
          index += 2;
          continue;
        }
        code += inner;
        if (inner === quote) {
          masked += quote;
          index += 1;
          break;
        }
        masked += inner === '\n' ? '\n' : ' ';
        index += 1;
      }
      continue;
    }

    code += char;
    masked += char;
    index += 1;
  }

  return { code, masked };
}

function extractRawExportValue(source: string, exportName: SegmentConfigExportName): string | null {
  // Strip comments and mask string literal interiors: neither a commented-out
  // `// export const revalidate = 3600;` nor a string like
  // `const example = '; export const revalidate = 10';` may win over the active export.
  const { code, masked } = stripCommentsAndMaskStrings(source);
  const exportPattern = new RegExp(
    `(?:^|;)\\s*export\\s+const\\s+${exportName}\\s*(?::[^=]+)?=\\s*`,
    'm'
  );
  const match = exportPattern.exec(masked);
  if (!match) {
    return null;
  }
  const valueStart = match.index + match[0].length;
  let valueEnd = valueStart;
  while (valueEnd < masked.length && masked[valueEnd] !== ';' && masked[valueEnd] !== '\n') {
    valueEnd += 1;
  }
  const raw = code.slice(valueStart, valueEnd).trim();
  return raw || null;
}

function extractQuotedStrings(rawValue: string): string[] | null {
  const trimmed = rawValue.trim();
  const singleMatch = trimmed.match(/^['"]([^'"]+)['"]$/);
  if (singleMatch) {
    return [singleMatch[1]];
  }

  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return null;
  }

  const values = Array.from(trimmed.matchAll(/['"]([^'"]+)['"]/g)).map((match) => match[1]);
  if (values.length === 0) {
    return null;
  }

  const rebuilt = `[${values.map((value) => `'${value}'`).join(', ')}]`;
  const normalized = trimmed.replace(/\s+/g, ' ');
  if (!normalized.includes('[') || !normalized.includes(']')) {
    return null;
  }
  if (!rebuilt.startsWith('[')) {
    return null;
  }

  return values;
}

function createIssue(
  filePath: string,
  exportName: SegmentConfigExportName,
  message: string,
  fix?: string
): SegmentConfigIssue {
  return {
    filePath,
    exportName,
    message,
    fix,
  };
}

export function hasUseClientDirective(source: string): boolean {
  const trimmed = normalizeSource(source);
  return trimmed.startsWith("'use client'") || trimmed.startsWith('"use client"');
}

export function hasUseServerDirective(source: string): boolean {
  const trimmed = normalizeSource(source);
  return trimmed.startsWith("'use server'") || trimmed.startsWith('"use server"');
}

export function parseSegmentConfig(
  source: string,
  filePath: string
): SegmentConfigParseResult {
  const issues: SegmentConfigIssue[] = [];
  const config: SegmentConfig = {};

  const rawDynamic = extractRawExportValue(source, 'dynamic');
  if (rawDynamic !== null) {
    const dynamicValue = extractQuotedStrings(rawDynamic)?.[0];
    if (!dynamicValue || !VALID_DYNAMIC_VALUES.has(dynamicValue as SegmentDynamicMode)) {
      issues.push(
        createIssue(
          filePath,
          'dynamic',
          `Invalid segment config export "dynamic" in ${path.basename(
            filePath
          )}. Expected one of: auto, force-dynamic, force-static, error.`,
          `Use a string literal export such as: export const dynamic = 'force-dynamic'`
        )
      );
    } else {
      config.dynamic = dynamicValue as SegmentDynamicMode;
    }
  }

  const rawRevalidate = extractRawExportValue(source, 'revalidate');
  if (rawRevalidate !== null) {
    if (/^false$/i.test(rawRevalidate)) {
      config.revalidate = false;
    } else if (/^\d+$/.test(rawRevalidate)) {
      config.revalidate = Number.parseInt(rawRevalidate, 10);
    } else {
      issues.push(
        createIssue(
          filePath,
          'revalidate',
          `Invalid segment config export "revalidate" in ${path.basename(
            filePath
          )}. Expected a non-negative integer or false.`,
          `Use a literal export such as: export const revalidate = 60`
        )
      );
    }
  }

  const rawRuntime = extractRawExportValue(source, 'runtime');
  if (rawRuntime !== null) {
    const runtimeValue = extractQuotedStrings(rawRuntime)?.[0];
    if (!runtimeValue || !VALID_RUNTIME_VALUES.has(runtimeValue as SegmentRuntime)) {
      issues.push(
        createIssue(
          filePath,
          'runtime',
          `Invalid segment config export "runtime" in ${path.basename(
            filePath
          )}. Expected "nodejs", "edge", or "experimental-edge".`,
          `Use a string literal export such as: export const runtime = 'nodejs'`
        )
      );
    } else {
      config.runtime = runtimeValue as SegmentRuntime;
    }
  }

  const rawPreferredRegion = extractRawExportValue(source, 'preferredRegion');
  if (rawPreferredRegion !== null) {
    const values = extractQuotedStrings(rawPreferredRegion);
    if (!values) {
      issues.push(
        createIssue(
          filePath,
          'preferredRegion',
          `Invalid segment config export "preferredRegion" in ${path.basename(
            filePath
          )}. Expected a string literal or an array of string literals.`,
          `Use a literal export such as: export const preferredRegion = ['home', 'global']`
        )
      );
    } else {
      config.preferredRegion = values.length === 1 ? values[0] : values;
    }
  }

  const rawMaxDuration = extractRawExportValue(source, 'maxDuration');
  if (rawMaxDuration !== null) {
    if (/^\d+$/.test(rawMaxDuration)) {
      config.maxDuration = Number.parseInt(rawMaxDuration, 10);
    } else {
      issues.push(
        createIssue(
          filePath,
          'maxDuration',
          `Invalid segment config export "maxDuration" in ${path.basename(
            filePath
          )}. Expected a non-negative integer.`,
          `Use a literal export such as: export const maxDuration = 5`
        )
      );
    }
  }

  const rawFetchCache = extractRawExportValue(source, 'fetchCache');
  if (rawFetchCache !== null) {
    const fetchCacheValue = extractQuotedStrings(rawFetchCache)?.[0];
    if (!fetchCacheValue || !VALID_FETCH_CACHE_VALUES.has(fetchCacheValue as SegmentFetchCache)) {
      issues.push(
        createIssue(
          filePath,
          'fetchCache',
          `Invalid segment config export "fetchCache" in ${path.basename(
            filePath
          )}. Expected one of: ${Array.from(VALID_FETCH_CACHE_VALUES).join(', ')}.`,
          `Use a string literal export such as: export const fetchCache = 'force-no-store'`
        )
      );
    } else {
      config.fetchCache = fetchCacheValue as SegmentFetchCache;
    }
  }

  const rawStaleTime = extractRawExportValue(source, 'staleTime');
  if (rawStaleTime !== null) {
    if (/^\d+$/.test(rawStaleTime)) {
      config.staleTime = Number.parseInt(rawStaleTime, 10);
    } else {
      issues.push(
        createIssue(
          filePath,
          'staleTime',
          `Invalid segment config export "staleTime" in ${path.basename(
            filePath
          )}. Expected a non-negative integer (seconds).`,
          `Use a literal export such as: export const staleTime = 0`
        )
      );
    }
  }

  return { config, issues };
}

export function mergeSegmentConfigs(
  components: Array<RouteSegmentComponent | undefined>
): ResolvedSegmentConfig {
  const merged: ResolvedSegmentConfig = {
    dynamic: 'auto',
    runtime: 'nodejs',
    fetchCache: 'auto',
  };

  for (const component of components) {
    if (!component?.segmentConfig) {
      continue;
    }

    const config = component.segmentConfig;
    if (config.dynamic !== undefined) {
      merged.dynamic = config.dynamic;
    }
    if (config.revalidate !== undefined) {
      merged.revalidate = config.revalidate;
    }
    if (config.runtime !== undefined) {
      merged.runtime = config.runtime;
    }
    if (config.preferredRegion !== undefined) {
      merged.preferredRegion = config.preferredRegion;
    }
    if (config.maxDuration !== undefined) {
      merged.maxDuration = config.maxDuration;
    }
    if (config.fetchCache !== undefined) {
      merged.fetchCache = config.fetchCache;
    }
    if (config.staleTime !== undefined) {
      merged.staleTime = config.staleTime;
    }
  }

  return merged;
}

export function getSegmentConfigExportNames(source: string): SegmentConfigExportName[] {
  return SEGMENT_CONFIG_EXPORTS.filter(
    (exportName) => extractRawExportValue(source, exportName) !== null
  );
}
