import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { isolatedPerfDir, restore, restoreProfile } from '../../scripts/perf/restore';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folders() {
  const dir = mkdtempSync(join(tmpdir(), 'perf-restore-'));
  dirs.push(dir);
  const profile = join(dir, 'profile');
  const saved = join(dir, 'saved');
  const tools = join(profile, 'website-tools', 'entries', 'project', 'node_modules');
  const binary = join(profile, 'native-binaries', 'binding.node');
  mkdirSync(tools, { recursive: true });
  mkdirSync(dirname(binary), { recursive: true });
  return { profile, saved, tools, binary };
}

it('keeps the exact native files the warm-up loaded while restoring the rest of the profile', () => {
  const { profile, saved, tools, binary } = folders();
  const binding = join(tools, 'binding.node');
  const dep = join(tools, 'changed.js');
  const deleted = join(tools, 'gone.js');
  const added = join(tools, 'new.js');
  const settings = join(profile, 'settings.json');
  writeFileSync(binary, 'native code');
  linkSync(binary, binding);
  const before = statSync(binding, { bigint: true });
  writeFileSync(dep, 'first');
  writeFileSync(deleted, 'original');
  writeFileSync(settings, '{}');
  restore(profile, saved);
  writeFileSync(dep, 'other');
  rmSync(deleted);
  writeFileSync(added, 'unexpected');
  writeFileSync(settings, '{"new":true}');
  writeFileSync(join(profile, 'SingletonLock'), 'stale');
  restoreProfile(saved, profile);
  for (const file of [binding, binary]) {
    const after = statSync(file, { bigint: true });
    expect([after.dev, after.ino, after.nlink]).toEqual([before.dev, before.ino, 2n]);
  }
  expect(readFileSync(dep, 'utf8')).toBe('first');
  expect(readFileSync(deleted, 'utf8')).toBe('original');
  expect(existsSync(added)).toBe(false);
  expect(readFileSync(settings, 'utf8')).toBe('{}');
  expect(existsSync(join(profile, 'SingletonLock'))).toBe(false);
});

it('restores a replaced store without following links, and removes one absent from the warm-up', () => {
  const { profile, saved, tools, binary } = folders();
  const folder = dirname(binary);
  rmSync(folder, { recursive: true });
  writeFileSync(join(tools, 'original'), 'saved');
  restore(profile, saved);
  rmSync(join(profile, 'website-tools'), { recursive: true });
  mkdirSync(folder);
  writeFileSync(binary, 'added');
  const other = join(profile, '..', 'other');
  mkdirSync(other);
  writeFileSync(join(other, 'keep'), 'unchanged');
  symlinkSync(other, join(profile, 'website-tools'), 'junction');
  restoreProfile(saved, profile);
  expect(readFileSync(join(other, 'keep'), 'utf8')).toBe('unchanged');
  expect(readFileSync(join(tools, 'original'), 'utf8')).toBe('saved');
  expect(existsSync(folder)).toBe(false);
});

it('isolates the preview from installed packages above the project and profile, even through a link', () => {
  const { profile } = folders();
  const outer = dirname(profile);
  const inner = join(profile, 'work');
  const alias = join(outer, 'alias');
  mkdirSync(inner);
  symlinkSync(inner, alias, 'junction');
  expect(isolatedPerfDir(alias)).toBe(join(realpathSync(inner), '.tmp', 'perf'));
  mkdirSync(join(profile, 'node_modules'));
  expect(() => isolatedPerfDir(alias)).toThrow(/outside any project/);
});
