// Command Code upstream configuration. One upstream is one Command Code
// account: the API key is the credential the CLI's OAuth flow hands out, and
// the base URL is the API origin it belongs to.
//
// This is an operator-configured HTTP upstream with a subscription credential,
// not a stateless endpoint: the key is a secret (kept out of redacted
// serialization) and the account's quota is readable through the same key, so
// the record is shaped like the other account providers rather than like
// `custom`.

import { CMDCODE_CLI_VERSION, CMDCODE_DEFAULT_BASE_URL } from './constants.ts';
import { createSnapshotConfigReader, isRecord, type UpstreamRecord } from '@floway-dev/upstream';

export interface CmdcodeUpstreamConfig {
  baseUrl: string;
  apiKey: string;
  // Ask the upstream for zero data retention. The official CLI sends
  // `X-Cmd-Zdr: 1` when the account or global setting enables it.
  zdr: boolean;
  // The CLI version reported as `x-command-code-version`. Defaults to
  // CMDCODE_CLI_VERSION; an operator sets this when the upstream starts
  // rejecting the default with `upgrade_required` before a release bumps it.
  cliVersion: string;
}

export type CmdcodeUpstreamRecord = UpstreamRecord & {
  kind: 'cmdcode';
  config: CmdcodeUpstreamConfig;
};

const nonEmptyStringField = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`Malformed cmdcode upstream config: ${field} must be a non-empty string`);
  return value.trim();
};

// A blank base URL means the default Command Code origin; the field is only
// an override for operators who point the upstream elsewhere.
const baseUrlField = (value: unknown): string => {
  const raw = value ?? '';
  const baseUrl = typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : CMDCODE_DEFAULT_BASE_URL;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('invalid protocol');
  } catch {
    throw new Error('Malformed cmdcode upstream config: baseUrl must be an http(s) URL');
  }
  return baseUrl;
};

// A blank CLI version means the built-in default; a set value is forwarded
// verbatim as one header token, so surrounding/internal whitespace is
// rejected rather than silently mangled into a malformed header.
const cliVersionField = (value: unknown): string => {
  if (value === undefined || value === null) return CMDCODE_CLI_VERSION;
  if (typeof value !== 'string') throw new Error('Malformed cmdcode upstream config: cliVersion must be a string');
  const cliVersion = value.trim();
  if (cliVersion === '') return CMDCODE_CLI_VERSION;
  if (!/^\S+$/.test(cliVersion)) throw new Error('Malformed cmdcode upstream config: cliVersion must be a single token without whitespace');
  return cliVersion;
};

// Parses an upstream's stored/draft config object. Exported because the control
// plane's account actions receive a config on its own (from an edit form that
// has not been saved yet) and need the same validation the record asserter
// applies.
export const parseCmdcodeUpstreamConfig = (config: unknown): CmdcodeUpstreamConfig => {
  if (!isRecord(config)) throw new Error('Malformed cmdcode upstream config: config must be an object');
  return {
    baseUrl: baseUrlField(config.baseUrl),
    apiKey: nonEmptyStringField(config.apiKey, 'apiKey'),
    // Records written before ZDR existed read as the upstream default (off).
    zdr: config.zdr === true,
    // Records written before the override existed read as the built-in default.
    cliVersion: cliVersionField(config.cliVersion),
  };
};

export const assertCmdcodeUpstreamRecord = (record: UpstreamRecord): CmdcodeUpstreamRecord => {
  if (record.kind !== 'cmdcode') throw new Error(`Expected cmdcode upstream record, got ${record.kind}`);
  return { ...record, kind: 'cmdcode', config: parseCmdcodeUpstreamConfig(record.config) };
};

export const parseCmdcodeConfigFromSnapshot = createSnapshotConfigReader('cmdcode', parseCmdcodeUpstreamConfig);

// Account identity and quota belong to the API key; a base-URL, ZDR, or
// CLI-version change under the same key keeps the observed account state.
export const cmdcodeStateSurvivesConfigChange = (previous: unknown, next: CmdcodeUpstreamConfig): boolean =>
  parseCmdcodeUpstreamConfig(previous).apiKey === next.apiKey;
