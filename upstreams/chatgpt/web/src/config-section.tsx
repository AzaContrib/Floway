import { ArrowClockwiseRegular } from '@fluentui/react-icons';
import { useState } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';

import { chatgptApi, type ChatGPTRecord } from './account';
import { ChatGPTAccountCard } from './account-card';
import { ChatGPTImportForm } from './import';
import { ChatGPTCapacityReservations } from './reservations-editor';
import { useTranslation } from './translation';
import {
  ReadyToSaveHint,
  type UpstreamConfigSectionProps,
  type UpstreamEditorValues,
} from '@floway-dev/upstream-web';
import { callApi, canonicalJson } from '@floway-dev/web-lib';
import { OutcomeMessageBar } from '@floway-dev/web-ui';
import { fluentComponents } from '@floway-dev/web-winui';

const { Button, Spinner } = fluentComponents;

export function ChatGPTConfig({
  buildPreviewRecord,
  isPersisted,
  onPatch,
  readOnly,
  record,
}: UpstreamConfigSectionProps<ChatGPTRecord>) {
  const { t } = useTranslation();
  const { getValues, setValue } = useFormContext<UpstreamEditorValues>();
  const values = useWatch<UpstreamEditorValues>() as UpstreamEditorValues;
  const config = values.config as ChatGPTRecord['config'];
  const state = values.state as ChatGPTRecord['state'];
  const hasAccount = config.accounts.length > 0;
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState(!hasAccount);
  const [error, setError] = useState<string | null>(null);

  // An unpersisted credential import returns only the account slice, so merge
  // the reservations being drafted beside it.
  const preserveReservations = (patch: { config?: unknown; state?: unknown }): { config?: unknown; state?: unknown } => {
    if (isPersisted || typeof patch.config !== 'object' || patch.config === null || Array.isArray(patch.config)) return patch;
    const current = getValues('config') as ChatGPTRecord['config'];
    if (!Object.hasOwn(current, 'capacityReservations')) return patch;
    return {
      ...patch,
      config: {
        ...(patch.config as Record<string, unknown>),
        capacityReservations: structuredClone(current.capacityReservations),
      },
    };
  };

  // A persisted credential action resets the form to the server record. Keep
  // the operator's unsaved reservation edits as a dirty draft on top of the
  // refreshed account slice when the stored values differ.
  const applyCredentialPatch = (patch: { config?: unknown; state?: unknown }) => {
    const preserved = preserveReservations(patch);
    const draft = getValues('config') as ChatGPTRecord['config'];
    const draftHasReservations = Object.hasOwn(draft, 'capacityReservations');
    const draftReservations = draftHasReservations ? structuredClone(draft.capacityReservations) : undefined;
    onPatch(preserved, isPersisted);
    if (!isPersisted || !draftHasReservations) return;
    const applied = getValues('config') as ChatGPTRecord['config'];
    const storedReservations = Object.hasOwn(applied, 'capacityReservations') ? applied.capacityReservations : undefined;
    if (canonicalJson(draftReservations) === canonicalJson(storedReservations)) return;
    setValue('config', {
      ...applied,
      capacityReservations: draftReservations,
    } as ChatGPTRecord['config'], { shouldDirty: true, shouldTouch: true });
  };

  const refreshCredential = async () => {
    setRefreshing(true);
    setError(null);
    const result = await callApi(() => chatgptApi.oauth.refresh.$post({
      json: { record: buildPreviewRecord(values) as never },
    }));
    setRefreshing(false);
    if (result.error) { setError(result.error.message); return; }
    applyCredentialPatch(result.data.patch);
  };

  const liveRecord: ChatGPTRecord = { ...record, kind: 'chatgpt', config, state };

  return <div className="grid gap-4">
    {hasAccount && <ChatGPTAccountCard readOnly={readOnly} record={liveRecord} />}
    <ChatGPTCapacityReservations readOnly={readOnly} record={liveRecord} />
    {hasAccount && !readOnly && !isPersisted && <ReadyToSaveHint kind="chatgpt" />}
    {hasAccount && !readOnly && <div className="flex flex-wrap items-center gap-2">
      <Button appearance="primary" disabledFocusable={refreshing} icon={refreshing ? <Spinner size="tiny" /> : <ArrowClockwiseRegular />} onClick={() => void refreshCredential()}>
        {t('upstreamWeb.editor.oauth.refresh')}
      </Button>
      <Button onClick={() => setOpen(value => !value)}>{open ? t('ui.cancel') : t('upstreamWeb.editor.oauth.reimport')}</Button>
    </div>}
    {error && <OutcomeMessageBar onDismiss={() => setError(null)}>{error}</OutcomeMessageBar>}
    {open && !readOnly && <ChatGPTImportForm
      buildPreviewRecord={buildPreviewRecord}
      hasAccount={hasAccount}
      onImported={patch => { applyCredentialPatch(patch); setOpen(false); }}
      record={liveRecord}
    />}
  </div>;
}
