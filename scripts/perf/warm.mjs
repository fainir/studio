/** An explicit post-deploy pass on a public website, from the machine that runs the probe. */
export async function warm(report, origin, request) {
  const { base, version, pages, files } = report;
  if (
    new URL(origin).origin + '/' !== origin ||
    typeof base !== 'string' ||
    !/^(?:\/[\w.-]+)*$/.test(base) ||
    typeof version !== 'string' ||
    !version
  )
    throw new Error('Give the public origin without a path and this build’s site-performance.json.');
  const local = (path) => {
    const url = new URL(path, origin);
    if (
      typeof path !== 'string' ||
      !path.startsWith(base + '/') ||
      !url.pathname.startsWith(base + '/') ||
      url.origin + '/' !== origin ||
      url.username ||
      url.password ||
      /[?#\\]/.test(path) ||
      path.startsWith('//')
    )
      throw new Error('Expected only static paths under this site.');
    return url.href;
  };
  const addresses = [...new Set([...pages.map((page) => page.path), ...files].map(local))];
  // A stale list can name an address that is live now. Check the deployed build before visiting any of it.
  const response = await fetch(local(base + '/_app/version.json'), { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok || (await response.json()).version !== version) throw new Error('This inventory does not match the deployed version.');
  const results = [];
  const visit = async (urls) => {
    const pending = urls.values();
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (const url of pending) results.push({ url, ...(await request(url)) });
      })
    );
  };
  // Sample across pages and files. A busy home page alone says little about the rest of a region.
  const probe = new Set(
    addresses.length <= 5 ? addresses : Array.from({ length: 5 }, (_, i) => addresses[Math.round((i * (addresses.length - 1)) / 4)])
  );
  await visit([...probe]);
  const hot =
    results.length >= 3 &&
    results.every(({ cache, status }) => status === 200 && /^(?:hit(?: from cloudfront)?$)|;\s*hit(?:\s*[,;]|$)/i.test(cache ?? ''));
  if (!hot) await visit(addresses.filter((url) => !probe.has(url)));
  results.sort((a, b) => a.url.localeCompare(b.url));
  return { version, total: addresses.length, hot, results };
}
