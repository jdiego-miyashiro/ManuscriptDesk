/* Deterministic review navigation. No fuzzy match silently chooses a passage. */
(function (root) {
  "use strict";
  function normalize(text) {
    return String(text || "").normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }
  function findTarget(blocks, ticket) {
    const current = normalize(ticket.current_anchor);
    const destinations = current ? blocks.map((b, i) => !b.heading && normalize(b.text).includes(current) ? i : -1).filter(i => i >= 0) : [];
    if (destinations.length === 1) return { index: destinations[0], kind: 'exact' };
    const needle = normalize(ticket.anchor);
    const matches = blocks.map((b, i) => normalize(b.text).includes(needle) && needle ? i : -1).filter((i) => i >= 0);
    if (matches.length === 1) return { index: matches[0], kind: "exact" };
    const section = normalize(ticket.section_anchor);
    const index = blocks.findIndex((b) => b.heading && section && normalize(b.text).includes(section));
    return { index, kind: index < 0 ? "missing" : "section", ambiguous: matches.length > 1 };
  }
  const api = { normalize, findTarget };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReviewNavigation = api;
})(typeof window !== "undefined" ? window : this);
