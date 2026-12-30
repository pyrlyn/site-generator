#!/usr/bin/env node
// Static GitHub Pages generator for Pyrlyn open-source projects.
// Connects to the repository's Obsidian vault in ../docs/ and emits ../website/dist/.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { indexDocumentation } from "./lib/search-index.mjs";
import { loadSiteConfig, resolveProjectLogo } from "./lib/site-config.mjs";
import { analyticsHeadTag, resolveAnalyticsConfig } from "./analytics.mjs";
import {
  bannerHtml,
  decideReleaseStatus,
  detectGitHubRepository,
  fetchReleases,
  readStatusFrontmatter,
  releaseStatusDisabled,
  IN_DEVELOPMENT,
  STABLE,
  PRERELEASE,
} from "./release-status.mjs";

const GENERATOR_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.resolve(process.env.PYRLYN_SITE_ROOT || process.cwd());
const WEBSITE_DIR = path.join(REPO_DIR, "website");
const DOCS_DIR = path.join(REPO_DIR, "docs");
const OBSIDIAN_DIR = path.join(REPO_DIR, ".obsidian");
const DIST_DIR = path.join(WEBSITE_DIR, "dist");
const ASSETS_SRC = path.join(GENERATOR_DIR, "assets");

const ACCENTS = [
  { dark: "#4c8dff", dark2: "#3ee6c4", light: "#2f6bdb" },
  { dark: "#3ee6c4", dark2: "#4c8dff", light: "#0d9488" },
  { dark: "#ff8a5c", dark2: "#fbbf24", light: "#d95d2b" },
  { dark: "#a78bfa", dark2: "#38bdf8", light: "#6d28d9" },
  { dark: "#38bdf8", dark2: "#3ee6c4", light: "#0284c7" },
  { dark: "#34d399", dark2: "#38bdf8", light: "#059669" },
];

const ASSET_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".avif"]);
const SKIP_DIRS = new Set(["ru", "uk", "screenshots", ".git", "node_modules", "build", "dist", ".obsidian"]);

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function lowerProject(text, project) {
  if (!project) return String(text);
  const esc = project.replace(/[.*+?^${}()|[\]\\]/g, "\\function slugify(s) {");
  return String(text).replace(new RegExp("(?<![\\w-])" + esc + "(?![\\w-])", "gi"), project.toLowerCase());
}

function slugify(s) {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9\u0400-\u04ff]+/gi, "-")
    .replace(/^-+|-+$/g, "") || "section";
}

function hashIndex(name, len) {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % len;
}

function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: raw };
  const data = {};
  let currentKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const arrItem = line.match(/^\s+-\s+(.*)$/);
    if (arrItem && currentKey) {
      if (!Array.isArray(data[currentKey])) data[currentKey] = [];
      data[currentKey].push(arrItem[1].trim().replace(/^["']|["']$/g, ""));
      continue;
    }
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (kv) {
      currentKey = kv[1];
      const val = kv[2].trim();
      if (val === "") {
        data[currentKey] = [];
      } else if (val.startsWith("[") && val.endsWith("]")) {
        data[currentKey] = val.slice(1, -1).split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
      } else {
        data[currentKey] = val.replace(/^["']|["']$/g, "");
      }
    }
  }
  return { data, body: raw.slice(m[0].length) };
}

function stripInlineMd(s) {
  return String(s)
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]#]+)(?:#[^\]]+)?\]\]/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function firstParagraph(md) {
  const lines = md.split(/\r?\n/);
  let inCode = false;
  let buf = [];
  for (const line of lines) {
    if (line.trim().startsWith("```")) { inCode = !inCode; continue; }
    if (inCode) continue;
    const t = line.trim();
    if (!t) {
      if (buf.length) break;
      continue;
    }
    if (/^(#|<!--|<h1|<p align|<div|<picture|!\[|\[!\[|>|\||---|===|-\s|\*\s|\d+\.\s)/.test(t)) {
      if (buf.length) break;
      continue;
    }
    buf.push(t);
  }
  const clean = stripInlineMd(buf.join(" ")).replace(/[,:;]+$/, "");
  return clean.length > 220 ? clean.slice(0, 217).replace(/\s+\S*$/, "").replace(/[,:;]+$/, "") + "…" : clean;
}

function firstHeading(md) {
  const m = md.match(/^#\s+(.+)$/m);
  return m ? stripInlineMd(m[1]) : null;
}

// Case-insensitive filesystems can make existsSync(lowercase) report a
// legacy uppercase file. Enumerate actual names so source paths remain exact.
function preferredMarkdown(entries, filename) {
  const candidates = entries.filter((entry) => entry.name.toLowerCase() === filename);
  return candidates.find((entry) => entry.name === filename) ||
    candidates.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)[0] || null;
}

function rootMarkdown(dir, filename) {
  if (!fs.existsSync(dir)) return null;
  const entry = preferredMarkdown(fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile()), filename);
  return entry ? path.join(dir, entry.name) : null;
}

function dedupeCaseEquivalentNotes(notes) {
  const groups = new Map();
  for (const note of notes) {
    const key = note.rel.toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...note, name: note.rel });
  }
  return Array.from(groups, ([key, group]) => {
    const { name: _, ...note } = preferredMarkdown(group, key);
    if (group.length > 1) console.warn(`Documentation filename collision: using ${note.rel}; ignored ${group.filter((entry) => entry.rel !== note.rel).map((entry) => entry.rel).join(", ")}`);
    return note;
  });
}

function walkDocs(dir, rel = "", out = { notes: [], assets: [] }) {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name.toLowerCase())) continue;
      walkDocs(full, r, out);
    } else if (e.isFile()) {
      const ext = path.extname(e.name).toLowerCase();
      if (ext === ".md") {
        if (r.toLowerCase() === "site.md") continue;
        out.notes.push({ full, rel: r });
      } else if (ASSET_EXTS.has(ext)) {
        out.assets.push({ full, rel: r });
      }
    }
  }
  return out;
}

function noteSlug(rel) {
  return rel
    .replace(/\.md$/i, "")
    .split("/")
    .map((seg) => slugify(seg))
    .join("/");
}

function relHref(fromDir, toPath) {
  const r = path.posix.relative(fromDir || ".", toPath);
  return r || "./";
}

function renderInline(text, ctx) {
  const codeSpans = [];
  let s = text.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSpans.push(`<code>${escapeHtml(code)}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  // Obsidian image/file embeds ![[file.png]]
  s = s.replace(/!\[\[([^\]]+)\]\]/g, (_, rawTarget) => {
    const [target, alt] = rawTarget.split("|").map((x) => x.trim());
    const asset = ctx.resolveAsset(target);
    if (asset) {
      const src = relHref(ctx.currentDir, `docs/${asset}`);
      return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt || path.basename(target))}" loading="lazy">`;
    }
    return `<span class="wikilink--unresolved">${escapeHtml(alt || target)}</span>`;
  });

  // Obsidian wikilinks [[Target#Heading|Label]]
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_, inner) => {
    const [left, alias] = inner.split("|").map((x) => x.trim());
    const [targetRaw, headingRaw] = left.split("#").map((x) => x.trim());
    const label = alias || (headingRaw ? `${targetRaw || ""} › ${headingRaw}`.replace(/^ › /, "") : targetRaw);
    if (!targetRaw && headingRaw) {
      return `<a href="#${slugify(headingRaw)}">${escapeHtml(label)}</a>`;
    }
    const targetNote = ctx.resolveNote(targetRaw);
    if (targetNote) {
      ctx.onLink(targetNote.slug);
      const href = relHref(ctx.currentDir, `docs/${targetNote.slug}.html`) + (headingRaw ? `#${slugify(headingRaw)}` : "");
      return `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
    }
    return `<span class="wikilink--unresolved" title="Note not in vault">${escapeHtml(label)}</span>`;
  });

  // Standard markdown images ![alt](url)
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt, url) => {
    let src = url;
    if (!/^(https?:|data:|\/)/.test(url)) {
      const joined = path.posix.normalize(path.posix.join(path.posix.dirname(ctx.noteRel), url));
      src = relHref(ctx.currentDir, `docs/${joined}`);
    }
    return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy">`;
  });

  // Standard markdown links [text](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label, url) => {
    if (/^(https?:|mailto:|#)/.test(url)) {
      const ext = /^https?:/.test(url) ? ' target="_blank" rel="noopener noreferrer"' : "";
      return `<a href="${escapeHtml(url)}"${ext}>${escapeHtml(label)}</a>`;
    }
    const [filePart, hashPart] = url.split("#");
    if (/\.md$/i.test(filePart)) {
      const joined = path.posix.normalize(path.posix.join(path.posix.dirname(ctx.noteRel), filePart));
      const targetNote = ctx.resolveNote(joined) || ctx.resolveNote(filePart);
      if (targetNote) {
        ctx.onLink(targetNote.slug);
        const href = relHref(ctx.currentDir, `docs/${targetNote.slug}.html`) + (hashPart ? `#${slugify(hashPart)}` : "");
        return `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
      }
    }
    if (url.startsWith("../") && ctx.repoUrl) {
      const relRoot = url.replace(new RegExp("^(?:\.\./)+"), "");
      return `<a href="${escapeHtml(ctx.repoUrl + "/blob/HEAD/" + relRoot)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
    }
    return `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`;
  });

  // Escape remaining raw angle brackets outside our generated tags
  const htmlTags = [];
  s = s.replace(/<\/?(?:a|img|span|code)(?:\s[^>]*)?>/g, (tag) => {
    const idx = htmlTags.push(tag) - 1;
    return `\u0000TAG${idx}\u0000`;
  });
  s = escapeHtml(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  s = s.replace(/\u0000TAG(\d+)\u0000/g, (_, i) => htmlTags[Number(i)]);
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeSpans[Number(i)]);
  return s;
}

function renderMarkdown(md, ctx) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  const headings = [];
  let primaryHeadingLabel = ctx.primaryHeadingLabel;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) { i++; continue; }
    if (trimmed.startsWith("<!--")) {
      while (i < lines.length && !lines[i].includes("-->")) i++;
      i++;
      continue;
    }

    // Fenced code block
    const fence = trimmed.match(/^```([a-zA-Z0-9_+-]*)/);
    if (fence) {
      const lang = fence[1] || "";
      i++;
      const code = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        code.push(lines[i]);
        i++;
      }
      i++;
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : "";
      const label = lang ? `<span class="code__lang">${escapeHtml(lang)}</span>` : "";
      out.push(`<div class="code">${label}<pre><code${cls}>${escapeHtml(code.join("\n"))}</code></pre></div>`);
      continue;
    }

    // Heading
    const hm = line.match(/^(#{1,4})\s+(.+)$/);
    if (hm) {
      const level = hm[1].length;
      const rawText = hm[2].replace(/\s+#+\s*$/, "");
      const id = slugify(stripInlineMd(rawText));
      if (level === 2 || level === 3) {
        headings.push({ level, id, text: lowerProject(stripInlineMd(rawText), ctx.project) });
      }
      const authoredHeading = renderInline(lowerProject(rawText, ctx.project), ctx);
      // Preserve the authored anchor and subsequent headings; only the first
      // H1 of the selected entry gets the shared display label.
      const heading = level === 1 && primaryHeadingLabel ? escapeHtml(primaryHeadingLabel) : authoredHeading;
      if (level === 1) primaryHeadingLabel = null;
      out.push(`<h${level} id="${id}">${heading}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push("<hr>");
      i++;
      continue;
    }

    // Obsidian callout or blockquote
    if (trimmed.startsWith(">")) {
      const bqLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        bqLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      const callout = bqLines[0]?.match(/^\[!([A-Za-z]+)\]\s*(.*)$/);
      if (callout) {
        const kind = callout[1].toUpperCase();
        const title = callout[2].trim() || kind;
        const body = bqLines.slice(1).map((l) => l ? `<p>${renderInline(l, ctx)}</p>` : "").join("");
        out.push(`<div class="callout"><div class="callout__title">${escapeHtml(title)}</div>${body}</div>`);
      } else {
        out.push(`<blockquote><p>${renderInline(bqLines.join(" "), ctx)}</p></blockquote>`);
      }
      continue;
    }

    // Pipe table
    if (trimmed.includes("|") && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]+$/.test(lines[i + 1].trim())) {
      const splitRow = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const headers = splitRow(lines[i]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        rows.push(splitRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h, ctx)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c, ctx)}</td>`).join("")}</tr>`).join("")}</tbody>`;
      out.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // Unordered or ordered list
    const ulMatch = line.match(/^(\s*)[-*+]\s+(.+)$/);
    const olMatch = line.match(/^(\s*)\d+\.\s+(.+)$/);
    if (ulMatch || olMatch) {
      const tag = ulMatch ? "ul" : "ol";
      const items = [];
      while (i < lines.length) {
        const m = tag === "ul" ? lines[i].match(/^(\s*)[-*+]\s+(.+)$/) : lines[i].match(/^(\s*)\d+\.\s+(.+)$/);
        if (!m) break;
        const parts = [m[2]];
        i++;
        while (i < lines.length) {
          const next = lines[i];
          const nt = next.trim();
          if (!nt || /^(#{1,4}\s|```|>|[-*+]\s|\d+\.\s|---)/.test(nt)) break;
          parts.push(nt);
          i++;
        }
        items.push(`<li>${renderInline(parts.join(" "), ctx)}</li>`);
      }
      out.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }

    // Paragraph
    const pLines = [];
    while (i < lines.length) {
      const cur = lines[i];
      const ct = cur.trim();
      if (!ct || /^(#{1,4}\s|```|>|[-*+]\s|\d+\.\s|---)/.test(ct)) break;
      pLines.push(ct);
      i++;
    }
    if (pLines.length) {
      out.push(`<p>${renderInline(pLines.join(" "), ctx)}</p>`);
    } else {
      i++;
    }
  }

  return { html: out.join("\n"), headings };
}

function getRepoMeta() {
  let repoName = path.basename(REPO_DIR).toLowerCase();
  const gitCfg = path.join(REPO_DIR, ".git", "config");
  if (fs.existsSync(gitCfg)) {
    const cfg = fs.readFileSync(gitCfg, "utf8");
    const m = cfg.match(/github\.com[:/]pyrlyn\/([^\s/.]+)/i);
    if (m) repoName = m[1].toLowerCase();
  }

  let siteMeta = {};
  const siteMd = path.join(DOCS_DIR, "site.md");
  if (fs.existsSync(siteMd)) {
    siteMeta = parseFrontmatter(fs.readFileSync(siteMd, "utf8")).data;
  }

  let readmeText = "";
  const readmePath = rootMarkdown(REPO_DIR, "readme.md");
  if (readmePath) {
    readmeText = fs.readFileSync(readmePath, "utf8");
  }

  const title = String(siteMeta.title || repoName).toLowerCase();
  const tagline = siteMeta.tagline || firstParagraph(readmeText) || `Open-source project in the Pyrlyn organization.`;
  const status = siteMeta.status || "Open source · Pyrlyn";
  const repoUrl = siteMeta.repo || `https://github.com/pyrlyn/${repoName}`;
  // A source checkout is not an end-user installation method. Keep the legacy
  // explicit clone command for projects that customize their development checkout;
  // other installation commands now belong in the verified release note.
  const sourceCommand = /^git clone\s/.test(String(siteMeta.install || ""))
    ? siteMeta.install : `git clone ${repoUrl.replace(/\/$/, "").replace(/\.git$/, "")}.git`;
  const palette = ACCENTS[hashIndex(repoName, ACCENTS.length)];
  const accent = siteMeta.accent || palette.dark;
  const accent2 = palette.dark2;
  const accentLight = palette.light;
  const hasObsidian = fs.existsSync(OBSIDIAN_DIR);
  const siteConfig = loadSiteConfig(WEBSITE_DIR);
  const logo = resolveProjectLogo(REPO_DIR, siteConfig);

  return { repoName, title, tagline, sourceCommand, status, repoUrl, accent, accent2, accentLight, hasObsidian, logo };
}

const PYRLYN_MARK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M4 6H10L20 16L10 26H4L14 16Z"/><path fill="var(--accent)" d="M18 22h10v4h-10z"/></svg>';
const GITHUB_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="M12 .5a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2.2c-3.3.7-4-1.4-4-1.4-.5-1.4-1.3-1.8-1.3-1.8-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.3-5.5-6 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.4 11.4 0 0 1 6 0c2.3-1.5 3.3-1.2 3.3-1.2.6 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.7-2.8 5.7-5.5 6 .4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .5Z"/></svg>';
const SUN_ICON = '<svg class="icon-sun" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>';
const MOON_ICON = '<svg class="icon-moon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>';

function renderProjectLogo(meta, rootPrefix, placement) {
  if (!meta.logo) return "";
  const isHero = placement === "hero";
  const size = isHero ? 56 : 20;
  const alt = isHero ? escapeHtml(meta.title) + " logo" : "";
  const lightSrc = rootPrefix + "assets/" + meta.logo.lightDest;
  const imgs = meta.logo.darkDest
    ? '<img class="proj-logo__img proj-logo__img--light" src="' + lightSrc + '" alt="' + alt + '" width="' + size + '" height="' + size + '"><img class="proj-logo__img proj-logo__img--dark" src="' + rootPrefix + 'assets/' + meta.logo.darkDest + '" alt="' + alt + '" width="' + size + '" height="' + size + '">'
    : '<img class="proj-logo__img" src="' + lightSrc + '" alt="' + alt + '" width="' + size + '" height="' + size + '">';
  if (isHero) return '<span class="hero__logo">' + imgs + '</span>';
  return '<span class="brand__proj-logo" aria-hidden="true">' + imgs + '</span>';
}

// Analytics tag for every page <head>; resolved from website/site.json in build().
let analyticsTag = "";

// Release-status banner shown above the header on every page; resolved in build().
let releaseBanner = "";
let searchEnabled = false;
const SEARCH_ICON = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16 16 5 5"/></svg>';

function searchDialog() {
  return searchEnabled ? `<dialog class="doc-search" id="doc-search" aria-labelledby="doc-search-title">
    <div class="doc-search__head"><h2 id="doc-search-title">Search documentation</h2><button class="icon-btn" type="button" data-search-close aria-label="Close search">×</button></div>
    <label for="doc-search-input" class="doc-search__label">Search terms</label>
    <input id="doc-search-input" class="doc-search__input" type="search" placeholder="Search documentation…" autocomplete="off" autofocus>
    <p class="doc-search__status" role="status" aria-live="polite">Enter a search term.</p>
    <ul class="doc-search__results"></ul>
  </dialog>` : "";
}

function pageShell({ meta, pageTitle, description, rootPrefix, activeNav, body, canonicalPath = "" }) {
  return `<!doctype html>
<html lang="en" style="--accent:${meta.accent};--accent-2:${meta.accent2};--accent-light:${meta.accentLight};">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="icon" type="image/svg+xml" href="${rootPrefix}assets/favicon.svg">
  <link rel="canonical" href="https://${meta.repoName}.pyrlyn.dev/${canonicalPath}">
  <link rel="stylesheet" href="${rootPrefix}assets/pyrlyn.css">
${analyticsTag ? "  " + analyticsTag + "\n" : ""}</head>
<body>
${releaseBanner ? "  " + releaseBanner + "\n" : ""}  <div class="mesh" aria-hidden="true"><div class="mesh__grid"></div></div>
  <div class="hdr-wrap">
    <header class="hdr">
      <a class="brand" href="${rootPrefix}index.html">
        <span class="brand__mark">${PYRLYN_MARK}</span>
        <span>pyrlyn</span>
        <span class="brand__sep">/</span>
        ${renderProjectLogo(meta, rootPrefix, "header")}
        <span class="brand__proj">${escapeHtml(meta.repoName)}</span>
      </a>
      <nav class="nav" aria-label="Primary">
        <a href="${rootPrefix}index.html"${activeNav === "home" ? ' aria-current="page"' : ""}>Overview</a>
        <a href="${rootPrefix}docs/index.html"${activeNav === "docs" ? ' aria-current="page"' : ""}>Docs</a>
        <a href="https://pyrlyn.dev/" target="_blank" rel="noopener noreferrer">pyrlyn.dev</a>
      </nav>
      <div class="hdr__actions">
        ${searchEnabled && activeNav !== "docs" ? `<button class="icon-btn" type="button" data-search-open aria-label="Search documentation" aria-haspopup="dialog" aria-controls="doc-search">${SEARCH_ICON}</button>` : ""}
        <button class="icon-btn" type="button" data-theme-toggle aria-label="Toggle color theme" aria-pressed="false">${SUN_ICON}${MOON_ICON}</button>
        <a class="icon-btn" href="${escapeHtml(meta.repoUrl)}" target="_blank" rel="noopener noreferrer" aria-label="GitHub repository">${GITHUB_ICON}</a>
        <a class="btn btn--primary btn--sm" href="${rootPrefix}docs/index.html">Read docs</a>
      </div>
    </header>
  </div>
  <main class="wrap">${body}</main>
  <footer class="ftr">
    <div class="wrap ftr__inner">
      <div class="brand" style="font-size:.88rem;">
        <span class="brand__mark">${PYRLYN_MARK}</span>
        <span>pyrlyn / ${escapeHtml(meta.repoName)}</span>
      </div>
      <div class="ftr__links">
        <a href="${rootPrefix}index.html">Home</a>
        <a href="${rootPrefix}docs/index.html">Documentation</a>
        <a href="${escapeHtml(meta.repoUrl)}" target="_blank" rel="noopener noreferrer">GitHub</a>
        <a href="https://pyrlyn.dev/" target="_blank" rel="noopener noreferrer">pyrlyn.dev</a>
      </div>
    </div>
  </footer>
  ${searchDialog()}
  <script src="${rootPrefix}assets/site.js" defer></script>
</body>
</html>`;
}

// Resolve release availability independently of the authored installation instructions.
// Never guess a package-manager command or promote stale instructions for a different status/tag.
async function resolveReleaseStatus(meta, statusEntry, renderStatusNote) {
  if (releaseStatusDisabled(process.env)) return { banner: "", installHtml: "" };
  const statusNote = statusEntry ? {
    ...readStatusFrontmatter(fs.readFileSync(statusEntry.full, "utf8")),
    rel: statusEntry.rel,
    sourcePath: "docs/" + statusEntry.rel,
  } : null;
  const statusSource = statusNote?.sourcePath || "docs/status.md (or legacy docs/Status.md)";

  let repository = detectGitHubRepository(process.env, null);
  const gitCfg = path.join(REPO_DIR, ".git", "config");
  if (!repository && fs.existsSync(gitCfg)) {
    repository = detectGitHubRepository({}, fs.readFileSync(gitCfg, "utf8"));
  }
  if (!repository) {
    const match = meta.repoUrl.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/);
    if (match?.[1]) repository = match[1];
  }

  let api = null;
  if (repository) {
    api = await fetchReleases(repository, process.env);
    if (!api.ok) console.warn("Release status: GitHub API unavailable for " + repository + " (" + api.reason + "); using " + statusSource);
  } else {
    console.warn("Release status: GitHub repository unknown; using " + statusSource);
  }
  const decision = decideReleaseStatus(statusNote, api);
  console.log("Release status: " + decision.state + " (source: " + decision.source + (decision.tag ? ", tag: " + decision.tag : "") + ")");

  const preview = decision.state === IN_DEVELOPMENT && !!decision.prereleaseTag;
  const banner = decision.state === IN_DEVELOPMENT ? bannerHtml(meta.repoUrl, preview) : "";
  const installState = decision.state === STABLE ? STABLE : preview ? PRERELEASE : "";
  if (!installState) return { banner, installHtml: "" };

  const tag = preview ? decision.prereleaseTag : decision.tag;
  const noteStatus = String(statusNote?.data.release_status || "").trim().toLowerCase();
  const noteTag = statusNote?.data.release_tag || "";
  // With a known release tag, an unversioned note is not verified for that release.
  const noteMatches = noteStatus === installState && (!tag || noteTag === tag);
  let html = noteMatches ? renderStatusNote(statusNote.body, statusNote.rel).trim() : "";
  // A published GitHub release is a valid fallback even when no binary assets
  // are attached; use a neutral release link, not a claim of a ready-made binary.
  if (!html && repository) {
    const releaseUrl = `https://github.com/${repository}/releases${tag ? "/tag/" + encodeURIComponent(tag) : ""}`;
    html = `<h2>${preview ? "Preview installation" : "Installation"}</h2><p><a class="btn btn--primary release-install__release" href="${escapeHtml(releaseUrl)}" target="_blank" rel="noopener noreferrer">Get the ${preview ? "preview " : ""}release on GitHub →</a></p>`;
  }
  if (!html) return { banner, installHtml: "" };
  const notice = preview
    ? '<p class="release-install__notice"><strong>Preview release.</strong> No stable release is available yet.</p>'
    : "";
  return { banner, installHtml: '<section class="section release-install" data-release-status="' + installState + '" aria-label="Installation"><div class="overview-box prose">' + notice + html + "</div></section>" };
}

async function build() {
  const meta = getRepoMeta();
  const analyticsWarnings = [];
  analyticsTag = analyticsHeadTag(resolveAnalyticsConfig(loadSiteConfig(WEBSITE_DIR), analyticsWarnings));
  for (const warning of analyticsWarnings) console.warn(warning);
  const walked = walkDocs(DOCS_DIR);
  walked.notes = dedupeCaseEquivalentNotes(walked.notes);

  // Prepare clean dist directory
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST_DIR, "assets"), { recursive: true });
  fs.mkdirSync(path.join(DIST_DIR, "docs"), { recursive: true });
  fs.writeFileSync(path.join(DIST_DIR, ".nojekyll"), "");

  // Copy website/assets
  for (const f of fs.readdirSync(ASSETS_SRC)) {
    // The generator's own logo is only used when the generator repository itself resolves it.
    if (f === "logo.svg" || f === "logo-dark.svg") continue;
    fs.copyFileSync(path.join(ASSETS_SRC, f), path.join(DIST_DIR, "assets", f));
  }

  // Copy resolved project logo (if present)
  if (meta.logo) {
    fs.copyFileSync(meta.logo.lightAbs, path.join(DIST_DIR, "assets", meta.logo.lightDest));
    if (meta.logo.darkAbs && meta.logo.darkDest) {
      fs.copyFileSync(meta.logo.darkAbs, path.join(DIST_DIR, "assets", meta.logo.darkDest));
    }
  }

  // Copy doc image/svg assets
  const assetIndex = new Map();
  for (const a of walked.assets) {
    const dest = path.join(DIST_DIR, "docs", a.rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(a.full, dest);
    assetIndex.set(a.rel.toLowerCase(), a.rel);
    assetIndex.set(path.basename(a.rel).toLowerCase(), a.rel);
  }

  // Parse all Obsidian markdown notes
  const notes = walked.notes.map((entry) => {
    const raw = fs.readFileSync(entry.full, "utf8");
    const { data, body } = parseFrontmatter(raw);
    const baseName = path.posix.basename(entry.rel).replace(/\.md$/i, "");
    const slug = noteSlug(entry.rel);
    const group = entry.rel.includes("/") ? entry.rel.split("/")[0] : "Vault";
    const title = lowerProject(data.title || firstHeading(body) || baseName, meta.repoName);
    const excerpt = data.description || firstParagraph(body) || `Documentation note ${entry.rel}.`;
    const tags = Array.isArray(data.tags) ? data.tags : (data.tags ? [data.tags] : []);
    const aliases = Array.isArray(data.aliases) ? data.aliases : (data.aliases ? [data.aliases] : []);
    return { ...entry, baseName, slug, group, title, excerpt, tags, aliases, body, frontmatter: data };
  });

  searchEnabled = notes.length > 0;

  // Sort notes: Home/README/Overview/Usage/Architecture/Build/Modules first, then alphabetical
  const priority = ["home", "readme", "overview", "getting-started", "usage", "cli", "architecture", "build", "modules"];
  notes.sort((a, b) => {
    const pa = priority.indexOf(a.slug);
    const pb = priority.indexOf(b.slug);
    if (pa !== -1 || pb !== -1) return (pa === -1 ? 999 : pa) - (pb === -1 ? 999 : pb);
    if (a.group !== b.group) {
      if (a.group === "Vault") return -1;
      if (b.group === "Vault") return 1;
      return a.group.localeCompare(b.group);
    }
    return a.title.localeCompare(b.title);
  });

  // Only an explicit root Home or README is a documentation entry. A vault
  // without either keeps the first note's authored title, even on docs/index.
  const explicitHomeNote = notes.find((n) => n.slug === "home") || notes.find((n) => n.slug === "readme") || null;
  const homeNote = explicitHomeNote || notes[0] || null;
  const noteTitle = (n) => n === explicitHomeNote ? "Documentation" : n.title;

  // Build Obsidian shortest-link resolver
  const lookup = new Map();
  for (const n of notes) {
    const noExt = n.rel.replace(/\.md$/i, "");
    lookup.set(noExt.toLowerCase(), n);
    lookup.set(n.slug.toLowerCase(), n);
    if (!lookup.has(n.baseName.toLowerCase())) lookup.set(n.baseName.toLowerCase(), n);
    for (const al of n.aliases) {
      if (!lookup.has(al.toLowerCase())) lookup.set(al.toLowerCase(), n);
    }
  }
  const resolveNote = (target) => {
    if (!target) return null;
    const clean = target.replace(/^\.\//, "").replace(/\.md$/i, "").trim().toLowerCase();
    return lookup.get(clean) || lookup.get(path.posix.basename(clean)) || null;
  };
  const resolveAsset = (target) => {
    const clean = target.replace(/^\.\//, "").trim().toLowerCase();
    return assetIndex.get(clean) || assetIndex.get(path.posix.basename(clean)) || null;
  };

  // Pass 1: render markdown & collect backlinks
  const backlinks = new Map(notes.map((n) => [n.slug, new Set()]));
  const rendered = new Map();
  for (const n of notes) {
    const currentDir = path.posix.dirname(`docs/${n.slug}.html`);
    const out = renderMarkdown(n.body, {
      currentDir,
      noteRel: n.rel,
      primaryHeadingLabel: n === explicitHomeNote ? noteTitle(n) : null,
      repoUrl: meta.repoUrl,
      project: meta.repoName,
      resolveNote,
      resolveAsset,
      onLink: (targetSlug) => {
        if (targetSlug !== n.slug && backlinks.has(targetSlug)) {
          backlinks.get(targetSlug).add(n.slug);
        }
      },
    });
    rendered.set(n.slug, out);
  }

  // Group notes for sidebar
  const groups = new Map();
  for (const n of notes) {
    if (!groups.has(n.group)) groups.set(n.group, []);
    groups.get(n.group).push(n);
  }

  function renderDocsBar(currentSlug, currentDir) {
    let links = "";
    for (const item of notes) {
      const href = relHref(currentDir, `docs/${item.slug}.html`);
      const cur = item.slug === currentSlug ? ' aria-current="page"' : "";
      links += `<a href="${escapeHtml(href)}"${cur} data-nav-item="${escapeHtml(noteTitle(item) + " " + item.rel + (item === explicitHomeNote ? " " + item.title : ""))}">${escapeHtml(noteTitle(item))}</a>`;
    }
    return `<nav class="docs-bar" aria-label="Documentation">
      <a class="docs-bar__brand" href="${escapeHtml(relHref(currentDir, "docs/index.html"))}"><span class="docs-bar__mark">${escapeHtml(meta.repoName.slice(0, 2))}</span><span>${escapeHtml(meta.repoName)} docs</span></a>
      <div class="docs-bar__links">${links}</div>
      <button class="docs-bar__filter" type="button" data-search-open aria-label="Search documentation" aria-haspopup="dialog" aria-controls="doc-search">${SEARCH_ICON}<span>Search</span><kbd>⌘K / Ctrl K</kbd></button>
    </nav>`;
  }

  // Release status: banner for projects without a stable release, install section otherwise
  const release = await resolveReleaseStatus(meta, walked.notes.find((entry) => entry.rel.toLowerCase() === "status.md"), (body, noteRel) => renderMarkdown(body, {
    currentDir: ".",
    noteRel,
    repoUrl: meta.repoUrl,
    project: meta.repoName,
    resolveNote,
    resolveAsset,
    onLink: () => {},
  }).html);
  releaseBanner = release.banner;

  // Emit each doc page
  const bySlug = new Map(notes.map((n) => [n.slug, n]));
  for (let idx = 0; idx < notes.length; idx++) {
    const n = notes[idx];
    const dest = path.join(DIST_DIR, "docs", `${n.slug}.html`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const currentDir = path.posix.dirname(`docs/${n.slug}.html`);
    const depth = currentDir.split("/").filter(Boolean).length;
    const rootPrefix = "../".repeat(depth);
    const { html, headings } = rendered.get(n.slug);
    const bl = Array.from(backlinks.get(n.slug) || []).map((s) => bySlug.get(s)).filter(Boolean);
    const prev = idx > 0 ? notes[idx - 1] : null;
    const next = idx < notes.length - 1 ? notes[idx + 1] : null;

    const tocHtml = headings.length
      ? `<h4>On this page</h4><ul>${headings.map((h) => `<li class="toc-l${h.level}"><a href="#${h.id}">${escapeHtml(h.text)}</a></li>`).join("")}</ul>`
      : "";
    const blHtml = bl.length
      ? `<h4>Backlinks (${bl.length})</h4><ul>${bl.map((b) => `<li><a href="${escapeHtml(relHref(currentDir, `docs/${b.slug}.html`))}">${escapeHtml(noteTitle(b))}</a></li>`).join("")}</ul>`
      : "";

    const pagerHtml = (prev || next) ? `<nav class="docs-pager" data-pagefind-ignore aria-label="Pagination">${
      prev ? `<a class="pager-link" href="${escapeHtml(relHref(currentDir, `docs/${prev.slug}.html`))}"><span class="pager-link__dir">← Previous</span><span class="pager-link__title">${escapeHtml(noteTitle(prev))}</span></a>` : "<span></span>"
    }${
      next ? `<a class="pager-link pager-link--next" href="${escapeHtml(relHref(currentDir, `docs/${next.slug}.html`))}"><span class="pager-link__dir">Next →</span><span class="pager-link__title">${escapeHtml(noteTitle(next))}</span></a>` : ""
    }</nav>` : "";

    const tagsHtml = n.tags.length
      ? `<div class="pills" data-pagefind-ignore style="margin-bottom:14px;">${n.tags.map((t) => `<span class="tag">#${escapeHtml(t)}</span>`).join("")}</div>`
      : "";

    const kicker = `${escapeHtml(meta.repoName)} docs <span>/</span> ${escapeHtml(n.rel)}`;
    const docBody = `
      ${renderDocsBar(n.slug, currentDir)}
      <div class="docs-shell docs-shell--landing">
        <article class="docs-article prose" data-pagefind-body>
          <div class="docs-kicker" data-pagefind-ignore>${kicker}</div>
          ${tagsHtml}
          ${html}
          ${pagerHtml}
        </article>
        <aside class="docs-toc" aria-label="Page outline">${tocHtml}${blHtml}</aside>
      </div>`;

    fs.writeFileSync(dest, pageShell({
      meta,
      pageTitle: `${noteTitle(n)} — ${meta.title} · Pyrlyn`,
      description: n.excerpt,
      rootPrefix,
      activeNav: "docs",
      canonicalPath: "docs/" + n.slug + ".html",
      body: docBody,
    }));
  }

  // Emit docs/index.html (uses Home/README note or first note)
  if (homeNote) {
    const srcHtml = fs.readFileSync(path.join(DIST_DIR, "docs", `${homeNote.slug}.html`), "utf8");
    let fixedHtml = srcHtml;
    if (homeNote.slug.includes("/")) {
      const depth = homeNote.slug.split("/").length - 1;
      const parent = homeNote.slug.split("/").slice(0, -1).join("/");
      fixedHtml = srcHtml.replace(/\b(href|src)="([^"]+)"/g, (all, attr, url) => {
        if (!url || url.startsWith("#") || /^(https?:|mailto:|data:|\/)/.test(url)) return all;
        let next = url;
        let rest = url;
        let removed = 0;
        while (removed < depth && rest.startsWith("../")) {
          rest = rest.slice(3);
          removed += 1;
        }
        if (removed > 0) next = rest;
        else next = parent + "/" + url;
        return attr + '="' + next + '"';
      });
    }
    fs.writeFileSync(path.join(DIST_DIR, "docs", "index.html"), fixedHtml);
  } else {
    fs.writeFileSync(path.join(DIST_DIR, "docs", "index.html"), pageShell({
      meta,
      pageTitle: `Docs — ${meta.title} · Pyrlyn`,
      description: meta.tagline,
      rootPrefix: "../",
      activeNav: "docs",
      canonicalPath: "docs/",
      body: `<div class="section"><div class="overview-box prose"><h1>${escapeHtml(meta.title)} documentation</h1><p>No Markdown notes were found in <code>docs/</code> yet.</p></div></div>`,
    }));
  }

  // Collect top tags across vault
  const allTags = [];
  for (const n of notes) {
    for (const t of n.tags) {
      if (!allTags.includes(t)) allTags.push(t);
    }
  }

  // Build Home page (index.html)
  const featuredNotes = notes.filter((n) => n.slug !== "home" && n.slug !== "readme").slice(0, 6);
  const cardNotes = featuredNotes.length ? featuredNotes : notes.slice(0, 6);
  const vaultPreview = notes.slice(0, 5);
  const overviewNote = notes.find((n) => n.slug === "overview") || homeNote;
  const overviewExcerpt = overviewNote ? overviewNote.excerpt : meta.tagline;

  const homeBody = `
    <section class="hero">
      <div>
        <div class="breadcrumb">
          <a href="https://pyrlyn.dev/" target="_blank" rel="noopener noreferrer">Pyrlyn</a>
          <span>/</span>
          <span>Open source</span>
          <span>/</span>
          <span>${escapeHtml(meta.repoName)}</span>
        </div>
        <div class="pills">
          <span class="pill"><span class="pill__dot"></span>${escapeHtml(meta.status)}</span>
          <span class="pill pill--accent">${meta.hasObsidian ? "Obsidian vault" : "Docs"} · ${notes.length} ${notes.length === 1 ? "note" : "notes"}</span>
        </div>
        <h1 class="hero__title${meta.logo ? " hero__title--logo" : ""}">${meta.logo ? renderProjectLogo(meta, "", "hero") + '<span class="hero__name">' + escapeHtml(meta.title) + '<span class="hero__dot">.</span>' + '</span>' : escapeHtml(meta.title) + '<span class="hero__dot">.</span>'}</h1>
        <p class="hero__lead">${escapeHtml(meta.tagline)}</p>
        ${release.installHtml}
        <div class="hero__ctas">
          ${release.installHtml
            ? `<a class="btn btn--glass" href="docs/index.html">Read documentation →</a>
          <a class="btn btn--glass" href="${escapeHtml(meta.repoUrl)}" target="_blank" rel="noopener noreferrer">${GITHUB_ICON} View source on GitHub</a>`
            : `<a class="btn btn--primary" href="${escapeHtml(meta.repoUrl)}" target="_blank" rel="noopener noreferrer">${GITHUB_ICON} View source on GitHub</a>
          <a class="btn btn--glass" href="docs/index.html">Read documentation →</a>`}
        </div>
      </div>

      <aside class="vault-card" aria-label="Obsidian documentation vault">
        <div class="vault-card__top">
          <span class="vault-card__kicker">${meta.hasObsidian ? "Obsidian Vault · docs/" : "Documentation · docs/"}</span>
          <span class="vault-card__count">${notes.length} notes · ${walked.assets.length} assets</span>
        </div>
        <ul class="vault-list">
          ${vaultPreview.map((n) => `
            <li>
              <a href="docs/${escapeHtml(n.slug)}.html">
                <span class="vault-list__name">${escapeHtml(noteTitle(n))}</span>
                <span class="vault-list__path">${escapeHtml(n.rel)}</span>
              </a>
            </li>`).join("")}
        </ul>
        ${allTags.length ? `<div class="vault-tags">${allTags.slice(0, 6).map((t) => `<span class="tag">#${escapeHtml(t)}</span>`).join("")}</div>` : ""}
      </aside>
    </section>
    <section class="section">
      <div class="section__head">
        <div>
          <div class="eyebrow">Documentation</div>
          <h2 class="section__title">Start exploring the vault</h2>
        </div>
        <a class="btn btn--glass btn--sm" href="docs/index.html">All ${notes.length} notes →</a>
      </div>
      <div class="grid">
        ${cardNotes.map((n) => `
          <a class="card" href="docs/${escapeHtml(n.slug)}.html">
            <span class="card__kicker">docs/${escapeHtml(n.rel)}</span>
            <h3 class="card__title">${escapeHtml(noteTitle(n))}</h3>
            <p class="card__desc">${escapeHtml(n.excerpt)}</p>
            <span class="card__more">Open note →</span>
          </a>`).join("")}
      </div>
    </section>

    <section class="section">
      <div class="overview-box">
        <div class="eyebrow">Overview</div>
        <h2 class="section__title" style="margin-bottom:14px;">About ${escapeHtml(meta.title)}</h2>
        <p style="margin:0 0 18px;color:var(--muted);max-width:74ch;">${escapeHtml(overviewExcerpt)}</p>
        <div class="hero__ctas">
          <a class="btn btn--glass btn--sm" href="docs/index.html">Browse full vault</a>
          <a class="btn btn--glass btn--sm" href="${escapeHtml(meta.repoUrl)}/issues" target="_blank" rel="noopener noreferrer">Issues &amp; discussions</a>
        </div>
      </div>
    </section>

    <section class="section development" aria-label="Development">
      <div class="overview-box">
        <h2>Development / source checkout</h2>
        <p>To work on the project itself, clone its repository and follow the development instructions.</p>
        <div class="cmd">
          <span class="cmd__text"><span class="cmd__prompt">$</span>${escapeHtml(meta.sourceCommand)}</span>
          <button class="cmd__copy" type="button" data-copy="${escapeHtml(meta.sourceCommand)}">Copy</button>
        </div>
      </div>
    </section>`;

  fs.writeFileSync(path.join(DIST_DIR, "index.html"), pageShell({
    meta,
    pageTitle: `${meta.title} — Pyrlyn`,
    description: meta.tagline,
    rootPrefix: "",
    activeNav: "home",
    canonicalPath: "",
    body: homeBody,
  }));

  // Emit search index
  fs.writeFileSync(
    path.join(DIST_DIR, "search-index.json"),
    JSON.stringify(notes.map((n) => ({ title: noteTitle(n), slug: n.slug, rel: n.rel, excerpt: n.excerpt, tags: n.tags })), null, 2),
  );

  if (searchEnabled) indexDocumentation(DIST_DIR, notes.map((n) => `docs/${n.slug}.html`), homeNote?.slug);

  console.log(`Built ${meta.repoName} website: ${notes.length} notes, ${walked.assets.length} assets -> ${DIST_DIR}`);
}

await build();
