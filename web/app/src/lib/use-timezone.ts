import { useAuthStore } from '../stores/auth-store';

// The signed-in user's zone, or `undefined` when they follow the browser:
// every formatter reads `undefined` as the browser zone, which is exactly
// what a `null` preference means. Reading the store (rather than
// `useUserPreferences`) keeps public surfaces and tests without a session on
// the browser zone instead of throwing.
export const useTimeZone = (): string | undefined =>
  useAuthStore(state => state.session?.user.preferences.timezone ?? undefined) ?? undefined;

// The same reading for route loaders, which run outside React.
export const storedTimeZone = (): string | undefined =>
  useAuthStore.getState().session?.user.preferences.timezone ?? undefined;
