import { describe, expect, it } from 'vitest';

import { buildDisabledModelOptions, buildEnabledModelOptions } from '../../../src/components/upstream-editor/config-sidebar';
import type { UpstreamModelConfig } from '@floway-dev/upstream-shared';

const model = (upstreamModelId: string, publicModelId?: string): UpstreamModelConfig => ({
  upstreamModelId,
  ...(publicModelId === undefined ? {} : { publicModelId }),
  kind: 'chat',
  endpoints: { openaiChatCompletions: {} },
});

describe('model filter options', () => {
  it('combines discovered and manual public ids while retaining stale selections for disabled models', () => {
    expect(buildDisabledModelOptions(
      [model('wire-b', 'public-b')],
      [model('manual-a')],
      ['public-b', 'removed-c'],
      true,
    )).toEqual([
      { id: 'manual-a', label: 'manual-a', missing: false },
      { id: 'public-b', label: 'public-b', missing: false },
      { id: 'removed-c', label: 'removed-c', missing: true },
    ]);
  });

  it('combines discovered and manual public ids while retaining stale selections for enabled models', () => {
    expect(buildEnabledModelOptions(
      [model('wire-b', 'public-b')],
      [model('manual-a')],
      ['public-b', 'removed-c'],
      true,
    )).toEqual([
      { id: 'manual-a', label: 'manual-a', missing: false },
      { id: 'public-b', label: 'public-b', missing: false },
      { id: 'removed-c', label: 'removed-c', missing: true },
    ]);
  });

  it('does not call a selection missing when the catalog request failed', () => {
    expect(buildDisabledModelOptions([], [], ['unknown'], false))
      .toEqual([{ id: 'unknown', label: 'unknown', missing: false }]);
    expect(buildEnabledModelOptions([], [], ['unknown'], false))
      .toEqual([{ id: 'unknown', label: 'unknown', missing: false }]);
  });
});
