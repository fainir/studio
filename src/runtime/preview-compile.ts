/**
 * A recent project starts a fresh Vite process. Keep the first page's Svelte compiler results across
 * those processes. Vite still loads the current files, checks outside edits, runs preprocessors and
 * owns the module graph, CSS, warnings and HMR. Never reuse the final module with its per-server URLs.
 */
import { createHash, randomUUID } from 'node:crypto';
import { constants, readFileSync } from 'node:fs';
import { mkdir, open, rename, unlink, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ResolvedConfig } from 'vite';
import starter from '../../templates/sveltekit-brochure/files/vite.config.js?raw';

const hash = (input: string | Uint8Array) => createHash('sha256').update(input).digest('hex');
const LIMIT = 4 * 1024 * 1024;
type Entries = Map<string, string>;

/** Private to this build in the app profile. A collision in the 32 slots only evicts another project. */
async function readEntries(file: string): Promise<Entries> {
  const f = await open(file, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const stat = await f.stat();
    const size = stat.size;
    if (!stat.isFile() || size > LIMIT || size < 65) return new Map();
    const buffer = Buffer.alloc(size);
    if ((await f.read(buffer)).bytesRead !== size || hash(buffer.subarray(64)) !== buffer.toString('ascii', 0, 64)) return new Map();
    return new Map(JSON.parse(buffer.toString('utf8', 64)));
  } finally {
    await f.close();
  }
}

async function saveEntries(file: string, entries: Entries) {
  const body = JSON.stringify([...entries]);
  if (Buffer.byteLength(body) + 64 > LIMIT) return;
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + randomUUID();
  try {
    await writeFile(tmp, hash(body) + body, { flag: 'wx', mode: 0o600 });
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
}

// The interface between vite-plugin-svelte's config and compile hooks in 7.3.3. The compile hook
// consumes only these fields. The compiler's AST is deliberately neither retained nor serialized.
interface Request {
  id: string;
  filename: string;
  normalizedFilename: string;
  cssId: string;
  ssr: boolean;
  raw?: boolean;
}
interface Options {
  compilerOptions: Record<string, unknown>;
  emitCss?: boolean;
  server?: { config: { experimental: { hmrPartialAccept?: boolean } } };
  dynamicCompileOptions?: unknown;
  stats?: unknown;
  isBuild?: boolean;
}
interface Result {
  lang: string;
  compiled: { js: { code: string }; css?: unknown; warnings: unknown[] };
}
type Compile = (request: Request, code: string, options: Options, environment: unknown, map: unknown) => Promise<Result>;

function decode(hit: string): Result | null {
  try {
    const result = JSON.parse(hit) as Result;
    const { js, css, warnings } = result.compiled;
    if (typeof result.lang !== 'string' || typeof js.code !== 'string' || !Array.isArray(warnings) || warnings.length) return null;
    if (css != null && (typeof css !== 'object' || !('code' in css) || typeof css.code !== 'string')) return null;
    return result;
  } catch {
    return null;
  }
}

export function cacheCompiler(compile: Compile, file: string, identity: string, hitCount?: () => void) {
  const stored = readEntries(file).catch((): Entries => new Map());
  const next: Entries = new Map();
  let dirty = false;
  let finished = false;
  let size = 0;
  async function finish() {
    finished = true;
    (await stored).clear();
    if (dirty) await saveEntries(file, next).catch(() => undefined);
    next.clear();
  }
  const cached: Compile = async (...args) => {
    const [r, code, o, , map] = args;
    if (finished || r.raw || o.isBuild || o.stats || o.dynamicCompileOptions || size >= LIMIT || code.length > LIMIT)
      return compile(...args);
    const opts = o.compilerOptions;
    // Only the stock starter's filename-only runes function is known to be deterministic.
    if (
      opts.css !== 'external' ||
      opts.dev !== true ||
      opts.hmr !== true ||
      typeof opts.runes !== 'function' ||
      Object.keys(opts).length !== 4
    )
      return compile(...args);
    const key = hash(
      JSON.stringify([
        identity,
        r.id,
        r.filename,
        r.normalizedFilename,
        r.cssId,
        r.ssr,
        code,
        map,
        o.emitCss,
        o.server?.config.experimental.hmrPartialAccept
      ])
    );
    const hit = (await stored).get(key);
    const cachedResult = hit && decode(hit);
    if (hit && cachedResult) {
      hitCount?.();
      next.set(key, hit);
      size += hit.length;
      return cachedResult;
    }
    const result = await compile(...args);
    if (!finished && result.compiled.warnings.length === 0) {
      const { js, css } = result.compiled;
      const item = JSON.stringify({ lang: result.lang, compiled: { js, css, warnings: [] } });
      size += item.length;
      if (size <= LIMIT) {
        next.set(key, item);
        dirty = true;
      }
    }
    return result;
  };
  return { cached, finish };
}

/**
 * Observe the bytes Node actually loads while resolving the starter config. A package version
 * alone cannot identify modified tools. The temporary bundled config includes its original input
 * in an inline source map. Skip other configs, other modules outside the install and Vite restarts.
 */
export function previewCompiler(dir: string, root: string, cacheDir: string, hitCount?: () => void) {
  const files: string[] = [];
  const modules = join(root, 'node_modules') + sep;
  const pluginEntry = join(modules, '@sveltejs/vite-plugin-svelte/src/utils/compile.js');
  const compilerEntry = join(modules, 'svelte/src/compiler/index.js');
  const required = new Set([pluginEntry, compilerEntry]);
  let stock = false;
  let eligible = true;
  let cache: ReturnType<typeof cacheCompiler> | undefined;
  const hook = registerHooks({
    load(url, context, next) {
      const result = next(url, context);
      if (eligible && url.startsWith('file:')) {
        try {
          const file = fileURLToPath(url);
          const source = result.source;
          if (source == null) {
            eligible = false;
            return result;
          }
          const bytes = typeof source === 'string' ? source : Buffer.from(source as Uint8Array);
          if (file.startsWith(modules)) {
            required.delete(file);
            files.push(JSON.stringify([url, result.format, hash(bytes)]));
          } else if (!stock && file.startsWith(join(dir, 'node_modules', '.vite-temp', 'vite.config.js.timestamp-'))) {
            const text = bytes.toString().trimEnd();
            const marker = '//# sourceMappingURL=data:application/json;charset=utf-8;base64,';
            const at = text.lastIndexOf(marker);
            if (at < 0) {
              eligible = false;
              return result;
            }
            const data = text.slice(at + marker.length);
            const map = JSON.parse(Buffer.from(data, 'base64').toString());
            stock = map.sourcesContent?.length === 1 && map.sourcesContent[0] === starter;
            files.push(hash(bytes));
          } else eligible = false;
        } catch {
          eligible = false;
        }
      }
      return result;
    }
  });
  function configResolved(config: ResolvedConfig) {
    if (!eligible || required.size || !stock || config.command !== 'serve' || process.cwd() !== dir) return;
    eligible = false;
    // Only the plugin order audited here lets us wrap the compiler before the transform captures it.
    if (typeof config.getSortedPlugins !== 'function') return;
    const plugins = config.getSortedPlugins('configResolved');
    const plugin = plugins.find((p) => p.name === 'vite-plugin-svelte:config');
    const index = plugins.findIndex((p) => p.name === 'siteorigin-editor-instrumentation');
    if (!plugin || plugins.indexOf(plugin) >= index || index >= plugins.findIndex((p) => p.name === 'vite-plugin-svelte:compile')) return;
    const api = plugin.api as { compileSvelte?: Compile } | undefined;
    if (typeof api?.compileSvelte !== 'function') return;
    try {
      if (
        JSON.parse(readFileSync(join(modules, '@sveltejs/vite-plugin-svelte/package.json'), 'utf8')).version !== '7.3.3' ||
        JSON.parse(readFileSync(join(modules, 'svelte/package.json'), 'utf8')).version !== '5.60.2'
      )
        return;
      const identity = hash(JSON.stringify([dir, root, process.versions.node, files.sort()]));
      const slot = parseInt(hash(dir).slice(0, 2), 16) % 32;
      cache = cacheCompiler(api.compileSvelte, join(cacheDir, 'preview-' + slot), identity, hitCount);
      api.compileSvelte = cache.cached;
    } catch {
      /* The project's own plugin handles setup failures. */
    }
  }
  return {
    configResolved,
    stop() {
      hook.deregister();
      eligible = false;
      files.length = 0;
    },
    finish() {
      void cache?.finish();
    }
  };
}
