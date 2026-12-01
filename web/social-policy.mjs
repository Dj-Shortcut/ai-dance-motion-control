const customerId=/^u-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

// A leftover pilot setting cannot accidentally turn a limited rollout public.
export function socialPolicy(env) {
  const mode=env?.RIG_SOCIAL_LOGIN_ENABLED;
  const pilotUserId=env?.RIG_SOCIAL_PILOT_USER_ID;
  if (mode==='yes' && !pilotUserId) return {mode:'public'};
  if (mode==='pilot' && typeof pilotUserId==='string' && customerId.test(pilotUserId)) return {mode,pilotUserId};
  return {mode:'off'};
}

// The two services must agree on the single customer before connector access is enabled.
export function connectorPolicy(env) {
  if (env?.RIG_CONNECTOR_ENABLED==='pilot') {
    const policy=socialPolicy(env);
    if(env.RIG_PRIVATE_SERVICE_ONLY==='yes' && (!customerId.test(env.RIG_PRODUCTION_OWNER_USER_ID||'') ||
       (env.RIG_PLAY_REVIEW_ENABLED==='yes' && !customerId.test(env.RIG_PLAY_REVIEW_USER_ID||'')) ||
       (env.RIG_PLAY_REVIEW_USER_ID!==undefined && !customerId.test(env.RIG_PLAY_REVIEW_USER_ID)))) return {mode:'off'};
    if(policy.mode==='pilot' && policy.pilotUserId!==env.RIG_PRODUCTION_OWNER_USER_ID &&
       policy.pilotUserId!==env.RIG_PLAY_REVIEW_USER_ID) return policy;
  }
  if (env?.RIG_CONNECTOR_ENABLED==='yes' && env.RIG_SOCIAL_LOGIN_ENABLED!=='pilot' && !env.RIG_SOCIAL_PILOT_USER_ID)
    return {mode:'public'};
  return {mode:'off'};
}
