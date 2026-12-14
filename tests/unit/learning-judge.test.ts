/** The hindsight judge (learning-judge.ts, scripts/learning/judge.ts) and the export's use of its verdicts. No live calls. */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  codedChecks,
  combineVerdict,
  judgeDigest,
  JUDGE_RUBRIC_VERSION,
  parseVerdict,
  suppliedText,
  trajectoryDigest,
  type ModelVerdict,
  type VerdictRecord
} from '@agent/learning-judge';
import { applyVerdicts, type ExportResult, type StudentExample, type TrajectoryExample } from '@agent/learning-export';
import type { WireMessage } from '@agent/student-wire';
import { judgeRuns, parseJudgeArgs, readExistingVerdicts } from '../../scripts/learning/judge';
import { KIMI_FIREWORKS } from '@shared/teacher-endpoints';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const scratch = () => {
  const d = mkdtempSync(join(tmpdir(), 'so-judge-'));
  dirs.push(d);
  return d;
};

type Step = { text?: string; calls: Array<{ name: string; args: unknown; result: unknown }> };

/** A trajectory of `request` answered in `steps`, the last of which replies with `reply`. */
function trajectory(request: string, steps: Step[], reply = 'Done.', runId = 'r_one'): TrajectoryExample {
  const messages: WireMessage[] = [
    { role: 'system', content: 'You are the student.' },
    { role: 'user', content: `${request}\n\n<editor_context>\n{"page":"Home"}\n</editor_context>` }
  ];
  const turns: TrajectoryExample['turns'] = [];
  let id = 0;
  for (const s of steps) {
    const calls = s.calls.map((c) => ({ ...c, id: `c${++id}` }));
    messages.push({
      role: 'assistant',
      content: s.text ?? '',
      tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }))
    } as unknown as WireMessage);
    turns.push({
      messageIndex: messages.length - 1,
      requestIndex: turns.length + 1,
      step: turns.length,
      attempt: 0,
      system: 0,
      tools: 0,
      toolsDigest: 'sha256:x',
      overrides: [],
      repaired: false,
      repairReasons: [],
      lossWeight: 1
    });
    for (const c of calls) messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(c.result) } as WireMessage);
  }
  messages.push({ role: 'assistant', content: reply } as WireMessage);
  turns.push({
    messageIndex: messages.length - 1,
    requestIndex: turns.length + 1,
    step: turns.length,
    attempt: 0,
    system: 0,
    tools: 0,
    toolsDigest: 'sha256:x',
    overrides: [],
    repaired: false,
    repairReasons: [],
    lossWeight: 1
  });
  return {
    messages,
    tools: [],
    systems: ['You are the student.'],
    toolSets: [[]],
    turns,
    meta: {
      v: 4,
      source: { file: 'f.jsonl', firstLine: 1, lastLine: 9 },
      conversationId: 'c_one',
      runId,
      studentModel: 'siteorigin-qwen4-35b-a3b',
      toolMode: 'page',
      focused: false,
      outcome: 'completed',
      repaired: false,
      masked: 0
    }
  };
}
const ok = { ok: true, revision: 2 };
const keep: ModelVerdict = { verdict: 'keep', issues: [], wastedSteps: [], hint: '' };

describe('the judge’s view of a run', () => {
  it('shows the request, each numbered step with its calls and results, and the final reply, with no schemas', () => {
    const t = trajectory('Change the heading to Fresh bread daily.', [
      { calls: [{ name: 'read_page', args: { pageId: 'p_home' }, result: ok }] },
      { text: 'Updating it.', calls: [{ name: 'apply_operations', args: { operations: [{ type: 'node.set' }] }, result: ok }] }
    ]);
    const text = judgeDigest(t, [{ code: 'wasted_steps', step: 1, note: 'read_page failed.', severity: 'note' }]);
    expect(text).toContain('Change the heading to Fresh bread daily.');
    expect(text).toContain('<editor_context>');
    expect(text).toMatch(/\[1\] assistant\n {4}call read_page \{"pageId":"p_home"\}/);
    expect(text).toContain('[2] assistant says: Updating it.');
    expect(text).toContain('FINAL REPLY TO THE AUTHOR:\nDone.');
    expect(text).toContain('CHECKS MADE IN CODE');
    expect(text).toContain('There are 3 steps');
    expect(text).not.toContain('"parameters"');
  });

  it('names a trajectory by its messages and weights, so a verdict never follows it into another export', () => {
    const t = trajectory('Say hi', []);
    expect(trajectoryDigest(t)).toBe(trajectoryDigest(structuredClone(t)));
    const masked = { ...t, turns: t.turns.map((s) => ({ ...s, lossWeight: 0 as const })) };
    expect(trajectoryDigest(masked)).not.toBe(trajectoryDigest(t));
  });
});

describe('checks made in code', () => {
  it('vetoes publishing what the author asked to keep a draft', () => {
    const t = trajectory('Write a post about our new oven and keep it as a draft.', [
      { calls: [{ name: 'apply_operations', args: { operations: [{ type: 'entry.create', draft: false }] }, result: ok }] }
    ]);
    expect(codedChecks(t)).toEqual([expect.objectContaining({ code: 'ignored_instruction', step: 1, severity: 'veto' })]);
    const drafted = trajectory('Write a post about our new oven and keep it as a draft.', [
      { calls: [{ name: 'apply_operations', args: { operations: [{ type: 'entry.create', draft: true }] }, result: ok }] }
    ]);
    expect(codedChecks(drafted)).toEqual([]);
  });

  it('vetoes keeping a draft the author asked to publish, and says nothing when the request is unclear', () => {
    const kept = trajectory('Write a post about the oven and publish it.', [
      { calls: [{ name: 'apply_operations', args: { operations: [{ type: 'entry.create', draft: true }] }, result: ok }] }
    ]);
    expect(codedChecks(kept)[0]).toMatchObject({ code: 'ignored_instruction', severity: 'veto' });
    const unclear = trajectory('Write a post about the oven.', [
      { calls: [{ name: 'apply_operations', args: { operations: [{ type: 'entry.create', draft: false }] }, result: ok }] }
    ]);
    expect(codedChecks(unclear)).toEqual([]);
  });

  it('vetoes supplied copy that was not written as given, ignoring how it is stored', () => {
    const request =
      'Use this for the intro:\n```\nWe bake every loaf by hand, before dawn, in Millbrook.\n\nCome early: the sourdough sells out by nine.\n```';
    expect(suppliedText(request)).toHaveLength(2);
    const faithful = trajectory(request, [
      {
        calls: [
          {
            name: 'apply_operations',
            args: {
              operations: [
                { value: 'We bake every loaf by hand,\nbefore dawn, in Millbrook.' },
                { value: 'Come early: the sourdough sells out by nine.' }
              ]
            },
            result: ok
          }
        ]
      }
    ]);
    expect(codedChecks(faithful)).toEqual([]);
    const rewritten = trajectory(request, [
      {
        calls: [
          {
            name: 'apply_operations',
            args: {
              operations: [{ value: 'Every loaf is hand-made before dawn.' }, { value: 'Come early: the sourdough sells out by nine.' }]
            },
            result: ok
          }
        ]
      }
    ]);
    expect(codedChecks(rewritten)).toEqual([expect.objectContaining({ code: 'copy_fidelity', severity: 'veto' })]);
  });

  it('weighs only text set off as the author’s own, and never a run that wrote nothing', () => {
    expect(suppliedText('Make the heading say "Fresh bread"')).toEqual([]);
    const asked = trajectory('What does "we bake every loaf by hand before dawn" mean for the hero?', [
      { calls: [{ name: 'read_page', args: { pageId: 'p' }, result: ok }] }
    ]);
    expect(codedChecks(asked)).toEqual([]);
  });

  it('notes each failed call, as the environment’s or the model’s', () => {
    const t = trajectory('Tighten the hero spacing on phones.', [
      {
        calls: [
          {
            name: 'inspect_layout',
            args: {},
            result: { ok: false, error: { code: 'UNAVAILABLE', message: 'The preview is not running.' } }
          }
        ]
      },
      {
        calls: [
          {
            name: 'apply_operations',
            args: { operations: [] },
            result: { ok: false, error: { code: 'INVALID_ARGUMENT', message: 'No node "n_x".' } }
          }
        ]
      }
    ]);
    const notes = codedChecks(t);
    expect(notes.map((n) => [n.step, n.severity])).toEqual([
      [1, 'note'],
      [2, 'note']
    ]);
    expect(notes[0].note).toContain('environment');
    expect(notes[1].note).toContain('arguments were wrong');
  });
});

describe("the judge's answer", () => {
  it('is read from JSON, fenced or not, with its steps held to the run', () => {
    expect(parseVerdict('```json\n{"verdict":"keep","issues":[],"wasted_steps":[2],"hint":""}\n```', 3)).toEqual({
      verdict: 'keep',
      issues: [],
      wastedSteps: [2],
      hint: ''
    });
    expect(
      parseVerdict('{"verdict":"rerun","issues":[{"code":"invented_fact","step":1,"note":"made-up price"}],"hint":"Ask for prices."}', 2)
    ).toMatchObject({
      verdict: 'rerun',
      issues: [{ code: 'invented_fact', step: 1 }],
      hint: 'Ask for prices.'
    });
    expect(parseVerdict('', 3)).toHaveProperty('error');
    expect(parseVerdict('{"verdict":"maybe"}', 3)).toHaveProperty('error');
    expect(parseVerdict('{"verdict":"keep","wasted_steps":[4]}', 3)).toHaveProperty('error');
    expect(parseVerdict('{"verdict":"keep","issues":[{"code":"rude","step":1}]}', 3)).toHaveProperty('error');
  });

  it('is overruled by a veto from the checks, and never leaves a kept run with nothing to train', () => {
    const t = trajectory('Say hi', [{ calls: [{ name: 'read_page', args: {}, result: ok }] }]);
    const veto = [{ code: 'copy_fidelity' as const, step: null, note: 'Copy missing.', severity: 'veto' as const }];
    expect(combineVerdict(t, keep, veto)).toEqual({ final: 'rerun', mask: [], hint: 'Copy missing.' });
    expect(combineVerdict(t, { ...keep, wastedSteps: [1] }, [])).toEqual({ final: 'keep', mask: [1], hint: '' });
    expect(combineVerdict(t, { ...keep, wastedSteps: [1, 2] }, [])).toMatchObject({ final: 'drop' });
    expect(combineVerdict(t, { ...keep, verdict: 'rerun', hint: 'Read first.' }, [])).toEqual({
      final: 'rerun',
      mask: [],
      hint: 'Read first.'
    });
  });
});

describe('the export, judged', () => {
  const example = (runId: string, requestIndex: number) => ({ meta: { runId, requestIndex } }) as unknown as StudentExample;
  const verdict = (t: TrajectoryExample, over: Partial<VerdictRecord> = {}): VerdictRecord => ({
    v: JUDGE_RUBRIC_VERSION,
    runId: t.meta.runId,
    conversationId: t.meta.conversationId,
    digest: trajectoryDigest(t),
    judge: { host: 'fireworks', model: KIMI_FIREWORKS },
    model: keep,
    coded: [],
    final: 'keep',
    mask: [],
    hint: '',
    ...over
  });

  it('keeps only runs judged keep, with wasted steps trained with no weight, and lists the runs to teach again', () => {
    const steps: Step[] = [{ calls: [{ name: 'read_page', args: {}, result: ok }] }];
    const kept = trajectory('One', steps, 'Done.', 'r_kept');
    const again = trajectory('Two', steps, 'Done.', 'r_again');
    const stale = trajectory('Three', steps, 'Done.', 'r_stale');
    const unjudged = trajectory('Four', steps, 'Done.', 'r_unjudged');
    const result = {
      trajectories: [kept, again, stale, unjudged],
      examples: ['r_kept', 'r_again', 'r_stale', 'r_unjudged', 'r_alone'].flatMap((id) => [example(id, 1), example(id, 2)]),
      routerExamples: [{ meta: { runId: 'r_kept' } }, { meta: { runId: 'r_again' } }],
      report: {}
    } as unknown as ExportResult;
    const out = applyVerdicts(result, [
      verdict(kept, { mask: [1] }),
      verdict(again, { final: 'rerun', hint: 'Ask first.' }),
      verdict(stale, { digest: 'sha256:other' })
    ]);
    expect(out.trajectories.map((t) => [t.meta.runId, t.turns.map((s) => s.lossWeight), t.meta.masked])).toEqual([['r_kept', [0, 1], 1]]);
    expect(out.examples.map((e) => `${e.meta.runId}:${e.meta.requestIndex}`)).toEqual(['r_kept:2']);
    // A router example labels the whole run's tools: none for a run with a step left untrained.
    expect(out.routerExamples).toEqual([]);
    expect(out.reruns).toEqual([
      { runId: 'r_again', conversationId: 'c_one', request: expect.stringContaining('Two'), hint: 'Ask first.' }
    ]);
    expect(out.summary).toEqual({ runs: 4, kept: 1, rerun: 1, dropped: 0, unjudged: 1, stale: 1, maskedSteps: 1, withoutTrajectory: 1 });
  });
});

describe('judging an export', () => {
  const endpoint = {
    host: 'fireworks' as const,
    model: KIMI_FIREWORKS,
    baseURL: 'https://api.fireworks.ai/inference/v1',
    key: 'fw-test-key'
  };
  const reply = (content: string, status = 200) =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status, headers: { 'content-type': 'application/json' } });
  const KEEP = '{"verdict":"keep","issues":[],"wasted_steps":[],"hint":""}';

  it('asks once a run with the rubric, retries an empty or failed answer, and skips what is already judged', async () => {
    const runs = ['r_a', 'r_b', 'r_c'].map((id) => trajectory('Say hi', [], 'Hi.', id));
    const answers = [reply('', 200), reply('busy', 503), reply(KEEP), reply(KEEP)];
    const bodies: Array<Record<string, unknown>> = [];
    const written: VerdictRecord[] = [];
    const fetch = async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe('https://api.fireworks.ai/inference/v1/chat/completions');
      expect((init!.headers as Record<string, string>).authorization).toBe('Bearer fw-test-key');
      bodies.push(JSON.parse(String(init?.body)));
      return answers.shift()!;
    };
    const existing = [
      {
        v: JUDGE_RUBRIC_VERSION,
        runId: 'r_c',
        conversationId: 'c_one',
        digest: trajectoryDigest(runs[2]),
        judge: { host: 'fireworks', model: KIMI_FIREWORKS },
        model: keep,
        coded: [],
        final: 'keep',
        mask: [],
        hint: ''
      } satisfies VerdictRecord
    ];
    const summary = await judgeRuns(runs, existing, {
      endpoint,
      concurrency: 1,
      signal: new AbortController().signal,
      write: async (r) => void written.push(r),
      log: () => undefined,
      fetch: fetch as typeof globalThis.fetch,
      sleep: async () => undefined
    });
    expect(summary).toEqual({ judged: 2, skipped: 1, pending: 0, keep: 2, rerun: 0, drop: 0 });
    expect(written.map((w) => w.runId)).toEqual(['r_a', 'r_b']);
    expect(bodies).toHaveLength(4);
    expect(bodies[0]).toMatchObject({
      model: KIMI_FIREWORKS,
      max_tokens: 16_000,
      response_format: { type: 'json_object' },
      reasoning_effort: 'high'
    });
    expect((bodies[0].messages as Array<{ role: string }>).map((m) => m.role)).toEqual(['system', 'user']);
  });

  it('leaves a run whose answers keep failing for the next run, and stops when told to', async () => {
    const runs = ['r_a', 'r_b'].map((id) => trajectory('Say hi', [], 'Hi.', id));
    const stop = new AbortController();
    let calls = 0;
    const summary = await judgeRuns(runs, [], {
      endpoint,
      concurrency: 1,
      signal: stop.signal,
      write: async () => undefined,
      log: () => undefined,
      fetch: (async () => {
        if (++calls === 3) stop.abort();
        return reply('not json');
      }) as typeof globalThis.fetch,
      sleep: async () => undefined,
      attempts: 2
    });
    expect(summary).toMatchObject({ judged: 0, pending: 2 });
    expect(calls).toBe(3);
  });

  it('drops a line a stopped run left cut off before adding to the file', async () => {
    const file = join(scratch(), 'verdicts.jsonl');
    writeFileSync(file, '{"runId":"r_a","digest":"d","mask":[]}\n{"runId":"r_b","dig');
    expect((await readExistingVerdicts(file)).map((v) => v.runId)).toEqual(['r_a']);
    expect(readFileSync(file, 'utf8')).toBe('{"runId":"r_a","digest":"d","mask":[]}\n');
  });

  it('reads its command line', () => {
    expect(parseJudgeArgs(['--out', 'v.jsonl', 'export'])).toEqual({ input: 'export', out: 'v.jsonl', concurrency: 4 });
    expect(parseJudgeArgs(['--out=v.jsonl', '--concurrency', '8', 'export'])).toEqual({ input: 'export', out: 'v.jsonl', concurrency: 8 });
    expect(parseJudgeArgs(['export'])).toHaveProperty('error');
    expect(parseJudgeArgs(['--out', 'v.jsonl', '--concurrency', '0', 'export'])).toHaveProperty('error');
  });
});
