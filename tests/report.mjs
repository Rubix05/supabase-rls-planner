// Portable, offline results. Emit only after every expectation has passed.
const escape = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export function report(checks, version) {
  const groups = [...new Set(checks.map((c) => c.title))];
  const sections = groups
    .map((title, i) => {
      const items = checks.filter((c) => c.title === title);
      const details = items
        .map(({ statement, expected, name }) => {
          const outcome =
            expected === null
              ? 'Permission denied · SQLSTATE 42501'
              : expected.length === 0
                ? 'Zero rows'
                : expected.join(', ');
          return `<details><summary><span class="tick" aria-label="Passed">✓</span>
        <span>${escape(name)}</span><span class="more" aria-hidden="true"></span></summary>
        <div class="body"><code>${escape(statement)}</code>
        <div class="result">Matched expectation</div>${escape(outcome)}</div></details>`;
        })
        .join('');
      return `<section data-actor="${escape(items[0].actor)}"><h2><small>${String(i + 1).padStart(2, '0')}</small>
      ${escape(title)} <span>${escape(items[0].actor)} · ${items.length} passed</span></h2>${details}</section>`;
    })
    .join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Supabase Policy Tests · Local results</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f7f5;color:#152f32;font:16px/1.45 system-ui,sans-serif}
main{max-width:900px;margin:auto;padding:28px 22px 54px}
header{background:#10373b;color:#fff;border-radius:18px;padding:clamp(20px,4vw,40px)}
.kicker,.result,small{font:600 12px/1.4 ui-monospace,monospace;letter-spacing:1px;text-transform:uppercase}
.kicker{color:#95ecce}h1{margin:17px 0 8px;font-size:clamp(27px,5vw,43px);line-height:1.15;letter-spacing:-1px}
header p{margin:0;color:#daeeeb;max-width:660px}header .meta{margin-top:24px;font-size:14px;color:#b4d4d0}
nav{display:flex;flex-wrap:wrap;gap:8px;margin:22px 0 10px}
button{border:1px solid #bdcecb;border-radius:24px;padding:7px 14px;background:white;color:inherit;font:inherit;cursor:pointer}
button[aria-pressed=true]{background:#153d41;color:white}button:last-child{margin-left:auto}
aside,footer{font-size:14px;color:#506669}section{margin:22px 0;border:1px solid #d5e0df;border-radius:14px;overflow:hidden;background:white;break-inside:avoid}
h2{display:flex;align-items:center;gap:12px;margin:0;padding:15px 18px;background:#e6efeb;font-size:18px}
h2 span{font-size:14px;font-weight:500;color:#415f60;margin-left:auto}small{color:#47736e}
summary{list-style:none;display:flex;gap:12px;align-items:center;padding:13px 18px;cursor:pointer;border-top:1px solid #e2eae8}
summary:hover,button:not([aria-pressed=true]):hover{background:#edf7f2}summary::-webkit-details-marker{display:none}
.tick{background:#dcf6e7;color:#086244;border-radius:100%;min-width:23px;text-align:center;font-weight:bold}
.more{margin-left:auto;color:#476667}.more:after{content:'+'}details[open] .more:after{content:'−'}
.body{padding:0 18px 18px 53px;overflow-wrap:anywhere}code{display:block;background:#f1f5f6;padding:12px;border-radius:7px;font-size:14px}
.result{margin:14px 0 4px;color:#156451}footer{padding:8px 0}button:focus-visible,summary:focus-visible{outline:3px solid #3285c7;outline-offset:-3px}
@media(max-width:540px){main{padding:12px}button{font-size:14px;padding:7px 10px}button:last-child{margin-left:0}h2{flex-wrap:wrap;gap:6px;font-size:17px}h2 span{width:100%;padding-left:24px}summary{padding:12px}.body{padding:0 14px 14px}}
@media print{nav,aside{display:none}header{color:#123;background:white;border:1px solid #ccc}header p,header .meta,.kicker{color:inherit}}
</style>
<main><header><div class="kicker">Supabase Policy Tests &nbsp; / &nbsp; Local run</div>
<h1>${checks.length} of ${checks.length} checks passed</h1>
<p>Two fictional teams each have a shared noticeboard. Members keep private notes and files. Follow Noor through removal and rejoining to see which permissions change.</p>
<div class="meta">PostgreSQL ${escape(version)} via PGlite · ${groups.length} scenarios · <span style="white-space:nowrap">${new Date().toISOString().slice(0, 10)} UTC</span></div>
</header>
<nav aria-label="Filter by person">${['All', ...new Set(checks.map((c) => c.actor))]
    .map(
      (actor) =>
        `<button aria-pressed="${actor === 'All'}" data-filter="${escape(actor)}">${escape(actor)}</button>`,
    )
    .join('')}
<button id="toggle">Expand all</button></nav>
<aside aria-live="polite">Select a check to see the SQL and expected result.</aside>
${sections}
<footer>These results cover local database rules with simulated identities and file metadata. They do not evaluate a live Supabase project, logins, downloads or existing signed links.</footer>
</main>
<script>
const toggle=document.getElementById('toggle');
const filters=document.querySelectorAll('[data-filter]');
const visible=()=>[...document.querySelectorAll('section:not([hidden]) details')];
function refresh(){
  toggle.textContent=visible().every(d=>d.open)?'Collapse all':'Expand all';
  document.querySelector('aside').textContent=visible().length+' checks shown. Select a check to see the SQL and expected result.';
}
for(const b of filters)b.onclick=()=>{
  for(const f of filters) f.setAttribute('aria-pressed',String(f===b));
  for(const s of document.querySelectorAll('section')) s.hidden=b.dataset.filter!=='All'&&s.dataset.actor!==b.dataset.filter;
  refresh();
};
toggle.onclick=()=>{const open=visible().some(d=>!d.open);for(const d of visible())d.open=open;refresh()};
document.addEventListener('toggle',refresh,true);
refresh();
</script></html>`;
}
