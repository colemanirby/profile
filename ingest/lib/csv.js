// RFC 4180 CSV → [{ header: value }]: quoted fields, "" escapes, newlines inside quotes, CRLF, a leading BOM.
export function parseCsv(text) {
    const rows = [];
    let row = [], field = "", quoted = false, i = 0;
    const s = text.replace(/^﻿/, "");
    for (; i < s.length; i++) {
        const ch = s[i];
        if (quoted) {
            if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
            else if (ch === '"') quoted = false;
            else field += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ",") { row.push(field); field = ""; }
        else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && s[i + 1] === "\n") i++;
            row.push(field); field = "";
            if (row.some((f) => f !== "")) rows.push(row);
            row = [];
        } else field += ch;
    }
    row.push(field);
    if (row.some((f) => f !== "")) rows.push(row);
    const [head, ...body] = rows;
    return head ? body.map((r) => Object.fromEntries(head.map((h, j) => [h.trim(), r[j] ?? ""]))) : [];
}
