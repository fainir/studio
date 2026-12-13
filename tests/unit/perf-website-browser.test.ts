import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

it('measures both edge requests and a cold and repeat browser visit without mistaking an API or redirect for a page', async () => {
  const requests = new Map<string, number>();
  const server = createServer((req, res) => {
    const path = req.url!;
    const hits = (requests.get(path) ?? 0) + 1;
    requests.set(path, hits);
    res.setHeader('Set-Cookie', 'visitor=never-print-this');
    if (path === '/story/?utm_source=reader') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Vercel-Cache': hits === 1 ? 'MISS' : 'HIT',
        'X-Vercel-Id': 'cpt1::iad1::example'
      });
      res.end('<h1>Test story</h1><script src="/story.js"></script>');
    } else if (path === '/story.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript', 'Cache-Control': 'public,max-age=3600' });
      res.end('document.title = "Ready";');
    } else if (path === '/api/live') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'CF-Cache-Status': 'DYNAMIC',
        'CF-Ray': 'example-JNB',
        'Cache-Control': 'private, no-store'
      });
      res.end('{}');
    } else if (path === '/moved') {
      res.writeHead(301, { Location: '/unexpected', 'Content-Type': 'text/html', 'Cache-Status': '"Netlify Edge"; hit' });
      res.end();
    } else {
      res.writeHead(404, { 'X-Cache': 'Error from cloudfront', 'X-Amz-Cf-Pop': 'JNB51-P1' });
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No test port');
    const urls = ['/story/?utm_source=reader', '/api/live', '/moved', '/missing'].map((p) => `http://127.0.0.1:${address.port}${p}`);
    const { stdout } = await promisify(execFile)(process.execPath, [
      'scripts/perf/website.mjs',
      '--json',
      '--profile',
      'desktop',
      '--runs',
      '1',
      ...urls
    ]);
    expect(stdout).not.toContain('never-print-this');
    const { results } = JSON.parse(stdout);
    const [page, api, moved, missing] = results;
    expect(page.edge).toMatchObject([
      { cache: 'MISS', region: 'cpt1' },
      { cache: 'HIT', region: 'cpt1' }
    ]);
    expect(page.summary.js).toEqual([1, 1]);
    for (const timing of [...page.summary.ttfb, ...page.summary.fcp, ...page.summary.lcp]) expect(timing).toBeGreaterThan(0);
    expect(requests.get('/story.js')).toBe(1);
    expect(api.edge[0]).toMatchObject({ cache: 'DYNAMIC', region: 'JNB', type: 'application/json', cacheControl: 'private, no-store' });
    expect(moved.edge[0]).toMatchObject({ status: 301, cache: '"Netlify Edge"; hit' });
    expect(missing.edge[0]).toMatchObject({ status: 404, cache: 'Error from cloudfront', region: 'JNB51-P1' });
    for (const result of [api, moved, missing]) expect(result.samples).toEqual([]);
    expect(requests.has('/unexpected')).toBe(false);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}, 30_000);
