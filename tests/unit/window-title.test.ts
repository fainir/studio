import { describe, expect, it } from 'vitest';
import { projectDisplayName, windowTitle } from '../../src/shared/project-name';

describe('windowTitle (#811)', () => {
  it('names the open project before the app', () => {
    expect(windowTitle('Tide & Timber')).toBe('Tide & Timber — SiteOrigin Studio');
  });

  it('is the app’s name alone with no project open, or with nothing to name it by', () => {
    expect(windowTitle(null)).toBe('SiteOrigin Studio');
    expect(windowTitle('   ')).toBe('SiteOrigin Studio');
  });

  it('is the app’s name alone, without throwing, for a name edited on disk into something that is not text', () => {
    expect(windowTitle(42 as unknown as string)).toBe('SiteOrigin Studio');
  });

  it('names a working copy by its own name, whatever its site is called', () => {
    const state = { manifest: { workingCopyName: 'Tide & Timber (client draft)' }, site: { name: 'Tide & Timber' } };
    expect(windowTitle(projectDisplayName(state))).toBe('Tide & Timber (client draft) — SiteOrigin Studio');
  });
});
