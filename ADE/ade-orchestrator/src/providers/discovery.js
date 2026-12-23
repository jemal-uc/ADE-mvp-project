/**
 * Dynamic Model Discovery Module
 * Discovers and caches available models for API providers and CLI tools.
 * Supports OpenAI, Gemini, Anthropic, Local (Ollama/LM Studio), and CLI tools (agy, codex).
 */

const { execSync } = require('child_process');
const { resolveBaseUrl, resolveApiKey, sanitizeErrorMessage, ProviderClientError } = require('./client');
const { upsertModel, listModels } = require('../db');
const { AGY_EXE } = require('../config');

/**
 * Discovers models from Antigravity CLI via `agy.exe models`.
 */
function discoverAgyCliModels() {
  try {
    const stdout = execSync(`"${AGY_EXE}" models`, {
      encoding: 'utf8',
      timeout: 10000,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const models = [];
    const lines = stdout.split(/\r?\n/);
    for (const line of lines) {
      const match = line.match(/^[\s*\-•]+\s*([a-zA-Z0-9_\-\.]+)(?:\s*\((.*?)\))?/);
      if (match) {
        const modelId = match[1].trim();
        const extra = match[2] ? ` (${match[2].trim()})` : '';
        if (modelId && !modelId.toLowerCase().includes('available') && !modelId.toLowerCase().includes('models:')) {
          models.push({
            model_id: modelId,
            display_name: `${modelId}${extra}`,
            capabilities: JSON.stringify(['coding', 'analysis', 'review']),
            context_window: 1048576,
            is_active: 1
          });
        }
      }
    }

    if (models.length > 0) return models;
  } catch (err) {
    // If command fails, use known fallback models
  }

  return [
    { model_id: 'gemini-3.8-flash-high', display_name: 'gemini-3.8-flash-high (default)', capabilities: JSON.stringify(['coding', 'analysis', 'review']), context_window: 1048576, is_active: 1 },
    { model_id: 'gemini-3.8-flash-medium', display_name: 'gemini-3.8-flash-medium', capabilities: JSON.stringify(['coding', 'analysis', 'review']), context_window: 1048576, is_active: 1 },
    { model_id: 'gemini-3.8-flash-low', display_name: 'gemini-3.8-flash-low', capabilities: JSON.stringify(['coding', 'analysis', 'review']), context_window: 1048576, is_active: 1 },
    { model_id: 'claude-sonnet-4-6', display_name: 'claude-sonnet-4-6', capabilities: JSON.stringify(['coding', 'analysis', 'review']), context_window: 200000, is_active: 1 },
    { model_id: 'gpt-oss-120b-medium', display_name: 'gpt-oss-120b-medium', capabilities: JSON.stringify(['coding', 'analysis', 'review']), context_window: 128000, is_active: 1 }
  ];
}

/**
 * Discovers models from Codex CLI.
 */
function discoverCodexCliModels() {
  return [
    { model_id: 'o3-mini', display_name: 'OpenAI o3-mini (Default Orchestrator)', capabilities: JSON.stringify(['planning', 'analysis', 'review']), context_window: 200000, is_active: 1 },
    { model_id: 'gpt-4o', display_name: 'OpenAI GPT-4o (Omni)', capabilities: JSON.stringify(['planning', 'analysis', 'review']), context_window: 128000, is_active: 1 },
    { model_id: 'gpt-4o-mini', display_name: 'OpenAI GPT-4o Mini', capabilities: JSON.stringify(['planning', 'analysis', 'review']), context_window: 128000, is_active: 1 },
    { model_id: 'o1', display_name: 'OpenAI o1 Reasoning', capabilities: JSON.stringify(['planning', 'analysis', 'review']), context_window: 200000, is_active: 1 }
  ];
}

/**
 * Discovers live models from a provider and caches them in the SQLite database.
 */
async function discoverModels(provider, explicitKey = null) {
  const type = provider.provider_type || provider.type || 'openai';
  const providerId = provider.id;

  let discoveredList = [];

  try {
    if (type === 'cli') {
      if (providerId.includes('agy') || provider.name.toLowerCase().includes('antigravity')) {
        discoveredList = discoverAgyCliModels();
      } else {
        discoveredList = discoverCodexCliModels();
      }
    } else if (type === 'openai' || type === 'openai-compatible' || type === 'local') {
      const baseUrl = resolveBaseUrl(provider);
      const apiKey = resolveApiKey(provider, explicitKey);
      const headers = { 'Accept': 'application/json' };
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

      const res = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(15000),
        redirect: 'error'
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new ProviderClientError(`Discovery request returned HTTP ${res.status}: ${sanitizeErrorMessage(text.slice(0, 200))}`, res.status);
      }

      const body = await res.json();
      const rawList = Array.isArray(body) ? body : (body.data || []);

      discoveredList = rawList
        .filter(m => {
          const id = m.id || m.name;
          if (!id) return false;
          // Filter out obvious embedding or audio-only models if from OpenAI
          if (type === 'openai') {
            return !id.includes('embedding') && !id.includes('tts') && !id.includes('whisper') && !id.includes('dall-e');
          }
          return true;
        })
        .map(m => {
          const id = m.id || m.name;
          return {
            model_id: id,
            display_name: m.display_name || id,
            capabilities: JSON.stringify(['planning', 'analysis', 'review']),
            context_window: m.context_window || 128000,
            is_active: 1
          };
        });
    } else if (type === 'gemini') {
      const baseUrl = resolveBaseUrl(provider);
      const apiKey = resolveApiKey(provider, explicitKey);
      if (!apiKey) throw new ProviderClientError('Gemini API key is required for model discovery.');

      const res = await fetch(`${baseUrl}/models?key=${apiKey}`, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal: AbortSignal.timeout(15000),
        redirect: 'error'
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new ProviderClientError(`Gemini model discovery failed: ${sanitizeErrorMessage(text.slice(0, 200))}`, res.status);
      }

      const body = await res.json();
      const rawList = body.models || [];

      discoveredList = rawList
        .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map(m => {
          const cleanId = (m.name || '').replace(/^models\//, '');
          return {
            model_id: cleanId,
            display_name: m.displayName || cleanId,
            capabilities: JSON.stringify(['planning', 'analysis', 'review']),
            context_window: m.inputTokenLimit || 1048576,
            is_active: 1
          };
        });
    } else if (type === 'anthropic') {
      const baseUrl = resolveBaseUrl(provider);
      const apiKey = resolveApiKey(provider, explicitKey);
      if (!apiKey) throw new ProviderClientError('Anthropic API key is required for model discovery.');

      const res = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers: {
          'Accept': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        signal: AbortSignal.timeout(15000),
        redirect: 'error'
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new ProviderClientError(`Anthropic model discovery failed: ${sanitizeErrorMessage(text.slice(0, 200))}`, res.status);
      }

      const body = await res.json();
      const rawList = body.data || [];

      discoveredList = rawList.map(m => ({
        model_id: m.id,
        display_name: m.display_name || m.id,
        capabilities: JSON.stringify(['planning', 'analysis', 'review']),
        context_window: 200000,
        is_active: 1
      }));
    }

    // Persist discovered models into SQLite cache
    for (const model of discoveredList) {
      upsertModel(providerId, model);
    }

    return listModels(providerId);

  } catch (err) {
    // If live discovery failed, check for cached models in SQLite
    const cached = listModels(providerId);
    if (cached && cached.length > 0) {
      return cached;
    }
    throw err;
  }
}

module.exports = {
  discoverModels,
  discoverAgyCliModels,
  discoverCodexCliModels
};
