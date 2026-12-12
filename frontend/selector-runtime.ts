interface SelectorEntry {
  title: string;
  match: unknown;
  code: unknown;
}

// The generator serializes this function. Keep all runtime dependencies inside it.
export function selectorRuntime(items: SelectorEntry[]) {
  const rootId = "bookmarklet-selector";
  const closeEvent = "bookmarklet-selector-close";
  const border = "light-dark(#d4d4d4, #657680)";
  const accent = "light-dark(#1d4ed8, #92baff)";
  const textColor = "light-dark(#191919, #edf3f5)";
  document.getElementById(rootId)?.dispatchEvent(new Event(closeEvent));

  function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    styles: Partial<CSSStyleDeclaration>,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    Object.assign(node.style, styles);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text: string, primary = false) {
    const node = element("button", {
      border: `1px solid ${border}`,
      borderRadius: "6px",
      padding: "6px 12px",
      background: primary ? accent : "light-dark(white, #20282d)",
      color: primary ? "light-dark(white, #102925)" : textColor,
      cursor: "pointer",
      font: "inherit",
    }, text);
    node.type = "button";
    return node;
  }

  const root = document.createElement("div");
  root.id = rootId;
  const shadow = root.attachShadow({ mode: "open" });
  const dialog = element("dialog", {
    colorScheme: "light dark",
    position: "fixed",
    inset: "0",
    margin: "auto",
    width: "min(520px, calc(100% - 32px))",
    maxHeight: "calc(100% - 32px)",
    boxSizing: "border-box",
    background: "light-dark(#fff, #20282d)",
    color: textColor,
    padding: "16px",
    border: `1px solid ${border}`,
    borderRadius: "12px",
    boxShadow: "0 12px 40px #0004",
    font: "14px/1.5 system-ui, sans-serif",
  });
  dialog.setAttribute("aria-labelledby", "selector-heading");
  shadow.append(dialog);

  const header = element("div", {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: "10px",
  });
  const heading = element("strong", {}, "Bookmarklets");
  heading.id = "selector-heading";
  const close = button("×");
  close.setAttribute("aria-label", "Close");
  header.append(heading, close);

  const search = element("input", {
    width: "100%",
    boxSizing: "border-box",
    font: "inherit",
    padding: "8px",
    border: `1px solid ${border}`,
    borderRadius: "6px",
  });
  search.type = "search";
  search.autofocus = true;
  search.placeholder = "Search...";
  search.setAttribute("aria-label", "Search bookmarklets");
  search.setAttribute("role", "combobox");
  search.setAttribute("aria-expanded", "true");
  search.setAttribute("aria-controls", "selector-options");

  const list = element("div", {
    maxHeight: "min(320px, 45vh)",
    overflow: "auto",
    margin: "10px 0",
    border: `1px solid ${border}`,
    borderRadius: "6px",
  });
  list.id = "selector-options";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Matching bookmarklets");

  const footer = element("div", { display: "flex", gap: "8px", justifyContent: "flex-end" });
  const run = button("Run", true);
  const cancel = button("Cancel");
  footer.append(run, cancel);
  dialog.append(header, search, list, footer);

  let currentUrl: URL | undefined;
  try {
    currentUrl = new URL(location.href);
  } catch {
    // An invalid location cannot match any entries.
  }

  let filtered: SelectorEntry[] = [];
  let options: HTMLDivElement[] = [];
  let active = 0;

  function matches(item: SelectorEntry) {
    if (!currentUrl) return false;
    if (typeof item.match !== "function") return true;
    try {
      return item.match(currentUrl) === true;
    } catch {
      return false;
    }
  }

  function select(index: number) {
    if (!options.length) return;
    active = Math.max(0, Math.min(index, options.length - 1));
    options.forEach((option, i) => {
      option.setAttribute("aria-selected", String(i === active));
      option.style.background = i === active ? "light-dark(#dbeafe, #314866)" : "light-dark(#fff, #20282d)";
      option.style.outline = i === active ? `1px solid ${accent}` : "none";
      option.style.outlineOffset = "-1px";
    });
    search.setAttribute("aria-activedescendant", options[active].id);
    // Adjust the list only, since scrollIntoView can move the host page.
    const option = options[active].getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    if (option.top < viewport.top) list.scrollTop -= viewport.top - option.top;
    if (option.bottom > viewport.bottom) list.scrollTop += option.bottom - viewport.bottom;
  }

  function render() {
    const query = search.value.toLowerCase();
    filtered = items.filter((item) => item.title.toLowerCase().includes(query) && matches(item));
    options = filtered.map((item, index) => {
      const row = element("div", { padding: "8px 10px", cursor: "pointer", overflowWrap: "anywhere" }, item.title);
      row.id = `selector-option-${index}`;
      row.setAttribute("role", "option");
      row.addEventListener("mouseenter", () => select(index));
      row.addEventListener("click", () => {
        select(index);
        runSelected();
      });
      return row;
    });

    list.replaceChildren(...options);
    run.disabled = options.length === 0;
    if (options.length) {
      list.scrollTop = 0;
      select(0);
    } else {
      search.removeAttribute("aria-activedescendant");
      const empty = element("div", { padding: "8px 10px" }, "No matching items");
      empty.setAttribute("role", "status");
      list.append(empty);
    }
  }

  const previousOverflow = document.documentElement.style.overflow;

  function cleanup() {
    if (!dialog.open) return;
    dialog.close();
    root.remove();
    document.documentElement.style.overflow = previousOverflow;
  }

  function showError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    window.alert(`Bookmarklet error: ${message}`);
  }

  function runSelected() {
    const item = filtered[active];
    if (!item) return;
    cleanup();

    try {
      if (typeof item.code !== "function") throw new TypeError("The entry code must be a function.");
      Promise.resolve(item.code.call(window)).catch(showError);
    } catch (error) {
      showError(error);
    }
  }

  root.addEventListener(closeEvent, cleanup);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    cleanup();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cleanup();
    }
  });
  close.addEventListener("click", cleanup);
  cancel.addEventListener("click", cleanup);
  run.addEventListener("click", runSelected);
  search.addEventListener("input", render);
  search.addEventListener("keydown", (event) => {
    switch (event.key) {
      case "Enter":
        event.preventDefault();
        runSelected();
        break;
      case "ArrowDown":
        event.preventDefault();
        select(active + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        select(active - 1);
        break;
    }
  });

  document.documentElement.append(root);
  dialog.showModal();
  document.documentElement.style.overflow = "hidden";
  render();
}
