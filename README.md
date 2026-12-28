# pyrlyn/site-generator

Shared static-site generator for Pyrlyn project websites. It reads the Obsidian vault in a project's `docs/` folder and writes a Pyrlyn landing-styled site to `website/dist/`. It uses Node.js built-ins only.

The current release is `v1.0.0`.

## Connect a repository

Add these files to the project:

- `website/site.json` pins the generator:

```json
{
  "generator": "pyrlyn/site-generator",
  "version": "v1.0.0"
}
```

- `website/build.mjs` is a small shim. It reads that pin, checks out the tag into `website/.generator/<version>/` when needed, and builds the site.
- `.github/workflows/website.yml` calls the reusable workflow in `pyrlyn/ci`.

Project names shown on the home page and documentation pages are lowercase. The canonical URL is `https://<repo>.pyrlyn.dev/`.

## Build locally

From the project root, with Node.js 20 or newer:

```bash
node website/build.mjs
python3 -m http.server -d website/dist 4321
```

The first build clones `pyrlyn/site-generator` at the pinned tag. Later builds reuse `website/.generator/<version>/`. To use an existing checkout instead:

```bash
PYRLYN_SITE_GENERATOR=/path/to/site-generator node website/build.mjs
```

## Update the pinned version

Change `version` in `website/site.json` to the new exact tag, for example `v1.1.0`. Do not pin `main`. Rebuild and commit the version bump.

## CI

The reusable workflow lives in `pyrlyn/ci`, not in this repository. A project workflow calls it, and the generator version still comes from `website/site.json`.
