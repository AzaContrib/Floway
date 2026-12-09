import { useState } from 'react';
import { Controller, useFormContext, useWatch } from 'react-hook-form';

import type { OpencodeRecord } from './account';
import { useTranslation } from './translation';
import type { OpencodeControlPlaneRoutes } from '@floway-dev/upstream-opencode-control-plane';
import {
  ApiKeySecretField,
  createUpstreamApiClient,
  ReadyToSaveHint,
  type UpstreamConfigSectionProps,
  type UpstreamEditorValues,
} from '@floway-dev/upstream-web';
import { callApi } from '@floway-dev/web-lib';
import { Input, OutcomeMessageBar } from '@floway-dev/web-ui';
import { fluentComponents } from '@floway-dev/web-winui';

const { Button, Field, Spinner } = fluentComponents;

const opencodeApi = createUpstreamApiClient<OpencodeControlPlaneRoutes>('opencode');

type OpencodeFormValues = UpstreamEditorValues<OpencodeRecord['config'], OpencodeRecord['state']>;

export function OpencodeConfig({ buildPreviewRecord, isPersisted, onPatch, readOnly, record: _record }: UpstreamConfigSectionProps<OpencodeRecord>) {
  const { t } = useTranslation();
  const { control } = useFormContext<OpencodeFormValues>();
  const values = useWatch<UpstreamEditorValues>() as UpstreamEditorValues;
  const config = values.config as OpencodeRecord['config'];
  const hasKey = (config.apiKey ?? '').trim() !== '';
  const [probing, setProbing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const probeQuota = async () => {
    setProbing(true);
    setError(null);
    const result = await callApi(() => opencodeApi.probe.$post({
      json: { record: buildPreviewRecord(values) as never },
    }));
    setProbing(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    onPatch(result.data.patch, isPersisted);
  };

  return <div className="grid gap-4">
    <Field label={t('upstreamWeb.editor.fields.baseUrl')}>
      <Controller control={control} name="config.baseUrl" render={({ field }) => (
        <Input
          className="font-mono"
          name={field.name}
          onBlur={field.onBlur}
          onChange={(_, data) => field.onChange(data.value)}
          placeholder="https://opencode.ai/zen/go"
          readOnly={readOnly}
          ref={field.ref}
          value={field.value ?? ''}
        />
      )} />
    </Field>
    <ApiKeySecretField readOnly={readOnly} />
    {error && <OutcomeMessageBar onDismiss={() => setError(null)}>{error}</OutcomeMessageBar>}
    {hasKey && !readOnly && !isPersisted && <ReadyToSaveHint kind="opencode" />}
    {hasKey && !readOnly && isPersisted && <div className="flex flex-wrap items-center gap-2">
      <Button disabledFocusable={probing} icon={probing ? <Spinner size="tiny" /> : undefined} onClick={() => void probeQuota()}>
        {t('upstreamVendors.opencode.editor.refreshQuota')}
      </Button>
    </div>}
  </div>;
}
