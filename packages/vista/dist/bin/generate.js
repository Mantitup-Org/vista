"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.GENERATED_ADVISORIES = exports.GENERATED_TEMPLATES = void 0;
exports.findAdoptableFiles = findAdoptableFiles;
exports.checkGeneratedFilesForCommand = checkGeneratedFilesForCommand;
exports.runGenerateCommand = runGenerateCommand;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const app_dir_1 = require("../server/app-dir");
const generated_manifest_1 = require("./generated-manifest");
function getRelativeImportPath(fromDir, targetFileWithoutExt) {
    let rel = path_1.default.relative(fromDir, targetFileWithoutExt).replace(/\\/g, '/');
    if (!rel.startsWith('.')) {
        rel = './' + rel;
    }
    return rel;
}
function toKebabCase(value) {
    return value
        .trim()
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase();
}
function toPascalCase(value) {
    return toKebabCase(value)
        .split('-')
        .filter(Boolean)
        .map((segment) => segment[0].toUpperCase() + segment.slice(1))
        .join('');
}
function toCamelCase(value) {
    const pascal = toPascalCase(value);
    return pascal ? pascal[0].toLowerCase() + pascal.slice(1) : '';
}
function ensureDirectory(targetDir) {
    fs_1.default.mkdirSync(targetDir, { recursive: true });
}
function writeFileIfMissing(baseDir, relativePath, content) {
    const absolutePath = path_1.default.join(baseDir, relativePath);
    if (fs_1.default.existsSync(absolutePath)) {
        return { path: absolutePath, created: false };
    }
    ensureDirectory(path_1.default.dirname(absolutePath));
    fs_1.default.writeFileSync(absolutePath, content, 'utf8');
    return { path: absolutePath, created: true };
}
function renderAgent(kebabName) {
    const camelName = toCamelCase(kebabName);
    return [
        "import { agent, tool } from 'vista/ai';",
        '',
        `export const ${camelName}Agent = agent({`,
        `  name: '${kebabName}',`,
        "  model: process.env.VISTA_AI_MODEL || 'openai:gpt-4o',",
        `  systemPrompt: 'You are a helpful AI assistant for ${kebabName}.',`,
        '  tools: [',
        '    tool({',
        "      name: 'ping',",
        "      description: 'Check agent connectivity',",
        '      execute: async () => ({ status: \"ok\", time: new Date().toISOString() }),',
        '    }),',
        '  ],',
        '  memory: true,',
        '});',
        '',
    ].join('\n');
}
function renderAgentRoute(kebabName) {
    const camelName = toCamelCase(kebabName);
    return [
        `import { ${camelName}Agent } from '../../../agents/${kebabName}/agent';`,
        '',
        'export async function POST(req: Request) {',
        '  const { prompt, messages, sessionId, replaceHistory } = await req.json();',
        `  const stream = ${camelName}Agent.stream({ prompt, messages, sessionId, replaceHistory });`,
        '  return stream.toDataStreamResponse();',
        '}',
        '',
    ].join('\n');
}
function renderAppAgentsGuide() {
    return [
        '# App agents',
        '',
        'Runtime Vista agents live in `app/agents/<name>/agent.ts` and stream from `app/api/agents/<name>/route.ts`.',
        '',
        'Generate one with:',
        '',
        '```bash',
        'vista g agent support',
        '```',
        '',
        'Model strings use `provider:model`. Free-tier friendly options:',
        '',
        '- `groq:llama-3.1-8b-instant` (`GROQ_API_KEY`)',
        '- `nvidia:meta/llama-3.1-8b-instruct` (`NVIDIA_API_KEY`)',
        '- `openai:gpt-4o` (`OPENAI_API_KEY`)',
        '',
        "Embeddings: `import { embedText } from 'vista/ai'` then pass `embed: embedText` to `createRetrieverTool`.",
        '',
    ].join('\n');
}
function findMatchingBrace(source, openBraceIndex) {
    let depth = 0;
    for (let i = openBraceIndex; i < source.length; i++) {
        const char = source[i];
        if (char === '{')
            depth++;
        if (char === '}')
            depth--;
        if (depth === 0)
            return i;
    }
    return -1;
}
function insertTypedApiConfigIntoObject(source, objectStartIndex) {
    const openBraceIndex = source.indexOf('{', objectStartIndex);
    if (openBraceIndex < 0) {
        return null;
    }
    const closeBraceIndex = findMatchingBrace(source, openBraceIndex);
    if (closeBraceIndex < 0) {
        return null;
    }
    const objectContent = source.slice(openBraceIndex, closeBraceIndex);
    const expMatch = objectContent.match(/\bexperimental\s*:\s*\{/);
    if (expMatch && typeof expMatch.index === 'number') {
        const absExpBrace = openBraceIndex + expMatch.index + expMatch[0].lastIndexOf('{');
        const expCloseBrace = findMatchingBrace(source, absExpBrace);
        if (expCloseBrace >= 0) {
            const expBefore = source.slice(0, expCloseBrace);
            const expAfter = source.slice(expCloseBrace);
            const insertion = `  typedApi: {\n      enabled: true,\n    },\n  `;
            return `${expBefore}${insertion}${expAfter}`;
        }
    }
    const before = source.slice(0, closeBraceIndex);
    const after = source.slice(closeBraceIndex);
    const insertion = `\n  experimental: {\n    typedApi: {\n      enabled: true,\n    },\n  },`;
    return `${before}${insertion}${after}`;
}
function ensureTypedApiEnabledInConfig(cwd) {
    const tsPath = path_1.default.join(cwd, 'vista.config.ts');
    const jsPath = path_1.default.join(cwd, 'vista.config.js');
    if (!fs_1.default.existsSync(tsPath) && !fs_1.default.existsSync(jsPath)) {
        const configSource = [
            'const config = {',
            '  experimental: {',
            '    typedApi: {',
            '      enabled: true,',
            '    },',
            '  },',
            '};',
            '',
            'export default config;',
            '',
        ].join('\n');
        fs_1.default.writeFileSync(tsPath, configSource, 'utf8');
        return 'created';
    }
    const targetPath = fs_1.default.existsSync(tsPath) ? tsPath : jsPath;
    const source = fs_1.default.readFileSync(targetPath, 'utf8');
    if (/\btypedApi\b/.test(source) && /\benabled\s*:\s*true\b/.test(source)) {
        return 'unchanged';
    }
    const constConfigIndex = source.indexOf('const config');
    if (constConfigIndex >= 0) {
        const updated = insertTypedApiConfigIntoObject(source, constConfigIndex);
        if (updated) {
            fs_1.default.writeFileSync(targetPath, updated, 'utf8');
            return 'updated';
        }
    }
    const exportDefaultIndex = source.indexOf('export default');
    if (exportDefaultIndex >= 0) {
        const updated = insertTypedApiConfigIntoObject(source, exportDefaultIndex);
        if (updated) {
            fs_1.default.writeFileSync(targetPath, updated, 'utf8');
            return 'updated';
        }
    }
    return 'manual';
}
function renderApiInitEntrypoint() {
    return [
        "import { vstack } from 'vista/stack';",
        "import { createRootRouter } from './routers';",
        '',
        'const v = vstack.init();',
        '',
        'export const router = createRootRouter(v);',
        '',
    ].join('\n');
}
function renderRootRouter() {
    return [
        "import type { VStackInstance } from 'vista/stack';",
        "import { healthProcedure } from '../procedures/health';",
        '',
        'export function createRootRouter(v: VStackInstance<any, any>) {',
        '  return v.router({',
        '    health: healthProcedure(v),',
        '  });',
        '}',
        '',
    ].join('\n');
}
function renderProcedure(name, method) {
    const safeName = toCamelCase(name);
    const functionName = `${safeName}Procedure`;
    const procedureMethod = method === 'post' ? 'mutation' : 'query';
    const sampleResult = method === 'post'
        ? "    ok: true,\n    message: 'Mutation executed',"
        : "    ok: true,\n    message: 'Query executed',";
    return [
        "import type { VStackInstance } from 'vista/stack';",
        '',
        `export function ${functionName}(v: VStackInstance<any, any>) {`,
        `  return v.procedure.${procedureMethod}(() => ({`,
        sampleResult,
        '  }));',
        '}',
        '',
    ].join('\n');
}
function renderRouter(name) {
    const pascal = toPascalCase(name);
    const camel = toCamelCase(name);
    return [
        "import type { VStackInstance } from 'vista/stack';",
        '',
        `export function create${pascal}Router(v: VStackInstance<any, any>) {`,
        '  return v.router({',
        `    ${camel}: v.procedure.query(() => ({`,
        `      route: '${toKebabCase(name)}',`,
        '      ok: true,',
        '    })),',
        '  });',
        '}',
        '',
    ].join('\n');
}
/** auth/config v1: the Credentials placeholder accepted any email and password everywhere. */
function renderAuthConfigV1() {
    return [
        "import VistaAuth, { Credentials, GitHub, Google } from 'vista/auth';",
        '',
        'export const { handlers, auth, signIn, signOut, authMiddleware } = VistaAuth({',
        "  pages: { signIn: '/signin' },",
        '  providers: [',
        '    GitHub({}),',
        '    Google({}),',
        '    Credentials({',
        '      authorize: async (credentials) => {',
        "        if (!credentials.email || !credentials.password) return null;",
        '        return { id: credentials.email, email: credentials.email, name: credentials.email };',
        '      },',
        '    }),',
        '  ],',
        '  callbacks: {',
        '    jwt: async ({ token }) => token,',
        '    session: async ({ session }) => session,',
        '    redirect: async ({ url }) => url,',
        '  },',
        '});',
        '',
    ].join('\n');
}
/** auth/config v2: the placeholder sign-in only works in development (fails closed). */
function renderAuthConfig() {
    return [
        "import VistaAuth, { Credentials, GitHub, Google } from 'vista/auth';",
        '',
        'export const { handlers, auth, signIn, signOut, authMiddleware } = VistaAuth({',
        "  pages: { signIn: '/signin' },",
        '  providers: [',
        '    GitHub({}),',
        '    Google({}),',
        '    Credentials({',
        '      // Placeholder: replace with a real user lookup and password check.',
        '      // Until then, any email and password signs in during `vista dev` only.',
        '      // Everywhere else every credentials sign-in is rejected.',
        '      authorize: async (credentials) => {',
        "        if (globalThis.process?.env?.NODE_ENV !== 'development') return null;",
        "        if (!credentials.email || !credentials.password) return null;",
        '        return { id: credentials.email, email: credentials.email, name: credentials.email };',
        '      },',
        '    }),',
        '  ],',
        '  callbacks: {',
        '    jwt: async ({ token }) => token,',
        '    session: async ({ session }) => session,',
        '    redirect: async ({ url }) => url,',
        '  },',
        '});',
        '',
    ].join('\n');
}
function renderAuthRoute(authImportPath = '../../../../auth') {
    return [
        `import { handlers } from '${authImportPath}';`,
        '',
        'export const { GET, POST } = handlers;',
        '',
    ].join('\n');
}
function renderAuthMiddleware(authImportPath = './auth') {
    return [
        `import { authMiddleware } from '${authImportPath}';`,
        '',
        "export default authMiddleware(({ auth, request }) => {",
        '  const pathname = new URL(request.url).pathname;',
        "  if (pathname.startsWith('/account') && !auth) {",
        '    return false;',
        '  }',
        '  return true;',
        '});',
        '',
    ].join('\n');
}
function renderAuthSessionProvider() {
    return [
        "'use client';",
        '',
        "import type { ReactNode } from 'react';",
        "import { SessionProvider } from 'vista/auth/react';",
        '',
        'export function AuthSessionProvider({ children }: { children: ReactNode }) {',
        '  return <SessionProvider>{children}</SessionProvider>;',
        '}',
        '',
    ].join('\n');
}
function renderSignInPage() {
    return [
        "'use client';",
        '',
        "import { useState } from 'react';",
        "import { signIn } from 'vista/auth/react';",
        '',
        'export default function SignInPage() {',
        "  const [email, setEmail] = useState('');",
        "  const [password, setPassword] = useState('');",
        '',
        '  return (',
        '    <main style={{ maxWidth: 360, margin: "4rem auto", display: "grid", gap: 12 }}>',
        '      <h1>Sign in</h1>',
        '      <form',
        '        onSubmit={(event) => {',
        '          event.preventDefault();',
        "          void signIn('credentials', { email, password, callbackUrl: '/account' });",
        '        }}',
        '        style={{ display: "grid", gap: 8 }}',
        '      >',
        '        <input',
        '          type="email"',
        '          name="email"',
        '          placeholder="Email"',
        '          value={email}',
        '          onChange={(event) => setEmail(event.target.value)}',
        '          required',
        '        />',
        '        <input',
        '          type="password"',
        '          name="password"',
        '          placeholder="Password"',
        '          value={password}',
        '          onChange={(event) => setPassword(event.target.value)}',
        '          required',
        '        />',
        '        <button type="submit">Continue with email</button>',
        '      </form>',
        '      <button type="button" onClick={() => void signIn("github", { callbackUrl: "/account" })}>',
        '        Continue with GitHub',
        '      </button>',
        '      <button type="button" onClick={() => void signIn("google", { callbackUrl: "/account" })}>',
        '        Continue with Google',
        '      </button>',
        '    </main>',
        '  );',
        '}',
        '',
    ].join('\n');
}
function renderAccountPage(authImportPath = '../../auth') {
    return [
        "export const dynamic = 'force-dynamic';",
        '',
        `import { auth } from '${authImportPath}';`,
        '',
        'export default async function AccountPage() {',
        '  const session = await auth();',
        '  if (!session?.user) {',
        '    return <p>Not signed in.</p>;',
        '  }',
        '  return (',
        '    <main style={{ maxWidth: 480, margin: "4rem auto" }}>',
        '      <h1>Account</h1>',
        '      <p>Signed in as {session.user.email || session.user.name || session.user.id}</p>',
        '    </main>',
        '  );',
        '}',
        '',
    ].join('\n');
}
function renderEnvExample() {
    return [
        'AUTH_SECRET=',
        'AUTH_GITHUB_ID=',
        'AUTH_GITHUB_SECRET=',
        'AUTH_GOOGLE_ID=',
        'AUTH_GOOGLE_SECRET=',
        '',
    ].join('\n');
}
/**
 * Ensure the AuthSessionProvider import is present. Handles both "vista/theme" and
 * components layout conventions. Falls back to appending an import line when no
 * anchor import is found.
 */
function ensureAuthSessionProviderImport(source, importPath = '../components/auth-session-provider') {
    if (source.includes(`from '${importPath}'`)) {
        return source;
    }
    const importLine = `import { AuthSessionProvider } from '${importPath}';`;
    // Anchor on the existing vista/theme import when present (preserves grouping).
    const themeImportMatch = source.match(/from 'vista\/theme';/);
    if (themeImportMatch && typeof themeImportMatch.index === 'number') {
        const insertAt = themeImportMatch.index + themeImportMatch[0].length;
        return `${source.slice(0, insertAt)}\n${importLine}${source.slice(insertAt)}`;
    }
    // Otherwise insert after the last top-level import statement.
    const importRegex = /^\s*import\s[^;]*;\s*$/gm;
    let lastImportEnd = -1;
    let match;
    while ((match = importRegex.exec(source)) !== null) {
        lastImportEnd = match.index + match[0].length;
    }
    if (lastImportEnd >= 0) {
        return `${source.slice(0, lastImportEnd)}\n${importLine}${source.slice(lastImportEnd)}`;
    }
    // No imports at all — prepend.
    return `${importLine}\n${source}`;
}
/**
 * Insert the AuthSessionProvider as the innermost wrapper around {children}
 * inside a <ThemeProvider> opening/closing pair, tolerating multiline bodies.
 *
 * Strategy: locate `<ThemeProvider ...>` and its matching `</ThemeProvider>`,
 * then replace the body with `<AuthSessionProvider>{children}</AuthSessionProvider>`.
 * If the body already is `{children}` (single or multiline, with surrounding
 * whitespace), we simply wrap. If the body is more complex, we still wrap the
 * whole existing body so session is wired regardless.
 */
function wrapChildrenInsideThemeProvider(source) {
    const openMatch = source.match(/<ThemeProvider(\s[^>]*)?>/);
    if (!openMatch || typeof openMatch.index !== 'number') {
        return null;
    }
    const openTagEnd = openMatch.index + openMatch[0].length;
    const closeIndex = source.indexOf('</ThemeProvider>', openTagEnd);
    if (closeIndex < 0) {
        return null;
    }
    const inner = source.slice(openTagEnd, closeIndex);
    // If already wrapped, bail (caller checks AuthSessionProvider presence first).
    if (inner.includes('<AuthSessionProvider')) {
        return null;
    }
    const before = source.slice(0, openTagEnd);
    const after = source.slice(closeIndex);
    // Preserve the existing inner content (which may be `{children}` or a multiline
    // expression) and wrap it with the AuthSessionProvider.
    const replacement = `${before}<AuthSessionProvider>${inner}</AuthSessionProvider>${after}`;
    return replacement;
}
/**
 * Insert <AuthSessionProvider>{children}</AuthSessionProvider> directly inside the
 * <body> tag when no ThemeProvider is present. Falls back to wrapping {children}
 * usage in the body if a literal <body> tag is not found.
 */
function insertAuthSessionProviderInBody(source) {
    const bodyOpenMatch = source.match(/<body(\s[^>]*)?>/);
    if (bodyOpenMatch && typeof bodyOpenMatch.index === 'number') {
        const bodyTagEnd = bodyOpenMatch.index + bodyOpenMatch[0].length;
        const before = source.slice(0, bodyTagEnd);
        const after = source.slice(bodyTagEnd);
        return `${before}<AuthSessionProvider>{children}</AuthSessionProvider>${after}`;
    }
    // Fallback: wrap the {children} expression inside the default export's return.
    const childrenMatch = source.match(/(\{children\})/);
    if (childrenMatch && typeof childrenMatch.index === 'number') {
        const idx = childrenMatch.index;
        return `${source.slice(0, idx)}<AuthSessionProvider>${childrenMatch[0]}</AuthSessionProvider>${source.slice(idx + childrenMatch[0].length)}`;
    }
    return null;
}
function patchRootWithSessionProvider(cwd) {
    const resolvedAppDir = (0, app_dir_1.resolveAppDir)(cwd);
    let absolutePath = path_1.default.join(resolvedAppDir, 'root.tsx');
    if (!fs_1.default.existsSync(absolutePath)) {
        const layoutPath = path_1.default.join(resolvedAppDir, 'layout.tsx');
        if (fs_1.default.existsSync(layoutPath)) {
            absolutePath = layoutPath;
        }
        else {
            return { path: absolutePath, patched: false };
        }
    }
    const source = fs_1.default.readFileSync(absolutePath, 'utf8');
    if (source.includes('AuthSessionProvider')) {
        return { path: absolutePath, patched: false };
    }
    let next = null;
    if (source.includes('<ThemeProvider')) {
        next = wrapChildrenInsideThemeProvider(source);
    }
    else {
        next = insertAuthSessionProviderInBody(source);
    }
    if (next === null || next === source) {
        return { path: absolutePath, patched: false };
    }
    const resolvedComponentsDir = (0, app_dir_1.resolveComponentsDir)(cwd);
    const providerPathNoExt = path_1.default.join(resolvedComponentsDir, 'auth-session-provider');
    const providerImportPath = getRelativeImportPath(path_1.default.dirname(absolutePath), providerPathNoExt);
    next = ensureAuthSessionProviderImport(next, providerImportPath);
    fs_1.default.writeFileSync(absolutePath, next, 'utf8');
    return { path: absolutePath, patched: true };
}
function renderSeoRobots() {
    return [
        "import { robots } from 'vista/metadata';",
        '',
        'const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.VISTA_SITE_URL || \'http://localhost:3003\';',
        '',
        'export default function robotsTxt() {',
        '  return robots({',
        "    rules: {",
        "      userAgent: '*',",
        "      allow: '/',",
        '    },',
        '    sitemap: `${siteUrl}/sitemap.xml`,',
        '    host: new URL(siteUrl).host,',
        '  });',
        '}',
        '',
    ].join('\n');
}
function renderSeoSitemap() {
    return [
        "import { sitemap } from 'vista/metadata';",
        '',
        'const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.VISTA_SITE_URL || \'http://localhost:3003\';',
        '',
        'export default function sitemapXml() {',
        '  return sitemap([',
        '    {',
        '      url: siteUrl,',
        '      lastModified: new Date(),',
        "      changeFrequency: 'weekly',",
        '      priority: 1,',
        '    },',
        '  ]);',
        '}',
        '',
    ].join('\n');
}
function renderSeoManifest() {
    return [
        "import { manifest } from 'vista/metadata';",
        '',
        'export default function webManifest() {',
        '  return manifest({',
        "    name: 'My Vista App',",
        "    short_name: 'Vista App',",
        "    description: 'Built with Vista Framework',",
        "    start_url: '/',",
        "    display: 'standalone',",
        "    background_color: '#ffffff',",
        "    theme_color: '#111111',",
        '    icons: [',
        '      {',
        "        src: '/favicon.ico',",
        "        sizes: 'any',",
        "        type: 'image/x-icon',",
        '      },',
        '    ],',
        '  });',
        '}',
        '',
    ].join('\n');
}
/**
 * Every whole file `vista g` writes, by template id. Bump a template's `version`
 * whenever its output changes, so apps generated earlier learn about it.
 */
exports.GENERATED_TEMPLATES = {
    'api/typed-entry': { version: 1, render: () => renderApiInitEntrypoint() },
    'api/root-router': { version: 1, render: () => renderRootRouter() },
    'api/router': { version: 1, render: (args) => renderRouter(args.name) },
    'api/procedure': {
        version: 1,
        render: (args) => renderProcedure(args.name, args.method === 'post' ? 'post' : 'get'),
    },
    'agent/agent': { version: 1, render: (args) => renderAgent(args.name) },
    'agent/route': { version: 1, render: (args) => renderAgentRoute(args.name) },
    'agent/guide': { version: 1, render: () => renderAppAgentsGuide() },
    'auth/config': { version: 2, render: () => renderAuthConfig(), history: { 1: () => renderAuthConfigV1() } },
    'auth/route': { version: 1, render: (args) => renderAuthRoute(args.authImportPath) },
    'auth/middleware': { version: 1, render: (args) => renderAuthMiddleware(args.authImportPath) },
    'auth/session-provider': { version: 1, render: () => renderAuthSessionProvider() },
    'auth/signin-page': { version: 1, render: () => renderSignInPage() },
    'auth/account-page': { version: 1, render: (args) => renderAccountPage(args.authImportPath) },
    'seo/robots': { version: 1, render: () => renderSeoRobots() },
    'seo/sitemap': { version: 1, render: () => renderSeoSitemap() },
    'seo/manifest': { version: 1, render: () => renderSeoManifest() },
};
/**
 * Fixes in generated templates that existing apps need to apply. Add an entry
 * when a template version fixes a bug; `critical` stops `vista build` until the
 * app has the fix (or passes --allow-outdated-generated).
 */
exports.GENERATED_ADVISORIES = [
    {
        id: 'VISTA-GEN-2026-001',
        template: 'auth/config',
        fixedIn: 2,
        severity: 'critical',
        summary: 'The placeholder Credentials sign-in accepted any email and password, in production too. It now works in development only.',
    },
];
/** Writes generated files and records the ones it creates in the manifest. */
function createGeneratedWriter(cwd, templates) {
    const manifest = (0, generated_manifest_1.readGeneratedManifest)(cwd) ?? (0, generated_manifest_1.emptyGeneratedManifest)();
    let changed = false;
    return {
        write(relativePath, templateId, args = {}) {
            const template = templates[templateId];
            const content = template.render(args);
            const result = writeFileIfMissing(cwd, relativePath, content);
            if (result.created) {
                manifest.files[(0, generated_manifest_1.toManifestPath)(cwd, result.path)] = {
                    template: templateId,
                    templateVersion: template.version,
                    args,
                    hash: (0, generated_manifest_1.hashGeneratedContent)(content),
                };
                changed = true;
            }
            return result;
        },
        save() {
            if (changed)
                (0, generated_manifest_1.writeGeneratedManifest)(cwd, manifest);
        },
    };
}
/** How much of a template a file must contain to count as generated from it. */
const ADOPT_MIN_SIMILARITY = 0.6;
function listEntries(dir) {
    try {
        return fs_1.default.readdirSync(dir, { withFileTypes: true });
    }
    catch {
        return [];
    }
}
/** Files at the paths `vista g` writes to, with the inputs each template would use there. */
function findAdoptionCandidates(cwd) {
    const appDir = (0, app_dir_1.resolveAppDir)(cwd);
    const componentsDir = (0, app_dir_1.resolveComponentsDir)(cwd);
    const candidates = [];
    const add = (absolutePath, template, argOptions = [{}]) => {
        try {
            if (fs_1.default.statSync(absolutePath).isFile()) {
                candidates.push({ file: (0, generated_manifest_1.toManifestPath)(cwd, absolutePath), template, argOptions });
            }
        }
        catch {
            // not there
        }
    };
    add(path_1.default.join(appDir, 'api', 'typed.ts'), 'api/typed-entry');
    const routersDir = path_1.default.join(appDir, 'api', 'routers');
    for (const entry of listEntries(routersDir)) {
        if (!entry.isFile() || !entry.name.endsWith('.ts'))
            continue;
        const name = entry.name.slice(0, -3);
        if (name === 'index')
            add(path_1.default.join(routersDir, entry.name), 'api/root-router');
        else
            add(path_1.default.join(routersDir, entry.name), 'api/router', [{ name }]);
    }
    const proceduresDir = path_1.default.join(appDir, 'api', 'procedures');
    for (const entry of listEntries(proceduresDir)) {
        if (!entry.isFile() || !entry.name.endsWith('.ts'))
            continue;
        const name = entry.name.slice(0, -3);
        add(path_1.default.join(proceduresDir, entry.name), 'api/procedure', [
            { name, method: 'get' },
            { name, method: 'post' },
        ]);
    }
    for (const entry of listEntries(path_1.default.join(appDir, 'agents'))) {
        if (entry.isDirectory())
            add(path_1.default.join(appDir, 'agents', entry.name, 'agent.ts'), 'agent/agent', [{ name: entry.name }]);
    }
    for (const entry of listEntries(path_1.default.join(appDir, 'api', 'agents'))) {
        if (entry.isDirectory()) {
            add(path_1.default.join(appDir, 'api', 'agents', entry.name, 'route.ts'), 'agent/route', [{ name: entry.name }]);
        }
    }
    add(path_1.default.join(appDir, 'AGENTS.md'), 'agent/guide');
    const authFile = ['auth.ts', path_1.default.join('src', 'auth.ts')]
        .map((file) => path_1.default.join(cwd, file))
        .find((file) => fs_1.default.existsSync(file));
    const authNoExt = authFile ? authFile.slice(0, -3) : path_1.default.join(cwd, 'auth');
    if (authFile)
        add(authFile, 'auth/config');
    const authRouteDir = path_1.default.join(appDir, 'api', 'auth', '[...vista]');
    add(path_1.default.join(authRouteDir, 'route.ts'), 'auth/route', [
        { authImportPath: getRelativeImportPath(authRouteDir, authNoExt) },
    ]);
    for (const file of ['middleware.ts', path_1.default.join('src', 'middleware.ts')]) {
        const absolutePath = path_1.default.join(cwd, file);
        add(absolutePath, 'auth/middleware', [
            { authImportPath: getRelativeImportPath(path_1.default.dirname(absolutePath), authNoExt) },
        ]);
    }
    add(path_1.default.join(componentsDir, 'auth-session-provider.tsx'), 'auth/session-provider');
    add(path_1.default.join(appDir, 'signin', 'page.tsx'), 'auth/signin-page');
    const accountDir = path_1.default.join(appDir, 'account');
    add(path_1.default.join(accountDir, 'page.tsx'), 'auth/account-page', [
        { authImportPath: getRelativeImportPath(accountDir, authNoExt) },
    ]);
    add(path_1.default.join(appDir, 'robots.ts'), 'seo/robots');
    add(path_1.default.join(appDir, 'sitemap.ts'), 'seo/sitemap');
    add(path_1.default.join(appDir, 'manifest.ts'), 'seo/manifest');
    return candidates;
}
/**
 * Recognise generated files that are not in the manifest yet, such as files from
 * before Vista kept one. An exact match with any known template version is
 * recorded as untouched at that version. A close match is recorded as edited,
 * at the oldest known version, because its real version can't be known: fixes
 * since then are reported until the user reviews them. Other files are skipped.
 */
function findAdoptableFiles(cwd, templates, manifest) {
    const adopted = [];
    for (const candidate of findAdoptionCandidates(cwd)) {
        if (manifest?.files[candidate.file])
            continue;
        const template = templates[candidate.template];
        if (!template)
            continue;
        const content = fs_1.default.readFileSync(path_1.default.join(cwd, candidate.file), 'utf8');
        const contentHash = (0, generated_manifest_1.hashGeneratedContent)(content);
        const versions = (0, generated_manifest_1.templateVersions)(template);
        let exact = null;
        let best = { score: 0, args: candidate.argOptions[0] };
        for (const args of candidate.argOptions) {
            for (const version of versions) {
                const rendered = version.render(args);
                if ((0, generated_manifest_1.hashGeneratedContent)(rendered) === contentHash) {
                    exact = { template: candidate.template, templateVersion: version.version, args, hash: contentHash };
                    break;
                }
                const score = (0, generated_manifest_1.lineSimilarity)(content, rendered);
                if (score > best.score)
                    best = { score, args };
            }
            if (exact)
                break;
        }
        if (exact) {
            adopted.push({ file: candidate.file, entry: exact, state: 'untouched' });
        }
        else if (best.score >= ADOPT_MIN_SIMILARITY) {
            const oldest = versions[versions.length - 1];
            adopted.push({
                file: candidate.file,
                state: 'edited',
                entry: {
                    template: candidate.template,
                    templateVersion: oldest.version,
                    args: best.args,
                    hash: (0, generated_manifest_1.hashGeneratedContent)(oldest.render(best.args)),
                },
            });
        }
    }
    return adopted;
}
/** Record adoptable files in the manifest. Returns what was added. */
function adoptIntoManifest(cwd, templates, log) {
    const manifest = (0, generated_manifest_1.readGeneratedManifest)(cwd);
    const adopted = findAdoptableFiles(cwd, templates, manifest);
    if (adopted.length === 0)
        return adopted;
    const next = manifest ?? (0, generated_manifest_1.emptyGeneratedManifest)();
    for (const item of adopted) {
        next.files[item.file] = item.entry;
        log(`tracked ${item.file} (${item.entry.template} v${item.entry.templateVersion}, ${item.state === 'untouched' ? 'unchanged' : 'edited'})`);
    }
    (0, generated_manifest_1.writeGeneratedManifest)(cwd, next);
    return adopted;
}
function runGeneratedAdopt(cwd, templates, advisories, log) {
    const adopted = adoptIntoManifest(cwd, templates, log);
    if (adopted.length === 0) {
        log('No untracked generated files found.');
        return 0;
    }
    if (adopted.some((item) => item.state === 'edited')) {
        log('Edited files are tracked at the oldest template version, since their exact version is unknown.');
        log('Review any fixes listed below with `vista g update`, then `vista g update --accept <file>`.');
    }
    (0, generated_manifest_1.formatGeneratedReport)((0, generated_manifest_1.checkGeneratedFiles)(cwd, templates, advisories)).forEach((line) => log(line));
    return 0;
}
function runGeneratedUpdate(cwd, args, templates, log, error) {
    // Files generated before Vista kept a manifest are tracked first, so they update too.
    adoptIntoManifest(cwd, templates, log);
    const manifest = (0, generated_manifest_1.readGeneratedManifest)(cwd);
    if (!manifest) {
        log('No generated files found to update.');
        return 0;
    }
    const acceptIndex = args.indexOf('--accept');
    if (acceptIndex !== -1) {
        const target = (args[acceptIndex + 1] || '').replace(/\\/g, '/');
        const entry = manifest.files[target];
        if (!target || !entry) {
            error(`"${target}" is not in ${generated_manifest_1.GENERATED_MANIFEST_FILE}. Example: vista g update --accept middleware.ts`);
            return 1;
        }
        const template = templates[entry.template];
        if (!template) {
            error(`Template ${entry.template} no longer exists.`);
            return 1;
        }
        // Record the new version as applied. The hash stays that of the generated
        // output, so the user's own edits are never treated as safe to overwrite.
        const nextContent = template.render(entry.args);
        manifest.files[target] = { ...entry, templateVersion: template.version, hash: (0, generated_manifest_1.hashGeneratedContent)(nextContent) };
        (0, generated_manifest_1.writeGeneratedManifest)(cwd, manifest);
        log(`accepted ${target} at ${entry.template} v${template.version}`);
        return 0;
    }
    const report = (0, generated_manifest_1.checkGeneratedFiles)(cwd, templates, []);
    if (report.outdated.length === 0) {
        log('All generated files are up to date.');
        return 0;
    }
    for (const item of report.outdated) {
        const template = templates[item.entry.template];
        const nextContent = template.render(item.entry.args);
        const absolutePath = path_1.default.join(cwd, item.file);
        if (item.state === 'untouched') {
            fs_1.default.writeFileSync(absolutePath, nextContent, 'utf8');
            manifest.files[item.file] = {
                ...item.entry,
                templateVersion: template.version,
                hash: (0, generated_manifest_1.hashGeneratedContent)(nextContent),
            };
            log(`updated ${item.file} (${item.entry.template} v${item.entry.templateVersion} -> v${template.version})`);
        }
        else {
            log(`review ${item.file}: you edited it, so apply this change by hand:`);
            const current = fs_1.default.readFileSync(absolutePath, 'utf8');
            for (const line of (0, generated_manifest_1.diffLines)(current, nextContent))
                log(`  ${line}`);
            log(`  then run: vista g update --accept ${item.file}`);
        }
    }
    (0, generated_manifest_1.writeGeneratedManifest)(cwd, manifest);
    return 0;
}
/**
 * Run by `vista dev` and `vista build`. Dev only warns. Build returns
 * `{ blocked: true }` when a critical fix is missing, unless allowOutdated.
 */
function checkGeneratedFilesForCommand(cwd, mode, options = {}) {
    const log = options.log ?? console.warn;
    const error = options.error ?? console.error;
    const templates = options.templates ?? exports.GENERATED_TEMPLATES;
    const advisories = options.advisories ?? exports.GENERATED_ADVISORIES;
    let report;
    const hints = [];
    try {
        const manifest = (0, generated_manifest_1.readGeneratedManifest)(cwd);
        if (manifest) {
            report = (0, generated_manifest_1.checkGeneratedFiles)(cwd, templates, advisories, manifest);
        }
        else {
            // No manifest yet (an app generated before Vista kept one). Files that
            // exactly match an old template version are certainly missing its fixes,
            // so they count like tracked files. Edited look-alikes only get a hint.
            const adoptable = findAdoptableFiles(cwd, templates, null);
            const untouched = adoptable.filter((item) => item.state === 'untouched');
            const inMemory = {
                ...(0, generated_manifest_1.emptyGeneratedManifest)(),
                files: Object.fromEntries(untouched.map((item) => [item.file, item.entry])),
            };
            report = (0, generated_manifest_1.checkGeneratedFiles)(cwd, templates, advisories, inMemory);
            for (const item of adoptable) {
                if (item.state !== 'edited')
                    continue;
                const missing = advisories.some((advisory) => advisory.template === item.entry.template && advisory.fixedIn > item.entry.templateVersion);
                if (missing) {
                    hints.push(`[vista] ${item.file} looks like it came from \`vista g\` and may be missing a security fix. Run \`vista g adopt\` to check it.`);
                }
            }
        }
    }
    catch {
        return { blocked: false };
    }
    const lines = [...(0, generated_manifest_1.formatGeneratedReport)(report), ...hints];
    if (lines.length === 0)
        return { blocked: false };
    if (mode === 'build' && report.hasCritical && !options.allowOutdated) {
        lines.forEach((line) => error(line));
        error('[vista] Build stopped: a critical fix is missing from your generated code.');
        error('[vista] Run `vista g update`, or build anyway with --allow-outdated-generated.');
        return { blocked: true };
    }
    lines.forEach((line) => log(line));
    return { blocked: false };
}
function printGenerateUsage(log) {
    log('Vista generator usage:');
    log('  vista g api-init');
    log('  vista g router <name>');
    log('  vista g procedure <name> [get|post]');
    log('  vista g agent <name>');
    log('  vista g auth');
    log('  vista g seo');
    log('  vista g update [--accept <file>]');
    log('  vista g adopt');
}
async function runGenerateCommand(args, options = {}) {
    const cwd = options.cwd ?? process.cwd();
    const log = options.log ?? console.log;
    const error = options.error ?? console.error;
    const command = (args[0] || '').toLowerCase();
    if (!command || !['api-init', 'router', 'procedure', 'agent', 'auth', 'seo', 'update', 'adopt'].includes(command)) {
        printGenerateUsage(log);
        return 1;
    }
    const templates = options.templates ?? exports.GENERATED_TEMPLATES;
    if (command === 'update') {
        return runGeneratedUpdate(cwd, args.slice(1), templates, log, error);
    }
    if (command === 'adopt') {
        return runGeneratedAdopt(cwd, templates, options.advisories ?? exports.GENERATED_ADVISORIES, log);
    }
    const writer = createGeneratedWriter(cwd, templates);
    // Write generated files into the resolved app/components dirs (supports src/app layout).
    const appDirRelative = path_1.default.relative(cwd, (0, app_dir_1.resolveAppDir)(cwd));
    const componentsDirRelative = path_1.default.relative(cwd, (0, app_dir_1.resolveComponentsDir)(cwd));
    if (command === 'api-init') {
        const writes = [
            writer.write(path_1.default.join(appDirRelative, 'api', 'typed.ts'), 'api/typed-entry'),
            writer.write(path_1.default.join(appDirRelative, 'api', 'routers', 'index.ts'), 'api/root-router'),
            writer.write(path_1.default.join(appDirRelative, 'api', 'procedures', 'health.ts'), 'api/procedure', {
                name: 'health',
                method: 'get',
            }),
        ];
        writer.save();
        const configState = ensureTypedApiEnabledInConfig(cwd);
        writes.forEach((result) => {
            const relativePath = path_1.default.relative(cwd, result.path).replace(/\\/g, '/');
            log(`${result.created ? 'created' : 'skipped'} ${relativePath}`);
        });
        if (configState === 'created') {
            log('created vista.config.ts with experimental.typedApi.enabled = true');
        }
        else if (configState === 'updated') {
            log('updated vista.config.* to enable experimental typed API');
        }
        else if (configState === 'unchanged') {
            log('typed API config already enabled');
        }
        else {
            error('Could not update vista.config automatically. Please enable experimental.typedApi.enabled manually.');
            return 1;
        }
        return 0;
    }
    if (command === 'router') {
        const rawName = args[1];
        if (!rawName) {
            error('Missing router name. Example: vista g router users');
            return 1;
        }
        const safeName = toKebabCase(rawName);
        if (!safeName) {
            error(`Invalid router name "${rawName}".`);
            return 1;
        }
        const result = writer.write(path_1.default.join(appDirRelative, 'api', 'routers', `${safeName}.ts`), 'api/router', {
            name: safeName,
        });
        writer.save();
        const relativePath = path_1.default.relative(cwd, result.path).replace(/\\/g, '/');
        log(`${result.created ? 'created' : 'skipped'} ${relativePath}`);
        return 0;
    }
    if (command === 'procedure') {
        const rawName = args[1];
        if (!rawName) {
            error('Missing procedure name. Example: vista g procedure list-users get');
            return 1;
        }
        const methodArg = (args[2] || 'get').toLowerCase();
        if (methodArg !== 'get' && methodArg !== 'post') {
            error(`Invalid procedure method "${methodArg}". Use "get" or "post".`);
            return 1;
        }
        const safeName = toKebabCase(rawName);
        if (!safeName) {
            error(`Invalid procedure name "${rawName}".`);
            return 1;
        }
        const result = writer.write(path_1.default.join(appDirRelative, 'api', 'procedures', `${safeName}.ts`), 'api/procedure', { name: safeName, method: methodArg });
        writer.save();
        const relativePath = path_1.default.relative(cwd, result.path).replace(/\\/g, '/');
        log(`${result.created ? 'created' : 'skipped'} ${relativePath}`);
        return 0;
    }
    if (command === 'agent') {
        const rawName = args[1];
        if (!rawName) {
            error('Missing agent name. Example: vista g agent support');
            return 1;
        }
        const safeName = toKebabCase(rawName);
        if (!safeName) {
            error(`Invalid agent name "${rawName}".`);
            return 1;
        }
        const agentFile = writer.write(path_1.default.join(appDirRelative, 'agents', safeName, 'agent.ts'), 'agent/agent', {
            name: safeName,
        });
        const routeFile = writer.write(path_1.default.join(appDirRelative, 'api', 'agents', safeName, 'route.ts'), 'agent/route', { name: safeName });
        const guideFile = writer.write(path_1.default.join(appDirRelative, 'AGENTS.md'), 'agent/guide');
        writer.save();
        [agentFile, routeFile, guideFile].forEach((res) => {
            const relativePath = path_1.default.relative(cwd, res.path).replace(/\\/g, '/');
            log(`${res.created ? 'created' : 'skipped'} ${relativePath}`);
        });
        return 0;
    }
    if (command === 'auth') {
        const resolvedAppDir = (0, app_dir_1.resolveAppDir)(cwd);
        const usesSrc = (0, app_dir_1.isSrcAppLayout)(cwd, resolvedAppDir);
        const rootAuthExists = fs_1.default.existsSync(path_1.default.join(cwd, 'auth.ts')) || fs_1.default.existsSync(path_1.default.join(cwd, 'auth.js'));
        const srcAuthExists = fs_1.default.existsSync(path_1.default.join(cwd, 'src', 'auth.ts')) ||
            fs_1.default.existsSync(path_1.default.join(cwd, 'src', 'auth.js'));
        const authDirRelative = (usesSrc && !rootAuthExists) || srcAuthExists ? 'src' : '';
        const authFileRelative = path_1.default.join(authDirRelative, 'auth.ts');
        const authTargetNoExt = path_1.default.join(cwd, authDirRelative, 'auth');
        const rootMiddlewareExists = fs_1.default.existsSync(path_1.default.join(cwd, 'middleware.ts')) ||
            fs_1.default.existsSync(path_1.default.join(cwd, 'middleware.js'));
        const srcMiddlewareExists = fs_1.default.existsSync(path_1.default.join(cwd, 'src', 'middleware.ts')) ||
            fs_1.default.existsSync(path_1.default.join(cwd, 'src', 'middleware.js'));
        const middlewareDirRelative = (usesSrc && !rootMiddlewareExists) || srcMiddlewareExists ? 'src' : '';
        const middlewareFileRelative = path_1.default.join(middlewareDirRelative, 'middleware.ts');
        const middlewareDirAbsolute = path_1.default.join(cwd, middlewareDirRelative);
        const authRouteDirAbsolute = path_1.default.join(cwd, appDirRelative, 'api', 'auth', '[...vista]');
        const accountPageDirAbsolute = path_1.default.join(cwd, appDirRelative, 'account');
        const authImportFromRoute = getRelativeImportPath(authRouteDirAbsolute, authTargetNoExt);
        const authImportFromAccount = getRelativeImportPath(accountPageDirAbsolute, authTargetNoExt);
        const authImportFromMiddleware = getRelativeImportPath(middlewareDirAbsolute, authTargetNoExt);
        const writes = [
            writer.write(authFileRelative, 'auth/config'),
            writer.write(path_1.default.join(appDirRelative, 'api', 'auth', '[...vista]', 'route.ts'), 'auth/route', {
                authImportPath: authImportFromRoute,
            }),
            writer.write(middlewareFileRelative, 'auth/middleware', { authImportPath: authImportFromMiddleware }),
            writer.write(path_1.default.join(componentsDirRelative, 'auth-session-provider.tsx'), 'auth/session-provider'),
            writer.write(path_1.default.join(appDirRelative, 'signin', 'page.tsx'), 'auth/signin-page'),
            writer.write(path_1.default.join(appDirRelative, 'account', 'page.tsx'), 'auth/account-page', {
                authImportPath: authImportFromAccount,
            }),
            writeFileIfMissing(cwd, '.env.example', renderEnvExample()),
        ];
        writer.save();
        writes.forEach((result) => {
            const relativePath = path_1.default.relative(cwd, result.path).replace(/\\/g, '/');
            log(`${result.created ? 'created' : 'skipped'} ${relativePath}`);
        });
        const rootPatch = patchRootWithSessionProvider(cwd);
        const rootRelative = path_1.default.relative(cwd, rootPatch.path).replace(/\\/g, '/');
        log(rootPatch.patched ? `updated ${rootRelative}` : `skipped ${rootRelative}`);
        log('Set AUTH_SECRET, AUTH_GITHUB_ID/SECRET, AUTH_GOOGLE_ID/SECRET in your environment.');
        log('Credentials sign-in POSTs from /signin. OAuth honors callbackUrl. /account is auth-gated.');
        return 0;
    }
    if (command === 'seo') {
        const writes = [
            writer.write(path_1.default.join(appDirRelative, 'robots.ts'), 'seo/robots'),
            writer.write(path_1.default.join(appDirRelative, 'sitemap.ts'), 'seo/sitemap'),
            writer.write(path_1.default.join(appDirRelative, 'manifest.ts'), 'seo/manifest'),
        ];
        writer.save();
        writes.forEach((result) => {
            const relativePath = path_1.default.relative(cwd, result.path).replace(/\\/g, '/');
            log(`${result.created ? 'created' : 'skipped'} ${relativePath}`);
        });
        log('SEO routes: /robots.txt, /sitemap.xml, /manifest.webmanifest');
        log('Set VISTA_SITE_URL (or NEXT_PUBLIC_SITE_URL) for absolute sitemap/robots URLs.');
        return 0;
    }
    printGenerateUsage(log);
    return 1;
}
