import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

export interface AppIntentInvocation {
  id: string;
  name: string;
  parameters: Record<string, unknown>;
}

export interface AppIntentReply {
  ok: boolean;
  message: string;
}

const HitherAppIntents = requireOptionalNativeModule<{
  addListener(event: 'onInvocation', listener: () => void): EventSubscription;
  pendingInvocations(): AppIntentInvocation[];
  claimInvocation(id: string): boolean;
  completeInvocation(id: string, ok: boolean, message: string): void;
}>('HitherAppIntents');

/** Hands every waiting Siri or Shortcuts request to `onInvocation` once, until unsubscribed. */
export function subscribeInvocations(onInvocation: (invocation: AppIntentInvocation) => void): () => void {
  if (!HitherAppIntents) return () => undefined;
  const drain = () => {
    for (const invocation of HitherAppIntents.pendingInvocations()) {
      if (HitherAppIntents.claimInvocation(invocation.id)) onInvocation(invocation);
    }
  };
  const subscription = HitherAppIntents.addListener('onInvocation', drain);
  drain();
  return () => subscription.remove();
}

export function completeInvocation(id: string, reply: AppIntentReply): void {
  HitherAppIntents?.completeInvocation(id, reply.ok, reply.message);
}
