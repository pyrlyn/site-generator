<h1><picture><source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg"><img src="assets/logo.svg" width="32" height="32" align="absmiddle" alt=""></picture> pyrlyn/site-generator</h1>

Shared static-site generator for Pyrlyn project websites. It reads the Obsidian vault in a project's `docs/` folder and writes a Pyrlyn landing-styled site to `website/dist/`. The HTML renderer runs on Node.js; a bundled Shiki highlighter renders code at build time and Pagefind provides full-text documentation search.

The current release is `v1.4.0`.

## Connect a repository

Add these files to the project:

- `website/site.json` pins the generator (schema: [`site.schema.json`](./site.schema.json)):

```json
{
  "generator": "pyrlyn/site-generator",
  "version": "v1.4.0"
}
```

- `website/build.mjs` is a small shim. It reads that pin, downloads the tag archive into `website/.generator/<version>/` when needed, and builds the site.
- `.github/workflows/website.yml` calls the reusable workflow in `pyrlyn/ci`.

Project names shown on the home page and documentation pages are lowercase. The canonical URL is `https://<repo>.pyrlyn.dev/`.

## Documentation search

Every generated site with Markdown notes includes a full-text, keyboard-accessible
search dialog. Use the Search control on the documentation bar, the search icon
on the overview page, or Ctrl+K / Command+K. Search respects the same light/dark
theme and uses only same-origin static assets.

The build runs the pinned Pagefind 1.6.0 CLI after rendering the HTML. It indexes
the documentation article content, not navigation, footers, breadcrumbs or the
duplicated documentation home alias. The resulting `website/dist/pagefind/`
directory must be published with the rest of `website/dist/`. URL resolution is
relative to the deployed site, including GitHub Pages project subpaths.

For local/offline builds, install the exact CLI through mise in the generator
checkout (`mise install`), or set `PYRLYN_PAGEFIND_BIN` to the absolute path of a
native Pagefind 1.6.0 executable. The generator uses the pinned mise installation
when available, without searching PATH. Otherwise it invokes the npm CLI bundled
with Node to install `pagefind@1.6.0` into an isolated temporary directory with
lifecycle scripts disabled. Existing consumer build shims and reusable Node CI
need no changes. A first build needs npm access unless the exact CLI is already
installed or cached. For an offline cached build, set `npm_config_offline=true`. Indexing failure is a build
failure and cannot accidentally publish a nonworking search control. Sites with no
notes omit search. Search never contacts an external service at runtime.

## Code blocks

Fenced Markdown code and installation/source-checkout commands share one
renderer. Shiki 4.8.3 tokenizes known language tags at build time, with light and
dark GitHub theme palettes tied to the site's existing theme switch. Plain text,
unsupported language tags and very large snippets stay readable and copyable.
The toolbar is ignored by Pagefind; code remains searchable. Copy uses the
browser clipboard API with a success/failure message and copies only the
rendered literal source (Markdown line endings normalize to LF).

The locked build-time highlighter and its license notices are included in the
generator tag archive, not in published websites. Existing consumer shims and
CI do not need another dependency install. To update or reproduce the bundle,
run from the generator root with Node.js 20+ and its npm:

```sh
npm ci --prefix tools/highlighter --ignore-scripts
node tools/highlighter/rebuild.mjs
```

`node tools/highlighter/rebuild.mjs --check` writes nothing and fails when the committed files are out of
date. Review the lockfile and generated bundle/license changes together. The language
list lives in `tools/highlighter/entry.mjs`; adding a grammar here updates every
consumer without duplicating renderer logic.

## Markdown filenames

Use lowercase Markdown filenames for new documentation (including `readme.md`,
`docs/home.md` and `docs/status.md`). The generator continues to recognize
legacy uppercase names and resolves links case-insensitively. If a checkout
contains case-equivalent Markdown notes, only the lowercase note is rendered;
the build warns about the ignored variants rather than silently overwriting
the route. All documentation URLs remain lowercase.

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
  "version": "v1.4.0",
  "logo": "brand/logo.svg"
}
```

Or with explicit light and dark variants:

```json
{
  "generator": "pyrlyn/site-generator",
  "version": "v1.4.0",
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

[`ci.yml`](./.github/workflows/ci.yml) runs the tests for every pull request that is ready for review and
for every commit on `main`. Drafts and later pushes start nothing; comment `/ci` on the pull request to
run it for the last commit. It also fails when the committed highlighter bundle differs from its source.
Tag a release only on a commit of `main` whose `CI` run passed.

The workflows are generated from `ci/cue`. Change the CUE files, then run:

```bash
bash ci/cue/gen.sh         # write the workflows
bash ci/cue/gen.sh check   # what CI checks
```

## Update the pinned version

Change `version` in `website/site.json` to the new exact tag, for example `v1.4.0`. Do not pin `main`. Rebuild and commit the version bump.

## Release

1. In the last pull request before the release, set the new version in this README: the current release in
   the introduction, every `website/site.json` example and the example in
   [Update the pinned version](#update-the-pinned-version). `grep -n 'v1\.' README.md` lists the places.
2. Run `node --test` on the commit of `main` that will be released.
3. Create the tag `vX.Y.Z` on that commit and publish a GitHub release for it. Projects download the tag
   archive, so never move or reuse a published tag.

## CI

The reusable workflow that builds a project site lives in `pyrlyn/ci`, not in this repository. A project workflow calls it, and the generator version still comes from `website/site.json`.

## Analytics

Every generated page includes the same analytics as the pyrlyn.dev landing: Google Analytics 4
(`G-61CRNDXXYK`) and PostHog (`phc_oirHFL4DjcX7uyo2fmEaiXB3KA25Qyv8HoAbVEv32xkH`, EU host
`https://eu.i.posthog.com`). One GA4 property and one PostHog project cover pyrlyn.dev and every
`<repo>.pyrlyn.dev` site, so a visitor moving between them stays the same visitor. Reports per
project use the hostname (`zkotlin.pyrlyn.dev`, and so on).

### How it works

- `analytics.mjs` builds an inline `<script data-pyrlyn-analytics>` that `build.mjs` writes into the
  `<head>` of every page (home, docs index and each note).
- The bootstrap follows the landing: the `gtag` queue is prepared immediately, and the GA4 and
  PostHog libraries load after the window `load` event, when the browser is idle.
- Before anything else, the script checks `location.hostname`. It returns without loading or
  queueing anything unless the hostname is `pyrlyn.dev` or ends with `.pyrlyn.dev`. Cloudflare Pages
  PR previews (`*.pages.dev`), `localhost`, `*.github.io` and any other host therefore send no
  analytics, even though the snippet is present in their HTML.
- PostHog is initialised with `person_profiles: "identified_only"` (as on the landing) and
  `cross_subdomain_cookie: true`, so the PostHog cookie is shared across `*.pyrlyn.dev`. GA4 uses its
  default cookie domain (`auto`), which already covers subdomains of the same site.
- Google Tag Manager: the landing loads GA4 directly with `gtag.js` and has no GTM container, so no
  GTM container is loaded by default. If `analytics.gtmContainerId` is set, the standard GTM loader
  (`gtm.js?id=GTM-...`) is added behind the same hostname guard.
- The landing has no consent banner, and neither do the project sites.

### Enable, disable and configure

Analytics is on by default with the pyrlyn.dev IDs; nothing needs to be added to a project.
`website/site.json` can change it:

```json
{
  "generator": "pyrlyn/site-generator",
  "version": "v1.4.0",
  "analytics": {
    "enabled": true,
    "gaMeasurementId": "G-61CRNDXXYK",
    "posthogKey": "phc_oirHFL4DjcX7uyo2fmEaiXB3KA25Qyv8HoAbVEv32xkH",
    "posthogHost": "https://eu.i.posthog.com",
    "gtmContainerId": "",
    "allowedDomain": "pyrlyn.dev"
  }
}
```

- Disable all analytics for a project: `"analytics": false` or `"analytics": { "enabled": false }`.
  The snippet is then left out of the HTML.
- Disable one tracker: set its ID to `"off"`, for example `"gaMeasurementId": "off"`.
- Override an ID, the PostHog host, or add a GTM container with the fields above.
- `allowedDomain` changes the hostname rule (the domain itself and its subdomains).
- Invalid values print a warning during the build and fall back to the defaults.

### Test

```bash
node --test
```

The tests check the default IDs, the hostname guard (the snippet runs in a fake browser for
`pyrlyn.dev`, `<repo>.pyrlyn.dev`, `*.pages.dev`, `localhost` and `*.github.io`), the
`website/site.json` options, and a sample site build whose pages must contain the snippet.

To check a real build, build a project and look for the snippet:

```bash
PYRLYN_SITE_GENERATOR=/path/to/site-generator node website/build.mjs
grep -o 'data-pyrlyn-analytics' website/dist/index.html
node scripts/check-site.mjs website/dist
```

Serving `website/dist` locally never sends analytics, because `localhost` fails the hostname guard.

### Limitations

- The guard runs in the browser. The IDs are public and are present in the HTML of every build,
  including previews; only loading and sending are blocked off `*.pyrlyn.dev`.
- A page opened from a `file:` URL or an IP address sends nothing.
- Visitors who block `googletagmanager.com` or PostHog are not counted, as on the landing.
- Changing the IDs for all sites means a new generator release and a version bump in each project.

## Release status

The generator shows the release status of a project on its site, using the same source as the
project README: the shared note `docs/status.md` in the project's `docs/` vault (legacy `docs/Status.md` is supported).

- A project **without a stable release** gets an "In development" banner at the very top of every
  page (home, docs index and each note), above the header.
- A project **with a stable release** gets verified installation instructions from
  `docs/Status.md` immediately after its title and description in the home-page hero. If the note is
  absent, empty, lacks a confirmed release tag or describes a different release, a link to the
  confirmed GitHub release is shown
  instead. No banner is shown.
- A project **with a published prerelease only** retains the "In development" banner and gets an
  explicitly labeled preview installation section. The matching committed preview note or the
  confirmed GitHub prerelease is used; a draft is never promoted.
- A project **with no published releases** gets a prominent GitHub source link, not a guessed
  package-manager command or download. The clone command for development is in a smaller,
  secondary section below the documentation and overview.

### How it works

- `release-status.mjs` asks the GitHub API for the repository releases
  (`GET /repos/{owner}/{repo}/releases`). A release counts as **stable** when it is published (not a
  draft) and not marked as a prerelease. A `0.x` release that is not marked as a prerelease counts
  as stable; tags without a GitHub release do not count.
- The repository is `GITHUB_REPOSITORY` (set by GitHub Actions), otherwise the `origin` remote in
  `.git/config`, otherwise the `repo` value in `docs/site.md`.
- The request sends `GITHUB_TOKEN` (or `GH_TOKEN`) when it is set. Public repositories also work
  without a token. In the website workflow, expose the token to the build step if you want the
  authenticated rate limit: `env: { GITHUB_TOKEN: ${{ github.token }} }`.
- `docs/Status.md` declares the committed status in its frontmatter, which is the offline fallback:

  ```yaml
  ---
  title: Status
  release_status: in-development   # or: stable, prerelease
  release_tag: v1.2.3              # exact stable/prerelease tag
  tags:
    - status
  ---
  ```

  For a project in development the note body is the same "In development" callout as at the top
  of `README.md`. For a stable or prerelease project the note body holds verified end-user
  installation steps in the same order as the near-top installation section in `README.md`:
  Homebrew, then mise when available, then the published GitHub release. Omit unavailable methods.
  Include any genuine platform constraints and versions. Keep clone, compilation and contributor
  instructions in the later development section of README/docs, not in the installation note.
  When GitHub returns a published tag, the note must declare that exact tag; an unversioned
  or mismatched note falls back to the published release link. Offline, an older stable note
  without a tag is still accepted, while a preview note requires its committed tag.
  The generator preserves the authored ordering and never invents an installer command. The old
  `install` value in `docs/site.md` is retained only for an explicit source clone command; move
  any real end-user installer to the release note instead.
- The build prints one line, for example `Release status: in-development (source: github)`.

### Offline behaviour

When the API cannot be reached, answers with an error, or the repository cannot be determined,
the build prints a warning and uses `release_status` from `docs/Status.md`. When that note is
missing too, the status is unknown and the build renders neither the banner nor the install
section. The build never fails because of the release status.

### Enable and disable

The feature is on by default and needs no configuration. Set the environment variable
`PYRLYN_SITE_RELEASE_STATUS=off` for a build to turn it off (`0`, `false`, `no` and `disabled` also
work). It is an environment variable rather than a `website/site.json` key on purpose, so it does
not depend on the `site.json` schema.

`PYRLYN_SITE_GITHUB_API_URL` overrides the API base URL (default `GITHUB_API_URL` or
`https://api.github.com`), which the tests use with a local fake API.

### Test

```bash
node --test
```

`tests/release-status.test.mjs` checks stable-release detection (drafts, prereleases, `0.x`),
repository detection, the disable switch, the offline fallback, and sample builds against a local
fake GitHub API: the banner on every page, the install section on the home page, the fallback to
`docs/Status.md` when the API fails, and the disabled build.

### Limitations

- The status is decided at build time. A new release does not change a published site until the
  site is rebuilt.
- Only the first 100 releases returned by the API are inspected.
- A published release without a matching `docs/Status.md` gets the GitHub release link rather
  than a fabricated package-manager command.
- The banner and the install section appear only on sites built with a generator version that
  includes this feature; projects keep their pinned version in `website/site.json` until it is
  bumped.
- Links in `docs/Status.md` are rendered as on its docs page, relative to the site root. Use
  wikilinks or links to notes in `docs/`; links to repository files outside `docs/` are not
  rewritten to GitHub.
