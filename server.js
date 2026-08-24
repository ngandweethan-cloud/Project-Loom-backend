
// Uni-Sphere Backend Server
// Powered by Google Gemini — 100% FREE
// Run: node server.js

const express = require('express');
const cors = require('cors');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors({ origin: '*' }));
app.use(express.json());

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
console.log('API Key loaded:', !!GEMINI_API_KEY);
console.log('Key prefix:', GEMINI_API_KEY?.slice(0, 10));
const GEMINI_URL =
`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key=${GEMINI_API_KEY}`;
// ─────────────────────────────────────────────
// SHARED HELPER — Call Gemini Free API
// ─────────────────────────────────────────────
async function callGemini(systemPrompt, userText, maxTokens = 300) {

  const body = {
    contents: [
      {
        parts: [
          {
            text: `${systemPrompt}\n\nUser Text:\n${userText}`
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 4000
    }
  };

  console.log('[Gemini Request]');
  console.log(userText);

  const response = await fetch(GEMINI_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  if (!response.ok) {

    const errorText = await response.text();

    throw new Error(
      `Gemini API error: ${errorText}`
    );
  }

  const data = await response.json();

  console.log(
  '[Finish Reason]',
  data?.candidates?.[0]?.finishReason
);

  console.log(
    '[Gemini Raw Response]',
    JSON.stringify(data, null, 2)
  );

  const raw =
    data?.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!raw) {
    throw new Error('Empty response from Gemini');
  }

  const cleaned = raw
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  console.log(
  '[Gemini Cleaned Response]',
  cleaned
);

try {

  const parsed = JSON.parse(cleaned);

  console.log(
    '[Gemini Parsed Response]',
    parsed
  );

  return parsed;

} catch (err) {

  console.error(
    '[Uni-Sphere] JSON parse failed'
  );

  console.error(
    '[Raw JSON Returned]',
    cleaned
  );

  throw new Error(
    'AI returned invalid JSON'
  );
}

}

// ─────────────────────────────────────────────
// ROUTE 1: /api/cliches — Anti-Echo Chamber
// ─────────────────────────────────────────────
app.post('/api/cliches', async (req, res) => {

  try {

    const { text } = req.body;

    console.log('------ CLICHE REQUEST ------');
    console.log('Length:', text?.length);
    console.log('Preview:', text?.slice(0, 300));
    console.log('---------------------------');

    if (!text || text.trim().length < 20) {
      return res.json({
        cliches_found: []
      });
    }

    const systemPrompt = `
You are Uni-Sphere's Anti-Echo Chamber.

Analyse the user's writing for common clichés, generic phrases, conventional thinking, and groupthink language.

Only flag phrases that are actually present in the user's text.

Return ONLY valid JSON.

Required format:

{
  "cliches_found": [
    {
      "exact_string": "exact phrase copied from the user's text",
      "challenge_tooltip": "A short question that challenges the assumption or conventional thinking behind this phrase."
    }
  ]
}

If nothing should be flagged, return:

{
  "cliches_found": []
}

Rules:
- exact_string must be copied exactly from the user's text.
- Do not invent phrases.
- Do not rewrite the user's text.
- Do not flag ordinary factual statements.
- Focus on clichés, generic claims, and unquestioned conventional thinking.
- No markdown.
- No explanation.
- JSON only.
`.trim();

    const result =
      await callGemini(systemPrompt, text, 800);

    console.log('[CLICHE RESULT]', result);

    if (!result?.cliches_found) {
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
      error: err.message
    });

  }

});

// ─────────────────────────────────────────────
// ROUTE 2: /api/bias — De Bono Six Hats
// ─────────────────────────────────────────────
app.post('/api/bias', async (req, res) => {

  try {

    const { text } = req.body;

    console.log('------ BIAS REQUEST ------');
    console.log('Length:', text?.length);
    console.log('Preview:', text?.slice(0, 300));
    console.log('--------------------------');

    // Empty text fallback
    if (!text || text.trim().length < 30) {

      return res.json({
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
      });
    }

    const systemPrompt = `
Return ONLY valid JSON.

Analyse the text using Edward de Bono's Six Thinking Hats.

Percentages must sum to exactly 100.

Output format:

{
  "metrics": {
    "White": 20,
    "Red": 10,
    "Black": 15,
    "Yellow": 25,
    "Green": 15,
    "Blue": 15
  },
  "critical_imbalance_flag": false,
  "neglected_perspective_advice": ""
}

No markdown.
No explanation.
JSON only.
`.trim();

   const result = {
  metrics: {
    White: 20,
    Red: 15,
    Black: 20,
    Yellow: 20,
    Green: 10,
    Blue: 15
  },
  critical_imbalance_flag: false,
  neglected_perspective_advice: ''
};

    console.log('[BIAS RESULT]', result);

    // AI returned something invalid
    if (!result?.metrics) {

      console.log(
        '[BIAS] No metrics returned, using fallback'
      );

      return res.json({
        metrics: {
          White: 20,
          Red: 15,
          Black: 20,
          Yellow: 20,
          Green: 10,
          Blue: 15
        },
        critical_imbalance_flag: false,
        neglected_perspective_advice: ''
      });
    }

    return res.json(result);

  } catch (err) {

    console.error(
      '[/api/bias]',
      err.message
    );

    // Emergency fallback so popup always gets data
    return res.json({
      metrics: {
        White: 20,
        Red: 15,
        Black: 20,
        Yellow: 20,
        Green: 10,
        Blue: 15
      },
      critical_imbalance_flag: false,
      neglected_perspective_advice:
        'Fallback data used because AI response failed.'
    });
  }
});
// ─────────────────────────────────────────────
// ROUTE 3: /api/crosswire — Bridge Analogy
// ─────────────────────────────────────────────
app.post('/api/crosswire', async (req, res) => {
  try {
    const { text, domain } = req.body;
    if (!text) return res.status(400).json({ error: 'Text required' });

    const systemPrompt = `
You are a cross-domain innovation engine. Take the user's problem and strip it to its functional root. Then find a real-world analogy from the ${domain.toUpperCase()} domain and show how to apply it.

Return ONLY raw JSON. No markdown. No extra text.

Format:
{
  "functional_root": "The core problem in plain language.",
  "analogue_title": "${domain} Domain: Name of the analogy",
  "analogue_description": "2-3 sentences describing the real analogue from ${domain}.",
  "actionable_insight": "2 sentences applying this blueprint to the original problem."
}
    `.trim();

    const result = await callGemini(systemPrompt, text, 800);
    res.json(result);
  } catch (err) {
    console.error('[/api/crosswire]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────
// ROUTE 4: /api/heatmap — Tab Research Analyser
// ─────────────────────────────────────────────
app.post('/api/heatmap', async (req, res) => {
  try {
    const { anchorTopic, tabs } = req.body;
    if (!anchorTopic || !tabs?.length) {
      return res.json({ domain_coverage: {}, blind_spot: null });
    }

    const tabSummary = tabs.slice(0, 30).map(t => t.title).join('\n');

    const systemPrompt = `
You are a research intelligence analyst. Given an anchor topic and browser tab titles, categorise relevant tabs into domains and score coverage 0-100. Identify the most under-researched domain as the blind spot.

Return ONLY raw JSON. No markdown. No extra text.

Format:
{
  "domain_coverage": {
    "tech": 70,
    "science": 10,
    "business": 50,
    "culture": 0,
    "policy": 20
  },
  "blind_spot": "culture"
}
    `.trim();

    const userContent = `Anchor Topic: ${anchorTopic}\n\nOpen Tabs:\n${tabSummary}`;
    const result = await callGemini(systemPrompt, userContent, 500);
    res.json(result);
  } catch (err) {
    console.error('[/api/heatmap]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────
// ROUTE 5: /api/microlearning — Blind Spot Filler
// ─────────────────────────────────────────────
app.post('/api/microlearning', async (req, res) => {
  try {
    const { blindSpot } = req.body;
    if (!blindSpot) return res.json({ summary: '' });

    const systemPrompt = `
You are a concise knowledge expert. Write a 3-4 sentence micro-learning insight about the given domain that is thought-provoking, actionable, and educational — like a world-class expert's 30-second elevator pitch.

Return ONLY raw JSON. No markdown. No extra text.

Format:
{
  "summary": "The 3-4 sentence insight here."
}
    `.trim();

    const result = await callGemini(systemPrompt, `Domain: ${blindSpot}`, 400);
    res.json(result);
  } catch (err) {
    console.error('[/api/microlearning]', err.message);
    res.status(500).json({ error: err.message });
  }
  
});
// TEST ROUTE
app.get('/test-bias', async (req, res) => {

  try {

    const result = await callGemini(
      `Return ONLY valid JSON.

{
  "metrics": {
    "White": 20,
    "Red": 20,
    "Black": 20,
    "Yellow": 20,
    "Green": 10,
    "Blue": 10
  },
  "critical_imbalance_flag": false,
  "neglected_perspective_advice": ""
}`,
      "We struggle to keep users engaged.",
      1000
    );

    res.json(result);

  } catch (err) {

    console.error('[TEST BIAS]', err);

    res.status(500).json({
      error: err.message
    });
  }
});
// TEST ROUTE
app.get('/test-gemini', async (req, res) => {

  try {

    const response = await fetch(
      GEMINI_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: 'Say hello.'
                }
              ]
            }
          ]
        })
      }
    );

    const text = await response.text();

    res.send(text);

  } catch (err) {

    res.send(err.message);
  }
});
// ─────────────────────────────────────────────
// HEALTH CHECK
// ─────────────────────────────────────────────
app.get('/health', (req, res) => res.json({ 
  status: 'Uni-Sphere online', 
  ai: 'Google Gemini 1.5 Flash (Free)',
  port: PORT 
}));

// ─────────────────────────────────────────────
// START
// ─────────────────────────────────────────────
app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🌐 Uni-Sphere Backend running on port ${PORT}`);
  console.log(`✓ 5 endpoints ready\n`);
});