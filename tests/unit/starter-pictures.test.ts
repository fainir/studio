import { describe, expect, it, vi } from 'vitest';
import { StarterStandIn } from '../../src/main/starter-pictures';
import { serveStarterPage } from '../../src/main/starter-page';

vi.mock('../../src/main/starter-page', () => ({ serveStarterPage: vi.fn() }));

const frame = { pageId: 'home', route: '/', width: 1000, height: 750, scale: 1, dpr: 1, scheme: 'light' } as const;

function setup() {
  const close = vi.fn();
  vi.mocked(serveStarterPage).mockReset().mockResolvedValue({
    origin: 'http://localhost',
    headers: {},
    diskReads: new Set(),
    close
  });
  const files = vi.fn(() => new Map<string, string>());
  const current = vi.fn(() => true);
  const ended = vi.fn();
  const shoot = vi.fn(
    async () => ({ ok: true, picture: Buffer.from('image'), format: 'png', pixelWidth: 1000, pixelHeight: 750 }) as const
  );
  const standIn = new StarterStandIn({ dir: 'project', pageId: frame.pageId, route: frame.route, files, current, shoot, ended });
  return { standIn, close, files, current, ended, shoot };
}

describe('the first picture of a new project', () => {
  it('starts the page server just once, with the first frame, then closes it on release', async () => {
    const { standIn, close, files, shoot } = setup();
    expect(serveStarterPage).not.toHaveBeenCalled();
    expect((await standIn.picture(frame))?.type).toBe('image/png');
    expect((await standIn.picture({ ...frame, width: 1100 }))?.info.width).toBe(1100);
    expect(files).toHaveBeenCalledTimes(1);
    expect(serveStarterPage).toHaveBeenCalledTimes(1);
    expect(shoot).toHaveBeenCalledTimes(2);
    standIn.release();
    await Promise.resolve();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it.each(['released', 'edited'])('does not generate files for a project %s while the server code loads', async (change) => {
    const { standIn, files, current, ended, shoot } = setup();
    const shot = standIn.picture(frame);
    // picture() queues the request. Let it begin loading the server module.
    await Promise.resolve();
    expect(current).toHaveBeenCalled();
    if (change === 'released') standIn.release();
    else current.mockReturnValue(false);
    expect(await shot).toBeNull();
    expect(standIn.active).toBe(false);
    expect(ended).toHaveBeenCalledTimes(change === 'released' ? 0 : 1);
    expect(files).not.toHaveBeenCalled();
    expect(serveStarterPage).not.toHaveBeenCalled();
    expect(shoot).not.toHaveBeenCalled();
  });
});
