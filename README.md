# pyrlyn/site-generator

Shared static-site generator for Pyrlyn project websites. It reads the Obsidian vault in a project's `docs/` folder and writes a Pyrlyn landing-styled site to `website/dist/`. It uses Node.js built-ins only.

The current release is `v1.1.1`.

## Connect a repository

Add these files to the project:

- `website/site.json` pins the generator (schema: [`site.schema.json`](./site.schema.json)):

```json
{
  "generator": "pyrlyn/site-generator",
  "version": "v1.1.1"
}
```

- `website/build.mjs` is a small shim. It reads that pin, downloads the tag archive into `website/.generator/<version>/` when needed, and builds the site.
- `.github/workflows/website.yml` calls the reusable workflow in `pyrlyn/ci`.

Project names shown on the home page and documentation pages are lowercase. The canonical URL is `https://<repo>.pyrlyn.dev/`.

## Project logo convention

Place the project logo at a single standard path in every repository:

- `assets/logo.svg` — default / light-mode logo (auto-detected with zero config)
- `assets/logo-dark.svg` — optional dark-mode variant

With no extra configuration in `website/site.json`, `pyrlyn/site-generator` automatically detects `assets/logo.svg` (and `assets/logo-dark.svg` if present), copies them to `website/dist/assets/`, and renders the logo:

- inline to the left of the project name in the home page hero (`1em`, aligned with the first line)
- next to the project name in the top header navigation (`20×20`)

If `assets/logo.svg` does not exist and no `logo` override is configured, the generator renders nothing in those spots — no placeholder, no warning, and no build error.

### Optional `logo` override in `website/site.json`

When a repository needs a custom path, `website/site.json` accepts an optional typed `logo` field (validated against [`site.schema.json`](./site.schema.json)):

```json
{
  "generator": "pyrlyn/site-generator",
  "version": "v1.1.1",
  "logo": "brand/logo.svg"
}
```

Or with explicit light and dark variants:

```json
{
  "generator": "pyrlyn/site-generator",
  "version": "v1.1.1",
  "logo": {
    "light": "brand/logo.svg",
    "dark": "brand/logo-dark.svg"
  }
}
```

Explicitly configured paths must stay inside the repository and exist on disk.

### Using the same logo in `README.md`

Use the same `assets/logo.svg` and `assets/logo-dark.svg` files inline, to the left of the project name, in the `README.md` title:

```html
<h1><picture><source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg"><img src="assets/logo.svg" width="32" height="32" align="absmiddle" alt=""></picture> <repo></h1>
```

## Build locally

From the project root, with Node.js 20 or newer:

```bash
node website/build.mjs
python3 -m http.server -d website/dist 4321
```

The first build downloads `pyrlyn/site-generator` at the pinned tag. Later builds reuse `website/.generator/<version>/`. To use an existing checkout instead:

```bash
PYRLYN_SITE_GENERATOR=/path/to/site-generator node website/build.mjs
```

## Tests

```bash
node --test
```

## Update the pinned version

Change `version` in `website/site.json` to the new exact tag, for example `v1.1.1`. Do not pin `main`. Rebuild and commit the version bump.

## CI

The reusable workflow lives in `pyrlyn/ci`, not in this repository. A project workflow calls it, and the generator version still comes from `website/site.json`.
