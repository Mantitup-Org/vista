"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.GENERATED_MANIFEST_FILE = void 0;
exports.templateVersions = templateVersions;
exports.hashGeneratedContent = hashGeneratedContent;
exports.toManifestPath = toManifestPath;
exports.readGeneratedManifest = readGeneratedManifest;
exports.writeGeneratedManifest = writeGeneratedManifest;
exports.emptyGeneratedManifest = emptyGeneratedManifest;
exports.checkGeneratedFiles = checkGeneratedFiles;
exports.formatGeneratedReport = formatGeneratedReport;
exports.lineSimilarity = lineSimilarity;
exports.diffLines = diffLines;
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
/**
 * The CLI keeps a record of every file `vista g` writes, so a later Vista release
 * can tell an app that its generated code is behind a fix.
 *
 * The record lives in `vista-generated.json` at the project root (commit it), not
 * in a header inside each file, because headers get deleted. Each entry stores the
 * template that produced the file, that template's version, the inputs used to
 * render it, and a hash of exactly what was written. The hash tells an untouched
 * file (safe to replace) from one the user edited (needs a diff).
 */
exports.GENERATED_MANIFEST_FILE = 'vista-generated.json';
const MANIFEST_VERSION = 1;
/** All versions a template can render, newest first. */
function templateVersions(template) {
    const older = Object.entries(template.history ?? {})
        .map(([version, render]) => ({ version: Number(version), render }))
        .filter((item) => item.version < template.version)
        .sort((a, b) => b.version - a.version);
    return [{ version: template.version, render: template.render }, ...older];
}
/** Hash used to compare generated content. CRLF and LF hash the same. */
function hashGeneratedContent(content) {
    const normalized = content.replace(/\r\n/g, '\n');
    return 'sha256:' + crypto_1.default.createHash('sha256').update(normalized, 'utf8').digest('hex');
}
function toManifestPath(cwd, absolutePath) {
    return path_1.default.relative(cwd, absolutePath).replace(/\\/g, '/');
}
function readGeneratedManifest(cwd) {
    const file = path_1.default.join(cwd, exports.GENERATED_MANIFEST_FILE);
    if (!fs_1.default.existsSync(file))
        return null;
    try {
        const parsed = JSON.parse(fs_1.default.readFileSync(file, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || typeof parsed.files !== 'object' || !parsed.files) {
            return null;
        }
        return parsed;
    }
    catch {
        return null;
    }
}
function writeGeneratedManifest(cwd, manifest) {
    const sortedFiles = {};
    for (const key of Object.keys(manifest.files).sort()) {
        sortedFiles[key] = manifest.files[key];
    }
    const output = { version: MANIFEST_VERSION, files: sortedFiles };
    fs_1.default.writeFileSync(path_1.default.join(cwd, exports.GENERATED_MANIFEST_FILE), JSON.stringify(output, null, 2) + '\n', 'utf8');
}
function emptyGeneratedManifest() {
    return { version: MANIFEST_VERSION, files: {} };
}
/**
 * Compare the manifest with the current templates. Files the user deleted, and
 * files whose template no longer exists, are ignored.
 */
function checkGeneratedFiles(cwd, templates, advisories, manifestOverride) {
    const manifest = manifestOverride === undefined ? readGeneratedManifest(cwd) : manifestOverride;
    const outdated = [];
    if (!manifest)
        return { outdated, hasCritical: false };
    for (const [file, entry] of Object.entries(manifest.files)) {
        const template = templates[entry.template];
        if (!template || entry.templateVersion >= template.version)
            continue;
        const absolutePath = path_1.default.join(cwd, file);
        if (!fs_1.default.existsSync(absolutePath))
            continue;
        const current = fs_1.default.readFileSync(absolutePath, 'utf8');
        const state = hashGeneratedContent(current) === entry.hash ? 'untouched' : 'edited';
        const missing = advisories.filter((advisory) => advisory.template === entry.template &&
            advisory.fixedIn > entry.templateVersion &&
            advisory.fixedIn <= template.version);
        outdated.push({ file, entry, currentVersion: template.version, state, advisories: missing });
    }
    outdated.sort((a, b) => a.file.localeCompare(b.file));
    const hasCritical = outdated.some((item) => item.advisories.some((a) => a.severity === 'critical'));
    return { outdated, hasCritical };
}
/** Human-readable lines describing a check report. Empty when nothing is outdated. */
function formatGeneratedReport(report) {
    if (report.outdated.length === 0)
        return [];
    const lines = [];
    const security = report.outdated.filter((item) => item.advisories.length > 0);
    lines.push(security.length > 0
        ? `[vista] ${security.length} generated file(s) are missing a security fix:`
        : `[vista] ${report.outdated.length} generated file(s) are behind the current templates:`);
    for (const item of report.outdated) {
        lines.push(`  ${item.file}  (${item.entry.template} v${item.entry.templateVersion} -> v${item.currentVersion})`);
        for (const advisory of item.advisories) {
            lines.push(`    ${advisory.severity === 'critical' ? 'CRITICAL' : 'warning'}: ${advisory.summary} [${advisory.id}]`);
        }
        lines.push(item.state === 'untouched'
            ? '    unchanged since generated: `vista g update` replaces it safely'
            : '    edited since generated: `vista g update` shows a diff to apply by hand');
    }
    return lines;
}
function lcsLength(a, b) {
    let previous = new Array(b.length + 1).fill(0);
    for (let i = a.length - 1; i >= 0; i--) {
        const current = new Array(b.length + 1).fill(0);
        for (let j = b.length - 1; j >= 0; j--) {
            current[j] = a[i] === b[j] ? previous[j + 1] + 1 : Math.max(previous[j], current[j + 1]);
        }
        previous = current;
    }
    return previous[0];
}
/**
 * Share of the template's non-blank lines that also appear, in order, in the file.
 * 1 means the file contains the whole template; unrelated files score near 0.
 */
function lineSimilarity(file, template) {
    const lines = (text) => text
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    const templateLines = lines(template);
    if (templateLines.length === 0)
        return 0;
    return lcsLength(lines(file), templateLines) / templateLines.length;
}
/**
 * A minimal line diff (LCS) between two texts, in unified-diff style without hunks.
 * Generated files are small, so the quadratic table is fine.
 */
function diffLines(before, after) {
    const a = before.replace(/\r\n/g, '\n').split('\n');
    const b = after.replace(/\r\n/g, '\n').split('\n');
    const rows = a.length + 1;
    const cols = b.length + 1;
    const table = Array.from({ length: rows }, () => new Array(cols).fill(0));
    for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
            table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
        }
    }
    const out = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) {
            out.push(`  ${a[i]}`);
            i++;
            j++;
        }
        else if (table[i + 1][j] >= table[i][j + 1]) {
            out.push(`- ${a[i++]}`);
        }
        else {
            out.push(`+ ${b[j++]}`);
        }
    }
    while (i < a.length)
        out.push(`- ${a[i++]}`);
    while (j < b.length)
        out.push(`+ ${b[j++]}`);
    return out;
}
