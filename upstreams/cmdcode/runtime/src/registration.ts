import { CMDCODE_DEFAULT_OPTIONS } from './defaults.ts';
import { getCmdcodeModels } from './models.ts';
import { cmdcodePipelines } from './pipelines/index.ts';
import { runCmdcodeScheduledTask } from './probe.ts';
import type { UpstreamRegistration } from '@floway-dev/upstream';

export const cmdcodeUpstreamRegistration: UpstreamRegistration = {
  kind: 'cmdcode',
  defaultOptions: CMDCODE_DEFAULT_OPTIONS,
  catalogMode: 'remote',
  pipelines: cmdcodePipelines,
  getModels: getCmdcodeModels,
  runScheduledTask: runCmdcodeScheduledTask,
};
