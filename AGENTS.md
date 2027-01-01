# AGENTS.md

Before changing this repository, read and follow the current
[Pyrlyn organization policy](https://github.com/pyrlyn/.github/blob/main/docs/Home.md),
including its Markdown filename rule. Apply only
[engineering profiles](https://github.com/pyrlyn/.github/blob/main/docs/profiles/index.md)
relevant to the work.

Follow any more-specific project or nested agent instructions. Do not silently override
mandatory safety or owner-approval rules. If the applicable instructions conflict or the
canonical policy is unavailable for a policy-sensitive change, ask the maintainer.

If an AGENTS.md or CLAUDE.md exists higher in the tree, follow it too; on conflict, ask the creator.

## What this repo is

The shared static-site generator of the Pyrlyn project websites. A project pins a tag of it in
`website/site.json`, so a change reaches a site only after a release and a version bump there.
The generator has no runtime npm dependencies: it runs from the tag archive with Node.js 20 or newer.

| Path | Role |
| --- | --- |
| `build.mjs` | Entry point: reads the project and writes `website/dist/` |
| `lib/`, `analytics.mjs`, `release-status.mjs` | Parts of the build |
| `shim-build.mjs` | The `website/build.mjs` that each project copies |
| `site.schema.json` | Schema of `website/site.json` |
| `assets/` | Theme, page script and logo |
| `lib/vendor/` | Generated highlighter bundle; edit `tools/highlighter/` instead |
| `scripts/check-site.mjs` | Check of a built site |

## Commands

```bash
node --test   # the tests; the first run downloads the pinned Pagefind from npm
```

To rebuild the highlighter bundle, see [Code blocks](README.md#code-blocks). To make a release, see
[Release](README.md#release).
