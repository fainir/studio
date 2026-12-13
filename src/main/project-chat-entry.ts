// Loaded by project-chat.ts on the first conversation. The assistant's theme updates judge code versions by
// what their code shows, as Project health's do. Set the reader here so launch needs none of the theme tools.
import { readThemeCodeWith } from '@agent/theme-update';
import { cachedCodeNames } from './code-names-cache';

readThemeCodeWith(cachedCodeNames);

export { Orchestrator } from '@agent/orchestrator';
