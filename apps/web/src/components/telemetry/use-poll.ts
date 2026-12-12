import { useCallback } from 'react';

import { useTimeZone } from '../../lib/use-timezone';
import { dashboardRangeIsCurrent, type DashboardRange } from '../charts/dashboard-time';
import { usePollWhileVisible } from '../ui/use-poll-while-visible';
import type { RefreshControl } from '../ui/use-refresh';

const TELEMETRY_POLL_INTERVAL_MS = 5 * 60_000;

export const useTelemetryPolling = (poll: RefreshControl['poll'], range: DashboardRange, enabled: boolean): void => {
  const timeZone = useTimeZone();
  const pollCurrentRange = useCallback(async (options: { background: boolean }) => {
    if (dashboardRangeIsCurrent(range, Date.now(), timeZone)) await poll(options);
  }, [poll, range, timeZone]);
  usePollWhileVisible(pollCurrentRange, TELEMETRY_POLL_INTERVAL_MS, enabled);
};
