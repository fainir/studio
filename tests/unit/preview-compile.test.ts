import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cacheCompiler } from '../../src/runtime/preview-compile';

const request = { id: '/src/a.svelte', filename: '/site/src/a.svelte', normalizedFilename: '/src/a.svelte', cssId: 'a.css', ssr: false };
const options = { emitCss: true, compilerOptions: { css: 'external', dev: true, hmr: true, runes: () => true } };
const map = { sources: ['a.svelte'], sourcesContent: ['first'], mappings: 'AAAA' };
const good = () => ({ lang: 'js', compiled: { js: { code: 'render()', map }, css: { code: 'p{}', map, hasGlobal: false }, warnings: [] } });

describe('reopening the first preview', () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'preview-compile-'));
    file = join(dir, 'app-cache', 'slot');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  async function prime() {
    const first = cacheCompiler(async () => good(), file, 'tools');
    await first.cached(request, 'code', options, {}, map);
    await first.finish();
  }
  it('replays fresh copies with both maps and CSS, and leaves the file alone on hits', async () => {
    await prime();
    const original = await readFile(file);
    const compile = vi.fn(async () => good());
    const second = cacheCompiler(compile, file, 'tools');
    const result = await second.cached(request, 'code', options, {}, map);
    expect(result).toEqual(good());
    result.compiled.js.code = 'mutated';
    expect(await second.cached(request, 'code', options, {}, map)).toEqual(good());
    expect(compile).not.toHaveBeenCalled();
    await second.finish();
    expect(await readFile(file)).toEqual(original);
    await second.cached(request, 'code', options, {}, map);
    expect(compile).toHaveBeenCalledOnce();
  });
  it('recompiles changed inputs, the other target and options with side effects', async () => {
    await prime();
    const compile = vi.fn(async () => good());
    const c = cacheCompiler(compile, file, 'tools');
    await c.cached({ ...request, ssr: true }, 'code', options, {}, map);
    await c.cached({ ...request, cssId: 'b.css' }, 'code', options, {}, map);
    await c.cached(request, 'new code', options, {}, map);
    await c.cached(request, 'code', options, {}, { ...map, sourcesContent: ['second'] });
    await c.cached(request, 'code', { ...options, dynamicCompileOptions: () => ({}) }, {}, map);
    await c.cached(request, 'code', { ...options, stats: {} }, {}, map);
    await c.cached(request, 'code', { ...options, emitCss: false }, {}, map);
    await c.cached(request, 'code', { ...options, compilerOptions: { ...options.compilerOptions, cssHash: () => '' } }, {}, map);
    await c.cached(request, 'code', { ...options, server: { config: { experimental: { hmrPartialAccept: true } } } }, {}, map);
    const changed = cacheCompiler(compile, file, 'new tools');
    await changed.cached(request, 'code', options, {}, map);
    expect(compile).toHaveBeenCalledTimes(10);
    await c.finish();
    await changed.finish();
  });
  it('never conceals warnings or an error from the compiler', async () => {
    const c = cacheCompiler(async () => ({ ...good(), compiled: { ...good().compiled, warnings: ['diagnostic'] } }), file, 'tools');
    await c.cached(request, 'code', options, {}, map);
    await c.finish();
    const next = cacheCompiler(
      async () => {
        throw new Error('compilation failed');
      },
      file,
      'tools'
    );
    await expect(next.cached(request, 'code', options, {}, map)).rejects.toThrow('compilation failed');
    await next.finish();
  });
  it('treats truncated data and malformed results as misses', async () => {
    await prime();
    const [[key]] = JSON.parse((await readFile(file, 'utf8')).slice(64));
    const body = JSON.stringify([[key, '{']]);
    for (const data of ['bad', createHash('sha256').update(body).digest('hex') + body]) {
      await writeFile(file, data);
      const compile = vi.fn(async () => good());
      const c = cacheCompiler(compile, file, 'tools');
      expect(await c.cached(request, 'code', options, {}, map)).toEqual(good());
      expect(compile).toHaveBeenCalledOnce();
      await c.finish();
    }
  });
});
