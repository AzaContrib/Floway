import { CheckmarkCircleRegular } from '@fluentui/react-icons';
import { useEffect, useRef, useState } from 'react';

import type { UpstreamEditorValues } from './data';
import { previewRecord } from './data';
import { generatePkce } from './pkce';
import { api, callApi } from '../../api/client';
import type { UpstreamRecord } from '../../api/types';
import { fluentComponents } from '../../fluent';
import { useTranslation } from '../../i18n/translation';
import { errorMessage } from '../../lib/error-message';
import { Textarea } from '../ui/fluent-form-controls';
import { OpenLinkLabel } from '../ui/open-link-label';
import { OutcomeMessageBar } from '../ui/outcome-message-bar';
import { TooltipIconButton } from '../ui/tooltip-icon-button';
import { copyOutcomeIcon, useCopyLabel, useCopyToClipboard } from '../ui/use-copy-to-clipboard';

const { Button, Field, Link, Spinner, Text } = fluentComponents;

const STATE_KEY = 'floway-cmdcode-state';

export function CmdcodeImportForm({ hasAccount, onImported, record, getValues }: {
  hasAccount: boolean;
  onImported: (patch: { config?: unknown; state?: unknown }) => void;
  record: Extract<UpstreamRecord, { kind: 'cmdcode' }>;
  getValues: () => UpstreamEditorValues;
}) {
  const { t } = useTranslation();
  const { copy, outcomeFor } = useCopyToClipboard();
  const copyLabel = useCopyLabel();
  const [callback, setCallback] = useState('');
  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prepared = useRef(false);

  useEffect(() => {
    if (prepared.current) return;
    prepared.current = true;
    void (async () => {
      setBusy(true);
      try {
        const { state } = await generatePkce();
        sessionStorage.setItem(STATE_KEY, state);
        const result = await callApi(() => api.api.upstreams.cmdcode.oauth['authorize-url'].$post({
          json: { record: previewRecord(record, getValues()), state },
        }));
        if (result.error) { setError(result.error.message); return; }
        setAuthorizeUrl(result.data.authorize_url);
      } finally {
        setBusy(false);
      }
    })();
  }, [getValues, record]);

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const url = new URL(callback.trim());
      const expected = sessionStorage.getItem(STATE_KEY);
      if (!expected || url.searchParams.get('state') !== expected) {
        throw new Error(t('dashboard.upstreamEditor.cmdcode.stateMismatch'));
      }
      if (!url.searchParams.get('apiKey')) throw new Error(t('dashboard.upstreamEditor.cmdcode.missingApiKey'));
      const result = await callApi(() => api.api.upstreams.cmdcode.oauth.exchange.$post({
        json: { record: previewRecord(record, getValues()), callback_url: url.toString() },
      }));
      if (result.error) { setError(result.error.message); return; }
      sessionStorage.removeItem(STATE_KEY);
      onImported(result.data.patch);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return <div className="grid gap-3">
    <Text size={200} className="text-fui-fg2">{t('dashboard.upstreamEditor.cmdcode.importHint')}</Text>
    {busy && !authorizeUrl && <Spinner label={t('dashboard.upstreamEditor.oauth.preparing')} />}
    {authorizeUrl && <div className="flex items-center gap-2 min-w-0">
      <Link href={authorizeUrl} target="_blank" rel="noopener noreferrer"><OpenLinkLabel>{t('dashboard.upstreamEditor.oauth.openAuthorize')}</OpenLinkLabel></Link>
      <TooltipIconButton icon={copyOutcomeIcon(outcomeFor())} label={copyLabel(outcomeFor(), t('dashboard.upstreamEditor.oauth.copy'))} onClick={() => copy(authorizeUrl)} />
    </div>}
    <Field label={t('dashboard.upstreamEditor.oauth.callback')}>
      <Textarea className="font-mono" rows={3} value={callback} onChange={(_, data) => setCallback(data.value)} />
    </Field>
    {error && <OutcomeMessageBar onDismiss={() => setError(null)}>{error}</OutcomeMessageBar>}
    <Button appearance="primary" disabledFocusable={busy} icon={busy ? <Spinner size="tiny" /> : <CheckmarkCircleRegular />} onClick={() => void submit()}>
      {hasAccount ? t('dashboard.upstreamEditor.oauth.reimport') : t('dashboard.upstreamEditor.oauth.import')}
    </Button>
  </div>;
}
