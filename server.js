// Uni-Sphere Backend Server
// Powered by Google Gemini 3.5 Flash
//
// Local development:
//   npm start
//
// Required environment variable:
//   GEMINI_API_KEY=your_key_here

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const app = express();

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const HEATMAP_API_KEY = process.env.HEATMAP_API_KEY || 'dev-heatmap-key-change-me';

const GEMINI_MODEL = 'gemini-3.5-flash';

const GEMINI_URL =
  `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

// ─────────────────────────────────────────────
// AI GATEWAY (Multi-Provider)
// ─────────────────────────────────────────────

const AIGateway = require('./ai-gateway');

const aiGateway = new AIGateway(['groq', 'gemini']);

// Queue processor — runs every 10 seconds to retry queued requests.
setInterval(async () => {
  await aiGateway.processQueue();
}, 10000);


// ─────────────────────────────────────────────
// PERSISTENT HEATMAP STORE (file-based)
// ─────────────────────────────────────────────

const HEATMAP_STORE_PATH = path.join(
  __dirname,
  'heatmap_sessions.json'
);

function loadHeatmapStore() {

  try {

    if (!fs.existsSync(HEATMAP_STORE_PATH)) {

      fs.writeFileSync(
        HEATMAP_STORE_PATH,
        JSON.stringify({}, null, 2)
      );

      return {};

    }

    const raw = fs.readFileSync(HEATMAP_STORE_PATH, 'utf8');

    return JSON.parse(raw);

  } catch (error) {

    console.error(
      '[Heatmap Store] Load failed:',
      error.message
    );

    return {};

  }

}

function saveHeatmapStore(store) {

  try {

    fs.writeFileSync(
      HEATMAP_STORE_PATH,
      JSON.stringify(store, null, 2)
    );

  } catch (error) {

    console.error(
      '[Heatmap Store] Save failed:',
      error.message
    );

  }

}

let heatmapSessions = loadHeatmapStore();

// Persist to disk every 30 seconds.
setInterval(() => {

  saveHeatmapStore(heatmapSessions);

}, 30000);

// Persist on process exit.
process.on('exit', () => {

  saveHeatmapStore(heatmapSessions);

});

// ─────────────────────────────────────────────
// RATE LIMITING
// ─────────────────────────────────────────────

const rateLimitStore = new Map();

const RATE_LIMIT_WINDOW_MS = 60000; // 1 minute
const RATE_LIMIT_MAX_REQUESTS = 30; // per window

function rateLimiter(req, res, next) {

  const ip = req.ip || req.connection.remoteAddress || 'unknown';

  const now = Date.now();

  const entry = rateLimitStore.get(ip) || { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };

  if (now > entry.resetAt) {

    entry.count = 1;
    entry.resetAt = now + RATE_LIMIT_WINDOW_MS;

  } else {

    entry.count += 1;

  }

  rateLimitStore.set(ip, entry);

  if (entry.count > RATE_LIMIT_MAX_REQUESTS) {

    return res.status(429).json({
      error: 'Too many requests. Please slow down.'
    });

  }

  next();

}

function cleanRateLimitStore() {

  const now = Date.now();

  for (const [ip, entry] of rateLimitStore.entries()) {

    if (now > entry.resetAt) {

      rateLimitStore.delete(ip);

    }

  }

}

setInterval(cleanRateLimitStore, RATE_LIMIT_WINDOW_MS);

// ─────────────────────────────────────────────
// AUTHENTICATION (API Key)
// ─────────────────────────────────────────────

function authenticateHeatmap(req, res, next) {

  // Skip auth for non-heatmap routes.
  if (!req.path.startsWith('/api/heatmap')) {

    return next();

  }

  const apiKey = req.headers['x-heatmap-api-key'] || req.query.api_key;

  if (!apiKey || apiKey !== HEATMAP_API_KEY) {

    return res.status(401).json({
      error: 'Invalid or missing API key.'
    });

  }

  next();

}

// ─────────────────────────────────────────────
// URL VALIDATION
// ─────────────────────────────────────────────

function isValidUrl(url) {

  if (!url || typeof url !== 'string') return false;

  try {

    const parsed = new URL(url);

    return parsed.protocol === 'https:' || parsed.protocol === 'http:';

  } catch {

    return false;

  }

}



// ─────────────────────────────────────────────
// HEATMAP METRIC COMPUTATIONS
// ─────────────────────────────────────────────

// Compute Active Reasoning Index from session telemetry.
function computeActiveReasoningIndex(session) {

  const totalTime =
    session.activeReasoningTimeMs +
    session.passiveInputTimeMs +
    session.socraticDialogueTimeMs +
    session.crosswireSynthesisTimeMs;

  if (totalTime <= 0) return 0;

  const reasoningTime =
    session.activeReasoningTimeMs +
    session.socraticDialogueTimeMs +
    session.crosswireSynthesisTimeMs;

  return Math.round((reasoningTime / totalTime) * 100);
}

// Compute Thinking Composition Breakdown.
function computeThinkingComposition(session) {

  const totalTime =
    session.activeReasoningTimeMs +
    session.passiveInputTimeMs +
    session.socraticDialogueTimeMs +
    session.crosswireSynthesisTimeMs;

  if (totalTime <= 0) {
    return {
      socraticDialogue: 0,
      crosswireSynthesis: 0,
      passiveInput: 0
    };
  }

  return {
    socraticDialogue: Math.round(
      (session.socraticDialogueTimeMs / totalTime) * 100
    ),
    crosswireSynthesis: Math.round(
      (session.crosswireSynthesisTimeMs / totalTime) * 100
    ),
    passiveInput: Math.round(
      (session.passiveInputTimeMs / totalTime) * 100
    )
  };
}

// Compute Document-Level Friction Map.
function computeFrictionMap(session) {

  const frictionScores = [];

  (session.sections || []).forEach(section => {

    let friction = 0;

    // Bias flags increase friction.
    friction += (section.biasFlags || 0) * 20;

    // Cliché flags increase friction.
    friction += (section.clicheFlags || 0) * 15;

    // Multiple edits on a section indicate cognitive resistance.
    friction += Math.min((section.edits || 0) * 5, 30);

    // Low keystroke-to-time ratio suggests struggle.
    if (
      section.timeSpentMs > 0 &&
      section.keystrokes < section.timeSpentMs / 1000
    ) {
      friction += 15;
    }

    frictionScores.push({
      paragraphId: section.paragraphId || 'unknown',
      text: section.text || '',
      frictionScore: Math.min(friction, 100),
      timeSpentMs: section.timeSpentMs || 0,
      keystrokes: section.keystrokes || 0,
      pasteEvents: section.pasteEvents || 0,
      socraticInteractions: section.socraticInteractions || 0,
      biasFlags: section.biasFlags || 0,
      clicheFlags: section.clicheFlags || 0,
      edits: section.edits || 0
    });
  });

  // Sort by friction descending, return top 10.
  return frictionScores
    .sort((a, b) => b.frictionScore - a.frictionScore)
    .slice(0, 10);
}




// ─────────────────────────────────────────────
// ERROR HELPER
// ─────────────────────────────────────────────

// Returns a user-facing error message instead of raw technical details.
function friendlyError(err) {

  const message = err?.message || 'An unexpected error.';

  // Already user-friendly (from callGemini).
  if (
    message.includes('temporarily busy') ||
    message.includes('temporarily unavailable') ||
    message.includes('authentication error') ||
    message.includes('encountered an error')
  ) {
    return message;
  }

  // Technical errors — show a generic friendly message instead.
  return 'The AI service encountered an error. Please try again.';
}

// ─────────────────────────────────────────────
// STARTUP
// ─────────────────────────────────────────────

if (!GEMINI_API_KEY) {
  console.error(
    '[Uni-Sphere] ERROR: GEMINI_API_KEY is not configured.'
  );
} else {
  console.log('[Uni-Sphere] Gemini API key loaded.');
}

if (!GROQ_API_KEY) {
  console.error(
    '[Uni-Sphere] ERROR: GROQ_API_KEY is not configured. Groq provider unavailable.'
  );
} else {
  console.log('[Uni-Sphere] Groq API key loaded.');
}

// ─────────────────────────────────────────────
// MIDDLEWARE
// ─────────────────────────────────────────────

app.use(cors({

  origin: (origin, callback) => {

    // Allow requests with no origin (mobile apps, etc.) — but require auth.
    if (!origin) return callback(null, true);

    const allowedOrigins = [

      'https://docs.google.com',

      'https://www.notion.so',

      'https://app.notion.com',

      /^chrome-extension:\/\/[a-z]{32}$/

    ];

    const isAllowed = allowedOrigins.some(

      pattern =>

        typeof pattern === 'string'

          ? origin === pattern

          : pattern.test(origin)

    );

    if (isAllowed) {

      return callback(null, true);

    }

    console.warn('[CORS] Blocked origin:', origin);

    return callback(new Error('Not allowed by CORS'));

  },

  credentials: true

}));

app.use(express.json({
  limit: '1mb'
}));

// ─────────────────────────────────────────────
// GEMINI HELPER
// ─────────────────────────────────────────────

async function callGemini({
  systemPrompt,
  userText,
  responseSchema,
  maxOutputTokens = 1000,
  thinkingLevel = 'minimal'
}) {

  if (!GEMINI_API_KEY) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server.'
    );
  }

  const body = {
    systemInstruction: {
      parts: [
        {
          text: systemPrompt
        }
      ]
    },

    contents: [
      {
        role: 'user',
        parts: [
          {
            text: userText
          }
        ]
      }
    ],

    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema,
      maxOutputTokens,

      thinkingConfig: {
        thinkingLevel
      }
    }
  };

  console.log('[Gemini Request] Sending request...');

  const response = await fetch(
    `${GEMINI_URL}?key=${encodeURIComponent(GEMINI_API_KEY)}`,
    {
      method: 'POST',

      headers: {
        'Content-Type': 'application/json'
      },

      body: JSON.stringify(body)
    }
  );

  const responseText = await response.text();

  if (!response.ok) {

    console.error(
      '[Gemini API Error]',
      response.status
    );

    console.error(
      '[Gemini API Error Body]',
      responseText
    );

    // User-friendly error messages for common Gemini API failures.
    let friendlyMessage;

    if (response.status === 429) {
      friendlyMessage =
        'The AI service is temporarily busy. Please try again in a moment.';
    } else if (response.status === 503) {
      friendlyMessage =
        'The AI service is temporarily unavailable. Please try again later.';
    } else if (response.status === 401 || response.status === 403) {
      friendlyMessage = 'AI service authentication error.';
    } else {
      friendlyMessage =
        'The AI service encountered an error. Please try again.';
    }

    throw new Error(friendlyMessage);
  }

  let data;

  try {

    data = JSON.parse(responseText);

  } catch (err) {

    console.error(
      '[Gemini] API returned non-JSON HTTP response.'
    );

    console.error(
      responseText
    );

    throw new Error(
      'Gemini returned an invalid HTTP response.'
    );
  }

  console.log(
    '[Gemini Finish Reason]',
    data?.candidates?.[0]?.finishReason
  );

  const parts =
    data?.candidates?.[0]?.content?.parts || [];

  /*
   * Gemini 3.5 can include thought-related parts.
   * We specifically look for the actual text response.
   */
  const textPart =
    parts.find(
      part =>
        typeof part?.text === 'string' &&
        part.text.trim().length > 0
    );

  const raw =
    textPart?.text?.trim();

  if (!raw) {

    console.error(
      '[Gemini] Empty response.'
    );

    console.error(
      '[Gemini Full Response]',
      JSON.stringify(data, null, 2)
    );

    throw new Error(
      'Gemini returned an empty response.'
    );
  }

  console.log(
    '[Gemini Raw Text]',
    raw
  );

  /*
   * Structured output should already be JSON.
   * This fallback cleanup exists only in case the model
   * unexpectedly adds code fences.
   */
  const cleaned = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {

    const parsed = JSON.parse(cleaned);

    console.log(
      '[Gemini] Structured JSON received.'
    );

    return parsed;

  } catch (err) {

    console.error(
      '[Gemini] JSON parsing failed.'
    );

    console.error(
      '[Gemini Returned]',
      cleaned
    );

    throw new Error(
      'Gemini returned invalid JSON.'
    );
  }
}

// Compute Active Reasoning Index from session telemetry.
function computeActiveReasoningIndex(session) {

  const totalTime =
    session.activeReasoningTimeMs +
    session.passiveInputTimeMs +
    session.socraticDialogueTimeMs +
    session.crosswireSynthesisTimeMs;

  if (totalTime <= 0) return 0;

  const reasoningTime =
    session.activeReasoningTimeMs +
    session.socraticDialogueTimeMs +
    session.crosswireSynthesisTimeMs;

  return Math.round((reasoningTime / totalTime) * 100);
}

// Compute Thinking Composition Breakdown.
function computeThinkingComposition(session) {

  const totalTime =
    session.activeReasoningTimeMs +
    session.passiveInputTimeMs +
    session.socraticDialogueTimeMs +
    session.crosswireSynthesisTimeMs;

  if (totalTime <= 0) {
    return {
      socraticDialogue: 0,
      crosswireSynthesis: 0,
      passiveInput: 0
    };
  }

  return {
    socraticDialogue: Math.round(
      (session.socraticDialogueTimeMs / totalTime) * 100
    ),
    crosswireSynthesis: Math.round(
      (session.crosswireSynthesisTimeMs / totalTime) * 100
    ),
    passiveInput: Math.round(
      (session.passiveInputTimeMs / totalTime) * 100
    )
  };
}

// Compute Document-Level Friction Map.
function computeFrictionMap(session) {

  const frictionScores = [];

  (session.sections || []).forEach(section => {

    let friction = 0;

    // Bias flags increase friction.
    friction += (section.biasFlags || 0) * 20;

    // Cliché flags increase friction.
    friction += (section.clicheFlags || 0) * 15;

    // Multiple edits on a section indicate cognitive resistance.
    friction += Math.min((section.edits || 0) * 5, 30);

    // Low keystroke-to-time ratio suggests struggle.
    if (
      section.timeSpentMs > 0 &&
      section.keystrokes < section.timeSpentMs / 1000
    ) {
      friction += 15;
    }

    frictionScores.push({
      paragraphId: section.paragraphId || 'unknown',
      text: section.text || '',
      frictionScore: Math.min(friction, 100),
      timeSpentMs: section.timeSpentMs || 0,
      keystrokes: section.keystrokes || 0,
      pasteEvents: section.pasteEvents || 0,
      socraticInteractions: section.socraticInteractions || 0,
      biasFlags: section.biasFlags || 0,
      clicheFlags: section.clicheFlags || 0,
      edits: section.edits || 0
    });
  });

  // Sort by friction descending, return top 10.
  return frictionScores
    .sort((a, b) => b.frictionScore - a.frictionScore)
    .slice(0, 10);
}

// ─────────────────────────────────────────────
// ROUTE 1: CLICHES
// ─────────────────────────────────────────────

app.post('/api/cliches', async (req, res) => {

  try {

    const { text } = req.body;

    console.log('------ CLICHE REQUEST ------');
    console.log('Length:', text?.length);
    console.log('----------------------------');

    if (
      !text ||
      typeof text !== 'string' ||
      text.trim().length < 20
    ) {

      return res.json({
        cliches_found: []
      });
    }

    const systemPrompt = `
You are Uni-Sphere's Anti-Echo Chamber.

Analyse the user's writing for:

- common clichés
- generic phrases
- conventional thinking
- groupthink language
- unquestioned assumptions

Only flag phrases that actually appear in the user's text.

For every flagged phrase, copy the phrase exactly.

Return structured JSON matching the provided schema.

Do not invent phrases.
Do not rewrite the user's text.
Do not flag ordinary factual statements.
Keep challenge_tooltip short and useful.
`.trim();

    const responseSchema = {
      type: 'object',
      properties: {
        cliches_found: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              exact_string: {
                type: 'string'
              },
              challenge_tooltip: {
                type: 'string'
              }
            },
            required: [
              'exact_string',
              'challenge_tooltip'
            ]
          }
        }
      },
      required: [
        'cliches_found'
      ]
    };

    const result = await aiGateway.generate(
      'cliches',
      text,
      { responseSchema }
    );

    if (
      !result ||
      !Array.isArray(result.cliches_found)
    ) {

      return res.json({
        cliches_found: []
      });
    }

    return res.json(result);

  } catch (err) {

    console.error(
      '[/api/cliches]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err),
      cliches_found: []
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 2: BIAS
// ─────────────────────────────────────────────

app.post('/api/bias', async (req, res) => {

  try {

    const { text } = req.body;

    console.log('------ BIAS REQUEST ------');
    console.log('Length:', text?.length);
    console.log('--------------------------');

    const fallback = {
      metrics: {
        White: 17,
        Red: 17,
        Black: 16,
        Yellow: 17,
        Green: 17,
        Blue: 16
      },
      critical_imbalance_flag: false,
      neglected_perspective_advice: ''
    };

    if (
      !text ||
      typeof text !== 'string' ||
      text.trim().length < 30
    ) {

      return res.json(fallback);
    }

    const systemPrompt = `
You are Uni-Sphere's Bias Breaker.

Analyse the user's writing using Edward de Bono's Six Thinking Hats.

White:
Facts, evidence, information and missing information.

Red:
Emotions, intuition, feelings and reactions.

Black:
Risks, weaknesses, limitations and potential problems.

Yellow:
Benefits, opportunities, value and positive possibilities.

Green:
Alternatives, creativity, new ideas and unconventional possibilities.

Blue:
Structure, process, control and strategic overview.

Determine how strongly each perspective is represented in the actual text.

The six percentages MUST sum to exactly 100.

Return structured JSON matching the provided schema.

critical_imbalance_flag should be true when one or more perspectives are substantially neglected.

neglected_perspective_advice should briefly explain the most neglected perspective and what the writer should consider.

Do not invent information.
`.trim();

    const responseSchema = {
      type: 'object',
      properties: {

        metrics: {
          type: 'object',
          properties: {
            White: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            Red: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            Black: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            Yellow: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            Green: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            Blue: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            }
          },
          required: [
            'White',
            'Red',
            'Black',
            'Yellow',
            'Green',
            'Blue'
          ]
        },

        critical_imbalance_flag: {
          type: 'boolean'
        },

        neglected_perspective_advice: {
          type: 'string'
        }
      },

      required: [
        'metrics',
        'critical_imbalance_flag',
        'neglected_perspective_advice'
      ]
    };

    const result = await aiGateway.generate(
      'bias',
      text,
      { responseSchema }
    );

    const requiredHats = [
      'White',
      'Red',
      'Black',
      'Yellow',
      'Green',
      'Blue'
    ];

    const values =
      requiredHats.map(
        hat => Number(result?.metrics?.[hat])
      );

    const validValues =
      values.every(
        value =>
          Number.isInteger(value) &&
          value >= 0 &&
          value <= 100
      );

    const total =
      values.reduce(
        (sum, value) => sum + value,
        0
      );

    if (
      !validValues ||
      total !== 100
    ) {

      throw new Error(
        'Gemini returned invalid bias percentages.'
      );
    }

    console.log(
      '[BIAS RESULT]',
      result
    );

    return res.json(result);

  } catch (err) {

    console.error(
      '[/api/bias]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 3: CROSSWIRE
// ─────────────────────────────────────────────

app.post('/api/crosswire', async (req, res) => {

  try {

    const {
      text,
      domain
    } = req.body;

    if (
      !text ||
      typeof text !== 'string'
    ) {

      return res.status(400).json({
        error: 'Text required'
      });
    }

    if (
      !domain ||
      typeof domain !== 'string'
    ) {

      return res.status(400).json({
        error: 'Domain required'
      });
    }

    const safeDomain =
      domain.trim().slice(0, 100);

    const systemPrompt = `
You are Uni-Sphere's Crosswire Engine.

Take the user's problem and reduce it to its functional root.

Then find a relevant real-world analogy from the ${safeDomain} domain.

Explain how the mechanism behind that analogy could inspire a solution.

Return structured JSON matching the provided schema.

Keep the answer concise.
Do not invent fake scientific facts.
`.trim();

    const responseSchema = {
      type: 'object',
      properties: {

        functional_root: {
          type: 'string'
        },

        analogue_title: {
          type: 'string'
        },

        analogue_description: {
          type: 'string'
        },

        actionable_insight: {
          type: 'string'
        }
      },

      required: [
        'functional_root',
        'analogue_title',
        'analogue_description',
        'actionable_insight'
      ]
    };

    const result = await aiGateway.generate(
      'crosswire',
      text,
      { responseSchema, domain: safeDomain }
    );

    return res.json(result);

  } catch (err) {

    console.error(
      '[/api/crosswire]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 4: HEAT MAP
// ─────────────────────────────────────────────

app.post(
  '/api/heatmap',
  authenticateHeatmap,
  rateLimiter,
  async (req, res) => {

  try {

    const {
      anchorTopic,
      tabs
    } = req.body;

    if (
      !anchorTopic ||
      typeof anchorTopic !== 'string'
    ) {

      return res.json({
        domain_coverage: {},
        blind_spot: null
      });
    }

    if (
      !Array.isArray(tabs) ||
      tabs.length === 0
    ) {

      return res.json({
        domain_coverage: {},
        blind_spot: null
      });
    }

    const tabSummary =
      tabs
        .slice(0, 30)
        .map(tab => {

          if (
            tab &&
            typeof tab.title === 'string'
          ) {
            return tab.title;
          }

          return '';
        })
        .filter(Boolean)
        .join('\n');

    if (!tabSummary) {

      return res.json({
        domain_coverage: {},
        blind_spot: null
      });
    }

    const systemPrompt = `
You are Uni-Sphere's Cognitive Heat Map research analyser.

Given an anchor research topic and browser tab titles:

1. Categorise relevant tabs into research domains.
2. Score relative coverage from 0 to 100.
3. Identify the most under-researched domain.

Use these domains:

tech
science
business
culture
policy

Return structured JSON matching the provided schema.

Only use the available tab titles as evidence.
Do not invent research that is not represented by the tabs.
`.trim();

    const responseSchema = {
      type: 'object',
      properties: {

        domain_coverage: {
          type: 'object',
          properties: {
            tech: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            science: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            business: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            culture: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            policy: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            }
          },
          required: [
            'tech',
            'science',
            'business',
            'culture',
            'policy'
          ]
        },

        blind_spot: {
          type: 'string'
        }
      },

      required: [
        'domain_coverage',
        'blind_spot'
      ]
    };

    const userContent =
      `Anchor Topic: ${anchorTopic.trim()}\n\n` +
      `Open Tabs:\n${tabSummary}`;

    const result = await aiGateway.generate(
      'heatmap',
      userContent,
      { responseSchema }
    );

    return res.json(result);

  } catch (err) {

    console.error(
      '[/api/heatmap]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 5: MICRO-LEARNING
// ─────────────────────────────────────────────

app.post('/api/microlearning', async (req, res) => {

  try {

    const {
      blindSpot
    } = req.body;

    if (
      !blindSpot ||
      typeof blindSpot !== 'string'
    ) {

      return res.json({
        summary: ''
      });
    }

    const systemPrompt = `
You are Uni-Sphere's Micro-Learning Engine.

Write a concise 3-4 sentence educational insight about the requested domain.

The insight should be:

- thought-provoking
- accurate
- actionable
- educational

Return structured JSON matching the provided schema.

Do not use markdown.
`.trim();

    const responseSchema = {
      type: 'object',
      properties: {
        summary: {
          type: 'string'
        }
      },
      required: [
        'summary'
      ]
    };

    const result = await aiGateway.generate(
      'microlearning',
      `Domain: ${blindSpot.trim()}`,
      { responseSchema }
    );

    if (
      !result ||
      typeof result.summary !== 'string'
    ) {

      return res.json({
        summary: ''
      });
    }

    return res.json(result);

  } catch (err) {

    console.error(
      '[/api/microlearning]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 6: HEATMAP SESSION START
// ─────────────────────────────────────────────

app.post(
  '/api/heatmap/session/start',
  authenticateHeatmap,
  rateLimiter,
  async (req, res) => {

  try {

    const {
      documentUrl,
      documentTitle,
      userId
    } = req.body;

    // Validate documentUrl if provided.
    if (documentUrl && !isValidUrl(documentUrl)) {

      return res.status(400).json({
        error: 'Invalid documentUrl.'
      });

    }

    const sessionId =
      `hm_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

    const session = {

      sessionId,
      documentUrl: documentUrl || '',
      documentTitle: documentTitle || '',
      userId: userId || null,
      startTime: Date.now(),
      endTime: null,
      sections: [],
      activeReasoningTimeMs: 0,
      passiveInputTimeMs: 0,
      socraticDialogueTimeMs: 0,
      crosswireSynthesisTimeMs: 0,
      totalKeystrokes: 0,
      totalPasteEvents: 0,
      totalSocraticInteractions: 0,
      status: 'active'
    };

    heatmapSessions[sessionId] = session;

    // Persist immediately on session creation.
    saveHeatmapStore(heatmapSessions);

    console.log(
      '[/api/heatmap/session/start]',
      { sessionId, documentTitle }
    );

    return res.json({
      sessionId,
      status: 'active',
      startTime: session.startTime
    });

  } catch (err) {

    console.error(
      '[/api/heatmap/session/start]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 7: HEATMAP SESSION UPDATE
// ─────────────────────────────────────────────

app.post(
  '/api/heatmap/session/update',
  authenticateHeatmap,
  rateLimiter,
  async (req, res) => {

  try {

    const {
      sessionId,
      section,
      timeDeltaMs,
      category
    } = req.body;

    if (!sessionId) {

      return res.status(400).json({
        error: 'sessionId required'
      });
    }

    const session = heatmapSessions[sessionId];

    if (!session) {

      return res.status(404).json({
        error: 'Session not found.'
      });
    }

    // Update section-level telemetry.
    if (section) {

      let existingSection = session.sections.find(
        s => s.paragraphId === section.paragraphId
      );

      if (!existingSection) {

        existingSection = {
          paragraphId: section.paragraphId || 'unknown',
          text: section.text || '',
          timeSpentMs: 0,
          keystrokes: 0,
          pasteEvents: 0,
          socraticInteractions: 0,
          biasFlags: 0,
          clicheFlags: 0,
          edits: 0
        };

        session.sections.push(existingSection);
      }

      if (section.timeSpentMs !== undefined) {
        existingSection.timeSpentMs += section.timeSpentMs;
      }

      if (section.keystrokes !== undefined) {
        existingSection.keystrokes += section.keystrokes;
        session.totalKeystrokes += section.keystrokes;
      }

      if (section.pasteEvents !== undefined) {
        existingSection.pasteEvents += section.pasteEvents;
        session.totalPasteEvents += section.pasteEvents;
      }

      if (section.socraticInteractions !== undefined) {
        existingSection.socraticInteractions += section.socraticInteractions;
        session.totalSocraticInteractions += section.socraticInteractions;
      }

      if (section.biasFlags !== undefined) {
        existingSection.biasFlags += section.biasFlags;
      }

      if (section.clicheFlags !== undefined) {
        existingSection.clicheFlags += section.clicheFlags;
      }

      if (section.edits !== undefined) {
        existingSection.edits += section.edits;
      }
    }

    // Update category-level time totals.
    if (timeDeltaMs && category) {

      switch (category) {

        case 'activeReasoning':
          session.activeReasoningTimeMs += timeDeltaMs;
          break;

        case 'passiveInput':
          session.passiveInputTimeMs += timeDeltaMs;
          break;

        case 'socraticDialogue':
          session.socraticDialogueTimeMs += timeDeltaMs;
          break;

        case 'crosswireSynthesis':
          session.crosswireSynthesisTimeMs += timeDeltaMs;
          break;

        default:
          break;
      }
    }

    console.log(
      '[/api/heatmap/session/update]',
      { sessionId, hasSection: !!section, timeDeltaMs, category }
    );

    // Persist immediately on update.
    saveHeatmapStore(heatmapSessions);

    return res.json({
      sessionId,
      status: 'updated',
      timestamp: Date.now()
    });

  } catch (err) {

    console.error(
      '[/api/heatmap/session/update]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 8: HEATMAP SESSION END
// ─────────────────────────────────────────────

app.post(
  '/api/heatmap/session/end',
  authenticateHeatmap,
  rateLimiter,
  async (req, res) => {

  try {

    const { sessionId } = req.body;

    if (!sessionId) {

      return res.status(400).json({
        error: 'sessionId required'
      });
    }

    const session = heatmapSessions[sessionId];

    if (!session) {

      return res.status(404).json({
        error: 'Session not found.'
      });
    }

    session.endTime = Date.now();
    session.status = 'completed';

    const activeReasoningIndex = computeActiveReasoningIndex(session);
    const thinkingComposition = computeThinkingComposition(session);
    const frictionMap = computeFrictionMap(session);

    const result = {

      sessionId,
      documentUrl: session.documentUrl,
      documentTitle: session.documentTitle,
      userId: session.userId,
      startTime: session.startTime,
      endTime: session.endTime,
      durationMs: session.endTime - session.startTime,
      activeReasoningIndex,
      thinkingComposition,
      frictionMap,
      totalKeystrokes: session.totalKeystrokes,
      totalPasteEvents: session.totalPasteEvents,
      totalSocraticInteractions: session.totalSocraticInteractions,
      sections: session.sections,
      status: 'completed'
    };

    // Persist completed session.
    saveHeatmapStore(heatmapSessions);

    console.log(
      '[/api/heatmap/session/end]',
      {
        sessionId,
        activeReasoningIndex,
        thinkingComposition,
        frictionCount: frictionMap.length
      }
    );

    return res.json(result);

  } catch (err) {

    console.error(
      '[/api/heatmap/session/end]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 9: GET HEATMAP SESSION
// ─────────────────────────────────────────────

app.get(
  '/api/heatmap/session/:sessionId',
  authenticateHeatmap,
  rateLimiter,
  async (req, res) => {

  try {

    const { sessionId } = req.params;

    const session = heatmapSessions[sessionId];

    if (!session) {

      return res.status(404).json({
        error: 'Session not found.'
      });
    }

    return res.json(session);

  } catch (err) {

    console.error(
      '[/api/heatmap/session/:sessionId]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 10: HEATMAP AGGREGATE (EDUCATOR VIEW)
// ─────────────────────────────────────────────

app.get(
  '/api/heatmap/aggregate',
  authenticateHeatmap,
  rateLimiter,
  async (req, res) => {

  try {

    const sessions = Array.from(heatmapSessions.values());

    if (sessions.length === 0) {

      return res.json({
        totalSessions: 0,
        averageActiveReasoningIndex: 0,
        averageThinkingComposition: {
          socraticDialogue: 0,
          crosswireSynthesis: 0,
          passiveInput: 0
        },
        commonBlindSpots: [],
        sessions: []
      });
    }

    const completedSessions = sessions.filter(
      s => s.status === 'completed'
    );

    const avgActiveReasoningIndex =
      completedSessions.reduce(
        (sum, s) => sum + computeActiveReasoningIndex(s),
        0
      ) / completedSessions.length;

    const avgComposition = {

      socraticDialogue: Math.round(
        completedSessions.reduce(
          (sum, s) => sum + computeThinkingComposition(s).socraticDialogue,
          0
        ) / completedSessions.length
      ),

      crosswireSynthesis: Math.round(
        completedSessions.reduce(
          (sum, s) => sum + computeThinkingComposition(s).crosswireSynthesis,
          0
        ) / completedSessions.length
      ),

      passiveInput: Math.round(
        completedSessions.reduce(
          (sum, s) => sum + computeThinkingComposition(s).passiveInput,
          0
        ) / completedSessions.length
      )
    };

    // Collect common friction themes.
    const allFriction = completedSessions.flatMap(s =>
      computeFrictionMap(s).map(f => f.text)
    );

    const commonBlindSpots = [
      ...new Set(allFriction)
    ].slice(0, 5);

    return res.json({

      totalSessions: sessions.length,
      completedSessions: completedSessions.length,
      averageActiveReasoningIndex: Math.round(avgActiveReasoningIndex),
      averageThinkingComposition: avgComposition,
      commonBlindSpots,
      sessions: completedSessions.map(s => ({

        sessionId: s.sessionId,
        documentTitle: s.documentTitle,
        startTime: s.startTime,
        endTime: s.endTime,
        activeReasoningIndex: computeActiveReasoningIndex(s),
        thinkingComposition: computeThinkingComposition(s),
        frictionCount: computeFrictionMap(s).length
      }))
    });

  } catch (err) {

    console.error(
      '[/api/heatmap/aggregate]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 11: RATE LIMIT STATUS
// ─────────────────────────────────────────────

app.get('/api/rate-limit-status', authenticateHeatmap, rateLimiter, async (req, res) => {

  try {

    const now = Date.now();
    const remaining = rateLimitUntil > now ? Math.ceil((rateLimitUntil - now) / 1000) : 0;

    return res.json({
      rateLimited: remaining > 0,
      retryAfterSeconds: remaining,
      queuedRequests: rateLimitQueue.length
    });

  } catch (err) {

    console.error(
      '[/api/rate-limit-status]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 12: AI STATUS (Provider Health)
// ─────────────────────────────────────────────

app.get('/api/ai/status', authenticateHeatmap, rateLimiter, async (req, res) => {

  try {

    const providerStatuses = aiGateway.getProviderStatuses();
    const queueLength = aiGateway.getQueueLength();

    return res.json({
      providers: providerStatuses,
      queueLength,
      availableProviders: Object.entries(providerStatuses)
        .filter(([, status]) => status.healthy)
        .map(([name]) => name),
      timestamp: Date.now()
    });

  } catch (err) {

    console.error(
      '[/api/ai/status]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// TEST: GEMINI
// ─────────────────────────────────────────────

app.get('/test-gemini', async (req, res) => {

  try {

    const systemPrompt = `
You are a JSON API test.

Return a JSON object containing exactly one property:

message

The value of message must be:

hello

Do not return markdown.
Do not return code fences.
`.trim();

    const responseSchema = {
      type: 'object',
      properties: {
        message: {
          type: 'string'
        }
      },
      required: [
        'message'
      ]
    };

    const result = await callGemini({
      systemPrompt,
      userText: 'Return the required JSON object.',
      responseSchema,
      maxOutputTokens: 100,
      thinkingLevel: 'minimal'
    });

    return res.json(result);

  } catch (err) {

    console.error(
      '[/test-gemini]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// TEST: BIAS
// ─────────────────────────────────────────────

app.get('/test-bias', async (req, res) => {

  try {

    const systemPrompt = `
Analyse this statement using Edward de Bono's Six Thinking Hats:

"We struggle to keep users engaged."

Return the six perspective percentages.

The six percentages must sum to exactly 100.

Return structured JSON matching the provided schema.
`.trim();

    const responseSchema = {
      type: 'object',
      properties: {

        metrics: {
          type: 'object',
          properties: {
            White: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            Red: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            Black: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            Yellow: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            Green: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            },
            Blue: {
              type: 'integer',
              minimum: 0,
              maximum: 100
            }
          },
          required: [
            'White',
            'Red',
            'Black',
            'Yellow',
            'Green',
            'Blue'
          ]
        },

        critical_imbalance_flag: {
          type: 'boolean'
        },

        neglected_perspective_advice: {
          type: 'string'
        }
      },

      required: [
        'metrics',
        'critical_imbalance_flag',
        'neglected_perspective_advice'
      ]
    };

    const result = await callGemini({
      systemPrompt,
      userText: 'Analyse the statement now.',
      responseSchema,
      maxOutputTokens: 500,
      thinkingLevel: 'minimal'
    });

    const values = [
      result.metrics.White,
      result.metrics.Red,
      result.metrics.Black,
      result.metrics.Yellow,
      result.metrics.Green,
      result.metrics.Blue
    ].map(Number);

    const total =
      values.reduce(
        (sum, value) => sum + value,
        0
      );

    if (total !== 100) {

      throw new Error(
        `Invalid bias total: ${total}`
      );
    }

    return res.json(result);

  } catch (err) {

    console.error(
      '[/test-bias]',
      err.message
    );

    return res.status(500).json({
      error: friendlyError(err)
    });
  }
});

// ─────────────────────────────────────────────
// HEALTH CHECK
// ─────────────────────────────────────────────

app.get('/health', (req, res) => {

  return res.json({
    status: 'Uni-Sphere online',
    ai: GEMINI_API_KEY
      ? `Google ${GEMINI_MODEL}`
      : 'Google Gemini NOT configured',
    port: PORT
  });
});

// ─────────────────────────────────────────────
// 404
// ─────────────────────────────────────────────

app.use((req, res) => {

  return res.status(404).json({
    error: 'Uni-Sphere endpoint not found.'
  });
});

// ─────────────────────────────────────────────
// GLOBAL ERROR HANDLER
// ─────────────────────────────────────────────

app.use((err, req, res, next) => {

  console.error(
    '[Uni-Sphere Server Error]',
    err
  );

  return res.status(500).json({
    error: 'Internal server error.'
  });
});

// ─────────────────────────────────────────────
// START
// ─────────────────────────────────────────────

app.listen(
  PORT,
  '0.0.0.0',
  () => {

    console.log('');
    console.log('🌐 Uni-Sphere Backend');
    console.log(`✓ Server running on port ${PORT}`);
    console.log(`✓ Gemini model: ${GEMINI_MODEL}`);
    console.log(`✓ Groq model: ${process.env.GROQ_API_KEY ? 'configured' : 'NOT configured'}`);
    console.log('✓ Multi-Provider AI Gateway enabled');
    console.log('✓ Structured JSON output enabled');
    console.log('✓ /api/cliches');
    console.log('✓ /api/bias');
    console.log('✓ /api/crosswire');
    console.log('✓ /api/heatmap');
    console.log('✓ /api/heatmap/session/start');
    console.log('✓ /api/heatmap/session/update');
    console.log('✓ /api/heatmap/session/end');
    console.log('✓ /api/heatmap/session/:sessionId');
    console.log('✓ /api/heatmap/aggregate');
    console.log('✓ /api/microlearning');
    console.log('✓ /api/ai/status');
    console.log('✓ /api/rate-limit-status');
    console.log('✓ /test-gemini');
    console.log('✓ /test-bias');
    console.log('✓ /health');
    console.log('');
  }
);