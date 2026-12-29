# pyrlyn/site-generator

Shared static-site generator for Pyrlyn project websites. It reads the Obsidian vault in a project's `docs/` folder and writes a Pyrlyn landing-styled site to `website/dist/`. It uses Node.js built-ins only.

The current release is `v1.1.0`.

## Connect a repository

Add these files to the project:

- `website/site.json` pins the generator:

```json
{
  "generator": "pyrlyn/site-generator",
  "version": "v1.1.0"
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
  "version": "v1.1.0",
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
