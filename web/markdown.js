// markdown.js — tiny, escape-first markdown renderer for pi mobile.
// No raw HTML is ever emitted: every character of input is escaped before
// inline formatting is applied, and all generated tags come from this file.

import { highlight } from "./highlight.js";

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ESC[ch]);
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/[\u0000-\u001f]/g, "");
}

// Inline formatting works on plain text. Code spans are split out first so
// their contents are neither emphasis-formatted nor link-parsed.
function inline(raw) {
  const parts = String(raw).split(/(`[^`\n]*`)/);
  let out = "";
  for (const part of parts) {
    if (part.length >= 2 && part.startsWith("`") && part.endsWith("`")) {
      out += `<code>${escapeHtml(part.slice(1, -1))}</code>`;
    } else {
      out += formatText(part);
    }
  }
  return out;
}

function percentDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isLocalPath(value) {
  if (!value || value.startsWith("//")) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return false;
  return (
    /^(?:~\/|\.{1,2}\/|\/|[A-Za-z0-9._-]+\/)/.test(value) || /^[A-Za-z0-9._-]+\.[A-Za-z0-9]{1,8}$/.test(value)
  );
}

function formatText(plain) {
  let s = escapeHtml(plain);

  // [label](https://…), [label](path/to/file.pdf) and [label](</path with spaces.pdf>) — anything
  // else stays literal text.
  s = s.replace(/\[([^\]]*)\]\((?:&lt;(.+?)&gt;|([^)\s]+))\)/g, (match, label, bracketed, bare) => {
    const decoded = (bracketed ?? bare).replace(/&amp;/g, "&").replace(/&#39;/g, "'");
    if (/^https?:\/\//i.test(decoded)) {
      return `<a href="${escapeAttr(decoded)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    }
    const path = percentDecode(decoded);
    if (isLocalPath(path)) {
      // Escape the emphasis characters too, or the rules below would rewrite the address.
      const query = encodeURIComponent(path).replace(/_/g, "%5F").replace(/\*/g, "%2A");
      return `<a href="/api/file?path=${query}" class="file-link" download>${label}</a>`;
    }
    return match;
  });

  // bold, then italic; underscore emphasis only at word boundaries so
  // snake_case file names survive.
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^\w])__([^_\n]+?)__(?!\w)/g, "$1<strong>$2</strong>");
  s = s.replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");
  s = s.replace(/(^|[^\w])_([^_\n]+?)_(?!\w)/g, "$1<em>$2</em>");

  return s;
}

function inlineWithBreaks(text) {
  return inline(text).replace(/\n/g, "<br>");
}

const FENCE = /^(\s{0,3})(```+|~~~+)[ \t]*([^\s`]*)[^\n]*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const LIST = /^(\s*)([-*+]|(\d+)[.)])\s+(.*)$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function startsBlock(line, nextLine) {
  if (FENCE.test(line) || HEADING.test(line) || RULE.test(line)) return true;
  if (QUOTE.test(line) || LIST.test(line)) return true;
  if (isTableStart(line, nextLine)) return true;
  return false;
}

function isTableStart(line, nextLine) {
  if (!nextLine || !line.includes("|")) return false;
  if (!TABLE_DIVIDER.test(nextLine)) return false;
  return nextLine.includes("|");
}

function splitRow(line) {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split("|").map((cell) => cell.trim());
}

function renderTable(lines, start) {
  const header = splitRow(lines[start]);
  const align = splitRow(lines[start + 1]).map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
  let i = start + 2;
  const rows = [];
  while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
    rows.push(splitRow(lines[i]));
    i++;
  }
  const cell = (tag, text, index) => {
    const a = align[index] && align[index] !== "left" ? ` style="text-align:${align[index]}"` : "";
    return `<${tag}${a}>${inline(text)}</${tag}>`;
  };
  let html = '<div class="tablewrap"><table><thead><tr>';
  header.forEach((text, index) => (html += cell("th", text, index)));
  html += "</tr></thead><tbody>";
  for (const row of rows) {
    html += "<tr>";
    for (let index = 0; index < header.length; index++) html += cell("td", row[index] ?? "", index);
    html += "</tr>";
  }
  html += "</tbody></table></div>";
  return { html, i };
}

function renderCode(lang, code) {
  const label = lang ? escapeHtml(lang) : "text";
  return (
    '<div class="codeblock">' +
    '<div class="codebar">' +
    `<span class="lang">${label}</span>` +
    '<button type="button" class="code-copy" aria-label="Copy code">copy</button>' +
    "</div>" +
    `<pre class="code"><code>${highlight(lang, code, escapeHtml)}</code></pre>` +
    "</div>"
  );
}

function buildList(lines, start, indent, ordered) {
  let html = ordered ? "<ol>" : "<ul>";
  let i = start;
  while (i < lines.length) {
    const m = lines[i].match(LIST);
    if (!m || m[1].length !== indent || !!m[3] !== ordered) break;
    let content = m[4];
    i++;
    let nested = "";
    while (i < lines.length) {
      const nm = lines[i].match(LIST);
      if (nm && nm[1].length > indent) {
        const sub = buildList(lines, i, nm[1].length, !!nm[3]);
        nested += sub.html;
        i = sub.i;
        continue;
      }
      if (nm) break;
      if (/^\s*$/.test(lines[i])) {
        const next = lines[i + 1];
        const nn = next && next.match(LIST);
        if (next && ((nn && nn[1].length >= indent) || /^\s{2,}\S/.test(next))) {
          i++;
          continue;
        }
        break;
      }
      if (/^\s{2,}\S/.test(lines[i])) {
        content += "\n" + lines[i].trim();
        i++;
        continue;
      }
      break;
    }
    html += `<li>${inlineWithBreaks(content)}${nested}</li>`;
    if (i < lines.length && /^\s*$/.test(lines[i])) {
      let j = i;
      while (j < lines.length && /^\s*$/.test(lines[j])) j++;
      const nm = j < lines.length && lines[j].match(LIST);
      if (nm && nm[1].length === indent && !!nm[3] === ordered) {
        i = j;
        continue;
      }
      break;
    }
  }
  return { html: html + (ordered ? "</ol>" : "</ul>"), i };
}

export function renderMarkdown(source) {
  const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n");
  let html = "";
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s*$/.test(line)) {
      i++;
      continue;
    }

    const fence = line.match(FENCE);
    if (fence) {
      const marker = fence[2];
      const lang = fence[3];
      const body = [];
      i++;
      while (i < lines.length) {
        const current = lines[i];
        const close = current.match(/^\s{0,3}(```+|~~~+)\s*$/);
        if (close && close[1][0] === marker[0] && close[1].length >= marker.length) {
          i++;
          break;
        }
        body.push(current);
        i++;
      }
      html += renderCode(lang, body.join("\n"));
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      const level = Math.min(heading[1].length, 4);
      html += `<h${level}>${inline(heading[2])}</h${level}>`;
      i++;
      continue;
    }

    if (RULE.test(line)) {
      html += "<hr>";
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const body = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        body.push(lines[i].replace(QUOTE, ""));
        i++;
      }
      html += `<blockquote>${renderMarkdown(body.join("\n"))}</blockquote>`;
      continue;
    }

    if (isTableStart(line, lines[i + 1])) {
      const table = renderTable(lines, i);
      html += table.html;
      i = table.i;
      continue;
    }

    const list = line.match(LIST);
    if (list) {
      const built = buildList(lines, i, list[1].length, !!list[3]);
      html += built.html;
      i = built.i;
      continue;
    }

    const body = [line];
    i++;
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !startsBlock(lines[i], lines[i + 1])) {
      body.push(lines[i]);
      i++;
    }
    html += `<p>${inlineWithBreaks(body.join("\n"))}</p>`;
  }

  return html;
}
