// ========================================
// Groq AI Provider
// Primary provider for Uni-Sphere AI Gateway
// ========================================

const { AIProvider, PROVIDER_STATUS } = require('./ai-provider');

class GroqProvider extends AIProvider {

  constructor(apiKey, model = 'llama-3.3-70b-versatile') {

    super(
      'groq',
      apiKey,
      model,
      'https://api.groq.com/openai/v1/chat/completions'
    );

  }

  async generateStructured(systemPrompt, userText, responseSchema) {

    const startTime = Date.now();

    const body = {
      model: this.model,
      messages: [
        {
          role: 'system',
          content: systemPrompt
        },
        {
          role: 'user',
          content: userText
        }
      ],
      temperature: 0.3,
      max_tokens: 1000,
      response_format: {
        type: 'json_object',
        ...(responseSchema && { schema: responseSchema })
      }
    };

    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`
      },
      body: JSON.stringify(body)
    });

    const responseTimeMs = Date.now() - startTime;

    if (!response.ok) {

      const errorText = await response.text().catch(() => '');
      let errorMessage = `Groq API request failed with status ${response.status}.`;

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

    const data = await response.json();

    // Groq returns content in choices[0].message.content
    const content = data.choices?.[0]?.message?.content;

    if (!content) {

      const error = new Error('Groq returned an empty response.');
      this.recordFailure(error, 200);
      throw error;

    }

    // Clean potential markdown code fences.
    const cleaned = content
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (err) {

      const error = new Error('Groq returned invalid JSON.');
      this.recordFailure(error, 200);
      throw error;

    }

    this.recordSuccess(responseTimeMs);
    return parsed;

  }

}

module.exports = GroqProvider;
