---
category: "cli-workflow"
slug: "create-and-generate"
title: "Create and Generate"
summary: "Use `create-vista-app` for fast project bootstrap, then add new modules with a repeatable CLI-driven workflow."
order: 1
updatedAt: "2026-12-14"
---

## Bootstrap App

```bash
npx create-vista-app@latest
cd my-vista-app
npm run dev
```

In interactive mode, `create-vista-app` now prompts for:

- engine: `default` or `flashpack`
- package manager: `npm`, `pnpm`, `yarn`, or `bun`

Dependencies install automatically by default after scaffold. Use `--skip-install` when you only want the files without downloading packages yet.

The CLI does not copy deploy configs or a `components/` folder. Theme lives in `vista/theme` (`ThemeProvider`, `ThemeScript`, `ThemeToggle`). Run `vista deploy` when you want platform files.

To choose the Rust-first engine during scaffold:

```bash
npx create-vista-app@latest my-vista-app --engine flashpack
```

To pick a package manager explicitly without the prompt:

```bash
npx create-vista-app@latest my-vista-app --package-manager pnpm
```

Shortcut flags also work:

- `--npm`
- `--pnpm`
- `--yarn`
- `--bun`

A new app gets `AGENTS.md` and `CLAUDE.md` at the project root. `AGENTS.md` tells coding agents to read the version-matched guides in `node_modules/vista/docs/` and the workflow skills in `node_modules/vista/skills/` (`vista-dev-loop`, `vista-agent`, `vista-rag`). Pass `--no-agents-md` to skip those two files.

Generated apps always keep the same scripts:

- `npm run dev`
- `npm run build`
- `npm run start`

The selected engine is stored in `vista.config.ts`, so switching engines later is a config change instead of a script rename.

## Generate commands

```bash
vista g api-init
vista g router <name>
vista g procedure <name> [get|post]
vista g agent <name>
vista g auth
vista g seo
vista g update
vista g adopt
```

`vista g auth` writes `auth.ts`, the catch-all auth route, `/signin`, `/account`, fail-closed `middleware.ts`, a `SessionProvider` wrapper, and `.env.example`. The Credentials provider in `auth.ts` is a placeholder: it accepts any email and password during `vista dev` and rejects every sign-in anywhere else, until you replace it with a real user lookup. Set `AUTH_SECRET` before signing in. Credentials sign-in POSTs; OAuth keeps `callbackUrl`.

`vista g seo` writes `app/robots.ts`, `app/sitemap.ts`, and `app/manifest.ts` using `vista/metadata` helpers (`/robots.txt`, `/sitemap.xml`, `/manifest.webmanifest`). New apps from `create-vista-app` already include robots/sitemap and OG defaults — see [Metadata and SEO](/docs/seo/metadata).

## Keeping generated files up to date

Generated files are yours to read and change. Most security logic lives in the `vista` package and updates with it, but a later Vista release can also fix something inside a generated file. To catch that, `vista g` records each file it writes in `vista-generated.json` at the project root. Commit this file.

Each entry stores the template the file came from, the template's version, and a hash of what was written. The hash lets Vista tell a file you never changed from one you edited.

- `vista dev` prints a warning when a generated file is behind its template, and keeps running.
- `vista build` (and `vista deploy`) stops when a **critical** security fix is missing. To build anyway, pass `--allow-outdated-generated` or set `VISTA_ALLOW_OUTDATED_GENERATED=1`.

To apply updates:

```bash
vista g update
```

- Files you never changed are replaced with the new version.
- Files you edited are left alone. Vista prints a diff of what changed in the template so you can apply it by hand, then mark the file as reviewed:

```bash
vista g update --accept middleware.ts
```

### Apps generated before `vista-generated.json`

Older apps have no manifest, but Vista still recognises their generated files by comparing them with every version of each template:

- A file that exactly matches an old template version is treated like a tracked file. If it is missing a critical fix, `vista build` stops.
- A file that looks generated but was edited only gets a hint in `vista dev` and `vista build`, since Vista can't tell whether you already applied the fix.

`vista g update` starts tracking these files automatically before updating them. To only start tracking them, run:

```bash
vista g adopt
```

Edited files are tracked at the oldest template version, because their exact version is unknown. Review the fixes `vista g update` shows for them, then run `vista g update --accept <file>`.

## Typed Starter

Typed starter scaffolds `app/api/typed.ts`, `app/api/routers`, and `app/api/procedures` so your API contract starts strongly typed from day one.

## Suggested Team Workflow

- Create feature route in `app/<feature>/` first.
- Extract shared UI into `components/` only after second reuse.
- Add server logic in `app/api/procedures/` and expose from router.
- Keep release scripts in `package.json` so CI and local run identical commands.

## Related
- [Authentication](/docs/auth/overview)
- [Project Structure](/docs/getting-started/project-structure)
- [Engine Variants: Default vs Flashpack](/docs/reference/engine-variants-default-vs-flashpack)
- [Render Deployment (Recommended)](/docs/deployment/render-deployment)
