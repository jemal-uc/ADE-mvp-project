/**
 * Provider API Client Module
 * Handles safe authorized connection testing, chat completion, and error normalization.
 * Enforces SSRF protection, secret confidentiality, and timeout boundaries.
 */

const { getSecret } = require('../vault');
const { validateProviderUrl } = require('../server/middleware/ssrf');

class ProviderClientError extends Error {
  constructor(message, statusCode = null, details = null) {
    super(message);
    this.name = 'ProviderClientError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

/**
 * Normalizes and sanitizes error messages by scrubbing sensitive tokens/keys.
 */
function sanitizeErrorMessage(msg) {
  if (!msg || typeof msg !== 'string') return 'Unknown provider error';
  return msg
    .replace(/(?:key|token|auth|bearer|secret|apikey|api_key|password)=[^\s&]+/gi, '$1=[REDACTED]')
    .replace(/Bearer\s+[a-zA-Z0-9_\-\.]+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[a-zA-Z0-9_\-]{16,}/gi, 'sk-[REDACTED]')
    .replace(/key=[a-zA-Z0-9_\-]+/gi, 'key=[REDACTED]');
}

/**
 * Resolves the effective API key for a provider from the local encrypted vault.
 */
function resolveApiKey(provider, explicitKey = null) {
  if (explicitKey) return explicitKey;
  if (!provider) return null;
  if (provider.cred_ref) {
    try {
      return getSecret(provider.cred_ref);
    } catch (err) {
      throw new ProviderClientError(`Failed to retrieve provider credentials: ${err.message}`);
    }
  }
  return null;
}

/**
 * Resolves and validates the base URL for a provider.
 */
function resolveBaseUrl(provider) {
  const type = provider.provider_type || provider.type || 'openai';
  let url = (provider.base_url || '').trim();

  if (!url) {
    switch (type) {
      case 'openai':
        url = 'https://api.openai.com/v1';
        break;
      case 'gemini':
        url = 'https://generativelanguage.googleapis.com/v1beta';
        break;
      case 'anthropic':
        url = 'https://api.anthropic.com/v1';
        break;
      case 'local':
        url = 'http://127.0.0.1:11434/v1';
        break;
      default:
        throw new ProviderClientError(`Base URL is required for provider type "${type}".`);
    }
  }

  // Enforce SSRF validation
  validateProviderUrl(url, type);

  // Normalize: remove trailing slash
  return url.replace(/\/+$/, '');
}

/**
 * Performs a lightweight connection test for a provider.
 * Returns { success: boolean, latencyMs: number, message: string, details?: any }
 */
async function testConnection(provider, explicitKey = null) {
  const type = provider.provider_type || provider.type || 'openai';
  const startTime = Date.now();

  if (type === 'cli') {
    const { execSync } = require('child_process');
    const { CODEX_EXE, AGY_EXE } = require('../config');
    try {
      const exe = provider.id === 'prov_codex_cli' ? CODEX_EXE : AGY_EXE;
      const stdout = execSync(`"${exe}" --version`, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
      return {
        success: true,
        latencyMs: Date.now() - startTime,
        message: `CLI executable validated: ${stdout.trim().split('\n')[0]}`
      };
    } catch (err) {
      return {
        success: false,
        latencyMs: Date.now() - startTime,
        message: `CLI binary unavailable or failed check: ${sanitizeErrorMessage(err.message)}`
      };
    }
  }

  const baseUrl = resolveBaseUrl(provider);
  const apiKey = resolveApiKey(provider, explicitKey);

  if (!apiKey && type !== 'local') {
    return {
      success: false,
      latencyMs: 0,
      message: `API Key required for provider type "${type}".`
    };
  }

  try {
    let targetUrl = baseUrl;
    const headers = {
      'Accept': 'application/json',
      'User-Agent': 'ade-orchestrator/1.0.0'
    };

    if (type === 'openai' || type === 'openai-compatible' || type === 'local') {
      targetUrl = `${baseUrl}/models`;
      if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }
    } else if (type === 'gemini') {
      targetUrl = `${baseUrl}/models?key=${apiKey}`;
    } else if (type === 'anthropic') {
      targetUrl = `${baseUrl}/models`;
      headers['x-api-key'] = apiKey;
      headers['anthropic-version'] = '2023-06-01';
    }

    const res = await fetch(targetUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(10000),
      redirect: 'error'
    });

    const latencyMs = Date.now() - startTime;

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        success: false,
        latencyMs,
        statusCode: res.status,
        message: `Provider returned HTTP ${res.status}: ${sanitizeErrorMessage(text.slice(0, 200))}`
      };
    }

    return {
      success: true,
      latencyMs,
      statusCode: res.status,
      message: `Connection successful (${latencyMs}ms).`
    };
  } catch (err) {
    return {
      success: false,
      latencyMs: Date.now() - startTime,
      message: `Connection test failed: ${sanitizeErrorMessage(err.message)}`
    };
  }
}

/**
 * Unified completion execution for API-based providers (OpenAI, Gemini, Anthropic, Local).
 */
async function completeChat({ provider, modelId, systemPrompt, userPrompt, temperature = 0.2, maxTokens = 2000, explicitKey = null }) {
  const type = provider.provider_type || provider.type || 'openai';
  const baseUrl = resolveBaseUrl(provider);
  const apiKey = resolveApiKey(provider, explicitKey);

  if (!apiKey && type !== 'local') {
    throw new ProviderClientError(`API key is required for provider type "${type}".`);
  }

  const startTime = Date.now();

  try {
    if (type === 'openai' || type === 'openai-compatible' || type === 'local') {
      const headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      };
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: modelId,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ],
          temperature,
          max_tokens: maxTokens
        }),
        signal: AbortSignal.timeout(45000),
        redirect: 'error'
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new ProviderClientError(`API returned ${res.status}: ${sanitizeErrorMessage(text.slice(0, 300))}`, res.status);
      }

      const data = await res.json();
      const content = data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content
        : '';
      return {
        content,
        raw: data,
        durationMs: Date.now() - startTime
      };
    } else if (type === 'gemini') {
      const cleanModel = modelId.replace(/^models\//, '');
      const targetUrl = `${baseUrl}/models/${cleanModel}:generateContent?key=${apiKey}`;

      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: `${systemPrompt}\n\nTask:\n${userPrompt}` }]
            }
          ],
          generationConfig: {
            temperature,
            maxOutputTokens: maxTokens
          }
        }),
        signal: AbortSignal.timeout(45000),
        redirect: 'error'
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new ProviderClientError(`Gemini API returned ${res.status}: ${sanitizeErrorMessage(text.slice(0, 300))}`, res.status);
      }

      const data = await res.json();
      let content = '';
      if (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) {
        content = data.candidates[0].content.parts.map(p => p.text).join('\n');
      }
      return {
        content,
        raw: data,
        durationMs: Date.now() - startTime
      };
    } else if (type === 'anthropic') {
      const res = await fetch(`${baseUrl}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: modelId,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
          max_tokens: maxTokens,
          temperature
        }),
        signal: AbortSignal.timeout(45000),
        redirect: 'error'
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new ProviderClientError(`Anthropic API returned ${res.status}: ${sanitizeErrorMessage(text.slice(0, 300))}`, res.status);
      }

      const data = await res.json();
      const content = data.content && data.content[0] ? data.content[0].text : '';
      return {
        content,
        raw: data,
        durationMs: Date.now() - startTime
      };
    } else {
      throw new ProviderClientError(`Unsupported provider type for API completion: "${type}".`);
    }
  } catch (err) {
    if (err instanceof ProviderClientError) throw err;
    throw new ProviderClientError(`Completion request failed: ${sanitizeErrorMessage(err.message)}`);
  }
}

module.exports = {
  ProviderClientError,
  testConnection,
  completeChat,
  resolveBaseUrl,
  resolveApiKey,
  sanitizeErrorMessage
};
