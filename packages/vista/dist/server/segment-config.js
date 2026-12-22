"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SEGMENT_CONFIG_EXPORTS = void 0;
exports.hasUseClientDirective = hasUseClientDirective;
exports.hasUseServerDirective = hasUseServerDirective;
exports.parseSegmentConfig = parseSegmentConfig;
exports.mergeSegmentConfigs = mergeSegmentConfigs;
exports.getSegmentConfigExportNames = getSegmentConfigExportNames;
const path_1 = __importDefault(require("path"));
exports.SEGMENT_CONFIG_EXPORTS = [
    'dynamic',
    'revalidate',
    'runtime',
    'preferredRegion',
    'maxDuration',
    'fetchCache',
    'staleTime',
];
const VALID_DYNAMIC_VALUES = new Set([
    'auto',
    'force-dynamic',
    'force-static',
    'error',
]);
const VALID_RUNTIME_VALUES = new Set(['nodejs', 'edge', 'experimental-edge']);
const VALID_FETCH_CACHE_VALUES = new Set([
    'auto',
    'default-cache',
    'only-cache',
    'force-cache',
    'default-no-store',
    'only-no-store',
    'force-no-store',
]);
function stripCommentsAndWhitespace(source) {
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
function normalizeSource(source) {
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
function stripCommentsAndMaskStrings(source) {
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
function extractRawExportValue(source, exportName) {
    // Strip comments and mask string literal interiors: neither a commented-out
    // `// export const revalidate = 3600;` nor a string like
    // `const example = '; export const revalidate = 10';` may win over the active export.
    const { code, masked } = stripCommentsAndMaskStrings(source);
    const exportPattern = new RegExp(`(?:^|;)\\s*export\\s+const\\s+${exportName}\\s*(?::[^=]+)?=\\s*`, 'm');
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
function extractQuotedStrings(rawValue) {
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
function createIssue(filePath, exportName, message, fix) {
    return {
        filePath,
        exportName,
        message,
        fix,
    };
}
function hasUseClientDirective(source) {
    const trimmed = normalizeSource(source);
    return trimmed.startsWith("'use client'") || trimmed.startsWith('"use client"');
}
function hasUseServerDirective(source) {
    const trimmed = normalizeSource(source);
    return trimmed.startsWith("'use server'") || trimmed.startsWith('"use server"');
}
function parseSegmentConfig(source, filePath) {
    const issues = [];
    const config = {};
    const rawDynamic = extractRawExportValue(source, 'dynamic');
    if (rawDynamic !== null) {
        const dynamicValue = extractQuotedStrings(rawDynamic)?.[0];
        if (!dynamicValue || !VALID_DYNAMIC_VALUES.has(dynamicValue)) {
            issues.push(createIssue(filePath, 'dynamic', `Invalid segment config export "dynamic" in ${path_1.default.basename(filePath)}. Expected one of: auto, force-dynamic, force-static, error.`, `Use a string literal export such as: export const dynamic = 'force-dynamic'`));
        }
        else {
            config.dynamic = dynamicValue;
        }
    }
    const rawRevalidate = extractRawExportValue(source, 'revalidate');
    if (rawRevalidate !== null) {
        if (/^false$/i.test(rawRevalidate)) {
            config.revalidate = false;
        }
        else if (/^\d+$/.test(rawRevalidate)) {
            config.revalidate = Number.parseInt(rawRevalidate, 10);
        }
        else {
            issues.push(createIssue(filePath, 'revalidate', `Invalid segment config export "revalidate" in ${path_1.default.basename(filePath)}. Expected a non-negative integer or false.`, `Use a literal export such as: export const revalidate = 60`));
        }
    }
    const rawRuntime = extractRawExportValue(source, 'runtime');
    if (rawRuntime !== null) {
        const runtimeValue = extractQuotedStrings(rawRuntime)?.[0];
        if (!runtimeValue || !VALID_RUNTIME_VALUES.has(runtimeValue)) {
            issues.push(createIssue(filePath, 'runtime', `Invalid segment config export "runtime" in ${path_1.default.basename(filePath)}. Expected "nodejs", "edge", or "experimental-edge".`, `Use a string literal export such as: export const runtime = 'nodejs'`));
        }
        else {
            config.runtime = runtimeValue;
        }
    }
    const rawPreferredRegion = extractRawExportValue(source, 'preferredRegion');
    if (rawPreferredRegion !== null) {
        const values = extractQuotedStrings(rawPreferredRegion);
        if (!values) {
            issues.push(createIssue(filePath, 'preferredRegion', `Invalid segment config export "preferredRegion" in ${path_1.default.basename(filePath)}. Expected a string literal or an array of string literals.`, `Use a literal export such as: export const preferredRegion = ['home', 'global']`));
        }
        else {
            config.preferredRegion = values.length === 1 ? values[0] : values;
        }
    }
    const rawMaxDuration = extractRawExportValue(source, 'maxDuration');
    if (rawMaxDuration !== null) {
        if (/^\d+$/.test(rawMaxDuration)) {
            config.maxDuration = Number.parseInt(rawMaxDuration, 10);
        }
        else {
            issues.push(createIssue(filePath, 'maxDuration', `Invalid segment config export "maxDuration" in ${path_1.default.basename(filePath)}. Expected a non-negative integer.`, `Use a literal export such as: export const maxDuration = 5`));
        }
    }
    const rawFetchCache = extractRawExportValue(source, 'fetchCache');
    if (rawFetchCache !== null) {
        const fetchCacheValue = extractQuotedStrings(rawFetchCache)?.[0];
        if (!fetchCacheValue || !VALID_FETCH_CACHE_VALUES.has(fetchCacheValue)) {
            issues.push(createIssue(filePath, 'fetchCache', `Invalid segment config export "fetchCache" in ${path_1.default.basename(filePath)}. Expected one of: ${Array.from(VALID_FETCH_CACHE_VALUES).join(', ')}.`, `Use a string literal export such as: export const fetchCache = 'force-no-store'`));
        }
        else {
            config.fetchCache = fetchCacheValue;
        }
    }
    const rawStaleTime = extractRawExportValue(source, 'staleTime');
    if (rawStaleTime !== null) {
        if (/^\d+$/.test(rawStaleTime)) {
            config.staleTime = Number.parseInt(rawStaleTime, 10);
        }
        else {
            issues.push(createIssue(filePath, 'staleTime', `Invalid segment config export "staleTime" in ${path_1.default.basename(filePath)}. Expected a non-negative integer (seconds).`, `Use a literal export such as: export const staleTime = 0`));
        }
    }
    return { config, issues };
}
function mergeSegmentConfigs(components) {
    const merged = {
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
function getSegmentConfigExportNames(source) {
    return exports.SEGMENT_CONFIG_EXPORTS.filter((exportName) => extractRawExportValue(source, exportName) !== null);
}
