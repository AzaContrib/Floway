export const cmdcodeWebEn = {
  kind: {
    label: 'Command Code',
    description: 'Command Code subscription',
  },
  editor: {
    refreshQuota: 'Refresh quota',
    zdr: 'Zero data retention (ZDR)',
    zdrHint: 'Send X-Cmd-Zdr: 1 with generation requests. Use only with models that support ZDR.',
    cliVersion: 'CLI version',
    cliVersionHint: 'Reported as x-command-code-version. Leave blank for the built-in default; raise it when the provider rejects requests with upgrade_required.',
  },
  validation: 'Import a credential before saving.',
  signals: {
    credits: '{{balance, number}} credits',
    creditsDetail: 'Purchased credit balance',
  },
} as const;
