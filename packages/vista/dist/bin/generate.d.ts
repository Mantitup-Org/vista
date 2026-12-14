import { type GeneratedAdvisory, type TemplateRegistry } from './generated-manifest';
interface RunGenerateOptions {
    cwd?: string;
    log?: (message: string) => void;
    error?: (message: string) => void;
    /** Override the template registry (tests). */
    templates?: TemplateRegistry;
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
