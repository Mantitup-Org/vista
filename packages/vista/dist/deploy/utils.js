"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.STATIC_HOST_ROUTE_RULES = void 0;
exports.ensureDir = ensureDir;
exports.copyDirectoryRecursive = copyDirectoryRecursive;
exports.copyFileIfPresent = copyFileIfPresent;
exports.writeFileIfAllowed = writeFileIfAllowed;
exports.readJsonSafe = readJsonSafe;
exports.flattenPrerenderedPages = flattenPrerenderedPages;
exports.flattenPrerenderedFlight = flattenPrerenderedFlight;
exports.prepareStaticCdnOutput = prepareStaticCdnOutput;
exports.copyStaticHostAssets = copyStaticHostAssets;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
function ensureDir(absolutePath) {
    fs_1.default.mkdirSync(absolutePath, { recursive: true });
}
const SKIP_COPY_DIRECTORY_NAMES = new Set(['.cache', '.turbo', '.vite', 'coverage']);
function copyDirectoryRecursive(sourceDir, targetDir, seen = new Set()) {
    if (!fs_1.default.existsSync(sourceDir))
        return;
    let realSource = sourceDir;
    try {
        realSource = fs_1.default.realpathSync(sourceDir);
    }
    catch {
        return;
    }
    if (seen.has(realSource))
        return;
    // Track ancestors per branch so sibling aliases are copied, not mistaken for cycles.
    seen = new Set(seen).add(realSource);
    ensureDir(targetDir);
    const entries = fs_1.default.readdirSync(sourceDir, { withFileTypes: true });
    for (const entry of entries) {
        if (SKIP_COPY_DIRECTORY_NAMES.has(entry.name))
            continue;
        const from = path_1.default.join(sourceDir, entry.name);
        const to = path_1.default.join(targetDir, entry.name);
        if (entry.isSymbolicLink()) {
            try {
                const targetStat = fs_1.default.statSync(from);
                if (targetStat.isDirectory()) {
                    copyDirectoryRecursive(from, to, seen);
                }
                else if (targetStat.isFile()) {
                    ensureDir(path_1.default.dirname(to));
                    fs_1.default.copyFileSync(from, to);
                }
            }
            catch {
                // dangling symlink
            }
            continue;
        }
        if (entry.isDirectory()) {
            copyDirectoryRecursive(from, to, seen);
        }
        else if (entry.isFile()) {
            fs_1.default.copyFileSync(from, to);
        }
    }
}
function copyFileIfPresent(sourceFile, targetFile) {
    if (!fs_1.default.existsSync(sourceFile))
        return;
    ensureDir(path_1.default.dirname(targetFile));
    fs_1.default.copyFileSync(sourceFile, targetFile);
}
function writeFileIfAllowed(targetFile, content, force) {
    if (fs_1.default.existsSync(targetFile) && !force) {
        return { written: false, skipped: true };
    }
    ensureDir(path_1.default.dirname(targetFile));
    fs_1.default.writeFileSync(targetFile, content, 'utf8');
    return { written: true, skipped: false };
}
function readJsonSafe(absolutePath) {
    try {
        return JSON.parse(fs_1.default.readFileSync(absolutePath, 'utf8'));
    }
    catch {
        return null;
    }
}
exports.STATIC_HOST_ROUTE_RULES = [
    { handle: 'filesystem' },
    { src: '^/_vista/static/(.*)$', dest: '/static/$1' },
    { src: '^/(?:rsc|_rsc)/?$', dest: '/static/pages/index.rsc' },
    { src: '^/(?:rsc|_rsc)/(.+)$', dest: '/static/pages/$1.rsc' },
    { src: '^/$', dest: '/static/pages/index.html' },
    { src: '^/(.+)$', dest: '/static/pages/$1.html' },
];
function walkFiles(dir, visitor, prefix = '') {
    if (!fs_1.default.existsSync(dir))
        return;
    const entries = fs_1.default.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
        const absolutePath = path_1.default.join(dir, entry.name);
        if (entry.isDirectory()) {
            walkFiles(absolutePath, visitor, relativePath);
        }
        else if (entry.isFile()) {
            visitor(absolutePath, relativePath);
        }
    }
}
/** Lift `.vista/static/pages/*.html` to pretty CDN paths (`docs/foo/index.html`). */
function flattenPrerenderedPages(pagesDir, targetDir) {
    walkFiles(pagesDir, (absolutePath, relativePath) => {
        const posix = relativePath.replace(/\\/g, '/');
        if (!posix.endsWith('.html') || posix.endsWith('.shell.html'))
            return;
        const destRel = posix === 'index.html' || posix.endsWith('/index.html')
            ? posix
            : posix.replace(/\.html$/, '/index.html');
        const dest = path_1.default.join(targetDir, destRel.split('/').join(path_1.default.sep));
        ensureDir(path_1.default.dirname(dest));
        fs_1.default.copyFileSync(absolutePath, dest);
    });
}
/** Serve Flight files at `/rsc/*.rsc` (extension avoids file/directory collisions). */
function flattenPrerenderedFlight(pagesDir, targetDir) {
    walkFiles(pagesDir, (absolutePath, relativePath) => {
        const posix = relativePath.replace(/\\/g, '/');
        if (!posix.endsWith('.rsc'))
            return;
        const destRel = `rsc/${posix}`;
        const dest = path_1.default.join(targetDir, destRel.split('/').join(path_1.default.sep));
        ensureDir(path_1.default.dirname(dest));
        fs_1.default.copyFileSync(absolutePath, dest);
    });
}
function writeStaticRscRedirects(pagesDir, targetDir) {
    const redirectsPath = path_1.default.join(targetDir, '_redirects');
    const existingLines = fs_1.default.existsSync(redirectsPath)
        ? fs_1.default
            .readFileSync(redirectsPath, 'utf8')
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
        : [];
    const seen = new Set();
    const lines = [];
    const pushUnique = (line) => {
        if (!seen.has(line)) {
            seen.add(line);
            lines.push(line);
        }
    };
    pushUnique('/rsc /rsc/index.rsc 200');
    pushUnique('/rsc/ /rsc/index.rsc 200');
    pushUnique('/_rsc /rsc/index.rsc 200');
    pushUnique('/_rsc/ /rsc/index.rsc 200');
    walkFiles(pagesDir, (_absolutePath, relativePath) => {
        const posix = relativePath.replace(/\\/g, '/');
        if (!posix.endsWith('.rsc'))
            return;
        const routePath = posix.replace(/\.rsc$/, '');
        const flightPath = `/rsc/${posix}`;
        if (routePath === 'index')
            return;
        pushUnique(`/rsc/${routePath} ${flightPath} 200`);
        pushUnique(`/rsc/${routePath}/ ${flightPath} 200`);
        pushUnique(`/_rsc/${routePath} ${flightPath} 200`);
        pushUnique(`/_rsc/${routePath}/ ${flightPath} 200`);
        if (routePath.endsWith('/index')) {
            const cleanPath = routePath.slice(0, -6);
            pushUnique(`/rsc/${cleanPath} ${flightPath} 200`);
            pushUnique(`/rsc/${cleanPath}/ ${flightPath} 200`);
            pushUnique(`/_rsc/${cleanPath} ${flightPath} 200`);
            pushUnique(`/_rsc/${cleanPath}/ ${flightPath} 200`);
        }
    });
    // Preserve non-conflicting user-provided rules from public/_redirects after RSC rewrites
    // so catch-all SPA/HTML fallbacks cannot intercept /rsc/* or /_rsc/* Flight fetches.
    for (const line of existingLines) {
        if (line.startsWith('#')) {
            pushUnique(line);
            continue;
        }
        const [source] = line.split(/\s+/);
        if (source === '/rsc' || source?.startsWith('/rsc/') || source === '/_rsc' || source?.startsWith('/_rsc/')) {
            continue;
        }
        pushUnique(line);
    }
    fs_1.default.writeFileSync(redirectsPath, `${lines.join('\n')}\n`, 'utf8');
}
const FLIGHT_CONTENT_TYPE_HEADER = '  Content-Type: text/x-component; charset=utf-8';
function writeStaticRscHeaders(targetDir) {
    const headersPath = path_1.default.join(targetDir, '_headers');
    const existing = fs_1.default.existsSync(headersPath) ? fs_1.default.readFileSync(headersPath, 'utf8').trimEnd() : '';
    const lines = existing ? existing.split(/\r?\n/) : [];
    let changed = false;
    for (const route of ['/rsc/*', '/_rsc/*']) {
        const start = lines.findIndex((line) => line.trim() === route && !/^\s/.test(line));
        if (start === -1) {
            if (lines.length > 0)
                lines.push('');
            lines.push(route, FLIGHT_CONTENT_TYPE_HEADER);
            changed = true;
            continue;
        }
        let end = start + 1;
        while (end < lines.length && /^\s+\S/.test(lines[end]))
            end++;
        const hasContentType = lines.slice(start + 1, end).some((line) => /^\s*content-type\s*:/i.test(line));
        if (!hasContentType) {
            lines.splice(start + 1, 0, FLIGHT_CONTENT_TYPE_HEADER);
            changed = true;
        }
    }
    if (!changed)
        return;
    fs_1.default.writeFileSync(headersPath, `${lines.join('\n')}\n`, 'utf8');
}
/** Copy webpack assets to `/_vista/static` and flatten HTML + Flight for file-based CDNs. */
function prepareStaticCdnOutput(targetDir) {
    const staticDir = path_1.default.join(targetDir, 'static');
    const pagesDir = path_1.default.join(staticDir, 'pages');
    copyDirectoryRecursive(staticDir, path_1.default.join(targetDir, '_vista', 'static'));
    flattenPrerenderedPages(pagesDir, targetDir);
    flattenPrerenderedFlight(pagesDir, targetDir);
    writeStaticRscRedirects(pagesDir, targetDir);
    writeStaticRscHeaders(targetDir);
}
function copyStaticHostAssets(cwd, vistaDir, targetDir) {
    copyDirectoryRecursive(path_1.default.join(cwd, 'public'), targetDir);
    copyDirectoryRecursive(path_1.default.join(vistaDir, 'static'), path_1.default.join(targetDir, 'static'));
    copyDirectoryRecursive(path_1.default.join(vistaDir, 'static'), path_1.default.join(targetDir, '_vista', 'static'));
    const clientCssPath = path_1.default.join(vistaDir, 'client.css');
    copyFileIfPresent(clientCssPath, path_1.default.join(targetDir, 'client.css'));
    copyFileIfPresent(clientCssPath, path_1.default.join(targetDir, 'styles.css'));
}
