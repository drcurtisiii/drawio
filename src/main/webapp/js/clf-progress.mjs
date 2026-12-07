// One loader for every save and load: a ring with the percentage in its middle, shown above everything (dialogs too).
// Real byte progress is shown where the browser can measure it; otherwise the ring creeps toward 90% and finishes at 100%.
const R = 26, C = 2 * Math.PI * R;
let styled = false;
function style() {
  if (styled) return; styled = true;
  const s = document.createElement('style');
  s.textContent = `
.clf-progress{margin:auto;inset:0;border:0;padding:22px 26px 18px;border-radius:14px;min-width:190px;max-width:320px;
  background:var(--clf-surface,#fff);color:var(--clf-ink,#183246);box-shadow:0 18px 50px #0d29394d;
  font:600 13px system-ui,sans-serif;text-align:center}
.clf-progress::backdrop{background:#0d293933}
.clf-progress svg{display:block;margin:0 auto 10px;width:84px;height:84px}
.clf-progress .track{fill:none;stroke:var(--clf-line,#dbe3e8);stroke-width:7}
.clf-progress .bar{fill:none;stroke:#e16f0b;stroke-width:7;stroke-linecap:round;transform:rotate(-90deg);transform-origin:50% 50%;transition:stroke-dashoffset .18s linear}
.clf-progress text{font:700 17px system-ui,sans-serif;fill:currentColor}
.clf-progress .what{display:block;line-height:1.35;overflow-wrap:anywhere}`;
  document.head.append(s);
}

/** Shows the loader. Call set(fraction 0..1) for real progress, text(label) to change the words, and finish() or close(). */
export function startProgress(label) {
  style();
  const box = document.createElement('div');
  box.className = 'clf-ui clf-progress';
  box.setAttribute('popover', 'manual');
  box.setAttribute('role', 'progressbar');
  box.setAttribute('aria-valuemin', '0');
  box.setAttribute('aria-valuemax', '100');
  box.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true"><circle class="track" cx="32" cy="32" r="${R}"/>`
    + `<circle class="bar" cx="32" cy="32" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${C}"/>`
    + `<text x="32" y="32" text-anchor="middle" dominant-baseline="central">0%</text></svg><span class="what"></span>`;
  const bar = box.querySelector('.bar'), pct = box.querySelector('text'), what = box.querySelector('.what');
  document.body.append(box);
  let shown = 0, real = null, closed = false;
  const draw = () => {
    const p = Math.round(shown);
    bar.setAttribute('stroke-dashoffset', String(C * (1 - shown / 100)));
    pct.textContent = p + '%';
    box.setAttribute('aria-valuenow', String(p));
  };
  const text = t => { what.textContent = t; box.setAttribute('aria-label', t); };
  // Move toward the real figure when there is one, otherwise creep toward 90%. Never go backwards.
  const timer = setInterval(() => {
    const target = real === null ? 90 : Math.min(99, real * 100);
    shown = real === null ? shown + (target - shown) * .035 : Math.max(shown, shown + (target - shown) * .35);
    draw();
  }, 90);
  text(label); draw();
  try { box.showPopover(); } catch { box.style.cssText = 'position:fixed;z-index:2147483647'; }
  const close = () => {
    if (closed) return; closed = true; clearInterval(timer);
    try { box.hidePopover(); } catch {}
    box.remove();
  };
  return {
    text,
    set(fraction) { if (Number.isFinite(fraction)) real = Math.max(real ?? 0, Math.min(1, Math.max(0, fraction))); },
    async finish() {
      if (closed) return;
      clearInterval(timer); shown = 100; draw();
      await new Promise(r => setTimeout(r, 350));
      close();
    },
    close
  };
}

/** Runs one save or load step with the loader showing; run(progress) may report real progress. */
export async function withProgress(label, run) {
  const p = startProgress(label);
  try { const result = await run(p); await p.finish(); return result; }
  catch (error) { p.close(); throw error; }
}

/** Reads a fetch Response body while reporting progress; size is the expected byte count when the server gives none. */
export async function readText(response, onProgress, size) {
  const total = Number(response.headers.get('Content-Length')) || Number(size) || 0;
  if (!onProgress || !response.body || !total) return response.text();
  const reader = response.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    onProgress(Math.min(1, got / total));
  }
  return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
}

/** Reads a File (from disk) as text, with progress. */
export function readFile(file, onProgress) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}
