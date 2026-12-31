"use strict";

// Split only inline review wrappers; never replace selected text with plain text.
window.ReviewFormatting = (() => {
  const paragraphTags = "p,h1,h2,h3,h4,h5,h6";

  function expandedRange(context) {
    const range = context.range.cloneRange();
    // A formula is one unit even if the selection ends inside its MathML.
    for (const node of context.block.querySelectorAll("[contenteditable='false'], math")) {
      if (!range.intersectsNode(node)) continue;
      const atomic = node.ownerDocument.createRange();
      atomic.selectNode(node);
      if (range.compareBoundaryPoints(Range.START_TO_START, atomic) > 0) range.setStartBefore(node);
      if (range.compareBoundaryPoints(Range.END_TO_END, atomic) < 0) range.setEndAfter(node);
    }
    return range;
  }

  function selectedFragment(range, root) {
    let fragment = range.cloneContents();
    let ancestor = range.commonAncestorContainer;
    if (ancestor.nodeType !== Node.ELEMENT_NODE) ancestor = ancestor.parentElement;
    // cloneContents omits wrappers shared by both endpoints. Restore them so
    // unrelated emphasis, links, colors and strikeout can be retained selectively.
    while (ancestor && ancestor !== root) {
      const shell = ancestor.cloneNode(false);
      shell.append(fragment);
      fragment = root.ownerDocument.createDocumentFragment();
      fragment.append(shell);
      ancestor = ancestor.parentElement;
    }
    return fragment;
  }

  function clean(fragment, options) {
    for (const element of [...fragment.querySelectorAll("*")]) {
      if (options.color) {
        const reviewColor = options.reviewColor?.(element) ||
          ["red", "blue"].includes(element.style?.color?.toLowerCase());
        element.classList.remove("review-red", "review-blue");
        if (element.hasAttribute("class") && !element.getAttribute("class").trim()) element.removeAttribute("class");
        if (reviewColor) element.style?.removeProperty("color");
      }
      if (options.strike && element.style) {
        const decoration = element.style.textDecorationLine;
        if (decoration.includes("line-through")) {
          element.style.textDecorationLine = decoration.replace(/line-through/g, "").trim();
        }
        if (element.style.textDecoration.includes("line-through")) {
          element.style.textDecoration = element.style.textDecoration.replace(/line-through/g, "").trim();
        }
      }
      if (element.hasAttribute("style") && !element.getAttribute("style").trim()) element.removeAttribute("style");
      if (options.strike && element.matches("del,s,strike")) {
        if (element.attributes.length) {
          const span = element.ownerDocument.createElement("span");
          for (const attribute of element.attributes) span.setAttribute(attribute.name, attribute.value);
          span.append(...element.childNodes);
          element.replaceWith(span);
        } else element.replaceWith(...element.childNodes);
      } else if (element.tagName === "SPAN" && !element.attributes.length) {
        element.replaceWith(...element.childNodes);
      }
    }
    return fragment;
  }

  function clear(context, options = { color: true, strike: true }) {
    if (!context || context.range.collapsed) return false;
    const doc = context.block.ownerDocument;
    const range = expandedRange(context);
    const paragraphs = [...context.block.children].filter((node) => node.matches(paragraphTags));
    const roots = paragraphs.length ? paragraphs : [context.block];
    const plans = [];
    for (const root of roots) {
      if (!range.intersectsNode(root)) continue;
      const whole = doc.createRange();
      whole.selectNodeContents(root);
      const selected = range.cloneRange();
      if (selected.compareBoundaryPoints(Range.START_TO_START, whole) < 0) selected.setStart(root, 0);
      if (selected.compareBoundaryPoints(Range.END_TO_END, whole) > 0) selected.setEnd(root, root.childNodes.length);
      if (selected.collapsed) continue;
      const before = whole.cloneRange();
      before.setEnd(selected.startContainer, selected.startOffset);
      const after = whole.cloneRange();
      after.setStart(selected.endContainer, selected.endOffset);
      const middle = clean(selectedFragment(selected, root), options);
      plans.push({ root, before: before.cloneContents(), middle, after: after.cloneContents(),
        first: middle.firstChild, last: middle.lastChild });
    }
    if (!plans.length) return false;
    for (const plan of plans) {
      plan.root.replaceChildren(plan.before, plan.middle, plan.after);
      for (const empty of plan.root.querySelectorAll("span.review-red,span.review-blue,del,s,strike")) {
        if (!empty.textContent && !empty.querySelector("math,img,br")) empty.remove();
      }
    }
    const first = plans[0].first;
    const last = plans.at(-1).last;
    if (first?.isConnected && last?.isConnected) {
      const selected = doc.createRange();
      selected.setStartBefore(first);
      selected.setEndAfter(last);
      context.selection.removeAllRanges();
      context.selection.addRange(selected);
      context.range = selected;
    }
    return true;
  }

  function fullyStruck(context) {
    if (!context || context.range.collapsed) return false;
    const fragment = selectedFragment(expandedRange(context), context.block);
    const walker = context.block.ownerDocument.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
    let count = 0;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.data.trim()) continue;
      count++;
      let deleted = false;
      for (let element = text.parentElement; element; element = element.parentElement) {
        if (element.matches("del,s,strike") || element.style?.textDecoration.includes("line-through")) deleted = true;
      }
      if (!deleted) return false;
    }
    return count > 0;
  }

  return { clear, fullyStruck };
})();
