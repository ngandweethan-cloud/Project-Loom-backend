// ========================================
// Uni-Sphere AI Provider Health Monitor
// Tracks availability and performance of each AI provider
// ========================================

const { PROVIDER_STATUS } = require('./ai-provider');

// Provider health registry.
// Key: provider name (e.g. 'groq', 'gemini')
// Value: { status, lastError, cooldownUntil, errorCount, successCount, avgResponseTime }
const providerHealth = new Map();

function registerProvider(name) {

  if (!providerHealth.has(name)) {

    providerHealth.set(name, {
      status: PROVIDER_STATUS.AVAILABLE,
      lastError: null,
      cooldownUntil: 0,
      errorCount: 0,
      successCount: 0,
      avgResponseTime: 0
    });

  }

}

function updateProviderHealth(name, update) {

  if (!providerHealth.has(name)) {

    registerProvider(name);

  }

  const current = providerHealth.get(name);
  providerHealth.set(name, { ...current, ...update });

}

function getProviderHealth(name) {

  return providerHealth.get(name) || null;

}

function getAllProviderHealth() {

  const result = {};

  for (const [name, health] of providerHealth.entries()) {

    result[name] = health;

  }

  return result;

}

function isProviderAvailable(name) {

  const health = providerHealth.get(name);

  if (!health) return true; // Unknown provider assumed available

  const now = Date.now();

  if (health.status === PROVIDER_STATUS.AUTH_FAILURE) return false;
  if (health.status === PROVIDER_STATUS.DISABLED) return false;
  if (health.cooldownUntil > now) return false;

  return true;

}

function getAvailableProviders(preferredOrder) {

  const now = Date.now();

  return preferredOrder
    .filter(name => isProviderAvailable(name))
    .sort((a, b) => {

      const ha = providerHealth.get(a) || { avgResponseTime: 999999 };
      const hb = providerHealth.get(b) || { avgResponseTime: 999999 };

      return ha.avgResponseTime - hb.avgResponseTime;

    });

}

function recordProviderSuccess(name, responseTimeMs) {

  updateProviderHealth(name, {
    status: PROVIDER_STATUS.AVAILABLE,
    cooldownUntil: 0,
    successCount: (providerHealth.get(name)?.successCount || 0) + 1,
    lastSuccess: Date.now(),
    avgResponseTime: responseTimeMs
  });

}

function recordProviderFailure(name, error, httpStatus) {

  const now = Date.now();
  const current = providerHealth.get(name) || {};
  const errorCount = (current.errorCount || 0) + 1;

  let status = PROVIDER_STATUS.TEMPORARILY_UNAVAILABLE;
  let cooldownUntil = now + (60 * 1000);

  if (httpStatus === 401 || httpStatus === 403) {

    status = PROVIDER_STATUS.AUTH_FAILURE;
    cooldownUntil = 0; // Permanent until key rotates

  } else if (httpStatus === 429) {

    status = PROVIDER_STATUS.RATE_LIMITED;
    cooldownUntil = now + (60 * 1000);

  } else if (httpStatus >= 500) {

    status = PROVIDER_STATUS.TEMPORARILY_UNAVAILABLE;
    cooldownUntil = now + (120 * 1000);

  }

  updateProviderHealth(name, {
    status,
    cooldownUntil,
    errorCount,
    lastError: {
      message: error.message,
      httpStatus,
      timestamp: now
    }
  });

}

function resetProviderHealth(name) {

  providerHealth.set(name, {
    status: PROVIDER_STATUS.AVAILABLE,
    lastError: null,
    cooldownUntil: 0,
    errorCount: 0,
    successCount: 0,
    avgResponseTime: 0
  });

}

module.exports = {
  PROVIDER_STATUS,
  providerHealth,
  registerProvider,
  updateProviderHealth,
  getProviderHealth,
  getAllProviderHealth,
  isProviderAvailable,
  getAvailableProviders,
  recordProviderSuccess,
  recordProviderFailure,
  resetProviderHealth
};
