/**
 * The models that teach (#4919, src/agent/teacher.ts), and the hosts they are reached on: open-weight models whose
 * outputs may train SiteOrigin Studio's own students, served by an OpenAI-compatible host. OpenAI and Anthropic never
 * teach, and never judge (scripts/learning/judge.ts): their terms forbid using their outputs, or their selection and
 * scoring of training data, to train a model that could stand in for theirs. Moonshot's own API forbids it for Kimi
 * too, so Kimi is reached through a host that runs its open weights.
 *
 * A launch names its teacher with SITEORIGIN_TEACHER_BASE_URL and SITEORIGIN_TEACHER_MODEL, and the judge its model
 * with SITEORIGIN_JUDGE_BASE_URL and SITEORIGIN_JUDGE_MODEL: only a host and model listed here is used, so a recording
 * says which open model wrote it and nothing else can be mistaken for one.
 */

import { localKeyProblem } from './local';

export type TeacherHostId = 'fireworks' | 'together' | 'deepseek';

export interface TeacherHost {
  id: TeacherHostId;
  name: string;
  baseURL: string;
  /** The environment variable that holds this host's key, read when the role's own variable is not set. */
  keyEnv: string;
  /** The models this host serves that may teach, and those that may judge, by the IDs the host gives them. */
  teachers: readonly string[];
  judges: readonly string[];
}

export const KIMI_FIREWORKS = 'accounts/fireworks/models/kimi-k3p1-pro';
export const DEEPSEEK_FLASH_FIREWORKS = 'accounts/fireworks/models/deepseek-v4p1-flash-1017';

export const TEACHER_HOSTS: readonly TeacherHost[] = [
  {
    id: 'fireworks',
    name: 'Fireworks',
    baseURL: 'https://api.fireworks.ai/inference/v1',
    keyEnv: 'FIREWORKS_API_KEY',
    teachers: [KIMI_FIREWORKS, DEEPSEEK_FLASH_FIREWORKS],
    judges: [KIMI_FIREWORKS, DEEPSEEK_FLASH_FIREWORKS]
  },
  {
    id: 'together',
    name: 'Together',
    baseURL: 'https://api.together.xyz/v1',
    keyEnv: 'TOGETHER_API_KEY',
    teachers: ['moonshotai/Kimi-K3.1-Pro', 'deepseek-ai/DeepSeek-V4.1-Flash-1017'],
    judges: ['moonshotai/Kimi-K3.1-Pro', 'deepseek-ai/DeepSeek-V4.1-Flash-1017']
  },
  {
    // DeepSeek's own terms allow its outputs to train other models. Its servers are in China.
    id: 'deepseek',
    name: 'DeepSeek',
    baseURL: 'https://api.deepseek.com/v1',
    keyEnv: 'DEEPSEEK_API_KEY',
    teachers: ['deepseek-flash'],
    judges: ['deepseek-flash', 'deepseek-v4-pro']
  }
];

export const TEACHER_ENV = {
  baseURL: 'SITEORIGIN_TEACHER_BASE_URL',
  model: 'SITEORIGIN_TEACHER_MODEL',
  key: 'SITEORIGIN_TEACHER_API_KEY',
  /** A note for the teacher alone, added to its system message (a hindsight note on a second attempt). */
  note: 'SITEORIGIN_TEACHER_NOTE'
} as const;

export const JUDGE_ENV = {
  baseURL: 'SITEORIGIN_JUDGE_BASE_URL',
  model: 'SITEORIGIN_JUDGE_MODEL',
  key: 'SITEORIGIN_JUDGE_API_KEY'
} as const;

/** Kimi K3.1 Pro on Fireworks teaches and judges unless the launch names another. */
export const DEFAULT_TEACHER = { baseURL: TEACHER_HOSTS[0].baseURL, model: KIMI_FIREWORKS } as const;

/** Which open model wrote a recording: its host and its ID there. */
export interface TeacherEndpointId {
  host: TeacherHostId;
  model: string;
}

/** A teacher or judge ready to be sent to: its host, model and key. The key never leaves the main process or a script. */
export interface TeacherEndpoint extends TeacherEndpointId {
  baseURL: string;
  key: string;
}

export const teacherHostName = (id: TeacherHostId) => TEACHER_HOSTS.find((h) => h.id === id)?.name ?? id;

/** The server key a teacher's turns are recorded with (TurnModel.localServer), which no Settings server can have. */
export const teacherServerKey = (host: TeacherHostId) => `teacher:${host}`;

const trimmed = (url: string) => url.trim().replace(/\/+$/, '');

/** The host listed for `baseURL`, compared without a trailing slash, or undefined. */
export const teacherHost = (baseURL: string): TeacherHost | undefined => TEACHER_HOSTS.find((h) => h.baseURL === trimmed(baseURL));

/** Whether `id` names a host and model listed for `role`. */
export function isApprovedEndpoint(id: unknown, role: 'teacher' | 'judge' = 'teacher'): id is TeacherEndpointId {
  if (!id || typeof id !== 'object') return false;
  const { host, model } = id as Partial<TeacherEndpointId>;
  const listed = TEACHER_HOSTS.find((h) => h.id === host);
  return !!listed && typeof model === 'string' && (role === 'teacher' ? listed.teachers : listed.judges).includes(model);
}

/**
 * The teacher (or judge) the environment names, with its key, or why it cannot be used. The base URL and model default
 * to Kimi K3.1 Pro on Fireworks; the key is the role's own variable, else the host's (`FIREWORKS_API_KEY`). The answer
 * never holds the key's value in its words.
 */
export function readTeacherEndpoint(
  env: Record<string, string | undefined>,
  role: 'teacher' | 'judge' = 'teacher'
): TeacherEndpoint | { refused: string } {
  const vars = role === 'teacher' ? TEACHER_ENV : JUDGE_ENV;
  const baseURL = trimmed(env[vars.baseURL]?.trim() || DEFAULT_TEACHER.baseURL);
  const model = env[vars.model]?.trim() || DEFAULT_TEACHER.model;
  const host = teacherHost(baseURL);
  if (!host)
    return {
      refused: `${vars.baseURL} must be one of ${TEACHER_HOSTS.map((h) => h.baseURL).join(', ')}: only open models on those hosts may ${role === 'teacher' ? 'teach' : 'judge'}.`
    };
  const models = role === 'teacher' ? host.teachers : host.judges;
  if (!models.includes(model)) return { refused: `${vars.model} must be one of ${models.join(', ')} on ${host.name}.` };
  const key = env[vars.key]?.trim() || env[host.keyEnv]?.trim();
  if (!key) return { refused: `no key for ${host.name}: set ${vars.key} or ${host.keyEnv}.` };
  // An OpenAI or Anthropic key pasted in the wrong place is never sent to another host.
  if (localKeyProblem(key))
    return { refused: `the key for ${host.name} looks like an OpenAI or Anthropic key, which is never sent to another host.` };
  return { host: host.id, model, baseURL: host.baseURL, key };
}
