import { isChatGPTAccessTokenUsable } from '../../../access-token.ts';
import { readChatGPTUpstreamSnapshotConfig } from '../../../config.ts';
import {
  chatgptCapacityReservationBlock,
  chatgptCapacityReservationProbeDue,
  claimChatGPTCapacityReservationProbe,
} from '../../../quota.ts';
import type { ChatGPTAccountCredential } from '../../../state.ts';
import {
  chatgptSynthetic429,
  chatgptSynthetic503,
  readChatGPTActiveAccount,
  type ChatGPTActiveAccount,
} from '../lib/codex-request.ts';
import {
  defineStep,
  required,
  service,
  type Err,
} from '@floway-dev/pipeline';
import type { OpenAIErrorBodyEx } from '@floway-dev/protocols/common';
import {
  abortedError,
  type OperationError,
  type UpstreamServices,
  type UpstreamSnapshot,
} from '@floway-dev/upstream';

const unusableAccessOnlyReason = (account: ChatGPTAccountCredential): string | null => {
  if (account.refresh_token !== null) return null;
  if (account.accessToken !== null && isChatGPTAccessTokenUsable(account.accessToken, false)) {
    return null;
  }
  if (account.accessToken !== null && account.accessToken.expiresAt !== null && account.accessToken.expiresAt <= Date.now()) {
    return 'ChatGPT access token has expired and cannot be refreshed; re-import the credential';
  }
  return 'ChatGPT access-only credential has no usable access token; re-import the credential';
};

// Reads fresh credential state once per request and enforces active-state,
// access-only usability, and configured capacity-reservation gates ahead of
// payload shaping, OAuth acquisition, and data-plane dialing. A stale blocked
// reading admits one probe per interval so early server resets can refresh it.
export const chatgptLoadAccountStage = defineStep({
  name: 'chatgpt:load-account',
  services: service<UpstreamServices>(),
  request: {
    needs: {
      upstream: required<UpstreamSnapshot>(),
    },
    provides: {
      'chatgpt.account': required<ChatGPTActiveAccount>(),
    },
  },
  shortCircuit: {
    response: required<Err<OperationError<OpenAIErrorBodyEx>>>(),
  },
  execute: async (req, scope) => {
    if (scope.signal.aborted) {
      return { response: abortedError(scope.signal) };
    }

    const activeAccount = await readChatGPTActiveAccount(scope.services.repo.upstreams, req.upstream);
    const { account } = activeAccount;

    if (account.state !== 'active') {
      return { response: chatgptSynthetic503(`ChatGPT upstream is ${account.state}`) };
    }

    const accessOnlyFailure = unusableAccessOnlyReason(account);
    if (accessOnlyFailure !== null) {
      return { response: chatgptSynthetic503(accessOnlyFailure) };
    }

    const reservations = readChatGPTUpstreamSnapshotConfig(req.upstream).capacityReservations;
    if (reservations !== undefined && account.quotaSnapshot !== null) {
      const now = new Date();
      const block = chatgptCapacityReservationBlock(account.quotaSnapshot, reservations, now);
      if (block !== null) {
        const probeAllowed = chatgptCapacityReservationProbeDue(account.quotaSnapshot, reservations, now)
          && await claimChatGPTCapacityReservationProbe(
            scope.services.repo.upstreams,
            req.upstream.id,
            account.chatgptAccountId,
            reservations,
            now,
          );
        if (!probeAllowed) {
          return {
            response: chatgptSynthetic429(
              block.resetAt === null
                ? 'ChatGPT capacity reservation is active'
                : `ChatGPT capacity reservation active until ${block.resetAt}`,
              block.resetAt,
              now,
            ),
          };
        }
      }
    }

    return await scope.next({
      ...req,
      'chatgpt.account': activeAccount,
    });
  },
});
