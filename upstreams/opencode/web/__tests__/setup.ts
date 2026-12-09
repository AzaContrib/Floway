import { opencodeWebRegistration } from '../src/index';
import { opencodeWebEn } from '../src/locales/en';
import { opencodeWebZhHans } from '../src/locales/zh-Hans';
import { setupUpstreamWebTestEnv } from '@floway-dev/upstream-web/testing';

setupUpstreamWebTestEnv({
  registration: opencodeWebRegistration,
  localesEn: opencodeWebEn,
  localesZhHans: opencodeWebZhHans,
});
