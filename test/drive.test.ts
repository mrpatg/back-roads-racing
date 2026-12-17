import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Kart } from '../src/game/kart.ts';
import { Race } from '../src/game/race.ts';
import { TrackPath } from '../src/track/path.ts';
import { parseTrack } from '../src/track/schema.ts';
import type { BuiltTrack } from '../src/track/builder.ts';

beforeAll(() => {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
});

/** Headless autopilot: steer at a point a few samples ahead, drive to the finish. */
function drive(file: string) {
  const track = parseTrack(JSON.parse(readFileSync(file, 'utf8')));
  const path = new TrackPath(track);
  const startSample = path.sampleForCenterIndex(track.start);
  const built = {
    path,
    startSample,
    finishSample: path.closed ? startSample : path.sampleForCenterIndex(track.finish ?? track.centerline.length - 1),
    checkpointSamples: track.checkpoints.map((c) => path.sampleForCenterIndex(c)),
  } as unknown as BuiltTrack;
  const kart = new Kart(path);
  kart.placeAt(path.closed ? path.wrap(startSample - 4) : startSample + 2);
  const race = new Race(track, built, kart.idx);
  const dt = 1 / 120;
  let wallHits = 0;
  const events: string[] = [];
  for (let t = 0; t < 60 * 30 && race.phase !== 'finished'; t += dt) {
    const target = path.samples[path.wrap(kart.idx + 7)].p;
    const want = Math.atan2(target.x - kart.pos.x, target.z - kart.pos.z);
    let d = want - kart.heading;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const steer = Math.max(-1, Math.min(1, -d * 3));
    kart.step(dt, { steer, throttle: 1, brake: 0, drift: false, reset: false }, race.phase === 'countdown');
    if (kart.wallHit > 0.29) wallHits++;
    const fwd = kart.forward();
    const sm = kart.loc.sample;
    for (const e of race.update(dt, kart.idx, fwd.x * sm.t.x + fwd.z * sm.t.z)) events.push(e.type);
    expect(Number.isFinite(kart.pos.x) && Number.isFinite(kart.pos.y)).toBe(true);
  }
  return { race, events, wallHits, length: path.length };
}

describe('autopilot can finish every bundled track', () => {
  it('Maple Fork Road (sprint)', () => {
    const r = drive('tracks/maple-fork-road.json');
    expect(r.race.phase).toBe('finished');
    expect(r.events.filter((e) => e === 'checkpoint').length).toBe(r.race.totalTargets - 1);
    const avg = r.length / r.race.time;
    console.log(`Maple Fork: ${r.race.time.toFixed(1)} s, avg ${(avg * 3.6).toFixed(0)} km/h, ${r.wallHits} wall hits`);
    expect(avg).toBeGreaterThan(12);
  });
  it('Test Hollow Loop (3-lap circuit)', () => {
    const r = drive('tracks/test-hollow-loop.json');
    expect(r.race.phase).toBe('finished');
    expect(r.race.lapTimes.length).toBe(3);
    console.log(`Hollow Loop laps: ${r.race.lapTimes.map((t) => t.toFixed(1)).join(', ')}`);
  });
});
