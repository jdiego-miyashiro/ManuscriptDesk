(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  if (!$("review-panel")) return;
  let model = null, currentId = null, loading = false;
  const dirty = new Set();
  const newNote = () => Boolean($("new-quote").value || $("new-comment").value);
  window.reviewPending = () => Boolean(loading || dirty.size || newNote());
  let link;
  function updateDownload() {
    if (link) URL.revokeObjectURL(link);
    const lines = ["# Review progress", ""];
    for (const t of model.tickets) {
      lines.push("## " + t.id + " - " + t.title, "", statusNames[t.status], t.location || "", "");
      if (t.source_quote) lines.push("> " + t.source_quote.replaceAll("\n","\n> "), "");
      for (const c of t.comments) lines.push(c.author + " (" + c.time + ")", "", c.text, "");
      if (t.proposal) lines.push("### Proposed response", "", t.proposal, "");
      lines.push("### Working notes", "", t.notes || "", "");
    }
    link = URL.createObjectURL(new Blob([lines.join("\n")], {type:"text/markdown;charset=utf-8"}));
    $("review-download").href = link;
  }
  function recoveryKey(id) { return `manuscript-ticket-draft:${currentId}:${id}`; }
  function remember(id, status, notes) {
    try { localStorage.setItem(recoveryKey(id), JSON.stringify({ status, notes })); }
    catch (_) { message("Ticket recovery storage is unavailable. Please use Save ticket before leaving.", true); }
  }
  const statusNames = { open: "Open", in_progress: "In progress", addressed: "Addressed locally", discuss: "Discuss" };
  function element(tag, text, cls) { const el = document.createElement(tag); if (text != null) el.textContent = text; if (cls) el.className = cls; return el; }
  function message(text, error = false) { $("review-message").textContent = text; $("review-message").classList.toggle("error", error); }
  function openPanel(open) { $("review-panel").hidden = !open; $("review-toggle").setAttribute("aria-expanded", String(open)); document.body.classList.toggle("tickets-open", open); }
  function filter() {
    const q = $("review-search").value.toLowerCase(), status = $("review-filter").value;
    for (const card of $("review-list").children) card.hidden = !(card.dataset.search.includes(q) && (status === "all" || card.dataset.status === status));
  }
  async function request(path, options) {
    const r = await DeskWeb.request(path, options), data = await r.json();
    if (!r.ok) throw new Error(data.error || r.statusText); return data;
  }
  function summary() {
    if (!model?.available) return;
    updateDownload();
    const counts = model.tickets.reduce((a, t) => (a[t.status] = (a[t.status] || 0) + 1, a), {});
    $("review-summary").textContent = `${model.tickets.length} tickets · ${counts.addressed || 0} addressed · ${counts.discuss || 0} to discuss`;
    $("review-toggle").textContent = `Review tickets (${model.tickets.length})`;
  }
  async function saveTicket(t, card, status, notes, button) {
    if (loading) return; loading = true; button.disabled = true;
    try {
      const updated = await request(`/api/documents/${encodeURIComponent(currentId)}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision: model.revision, ticket_id: t.id, status: status.value, notes: notes.value }) });
      model = updated; const saved = model.tickets.find((x) => x.id === t.id); Object.assign(t, saved); card.dataset.status = saved.status; card.querySelector(".ticket-badge").textContent = statusNames[saved.status];
      if (notes.value === saved.notes && status.value === saved.status) {
        dirty.delete(t.id); try { localStorage.removeItem(recoveryKey(t.id)); } catch {}
      } else { remember(t.id, status.value, notes.value); }
      summary(); message(`${t.id} saved locally. Manuscript unchanged.`); filter();
    } catch (err) { message(`${err.message} Your ticket notes remain in this panel; copy them before reloading if another tab changed the review.`, true); }
    finally { loading = false; button.disabled = false; }
  }
  function render() {
    $("review-list").replaceChildren();
    if (!model?.available) { $("review-summary").textContent = model?.message || "No review register for this document."; $("review-download").hidden = true; return; }
    $("review-download").hidden = false;
    for (const t of model.tickets) {
      const card = element("details", null, "review-ticket"); card.dataset.id = t.id; card.dataset.status = t.status;
      card.dataset.search = [t.id,t.title,t.location,t.proposal,...t.comments.map((c) => c.text)].join(" ").toLowerCase();
      const heading = element("summary"); heading.append(element("strong", `${t.id} · ${t.title}`), element("span", statusNames[t.status], "ticket-badge")); card.append(heading);
      const body = element("div", null, "ticket-body"); body.append(element("p", t.location, "ticket-location"));
      if (t.source_line) body.append(element("p", `Captured Overleaf main.tex, line ${t.source_line}. Snapshot: ${model.captured_date}.`, "ticket-source"));
      const jump = element("button", "Go to passage"); jump.type = "button"; jump.addEventListener("click", () => { const result = window.ManuscriptDesk.goToReviewPassage(t); message(`${t.id}: ${result.message}`, result.index < 0); if (result.index >= 0 && window.matchMedia("(max-width:1149px)").matches) openPanel(false); }); body.append(jump);
      const context = element("details"); context.append(element("summary", "Quoted manuscript passage / caption"), element("blockquote", t.source_quote)); body.append(context);
      for (const c of t.comments) body.append(element("p", `${c.author} · ${c.time}`, "ticket-source"), element("blockquote", c.text));
      if (t.proposal) body.append(element("h3", "Proposed response"), element("p", t.proposal));
      if (t.needs_evidence) body.append(element("p", "Needs evidence or scientific discussion before adopting the wording.", "ticket-evidence"));
      const status = element("select"); status.id = `ticket-status-${t.id}`; status.setAttribute("aria-label", `${t.id} status`);
      for (const [value, label] of Object.entries(statusNames)) status.add(new Option(label, value)); status.value = t.status;
      const statusLabel = element("label", "Status"); statusLabel.htmlFor = status.id; body.append(statusLabel, status);
      const notes = element("textarea"); notes.id = `ticket-notes-${t.id}`; notes.value = t.notes || ""; notes.rows = 3; notes.maxLength = 10000; notes.setAttribute("aria-label", `${t.id} working notes`);
      const notesLabel = element("label", "Working notes"); notesLabel.htmlFor = notes.id; body.append(notesLabel, notes);
      const save = element("button", "Save ticket"); save.type = "button"; save.addEventListener("click", () => saveTicket(t, card, status, notes, save)); body.append(save);
      const mark = () => { dirty.add(t.id); remember(t.id, status.value, notes.value); message(`${t.id} has unsaved ticket changes. Select Save ticket to keep them in this browser.`); }; notes.addEventListener("input", mark); status.addEventListener("change", mark);
      try {
        const recovered = JSON.parse(localStorage.getItem(recoveryKey(t.id)) || "null");
        if (recovered && typeof recovered.notes === "string" && statusNames[recovered.status] && (recovered.notes !== notes.value || recovered.status !== status.value)) {
          notes.value = recovered.notes; status.value = recovered.status; dirty.add(t.id);
          body.append(element("p", "Recovered unsaved notes. Review the saved version below before saving.", "ticket-evidence"), element("blockquote", t.notes || "No saved notes."));
          message("Unsaved ticket notes recovered. Review and Save ticket to keep them in this browser.");
        }
      } catch (_) { message("Could not read a ticket recovery copy. Please save your notes in this browser.", true); }
      card.append(body); $("review-list").append(card);
    }
    summary(); filter();
    const requested = new URLSearchParams(location.search).get("ticket");
    if (requested) { const card = [...$("review-list").children].find((x) => x.dataset.id === requested); if (card) { openPanel(true); card.open = true; card.scrollIntoView({ block: "nearest" }); } }
  }
  async function load(id) {
    if (!id || id === currentId) return;
    if (dirty.size) { message("Save or copy your ticket notes before changing review documents.", true); return; }
    currentId = id; model = null; message(''); $('review-list').replaceChildren(); $('review-download').hidden=true; $('review-toggle').textContent='Review tickets'; $('review-filter').value='all'; $('review-search').value='';
    try { const nextModel = await request(`/api/documents/${encodeURIComponent(id)}/review`); if (id === currentId) { model=nextModel; render(); } }
    catch (err) { currentId = null; message(`Review tickets could not load: ${err.message}`, true); }
  }
  $("ticket-create").addEventListener("click", async () => {
    if (loading || !model) return;
    if (dirty.size) return message("Save your ticket changes first.",true);
    const quote=$("new-quote").value.trim(), comment=$("new-comment").value.trim();
    if(!quote || !comment) return message("Enter a passage and a comment.",true);
    loading=true; $("ticket-create").disabled=true;
    try {
      model=await request("/api/documents/"+encodeURIComponent(currentId)+"/review", {
        method:"POST", body:JSON.stringify({revision:model.revision, add:true, quote, comment})
      });
      $("new-quote").value=""; $("new-comment").value=""; $("add-ticket").open=false;
      $("review-filter").value="all"; $("review-search").value=""; render();
      const added=$("review-list").lastElementChild;
      added.open=true; added.scrollIntoView({block:"nearest"}); message("Ticket saved in this browser.");
    } catch(e) { message(e.message,true); }
    finally { loading=false; $("ticket-create").disabled=false; }
  });
  $("review-toggle").addEventListener("click", () => { openPanel($("review-panel").hidden); load(window.ManuscriptDesk?.currentDocument()); });
  $("review-close").addEventListener("click", () => openPanel(false));
  $("review-search").addEventListener("input", filter); $("review-filter").addEventListener("change", filter);
  window.addEventListener("manuscript-document", (event) => load(event.detail.id));
  window.addEventListener("beforeunload", (event) => { if (window.reviewPending()) { event.preventDefault(); event.returnValue = ""; } });
  load(window.ManuscriptDesk?.currentDocument());
})();
