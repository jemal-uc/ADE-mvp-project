/**
 * SSRF & Malicious Endpoint Protection Module
 * Guards against Server-Side Request Forgery, cloud metadata exfiltration, and unsafe protocols.
 * Normalized hostname checks handle IPv4-mapped IPv6, decimal/octal/hex IP notations, and link-local ranges.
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

// Blocked Cloud Metadata IPs, Hostnames, and Special Domains
const BLOCKED_HOSTS = new Set([
  '169.254.169.254',          // AWS, Azure, GCP metadata
  '169.254.169.253',          // AWS DNS / metadata
  'metadata.google.internal', // GCP metadata
  'metadata',
  'instance-data',
  '100.100.100.200',          // Alibaba Cloud metadata
  '192.0.0.192',              // Oracle Cloud metadata
  'kubernetes.default.svc',   // K8s internal API
  'kubernetes.default',
  'fd00:ec2::254',            // AWS IPv6 metadata
  '[fd00:ec2::254]'
]);

// Authorized default domains for major providers
const OFFICIAL_PROVIDER_DOMAINS = {
  openai: ['api.openai.com'],
  gemini: ['generativelanguage.googleapis.com'],
  anthropic: ['api.anthropic.com']
};

/**
 * Normalizes IPv4-mapped IPv6 hex notations (e.g. "[::ffff:a9fe:a9fe]" -> "169.254.169.254").
 */
function normalizeHostname(hostname) {
  let h = (hostname || '').toLowerCase().trim();
  const stripped = h.replace(/^\[|\]$/g, '');

  const mappedMatch = stripped.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (mappedMatch) {
    const p1 = parseInt(mappedMatch[1], 16);
    const p2 = parseInt(mappedMatch[2], 16);
    return `${(p1 >> 8) & 0xff}.${p1 & 0xff}.${(p2 >> 8) & 0xff}.${p2 & 0xff}`;
  }

  return stripped;
}

/**
 * Checks if an address is link-local (169.254.0.0/16 or fe80::/10 or cloud metadata).
 */
function isLinkLocal(ip) {
  if (!ip) return false;
  if (ip.startsWith('169.254.')) return true;
  if (ip.startsWith('fe80:') || ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
    return true;
  }
  if (ip === 'fd00:ec2::254') return true;
  return false;
}

/**
 * Checks if an address represents local loopback.
 */
function isLoopback(hostname) {
  const h = normalizeHostname(hostname);
  if (h === 'localhost') return true;
  if (h === '127.0.0.1' || h.startsWith('127.')) return true;
  if (h === '::1') return true;
  if (h === '0.0.0.0' || h === '::' || h === '0') return true;
  return false;
}

/**
 * Checks if an IP is within private RFC-1918 / CGNAT / documentation ranges.
 */
function isPrivateIp(ip) {
  const norm = normalizeHostname(ip);
  if (!net.isIP(norm)) return false;

  // 10.0.0.0/8
  if (norm.startsWith('10.')) return true;

  // 192.168.0.0/16
  if (norm.startsWith('192.168.')) return true;

  // 172.16.0.0/12
  if (norm.startsWith('172.')) {
    const second = parseInt(norm.split('.')[1], 10);
    if (second >= 16 && second <= 31) return true;
  }

  // 100.64.0.0/10 (Shared address space / CGNAT)
  if (norm.startsWith('100.')) {
    const second = parseInt(norm.split('.')[1], 10);
    if (second >= 64 && second <= 127) return true;
  }

  // Test / documentation ranges (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24)
  if (norm.startsWith('192.0.2.') || norm.startsWith('198.51.100.') || norm.startsWith('203.0.113.')) {
    return true;
  }

  return false;
}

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

  const rawHostname = parsed.hostname.toLowerCase();
  const normalizedHost = normalizeHostname(rawHostname);

  // 2. Reject credentials in URL (e.g. https://user:pass@evil.com)
  if (parsed.username || parsed.password) {
    throw new SSRError('URLs containing embedded credentials (user:pass) are prohibited.', 'EMBEDDED_CREDENTIALS');
  }

  // 3. Reject Cloud Metadata Services & Link-Local IPs
  if (
    BLOCKED_HOSTS.has(rawHostname) ||
    BLOCKED_HOSTS.has(normalizedHost) ||
    isLinkLocal(rawHostname) ||
    isLinkLocal(normalizedHost)
  ) {
    throw new SSRError(`Access to cloud metadata endpoint "${rawHostname}" is strictly blocked.`, 'METADATA_ENDPOINT_BLOCKED');
  }

  // 4. Local loopback check (127.0.0.1, localhost, ::1, 0.0.0.0)
  const isLoopbackTarget = isLoopback(rawHostname) || isLoopback(normalizedHost);
  const isLocalProvider = providerType === 'local' || providerType === 'openai-compatible';

  if (isLoopbackTarget) {
    if (!isLocalProvider && !allowLocal) {
      throw new SSRError(
        `Loopback endpoint "${rawHostname}" is only permitted for local or openai-compatible provider types.`,
        'LOOPBACK_NOT_PERMITTED'
      );
    }
  }

  // 5. Official provider domains check
  if (providerType && OFFICIAL_PROVIDER_DOMAINS[providerType]) {
    const allowedDomains = OFFICIAL_PROVIDER_DOMAINS[providerType];
    const matchesOfficial = allowedDomains.some(
      (dom) => normalizedHost === dom || normalizedHost.endsWith(`.${dom}`)
    );

    // If not pointing to official domain and not an explicit custom endpoint, require https
    if (!matchesOfficial && !isLoopbackTarget) {
      if (parsed.protocol !== 'https:') {
        throw new SSRError(
          `Non-official endpoint for provider type "${providerType}" must use HTTPS encryption.`,
          'HTTPS_REQUIRED'
        );
      }
    }
  }

  // 6. Private IP space check for public providers
  if (!isLoopbackTarget && net.isIP(normalizedHost)) {
    const isPrivate = isPrivateIp(normalizedHost);
    if (isPrivate && !allowLocal) {
      throw new SSRError(`Targeting private network address "${rawHostname}" is restricted.`, 'PRIVATE_NETWORK_BLOCKED');
    }
  }

  return parsed.toString();
}

function validateProviderUrl(endpointUrl, providerType) {
  const allowLocal = (providerType === 'local' || providerType === 'openai-compatible');
  return validateEndpointUrl(endpointUrl, providerType, allowLocal);
}

module.exports = {
  validateEndpointUrl,
  validateProviderUrl,
  normalizeHostname,
  isLinkLocal,
  isLoopback,
  isPrivateIp,
  SSRError,
  BLOCKED_HOSTS,
  OFFICIAL_PROVIDER_DOMAINS
};
