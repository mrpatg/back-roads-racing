import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateTrack } from '../src/track/schema.ts';

describe('bundled tracks', () => {
  for (const f of readdirSync('tracks').filter((f) => f.endsWith('.json'))) {
    it(`${f} is a valid v1 track`, () => {
      const t = JSON.parse(readFileSync(`tracks/${f}`, 'utf8'));
      const r = validateTrack(t);
      expect(r.errors).toEqual([]);
      expect(`${t.id}.json`).toBe(f);
    });
  }
});
