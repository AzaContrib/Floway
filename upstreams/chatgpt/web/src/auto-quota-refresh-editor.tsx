import { useFormContext, useWatch } from 'react-hook-form';

import type { ChatGPTRecord } from './account';
import { useTranslation } from './translation';
import { EditorSection, type UpstreamEditorValues } from '@floway-dev/upstream-web';
import { Input, SwitchSetting } from '@floway-dev/web-ui';
import { fluentComponents } from '@floway-dev/web-winui';

const { Field, Text } = fluentComponents;

const AUTO_QUOTA_REFRESH_HELP_KEYS = [
  'trigger',
  'model',
  'scheduled',
  'cooldown',
] as const;

export function ChatGPTAutoQuotaRefresh({
  readOnly,
}: {
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const { getValues, setValue } = useFormContext<UpstreamEditorValues>();
  const values = useWatch<UpstreamEditorValues>() as UpstreamEditorValues;
  const config = values.config as ChatGPTRecord['config'];
  const settings = config.autoQuotaRefresh;
  const enabled = settings?.enabled === true;
  const model = settings?.model ?? '';

  const writeSettings = (next: { enabled: boolean; model?: string }) => {
    const current = getValues('config') as ChatGPTRecord['config'];
    setValue('config', {
      ...current,
      autoQuotaRefresh: next,
    } as ChatGPTRecord['config'], { shouldDirty: true, shouldTouch: true });
  };

  return <EditorSection
    description={t('upstreamVendors.chatgpt.editor.autoQuotaRefresh.description')}
    level={3}
    title={t('upstreamVendors.chatgpt.editor.autoQuotaRefresh.title')}
  >
    <ul className="m-0 grid list-disc gap-1 pl-5">
      {AUTO_QUOTA_REFRESH_HELP_KEYS.map(key => <li key={key}>
        <Text size={200} className="text-fui-fg2">{t(`upstreamVendors.chatgpt.editor.autoQuotaRefresh.help.${key}`)}</Text>
      </li>)}
    </ul>
    <SwitchSetting
      checked={enabled}
      description={t('upstreamVendors.chatgpt.editor.autoQuotaRefresh.enabledDescription')}
      label={t('upstreamVendors.chatgpt.editor.autoQuotaRefresh.enabled')}
      onChange={checked => {
        const current = (getValues('config') as ChatGPTRecord['config']).autoQuotaRefresh;
        const currentModel = current?.model;
        writeSettings({
          enabled: checked,
          ...(currentModel !== undefined && currentModel !== '' ? { model: currentModel } : {}),
        });
      }}
      disabled={readOnly}
    />
    <Field
      className="min-w-0 max-w-md"
      label={t('upstreamVendors.chatgpt.editor.autoQuotaRefresh.modelLabel')}
    >
      <Input
        aria-label={t('upstreamVendors.chatgpt.editor.autoQuotaRefresh.modelLabel')}
        className="font-mono"
        onChange={(_, data) => {
          const current = (getValues('config') as ChatGPTRecord['config']).autoQuotaRefresh;
          const nextEnabled = current?.enabled === true;
          const nextModel = data.value;
          writeSettings({
            enabled: nextEnabled,
            ...(nextModel === '' ? {} : { model: nextModel }),
          });
        }}
        placeholder={t('upstreamVendors.chatgpt.editor.autoQuotaRefresh.modelPlaceholder')}
        readOnly={readOnly || !enabled}
        spellCheck={false}
        value={model}
      />
    </Field>
  </EditorSection>;
}
