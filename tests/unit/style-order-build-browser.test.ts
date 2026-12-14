/**
 * The order of the stylesheets a built website loads (#5893): the theme's defaults first, then the components', then
 * the page's own, as the preview has them. They weigh the same (one class each), so whichever comes last wins. A site is
 * generated, built by the starter's own vite.config.js with the real SvelteKit, and opened in a browser, where each
 * element must show the style written for it and not the theme's. Two things turned the order around, each checked here:
 * SvelteKit writes the stylesheets it inlines before every one it links, so a theme too large to inline came after a
 * page's own small styles; and a component that both the shared header and a page place was split into a file of its
 * own, which loaded before the theme.
 */
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { ComponentDefinition, InstanceNode, LinkNode, OwnerRef, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { STYLES_DIR, generateProject } from '@generator/index';
import { hostEnv } from './fixtures/passenger-loader';

const STARTER = join(__dirname, '../../templates/sveltekit-brochure/files');
const npmCli = join(dirname(createRequire(import.meta.url).resolve('npm/package.json')), 'bin', 'npm-cli.js');
const ABOUT = 'pg_about';

/** A component the site wrote, on a theme's button: its one class weighs what `.so-btn` does. It runs a script. */
const BADGE = `<script>
	let count = $state(0);
</script>

<button class="so-btn badge" onclick={() => count++}>Badge {count}</button>

<style>
	:global(.badge) {
		min-height: 20px;
	}
</style>
`;

/**
 * Home and About, each with a button to the other and a picture, both styled by hand, and the Badge in the shared header
 * and on both.
 */
function site(): ProjectState {
  const start = createStarterState('blank', 'Harbour Lane', false);
  const styled = (owner: OwnerRef, name: string, padding: string, width: string): EditOperation[] =>
    [
      { type: 'node.insert', owner, parentId: null, primitive: 'button', newNodeId: `n_${name}btn`, text: 'Book a table' },
      { type: 'node.setStyle', owner, nodeId: `n_${name}btn`, scope: 'base', property: 'paddingInline', value: padding },
      { type: 'node.insert', owner, parentId: null, primitive: 'image', newNodeId: `n_${name}img` },
      { type: 'node.setStyle', owner, nodeId: `n_${name}img`, scope: 'base', property: 'width', value: width }
    ] as EditOperation[];
  const home = start.site.homePageId;
  const s = applyOperations(start, [
    { type: 'page.create', pageId: ABOUT, title: 'About', route: '/about/' } as EditOperation,
    ...styled({ kind: 'page', id: home }, 'home', '61px', '140px'),
    ...styled({ kind: 'page', id: ABOUT }, 'about', '73px', '90px')
  ]).state;
  for (const [id, name, target] of [
    [home, 'home', ABOUT],
    [ABOUT, 'about', home]
  ])
    (s.pages[id].nodes[`n_${name}btn`] as LinkNode).link = { type: 'page', target };
  s.components['project.badge'] = {
    id: 'project.badge',
    componentId: 'project.badge',
    contractVersion: 1,
    kind: 'code',
    owner: 'project',
    name: 'Badge',
    description: '',
    category: 'custom',
    tags: [],
    icon: 'component',
    properties: {},
    parts: {},
    source: BADGE,
    sourcePath: 'src/lib/siteorigin/custom/Badge.svelte',
    provenance: { createdBy: 'user' },
    license: 'Project'
  } as unknown as ComponentDefinition;
  for (const [tree, id] of [
    [s.site.shell.header, 'n_headbadge'],
    [s.pages[home], 'n_homebadge'],
    [s.pages[ABOUT], 'n_aboutbadge']
  ] as const) {
    tree.nodes[id] = { id, kind: 'instance', definitionId: 'project.badge', props: {} } as unknown as InstanceNode;
    tree.rootIds.push(id);
  }
  return s;
}

/** More of a theme's own rules than SvelteKit was ever set to write into a page (80 KB), none of which style anything. */
const LARGE_THEME = Array.from({ length: 3000 }, (_, i) => `.so-filler-${i} { margin: ${i}px; color: red; }`).join('\n');

let dir = '';
let browser: Browser | undefined;
const servers: Server[] = [];

/** Run `args` with this Node in the site's folder, to the end. */
function run(args: string[], env: Record<string, string> = {}): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, args, { cwd: dir, env: hostEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? done() : fail(new Error(`${args.slice(1).join(' ')} ended with ${code}:\n${out}`))));
  });
}

const TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

/** Build the website with `theme` after its theme's own rules, and serve a copy of it: its address. */
async function built(name: string, theme: string): Promise<string> {
  const sheet = join(dir, STYLES_DIR, 'theme.css');
  const own = readFileSync(sheet, 'utf8');
  writeFileSync(sheet, `${own}\n${theme}`);
  try {
    await run([npmCli, 'run', 'build', '--silent'], { NODE_ENV: 'production' });
  } finally {
    writeFileSync(sheet, own);
  }
  const root = join(dir, `.served-${name}`);
  cpSync(join(dir, 'build'), root, { recursive: true });
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://site.invalid').pathname;
    const file = join(root, path.endsWith('/') ? `${path}index.html` : path);
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** What the page shows of the styles written for it, each of which the theme has a default for. */
const shown = (page: Page) =>
  page.evaluate(() => {
    const of = (selector: string, property: string) =>
      [...document.querySelectorAll(selector)].map((el) => getComputedStyle(el).getPropertyValue(property));
    return {
      button: of('main a.so-btn', 'padding-inline-start'),
      picture: of('main .so-img', 'width'),
      badges: of('.badge', 'min-height')
    };
  });

const HOME = { button: ['61px'], picture: ['140px'], badges: ['20px', '20px'] };
const ABOUT_PAGE = { button: ['73px'], picture: ['90px'], badges: ['20px', '20px'] };

describe.skipIf(!existsSync(chromium.executablePath()))('the styles of a built website', () => {
  beforeAll(async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'so-style-order-')));
    cpSync(STARTER, dir, { recursive: true });
    for (const [path, text] of generateProject(site())) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    // The icon every page links, which the app draws.
    mkdirSync(join(dir, 'static'), { recursive: true });
    writeFileSync(join(dir, 'static/apple-touch-icon.png'), '');
    await run([npmCli, 'ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline', '--loglevel=error']);
    browser = await chromium.launch();
  }, 480_000);

  afterAll(async () => {
    await browser?.close();
    for (const server of servers) server.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ['a theme as large as a published one', LARGE_THEME],
    ['a small theme', '']
  ])(
    'win over the defaults of %s, on a page opened directly and on one moved to',
    async (name, theme) => {
      const address = await built(theme ? 'large' : 'small', theme);
      const sheets = readdirSync(join(dir, 'build/_app/immutable/assets')).filter((f) => f.endsWith('.css'));
      const largest = Math.max(...sheets.map((f) => readFileSync(join(dir, 'build/_app/immutable/assets', f), 'utf8').length));
      expect(largest > 80 * 1024, name).toBe(!!theme);

      for (const [path, expected] of [
        ['/', HOME],
        ['/about/', ABOUT_PAGE]
      ] as const) {
        const page = await browser!.newPage();
        await page.goto(address + path, { waitUntil: 'networkidle' });
        expect(await shown(page), path).toEqual(expected);
        await page.close();
      }

      // From Home to About and back without loading a document, which adds About's stylesheets to Home's.
      const page = await browser!.newPage();
      await page.goto(address + '/', { waitUntil: 'networkidle' });
      await page.evaluate(() => void ((window as { stayed?: boolean }).stayed = true));
      const move = async (to: string) => {
        await page.locator('main a.so-btn').click();
        await page.waitForURL(address + to);
      };
      await move('/about/');
      await expect.poll(() => shown(page)).toEqual(ABOUT_PAGE);
      await move('/');
      await expect.poll(() => shown(page)).toEqual(HOME);
      expect(await page.evaluate(() => (window as { stayed?: boolean }).stayed)).toBe(true);
      await page.close();
    },
    240_000
  );
});
