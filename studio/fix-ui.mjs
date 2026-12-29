// A collapsed "Show fix" block with a copy button, used under findings.
export function fixBlock(f) {
  if (!f.fix) return null;
  const box = document.createElement('details');
  box.className = 'fix';
  const summary = document.createElement('summary');
  summary.textContent = 'Show fix';
  const pre = document.createElement('pre');
  pre.textContent = f.fix;
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy';
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(f.fix);
      copy.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(pre);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      copy.textContent = 'Selected: press copy';
    }
    setTimeout(() => (copy.textContent = 'Copy'), 2500);
  };
  box.append(summary, pre, copy);
  return box;
}
