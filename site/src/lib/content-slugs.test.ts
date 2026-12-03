import { describe, expect, it } from 'vitest';
import { storyHref } from './content-slugs';

describe('storyHref', () => {
  it('builds the /s/ path from the slug unchanged', () => {
    expect(storyHref('meeting-2026-08-27-11040')).toBe('/s/meeting-2026-08-27-11040/');
  });
});
