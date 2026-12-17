/** One centerline point per line so diffs and hand edits stay readable. */
export function formatTrack(t: object): string {
  return JSON.stringify(t, null, 2).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)(?:,\s+(-?[\d.]+))?\s+\]/g, (_m, a, b, c) =>
    c !== undefined ? `[${a}, ${b}, ${c}]` : `[${a}, ${b}]`,
  );
}
