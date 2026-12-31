"use strict";

const fields = Object.fromEntries(
  Array.from(document.querySelectorAll("[id]"), (element) => [element.id, element])
);
const splitView = document.body.classList.contains("split-view");
const writingView = document.body.classList.contains("writing-view");
const reviewColors = new Map(["red", "blue"].map((color) => [
  getComputedStyle(document.querySelector(".swatch." + color)).backgroundColor, color
]));
const state = {
  document: null,
  pending: false,
  mode: "red",
  view: splitView || writingView ? "visual" : "pdf",
  version: "original",
  page: 1,
  revisedPages: null,
  exportGeneration: 0,
  changes: new Set(),
  hits: [],
  hitKey: null,
  inline: null,
  pageIndex: null,
  pdfStackKey: null
};

function setStatus(message, error = false) {
  fields.status.textContent = message;
  fields.status.classList.toggle("error", error);
}

async function api(path, options) {
  const response = await DeskWeb.request(path, options);
  if (response.ok) return response.json();
  const payload = await response.json().catch(() => ({}));
  const error = new Error(payload.error?.message || payload.error || payload.message || response.statusText);
  error.status = response.status;
  throw error;
}

function post(path, data) {
  return api(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
}

function documentUrl() {
  return "/api/documents/" + encodeURIComponent(state.document.id);
}

function totalPages() {
  if (!state.document) return 0;
  if (state.version === "revised") {
    return state.revisedPages ?? state.document.revisedPages ?? state.document.exportPages ?? state.document.pages;
  }
  return state.document.pages;
}

function isDirty() {
  return Boolean(state.document && (
    state.changes.size > 0 || fields.source.value !== state.document.markdown.replace(/\r\n?/g, "\n")
  ));
}

function updateControls() {
  const current = state.document;
  const dirty = isDirty();
  fields.documents.disabled = state.pending || !fields.documents.options.length;
  fields.open.disabled = state.pending;
  fields["start-open"].disabled = state.pending;
  for (const key of ["source-tab","pdf-tab","review-toggle"]) fields[key].disabled = !current;
  fields["project-backup"].title = "Download this project with its saved notes, images and PDFs";
  fields.save.disabled = state.pending || !dirty;
  fields.export.disabled = state.pending || !current; fields["project-backup"].disabled = state.pending || !current;
  fields.strike.disabled = state.pending || !current;
  fields["clear-marks"].disabled = state.pending || !current;
  for (const button of document.querySelectorAll("[data-mode]")) button.disabled = state.pending || !current;
  fields.source.readOnly = state.pending;
  fields.rich.inert = state.pending;
  fields["inline-content"].inert = state.pending;
  fields["download-md"].disabled = !current;
  fields["pdf-version"].disabled = !current;
  fields["pdf-version"].options[1].disabled = !current?.hasExport;
  fields["pdf-version"].value = state.version;
  fields.page.disabled = !current;
  fields.page.max = String(totalPages() || 1);
  fields.page.value = String(state.page);
  fields["total-pages"].textContent = "/ " + totalPages();
  fields.previous.disabled = !current || state.page <= 1;
  fields.next.disabled = !current || state.page >= totalPages();
  fields.zoom.disabled = !current;
  fields["save-state"].textContent = dirty ? "Unsaved changes" : current ? "Saved locally" : "No draft open";
  fields["save-state"].classList.toggle("pending", dirty);
}

async function run(message, action) {
  if (state.pending) return;
  state.pending = true;
  updateControls();
  setStatus(message);
  try {
    await action();
  } catch (error) {
    const detail = error.status === 409
      ? "The draft changed in another tab. Copy any pending edits before reloading the draft."
      : error.message;
    setStatus(detail, true);
  } finally {
    state.pending = false;
    updateControls();
  }
}

function pageWidth() {
  const factor = fields.zoom.value === "fit" ? 1 : Number(fields.zoom.value) / 100;
  if (writingView) {
    fields["pdf-pages"].style.setProperty("--pdf-page-width",
      fields.zoom.value === "fit" ? "100%" : (825 * factor) + "px");
    return;
  }
  fields.paper.style.width = "min(" + (100 * factor) + "%, " + (825 * factor) + "px)";
}

function showPage() {
  updateControls();
  if (!state.document) return;
  const stamp = state.version === "revised" ? "&generation=" + state.exportGeneration : "";
  const query = "?version=" + state.version + stamp;
  fields.download.href = DeskWeb.pdfURL(state.document.id, state.version);
  fields.download.hidden = false;
  const revisedCaption = state.document.exportStale ? "Saved draft is newer than this PDF" : "Generated from the saved draft";
  fields["pdf-caption"].textContent = state.version === "original" ? "Original PDF" : revisedCaption;
  pageWidth();
  if (writingView) {
    if (state.view === "pdf") showPdfStack(query);
    return;
  }
  const image = fields["page-image"];
  const url = documentUrl() + "/page/" + state.page + query;
  if (image.getAttribute("src") !== url) {
    fields.paper.hidden = true;
    image.src = url;
    image.alt = (state.version === "original" ? "Original" : "Revised") + " PDF, page " + state.page;
    fields["pdf-empty"].hidden = false;
    fields["pdf-empty"].textContent = "Rendering page " + state.page + "…";
    fields["pdf-canvas"].scrollTo(0, 0);
  }
  if (state.view === "pdf") loadPageTargets(query);
}

function showPdfStack(query) {
  const stack = fields["pdf-pages"];
  const prefix = documentUrl() + "/page/";
  const key = prefix + query + ":" + totalPages();
  if (state.pdfStackKey !== key) {
    const pages = document.createDocumentFragment();
    for (let number = 1; number <= totalPages(); number++) {
      const sheet = document.createElement("div");
      sheet.className = "paper";
      const image = new Image();
      image.alt = "PDF page " + number;
      image.loading = "lazy";
      image.decoding = "async";
      DeskWeb.setPageImage(image, state.document.id, number, state.version);
      sheet.append(image);
      pages.append(sheet);
    }
    stack.replaceChildren(pages);
    fields["pdf-empty"].hidden = true;
    state.pdfStackKey = key;
  }
  fitLastPdfPage();
  stack.children[state.page - 1]?.scrollIntoView({ block: "start" });
}

function fitLastPdfPage() {
  const stack = fields["pdf-pages"];
  const last = stack.lastElementChild;
  if (!last || !last.offsetHeight) return;
  const visibleHeight = fields["pdf-canvas"].clientHeight;
  stack.style.paddingBottom = Math.max(0, visibleHeight - last.offsetHeight) + "px";
}

if (writingView) new ResizeObserver(fitLastPdfPage).observe(fields["pdf-canvas"]);

fields["pdf-pages"]?.parentElement.addEventListener("scroll", () => {
  if (state.view !== "pdf") return;
  const stack = fields["pdf-pages"];
  if (stack.children.length < 2) return;
  const top = stack.firstElementChild.getBoundingClientRect().top;
  const stride = stack.children[1].getBoundingClientRect().top - top;
  const viewportTop = fields["pdf-canvas"].getBoundingClientRect().top;
  const page = Math.max(1, Math.min(totalPages(), 1 + Math.floor((viewportTop + 36 - top) / stride)));
  if (page !== state.page) {
    state.page = page;
    updateControls();
  }
}, { passive: true });

function goToPage(number) {
  if (!state.document) return;
  closeInline();
  state.page = Math.max(1, Math.min(totalPages(), Math.trunc(number) || 1));
  showPage();
}

function tokens(text) {
  return text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
    .match(/[\p{L}\p{N}]+/gu)?.filter((value) => !/^\d+$/.test(value)) || [];
}

function trigrams(words) {
  return new Set(words.slice(2).map((word, i) => words[i] + " " + words[i + 1] + " " + word));
}

function indexDraft() {
  const exact = new Map();
  const phrases = new Map();
  for (const block of fields.rich.querySelectorAll("[contenteditable='true']")) {
    const copy = block.cloneNode(true);
    copy.querySelectorAll("annotation, del, s, strike, .review-history").forEach((node) => node.remove());
    const words = tokens(copy.textContent);
    const key = words.join(" ");
    if (key) exact.set(key, exact.has(key) ? null : block.dataset.blockId);
    for (const phrase of trigrams(words)) {
      if (!phrases.has(phrase)) phrases.set(phrase, []);
      phrases.get(phrase).push(block.dataset.blockId);
    }
  }
  return { exact, phrases };
}

function matchLine(line) {
  const words = tokens(line);
  const { exact, phrases } = state.pageIndex;
  const identity = exact.get(words.join(" "));
  if (identity) return identity;
  const matches = new Map();
  for (const phrase of trigrams(words)) {
    const ids = phrases.get(phrase) || [];
    for (const id of ids) matches.set(id, (matches.get(id) || 0) + 1 / ids.length);
  }
  const [best, second] = [...matches].sort((a, b) => b[1] - a[1]);
  if (best && best[1] >= 2 && best[1] - (second?.[1] || 0) >= 1.5) return best[0];
  return null;
}

async function loadPageTargets(query) {
  const key = documentUrl() + "/page/" + state.page + "/text" + query;
  const request = key + ":" + state.document.revision;
  if (state.hitKey === request) return;
  state.hitKey = request;
  state.hits = [];
  fields["pdf-targets"].replaceChildren();
  try {
    const { lines } = await api(key);
    if (state.hitKey !== request || state.view !== "pdf") return;
    state.hits = lines.map((line) => ({ ...line, id: matchLine(line.text) })).filter((line) => line.id);
    const seen = new Set();
    for (const hit of state.hits) {
      const target = document.createElement("button");
      const [x, y, w, h] = hit.bounds;
      target.type = "button";
      target.className = "pdf-hit";
      target.classList.toggle("draft-change", state.changes.has(hit.id));
      target.dataset.blockId = hit.id;
      target.style.cssText = "left:" + (x * 100) + "%;top:" + (100 * Math.max(y - .004, 0)) +
        "%;width:" + (w * 100) + "%;height:" + ((h + .008) * 100) + "%";
      target.setAttribute("aria-label", "Edit " + hit.text);
      target.title = "Edit this passage";
      if (seen.has(hit.id)) target.tabIndex = -1;
      seen.add(hit.id);
      target.addEventListener("click", () => openInline(hit));
      fields["pdf-targets"].append(target);
    }
    if (!state.pending && !state.inline) {
      setStatus(state.hits.length ? "Click text on the PDF page to edit it." :
        "This page has no matched editable text. Use Draft or Markdown to edit.");
    }
  } catch {
    if (state.hitKey === request) {
      state.hitKey = null;
      setStatus("PDF text matching is unavailable for this page. Use Draft or Markdown to edit.");
    }
  }
}

function openInline(hit) {
  if (state.pending) return;
  closeInline();
  const block = [...fields.rich.children].find((element) => element.dataset.blockId === hit.id);
  if (!block) return;
  const hits = state.hits.filter((line) => line.id === hit.id);
  const top = Math.min(...hits.map((line) => line.bounds[1]));
  const left = Math.min(...hits.map((line) => line.bounds[0]));
  const right = Math.max(...hits.map((line) => line.bounds[0] + line.bounds[2]));
  const bottom = Math.max(...hits.map((line) => line.bounds[1] + line.bounds[3]));
  const editor = fields["inline-editor"];
  const start = Math.max(.01, Math.min(left - .022, .2));
  editor.style.left = (start * 100) + "%";
  editor.style.width = (Math.min(.98 - start, Math.max(.52, right + .025 - start)) * 100) + "%";
  editor.style.top = (Math.max(.005, top - .015) * 100) + "%";
  const minimum = Math.min((bottom - top) * fields.paper.clientHeight, 260);
  editor.style.minHeight = minimum + "px";
  const restore = document.createComment("editable paragraph");
  block.before(restore);
  state.inline = { block, restore };
  fields["inline-content"].append(block);
  editor.hidden = false;
  editor.scrollIntoView({ block: "nearest" });
  fields["edit-tools"].hidden = false;
  block.focus({ preventScroll: true });
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(block);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  setStatus("Editing the Markdown behind this PDF passage.");
}

function closeInline() {
  if (!state.inline) return;
  const { block, restore } = state.inline;
  restore.replaceWith(block);
  state.inline = null;
  fields["inline-editor"].hidden = true;
  fields["edit-tools"].hidden = state.view !== "visual";
}

function scrubMarkup(markup) {
  const template = document.createElement("template");
  template.innerHTML = markup;
  for (const element of template.content.querySelectorAll("script, iframe, object, embed, style, link, base, meta, form, input, button, svg, annotation-xml")) {
    element.remove();
  }
  for (const element of template.content.querySelectorAll("*")) {
    for (const attribute of Array.from(element.attributes)) {
      if (/^on/i.test(attribute.name) || ["srcdoc", "srcset", "formaction"].includes(attribute.name)) {
        element.removeAttribute(attribute.name);
      } else if (["src", "href", "xlink:href"].includes(attribute.name)) {
        const raw = attribute.value.trim();
        const allowedImage = element.localName === "img" && (raw.startsWith("/api/documents/") || raw.startsWith("blob:"));
        const allowedLink = element.localName === "a" && /^(https?:|mailto:|#)/i.test(raw);
        if (!allowedImage && !allowedLink) element.removeAttribute(attribute.name);
        if (allowedLink && !raw.startsWith("#")) {
          element.target = "_blank";
          element.rel = "noopener noreferrer";
        }
      }
    }
  }
  return template.content;
}

function addPreviousWording(block) {
  const deletions = [...block.querySelectorAll("del, s, strike")].filter(
    (node) => !node.parentElement.closest("del, s, strike")
  );
  if (!deletions.length) return;
  const history = document.createElement("details");
  history.className = "review-history";
  history.contentEditable = "false";
  const summary = document.createElement("summary");
  summary.textContent = "Previous wording";
  history.append(summary);
  for (const deletion of deletions) {
    deletion.classList.add("review-deletion-hidden");
    const excerpt = document.createElement("p");
    for (const child of deletion.childNodes) excerpt.append(child.cloneNode(true));
    history.append(excerpt);
  }
  block.append(history);
}

function renderDraft(preservePosition = false) {
  closeInline();
  const scroll = fields["draft-scroll"];
  const top = preservePosition ? scroll.scrollTop : 0;
  const fragment = document.createDocumentFragment();
  for (const block of state.document.blocks) {
    const wrapper = document.createElement("div");
    wrapper.className = "block";
    wrapper.dataset.blockId = String(block.id);
    wrapper.contentEditable = String(block.editable);
    if (block.editable) wrapper.spellcheck = false;
    wrapper.append(scrubMarkup(block.html));
    if (block.editable && block.showDeleted) wrapper.classList.add(block.showDeleted);
    else if (block.editable) addPreviousWording(wrapper);
    fragment.append(wrapper);
  }
  fields.rich.replaceChildren(fragment);
  if (!writingView) state.pageIndex = indexDraft();
  if (writingView) {
    const outline = fields.outline;
    outline.replaceChildren(new Option("Jump to section", ""));
    for (const heading of fields.rich.querySelectorAll(".block > :is(h1, h2, h3)")) {
      outline.add(new Option(heading.textContent.trim(), heading.parentElement.dataset.blockId));
    }
  }
  state.hitKey = null;
  fields.source.value = state.document.markdown;
  fields["draft-caption"].textContent = state.document.sourcePath || "Markdown source";
  fields["draft-caption"].title = state.document.sourcePath || "";
  state.changes.clear();
  scroll.scrollTop = top;
}

function installDocument(current, { preservePosition = false, keepPage = false } = {}) {
  if (!keepPage) {
    state.version = "original";
    state.page = 1;
    state.revisedPages = null;
  }
  state.document = current;
  if (!current.hasExport) state.version = "original";
  const option = Array.from(fields.documents.options).find((entry) => entry.value === current.id);
  if (!option) fields.documents.add(new Option(current.title, current.id));
  fields.documents.value = current.id;
  renderDraft(preservePosition);
  goToPage(state.page);
  window.dispatchEvent(new CustomEvent("manuscript-document", { detail: { id: current.id } }));
}

function blockFor(node) {
  if (!node) return null;
  const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  const block = element?.closest(".block[contenteditable='true']");
  return block && (fields.rich.contains(block) || fields["inline-content"].contains(block)) ? block : null;
}

function activeRange() {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const block = blockFor(range.startContainer);
  if (block && block === blockFor(range.endContainer)) return { selection, range, block };
  return null;
}

let savedEditRange = null;
document.addEventListener("selectionchange", () => {
  const context = activeRange();
  if (context) savedEditRange = context.range.cloneRange();
});

function restoreEditRange() {
  const context = activeRange();
  const selected = context && !context.range.collapsed ? context.range : savedEditRange;
  if (!selected || selected.collapsed || !selected.startContainer.isConnected || !selected.endContainer.isConnected) return null;
  const range = selected.cloneRange();
  const block = blockFor(range.startContainer);
  if (!block || block !== blockFor(range.endContainer)) return null;
  block.focus({ preventScroll: true });
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  return { selection, range, block };
}

function markChanged(block) {
  state.changes.add(block.dataset.blockId);
  block.classList.add("dirty");
  for (const hit of fields["pdf-targets"].children) {
    if (hit.dataset.blockId === block.dataset.blockId) hit.classList.add("draft-change");
  }
  updateControls();
}

function reviewColor(span) {
  if (span.classList.contains("review-red")) return "red";
  if (span.classList.contains("review-blue")) return "blue";
  return reviewColors.get(span.style.color);
}

function currentColor(node) {
  const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  const span = element?.closest("span.review-red, span.review-blue, span[style]");
  if (span) return reviewColor(span) || "plain";
  return "plain";
}

function insertMarkup(context, ...nodes) {
  // Toolbar focus and read-only formula nodes can otherwise leave execCommand
  // targeting a different selection from the one the user highlighted.
  context.range = context.range.cloneRange();
  context.block.focus({ preventScroll: true });
  context.selection.removeAllRanges();
  context.selection.addRange(context.range);
  const html = document.createElement("div");
  html.append(...nodes);
  // Chromium's insertHTML command can silently drop a <del> around MathML
  // or block contents while reporting success. Insert revision deletions as DOM.
  if (!nodes.some((node) => node.nodeName === "DEL") &&
      document.execCommand?.("insertHTML", false, html.innerHTML)) {
    markChanged(context.block);
    return;
  }
  const tail = html.lastChild;
  const inserted = document.createDocumentFragment();
  inserted.append(...html.childNodes);
  context.range.deleteContents();
  context.range.insertNode(inserted);
  context.range.setStartAfter(tail);
  context.range.collapse(true);
  context.selection.removeAllRanges();
  context.selection.addRange(context.range);
  markChanged(context.block);
}

function strike(context) {
  const paragraph = context.block.firstElementChild;
  if (paragraph && context.block.children.length === 1 && paragraph.matches("p,h1,h2,h3,h4,h5,h6")) {
    if (context.range.startContainer === context.block && context.range.startOffset === 0) context.range.setStart(paragraph, 0);
    if (context.range.endContainer === context.block && context.range.endOffset === context.block.childNodes.length) context.range.setEnd(paragraph, paragraph.childNodes.length);
  }
  // Deletion markup may include a formula without changing its contents.
  // Expand partial formula selections so MathML is never split or corrupted.
  for (const node of context.block.querySelectorAll("[contenteditable='false'], math")) {
    if (!context.range.intersectsNode(node)) continue;
    const atomic = document.createRange();
    atomic.selectNode(node);
    if (context.range.compareBoundaryPoints(Range.START_TO_START, atomic) > 0) context.range.setStartBefore(node);
    if (context.range.compareBoundaryPoints(Range.END_TO_END, atomic) < 0) context.range.setEndAfter(node);
  }
  const deleted = document.createElement("del");
  deleted.append(context.range.cloneContents());
  return deleted;
}

function insertText(context, text) {
  const wrapper = document.createElement("span");
  if (state.mode !== "plain") wrapper.className = "review-" + state.mode;
  const lines = text.split(/\r\n?|\n/);
  lines.forEach((line, index) => {
    if (index > 0) wrapper.append(document.createElement("br"));
    wrapper.append(document.createTextNode(line));
  });
  if (context.range.collapsed && state.mode === "plain" &&
      currentColor(context.range.startContainer) !== "plain") {
    insertOutsideReviewSpan(context, wrapper);
  } else if (context.range.collapsed || state.mode === "plain") {
    insertMarkup(context, wrapper);
  } else {
    insertMarkup(context, strike(context), wrapper);
  }
}

function insertOutsideReviewSpan(context, wrapper) {
  const start = context.range.startContainer;
  const parent = start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement;
  let outer = parent.closest(".review-red, .review-blue");
  for (let enclosing = outer.parentElement.closest(".review-red, .review-blue");
       enclosing;
       enclosing = outer.parentElement.closest(".review-red, .review-blue")) outer = enclosing;
  const prefix = document.createRange();
  const suffix = document.createRange();
  prefix.selectNodeContents(outer);
  prefix.setEnd(start, context.range.startOffset);
  suffix.selectNodeContents(outer);
  suffix.setStart(start, context.range.startOffset);
  const first = outer.cloneNode();
  const last = outer.cloneNode();
  first.append(prefix.cloneContents());
  last.append(suffix.cloneContents());
  const replacement = document.createDocumentFragment();
  if (first.hasChildNodes()) replacement.append(first);
  replacement.append(wrapper);
  if (last.hasChildNodes()) replacement.append(last);
  outer.replaceWith(replacement);
  context.range.selectNodeContents(wrapper);
  context.range.collapse(false);
  context.selection.removeAllRanges();
  context.selection.addRange(context.range);
  markChanged(context.block);
}

function protectFormula(context) {
  const formula = Array.from(context.block.querySelectorAll("[contenteditable='false'], math")).find(
    (node) => context.range.intersectsNode(node)
  );
  if (!formula) return false;
  setStatus("Use the Markdown tab to edit formulas and embedded objects.", true);
  return true;
}

fields.desk.addEventListener("beforeinput", (event) => {
  if (!blockFor(event.target)) return;
  const context = activeRange();
  if (!context || state.pending || event.isComposing) return;
  if (!context.range.collapsed && protectFormula(context)) {
    event.preventDefault();
    return;
  }
  if (event.inputType.startsWith("delete") && !context.range.collapsed && state.mode !== "plain") {
    event.preventDefault();
    insertMarkup(context, strike(context));
  } else if (event.inputType === "insertLineBreak" ||
             (event.inputType === "insertParagraph" &&
              (!writingView || context.block.querySelector("h1,h2,h3,h4,h5,h6")))) {
    event.preventDefault();
    insertMarkup(context, document.createElement("br"));
  } else if (event.inputType === "insertText" && event.data &&
             (!context.range.collapsed || currentColor(context.range.startContainer) !== state.mode)) {
    event.preventDefault();
    insertText(context, event.data);
  }
});

fields.desk.addEventListener("input", (event) => {
  const block = blockFor(event.target);
  if (block) markChanged(block);
});

fields.desk.addEventListener("paste", (event) => {
  if (!blockFor(event.target)) return;
  const context = activeRange();
  if (!context) return;
  event.preventDefault();
  const text = event.clipboardData.getData("text/plain");
  if (text && !protectFormula(context)) insertText(context, text);
});

fields.strike.addEventListener("pointerdown", (event) => event.preventDefault());
fields.strike.addEventListener("mousedown", (event) => event.preventDefault());
fields.strike.addEventListener("click", () => {
  const context = restoreEditRange();
  if (!context || context.range.collapsed) {
    setStatus("Select words in an editable paragraph to strike them.");
  } else if (ReviewFormatting.fullyStruck(context)) {
    ReviewFormatting.clear(context, { color: false, strike: true });
    markChanged(context.block);
    setStatus("Removed strikeout from the selection.");
  } else {
    insertMarkup(context, strike(context));
    setStatus("Marked selection as deleted.");
  }
});

fields["clear-marks"].addEventListener("pointerdown", (event) => event.preventDefault());
fields["clear-marks"].addEventListener("mousedown", (event) => event.preventDefault());
fields["clear-marks"].addEventListener("click", () => {
  const context = restoreEditRange();
  if (!context || context.range.collapsed) {
    setStatus("Select words in an editable paragraph to clear their review marks.");
    return;
  }
  ReviewFormatting.clear(context, { color: true, strike: true, reviewColor });
  markChanged(context.block);
  setStatus("Removed red/blue color and strikeout from the selection.");
});

for (const button of document.querySelectorAll("[data-mode]")) {
  button.addEventListener("pointerdown", (event) => event.preventDefault());
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", () => {
    const context = button.dataset.mode === "plain" ? restoreEditRange() : null;
    state.mode = button.dataset.mode;
    for (const other of document.querySelectorAll("[data-mode]")) {
      other.setAttribute("aria-pressed", String(other === button));
    }
    if (context && !context.range.collapsed) {
      ReviewFormatting.clear(context, { color: true, strike: false, reviewColor });
      markChanged(context.block);
      setStatus("Removed red/blue color from the selection. Typing without revision color.");
    } else setStatus(state.mode === "plain" ? "Typing without revision color." : "New text will appear in " + state.mode + ".");
  });
}

function setView(view) {
  if (view === state.view || state.pending) return;
  if ((view === "source" || state.view === "source") && isDirty()) {
    setStatus("Save the draft before switching between Markdown and formatted text.");
    return;
  }
  closeInline();
  displayView(view);
}

function displayView(view) {
  state.view = view;
  const visual = view === "visual";
  const pdf = view === "pdf";
  fields["pdf-canvas"].hidden = !pdf && !splitView;
  fields["pdf-tools"].hidden = !pdf && !splitView;
  fields["pdf-caption"].hidden = !pdf && !splitView;
  fields["draft-scroll"].hidden = pdf;
  fields["draft-caption"].hidden = pdf;
  fields.rich.hidden = !visual;
  fields["edit-tools"].hidden = !visual;
  fields.source.hidden = view !== "source";
  fields["source-tools"].hidden = view !== "source";
  fields["pdf-tab"].setAttribute("aria-pressed", String(pdf));
  fields["rich-tab"].setAttribute("aria-pressed", String(visual));
  fields["source-tab"].setAttribute("aria-pressed", String(view === "source"));
  if (pdf && state.document) {
    state.hitKey = null;
    showPage();
  }
}

function compactHtml(block) {
  const copy = block.cloneNode(true);
  copy.querySelectorAll(".review-history").forEach((node) => node.remove());
  for (const span of copy.querySelectorAll("span[style]")) {
    const color = reviewColor(span);
    if (color) span.classList.add("review-" + color);
  }
  for (const span of copy.querySelectorAll(".review-red, .review-blue")) {
    while (span.nextSibling instanceof HTMLSpanElement && span.className === span.nextSibling.className) {
      const next = span.nextSibling;
      span.append(...next.childNodes);
      next.remove();
    }
  }
  return copy.innerHTML;
}

async function saveDraft() {
  if (!isDirty()) return;
  const revision = state.document.revision;
  closeInline();
  const data = state.changes.size
    ? { revision, changes: [...fields.rich.children]
      .filter((block) => state.changes.has(block.dataset.blockId))
      .map((block) => ({ id: block.dataset.blockId, html: compactHtml(block) })) }
    : { revision, markdown: fields.source.value };
  const saved = await post(documentUrl() + "/save", data);
  installDocument(saved, { preservePosition: true, keepPage: true });
}

fields["pdf-tab"].addEventListener("click", () => setView("pdf"));
fields["rich-tab"].addEventListener("click", () => setView("visual"));
fields["source-tab"].addEventListener("click", () => setView("source"));
if (fields["manuscript-width"]) {
  const width = fields["manuscript-width"];
  let saved; try { saved = localStorage.getItem("manuscript-width"); } catch {}
  if (Array.from(width.options).some((option) => option.value === saved)) width.value = saved;
  fields["draft-scroll"].dataset.width = width.value;
  width.addEventListener("change", () => {
    fields["draft-scroll"].dataset.width = width.value;
    try { localStorage.setItem("manuscript-width", width.value); } catch {}
  });
}
fields.outline?.addEventListener("change", () => {
  const block = Array.from(fields.rich.children).find(
    (child) => child.dataset.blockId === fields.outline.value
  );
  block?.scrollIntoView({ block: "start" });
  fields.outline.value = "";
});
fields["inline-close"].addEventListener("click", () => {
  closeInline();
  setStatus(isDirty() ? "Changes are in the draft. Save or generate a revised PDF." :
    "Click text on the PDF page to edit it.");
});
fields.source.addEventListener("input", updateControls);
fields.save.addEventListener("click", () => run("Saving Markdown draft…", async () => {
  await saveDraft();
  setStatus("Draft saved in this browser. Back up before clearing browser data.");
}));

fields.export.addEventListener("click", () => run("Saving draft and generating revised PDF…", async () => {
  await saveDraft();
  const generated = await post(documentUrl() + "/export", { revision: state.document.revision });
  state.document.hasExport = true;
  state.document.exportStale = false;
  state.revisedPages = generated.pages;
  state.exportGeneration += 1;
  state.version = "revised";
  goToPage(1);
  if (!splitView && !writingView && state.view !== "pdf") displayView("pdf");
  setStatus("Revised PDF generated · " + generated.pages + " pages.");
}));

fields["download-md"].addEventListener("click", () => {
  if (!state.document) return;
  const url = URL.createObjectURL(new Blob([fields.source.value], { type: "text/markdown" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = state.document.id + ".md";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

fields.documents.addEventListener("change", () => {
  const id = fields.documents.value;
  if (isDirty() || window.reviewPending?.()) {
    fields.documents.value = state.document.id;
    setStatus("Save the current draft and review notes before opening another document.");
    return;
  }
  run("Opening local manuscript…", async () => {
    try {
      installDocument(await api("/api/documents/" + encodeURIComponent(id)));
    } catch (error) {
      fields.documents.value = state.document.id;
      throw error;
    }
    history.replaceState(null, "", "?document=" + encodeURIComponent(id));
    setStatus("Document ready.");
  });
});

fields["start-open"].addEventListener("click", () => fields.open.click());
fields.open.addEventListener("click", () => {
  if (isDirty() || window.reviewPending?.()) setStatus("Save the current draft and review notes before opening another document.");
  else fields["file-input"].click();
});

fields["file-input"].addEventListener("change", () => {
  const file = fields["file-input"].files[0];
  fields["file-input"].value = "";
  if (!file) return;
  run(/\.zip$/i.test(file.name) ? "Opening project…" : "Importing PDF text and figures…", async () => {
    const current = await api("/api/import", {
      method: "POST",
      headers: { "Content-Type": file.type, "X-File-Name": encodeURIComponent(file.name) },
      body: file
    });
    displayView("visual");
    installDocument(current);
    history.replaceState(null, "", "?document=" + encodeURIComponent(current.id));
    setStatus(current.warnings?.join(" ") || "PDF imported. Check the extracted text against the original before editing.");
  });
});

fields["pdf-version"].addEventListener("change", () => {
  state.version = fields["pdf-version"].value;
  goToPage(1);
});
fields.previous.addEventListener("click", () => goToPage(state.page - 1));
fields.next.addEventListener("click", () => goToPage(state.page + 1));
fields.page.addEventListener("change", () => goToPage(Number(fields.page.value)));
fields.page.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    goToPage(Number(fields.page.value));
  }
});
fields.zoom.addEventListener("change", () => {
  pageWidth();
  if (writingView) {
    fitLastPdfPage();
    fields["pdf-pages"].children[state.page - 1]?.scrollIntoView({ block: "start" });
  }
});
fields["page-image"].addEventListener("load", () => {
  fields.paper.hidden = false;
  fields["pdf-empty"].hidden = true;
});
fields["page-image"].addEventListener("error", () => {
  fields.paper.hidden = true;
  fields["pdf-empty"].hidden = false;
  fields["pdf-empty"].textContent = "The PDF page could not be rendered. Use Open PDF to view it.";
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.inline) {
    event.preventDefault();
    fields["inline-close"].click();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    if (!fields.save.disabled) fields.save.click();
  }
});
window.addEventListener("beforeunload", (event) => {
  if (isDirty()) {
    event.preventDefault();
    event.returnValue = true;
  }
});

window.ManuscriptDesk = {
  currentDocument: () => state.document?.id,
  goToReviewPassage(ticket) {
    if (!state.document || state.pending) return { kind: "unavailable", message: "Wait for the draft to finish loading." };
    if (state.view === "source" && isDirty()) return { kind: "unavailable", message: "Save your Markdown edits before jumping to the formatted passage." };
    const blocks = [...fields.rich.children];
    const result = ReviewNavigation.findTarget(blocks.map((el) => {
      const current = el.cloneNode(true);
      current.querySelectorAll("annotation, del, s, strike, .review-history").forEach(node => node.remove());
      return { text: current.textContent, heading: Boolean(el.querySelector("h1,h2,h3,h4")) };
    }), ticket);
    if (result.index < 0) return { ...result, message: "Passage not found in this draft. Use the captured source quote and location to verify it." };
    displayView("visual");
    fields.rich.querySelectorAll(".review-ticket-target").forEach((el) => el.classList.remove("review-ticket-target"));
    const block = blocks[result.index];
    block.classList.add("review-ticket-target");
    requestAnimationFrame(() => {
      if (block.classList.contains("review-ticket-target")) {
        block.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      }
    });
    const message = result.kind === "exact" ? "Passage highlighted in the current draft." : "Section fallback highlighted: verify the captured quote before editing.";
    setStatus(`${ticket.id}: ${message}`);
    return { ...result, message };
  }
};

run("Loading local workspace…", async () => {
  displayView(state.view);
  const { documents } = await api("/api/documents");
  for (const item of documents) fields.documents.add(new Option(item.title, item.id));
  const requested = new URLSearchParams(location.search).get("document");
  const first = documents.find((item) => item.id === requested) || documents[0];
  if (first) {
    installDocument(await api("/api/documents/" + encodeURIComponent(first.id)));
    setStatus(state.document.warnings?.join(" ") ||
      (splitView || writingView ? "Document ready." : "Click text on the PDF page to edit it."));
  } else {
    setStatus("Ready to open a PDF or project ZIP.");
  }
});

fields["project-backup"].addEventListener("click", () => run("Saving backup.", async () => {
  if (window.reviewPending?.()) throw Error("Save your ticket changes before making a backup.");
  await saveDraft(); await DeskWeb.downloadProject(state.document.id); setStatus("Project backup downloaded.");
}));
