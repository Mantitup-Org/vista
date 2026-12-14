import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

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

export const GENERATED_MANIFEST_FILE = 'vista-generated.json';
const MANIFEST_VERSION = 1;

export type TemplateArgs = Record<string, string>;

export interface GeneratedFileEntry {
  /** Template id, such as `auth/middleware`. */
  template: string;
  /** Version of the template that produced the file. */
  templateVersion: number;
  /** Inputs the template was rendered with, so it can be rendered again. */
  args: TemplateArgs;
  /** Hash of the content the generator wrote, line endings normalised. */
  hash: string;
}

export interface GeneratedManifest {
  version: number;
  /** Keyed by path relative to the project root, with forward slashes. */
  files: Record<string, GeneratedFileEntry>;
}

export interface TemplateDefinition {
  version: number;
  render: (args: TemplateArgs) => string;
  /**
   * Render functions of earlier versions whose output differs from the current
   * one, by version number. Lets `vista g adopt` recognise files generated
   * before Vista kept a manifest.
   */
  history?: Record<number, (args: TemplateArgs) => string>;
}

/** All versions a template can render, newest first. */
export function templateVersions(
  template: TemplateDefinition
): Array<{ version: number; render: (args: TemplateArgs) => string }> {
  const older = Object.entries(template.history ?? {})
    .map(([version, render]) => ({ version: Number(version), render }))
    .filter((item) => item.version < template.version)
    .sort((a, b) => b.version - a.version);
  return [{ version: template.version, render: template.render }, ...older];
}

export type TemplateRegistry = Record<string, TemplateDefinition>;

export type AdvisorySeverity = 'critical' | 'warning';

export interface GeneratedAdvisory {
  id: string;
  template: string;
  /** First template version that contains the fix. */
  fixedIn: number;
  severity: AdvisorySeverity;
  summary: string;
}

export type GeneratedFileState = 'untouched' | 'edited';

export interface OutdatedGeneratedFile {
  file: string;
  entry: GeneratedFileEntry;
  currentVersion: number;
  state: GeneratedFileState;
  advisories: GeneratedAdvisory[];
}

export interface GeneratedCheckReport {
  outdated: OutdatedGeneratedFile[];
  /** True when a missing fix is critical. `vista build` stops on these. */
  hasCritical: boolean;
}

/** Hash used to compare generated content. CRLF and LF hash the same. */
export function hashGeneratedContent(content: string): string {
  const normalized = content.replace(/\r\n/g, '\n');
  return 'sha256:' + crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

export function toManifestPath(cwd: string, absolutePath: string): string {
  return path.relative(cwd, absolutePath).replace(/\\/g, '/');
}

export function readGeneratedManifest(cwd: string): GeneratedManifest | null {
  const file = path.join(cwd, GENERATED_MANIFEST_FILE);
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as GeneratedManifest;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.files !== 'object' || !parsed.files) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeGeneratedManifest(cwd: string, manifest: GeneratedManifest): void {
  const sortedFiles: Record<string, GeneratedFileEntry> = {};
  for (const key of Object.keys(manifest.files).sort()) {
    sortedFiles[key] = manifest.files[key];
  }
  const output = { version: MANIFEST_VERSION, files: sortedFiles };
  fs.writeFileSync(path.join(cwd, GENERATED_MANIFEST_FILE), JSON.stringify(output, null, 2) + '\n', 'utf8');
}

export function emptyGeneratedManifest(): GeneratedManifest {
  return { version: MANIFEST_VERSION, files: {} };
}

/**
 * Compare the manifest with the current templates. Files the user deleted, and
 * files whose template no longer exists, are ignored.
 */
export function checkGeneratedFiles(
  cwd: string,
  templates: TemplateRegistry,
  advisories: GeneratedAdvisory[],
  manifestOverride?: GeneratedManifest | null
): GeneratedCheckReport {
  const manifest = manifestOverride === undefined ? readGeneratedManifest(cwd) : manifestOverride;
  const outdated: OutdatedGeneratedFile[] = [];
  if (!manifest) return { outdated, hasCritical: false };

  for (const [file, entry] of Object.entries(manifest.files)) {
    const template = templates[entry.template];
    if (!template || entry.templateVersion >= template.version) continue;

    const absolutePath = path.join(cwd, file);
    if (!fs.existsSync(absolutePath)) continue;

    const current = fs.readFileSync(absolutePath, 'utf8');
    const state: GeneratedFileState = hashGeneratedContent(current) === entry.hash ? 'untouched' : 'edited';
    const missing = advisories.filter(
      (advisory) =>
        advisory.template === entry.template &&
        advisory.fixedIn > entry.templateVersion &&
        advisory.fixedIn <= template.version
    );
    outdated.push({ file, entry, currentVersion: template.version, state, advisories: missing });
  }

  outdated.sort((a, b) => a.file.localeCompare(b.file));
  const hasCritical = outdated.some((item) => item.advisories.some((a) => a.severity === 'critical'));
  return { outdated, hasCritical };
}

/** Human-readable lines describing a check report. Empty when nothing is outdated. */
export function formatGeneratedReport(report: GeneratedCheckReport): string[] {
  if (report.outdated.length === 0) return [];
  const lines: string[] = [];
  const security = report.outdated.filter((item) => item.advisories.length > 0);
  lines.push(
    security.length > 0
      ? `[vista] ${security.length} generated file(s) are missing a security fix:`
      : `[vista] ${report.outdated.length} generated file(s) are behind the current templates:`
  );
  for (const item of report.outdated) {
    lines.push(`  ${item.file}  (${item.entry.template} v${item.entry.templateVersion} -> v${item.currentVersion})`);
    for (const advisory of item.advisories) {
      lines.push(`    ${advisory.severity === 'critical' ? 'CRITICAL' : 'warning'}: ${advisory.summary} [${advisory.id}]`);
    }
    lines.push(
      item.state === 'untouched'
        ? '    unchanged since generated: `vista g update` replaces it safely'
        : '    edited since generated: `vista g update` shows a diff to apply by hand'
    );
  }
  return lines;
}

function lcsLength(a: string[], b: string[]): number {
  let previous = new Array<number>(b.length + 1).fill(0);
  for (let i = a.length - 1; i >= 0; i--) {
    const current = new Array<number>(b.length + 1).fill(0);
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
export function lineSimilarity(file: string, template: string): number {
  const lines = (text: string) =>
    text
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  const templateLines = lines(template);
  if (templateLines.length === 0) return 0;
  return lcsLength(lines(file), templateLines) / templateLines.length;
}

/**
 * A minimal line diff (LCS) between two texts, in unified-diff style without hunks.
 * Generated files are small, so the quadratic table is fine.
 */
export function diffLines(before: string, after: string): string[] {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      out.push(`- ${a[i++]}`);
    } else {
      out.push(`+ ${b[j++]}`);
    }
  }
  while (i < a.length) out.push(`- ${a[i++]}`);
  while (j < b.length) out.push(`+ ${b[j++]}`);
  return out;
}
