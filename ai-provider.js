// ========================================
// Uni-Sphere AI Provider Abstractions
// Multi-provider support with automatic fallback
// ========================================

// Provider health statuses
const PROVIDER_STATUS = {
  AVAILABLE: 'available',
  RATE_LIMITED: 'rate-limited',
  TEMPORARILY_UNAVAILABLE: 'temporarily-unavailable',
  AUTH_FAILURE: 'auth-failure',
  DISABLED: 'disabled'
};

// ─────────────────────────────────────────────
// BASE PROVIDER CLASS
// ─────────────────────────────────────────────

class AIProvider {

  constructor(name, apiKey, model, endpoint) {
    this.name = name;
    this.apiKey = apiKey;
    this.model = model;
    this.endpoint = endpoint;
    this.status = PROVIDER_STATUS.AVAILABLE;
    this.cooldownUntil = 0;
    this.errorCount = 0;
    this.successCount = 0;
    this.avgResponseTime = 0;
    this.lastError = null;
    this.lastSuccess = null;
  }

  // Check if provider can accept requests right now.
  isHealthy() {

    if (this.status === PROVIDER_STATUS.AUTH_FAILURE) {
      return { healthy: false, reason: 'Authentication failure', cooldownUntil: null };
    }

    if (this.status === PROVIDER_STATUS.DISABLED) {
      return { healthy: false, reason: 'Provider disabled', cooldownUntil: null };
    }

    if (this.cooldownUntil > Date.now()) {
      return {
        healthy: false,
        reason: this.status,
        cooldownUntil: this.cooldownUntil
      };
    }

    return { healthy: true, reason: null, cooldownUntil: null };

  }

  // Record a successful request.
  recordSuccess(responseTimeMs) {

    this.status = PROVIDER_STATUS.AVAILABLE;
    this.cooldownUntil = 0;
    this.successCount += 1;
    this.lastSuccess = Date.now();

    // Rolling average response time.
    if (this.avgResponseTime === 0) {
      this.avgResponseTime = responseTimeMs;
    } else {
      this.avgResponseTime = Math.round(
        (this.avgResponseTime * 0.9) + (responseTimeMs * 0.1)
      );
    }

  }

  // Record a failed request and update provider health.
  recordFailure(error, httpStatus) {

    this.errorCount += 1;
    this.lastError = {
      message: error.message,
      httpStatus,
      timestamp: Date.now()
    };

    if (httpStatus === 401 || httpStatus === 403) {

      this.status = PROVIDER_STATUS.AUTH_FAILURE;
      this.cooldownUntil = 0; // Permanent until key rotates

    } else if (httpStatus === 429) {

      this.status = PROVIDER_STATUS.RATE_LIMITED;
      this.cooldownUntil = Date.now() + (60 * 1000); // Default 60s cooldown

    } else if (httpStatus >= 500) {

      this.status = PROVIDER_STATUS.TEMPORARILY_UNAVAILABLE;
      this.cooldownUntil = Date.now() + (120 * 1000); // 2min cooldown

    } else {

      this.status = PROVIDER_STATUS.TEMPORARILY_UNAVAILABLE;
      this.cooldownUntil = Date.now() + (60 * 1000);

    }

  }

  getStatus() {

    const health = this.isHealthy();

    return {
      name: this.name,
      status: this.status,
      healthy: health.healthy,
      reason: health.reason,
      cooldownUntil: health.cooldownUntil,
      errorCount: this.errorCount,
      successCount: this.successCount,
      avgResponseTime: this.avgResponseTime,
      lastError: this.lastError,
      lastSuccess: this.lastSuccess
    };

  }

  // Subclasses must implement this.
  async generateStructured(systemPrompt, userText, responseSchema) {

    throw new Error(`${this.name}: generateStructured not implemented.`);

  }

}

module.exports = { AIProvider, PROVIDER_STATUS };
