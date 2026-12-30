(() => {
  const root = document.documentElement;
  const key = "pyrlyn-theme";
  const systemTheme = matchMedia("(prefers-color-scheme: light)");
  const readTheme = () => { try { return localStorage.getItem(key); } catch { return null; } };
  const applyTheme = () => {
    const saved = readTheme();
    root.dataset.mode = saved === "light" || saved === "dark" ? saved : systemTheme.matches ? "light" : "dark";
    document.querySelector("[data-theme-toggle]")?.setAttribute("aria-pressed", String(root.dataset.mode === "light"));
  };
  applyTheme();
  systemTheme.addEventListener("change", applyTheme);

  const toggle = document.querySelector("[data-theme-toggle]");
  if (toggle) {
    toggle.addEventListener("click", () => {
      const next = root.dataset.mode === "light" ? "dark" : "light";
      root.dataset.mode = next;
      try { localStorage.setItem(key, next); } catch {}
      toggle.setAttribute("aria-pressed", String(next === "light"));
    });
  }

  // All generated code blocks use this single delegated handler. Copy only the
  // code node's literal text, never language labels or generated UI.
  const copyTimers = new WeakMap();
  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-copy-code]");
    if (!button) return;
    const block = button.closest(".code");
    const code = block?.querySelector("pre > code");
    const status = block?.querySelector("[data-copy-status]");
    if (!code || !status) return;
    clearTimeout(copyTimers.get(button));
    const text = code.textContent;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = "Copied";
      status.textContent = "Code copied to clipboard.";
    } catch {
      button.textContent = "Copy failed";
      status.textContent = "Could not access clipboard. Select and copy the code manually.";
    }
    copyTimers.set(button, setTimeout(() => {
      button.textContent = "Copy";
      status.textContent = "";
    }, 2000));
  });

  const dialog = document.querySelector("#doc-search");
  if (!dialog) return;
  const assetURL = new URL(document.currentScript.src);
  const siteURL = new URL("../", assetURL);
  const input = dialog.querySelector("input");
  const results = dialog.querySelector(".doc-search__results");
  const status = dialog.querySelector("[role=status]");
  let engine, opener, timer, generation = 0;

  async function getEngine() {
    if (!engine) {
      engine = import(new URL("pagefind/pagefind.js", siteURL).href)
        .then(async (pagefind) => {
          await pagefind.options({ baseUrl: siteURL.pathname });
          await pagefind.init();
          return pagefind;
        })
        .catch((error) => { engine = undefined; throw error; });
    }
    return engine;
  }

  function openSearch(source) {
    opener = source;
    if (!dialog.open) dialog.showModal();
    input.focus();
    getEngine().catch(() => { status.textContent = "Search unavailable. Please try again."; });
  }

  document.querySelectorAll("[data-search-open]").forEach((button) => {
    button.addEventListener("click", () => openSearch(button));
  });
  dialog.querySelector("[data-search-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    generation++;
    clearTimeout(timer);
    input.value = "";
    results.replaceChildren();
    status.textContent = "Enter a search term.";
    opener?.focus();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openSearch(document.activeElement);
    }
  });

  function renderResult(data) {
    const url = new URL(data.url, siteURL);
    if (url.origin !== siteURL.origin || !url.pathname.startsWith(siteURL.pathname)) return;
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = url.href;
    const title = document.createElement("strong");
    title.textContent = data.meta.title || url.pathname;
    const excerpt = document.createElement("span");
    excerpt.textContent = data.plain_excerpt || "";
    link.append(title, excerpt);
    item.append(link);
    results.append(item);
  }

  input.addEventListener("input", () => {
    const query = input.value.trim();
    const request = ++generation;
    clearTimeout(timer);
    results.replaceChildren();
    status.textContent = query ? "Searching…" : "Enter a search term.";
    if (!query) return;
    timer = setTimeout(async () => {
      try {
        const pagefind = await getEngine();
        const search = await pagefind.search(query);
        const data = await Promise.all(search.results.slice(0, 20).map(result => result.data()));
        if (request !== generation || !dialog.open) return;
        data.forEach(renderResult);
        status.textContent = search.results.length === 0 ? "No results found." :
          `${search.results.length} result${search.results.length === 1 ? "" : "s"}${search.results.length > 20 ? " (first 20 shown)" : ""}.`;
      } catch {
        if (request === generation && dialog.open) status.textContent = "Search unavailable. Please try again.";
      }
    }, 180);
  });
  dialog.addEventListener("keydown", (event) => {
    const links = Array.from(results.querySelectorAll("a"));
    if (!links.length || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
    const index = links.indexOf(document.activeElement);
    if (document.activeElement !== input && index === -1) return;
    event.preventDefault();
    if (event.key === "ArrowDown") links[Math.min(index + 1, links.length - 1)].focus();
    else if (index <= 0) input.focus();
    else links[index - 1].focus();
  });
})();
