import '../../src/style.css';
import './babylon.css';
import { Game } from './game.ts';
import { formatTime } from '../../src/game/race.ts';
import { haversine } from '../../src/track/geo.ts';
import { parseTrack, trackFingerprint, type Track } from '../../src/track/schema.ts';
import { deleteLocalTrack, listLocalTracks, loadLocalTrack, saveLocalTrack } from '../../src/ui/storage.ts';

const app = document.getElementById('app')!;

const bundled = Object.values(import.meta.glob('../../tracks/*.json', { eager: true, import: 'default' }))
  .map((raw) => {
    try {
      return parseTrack(raw);
    } catch (e) {
      console.error(e);
      return null;
    }
  })
  .filter((t): t is Track => !!t)
  .sort((a, b) => a.name.localeCompare(b.name));

let game: Game | null = null;

function trackLengthKm(t: Track) {
  let d = 0;
  const c = t.centerline;
  for (let i = 1; i < c.length; i++) d += haversine([c[i - 1][0], c[i - 1][1]], [c[i][0], c[i][1]]);
  if (t.mode === 'circuit') d += haversine([c[c.length - 1][0], c[c.length - 1][1]], [c[0][0], c[0][1]]);
  return d / 1000;
}

function bestOf(t: Track) {
  const v = localStorage.getItem(`brr:best:${t.id}:${trackFingerprint(t)}`);
  return v ? Number(v) : null;
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function card(t: Track, href: string, local = false) {
  const climb = Math.round(Math.max(...t.centerline.map((p) => p[2])) - Math.min(...t.centerline.map((p) => p[2])));
  return `<li class="track-card">
    <a href="${href}">
      <div class="name">${esc(t.name)}</div>
      <div class="meta">${t.mode === 'circuit' ? `Circuit · ${t.laps ?? 3} laps` : 'Sprint'} · ${trackLengthKm(t).toFixed(1)} km · ${climb} m relief</div>
      <div class="meta">Best ${formatTime(bestOf(t))}</div>
    </a>
    ${local ? `<button class="del" data-del="${esc(t.id)}" aria-label="Delete">✕</button>` : ''}
  </li>`;
}

function showMenu() {
  const locals = listLocalTracks();
  app.innerHTML = `<div class="menu">
    <header><h1>Back Roads Racing</h1><p>Real roads. Tiny karts. Beat your friends' times.</p><p class="engine-note">Babylon.js build · <a href="../">switch to the Three.js build</a></p></header>
    <section><h2>Tracks</h2><ul class="tracks">${bundled.map((t) => card(t, `#/race/${t.id}`)).join('')}</ul></section>
    ${locals.length ? `<section><h2>Your tracks (this device)</h2><ul class="tracks">${locals.map((t) => card(t, `#/race/local/${t.id}`, true)).join('')}</ul></section>` : ''}
    <section class="actions">
      <a class="btn primary" href="../#/create">Create a track from real roads</a>
      <label class="btn">Open track file<input type="file" accept=".json,application/json" hidden></label>
    </section>
    <footer>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> · Elevation: AWS Terrain Tiles · Babylon.js · v${__APP_VERSION__}</footer>
  </div>`;
  app.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((b) =>
    b.addEventListener('click', () => {
      if (confirm('Delete this track from this device?')) {
        deleteLocalTrack(b.dataset.del!);
        showMenu();
      }
    }),
  );
  app.querySelector<HTMLInputElement>('input[type=file]')!.addEventListener('change', async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const t = parseTrack(JSON.parse(await f.text()));
      saveLocalTrack(t);
      location.hash = `#/race/local/${t.id}`;
    } catch (err) {
      alert(String(err instanceof Error ? err.message : err));
    }
  });
}

function startRace(t: Track) {
  app.innerHTML = '<div class="game-root"></div>';
  const root = app.querySelector<HTMLElement>('.game-root')!;
  try {
    game = new Game(root, t, { onExit: () => (location.hash = '#/') });
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="menu"><h2>Could not build this track</h2><pre>${esc(String(e))}</pre><a class="btn" href="#/">Back</a></div>`;
  }
}

function route() {
  game?.dispose();
  game = null;
  const h = location.hash.replace(/^#\/?/, '').split('?')[0];
  const parts = h.split('/');
  if (parts[0] === 'race') {
    const t = parts[1] === 'local' ? loadLocalTrack(parts[2]) : bundled.find((x) => x.id === parts[1]);
    if (!t) {
      app.innerHTML = `<div class="menu"><h2>Track not found</h2><a class="btn" href="#/">Back</a></div>`;
      return;
    }
    startRace(t);
  } else if (parts[0] === 'create') {
    location.href = '../#/create';
  } else showMenu();
}

window.addEventListener('hashchange', route);
route();
