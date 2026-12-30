// ========================================
// Uni-Sphere AI Gateway
// Central AI service with provider fallback
// ========================================

const GroqProvider = require('./groq-provider');
const GeminiProvider = require('./gemini-provider');
const {
  registerProvider,
  getAllProviderHealth,
  isProviderAvailable,
  getAvailableProviders,
  recordProviderSuccess,
  recordProviderFailure,
  resetProviderHealth
} = require('./ai-health');

// Default provider order: Groq primary, Gemini secondary.
const DEFAULT_PROVIDER_ORDER = ['groq', 'gemini'];

// Degraded fallback responses when all providers fail.
const OFFLINE_FALLBACKS = {
  cliches: {
    source: 'offline-fallback',
    cliches_found: [],
    message: 'AI providers unavailable. Using local fallback.',
    fallbackPrompt: 'Ask yourself: Is this phrase original, or have I heard it before?'
  },
  bias: {
    source: 'offline-fallback',
    metrics: {
      White: 17,
      Red: 17,
      Black: 16,
      Yellow: 17,
      Green: 17,
      Blue: 16
    },
    critical_imbalance_flag: false,
    neglected_perspective_advice: 'AI unavailable. Try asking: What evidence supports this? What emotions am I feeling? What risks am I ignoring?'
  },
  crosswire: {
    source: 'offline-fallback',
    functional_root: 'Connect your idea to another field.',
    analogue_title: 'Offline Analogy Prompt',
    analogue_description: 'Think about how this idea works in biology, architecture, or philosophy.',
    actionable_insight: 'Manual cross-disciplinary reflection enabled.',
    fallback: true
  },
  heatmap: {
    source: 'offline-fallback',
    domain_coverage: {},
    blind_spot: null,
    message: 'AI providers unavailable for blind spot detection.'
  },
  microlearning: {
    source: 'offline-fallback',
    summary: 'AI unavailable. Review your previous notes or identify one gap in your understanding.'
  }
};

// Request queue for when all providers are unavailable.
const requestQueue = [];
const MAX_QUEUE_SIZE = 50;
const QUEUE_PROCESS_INTERVAL_MS = 10000;

class AIGateway {

  constructor(providerOrder = DEFAULT_PROVIDER_ORDER) {

    this.providerOrder = providerOrder;
    this.providers = {};

    // Initialize providers from environment variables.
    const groqKey = process.env.GROQ_API_KEY;
    const geminiKey = process.env.GEMINI_API_KEY;

    if (groqKey) {

      this.providers.groq = new GroqProvider(groqKey);
      registerProvider('groq');

    }

    if (geminiKey) {

      this.providers.gemini = new GeminiProvider(geminiKey);
      registerProvider('gemini');

    }

    // Filter provider order to only include configured providers.
    this.providerOrder = this.providerOrder.filter(
      name => this.providers[name]
    );

    if (this.providerOrder.length === 0) {

      console.warn(
        '[AI Gateway] No AI providers configured. All requests will use offline fallback.'
      );

    }

  }

  // ─────────────────────────────────────────────
  // MAIN ENTRY POINT
  // ─────────────────────────────────────────────

  async generate(feature, text, options = {}) {

    const {
      responseSchema,
      domain,
      maxRetries = 2
    } = options;

    const startTime = Date.now();

    // 1. Check if any provider is available.
    const availableProviders = getAvailableProviders(this.providerOrder);

    if (availableProviders.length === 0) {

      // All providers down — check queue and return degraded response.
      return await this.handleAllProvidersDown(feature, text, responseSchema);

    }

    // 2. Try each available provider in order.
    const errors = [];

    for (const providerName of availableProviders) {

      const provider = this.providers[providerName];

      if (!provider) continue;

      const health = provider.isHealthy();

      if (!health.healthy) continue;

      try {

        console.log(
          `[AI Gateway] Trying ${providerName} for ${feature}...`
        );

        const result = await provider.generateStructured(
          this.buildSystemPrompt(feature, domain),
          text,
          responseSchema
        );

        // Success!
        recordProviderSuccess(providerName, Date.now() - startTime);

        console.log(
          `[AI Gateway] ${providerName} succeeded for ${feature}.`
        );

        return {
          ...result,
          source: providerName,
          provider: providerName,
          cached: false,
          timestamp: Date.now()
        };

      } catch (error) {

        recordProviderFailure(providerName, error, error.httpStatus || 0);
        errors.push({ provider: providerName, error: error.message });

        console.warn(
          `[AI Gateway] ${providerName} failed for ${feature}: ${error.message}`
        );

        continue;

      }

    }

    // 3. All providers failed — queue the request and return degraded response.
    console.warn(
      `[AI Gateway] All providers failed for ${feature}. Queuing request.`
    );

    return await this.handleAllProvidersDown(feature, text, responseSchema);

  }

  // ─────────────────────────────────────────────
  // ALL PROVIDERS DOWN — QUEUE + DEGRADED
  // ─────────────────────────────────────────────

  async handleAllProvidersDown(feature, text, responseSchema) {

    // Queue the request for later retry.
    const queueItem = {
      id: `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      feature,
      text,
      responseSchema,
      createdAt: Date.now(),
      retries: 0
    };

    if (requestQueue.length < MAX_QUEUE_SIZE) {

      requestQueue.push(queueItem);
      console.log(
        `[AI Gateway] Request queued (${requestQueue.length}/${MAX_QUEUE_SIZE}).`
      );

    } else {

      console.warn(
        '[AI Gateway] Request queue full. Dropping oldest request.'
      );

      requestQueue.shift();
      requestQueue.push(queueItem);

    }

    // Return degraded fallback response.
    const fallback = OFFLINE_FALLBACKS[feature] || {
      source: 'offline-fallback',
      message: 'AI providers unavailable.'
    };

    return {
      ...fallback,
      queued: true,
      queueId: queueItem.id,
      message: fallback.message || 'AI providers temporarily unavailable. Request queued for retry.'
    };

  }

  // ─────────────────────────────────────────────
  // QUEUE PROCESSOR
  // ─────────────────────────────────────────────

  async processQueue() {

    if (requestQueue.length === 0) return;

    const now = Date.now();
    const availableProviders = getAvailableProviders(this.providerOrder);

    if (availableProviders.length === 0) return;

    console.log(
      `[AI Gateway] Processing ${requestQueue.length} queued request(s).`
    );

    const remaining = [];

    for (const item of requestQueue) {

      const providerName = availableProviders[0]; // Try best available first
      const provider = this.providers[providerName];

      if (!provider) {

        remaining.push(item);
        continue;

      }

      const health = provider.isHealthy();

      if (!health.healthy) {

        remaining.push(item);
        continue;

      }

      try {

        const result = await provider.generateStructured(
          this.buildSystemPrompt(item.feature, item.domain),
          item.text,
          item.responseSchema
        );

        recordProviderSuccess(providerName, Date.now() - now);

        console.log(
          `[AI Gateway] Queued request ${item.id} succeeded via ${providerName}.`
        );

        // Note: We can't send the response back to the original caller
        // (they've already moved on). In a production system with WebSockets
        // or polling, we'd notify them here. For now, we log success.

      } catch (error) {

        recordProviderFailure(providerName, error, error.httpStatus || 0);
        remaining.push(item);

      }

    }

    requestQueue.length = 0;
    remaining.forEach(item => requestQueue.push(item));

  }

  // ─────────────────────────────────────────────
  // SYSTEM PROMPT BUILDER
  // ─────────────────────────────────────────────

  buildSystemPrompt(feature, domain) {

    const basePrompts = {
      cliches: `You are Uni-Sphere's Anti-Echo Chamber. Analyse the user's writing for common clichés, generic phrases, conventional thinking, groupthink language, and unquestioned assumptions. Only flag phrases that actually appear in the user's text. For every flagged phrase, copy the phrase exactly. Return structured JSON matching the provided schema. Do not invent phrases. Do not rewrite the user's text. Keep challenge_tooltip short and useful.`,

      bias: `You are Uni-Sphere's Bias Breaker. Analyse the user's writing using Edward de Bono's Six Thinking Hats: White (Facts), Red (Emotion), Black (Risk), Yellow (Benefits), Green (Creativity), Blue (Process). Determine how strongly each perspective is represented. The six percentages MUST sum to exactly 100. Return structured JSON matching the provided schema.`,

      crosswire: `You are Uni-Sphere's Crosswire Engine. Take the user's problem and reduce it to its functional root. Then find a relevant real-world analogy from the ${domain || 'general'} domain. Explain how the mechanism behind that analogy could inspire a solution. Return structured JSON matching the provided schema. Keep the answer concise.`,

      heatmap: `You are Uni-Sphere's Cognitive Heat Map research analyser. Given an anchor research topic and browser tab titles: 1. Categorise relevant tabs into research domains. 2. Score relative coverage from 0 to 100. 3. Identify the most under-researched domain. Use these domains: tech, science, business, culture, policy. Return structured JSON matching the provided schema.`,

      microlearning: `You are Uni-Sphere's Micro-Learning Engine. Write a concise 3-4 sentence educational insight about the requested domain. The insight should be thought-provoking, accurate, actionable, and educational. Do not use markdown.`
    };

    return basePrompts[feature] || basePrompts.cliches;

  }

  // ─────────────────────────────────────────────
  // STATUS
  // ─────────────────────────────────────────────

  getProviderStatuses() {

    return getAllProviderHealth();

  }

  getQueueLength() {

    return requestQueue.length;

  }

}

module.exports = AIGateway;
