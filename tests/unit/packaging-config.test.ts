// What electron-builder.yml puts in the packaged app's metadata (#824). The built Info.plist itself is checked by
// the packaged smoke test (tests/e2e/packaged.mjs).
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_NAME } from '../../src/shared/app-name';
import { PUBLISH_URL } from '../../scripts/release/feed';
import { selectArtifacts } from '../../scripts/release/generate-update-metadata';

// The YAML reader electron-builder itself loads this file with.
const { load } = createRequire(import.meta.url)('js-yaml') as { load(text: string): unknown };
type Resources = Array<{ from: string; to: string }>;
const config = load(readFileSync('electron-builder.yml', 'utf8')) as {
  appId: string;
  productName: string;
  files: string[];
  extraResources: Resources;
  mac: { category: string; extendInfo?: Record<string, unknown>; target: string[]; extraResources?: Resources; files?: string[] };
  linux: { category: string; target: string[]; extraResources?: Resources; files?: string[] };
  win: { target: string[]; extraResources?: Resources; files?: string[] };
  artifactName: string;
  publish: { provider: string; url: string };
  protocols?: Array<{ name: string; schemes: string[] }>;
};
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { name: string; productName: string };

describe('the app’s identity (#5687)', () => {
  it('is SiteOrigin Studio, with an app ID and package name of its own', () => {
    expect(APP_NAME).toBe('SiteOrigin Studio');
    expect(config.appId).toBe('com.siteorigin.studio');
    expect(pkg.name).toBe('siteorigin-studio');
  });

  // The product name names the installed app, its executable and its folder of user data, which the siteorigin CLI
  // looks in for installed themes (project-cli/themes.ts), and the menus and window title say it: all one name.
  it('gives the packaged app the name its menus, window title and CLI use', () => {
    expect(config.productName).toBe(APP_NAME);
    expect(pkg.productName).toBe(APP_NAME);
    expect(config.protocols?.[0]?.name).toBe(`${APP_NAME} link`);
  });
});

describe('the packaged app’s metadata', () => {
  // Electron's stock Info.plist asks for all of these. The app denies those permissions, and electron-builder
  // drops a key that mac.extendInfo sets to null.
  it.each([
    'NSAudioCaptureUsageDescription',
    'NSBluetoothAlwaysUsageDescription',
    'NSBluetoothPeripheralUsageDescription',
    'NSCameraUsageDescription'
  ])('removes %s from the macOS bundle', (key) => {
    expect(config.mac.extendInfo).toHaveProperty(key, null);
  });

  it('says why it asks for the microphone, which on-device dictation hears and nothing sends anywhere (#4535)', () => {
    const why = config.mac.extendInfo?.NSMicrophoneUsageDescription;
    expect(why).toEqual(
      expect.stringMatching(/^SiteOrigin Studio turns what you say into text on this computer\b.*never sent anywhere\.$/)
    );
  });

  it('unpacks the dictation engine’s native module with the libraries beside it, which cannot load from inside the archive', () => {
    expect((config as unknown as { asarUnpack: string[] }).asarUnpack).toContain('**/node_modules/sherpa-onnx-*/**/*');
  });

  it('ships the app icon beside the resources on Windows and Linux, where About and a Linux window read it (window-icon.ts)', () => {
    for (const platform of [config.win, config.linux])
      expect(platform.extraResources).toContainEqual({ from: 'build/icon-flat.png', to: 'icon.png' });
  });

  it('declares the siteorigin:// scheme, so macOS and Linux hand its links to the app (#4578)', () => {
    expect(config.protocols).toEqual([expect.objectContaining({ schemes: ['siteorigin'] })]);
  });

  it('takes a folder dropped on its Dock icon, never as the default app for folders (#4563)', () => {
    expect(config.mac.extendInfo?.CFBundleDocumentTypes).toEqual([
      { CFBundleTypeName: 'Folder', CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Alternate', LSItemContentTypes: ['public.folder'] }
    ]);
  });

  it('files the app under graphics on macOS and Linux, not under developer tools', () => {
    expect(config.mac.category).toBe('public.app-category.graphics-design');
    expect(config.linux.category).toBe('Graphics;Publishing');
  });
});

describe('the theme packs the installers carry', () => {
  it('carry no theme: neither the committed releases nor the development fixtures (#2336, #5017)', () => {
    const copied = [config, config.mac, config.win, config.linux]
      .flatMap((c) => c.extraResources ?? [])
      .map((r) => posix.normalize(r.from));
    expect(copied.length).toBeGreaterThan(0);
    // Neither folder of committed releases nor one that holds them.
    for (const from of copied) expect(from).not.toMatch(/^(\.\/?$|resources\/?$|resources\/(packs|packs-dev|\*)(\/|$))/);
    // Nor do the archive's files, for any platform.
    const files = [config, config.mac, config.win, config.linux].flatMap((c) => c.files ?? []);
    for (const pattern of files.filter((f) => !f.startsWith('!'))) expect(pattern).not.toMatch(/^(\.\/)?(resources|\*)/);
  });
});

// Studio Help (#5789): the main build writes it into out/main/help/ (scripts/help-build.ts), and the archive carries it
// as data with the rest of out/. The Markdown it is built from, the writers' guide and template stay out of the app.
describe('the Help the installers carry', () => {
  const HELP = [
    'manifest.json',
    'catalogue.json',
    'content.json',
    'index.json',
    // What searching by meaning reads (#5804).
    'semantic/tokenizer.json',
    'semantic/query.safetensors',
    'semantic/postings.safetensors'
  ].map((f) => `out/main/help/${f}`);
  // As electron-builder reads its patterns: a pattern that names a folder covers everything in it, and a later `!`
  // pattern takes out what an earlier one put in.
  const matches = (path: string, pattern: string) => {
    const p = posix.normalize(pattern).replace(/\/+$/, '');
    return posix.matchesGlob(path, p) || posix.matchesGlob(path, `${p}/**`);
  };
  const included = (path: string, patterns: string[]) => {
    let kept = false;
    for (const p of patterns) if (matches(path, p.startsWith('!') ? p.slice(1) : p)) kept = !p.startsWith('!');
    return kept;
  };
  const platforms = [config.mac, config.win, config.linux];
  const filesFor = (platform: { files?: string[] }) => [...config.files, ...(platform.files ?? [])];

  it('reads patterns the way electron-builder does, folders included', () => {
    expect(included('documentation/en/a.md', ['documentation'])).toBe(true);
    expect(included('documentation/en/a.md', ['./documentation/'])).toBe(true);
    expect(included('out/main/help/index.json', ['out/**', '!out/main', 'out/main/help/*.json'])).toBe(true);
    expect(included('out/main/help/index.json', ['out/**', '!out/main/help'])).toBe(false);
    expect(included('out/main/help/index.json', ['out/**', '!**/*.map'])).toBe(true);
  });

  it('packs every Help file into the archive, on every platform', () => {
    for (const platform of platforms) for (const file of HELP) expect(included(file, filesFor(platform)), file).toBe(true);
  });

  it('reads it from inside the archive, never unpacked beside it', () => {
    const unpacked = [config, ...platforms].flatMap((c) => (c as unknown as { asarUnpack?: string[] }).asarUnpack ?? []);
    for (const file of HELP)
      expect(
        unpacked.filter((p) => matches(file, p)),
        file
      ).toEqual([]);
  });

  it('carries none of the Help source, on any platform', () => {
    for (const platform of platforms)
      for (const file of ['documentation/en/importing/wordpress.md', 'documentation/AUTHORING.md', 'documentation/_template.md'])
        expect(included(file, filesFor(platform)), file).toBe(false);
    const copied = [config, ...platforms].flatMap((c) => c.extraResources ?? []).map((r) => posix.normalize(r.from));
    for (const from of copied) expect(from).not.toMatch(/^(documentation|\.)(\/|$)/);
  });

  // The model the semantic data is compiled from, the encoder and the reference data are for builds and tests (#5804).
  it('carries neither the encoder, the model it reads nor its reference data, on any platform', () => {
    const buildOnly = [
      ...['model.safetensors', 'config.json', 'source.json', 'tokenizer.json', 'NOTICE'].map((f) => `resources/help-search/shimmer/${f}`),
      'scripts/help-semantic.ts',
      'scripts/help-search/shimmer-encoder.ts',
      'scripts/help-search/shimmer-reference.py',
      'tests/unit/fixtures/shimmer/reference.json',
      'tests/unit/fixtures/shimmer/codepoints.json'
    ];
    for (const file of buildOnly) expect(existsSync(file), file).toBe(true);
    for (const platform of platforms) for (const file of buildOnly) expect(included(file, filesFor(platform)), file).toBe(false);
    const copied = [config, ...platforms].flatMap((c) => c.extraResources ?? []).map((r) => r.from);
    for (const from of copied)
      expect(
        buildOnly.filter((f) => matches(f, from)),
        from
      ).toEqual([]);
  });
});

// The release workflows publish what electron-builder writes, and the update feed lists it (docs/releasing.md).
describe('the installers the release feed lists', () => {
  it('builds an update zip beside the macOS DMG, which Squirrel.Mac installs updates from', () => {
    expect(config.mac.target).toEqual(expect.arrayContaining(['dmg', 'zip']));
  });

  it('bundles the download domain the release workflows publish to as the update feed', () => {
    expect(config.publish).toEqual({ provider: 'generic', url: PUBLISH_URL });
  });

  it('names each installer the way the feed generator picks them out, one per architecture', () => {
    const name = (os: string, arch: string, ext: string) =>
      config.artifactName
        .replace('${name}', pkg.name)
        .replace('${version}', '0.1.0')
        .replace('${os}', os)
        .replace('${arch}', arch)
        .replace('${ext}', ext);
    expect(selectArtifacts('mac', [name('mac', 'arm64', 'zip'), name('mac', 'x64', 'zip'), name('mac', 'arm64', 'dmg')])).toEqual([
      'siteorigin-studio-0.1.0-mac-x64.zip',
      'siteorigin-studio-0.1.0-mac-arm64.zip'
    ]);
    expect(selectArtifacts('windows', [name('win', 'x64', 'exe')])).toEqual(['siteorigin-studio-0.1.0-win-x64.exe']);
    expect(selectArtifacts('linux', [name('linux', 'x86_64', 'AppImage')])).toEqual(['siteorigin-studio-0.1.0-linux-x86_64.AppImage']);
  });
});
