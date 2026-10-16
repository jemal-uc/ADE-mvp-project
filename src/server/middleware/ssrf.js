/**
 * SSRF & Malicious Endpoint Protection Module
 * Guards against Server-Side Request Forgery, cloud metadata exfiltration, and unsafe protocols.
 */

const { URL } = require('url');
const net = require('net');

class SSRError extends Error {
  constructor(message, code = 'SSRF_VIOLATION') {
    super(`SECURITY VIOLATION: ${message}`);
    this.name = 'SSRError';
    this.code = code;
  }
}

// Blocked Cloud Metadata IPs and Hostnames
const BLOCKED_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata',
  'instance-data',
  '100.100.100.200' // Alibaba cloud metadata
]);

// Authorized default domains for major providers
const OFFICIAL_PROVIDER_DOMAINS = {
  openai: ['api.openai.com'],
  gemini: ['generativelanguage.googleapis.com'],
  anthropic: ['api.anthropic.com']
};

/**
 * Validates a provider endpoint URL for security safety.
 * @param {string} endpointUrl The URL to validate
 * @param {string} providerType 'openai' | 'gemini' | 'anthropic' | 'openai-compatible' | 'local'
 * @param {boolean} [allowLocal=false] Whether loopback endpoints (127.0.0.1/localhost) are explicitly allowed
 * @returns {string} Normalized canonical URL
 */
function validateEndpointUrl(endpointUrl, providerType, allowLocal = false) {
  if (!endpointUrl || typeof endpointUrl !== 'string') {
    throw new SSRError('Endpoint URL must be a non-empty string.', 'INVALID_URL');
  }

  let parsed;
  try {
    parsed = new URL(endpointUrl.trim());
  } catch (err) {
    throw new SSRError(`Malformed URL "${endpointUrl}": ${err.message}`, 'MALFORMED_URL');
  }

  // 1. Protocol validation: ONLY http: and https:
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SSRError(`Unsupported protocol "${parsed.protocol}". Only HTTP and HTTPS are permitted.`, 'DISALLOWED_PROTOCOL');
  }

  const hostname = parsed.hostname.toLowerCase();

  // 2. Reject credentials in URL (e.g. https://user:pass@evil.com)
  if (parsed.username || parsed.password) {
    throw new SSRError('URLs containing embedded credentials (user:pass) are prohibited.', 'EMBEDDED_CREDENTIALS');
  }

  // 3. Reject Cloud Metadata Services
  if (BLOCKED_HOSTS.has(hostname) || hostname.startsWith('169.254.')) {
    throw new SSRError(`Access to cloud metadata endpoint "${hostname}" is strictly blocked.`, 'METADATA_ENDPOINT_BLOCKED');
  }

  // 4. Local loopback check (127.0.0.1, localhost)
  const isLoopback =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname.startsWith('127.');

  const isLocalProvider = providerType === 'local' || providerType === 'openai-compatible';

  if (isLoopback) {
    if (!isLocalProvider && !allowLocal) {
      throw new SSRError(
        `Loopback endpoint "${hostname}" is only permitted for local or openai-compatible provider types.`,
        'LOOPBACK_NOT_PERMITTED'
      );
    }
  }

  // 5. Official provider domains check
  if (providerType && OFFICIAL_PROVIDER_DOMAINS[providerType]) {
    const allowedDomains = OFFICIAL_PROVIDER_DOMAINS[providerType];
    const matchesOfficial = allowedDomains.some(
      (dom) => hostname === dom || hostname.endsWith(`.${dom}`)
    );

    // If not pointing to official domain and not an explicit custom endpoint, require https
    if (!matchesOfficial && !isLoopback) {
      if (parsed.protocol !== 'https:') {
        throw new SSRError(
          `Non-official endpoint for provider type "${providerType}" must use HTTPS encryption.`,
          'HTTPS_REQUIRED'
        );
      }
    }
  }

  // 6. Private IP space check for public providers
  if (!isLoopback && net.isIP(hostname)) {
    const isPrivate = isPrivateIp(hostname);

    if (isPrivate && !allowLocal) {
      throw new SSRError(`Targeting private network address "${hostname}" is restricted.`, 'PRIVATE_NETWORK_BLOCKED');
    }
  }

  return parsed.toString();
}

function isPrivateIp(ip) {
  if (!net.isIP(ip)) return false;
  return (
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    (ip.startsWith('172.') && parseInt(ip.split('.')[1], 10) >= 16 && parseInt(ip.split('.')[1], 10) <= 31)
  );
}

function validateProviderUrl(endpointUrl, providerType) {
  const allowLocal = (providerType === 'local' || providerType === 'openai-compatible');
  return validateEndpointUrl(endpointUrl, providerType, allowLocal);
}

module.exports = {
  validateEndpointUrl,
  validateProviderUrl,
  isPrivateIp,
  SSRError,
  OFFICIAL_PROVIDER_DOMAINS
};
