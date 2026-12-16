"use strict";
/**
 * Vista Image Optimizer
 *
 * Server-side image processing endpoint that handles:
 * - Resizing to requested width
 * - Format conversion (WebP, AVIF)
 * - Quality adjustment
 * - In-memory caching with TTL
 * - Local file and remote URL support
 * - Domain/remote pattern validation
 *
 * Uses `sharp` when available for high-performance native processing.
 * Falls back to a passthrough proxy when sharp is not installed.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveSafeLocalFilePath = resolveSafeLocalFilePath;
exports.fetchRemoteImage = fetchRemoteImage;
exports.isAllowedRemoteUrl = isAllowedRemoteUrl;
exports.createImageHandler = createImageHandler;
const path_1 = __importDefault(require("path"));
const fs_1 = __importDefault(require("fs"));
const http_1 = __importDefault(require("http"));
const https_1 = __importDefault(require("https"));
const url_1 = require("url");
const image_config_1 = require("../image/image-config");
const app_dir_1 = require("./app-dir");
// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------
const imageCache = new Map();
const MAX_CACHE_SIZE = 200;
function getCacheKey(url, width, quality, format) {
    return `${url}|${width}|${quality}|${format}`;
}
function pruneCache(maxAge) {
    const now = Date.now();
    for (const [key, entry] of imageCache) {
        if (now - entry.createdAt > maxAge) {
            imageCache.delete(key);
        }
    }
    // If still over limit, remove oldest
    if (imageCache.size > MAX_CACHE_SIZE) {
        const entries = [...imageCache.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt);
        const toRemove = entries.slice(0, entries.length - MAX_CACHE_SIZE);
        for (const [key] of toRemove) {
            imageCache.delete(key);
        }
    }
}
// ---------------------------------------------------------------------------
// Sharp detection
// ---------------------------------------------------------------------------
let sharp = null;
function detectSharp() {
    try {
        sharp = require('sharp');
        return true;
    }
    catch {
        return false;
    }
}
// ---------------------------------------------------------------------------
// Fetch image source
// ---------------------------------------------------------------------------
const ALLOWED_LOCAL_IMAGE_EXTENSIONS = new Set([
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.avif',
    '.svg',
    '.ico',
    '.bmp',
    '.tif',
    '.tiff',
]);
class InvalidImagePathError extends Error {
    constructor(message) {
        super(message);
        this.name = 'InvalidImagePathError';
    }
}
function isPathInsideRoot(rootDir, targetPath) {
    const rel = path_1.default.relative(rootDir, targetPath);
    return rel !== '' && !rel.startsWith('..') && !path_1.default.isAbsolute(rel);
}
function resolveSafeLocalFilePath(filePath, cwd) {
    const withoutQuery = filePath.split(/[?#]/)[0];
    if (!withoutQuery || withoutQuery.includes('\0')) {
        throw new InvalidImagePathError(`Invalid local image path: ${filePath}`);
    }
    let decoded;
    try {
        decoded = decodeURIComponent(withoutQuery);
    }
    catch {
        throw new InvalidImagePathError(`Malformed local image path: ${filePath}`);
    }
    if (decoded.includes('\0') || decoded.includes('\\') || /^[a-zA-Z]:/.test(decoded)) {
        throw new InvalidImagePathError(`Invalid local image path: ${filePath}`);
    }
    const normalizedRel = decoded.replace(/^\/+/, '');
    const segments = normalizedRel.split('/');
    if (!normalizedRel ||
        segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
        throw new InvalidImagePathError(`Path traversal not allowed: ${filePath}`);
    }
    const ext = path_1.default.extname(normalizedRel).toLowerCase();
    if (!ALLOWED_LOCAL_IMAGE_EXTENSIONS.has(ext)) {
        throw new InvalidImagePathError(`Unsupported local image file type: ${filePath}`);
    }
    const allowedRoots = [path_1.default.join(cwd, 'public'), (0, app_dir_1.resolveAppDir)(cwd)];
    for (const rootDir of allowedRoots) {
        if (!fs_1.default.existsSync(rootDir))
            continue;
        let rootReal;
        try {
            rootReal = fs_1.default.realpathSync(rootDir);
        }
        catch {
            continue;
        }
        const candidate = path_1.default.resolve(rootDir, normalizedRel);
        if (!isPathInsideRoot(rootDir, candidate)) {
            throw new InvalidImagePathError(`Path traversal not allowed: ${filePath}`);
        }
        if (!fs_1.default.existsSync(candidate))
            continue;
        let candidateReal;
        try {
            candidateReal = fs_1.default.realpathSync(candidate);
        }
        catch {
            continue;
        }
        if (!isPathInsideRoot(rootReal, candidateReal)) {
            throw new InvalidImagePathError(`Symlink escape not allowed: ${filePath}`);
        }
        if (fs_1.default.statSync(candidateReal).isFile()) {
            return candidateReal;
        }
    }
    return null;
}
function fetchLocalFile(filePath, cwd) {
    const resolved = resolveSafeLocalFilePath(filePath, cwd);
    if (resolved) {
        return fs_1.default.promises.readFile(resolved);
    }
    throw new Error(`Image not found: ${filePath}`);
}
function fetchRemoteImage(url, config, maxRedirects = 5, isDev = false) {
    return new Promise((resolve, reject) => {
        let parsedUrl;
        try {
            parsedUrl = new url_1.URL(url);
        }
        catch {
            reject(new Error(`Invalid remote image URL: ${url}`));
            return;
        }
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
            reject(new Error(`Unsupported remote image protocol: ${parsedUrl.protocol}`));
            return;
        }
        const client = parsedUrl.protocol === 'https:' ? https_1.default : http_1.default;
        const request = client.get(url, { timeout: 10000 }, (response) => {
            if (response.statusCode &&
                response.statusCode >= 300 &&
                response.statusCode < 400 &&
                response.headers.location) {
                if (maxRedirects <= 0) {
                    reject(new Error(`Too many redirects fetching remote image: ${url}`));
                    return;
                }
                let redirectUrl;
                try {
                    redirectUrl = new url_1.URL(response.headers.location, url).toString();
                }
                catch {
                    reject(new Error(`Invalid redirect location header: ${response.headers.location}`));
                    return;
                }
                if (config && !isAllowedRemoteUrl(redirectUrl, config, isDev)) {
                    reject(new Error(`Redirect target not allowed by image configuration: ${redirectUrl}`));
                    return;
                }
                fetchRemoteImage(redirectUrl, config, maxRedirects - 1, isDev)
                    .then(resolve)
                    .catch(reject);
                return;
            }
            if (response.statusCode && response.statusCode !== 200) {
                reject(new Error(`Remote image returned status ${response.statusCode}: ${url}`));
                return;
            }
            const chunks = [];
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('end', () => resolve(Buffer.concat(chunks)));
            response.on('error', reject);
        });
        request.on('error', reject);
        request.on('timeout', () => {
            request.destroy();
            reject(new Error(`Timeout fetching remote image: ${url}`));
        });
    });
}
// ---------------------------------------------------------------------------
// Domain / remote pattern validation
// ---------------------------------------------------------------------------
function isAllowedRemoteUrl(url, config, isDev = false) {
    try {
        const parsed = new url_1.URL(url);
        // Block non-http/https protocols
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return false;
        }
        // Check domains
        if (config.domains.length > 0) {
            if (config.domains.includes(parsed.hostname)) {
                return true;
            }
        }
        // Check remote patterns
        if (config.remotePatterns.length > 0) {
            for (const pattern of config.remotePatterns) {
                const hostMatch = pattern.hostname
                    ? new RegExp(`^${pattern.hostname
                        .replace(/[\\^$.+?()[\]{}|]/g, '\\$&')
                        .replace(/\*/g, '.*')}$`).test(parsed.hostname)
                    : true;
                const protocolMatch = pattern.protocol ? parsed.protocol === `${pattern.protocol}:` : true;
                const portMatch = pattern.port ? parsed.port === String(pattern.port) : true;
                const pathMatch = pattern.pathname
                    ? parsed.pathname.startsWith(pattern.pathname.replace(/\*\*$/, ''))
                    : true;
                if (hostMatch && protocolMatch && portMatch && pathMatch) {
                    return true;
                }
            }
        }
        // If no domains/patterns configured, allow all in dev, block in prod
        if (config.domains.length === 0 && config.remotePatterns.length === 0) {
            return isDev;
        }
        return false;
    }
    catch {
        return false;
    }
}
// ---------------------------------------------------------------------------
// Content type helpers
// ---------------------------------------------------------------------------
function getContentType(format) {
    switch (format) {
        case 'avif':
            return 'image/avif';
        case 'webp':
            return 'image/webp';
        case 'png':
            return 'image/png';
        case 'gif':
            return 'image/gif';
        case 'svg':
            return 'image/svg+xml';
        default:
            return 'image/jpeg';
    }
}
function detectFormat(buffer) {
    // Check magic bytes
    if (buffer[0] === 0x89 && buffer[1] === 0x50)
        return 'png';
    if (buffer[0] === 0x47 && buffer[1] === 0x49)
        return 'gif';
    if (buffer[0] === 0xff && buffer[1] === 0xd8)
        return 'jpeg';
    if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46)
        return 'webp';
    // Check for SVG (strip optional UTF-8 BOM and leading XML comments)
    const header = buffer
        .slice(0, 512)
        .toString('utf8')
        .replace(/^\uFEFF/, '')
        .replace(/^(\s*<!--[\s\S]*?-->\s*)+/, '')
        .trim()
        .toLowerCase();
    if (header.startsWith('<?xml') || header.startsWith('<svg'))
        return 'svg';
    // AVIF (ftyp box)
    if (buffer.length > 11 && buffer.slice(4, 8).toString() === 'ftyp')
        return 'avif';
    return 'jpeg'; // default
}
function computeEtag(buffer) {
    const crypto = require('crypto');
    return crypto.createHash('md5').update(buffer).digest('hex').slice(0, 16);
}
// ---------------------------------------------------------------------------
// Process image with sharp
// ---------------------------------------------------------------------------
async function processWithSharp(sourceBuffer, width, quality, acceptedFormats) {
    const inputFormat = detectFormat(sourceBuffer);
    // Don't process SVGs
    if (inputFormat === 'svg') {
        return { buffer: sourceBuffer, format: 'svg' };
    }
    // Determine output format
    let outputFormat = inputFormat;
    if (acceptedFormats.includes('image/avif')) {
        outputFormat = 'avif';
    }
    else if (acceptedFormats.includes('image/webp')) {
        outputFormat = 'webp';
    }
    let pipeline = sharp(sourceBuffer).resize(width, undefined, {
        fit: 'inside',
        withoutEnlargement: true,
    });
    switch (outputFormat) {
        case 'avif':
            pipeline = pipeline.avif({ quality });
            break;
        case 'webp':
            pipeline = pipeline.webp({ quality });
            break;
        case 'png':
            pipeline = pipeline.png({ quality });
            break;
        default:
            pipeline = pipeline.jpeg({ quality, mozjpeg: true });
            break;
    }
    const buffer = await pipeline.toBuffer();
    return { buffer, format: outputFormat };
}
// ---------------------------------------------------------------------------
// Passthrough fallback (no sharp)
// ---------------------------------------------------------------------------
async function processPassthrough(sourceBuffer) {
    const format = detectFormat(sourceBuffer);
    return { buffer: sourceBuffer, format };
}
// ---------------------------------------------------------------------------
// Express handler
// ---------------------------------------------------------------------------
function createImageHandler(cwd, isDev, customConfig) {
    const sharpAvailable = detectSharp();
    if (!sharpAvailable && isDev && process.env.VISTA_DEBUG) {
        console.log('[vista:image] sharp not found — images served without optimization. ' +
            'Install sharp for resizing and format conversion: pnpm add sharp');
    }
    const config = { ...image_config_1.imageConfigDefault, ...customConfig };
    return async function handleImageRequest(req, res) {
        try {
            const url = req.query.url;
            const width = parseInt(req.query.w, 10) || 0;
            const quality = parseInt(req.query.q, 10) || 75;
            if (!url) {
                res.status(400).send('Missing "url" parameter');
                return;
            }
            if (width <= 0) {
                res.status(400).send('Missing or invalid "w" (width) parameter');
                return;
            }
            // Validate width against allowed sizes
            const allSizes = [...config.deviceSizes, ...config.imageSizes];
            if (!allSizes.includes(width)) {
                // Find the nearest allowed size
                const nearest = allSizes.reduce((prev, curr) => Math.abs(curr - width) < Math.abs(prev - width) ? curr : prev);
                // Allow if within 10% tolerance, otherwise use nearest
                if (Math.abs(width - nearest) / nearest > 0.1) {
                    // Not a valid size — use nearest
                    req.query.w = String(nearest);
                }
            }
            // Determine accepted output formats from Accept header
            const accept = req.headers.accept || '';
            const acceptedFormats = accept.split(',').map((s) => s.trim().split(';')[0]);
            // Check cache
            const bestFormat = acceptedFormats.includes('image/avif')
                ? 'avif'
                : acceptedFormats.includes('image/webp')
                    ? 'webp'
                    : 'original';
            const cacheKey = getCacheKey(url, width, quality, bestFormat);
            const cached = imageCache.get(cacheKey);
            if (cached) {
                const maxAge = config.minimumCacheTTL * 1000;
                if (Date.now() - cached.createdAt < maxAge) {
                    // Check ETag for 304
                    if (req.headers['if-none-match'] === cached.etag) {
                        res.status(304).end();
                        return;
                    }
                    res.setHeader('Content-Type', cached.contentType);
                    res.setHeader('Cache-Control', `public, max-age=${config.minimumCacheTTL}, stale-while-revalidate`);
                    res.setHeader('ETag', cached.etag);
                    res.send(cached.buffer);
                    return;
                }
                imageCache.delete(cacheKey);
            }
            // Fetch source image
            let sourceBuffer;
            const isRemote = url.startsWith('http://') || url.startsWith('https://');
            const hasSvgExtension = (() => {
                try {
                    const pathname = isRemote ? new url_1.URL(url).pathname : url.split(/[?#]/)[0];
                    return pathname.toLowerCase().endsWith('.svg');
                }
                catch {
                    return url.toLowerCase().endsWith('.svg');
                }
            })();
            if (!config.dangerouslyAllowSVG && hasSvgExtension) {
                res
                    .status(400)
                    .send('SVG images are not allowed. Set dangerouslyAllowSVG in image config.');
                return;
            }
            if (isRemote) {
                if (!isAllowedRemoteUrl(url, config, isDev)) {
                    res.status(400).send('Remote image URL not allowed by configuration');
                    return;
                }
                sourceBuffer = await fetchRemoteImage(url, config, 5, isDev);
            }
            else {
                // Local file
                const cleanedUrl = url.startsWith('/') ? url.slice(1) : url;
                sourceBuffer = await fetchLocalFile(cleanedUrl, cwd);
            }
            // Enforce dangerouslyAllowSVG on sniffed content too (blocks extensionless/query-bypassed SVGs)
            if (!config.dangerouslyAllowSVG && detectFormat(sourceBuffer) === 'svg') {
                res
                    .status(400)
                    .send('SVG images are not allowed. Set dangerouslyAllowSVG in image config.');
                return;
            }
            // Process the image
            let result;
            if (sharpAvailable) {
                result = await processWithSharp(sourceBuffer, width, quality, acceptedFormats);
            }
            else {
                result = await processPassthrough(sourceBuffer);
            }
            const contentType = getContentType(result.format);
            const etag = computeEtag(result.buffer);
            // Store in cache
            imageCache.set(cacheKey, {
                buffer: result.buffer,
                contentType,
                etag,
                createdAt: Date.now(),
            });
            // Prune old entries
            pruneCache(config.minimumCacheTTL * 1000);
            // Apply CSP for SVGs
            if (result.format === 'svg' && config.contentSecurityPolicy) {
                res.setHeader('Content-Security-Policy', config.contentSecurityPolicy);
            }
            // Send response
            res.setHeader('Content-Type', contentType);
            res.setHeader('Cache-Control', isDev
                ? 'no-cache, no-store, must-revalidate'
                : `public, max-age=${config.minimumCacheTTL}, stale-while-revalidate`);
            res.setHeader('ETag', etag);
            res.setHeader('Content-Disposition', `${config.contentDispositionType}`);
            res.setHeader('Vary', 'Accept');
            res.send(result.buffer);
        }
        catch (err) {
            const message = err?.message || String(err);
            console.error(`[vista:image] Error processing image: ${message}`);
            if (err instanceof InvalidImagePathError) {
                res.status(400).send('Invalid local image path');
            }
            else if (message.includes('not found')) {
                res.status(404).send(`Image not found`);
            }
            else {
                res.status(500).send(`Image optimization error`);
            }
        }
    };
}
