const customerId=/^u-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

// A leftover pilot setting cannot accidentally turn a limited rollout public.
export function socialPolicy(env) {
  const mode=env?.RIG_SOCIAL_LOGIN_ENABLED;
  const pilotUserId=env?.RIG_SOCIAL_PILOT_USER_ID;
  if (mode==='yes' && !pilotUserId) return {mode:'public'};
  if (mode==='pilot' && typeof pilotUserId==='string' && customerId.test(pilotUserId)) return {mode,pilotUserId};
  return {mode:'off'};
}
