"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isCliAvailable = isCliAvailable;
exports.runCliCommand = runCliCommand;
exports.extractDeploymentUrl = extractDeploymentUrl;
const child_process_1 = require("child_process");
/**
 * Tokens handed to `cmd.exe /c` are wrapped in double quotes, which makes most
 * metacharacters literal to cmd. However, `.cmd`/`.bat` shims commonly expand
 * `%*`/`%1` unquoted inside their own command lines, where cmd.exe reparses
 * them: `"` ends quoting, `%` runs variable expansion, `!` expands under
 * delayed expansion, `&|<>^()` act as command/pipe/redirection/escape/group
 * metacharacters, CR/LF inject a second command line, and NUL truncates.
 * Anything matching this pattern is rejected (fail closed) rather than escaped.
 */
const WINDOWS_CMD_UNSAFE = /["%!&|<>^()\u0000\r\n]/;
const WINDOWS_SHELL_SHIM = /\.(?:cmd|bat)$/i;
function parseCommand(command) {
    const parts = [];
    let current = '';
    let inQuotes = false;
    let hasToken = false;
    for (const char of command.trim()) {
        if (char === '"') {
            inQuotes = !inQuotes;
            hasToken = true;
            continue;
        }
        if (!inQuotes && /\s/.test(char)) {
            if (hasToken) {
                parts.push(current);
                current = '';
                hasToken = false;
            }
            continue;
        }
        current += char;
        hasToken = true;
    }
    if (hasToken)
        parts.push(current);
    if (parts.length === 0) {
        throw new Error('[vista:deploy] Empty CLI command.');
    }
    return { bin: parts[0], args: parts.slice(1) };
}
/**
 * Resolve `bin` through PATH with the platform's `where`/`which` helper.
 * Returns the first match (on Windows this is the PATHEXT winner, e.g. a
 * `.cmd` shim installed by npm) or undefined when the CLI is not on PATH.
 */
function resolveExecutable(bin, env, cwd) {
    const which = process.platform === 'win32' ? 'where' : 'which';
    const result = (0, child_process_1.spawnSync)(which, [bin], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        env,
        cwd,
    });
    if (result.status !== 0 || typeof result.stdout !== 'string')
        return undefined;
    const first = result.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)[0];
    return first || undefined;
}
function isCliAvailable(command) {
    const { bin } = parseCommand(command);
    const which = process.platform === 'win32' ? 'where' : 'which';
    const result = (0, child_process_1.spawnSync)(which, [bin], { stdio: 'ignore' });
    return result.status === 0;
}
/**
 * A `.cmd`/`.bat` shim is not an executable image: CreateProcess cannot launch it,
 * so it has to go through `cmd.exe`.
 */
function isWindowsShellShim(resolved, bin) {
    return WINDOWS_SHELL_SHIM.test(resolved) || WINDOWS_SHELL_SHIM.test(bin);
}
/** Quote one token for `cmd.exe /c`; null means "cannot be made safe". */
function quoteWindowsToken(token) {
    if (WINDOWS_CMD_UNSAFE.test(token))
        return null;
    // A trailing backslash would escape the closing quote for the child's
    // command-line parser.
    if (token.endsWith('\\'))
        return null;
    return `"${token}"`;
}
function describeSpawnError(bin, error) {
    const code = error.code ? `${error.code}: ` : '';
    return `Failed to run "${bin}": ${code}${error.message || 'unknown spawn failure'}`;
}
function runCliCommand(command, options) {
    if (options.dryRun) {
        return {
            ok: true,
            stdout: '',
            stderr: '',
            command,
        };
    }
    const { bin, args } = parseCommand(command);
    const env = { ...process.env, ...(options.env ?? {}) };
    const isWindows = process.platform === 'win32';
    // Resolve against the merged env/cwd so a CLI found only via options.env.PATH
    // works consistently and Windows shims match the child's PATH.
    const resolved = resolveExecutable(bin, env, options.cwd);
    if (resolved === undefined) {
        return {
            ok: false,
            stdout: '',
            stderr: `CLI not found: ${bin}`,
            command,
            missingCli: true,
        };
    }
    let result;
    if (isWindows && resolved !== undefined && isWindowsShellShim(resolved, bin)) {
        const quoted = [];
        for (const token of [resolved, ...args]) {
            const safe = quoteWindowsToken(token);
            if (safe === null) {
                return {
                    ok: false,
                    stdout: '',
                    stderr: `Refusing to run "${bin}": ${JSON.stringify(token)} cannot be safely quoted for cmd.exe`,
                    command,
                    missingCli: false,
                };
            }
            quoted.push(safe);
        }
        // `/d` skips AutoRun, `/s` strips exactly the outer quote pair we add below,
        // `/c` runs the shim and returns its exit code. Wrapping the entire pre-quoted
        // line in an extra pair of quotes preserves every inner quoted argument
        // (including spaces) when passed with `windowsVerbatimArguments: true`.
        result = (0, child_process_1.spawnSync)(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${quoted.join(' ')}"`], {
            cwd: options.cwd,
            env,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsVerbatimArguments: true,
        });
    }
    else {
        result = (0, child_process_1.spawnSync)(bin, args, {
            cwd: options.cwd,
            env,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
        });
    }
    const stdout = result.stdout ?? '';
    const spawnError = result.error;
    let stderr = result.stderr ?? '';
    let missingCli = false;
    if (spawnError) {
        // Never drop the diagnostic: `spawnSync` reports launch failures through
        // `error` with empty stdout/stderr.
        const detail = describeSpawnError(bin, spawnError);
        const existing = stderr.replace(/\s+$/, '');
        stderr = existing ? `${existing}\n${detail}` : detail;
        // `missingCli` keeps its documented meaning: the CLI is not on PATH. Only
        // claim that when the binary genuinely cannot be resolved right now.
        missingCli =
            spawnError.code === 'ENOENT' && resolveExecutable(bin, env, options.cwd) === undefined;
    }
    return {
        ok: !spawnError && result.status === 0,
        stdout,
        stderr,
        command,
        missingCli,
    };
}
function extractDeploymentUrl(output) {
    const match = output.match(/https?:\/\/[^\s]+/g);
    if (!match || match.length === 0)
        return undefined;
    return match[match.length - 1].replace(/[)\]'"]+$/, '');
}
