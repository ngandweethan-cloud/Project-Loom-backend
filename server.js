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
require('dotenv').config();

const app = express();

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

const GEMINI_MODEL = 'gemini-3.5-flash';

const GEMINI_URL =
  `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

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

// ─────────────────────────────────────────────
// MIDDLEWARE
// ─────────────────────────────────────────────

app.use(cors({
  origin: '*'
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

    throw new Error(
      `Gemini API request failed with status ${response.status}.`
    );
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

    const result = await callGemini({
      systemPrompt,
      userText: text,
      responseSchema,
      maxOutputTokens: 800,
      thinkingLevel: 'minimal'
    });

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
      error: err.message,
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

    const result = await callGemini({
      systemPrompt,
      userText: text,
      responseSchema,
      maxOutputTokens: 800,
      thinkingLevel: 'minimal'
    });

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
      error: err.message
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

    const result = await callGemini({
      systemPrompt,
      userText: text,
      responseSchema,
      maxOutputTokens: 800,
      thinkingLevel: 'low'
    });

    return res.json(result);

  } catch (err) {

    console.error(
      '[/api/crosswire]',
      err.message
    );

    return res.status(500).json({
      error: err.message
    });
  }
});

// ─────────────────────────────────────────────
// ROUTE 4: HEAT MAP
// ─────────────────────────────────────────────

app.post('/api/heatmap', async (req, res) => {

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

    const result = await callGemini({
      systemPrompt,
      userText: userContent,
      responseSchema,
      maxOutputTokens: 500,
      thinkingLevel: 'minimal'
    });

    return res.json(result);

  } catch (err) {

    console.error(
      '[/api/heatmap]',
      err.message
    );

    return res.status(500).json({
      error: err.message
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

    const result = await callGemini({
      systemPrompt,
      userText: `Domain: ${blindSpot.trim()}`,
      responseSchema,
      maxOutputTokens: 400,
      thinkingLevel: 'minimal'
    });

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
      error: err.message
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
      error: err.message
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
      error: err.message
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
    console.log('✓ Structured JSON output enabled');
    console.log('✓ /api/cliches');
    console.log('✓ /api/bias');
    console.log('✓ /api/crosswire');
    console.log('✓ /api/heatmap');
    console.log('✓ /api/microlearning');
    console.log('✓ /test-gemini');
    console.log('✓ /test-bias');
    console.log('✓ /health');
    console.log('');
  }
);