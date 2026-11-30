/* Renderizador Markdown deliberadamente pequeño y seguro para contenido de modelo. */
(() => {
  "use strict";

  const BLOCK_START = /^( {0,3})(#{1,6})\s+|^( {0,3})([-*_])(?:\s*\4){2,}\s*$|^( {0,3})```|^( {0,3})>\s?|^\s*([-*+]\s+|\d+\.\s+)/;

  function safeUrl(value) {
    const raw = String(value || "").trim();
    if (!raw || /^javascript:/i.test(raw) || /^data:/i.test(raw) || /^vbscript:/i.test(raw)) return "";
    if (/^(https?:|mailto:|tel:|\/|#|\.?\.?\/)/i.test(raw)) return raw;
    return "";
  }

  function textNode(value) { return document.createTextNode(String(value || "")); }
  function appendInline(parent, value) {
    const source = String(value || "");
    const token = /(\!\[([^\]]*)\]\([^)]*\)|\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_)/g;
    let cursor = 0; let match;
    while ((match = token.exec(source))) {
      if (match.index > cursor) parent.append(textNode(source.slice(cursor, match.index)));
      if (match[1] && match[1].startsWith("!")) {
        parent.append(textNode(match[2] || "Imagen omitida"));
      } else if (match[3]) {
        const url = safeUrl(match[4]);
        if (!url) parent.append(textNode(match[3]));
        else { const link = document.createElement("a"); link.href = url; link.textContent = match[3]; link.target = "_blank"; link.rel = "noopener noreferrer"; parent.append(link); }
      } else if (match[5]) {
        const code = document.createElement("code"); code.textContent = match[5]; parent.append(code);
      } else {
        const strong = match[6] || match[7]; const emphasis = match[8] || match[9];
        const element = document.createElement(strong ? "strong" : "em"); element.textContent = strong || emphasis; parent.append(element);
      }
      cursor = match.index + match[0].length;
    }
    if (cursor < source.length) parent.append(textNode(source.slice(cursor)));
  }

  function inlineFragment(value) { const fragment = document.createDocumentFragment(); appendInline(fragment, value); return fragment; }
  function isListLine(line) { return /^\s*([-*+]|\d+\.)\s+/.test(line); }
  function isTableDivider(line) { return /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(line); }
  function splitTableRow(line) { return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim()); }
  function makeParagraph(lines) { const paragraph = document.createElement("p"); lines.forEach((line, index) => { if (index) paragraph.append(document.createElement("br")); appendInline(paragraph, line); }); return paragraph; }

  function parseList(lines, start, baseIndent) {
    const first = lines[start].match(/^(\s*)([-*+]|\d+\.)\s+(.+)$/); const ordered = Boolean(first && /\d+\./.test(first[2])); const list = document.createElement(ordered ? "ol" : "ul"); let index = start;
    while (index < lines.length) {
      const match = lines[index].match(/^(\s*)([-*+]|\d+\.)\s+(.+)$/); if (!match) break;
      const indent = match[1].length; if (indent < baseIndent) break; if (indent > baseIndent) { const nested = parseList(lines, index, indent); if (list.lastElementChild) list.lastElementChild.append(nested.node); index = nested.index; continue; }
      const item = document.createElement("li"); appendInline(item, match[3]); list.append(item); index += 1;
    }
    return { node: list, index };
  }

  function copyButton(content) { const button = document.createElement("button"); button.type = "button"; button.className = "markdown-copy"; button.dataset.copyMarkdown = content; button.textContent = "Copiar"; return button; }

  function render(markdown) {
    const fragment = document.createDocumentFragment(); const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n"); let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) { index += 1; continue; }
      const fence = line.match(/^\s*```\s*([^`]*)$/);
      if (fence) { const codeLines = []; const language = fence[1].trim(); index += 1; while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) { codeLines.push(lines[index]); index += 1; } if (index < lines.length) index += 1; const wrapper = document.createElement("div"); wrapper.className = "code-block"; const head = document.createElement("div"); head.className = "code-block-head"; const lang = document.createElement("span"); lang.textContent = language || "Código"; head.append(lang, copyButton(codeLines.join("\n"))); const pre = document.createElement("pre"); const code = document.createElement("code"); code.textContent = codeLines.join("\n"); pre.append(code); wrapper.append(head, pre); fragment.append(wrapper); continue; }
      const heading = line.match(/^\s*(#{1,6})\s+(.+)$/);
      if (heading) { const element = document.createElement(`h${heading[1].length}`); appendInline(element, heading[2]); fragment.append(element); index += 1; continue; }
      if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) { fragment.append(document.createElement("hr")); index += 1; continue; }
      if (/^\s*>\s?/.test(line)) { const quoteLines = []; while (index < lines.length && /^\s*>/.test(lines[index])) { quoteLines.push(lines[index].replace(/^\s*>\s?/, "")); index += 1; } const quote = document.createElement("blockquote"); quote.append(makeParagraph(quoteLines)); fragment.append(quote); continue; }
      if (isListLine(line)) { const parsed = parseList(lines, index, line.match(/^\s*/)[0].length); fragment.append(parsed.node); index = parsed.index; continue; }
      if (index + 1 < lines.length && line.includes("|") && isTableDivider(lines[index + 1])) { const headers = splitTableRow(line); const table = document.createElement("table"); const thead = document.createElement("thead"); const headRow = document.createElement("tr"); headers.forEach((cell) => { const th = document.createElement("th"); appendInline(th, cell); headRow.append(th); }); thead.append(headRow); table.append(thead); index += 2; const body = document.createElement("tbody"); while (index < lines.length && lines[index].includes("|") && lines[index].trim()) { const row = document.createElement("tr"); splitTableRow(lines[index]).forEach((cell) => { const td = document.createElement("td"); appendInline(td, cell); row.append(td); }); body.append(row); index += 1; } table.append(body); const scroll = document.createElement("div"); scroll.className = "markdown-table-wrap"; scroll.append(table); fragment.append(scroll); continue; }
      const paragraphLines = [line]; index += 1; while (index < lines.length && lines[index].trim() && !BLOCK_START.test(lines[index])) { paragraphLines.push(lines[index]); index += 1; } fragment.append(makeParagraph(paragraphLines));
    }
    return fragment;
  }

  window.PC35Markdown = Object.freeze({ render });
})();
