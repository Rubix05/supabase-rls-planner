// Split SQL text into statements. Understands quoted text, "quoted names", $tag$ bodies
// and both kinds of comment, so a semicolon inside any of those does not end a statement.
// Lines for the psql program (starting with a backslash) and inline table data are dropped.
// The statement without the comments in front of it. Written as a plain loop: a pattern
// with nested repeats is far too slow on a file with many comment lines.
export function bare(statement) {
  let i = 0;
  const n = statement.length;
  for (;;) {
    while (i < n && /\s/.test(statement[i])) i++;
    if (statement.startsWith('--', i)) {
      const end = statement.indexOf('\n', i);
      i = end < 0 ? n : end + 1;
    } else if (statement.startsWith('/*', i)) {
      const end = statement.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else return statement.slice(i);
  }
}
export function splitSql(text) {
  const out = [];
  let start = 0,
    i = 0;
  const n = text.length;
  const push = (end) => {
    const part = text.slice(start, end).trim();
    if (part && bare(part)) out.push(part);
    start = end + 1;
  };
  while (i < n) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (two === '--') {
      i = text.indexOf('\n', i);
      if (i < 0) i = n;
    } else if (two === '/*') {
      let depth = 1;
      i += 2;
      while (i < n && depth) {
        if (text.slice(i, i + 2) === '/*') (depth++, (i += 2));
        else if (text.slice(i, i + 2) === '*/') (depth--, (i += 2));
        else i++;
      }
    } else if (c === "'") {
      const escapes = /[eE]$/.test(text.slice(Math.max(0, i - 1), i)) && !/[A-Za-z0-9_]/.test(text[i - 2] ?? ' ');
      i++;
      while (i < n) {
        if (escapes && text[i] === '\\') i += 2;
        else if (text[i] === "'" && text[i + 1] === "'") i += 2;
        else if (text[i] === "'") break;
        else i++;
      }
      i++;
    } else if (c === '"') {
      i = text.indexOf('"', i + 1);
      i = i < 0 ? n : i + 1;
    } else if (c === '$') {
      const tag = /^\$[A-Za-z_]*\$/.exec(text.slice(i, i + 64))?.[0];
      if (tag && !/[A-Za-z0-9_]/.test(text[i - 1] ?? ' ')) {
        const end = text.indexOf(tag, i + tag.length);
        i = end < 0 ? n : end + tag.length;
      } else i++;
    } else if (c === '\\' && (i === 0 || text[i - 1] === '\n') && !text.slice(start, i).trim()) {
      // A psql command such as \restrict or \connect.
      i = text.indexOf('\n', i);
      if (i < 0) i = n;
      start = i + 1;
    } else if (c === ';') {
      const made = text.slice(start, i);
      push(i);
      i++;
      // Table data that follows "COPY ... FROM stdin;" runs to a line holding only \.
      if (/^COPY\b/i.test(bare(made)) && /\bFROM\s+stdin\s*$/i.test(made.slice(-40))) {
        out.pop();
        const end = text.indexOf('\n\\.', i);
        i = end < 0 ? n : end + 3;
        start = i;
      }
    } else i++;
  }
  push(n);
  return out;
}
