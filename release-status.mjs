// Release status for generated sites: "In development" banner or the install section.
// Reads docs/status.md (or a legacy case variant) and asks the GitHub API whether the repository
// has a stable (published, non-prerelease) release. Uses Node.js built-ins only.

export const STATUS_NOTE = "status.md";
export const IN_DEVELOPMENT = "in-development";
export const STABLE = "stable";
export const PRERELEASE = "prerelease";

const API_TIMEOUT_MS = 10_000;
const RELEASES_PER_PAGE = 100;
const OFF_VALUES = new Set(["off", "0", "false", "no", "disabled"]);

/** True when PYRLYN_SITE_RELEASE_STATUS disables the feature (off, 0, false, no, disabled). */
export function releaseStatusDisabled(env) {
  const value = String(env.PYRLYN_SITE_RELEASE_STATUS ?? "").trim().toLowerCase();
  return OFF_VALUES.has(value);
}

/**
 * GitHub "owner/repo" of the project: GITHUB_REPOSITORY (set by GitHub Actions),
 * else the origin remote in .git/config, else null.
 */
export function detectGitHubRepository(env, gitConfigText) {
  const fromEnv = String(env.GITHUB_REPOSITORY ?? "").trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(fromEnv)) return fromEnv;
  if (gitConfigText) {
    const m = gitConfigText.match(/url\s*=\s*(?:git@github\.com:|https:\/\/github\.com\/|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\s*$/m);
    if (m) return m[1] + "/" + m[2];
  }
  return null;
}

/**
 * Picks the newest stable release from a GitHub releases list.
 * Stable means published (not a draft) and not marked as a prerelease.
 * Returns { stable: true, tag, publishedAt } or { stable: false }.
 */
export function pickStableRelease(releases) {
  if (!Array.isArray(releases)) return { stable: false };
  const stable = releases.filter((r) => r && !r.draft && !r.prerelease);
  if (!stable.length) return { stable: false };
  stable.sort((a, b) => String(b.published_at || b.created_at || "").localeCompare(String(a.published_at || a.created_at || "")));
  return { stable: true, tag: stable[0].tag_name || "", publishedAt: stable[0].published_at || null };
}

/** A published preview is usable, but it never makes the project stable. */
function pickPrereleaseTag(releases) {
  if (!Array.isArray(releases)) return "";
  const previews = releases.filter((r) => r && !r.draft && r.prerelease === true && r.tag_name);
  previews.sort((a, b) => String(b.published_at || b.created_at || "").localeCompare(String(a.published_at || a.created_at || "")));
  return previews[0]?.tag_name || "";
}

/**
 * Asks the GitHub API for the repository releases.
 * Returns { ok: true, releases } or { ok: false, reason }. Never throws.
 */
export async function fetchReleases(repository, env, fetchImpl = fetch) {
  const base = String(env.PYRLYN_SITE_GITHUB_API_URL || env.GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");
  const url = base + "/repos/" + repository + "/releases?per_page=" + RELEASES_PER_PAGE;
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "pyrlyn-site-generator",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = env.GITHUB_TOKEN || env.GH_TOKEN;
  if (token) headers.Authorization = "Bearer " + token;
  try {
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    if (!response.ok) return { ok: false, reason: "HTTP " + response.status };
    const data = await response.json();
    if (!Array.isArray(data)) return { ok: false, reason: "unexpected response" };
    return { ok: true, releases: data };
  } catch (error) {
    return { ok: false, reason: String(error && error.message ? error.message : error) };
  }
}

/** Minimal frontmatter reader for docs/Status.md (flat key: value pairs). */
export function readStatusFrontmatter(raw) {
  const m = String(raw).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: String(raw) };
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (kv) data[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return { data, body: String(raw).slice(m[0].length) };
}

/**
 * Decides the release status.
 * statusNote: { data, body } of docs/Status.md, or null when the file does not exist.
 * api: result of fetchReleases, or null when the API was not queried.
 * Returns { state: "in-development" | "stable" | "unknown", source, tag }
 * with a prereleaseTag when a published preview is available.
 */
export function decideReleaseStatus(statusNote, api) {
  if (api && api.ok) {
    const picked = pickStableRelease(api.releases);
    if (picked.stable) return { state: STABLE, source: "github", tag: picked.tag || "" };
    return { state: IN_DEVELOPMENT, source: "github", tag: "", prereleaseTag: pickPrereleaseTag(api.releases) };
  }
  const declared = statusNote ? String(statusNote.data.release_status || "").trim().toLowerCase() : "";
  if (declared === STABLE || declared === IN_DEVELOPMENT) {
    return { state: declared, source: statusNote.sourcePath || "docs/Status.md", tag: statusNote.data.release_tag || "" };
  }
  if (declared === PRERELEASE) {
    return { state: IN_DEVELOPMENT, source: statusNote.sourcePath || "docs/Status.md", tag: "", prereleaseTag: statusNote.data.release_tag || "" };
  }
  return { state: "unknown", source: "none", tag: "" };
}

export const BANNER_TEXT = "In development. This project has no stable release yet.";

/** HTML for the banner shown at the top of every page. */
export function bannerHtml(repoUrl, hasPreview = false) {
  const link = repoUrl
    ? ' <a href="' + escapeAttr(repoUrl.replace(/\/$/, "") + (hasPreview ? "/releases" : "")) +
      '" target="_blank" rel="noopener noreferrer">' + (hasPreview ? "Preview releases" : "View source on GitHub") + '</a>'
    : "";
  return (
    '<div class="release-banner" role="status" data-release-status="in-development" ' +
    'style="padding:10px 16px;text-align:center;font-size:.92rem;border-bottom:1px solid rgba(127,127,127,.25);background:rgba(251,191,36,.14);">' +
    "<strong>In development.</strong> This project has no stable release yet." + link +
    "</div>"
  );
}

function escapeAttr(s) {
  return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
