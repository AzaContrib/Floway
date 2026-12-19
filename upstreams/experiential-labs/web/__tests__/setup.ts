import { experientialLabsWebRegistration } from '../src/index';
import { experientialLabsWebEn } from '../src/locales/en';
import { experientialLabsWebZhHans } from '../src/locales/zh-Hans';
import { setupUpstreamWebTestEnv } from '@floway-dev/upstream-web/testing';

setupUpstreamWebTestEnv({
  registration: experientialLabsWebRegistration,
  localesEn: experientialLabsWebEn,
  localesZhHans: experientialLabsWebZhHans,
});
