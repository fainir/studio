/** An attempt at a request, from its opening to its result: the run loop, one request to the model a step. */
import { answerQuestion, judgeEdit } from './orchestrator-answers';
import type { RunAttempt } from './orchestrator-attempt';
import { runCalls } from './orchestrator-calls';
import { hearSteers, readSteerBranches } from './orchestrator-context';
import { revertAndFinish, stopAtLimit } from './orchestrator-ending';
import { routeFirstStep } from './orchestrator-groups';
import { openAttempt } from './orchestrator-opening';
import { setUpAttempt } from './orchestrator-setup';
import { LIMITS } from './orchestrator-shared';
import { judgeFailure, streamStep, takeReply } from './orchestrator-stream';
import { addressStep, endIfTooLong, fitStep, shortenStep } from './orchestrator-window';

/**
 * One attempt at the request, on the run's model or the tier `ctl` names. An attempt that hands the request on sets
 * `ctl.handedOff`, its changes undone, and ends with no result: the next attempt gives the turn its result.
 */
export async function runAttempt(attempt: RunAttempt): Promise<void> {
  if (!(await openAttempt(attempt))) return;
  await setUpAttempt(attempt);
  await runSteps(attempt);
}

/**
 * The run loop: one request to the model a step, until something gives the turn its result. The parts that wait for
 * nothing are plain functions, whose ends of the attempt are awaited here, so a Stop or a message the author sends has
 * no more places to come in between than the step's own waits.
 */
async function runSteps(attempt: RunAttempt): Promise<void> {
  const { run, signal, limitMs, timeLimit, deps } = attempt;
  try {
    while (true) {
      if (signal.aborted) throw new Error('Canceled');
      if (++attempt.turns > LIMITS.modelTurns) {
        await stopAtLimit(attempt, `the limit of ${LIMITS.modelTurns} steps`, 'turn limit');
        return;
      }
      attempt.activeMs += Date.now() - attempt.lastResume;
      attempt.lastResume = Date.now();
      if (attempt.activeMs > limitMs) {
        await stopAtLimit(attempt, timeLimit, 'time limit');
        return;
      }
      // A step that goes ahead takes the author's messages again, after hearing those sent since the last (#4540).
      run.steerable = true;
      await readSteerBranches(attempt);
      // Stopped, or the project closed, while they were read: nothing more is sent.
      if (signal.aborted) throw new Error('Canceled');
      hearSteers(attempt);

      const fitted = fitStep(attempt);
      if (!fitted) continue;
      if (attempt.turns === 1 && !attempt.routerAsked) {
        attempt.routerAsked = true;
        // The pre-turn tool router (#5501), once, on the first request as it would go out: what it reads is what the
        // model would be sent. One that already fills the window is not given more tools up front. The step is then
        // asked again, with what it opened and the author's messages sent meanwhile, and nothing goes after a Stop.
        if (fitted.routable && !fitted.budget.overflow && deps.routeToolGroups) {
          const asked = await routeFirstStep(attempt, attempt.current, fitted.tools);
          if (signal.aborted) throw new Error('Canceled');
          if (asked) {
            // The step is weighed for compaction again, with what the author sent meanwhile.
            attempt.compactRetry = { setting: fitted.setting };
            attempt.turns--;
            continue;
          }
        }
      }

      if (!shortenStep(attempt, fitted)) continue;
      const step = addressStep(attempt, fitted);
      const tooLong = endIfTooLong(attempt, step);
      if (tooLong) {
        await tooLong;
        return;
      }
      const reply = await streamStep(attempt, step);
      if (!reply) return;
      const { done, failed } = reply;
      const left = failed ? judgeFailure(attempt, step, failed) : null;
      if (left === 'again') continue;
      if (left) {
        await left;
        return;
      }
      if (!done) throw new Error('Canceled');

      const taken = takeReply(attempt, done);
      if (taken === 'again') continue;
      if (taken) {
        await taken;
        return;
      }
      if (!done.toolCalls.length) {
        // What the author sent while this reply was written is heard before the run may end (#4540); with nothing
        // sent, the run takes no more from this tick on, so nothing is taken that no step would hear.
        await readSteerBranches(attempt);
        if (signal.aborted) throw new Error('Canceled');
        if (hearSteers(attempt)) continue;
        run.steerable = false;
        attempt.finalText = done.text.trim();

        if (attempt.ask) {
          const answered = answerQuestion(attempt);
          if (answered === 'again') continue;
          await answered;
          return;
        }
        if ((await judgeEdit(attempt)) === 'again') continue;
        return;
      }
      if (await runCalls(attempt, step, done)) return;
    }
  } catch (e) {
    const cancelled = signal.aborted || (e as Error).message === 'Canceled';
    if (cancelled) await revertAndFinish(attempt, 'cancelled', 'Stopped.');
    else await revertAndFinish(attempt, 'failed', `Something went wrong: ${(e as Error).message}`, (e as Error).message);
  }
}
