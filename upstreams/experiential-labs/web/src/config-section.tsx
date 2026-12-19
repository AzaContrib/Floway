import { useWatch } from 'react-hook-form';

import type { ExperientialLabsRecord } from './account';
import { ExperientialLabsUsageCard } from './usage-card';
import { ApiKeySecretField, type UpstreamConfigSectionProps, type UpstreamEditorValues } from '@floway-dev/upstream-web';

type ExperientialLabsFormValues = UpstreamEditorValues<ExperientialLabsRecord['config'], ExperientialLabsRecord['state']>;

export function ExperientialLabsConfig({ buildPreviewRecord, readOnly, record }: UpstreamConfigSectionProps<ExperientialLabsRecord>) {
  const values = useWatch<ExperientialLabsFormValues>() as ExperientialLabsFormValues;
  const config = values.config;
  const matchesStoredKey = config.apiKey === record.config.apiKey;
  return <div className="grid gap-4">
    <ApiKeySecretField readOnly={readOnly} />
    {(readOnly || Boolean(config.apiKey?.trim())) && <ExperientialLabsUsageCard
      key={config.apiKey ?? ''}
      readOnly={readOnly}
      record={readOnly || matchesStoredKey ? record : { ...record, state: null }}
      probeRecord={buildPreviewRecord(values)}
    />}
  </div>;
}
