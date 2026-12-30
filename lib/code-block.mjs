// Build-time only: the archived, lockfile-pinned Shiki bundle is deliberately
// not copied into dist/assets. No consumer npm installation or browser runtime.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const bundled = gunzipSync(readFileSync(new URL("./vendor/shiki.mjs.gz", import.meta.url)));
const { h: highlighter } = await import("data:text/javascript;base64," + bundled.toString("base64"));
const themes = { light: "github-light-default", dark: "github-dark-default" };
const known = new Set(highlighter.getLoadedLanguages());
const aliases = { sh: "shellscript", shell: "shellscript", bash: "shellscript", zsh: "shellscript",
  ps1: "powershell", pwsh: "powershell", cmd: "bat", "c++": "cpp", "c#": "csharp",
  kt: "kotlin", kts: "kotlin", js: "javascript", ts: "typescript", md: "markdown", yml: "yaml" };
const plain = new Set(["", "text", "txt", "plain", "plaintext", "console", "log", "output"]);

function escapeHtml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escapeToken(token) {
  const light = token.variants.light.color;
  const dark = token.variants.dark.color;
  // Styles come only from the pinned themes, never from the Markdown source.
  if (!/^#[0-9a-f]{6}$/i.test(light) || !/^#[0-9a-f]{6}$/i.test(dark)) return escapeHtml(token.content);
  if (/^\s*$/.test(token.content)) return escapeHtml(token.content);
  return '<span class="code__token" style="--token-light:' + light + ';--token-dark:' + dark + '">' + escapeHtml(token.content) + "</span>";
}

export function highlightCode(raw, language) {
  const key = String(language).toLowerCase();
  const lang = Object.hasOwn(aliases, key) ? aliases[key] : key;
  // Unknown tags are deliberately plain text, not auto-detected.
  // Long snippets are also safely readable without expensive grammar work.
  if (plain.has(key) || !known.has(lang) || raw.length > 100_000) return escapeHtml(raw);
  try {
    const lines = highlighter.codeToTokensWithThemes(raw, { lang, themes });
    if (lines.map(line => line.map(token => token.content).join("")).join("\n") !== raw) return escapeHtml(raw);
    return lines.map(line => line.map(escapeToken).join("")).join("\n");
  } catch {
    return escapeHtml(raw);
  }
}

export function renderCodeBlock(raw, language = "") {
  const label = escapeHtml(language || "text");
  const cls = language ? ' class="language-' + escapeHtml(language) + '"' : "";
  return '<div class="code"><div class="code__toolbar" data-pagefind-ignore>' +
    '<span class="code__lang">' + label + '</span><button class="code__copy" type="button" data-copy-code aria-label="Copy code">Copy</button>' +
    '<span class="code__status" role="status" data-copy-status></span></div>' +
    '<pre><code' + cls + '>' + highlightCode(raw, language) + '</code></pre></div>';
}
