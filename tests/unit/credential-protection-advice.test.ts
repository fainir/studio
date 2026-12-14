/**
 * What saved credentials that won't unlock tell the author to do, on each system (#3550). macOS asks to allow the
 * Keychain, so it says to allow access. A Linux keyring that holds its key back is most often locked, so it says to
 * unlock it, and someone isn't sent to remove files they could have got back. Windows data protection asks nothing.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const platform = process.platform;
let dir = '';
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform });
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** The module as it loads on `os`, with keys that refuse, over a data folder holding one plain and one encrypted file. */
async function on(os: NodeJS.Platform) {
  Object.defineProperty(process, 'platform', { value: os });
  vi.resetModules();
  const m = await import('../../src/main/credential-protection');
  const refuse = async (): Promise<never> => {
    throw new Error('The keyring is locked.');
  };
  m.useCredentialKeys({ encrypt: refuse, decrypt: refuse });
  dir = mkdtempSync(join(tmpdir(), 'credential-advice-'));
  writeFileSync(join(dir, 'api-keys.json'), '{}');
  const turnOn = await m.setCredentialProtection(dir, true).then(
    () => '',
    (e: Error) => e.message
  );
  const sealed = join(dir, 'source-secrets.json');
  writeFileSync(sealed, JSON.stringify({ encrypted: 'os-keychain', data: 'AAAA' }));
  writeFileSync(join(dir, m.PROTECTION_MARKER), '{}');
  const read = await m.readCredentialFile(sealed).then(
    () => '',
    (e: Error) => e.message
  );
  return { turnOn, read };
}

describe('credentials the system’s key will not unlock', () => {
  it('say to unlock the keyring on Linux, not to wait for a prompt', async () => {
    const { turnOn, read } = await on('linux');
    for (const said of [turnOn, read]) {
      expect(said).toContain('Unlock your desktop’s keyring if it’s locked, then quit SiteOrigin Studio and open it again.');
      expect(said).not.toContain('allow access');
    }
    // Removing the file stays the last resort, after unlocking.
    expect(read.indexOf('Unlock')).toBeLessThan(read.indexOf('remove source-secrets.json'));
  });

  it('say to allow access on macOS, which asks for it', async () => {
    const { turnOn, read } = await on('darwin');
    for (const said of [turnOn, read]) expect(said).toContain('open it again, and allow access if you’re asked.');
  });

  it('say only to open it again on Windows, which asks nothing', async () => {
    const { turnOn, read } = await on('win32');
    for (const said of [turnOn, read]) {
      expect(said).toContain('Quit SiteOrigin Studio and open it again.');
      expect(said).not.toContain('allow access');
    }
  });
});
