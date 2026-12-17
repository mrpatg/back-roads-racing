import { parseTrack, type Track } from '../track/schema.ts';

const KEY = 'brr:tracks';

function readAll(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
}

export function listLocalTracks(): Track[] {
  return Object.values(readAll())
    .map((r) => {
      try {
        return parseTrack(r);
      } catch {
        return null;
      }
    })
    .filter((t): t is Track => !!t);
}

export function loadLocalTrack(id: string): Track | undefined {
  const r = readAll()[id];
  return r ? parseTrack(r) : undefined;
}

export function saveLocalTrack(t: Track) {
  const all = readAll();
  all[t.id] = t;
  localStorage.setItem(KEY, JSON.stringify(all));
}

export function deleteLocalTrack(id: string) {
  const all = readAll();
  delete all[id];
  localStorage.setItem(KEY, JSON.stringify(all));
}
