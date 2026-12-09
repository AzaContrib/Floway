export const cmdcodeWebZhHans = {
  kind: {
    label: 'Command Code',
    description: 'Command Code 订阅',
  },
  editor: {
    refreshQuota: '刷新配额',
    zdr: '零数据保留（ZDR）',
    zdrHint: '在生成请求中发送 X-Cmd-Zdr: 1。请仅对支持 ZDR 的模型启用。',
    cliVersion: 'CLI 版本',
    cliVersionHint: '以 x-command-code-version 上报。留空使用内置默认值；当服务方以 upgrade_required 拒绝请求时在此调高。',
  },
  validation: '请先导入凭据。',
  signals: {
    credits: '{{balance, number}} Credit',
    creditsDetail: '已购 Credit 余额',
  },
} as const;
