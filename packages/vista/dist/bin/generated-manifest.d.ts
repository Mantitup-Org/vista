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
export declare const GENERATED_MANIFEST_FILE = "vista-generated.json";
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
export declare function templateVersions(template: TemplateDefinition): Array<{
    version: number;
    render: (args: TemplateArgs) => string;
}>;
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
export declare function hashGeneratedContent(content: string): string;
export declare function toManifestPath(cwd: string, absolutePath: string): string;
export declare function readGeneratedManifest(cwd: string): GeneratedManifest | null;
export declare function writeGeneratedManifest(cwd: string, manifest: GeneratedManifest): void;
export declare function emptyGeneratedManifest(): GeneratedManifest;
/**
 * Compare the manifest with the current templates. Files the user deleted, and
 * files whose template no longer exists, are ignored.
 */
export declare function checkGeneratedFiles(cwd: string, templates: TemplateRegistry, advisories: GeneratedAdvisory[], manifestOverride?: GeneratedManifest | null): GeneratedCheckReport;
/** Human-readable lines describing a check report. Empty when nothing is outdated. */
export declare function formatGeneratedReport(report: GeneratedCheckReport): string[];
/**
 * Share of the template's non-blank lines that also appear, in order, in the file.
 * 1 means the file contains the whole template; unrelated files score near 0.
 */
export declare function lineSimilarity(file: string, template: string): number;
/**
 * A minimal line diff (LCS) between two texts, in unified-diff style without hunks.
 * Generated files are small, so the quadratic table is fine.
 */
export declare function diffLines(before: string, after: string): string[];
