import fs from 'fs';
import path from 'path';

export function ensureDir(absolutePath: string): void {
  fs.mkdirSync(absolutePath, { recursive: true });
}

const SKIP_COPY_DIRECTORY_NAMES = new Set(['.cache', '.turbo', '.vite', 'coverage']);

export function copyDirectoryRecursive(
  sourceDir: string,
  targetDir: string,
  seen: Set<string> = new Set()
): void {
  if (!fs.existsSync(sourceDir)) return;

  let realSource = sourceDir;
  try {
    realSource = fs.realpathSync(sourceDir);
  } catch {
    return;
  }
  if (seen.has(realSource)) return;
  // Track ancestors per branch so sibling aliases are copied, not mistaken for cycles.
  seen = new Set(seen).add(realSource);

  ensureDir(targetDir);
  const entries = fs.readdirSync(sourceDir, { withFileTypes: true });

  for (const entry of entries) {
    if (SKIP_COPY_DIRECTORY_NAMES.has(entry.name)) continue;

    const from = path.join(sourceDir, entry.name);
    const to = path.join(targetDir, entry.name);

    if (entry.isSymbolicLink()) {
      try {
        const targetStat = fs.statSync(from);
        if (targetStat.isDirectory()) {
          copyDirectoryRecursive(from, to, seen);
        } else if (targetStat.isFile()) {
          ensureDir(path.dirname(to));
          fs.copyFileSync(from, to);
        }
      } catch {
        // dangling symlink
      }
      continue;
    }

    if (entry.isDirectory()) {
      copyDirectoryRecursive(from, to, seen);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
}

export function copyFileIfPresent(sourceFile: string, targetFile: string): void {
  if (!fs.existsSync(sourceFile)) return;
  ensureDir(path.dirname(targetFile));
  fs.copyFileSync(sourceFile, targetFile);
}

export function writeFileIfAllowed(
  targetFile: string,
  content: string,
  force: boolean
): { written: boolean; skipped: boolean } {
  if (fs.existsSync(targetFile) && !force) {
    return { written: false, skipped: true };
  }
  ensureDir(path.dirname(targetFile));
  fs.writeFileSync(targetFile, content, 'utf8');
  return { written: true, skipped: false };
}

export function readJsonSafe<T>(absolutePath: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(absolutePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

export const STATIC_HOST_ROUTE_RULES = [
  { handle: 'filesystem' as const },
  { src: '^/_vista/static/(.*)$', dest: '/static/$1' },
  { src: '^/(?:rsc|_rsc)/?$', dest: '/static/pages/index.rsc' },
  { src: '^/(?:rsc|_rsc)/(.+)$', dest: '/static/pages/$1.rsc' },
  { src: '^/$', dest: '/static/pages/index.html' },
  { src: '^/(.+)$', dest: '/static/pages/$1.html' },
];

function walkFiles(
  dir: string,
  visitor: (absolutePath: string, relativePath: string) => void,
  prefix = ''
): void {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolutePath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(absolutePath, visitor, relativePath);
    } else if (entry.isFile()) {
      visitor(absolutePath, relativePath);
    }
  }
}

/** Lift `.vista/static/pages/*.html` to pretty CDN paths (`docs/foo/index.html`). */
export function flattenPrerenderedPages(pagesDir: string, targetDir: string): void {
  walkFiles(pagesDir, (absolutePath, relativePath) => {
    const posix = relativePath.replace(/\\/g, '/');
    if (!posix.endsWith('.html') || posix.endsWith('.shell.html')) return;
    const destRel =
      posix === 'index.html' || posix.endsWith('/index.html')
        ? posix
        : posix.replace(/\.html$/, '/index.html');
    const dest = path.join(targetDir, destRel.split('/').join(path.sep));
    ensureDir(path.dirname(dest));
    fs.copyFileSync(absolutePath, dest);
  });
}

/** Serve Flight files at `/rsc/*.rsc` (extension avoids file/directory collisions). */
export function flattenPrerenderedFlight(pagesDir: string, targetDir: string): void {
  walkFiles(pagesDir, (absolutePath, relativePath) => {
    const posix = relativePath.replace(/\\/g, '/');
    if (!posix.endsWith('.rsc')) return;
    const destRel = `rsc/${posix}`;
    const dest = path.join(targetDir, destRel.split('/').join(path.sep));
    ensureDir(path.dirname(dest));
    fs.copyFileSync(absolutePath, dest);
  });
}

function writeStaticRscRedirects(pagesDir: string, targetDir: string): void {
  const redirectsPath = path.join(targetDir, '_redirects');
  const existingLines = fs.existsSync(redirectsPath)
    ? fs
        .readFileSync(redirectsPath, 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : [];

  const seen = new Set<string>();
  const lines: string[] = [];
  const pushUnique = (line: string) => {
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
    if (!posix.endsWith('.rsc')) return;

    const routePath = posix.replace(/\.rsc$/, '');
    const flightPath = `/rsc/${posix}`;

    if (routePath === 'index') return;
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

  fs.writeFileSync(redirectsPath, `${lines.join('\n')}\n`, 'utf8');
}

const FLIGHT_CONTENT_TYPE_HEADER = '  Content-Type: text/x-component; charset=utf-8';

function writeStaticRscHeaders(targetDir: string): void {
  const headersPath = path.join(targetDir, '_headers');
  const existing = fs.existsSync(headersPath) ? fs.readFileSync(headersPath, 'utf8').trimEnd() : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  let changed = false;

  for (const route of ['/rsc/*', '/_rsc/*']) {
    const start = lines.findIndex((line) => line.trim() === route && !/^\s/.test(line));
    if (start === -1) {
      if (lines.length > 0) lines.push('');
      lines.push(route, FLIGHT_CONTENT_TYPE_HEADER);
      changed = true;
      continue;
    }
    let end = start + 1;
    while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
    const hasContentType = lines.slice(start + 1, end).some((line) => /^\s*content-type\s*:/i.test(line));
    if (!hasContentType) {
      lines.splice(start + 1, 0, FLIGHT_CONTENT_TYPE_HEADER);
      changed = true;
    }
  }

  if (!changed) return;
  fs.writeFileSync(headersPath, `${lines.join('\n')}\n`, 'utf8');
}

/** Copy webpack assets to `/_vista/static` and flatten HTML + Flight for file-based CDNs. */
export function prepareStaticCdnOutput(targetDir: string): void {
  const staticDir = path.join(targetDir, 'static');
  const pagesDir = path.join(staticDir, 'pages');
  copyDirectoryRecursive(staticDir, path.join(targetDir, '_vista', 'static'));
  flattenPrerenderedPages(pagesDir, targetDir);
  flattenPrerenderedFlight(pagesDir, targetDir);
  writeStaticRscRedirects(pagesDir, targetDir);
  writeStaticRscHeaders(targetDir);
}

export function copyStaticHostAssets(cwd: string, vistaDir: string, targetDir: string): void {
  copyDirectoryRecursive(path.join(cwd, 'public'), targetDir);
  copyDirectoryRecursive(path.join(vistaDir, 'static'), path.join(targetDir, 'static'));
  copyDirectoryRecursive(path.join(vistaDir, 'static'), path.join(targetDir, '_vista', 'static'));

  const clientCssPath = path.join(vistaDir, 'client.css');
  copyFileIfPresent(clientCssPath, path.join(targetDir, 'client.css'));
  copyFileIfPresent(clientCssPath, path.join(targetDir, 'styles.css'));
}
