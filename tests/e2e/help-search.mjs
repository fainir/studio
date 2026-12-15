// Studio Help search in the built app (#5813): launching, listing and reading start no search thread; the first search
// starts one, which the editor and the main process keep running through; and quitting ends the app at once, with a search
// thread waiting out its three idle minutes and with a search still under way. What a search costs and leaves behind is
// measured by `npm run perf:help`. Threads are seen by the tasks sent to them, from before the app's own code runs.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp } from '../driver/session.ts';
import { launch, scratch, step, withTimeout } from './harness.mjs';

const { WORK, cleanup } = scratch('help-search');

/** Loaded into the app's main process before its code: every task thread Help's search is sent to, and its exit. */
const WATCH = `
{
  const { Worker } = require('node:worker_threads');
  const seen = (globalThis.__helpThreads = { started: 0, exited: 0, sent: 0, answered: 0 });
  const known = new WeakSet();
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (message, ...rest) {
    if (message?.task === 'help-search') {
      seen.sent++;
      if (!known.has(this)) {
        known.add(this);
        seen.started++;
        this.once('exit', () => seen.exited++);
        this.on('message', () => seen.answered++);
      }
    }
    return post.call(this, message, ...rest);
  };
}
`;
const watch = join(WORK, 'watch.cjs');
writeFileSync(watch, WATCH);
const start = () => launch(WORK, {}, {}, (opts) => launchApp({ ...opts, preload: watch }));

const threads = (app) => app.evaluate(() => globalThis.__helpThreads);
const search = (win, requestId) =>
  win.evaluate((id) => window.builder.help.search({ requestId: id, text: 'bring across my old blog', locale: 'en' }), requestId);

/** Runs `ask`, which has the app quit, and gives how long the app then took to end: by itself, and cleanly. */
async function quitting(app, ask) {
  const child = app.process();
  const ended = new Promise((done) => child.once('exit', (code, signal) => done({ code, signal })));
  const asked = performance.now();
  // Its answer can be lost with the app.
  void ask().catch(() => undefined);
  assert.deepEqual(await withTimeout(ended, 20_000, 'quitting'), { code: 0, signal: null }, 'the app ended by itself, cleanly');
  return performance.now() - asked;
}

let { app, win, errors } = await start();

step('launching, listing Help and reading articles start no search thread');
{
  assert.deepEqual(await threads(app), { started: 0, exited: 0, sent: 0, answered: 0 });
  const listed = await win.evaluate(() => window.builder.help.list('en'));
  assert.equal(listed.status, 'ok');
  assert.ok(listed.sections.length > 0);
  for (const { ref } of listed.sections) {
    const read = await win.evaluate((r) => window.builder.help.read(r, 'en'), ref);
    assert.equal(read.status, 'ok', ref);
  }
  assert.equal((await threads(app)).started, 0);
}

step('a first search holds up neither the editor nor the main process');
{
  const main = app.evaluate(async () => {
    // Turns of the main process's event loop from the search being sent to its thread to the thread's answer.
    const seen = globalThis.__helpThreads;
    const end = Date.now() + 20_000;
    while (!seen.sent && Date.now() < end) await new Promise((done) => setTimeout(done, 1));
    let turns = 0;
    let longest = 0;
    let last = performance.now();
    while (!seen.answered && Date.now() < end) {
      await new Promise((done) => setTimeout(done, 1));
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      turns++;
    }
    return { turns, longest };
  });
  const editor = await win.evaluate(async () => {
    const channel = new MessageChannel();
    const turn = () =>
      new Promise((done) => {
        channel.port1.onmessage = done;
        channel.port2.postMessage(null);
      });
    let answer = null;
    const started = performance.now();
    void window.builder.help.search({ requestId: 'first', text: 'bring across my old blog', locale: 'en' }).then((a) => (answer = a));
    let turns = 0;
    let longest = 0;
    let last = started;
    while (!answer && last - started < 20_000) {
      await turn();
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      turns++;
    }
    channel.port1.close();
    return { answer, ms: last - started, turns, longest };
  });
  const held = await main;
  assert.equal(editor.answer?.status, 'ok');
  assert.ok(
    editor.answer.hits.some((h) => h.ref.startsWith('importing.wordpress')),
    'the search finds the WordPress article by meaning'
  );
  assert.ok(editor.turns > 5, `the editor ran ${editor.turns} turns while it waited`);
  assert.ok(held.turns > 5, `the main process ran ${held.turns} turns while the thread searched`);
  const ms = (x) => `${x.toFixed(1)} ms`;
  console.log(`  cold search ${ms(editor.ms)}; longest turn ${ms(editor.longest)} in the editor, ${ms(held.longest)} in the main process`);
  const { started, exited } = await threads(app);
  assert.deepEqual({ started, exited }, { started: 1, exited: 0 });
}

step('quitting ends the app while a search thread waits out its idle time');
{
  await search(win, 'again');
  const { started, exited } = await threads(app);
  assert.deepEqual({ started, exited }, { started: 1, exited: 0 });
  assert.deepEqual(errors, []);
  const ms = await quitting(app, () => app.evaluate(({ app }) => app.quit()));
  console.log(`  ended in ${ms.toFixed(0)} ms`);
}

({ app, win, errors } = await start());

step('quitting ends the app while its first search is still loading');
{
  assert.equal((await threads(app)).started, 0);
  // As soon as the search has gone to its thread, which then has everything still to load.
  await app.evaluate(({ app }) => {
    const seen = globalThis.__helpThreads;
    const timer = setInterval(() => {
      if (!seen.sent) return;
      clearInterval(timer);
      app.quit();
    }, 1);
  });
  await quitting(app, () => search(win, 'loading'));
}

cleanup();
console.log('\nhelp-search: all checks passed');
