/** Run against explicit public URLs from a visitor's region. See scripts/perf/README.md. */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { warm } from './warm.mjs';
import { devNull } from 'node:os';
import { parseArgs, promisify } from 'node:util';
import { chromium } from 'playwright';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    warm: { type: 'string' },
    runs: { type: 'string', default: '5' },
    profile: { type: 'string', default: 'native' },
    json: { type: 'boolean' }
  }
});
const runs = Number(values.runs);
const profile = values.profile;
if (
  !positionals.length ||
  (values.warm !== undefined && (!values.warm || positionals.length !== 1)) ||
  !Number.isSafeInteger(runs) ||
  runs < 1 ||
  !['native', 'desktop', 'phone'].includes(profile)
) {
  console.error(
    'Usage: node scripts/perf/website.mjs [--runs 5] [--profile native|desktop|phone] [--warm <site-performance.json>] [--json] <url> ...'
  );
  process.exit(2);
}
const urls = positionals.map((value) => {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use public HTTP or HTTPS URLs.');
  return url.href;
});

// Keep the two edge observations separate. A first request may already hit a warm cache. Ignore proxy and Early
// Hints header blocks, never print cookies, and leave redirects visible to the person checking the addresses.
const exec = promisify(execFile);
async function request(url) {
  const { stdout } = await exec('curl', [
    '-q',
    '-sS',
    '--globoff',
    '--compressed',
    '--max-time',
    '30',
    '-D',
    '-',
    '-o',
    devNull,
    '-w',
    '%{time_starttransfer}',
    '--url',
    url
  ]);
  const blocks = stdout.trim().split(/\r?\n\r?\n/);
  const ttfb = Math.round(Number(blocks.pop()) * 10000) / 10;
  const [status, ...lines] = blocks.pop().split(/\r?\n/);
  const h = new Headers();
  for (const line of lines) {
    const at = line.indexOf(':');
    if (at > 0) h.append(line.slice(0, at), line.slice(at + 1).trim());
  }
  return {
    status: Number(status.split(/\s+/)[1]),
    type: h.get('content-type')?.split(';')[0].trim().toLowerCase() ?? null,
    ttfb,
    cache: h.get('x-vercel-cache') ?? h.get('cf-cache-status') ?? h.get('cache-status') ?? h.get('x-cache'),
    region: h.get('x-vercel-id')?.split('::')[0] ?? h.get('cf-ray')?.split('-')[1] ?? h.get('x-amz-cf-pop'),
    cacheControl: h.get('cache-control')
  };
}

// One fresh browser context per pair. The second visit keeps HTTP cache and cookies, without going Back to a
// frozen copy of the first document. Native uses the network as it is, desktop and phone simulate the last mile.
async function pair(browser, url) {
  const phone = profile === 'phone';
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    isMobile: phone,
    deviceScaleFactor: phone ? 2 : 1
  });
  try {
    const page = await context.newPage();
    if (profile !== 'native') {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: phone ? 140 : 60,
        downloadThroughput: phone ? 250000 : 1250000,
        uploadThroughput: phone ? 100000 : 500000
      });
    }
    const visit = async () => {
      const response = await page.goto(url);
      // In-view lazy pictures can finish well after load, particularly on the phone profile. Wait for
      // the page's requests to settle, with a limit for analytics, polling and streaming connections.
      const settled = await page.waitForLoadState('networkidle', { timeout: 5000 }).then(
        () => true,
        (error) => {
          if (error.name === 'TimeoutError') return false;
          throw error;
        }
      );
      const metrics = await page.evaluate(async () => {
        let lcp = null;
        const observer = new PerformanceObserver((entries) => {
          lcp = Math.round(entries.getEntries().at(-1).startTime);
        });
        observer.observe({ type: 'largest-contentful-paint', buffered: true });
        await document.fonts.ready;
        await new Promise((done) => setTimeout(done, 350));
        observer.disconnect();
        const [nav] = performance.getEntriesByType('navigation');
        const fcp = performance.getEntriesByName('first-contentful-paint')[0];
        const resources = performance.getEntriesByType('resource').filter((r) => new URL(r.name).origin === location.origin);
        return {
          ttfb: Math.round(nav.responseStart),
          fcp: fcp ? Math.round(fcp.startTime) : null,
          lcp,
          js: resources.filter((r) => new URL(r.name).pathname.endsWith('.js')).length,
          bytes: resources.reduce((sum, r) => sum + r.transferSize, nav.transferSize)
        };
      });
      return { status: response.status(), settled, ...metrics };
    };
    const cold = await visit();
    await page.goto('about:blank');
    return { cold, warm: await visit() };
  } finally {
    await context.close();
  }
}

function median(numbers) {
  if (numbers.includes(null)) return null;
  numbers.sort((a, b) => a - b);
  const mid = Math.floor(numbers.length / 2);
  return numbers.length % 2 ? numbers[mid] : (numbers[mid - 1] + numbers[mid]) / 2;
}
if (values.warm) {
  const report = JSON.parse(await readFile(values.warm, 'utf8'));
  const warmed = await warm(report, urls[0], request);
  const failed = warmed.results.filter((r) => r.status !== 200);
  if (failed.length) process.exitCode = 1;
  if (values.json) console.log(JSON.stringify(warmed, null, 2));
  else {
    console.table(warmed.results.map(({ url, status, cache, region, ttfb }) => ({ url, status, cache, region, ttfb })));
    console.log(warmed.hot ? 'The regional sample hit the cache.' : 'Requested the static inventory.', failed.length, 'failed.');
  }
} else {
  const results = [];
  let browser;
  try {
    for (const url of urls) {
      const edge = [await request(url), await request(url)];
      const samples = [];
      const summary = {};
      if (edge.every(({ type, status }) => type === 'text/html' && (status < 300 || status >= 400))) {
        browser ??= await chromium.launch({ headless: true });
        for (let i = 0; i < runs; i++) samples.push(await pair(browser, url));
        for (const key of ['ttfb', 'fcp', 'lcp', 'js', 'bytes']) {
          summary[key] = ['cold', 'warm'].map((visit) => median(samples.map((p) => p[visit][key])));
        }
      }
      results.push({ url, edge, summary, samples });
    }
  } finally {
    await browser?.close();
  }
  if (values.json) console.log(JSON.stringify({ profile, runs, chromium: browser?.version(), results }, null, 2));
  else {
    console.log('curl first and second requests, then browser cold and warm medians in ms. An empty cell means no reading.');
    const show = (pair) => (pair?.some((n) => n != null) ? pair.map((n) => n ?? 'n/a').join(', ') : '');
    console.table(
      results.map(({ url, edge, summary, samples }) => ({
        url,
        status: show(edge.map((e) => e.status)),
        type: edge[0].type,
        'curl TTFB': show(edge.map((e) => e.ttfb)),
        cache: show(edge.map((e) => e.cache)),
        region: show(edge.map((e) => e.region)),
        'browser TTFB': show(summary.ttfb),
        FCP: show(summary.fcp),
        LCP: show(summary.lcp),
        'JS files': show(summary.js),
        bytes: show(summary.bytes),
        'still loading': samples.filter(({ cold, warm }) => !cold.settled || !warm.settled).length || ''
      }))
    );
  }
}
