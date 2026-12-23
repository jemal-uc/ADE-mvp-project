/**
 * ADE Headquarters Mutation Authorization & CSRF Protection Middleware (Phase 6B.1.3)
 *
 * Implements server-side authentication, operator token verification, same-origin/CSRF
 * validation, and role enforcement for state-changing capability mutation endpoints.
 */

import * as crypto from 'node:crypto';
import type * as http from 'node:http';

export interface MutationAuthOptions {
  authEnabled?: boolean;
  authUser?: string;
  authPassword?: string;
  operatorToken?: string;
  serverHost?: string;
}

export interface MutationAuthResult {
  authorized: boolean;
  status?: number;
  error?: string;
  operatorIdentity?: string;
}

function safeEquals(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function isLocalHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

/**
 * Checks if a request comes from an allowed origin (same-origin / loopback).
 * Rejects cross-site request forgery (CSRF) attempts from foreign origins.
 */
export function isAllowedOrigin(req: http.IncomingMessage, serverHost = '127.0.0.1'): boolean {
  // Check Sec-Fetch-Site if provided by modern browsers
  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite === 'cross-site') {
    return false;
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      const isLoopback =
        parsedOrigin.hostname === '127.0.0.1' ||
        parsedOrigin.hostname === 'localhost' ||
        parsedOrigin.hostname === serverHost;
      if (!isLoopback) return false;
    } catch {
      return false;
    }
  }

  const referer = req.headers.referer;
  if (referer) {
    try {
      const parsedReferer = new URL(referer);
      const isLoopback =
        parsedReferer.hostname === '127.0.0.1' ||
        parsedReferer.hostname === 'localhost' ||
        parsedReferer.hostname === serverHost;
      if (!isLoopback) return false;
    } catch {
      return false;
    }
  }

  return true;
}

/**
 * Verifies HTTP Basic Authentication.
 */
export function isBasicAuthorized(
  req: http.IncomingMessage,
  expectedUser: string,
  expectedPassword: string,
): boolean {
  const header = req.headers.authorization;
  if (!header?.startsWith('Basic ')) return false;

  let decoded: string;
  try {
    decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf-8');
  } catch {
    return false;
  }

  const separator = decoded.indexOf(':');
  if (separator === -1) return false;

  const user = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);
  return safeEquals(user, expectedUser) && safeEquals(password, expectedPassword);
}

/**
 * Verifies authorization for capability mutations.
 * Enforces:
 * 1. Basic Auth check when AUTH_ENABLED is true (HTTP 401 if missing/invalid).
 * 2. CSRF / Same-Origin validation (HTTP 403 if cross-origin).
 * 3. Operator Token check when OPERATOR_TOKEN is configured (HTTP 401 if missing, HTTP 403 if invalid).
 * 4. Local loopback / operator identity binding in local developer mode.
 */
export function verifyMutationAuthorization(
  req: http.IncomingMessage,
  options: MutationAuthOptions = {},
): MutationAuthResult {
  const authUser =
    options.authUser ??
    process.env.AGENT_OFFICE_AUTH_USER ??
    process.env.PIXEL_AGENTS_AUTH_USER ??
    'agent-office';
  const authPassword =
    options.authPassword ??
    process.env.AGENT_OFFICE_AUTH_PASSWORD ??
    process.env.PIXEL_AGENTS_AUTH_PASSWORD ??
    '';
  const authEnabled = options.authEnabled ?? authPassword.length > 0;
  const operatorToken =
    options.operatorToken ??
    process.env.AGENT_OFFICE_OPERATOR_TOKEN ??
    process.env.PIXEL_AGENTS_OPERATOR_TOKEN ??
    '';
  const serverHost =
    options.serverHost ??
    process.env.AGENT_OFFICE_HOST ??
    process.env.PIXEL_AGENTS_HOST ??
    '127.0.0.1';

  // 1. Global Basic Authentication guard
  if (authEnabled && !isBasicAuthorized(req, authUser, authPassword)) {
    return { authorized: false, status: 401, error: 'Authentication required' };
  }

  // 2. Enforce CSRF / Same-Origin protection on all state-changing mutations
  if (!isAllowedOrigin(req, serverHost)) {
    return { authorized: false, status: 403, error: 'Forbidden: Cross-origin mutation rejected' };
  }

  // 3. If explicit operator token is configured, enforce Bearer or X-Operator-Token
  if (operatorToken.length > 0) {
    const authHeader = req.headers.authorization;
    const operatorTokenHeader = req.headers['x-operator-token'] as string | undefined;
    let providedToken = '';

    if (authHeader?.startsWith('Bearer ')) {
      providedToken = authHeader.slice('Bearer '.length).trim();
    } else if (operatorTokenHeader) {
      providedToken = operatorTokenHeader.trim();
    }

    if (!providedToken) {
      return { authorized: false, status: 401, error: 'Operator authorization token required' };
    }

    if (!safeEquals(providedToken, operatorToken)) {
      return { authorized: false, status: 403, error: 'Forbidden: Invalid operator authorization token' };
    }

    const operatorIdentity = (req.headers['x-operator-identity'] as string) || 'authorized-operator';
    return { authorized: true, operatorIdentity };
  }

  // 4. In default local loopback mode (without explicit operator token),
  // verify request is from local loopback and extract operator identity
  const clientIp = req.socket.remoteAddress || '';
  const isLocalClient =
    clientIp === '127.0.0.1' ||
    clientIp === '::1' ||
    clientIp === '::ffff:127.0.0.1' ||
    clientIp === '';

  if (!isLocalClient && !isLocalHost(serverHost)) {
    return { authorized: false, status: 403, error: 'Forbidden: Mutations restricted to local operator' };
  }

  const operatorIdentity = (req.headers['x-operator-identity'] as string) || 'local-operator';
  return { authorized: true, operatorIdentity };
}
