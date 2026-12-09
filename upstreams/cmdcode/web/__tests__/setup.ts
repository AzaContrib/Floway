import { cmdcodeWebRegistration } from '../src/index';
import { cmdcodeWebEn } from '../src/locales/en';
import { cmdcodeWebZhHans } from '../src/locales/zh-Hans';
import { setupUpstreamWebTestEnv } from '@floway-dev/upstream-web/testing';

setupUpstreamWebTestEnv({
  registration: cmdcodeWebRegistration,
  localesEn: cmdcodeWebEn,
  localesZhHans: cmdcodeWebZhHans,
});
