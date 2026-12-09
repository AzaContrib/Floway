import { OPENCODE_DEFAULT_OPTIONS } from './defaults.ts';
import { getOpencodeModels } from './models.ts';
import { opencodePipelines } from './pipelines/index.ts';
import { runOpencodeScheduledTask } from './probe.ts';
import type { UpstreamRegistration } from '@floway-dev/upstream';

export const opencodeUpstreamRegistration: UpstreamRegistration = {
  kind: 'opencode',
  defaultOptions: OPENCODE_DEFAULT_OPTIONS,
  catalogMode: 'remote',
  pipelines: opencodePipelines,
  getModels: getOpencodeModels,
  runScheduledTask: runOpencodeScheduledTask,
};
