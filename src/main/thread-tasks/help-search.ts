/**
 * Searching Studio Help on its own task thread (help/engine.ts, help/service.ts): the index is loaded by the thread's
 * first search and kept for every search after it, for as long as the thread lives.
 */
import { createHelpSearchTask, loadKeywordEngine } from '../help/engine';

export default createHelpSearchTask(loadKeywordEngine);
