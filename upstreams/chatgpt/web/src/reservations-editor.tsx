import { AddRegular, DeleteRegular } from '@fluentui/react-icons';
import { useState } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';

import type { ChatGPTRecord } from './account';
import {
  DEFAULT_RESERVATION_LIMIT,
  RESERVATION_WINDOWS,
  isReservationLimitName,
  parseReservationPercent,
  reservationMapDraft,
  type CapacityReservationMap,
  type ReservationMapDraft,
  type ReservationWindow,
} from './reservations';
import { useTranslation } from './translation';
import { EditorSection, type UpstreamEditorValues } from '@floway-dev/upstream-web';
import { Input, TooltipIconButton } from '@floway-dev/web-ui';
import { fluentComponents } from '@floway-dev/web-winui';

const { Button, Field, Text } = fluentComponents;

const RESERVATION_HELP_KEYS = [
  'blockAll',
  'off',
  'approximate',
  'unknown',
  'noReset',
  'refresh',
  'staleProbe',
] as const;

export function ChatGPTCapacityReservations({
  readOnly,
  record,
}: {
  readOnly: boolean;
  record: ChatGPTRecord;
}) {
  const { t } = useTranslation();
  const { getValues, setValue } = useFormContext<UpstreamEditorValues>();
  const values = useWatch<UpstreamEditorValues>() as UpstreamEditorValues;
  const config = values.config as ChatGPTRecord['config'];
  const map = reservationMapDraft(config.capacityReservations);
  const configured = Object.keys(map).toSorted((left, right) => left.localeCompare(right));
  const observed = Object.keys(record.chatgpt_quota ?? {}).filter(limit => limit !== 'unknown');
  const known = [...new Set([...configured, ...observed])].toSorted((left, right) => left.localeCompare(right));
  const rows = readOnly
    ? configured
    : known.length > 0 ? known : [DEFAULT_RESERVATION_LIMIT];
  const [customLimit, setCustomLimit] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const writeMap = (next: ReservationMapDraft) => {
    const current = getValues('config') as ChatGPTRecord['config'];
    setValue('config', {
      ...current,
      capacityReservations: next as CapacityReservationMap,
    } as ChatGPTRecord['config'], { shouldDirty: true, shouldTouch: true });
  };

  const editPercent = (limit: string, window: ReservationWindow, value: string) => {
    const raw = reservationMapDraft((getValues('config') as ChatGPTRecord['config']).capacityReservations);
    const settings = { ...(raw[limit] ?? {}) };
    if (value === '') delete settings[window];
    else settings[window] = value;
    writeMap({ ...raw, [limit]: settings });
  };

  const removeLimit = (limit: string) => {
    const raw = reservationMapDraft((getValues('config') as ChatGPTRecord['config']).capacityReservations);
    if (!Object.hasOwn(raw, limit)) return;
    const next = { ...raw };
    delete next[limit];
    writeMap(next);
  };

  const addLimit = () => {
    const name = customLimit.trim();
    if (name === '' || !isReservationLimitName(name)) {
      setAddError(t('upstreamVendors.chatgpt.editor.reservations.invalidLimit'));
      return;
    }
    if (rows.includes(name)) {
      setAddError(t('upstreamVendors.chatgpt.editor.reservations.duplicateLimit'));
      return;
    }
    writeMap({ ...map, [name]: {} });
    setCustomLimit('');
    setAddError(null);
  };

  return <EditorSection
    description={t('upstreamVendors.chatgpt.editor.reservations.description')}
    level={3}
    title={t('upstreamVendors.chatgpt.editor.reservations.title')}
  >
    <ul className="m-0 grid list-disc gap-1 pl-5">
      {RESERVATION_HELP_KEYS.map(key => <li key={key}>
        <Text size={200} className="text-fui-fg2">{t(`upstreamVendors.chatgpt.editor.reservations.help.${key}`)}</Text>
      </li>)}
    </ul>
    {readOnly && configured.length === 0 && <Text size={200} className="text-fui-fg3">
      {t('upstreamVendors.chatgpt.editor.reservations.noneConfigured')}
    </Text>}
    {rows.length > 0 && <div className="grid gap-2">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_32px] gap-2 px-1">
        <Text size={200} weight="semibold">{t('upstreamVendors.chatgpt.editor.reservations.limit')}</Text>
        <Text size={200} weight="semibold">{t('upstreamVendors.chatgpt.editor.reservations.primary')}</Text>
        <Text size={200} weight="semibold">{t('upstreamVendors.chatgpt.editor.reservations.secondary')}</Text>
        <span />
      </div>
      {rows.map(limit => {
        const settings = map[limit] ?? {};
        const isConfigured = Object.hasOwn(map, limit);
        return <div
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_32px] items-start gap-2"
          key={limit}
        >
          <div className="flex min-h-8 min-w-0 items-center">
            <Text className="font-mono break-all" size={200}>{limit}</Text>
          </div>
          {RESERVATION_WINDOWS.map(window => {
            const value = settings[window];
            const invalid = parseReservationPercent(value) === null;
            const label = t(
              window === 'primary'
                ? 'upstreamVendors.chatgpt.editor.reservations.primaryFor'
                : 'upstreamVendors.chatgpt.editor.reservations.secondaryFor',
              { limit },
            );
            return <Field
              className="min-w-0"
              key={window}
              validationMessage={invalid ? { children: t('upstreamVendors.chatgpt.editor.reservations.invalidPercent') } : undefined}
              validationState={invalid ? 'error' : 'none'}
            >
              <Input
                aria-label={label}
                inputMode="numeric"
                max={100}
                min={0}
                onChange={(_, data) => editPercent(limit, window, data.value)}
                placeholder={t('upstreamVendors.chatgpt.editor.reservations.offPlaceholder')}
                readOnly={readOnly}
                step={1}
                type="number"
                value={typeof value === 'number' || typeof value === 'string' ? String(value) : ''}
              />
            </Field>;
          })}
          {!readOnly && isConfigured
            ? <TooltipIconButton
                danger
                icon={<DeleteRegular />}
                label={t('upstreamVendors.chatgpt.editor.reservations.remove', { limit })}
                onClick={() => removeLimit(limit)}
              />
            : <span />}
        </div>;
      })}
    </div>}
    {!readOnly && <div className="grid gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <Field className="min-w-0 flex-1" label={t('upstreamVendors.chatgpt.editor.reservations.addLabel')}>
          <Input
            aria-label={t('upstreamVendors.chatgpt.editor.reservations.addLabel')}
            className="font-mono"
            onChange={(_, data) => {
              setCustomLimit(data.value);
              setAddError(null);
            }}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addLimit();
              }
            }}
            placeholder={t('upstreamVendors.chatgpt.editor.reservations.addPlaceholder')}
            spellCheck={false}
            value={customLimit}
          />
        </Field>
        <Button icon={<AddRegular />} onClick={addLimit}>
          {t('upstreamVendors.chatgpt.editor.reservations.add')}
        </Button>
      </div>
      {addError && <Text className="text-fui-danger-fg" role="alert" size={200}>{addError}</Text>}
    </div>}
  </EditorSection>;
}
