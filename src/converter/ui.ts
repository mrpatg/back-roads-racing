import { validateTrack, type Track } from '../track/schema.ts';
import { saveLocalTrack } from '../ui/storage.ts';
import { convert, DEFAULT_OPTIONS, parseWaypoints, type ConvertResult } from './convert.ts';
import { browserTileLoader } from './elevation.ts';
import { fetchOverpass, type OverpassResponse } from './overpass.ts';

const PRESETS: { name: string; mode: 'sprint' | 'circuit'; waypoints: string }[] = [
  {
    name: 'Maple Fork Road',
    mode: 'sprint',
    waypoints: '37.871698, -81.263254\n37.872000, -81.236900\n37.876213, -81.185733',
  },
];

const CACHE_PREFIX = 'brr:overpass:';

/** Cache Overpass answers per query so tweaking options never re-queries. */
async function cachedOverpass(query: string, log: (m: string) => void): Promise<OverpassResponse> {
  let h = 0;
  for (let i = 0; i < query.length; i++) h = (Math.imul(h, 31) + query.charCodeAt(i)) | 0;
  const key = CACHE_PREFIX + (h >>> 0).toString(36);
  const hit = sessionStorage.getItem(key);
  if (hit) {
    log('  (using cached OpenStreetMap answer)');
    return JSON.parse(hit);
  }
  const res = await fetchOverpass(query, log);
  try {
    sessionStorage.setItem(key, JSON.stringify(res));
  } catch {
    /* quota: fine */
  }
  return res;
}

function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Pretty JSON with one point per line (matches scripts/convert-track.ts). */
export function formatTrack(t: Track): string {
  return JSON.stringify(t, null, 2).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)(?:,\s+(-?[\d.]+))?\s+\]/g, (_m, a, b, c) =>
    c !== undefined ? `[${a}, ${b}, ${c}]` : `[${a}, ${b}]`,
  );
}

export function showConverter(app: HTMLElement) {
  app.innerHTML = `<div class="menu conv">
    <header><h1>Create a track</h1>
    <p>Pick points along real roads. The route follows the roads between them, then gets widened, smoothed and given real elevation.</p></header>
    <label for="c-preset">Start from</label>
    <select id="c-preset"><option value="">Blank</option>${PRESETS.map((p, i) => `<option value="${i}">${p.name}</option>`).join('')}</select>
    <label for="c-name">Track name</label>
    <input id="c-name" type="text" placeholder="e.g. Maple Fork Road" />
    <label for="c-wp">Waypoints (one "lat, lon" per line, in driving order)</label>
    <textarea id="c-wp" placeholder="37.8717, -81.2632&#10;37.8762, -81.1857"></textarea>
    <div class="note">Tip: in most map apps, long-press a spot on the road to copy its coordinates. Google Maps and OpenStreetMap links work too. Put a point on every road you want to use, so the route can't take a shortcut.</div>
    <div class="row"><button id="c-gps">+ Add my location</button></div>
    <div class="row">
      <label><input type="radio" name="c-mode" value="sprint" checked> Sprint (A → B)</label>
      <label><input type="radio" name="c-mode" value="circuit"> Circuit (loop back to start)</label>
      <label>Laps <input id="c-laps" type="number" min="1" max="20" value="3" style="width:4em"></label>
    </div>
    <label for="c-width">Road width ×<span id="c-wv"></span></label>
    <input id="c-width" type="range" min="1.2" max="2.6" step="0.1" value="${DEFAULT_OPTIONS.widthScale}" />
    <label for="c-soft">Corner softening <span id="c-sv"></span></label>
    <input id="c-soft" type="range" min="0" max="1" step="0.1" value="${DEFAULT_OPTIONS.softening}" />
    <div class="row"><label><input id="c-ctx" type="checkbox" checked> Use OSM surroundings (woods, fields, buildings)</label></div>
    <div class="row"><button id="c-go" class="primary">Build track</button><a class="btn" href="#/">Back</a></div>
    <div class="note">Road data is fetched only now, while creating (2 requests to the shared Overpass API). Saved tracks are self-contained, so racing never hits the map servers.</div>
    <div id="c-log" class="log" hidden></div>
    <div id="c-out" hidden>
      <canvas id="c-map" width="600" height="360"></canvas>
      <canvas id="c-prof" width="600" height="120"></canvas>
      <div id="c-stats" class="note"></div>
      <div class="row">
        <button id="c-race" class="primary">Race it</button>
        <button id="c-dl">Download JSON</button>
        <button id="c-share">Share file</button>
        <button id="c-copy">Copy JSON</button>
      </div>
      <div class="note">To add it to the game for everyone, commit the JSON to <code>/tracks</code> in the repo (or send the file to Claude).</div>
    </div>
    <footer>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> · Elevation: AWS Terrain Tiles (Mapzen and others)</footer>
  </div>`;
  const $ = <T extends HTMLElement>(id: string) => app.querySelector<T>('#' + id)!;
  const name = $<HTMLInputElement>('c-name'),
    wp = $<HTMLTextAreaElement>('c-wp'),
    width = $<HTMLInputElement>('c-width'),
    soft = $<HTMLInputElement>('c-soft');
  const logEl = $('c-log');
  const syncLabels = () => {
    $('c-wv').textContent = (+width.value).toFixed(1);
    $('c-sv').textContent = `${Math.round(+soft.value * 100)}%`;
  };
  width.oninput = soft.oninput = syncLabels;
  syncLabels();
  // Restore last form state.
  const saved = JSON.parse(localStorage.getItem('brr:conv-form') || 'null');
  if (saved) {
    name.value = saved.name ?? '';
    wp.value = saved.wp ?? '';
  }
  $<HTMLSelectElement>('c-preset').onchange = (e) => {
    const p = PRESETS[+(e.target as HTMLSelectElement).value];
    if (!p) return;
    name.value = p.name;
    wp.value = p.waypoints;
    app.querySelector<HTMLInputElement>(`input[name=c-mode][value=${p.mode}]`)!.checked = true;
  };
  $('c-gps').onclick = () => {
    if (!navigator.geolocation) return alert('Location is not available.');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        wp.value = (wp.value.trim() ? wp.value.trim() + '\n' : '') + `${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}`;
      },
      (err) => alert('Could not get location: ' + err.message),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  let result: ConvertResult | null = null;
  const log = (m: string) => {
    logEl.hidden = false;
    logEl.textContent += m + '\n';
    logEl.scrollTop = logEl.scrollHeight;
  };

  $('c-go').onclick = async () => {
    const waypoints = parseWaypoints(wp.value);
    localStorage.setItem('brr:conv-form', JSON.stringify({ name: name.value, wp: wp.value }));
    logEl.textContent = '';
    $('c-out').hidden = true;
    const btn = $<HTMLButtonElement>('c-go');
    btn.disabled = true;
    try {
      log(`${waypoints.length} waypoints`);
      result = await convert(
        {
          name: name.value.trim(),
          mode: app.querySelector<HTMLInputElement>('input[name=c-mode]:checked')!.value as 'sprint' | 'circuit',
          laps: Math.max(1, Math.min(20, +$<HTMLInputElement>('c-laps').value || 3)),
          waypoints,
          widthScale: +width.value,
          softening: +soft.value,
          includeContext: $<HTMLInputElement>('c-ctx').checked,
        },
        { overpass: (q) => cachedOverpass(q, log), tiles: browserTileLoader, log },
      );
      const v = validateTrack(result.track);
      if (!v.ok) throw new Error(v.errors.join('\n'));
      log(`Done: ${(result.stats.lengthM / 1000).toFixed(2)} km, ${Math.round(result.stats.bytes / 1024)} KB`);
      showResult(result);
    } catch (e) {
      log('✖ ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      btn.disabled = false;
    }
  };

  const showResult = (r: ConvertResult) => {
    $('c-out').hidden = false;
    drawPreview($<HTMLCanvasElement>('c-map'), $<HTMLCanvasElement>('c-prof'), r.track);
    $('c-stats').innerHTML =
      `${(r.stats.lengthM / 1000).toFixed(2)} km · ${Math.round(r.stats.minEle)}–${Math.round(r.stats.maxEle)} m elevation · ${r.track.checkpoints.length} checkpoints · ${r.track.segments.length} segments` +
      (r.warnings.length ? `<div class="warn">${r.warnings.map((w) => '⚠ ' + w).join('<br>')}</div>` : '');
  };

  $('c-race').onclick = () => {
    if (!result) return;
    saveLocalTrack(result.track);
    location.hash = `#/race/local/${result.track.id}`;
  };
  $('c-dl').onclick = () => result && download(`${result.track.id}.json`, formatTrack(result.track) + '\n');
  $('c-copy').onclick = async () => {
    if (!result) return;
    await navigator.clipboard.writeText(formatTrack(result.track) + '\n');
    $('c-copy').textContent = 'Copied!';
  };
  $('c-share').onclick = async () => {
    if (!result) return;
    const file = new File([formatTrack(result.track) + '\n'], `${result.track.id}.json`, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: result.track.name });
    else download(file.name, await file.text());
  };
}

function drawPreview(map: HTMLCanvasElement, prof: HTMLCanvasElement, t: Track) {
  const ctx = map.getContext('2d')!;
  const W = map.width,
    H = map.height;
  ctx.clearRect(0, 0, W, H);
  const lat0 = t.centerline[0][0];
  const kx = Math.cos((lat0 * Math.PI) / 180);
  const xs = t.centerline.map((p) => p[1] * kx),
    ys = t.centerline.map((p) => -p[0]);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const s = Math.min((W - 40) / (maxX - minX || 1), (H - 40) / (maxY - minY || 1));
  const X = (i: number) => 20 + (xs[i] - minX) * s + (W - 40 - (maxX - minX) * s) / 2;
  const Y = (i: number) => 20 + (ys[i] - minY) * s + (H - 40 - (maxY - minY) * s) / 2;
  const colors: Record<string, string> = { asphalt: '#e9e6dc', gravel: '#c9b48a', dirt: '#b07a4a' };
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  for (const seg of t.segments) {
    ctx.strokeStyle = colors[seg.surface];
    ctx.beginPath();
    for (let i = seg.from; i <= Math.min(seg.to + 1, xs.length - 1); i++) (i === seg.from ? ctx.moveTo : ctx.lineTo).call(ctx, X(i), Y(i));
    ctx.stroke();
  }
  for (const st of t.structures) {
    ctx.strokeStyle = st.type === 'bridge' ? '#5fb0ff' : '#555';
    ctx.lineWidth = 7;
    ctx.beginPath();
    for (let i = st.from; i <= st.to; i++) (i === st.from ? ctx.moveTo : ctx.lineTo).call(ctx, X(i), Y(i));
    ctx.stroke();
  }
  const dot = (i: number, c: string, r = 6) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(X(i), Y(i), r, 0, Math.PI * 2);
    ctx.fill();
  };
  t.checkpoints.forEach((c) => dot(c, '#ff8a1f', 4));
  dot(t.start, '#3ccf5a');
  if (t.mode === 'sprint') dot(t.finish ?? xs.length - 1, '#e8432e');

  const p = prof.getContext('2d')!;
  const PW = prof.width,
    PH = prof.height;
  p.clearRect(0, 0, PW, PH);
  const e = t.centerline.map((c) => c[2]);
  const lo = Math.min(...e),
    hi = Math.max(...e);
  p.fillStyle = '#6a9140';
  p.beginPath();
  p.moveTo(0, PH);
  e.forEach((v, i) => p.lineTo((i / (e.length - 1)) * PW, PH - 10 - ((v - lo) / (hi - lo || 1)) * (PH - 20)));
  p.lineTo(PW, PH);
  p.fill();
  p.fillStyle = '#fff';
  p.font = '12px system-ui';
  p.fillText(`${Math.round(hi)} m`, 6, 14);
  p.fillText(`${Math.round(lo)} m`, 6, PH - 4);
}
