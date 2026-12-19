import { EXPERIENTIAL_LABS_DEFAULT_OPTIONS } from './defaults.ts';
import { getExperientialLabsModels } from './models.ts';
import { experientialLabsPipelines } from './pipelines/index.ts';
import { runExperientialLabsScheduledTask } from './probe.ts';
import type { UpstreamRegistration } from '@floway-dev/upstream';

export const experientialLabsUpstreamRegistration: UpstreamRegistration = {
  kind: 'experiential-labs',
  defaultOptions: EXPERIENTIAL_LABS_DEFAULT_OPTIONS,
  catalogMode: 'remote',
  pipelines: experientialLabsPipelines,
  getModels: getExperientialLabsModels,
  runScheduledTask: runExperientialLabsScheduledTask,
};
