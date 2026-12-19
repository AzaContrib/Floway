import { azureWebEn } from '@floway-dev/upstream-azure-web/locales/en';
import { chatgptWebEn } from '@floway-dev/upstream-chatgpt-web/locales/en';
import { claudeCodeWebEn } from '@floway-dev/upstream-claude-code-web/locales/en';
import { cmdcodeWebEn } from '@floway-dev/upstream-cmdcode-web/locales/en';
import { copilotWebEn } from '@floway-dev/upstream-copilot-web/locales/en';
import { customWebEn } from '@floway-dev/upstream-custom-web/locales/en';
import { experientialLabsWebEn } from '@floway-dev/upstream-experiential-labs-web/locales/en';
import { kimiCodeWebEn } from '@floway-dev/upstream-kimi-code-web/locales/en';
import { ollamaWebEn } from '@floway-dev/upstream-ollama-web/locales/en';
import { opencodeWebEn } from '@floway-dev/upstream-opencode-web/locales/en';
import { vertexWebEn } from '@floway-dev/upstream-vertex-web/locales/en';

export const upstreamVendorsEn = {
  custom: customWebEn,
  azure: azureWebEn,
  vertex: vertexWebEn,
  copilot: copilotWebEn,
  chatgpt: chatgptWebEn,
  'claude-code': claudeCodeWebEn,
  'kimi-code': kimiCodeWebEn,
  'experiential-labs': experientialLabsWebEn,
  cmdcode: cmdcodeWebEn,
  ollama: ollamaWebEn,
  opencode: opencodeWebEn,
} as const;
