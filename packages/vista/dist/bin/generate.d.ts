import { type GeneratedAdvisory, type GeneratedFileEntry, type GeneratedManifest, type TemplateRegistry } from './generated-manifest';
interface RunGenerateOptions {
    cwd?: string;
    log?: (message: string) => void;
    error?: (message: string) => void;
    /** Override the template registry (tests). */
    templates?: TemplateRegistry;
    /** Override the advisory list (tests). */
    advisories?: GeneratedAdvisory[];
}
/**
 * Every whole file `vista g` writes, by template id. Bump a template's `version`
 * whenever its output changes, so apps generated earlier learn about it.
 */
export declare const GENERATED_TEMPLATES: TemplateRegistry;
/**
 * Fixes in generated templates that existing apps need to apply. Add an entry
 * when a template version fixes a bug; `critical` stops `vista build` until the
 * app has the fix (or passes --allow-outdated-generated).
 */
export declare const GENERATED_ADVISORIES: GeneratedAdvisory[];
export interface AdoptedFile {
    file: string;
    entry: GeneratedFileEntry;
    state: 'untouched' | 'edited';
}
/**
 * Recognise generated files that are not in the manifest yet, such as files from
 * before Vista kept one. An exact match with any known template version is
 * recorded as untouched at that version. A close match is recorded as edited,
 * at the oldest known version, because its real version can't be known: fixes
 * since then are reported until the user reviews them. Other files are skipped.
 */
export declare function findAdoptableFiles(cwd: string, templates: TemplateRegistry, manifest: GeneratedManifest | null): AdoptedFile[];
export interface GeneratedCheckOptions {
    allowOutdated?: boolean;
    log?: (message: string) => void;
    error?: (message: string) => void;
    templates?: TemplateRegistry;
    advisories?: GeneratedAdvisory[];
}
/**
 * Run by `vista dev` and `vista build`. Dev only warns. Build returns
 * `{ blocked: true }` when a critical fix is missing, unless allowOutdated.
 */
export declare function checkGeneratedFilesForCommand(cwd: string, mode: 'dev' | 'build', options?: GeneratedCheckOptions): {
    blocked: boolean;
};
export declare function runGenerateCommand(args: string[], options?: RunGenerateOptions): Promise<number>;
export {};
