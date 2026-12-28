// AUTHORED-BY Codex GPT-6
import { createWebhookSubscriptions } from "@jeswr/pod-notifications";
import type { PushRegistrarOptions } from "@jeswr/suite-native/push";

/**
 * Community Solid Server names itself as the sender, at this address, and then signs its
 * deliveries in a way that OpenID Connect and DPoP verifiers must refuse. With that sender stored
 * the relay answers every delivery with 401 and no notification ever arrives. Without it the relay
 * goes by the secret address alone, and marks the topic so.
 */
const UNVERIFIABLE_SENDER = /\/WebhookChannel2023\/webId$/;

/** Select the account fetch and join SDK channel metadata with the app's selected topics. */
export function createPushSubscriptions(
  fetchFor: (accountId: string) => typeof fetch,
  clock = Date.now,
): PushRegistrarOptions["subscriptions"] {
  return {
    async subscribe(request) {
      const bindings = await createWebhookSubscriptions(
        fetchFor(request.accountId),
        clock,
      ).subscribe({
        ...request,
        topics: request.topics.map((topic) => topic.topic),
      });
      return bindings.map(({ sender, ...binding }, index) => ({
        ...binding,
        ...(sender && !UNVERIFIABLE_SENDER.test(sender) && { sender }),
        index: request.topics[index]!.index,
        kind: request.topics[index]!.kind,
      }));
    },
    async remove(request) {
      // Expired subscriptions need no live account session.
      if (request.topics.every((topic) => topic.expiresAt <= clock())) return;
      await createWebhookSubscriptions(fetchFor(request.accountId), clock).remove(request);
    },
  };
}
