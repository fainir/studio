/**
 * The endpoints a static website's build would stop at (#2141): every +server file of the developer's that does not
 * export `const prerender = true` itself, read by parsing rather than by matching text.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { staticExportEndpoints } from '../../src/main/project/endpoints';
import { endpointPrerenders } from '../../src/main/project/endpoint-parse';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const temp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'so-static-endpoints-')));
  dirs.push(d);
  return d;
};
const write = (dir: string, rel: string, text: string) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};

describe('whether an endpoint is always prerendered', () => {
  it('is only by its own top-level `export const prerender = true`, in either language', () => {
    for (const language of ['js', 'ts'] as const) {
      expect(
        endpointPrerenders(language, 'export const prerender = true;\nexport function GET() { return new Response("x"); }'),
        language
      ).toBe(true);
      expect(endpointPrerenders(language, 'export const prerender = false;'), language).toBe(false);
      expect(endpointPrerenders(language, "export const prerender = 'auto';"), language).toBe(false);
      expect(endpointPrerenders(language, 'export function GET() {}'), language).toBe(false);
      // Said in a comment or a string, or set on something else, it is not set.
      expect(endpointPrerenders(language, '// export const prerender = true;\nexport function GET() {}'), language).toBe(false);
      expect(endpointPrerenders(language, 'const note = "export const prerender = true";\nexport function GET() {}'), language).toBe(false);
      expect(endpointPrerenders(language, 'export let prerender = true;'), language).toBe(false);
      expect(endpointPrerenders(language, 'const prerender = true;\nexport { prerender };'), language).toBe(false);
      // Text that does not parse can't be shown to prerender.
      expect(endpointPrerenders(language, 'export const prerender = true;\nexport function GET( {'), language).toBe(false);
    }
    expect(endpointPrerenders('ts', 'export const prerender = true as const;\nexport const GET = (): Response => new Response("x");')).toBe(
      true
    );
    expect(endpointPrerenders('ts', 'export const prerender: boolean = true;')).toBe(true);
    expect(endpointPrerenders('ts', 'export const prerender = true satisfies boolean;')).toBe(true);
    expect(endpointPrerenders('ts', 'export const prerender = false as boolean;')).toBe(false);
  });
});

describe('the endpoints a static website cannot build', () => {
  it('are the developer’s endpoints that are not always prerendered, by route', async () => {
    const dir = temp();
    write(dir, 'src/routes/api/search/+server.ts', 'export const GET = () => new Response("x");');
    write(dir, 'src/routes/api/feed/+server.js', 'export const prerender = true;\nexport function GET() { return new Response("x"); }');
    write(dir, 'src/routes/(shop)/api/cart/+server.js', "export const prerender = 'auto';\nexport function GET() {}");
    write(dir, 'src/routes/generated/+server.js', 'export function GET() {}');
    write(dir, 'siteorigin/generated-manifest.json', JSON.stringify({ files: { 'src/routes/generated/+server.js': 'abc' } }));
    expect(await staticExportEndpoints(dir)).toEqual({ routes: ['/api/cart', '/api/search'], complete: true });
    expect(await staticExportEndpoints(temp())).toEqual({ routes: [], complete: true });
  });
});

describe('the page options Publish to web reads without running project code', () => {
  it('keeps inherited and explicitly prerendered pages static, and reports live pages and layouts by file', async () => {
    const dir = temp();
    write(dir, 'src/routes/+layout.js', 'export const prerender = true;');
    write(dir, 'src/routes/article/+page.server.ts', 'export const load = () => ({title:"A static article"});');
    write(dir, 'src/routes/static/+page.ts', 'export const prerender = true as const;');
    write(dir, 'src/routes/ignored/+page.js', 'const note = "export const prerender = false";');
    write(dir, 'src/routes/live/+page.server.ts', 'export const prerender = false; export const load = ({url}) => ({q:url.search});');
    write(dir, 'src/routes/catalogue/[slug]/+page.js', "export const prerender = 'auto';");
    write(dir, 'src/routes/(account)/+layout.server.js', 'export const prerender = false;');
    write(dir, 'src/routes/(account)/settings/+page.svelte', '<h1>Settings</h1>');
    write(dir, 'src/routes/api/feed/+server.js', 'export const prerender = true;');
    write(dir, 'src/routes/api/search/+server.ts', 'export function GET() {}');
    write(dir, 'src/routes/generated/+page.js', 'export const prerender = false;');
    write(dir, 'siteorigin/generated-manifest.json', JSON.stringify({ files: { 'src/routes/generated/+page.js': 'abc' } }));
    expect(await staticExportEndpoints(dir)).toEqual({
      routes: ['/api/search'],
      pageModules: ['src/routes/(account)/+layout.server.js', 'src/routes/catalogue/[slug]/+page.js', 'src/routes/live/+page.server.ts'],
      complete: true
    });
  });

  it('checks the route options kept as external edits even while the manifest still lists the generated files', async () => {
    const dir = temp();
    const root = 'src/routes/+layout.js';
    const page = 'src/routes/live/+page.js';
    write(dir, 'src/routes/+page.svelte', '<h1>Home</h1>');
    write(dir, root, 'export const prerender = false;');
    write(dir, page, 'export const prerender = false;');
    write(dir, 'siteorigin/generated-manifest.json', JSON.stringify({ files: { [root]: 'before', [page]: 'before' } }));
    expect(await staticExportEndpoints(dir, [page])).toEqual({ routes: [], pageModules: [page], complete: true });
    expect(await staticExportEndpoints(dir, [root, page])).toEqual({ routes: [], pageModules: [root, page], complete: true });
  });

  it('respects a universal module taking precedence over a server option and leaves unknown options to a server', async () => {
    const dir = temp();
    write(dir, 'src/routes/fixed/+page.server.ts', 'export const prerender = false;');
    write(dir, 'src/routes/fixed/+page.ts', 'export const prerender = true;');
    write(dir, 'src/routes/remote/+page.js', "export {mode as prerender} from './settings.js';");
    write(dir, 'src/routes/conditional/+page.js', 'export const prerender = Boolean(globalThis.fixed);');
    write(dir, 'src/routes/dynamic/+page.js', 'export const csr = false;');
    write(dir, 'src/routes/dynamic/+page.server.js', 'export const prerender = false;');
    expect(await staticExportEndpoints(dir)).toEqual({
      routes: [],
      pageModules: ['src/routes/conditional/+page.js', 'src/routes/dynamic/+page.server.js', 'src/routes/remote/+page.js'],
      complete: true
    });
  });

  it('checks well-known routes and destructured exports without mistaking a property key for the option', async () => {
    const dir = temp();
    const live = 'src/routes/notes/+page.ts';
    write(dir, 'src/routes/.well-known/catalogue/+server.js', 'export const GET = () => new Response("items");');
    write(dir, live, 'export const { render: [prerender = true] } = settings;');
    write(dir, 'src/routes/story/+page.js', 'export const { prerender: _mode } = settings;');
    expect(await staticExportEndpoints(dir)).toEqual({ routes: ['/.well-known/catalogue'], pageModules: [live], complete: true });
  });

  it('follows layout inheritance and resets to find only the live layouts a page actually uses', async () => {
    const dir = temp();
    const root = 'src/routes/+layout.js';
    const page = 'src/routes/private/story/+page.svelte';
    const layout = 'src/routes/private/+layout.js';
    write(dir, root, 'export const prerender = true;');
    write(dir, 'src/routes/+layout.server.ts', 'export const prerender = false;');
    write(dir, 'src/routes/+page.svelte', 'Home');
    write(dir, layout, 'export const prerender = false;');
    write(dir, 'src/routes/private/a/+page@.svelte', 'Outside');
    write(dir, 'src/routes/private/b/+layout.server.js', 'export const prerender = true;');
    write(dir, 'src/routes/private/b/story/+page.svelte', 'Fixed');
    write(dir, 'src/routes/private/c/+page.ts', 'export const prerender = true;');
    write(dir, 'siteorigin/generated-manifest.json', JSON.stringify({ files: { [root]: 'abc', [page]: 'def' } }));
    expect(await staticExportEndpoints(dir)).toEqual({ routes: [], complete: true });
    write(dir, page, 'Inherits the live layout');
    expect(await staticExportEndpoints(dir)).toEqual({ routes: [], pageModules: [layout], complete: true });
  });

  it('uses the framework default when project code replaces the root layout and omits its option', async () => {
    const dir = temp();
    const root = 'src/routes/+layout.js';
    write(dir, root, 'export const ssr = true;');
    write(dir, 'src/routes/+page.svelte', 'Home');
    expect(await staticExportEndpoints(dir)).toEqual({ routes: [], pageModules: [root], complete: true });
    write(dir, 'src/routes/+layout.server.ts', 'export const prerender = true;');
    expect(await staticExportEndpoints(dir)).toEqual({ routes: [], complete: true });
  });
});
