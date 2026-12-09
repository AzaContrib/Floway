import type { cmdcodeWebEn } from './locales/en';
import type { upstreamWebEn } from '@floway-dev/upstream-web/locales/en';
import { createTypedTranslation, type FlattenCatalog } from '@floway-dev/web-i18n';

type Texts = FlattenCatalog<{
  upstreamWeb: typeof upstreamWebEn;
  upstreamVendors: {
    cmdcode: typeof cmdcodeWebEn;
  };
}>;

export const { useTranslation } = createTypedTranslation<Texts>();
