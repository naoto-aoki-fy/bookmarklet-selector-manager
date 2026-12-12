import { javascript } from "@codemirror/lang-javascript";
import { defaultHighlightStyle, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { basicSetup } from "codemirror";
import type { Bookmarklet, BookmarkletInput } from "../src/bookmarklets.ts";
import { generateBookmarkletUrl } from "./generate.ts";
import "./admin.css";

const collection = "/api/bookmarklets";
const entries = document.querySelector<HTMLUListElement>("#entries")!;
const form = document.querySelector<HTMLFormElement>("#entry-form")!;
const fields = document.querySelector<HTMLElement>("#entry-fields")!;
const title = document.querySelector<HTMLInputElement>("#title")!;
const heading = document.querySelector<HTMLElement>("#editor-heading")!;
const save = document.querySelector<HTMLButtonElement>("#save")!;
const newEntry = document.querySelector<HTMLButtonElement>("#new")!;
const remove = document.querySelector<HTMLButtonElement>("#delete")!;
const regenerate = document.querySelector<HTMLButtonElement>("#regenerate")!;
const copy = document.querySelector<HTMLButtonElement>("#copy")!;
const url = document.querySelector<HTMLTextAreaElement>("#bookmarklet-url")!;
const status = document.querySelector<HTMLElement>("#status")!;

const defaultMatch = "function (url) {\n  return true;\n}";
const defaultCode = "function () {\n  alert('hello');\n}";
const highlightColors: Record<string, string | undefined> = {
  "#404740": "var(--muted)",
  "#164": "var(--accent)",
  "#085": "var(--accent)",
};
const editorHighlighting = syntaxHighlighting(HighlightStyle.define(
  defaultHighlightStyle.specs.map((style) => {
    const color = highlightColors[style.color];
    if (!style.color) return style;
    return { ...style, color: color ?? `light-dark(${style.color}, #dcc4ff)` };
  }),
));
const matchEditor = createEditor("match", defaultMatch);
const codeEditor = createEditor("code", defaultCode);
let items: Bookmarklet[] = [];
let activeId: number | undefined;
let busy = false;

function createEditor(name: string, initialValue: string) {
  const extensions = [
    basicSetup,
    editorHighlighting,
    javascript(),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ "aria-labelledby": `${name}-label` }),
  ];
  const view = new EditorView({
    parent: document.getElementById(`${name}-editor`)!,
    state: EditorState.create({ doc: initialValue, extensions }),
  });

  return {
    get value() {
      return view.state.doc.toString();
    },
    load(doc: string) {
      view.setState(EditorState.create({ doc, extensions }));
    },
  };
}

async function request<T>(path: string, method = "GET", input?: BookmarkletInput): Promise<T> {
  const response = await fetch(path, {
    method,
    redirect: "manual",
    headers: input && { "Content-Type": "application/json" },
    body: input && JSON.stringify(input),
  }).catch(() => {
    throw new Error("Could not reach the app. Check your connection and reload.");
  });
  if (response.type === "opaqueredirect" || response.status === 403) {
    throw new Error("Reload the page to check your Cloudflare Access session.");
  }
  const data = await response.json().catch(() => {
    throw new Error(`The API returned an unexpected response (${response.status}).`);
  });
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status}).`);
  return data;
}

function setStatus(message: string, error = false) {
  status.textContent = message;
  status.toggleAttribute("data-error", error);
}

function syncControls() {
  fields.inert = busy;
  entries.inert = busy;
  save.disabled = busy;
  newEntry.disabled = busy;
  remove.disabled = busy || activeId === undefined;
  regenerate.disabled = busy;
  copy.disabled = busy || !url.value;
}

function select(item?: Bookmarklet) {
  activeId = item?.id;
  heading.textContent = item ? `Edit entry #${item.id}` : "New entry";
  title.value = item?.title ?? "";
  matchEditor.load(item?.match_js ?? defaultMatch);
  codeEditor.load(item?.code_js ?? defaultCode);
  markSelected();
  syncControls();
}

function markSelected() {
  for (const button of entries.querySelectorAll("button")) {
    button.setAttribute("aria-current", String(Number(button.dataset.id) === activeId));
  }
}

function renderEntries() {
  entries.replaceChildren();
  if (!items.length) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "No bookmarklets yet.";
    entries.append(empty);
  }

  for (const item of items) {
    const row = document.createElement("li");
    row.className = "entry";
    const details = document.createElement("div");

    const name = document.createElement("strong");
    name.className = "entry-title";
    name.textContent = item.title;
    const id = document.createElement("div");
    id.className = "entry-meta";
    id.textContent = `ID ${item.id}`;
    details.append(name, id);

    const edit = document.createElement("button");
    edit.type = "button";
    edit.dataset.id = String(item.id);
    edit.textContent = "Edit";
    edit.setAttribute("aria-label", `Edit ${item.title}`);
    edit.addEventListener("click", () => {
      select(item);
      setStatus("");
      title.focus();
    });
    row.append(details, edit);
    entries.append(row);
  }
  markSelected();
}

async function refresh(message: string) {
  url.value = "";
  const result = await request<{ items: Bookmarklet[] }>(collection);
  items = result.items;
  renderEntries();
  try {
    url.value = await generateBookmarkletUrl(items);
    setStatus(message);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    setStatus(`${message} Bookmarklet generation failed: ${detail}`, true);
  }
}

async function run(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  syncControls();
  try {
    await action();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), true);
  } finally {
    busy = false;
    syncControls();
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void run(async () => {
    const input = { title: title.value, match_js: matchEditor.value, code_js: codeEditor.value };
    if (activeId === undefined) {
      const { id } = await request<{ id: number }>(collection, "POST", input);
      select();
      await refresh(`Created entry #${id}.`);
    } else {
      await request(`${collection}/${activeId}`, "PUT", input);
      await refresh("Updated entry.");
    }
  });
});

newEntry.addEventListener("click", () => {
  select();
  setStatus("");
  title.focus();
});

remove.addEventListener("click", () => {
  if (activeId === undefined || !window.confirm("Delete this entry?")) return;
  void run(async () => {
    await request(`${collection}/${activeId}`, "DELETE");
    select();
    await refresh("Deleted entry.");
  });
});

regenerate.addEventListener("click", () => void run(() => refresh("Regenerated bookmarklet URL.")));
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(url.value);
    setStatus("Copied URL to clipboard.");
  } catch {
    url.select();
    setStatus("Clipboard unavailable. The URL is selected for manual copying.", true);
  }
});

syncControls();
void run(() => refresh("Loaded."));
