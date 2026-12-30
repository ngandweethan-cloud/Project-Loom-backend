// ========================================
// Gemini AI Provider
// Secondary provider for Uni-Sphere AI Gateway
// ========================================

const { AIProvider, PROVIDER_STATUS } = require('./ai-provider');

class GeminiProvider extends AIProvider {

  constructor(apiKey, model = 'gemini-3.5-flash') {

    super(
      'gemini',
      apiKey,
      model,
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
    );

  }

  async generateStructured(systemPrompt, userText, responseSchema) {

    const startTime = Date.now();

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
        maxOutputTokens: 1000,

        thinkingConfig: {
          thinkingLevel: 'minimal'
        }
      }
    };

    const response = await fetch(
      `${this.endpoint}?key=${encodeURIComponent(this.apiKey)}`,
      {
        method: 'POST',

        headers: {
          'Content-Type': 'application/json'
        },

        body: JSON.stringify(body)
      }
    );

    const responseTimeMs = Date.now() - startTime;

    if (!response.ok) {

      const errorText = await response.text().catch(() => '');
      let errorMessage = `Gemini API request failed with status ${response.status}.`;

      try {
        const errorBody = JSON.parse(errorText);
        errorMessage = errorBody.error?.message || errorMessage;
      } catch {
        // Use default message.
      }

      const error = new Error(errorMessage);
      this.recordFailure(error, response.status);
      throw error;

    }

    const responseText = await response.text();

    if (!responseText) {

      const error = new Error('Gemini returned an empty response.');
      this.recordFailure(error, 200);
      throw error;

    }

    let data;
    try {
      data = JSON.parse(responseText);
    } catch (err) {

      const error = new Error('Gemini returned invalid JSON.');
      this.recordFailure(error, 200);
      throw error;

    }

    const parts =
      data?.candidates?.[0]?.content?.parts || [];

    const textPart =
      parts.find(
        part =>
          typeof part?.text === 'string' &&
          part.text.trim().length > 0
      );

    const raw = textPart?.text?.trim();

    if (!raw) {

      const error = new Error('Gemini returned an empty response.');
      this.recordFailure(error, 200);
      throw error;

    }

    const cleaned = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (err) {

      const error = new Error('Gemini returned invalid JSON.');
      this.recordFailure(error, 200);
      throw error;

    }

    this.recordSuccess(responseTimeMs);
    return parsed;

  }

}

module.exports = GeminiProvider;
