/**
 * Searching Studio Help on its own task thread (help/engine.ts, help/service.ts): the index and the semantic data are
 * loaded by the first search that needs each and kept for every search after it, for as long as the thread lives.
 */
import { createHelpSearchTask, loadHelpEngine } from '../help/engine';

export default createHelpSearchTask(loadHelpEngine);
