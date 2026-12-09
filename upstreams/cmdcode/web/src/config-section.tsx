import { useState } from 'react';
import { Controller, useFormContext, useWatch } from 'react-hook-form';

import { cmdcodePlanLabel, type CmdcodeRecord } from './account';
import { useTranslation } from './translation';
import type { CmdcodeControlPlaneRoutes } from '@floway-dev/upstream-cmdcode-control-plane';
import {
  ApiKeySecretField,
  createUpstreamApiClient,
  ReadyToSaveHint,
  UpstreamKindIcon,
  type UpstreamConfigSectionProps,
  type UpstreamEditorValues,
} from '@floway-dev/upstream-web';
import { callApi } from '@floway-dev/web-lib';
import { Input, OutcomeMessageBar, SwitchSetting } from '@floway-dev/web-ui';
import { fluentComponents } from '@floway-dev/web-winui';

const { Button, Field, Spinner, Text } = fluentComponents;

const cmdcodeApi = createUpstreamApiClient<CmdcodeControlPlaneRoutes>('cmdcode');

type CmdcodeFormValues = UpstreamEditorValues<CmdcodeRecord['config'], CmdcodeRecord['state']>;

export function CmdcodeConfig({ buildPreviewRecord, isPersisted, onPatch, readOnly, record }: UpstreamConfigSectionProps<CmdcodeRecord>) {
  const { t } = useTranslation();
  const { control } = useFormContext<CmdcodeFormValues>();
  const values = useWatch<UpstreamEditorValues>() as UpstreamEditorValues;
  const config = values.config as CmdcodeRecord['config'];
  const hasAccount = (config.apiKey ?? '').trim() !== '';
  const [probing, setProbing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const account = record.state?.account ?? null;

  const probeQuota = async () => {
    setProbing(true);
    setError(null);
    const result = await callApi(() => cmdcodeApi.probe.$post({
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
          placeholder="https://api.commandcode.ai"
          readOnly={readOnly}
          ref={field.ref}
          value={field.value ?? ''}
        />
      )} />
    </Field>
    <ApiKeySecretField readOnly={readOnly} />
    <Field label={t('upstreamVendors.cmdcode.editor.cliVersion')}>
      <Controller control={control} name="config.cliVersion" render={({ field }) => (
        <Input
          className="font-mono"
          name={field.name}
          onBlur={field.onBlur}
          onChange={(_, data) => field.onChange(data.value)}
          readOnly={readOnly}
          ref={field.ref}
          value={field.value ?? ''}
        />
      )} />
      <Text block size={200} className="text-fui-fg2">{t('upstreamVendors.cmdcode.editor.cliVersionHint')}</Text>
    </Field>
    <Controller control={control} name="config.zdr" render={({ field }) => (
      <SwitchSetting
        checked={field.value === true}
        description={t('upstreamVendors.cmdcode.editor.zdrHint')}
        disabled={readOnly}
        label={t('upstreamVendors.cmdcode.editor.zdr')}
        onChange={checked => field.onChange(checked)}
      />
    )} />
    {hasAccount && account !== null && <div className="flex items-center gap-3 min-w-0">
      <UpstreamKindIcon kind="cmdcode" className="h-8 w-8 shrink-0" />
      <div className="flex min-w-0 flex-col">
        <Text block truncate wrap={false} weight="semibold">{account.name ?? account.email ?? 'Command Code'}</Text>
        <Text size={200} className="text-fui-fg2">
          {[account.email, cmdcodePlanLabel(record)].filter((part): part is string => part !== null && part !== '').join(' - ')}
        </Text>
      </div>
    </div>}
    {error && <OutcomeMessageBar onDismiss={() => setError(null)}>{error}</OutcomeMessageBar>}
    {hasAccount && !readOnly && !isPersisted && <ReadyToSaveHint kind="cmdcode" />}
    {hasAccount && !readOnly && isPersisted && <div className="flex flex-wrap items-center gap-2">
      <Button disabledFocusable={probing} icon={probing ? <Spinner size="tiny" /> : undefined} onClick={() => void probeQuota()}>
        {t('upstreamVendors.cmdcode.editor.refreshQuota')}
      </Button>
    </div>}
  </div>;
}
