export function hasHubAccess(configuredToken, authorization, eventToken = undefined) {
  const expected = configuredToken?.trim();
  if (!expected) return true;
  const bearer = typeof authorization === 'string' ? /^Bearer (\S+)$/i.exec(authorization)?.[1] : undefined;
  const supplied = bearer ?? eventToken;
  if (typeof supplied !== 'string' || supplied.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) {
    difference |= supplied.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

export function allowedCorsOrigin(origin, sameOrigin, configuredOrigins) {
  if (!origin) return false;
  return origin === sameOrigin || origin === 'null' ||
    configuredOrigins?.split(',').some((entry) => entry.trim() === origin)
    ? origin
    : false;
}
