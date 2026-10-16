/**
 * Secure Local Secret Vault with Windows DPAPI Key Protection
 * AES-256-GCM encrypted local secret store for API keys and provider tokens.
 * Persists opaque credential references in SQLite while keeping raw secrets protected.
 * On Windows, the master key is bound to the current OS user session via DPAPI.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const VAULT_DIR = path.resolve(__dirname, '..', 'data');
const KEY_FILE = path.join(VAULT_DIR, 'vault.key');
const DPAPI_KEY_FILE = path.join(VAULT_DIR, 'vault.key.dpapi');
const VAULT_FILE = path.join(VAULT_DIR, 'vault.enc');
const DPAPI_HELPER = path.join(__dirname, 'dpapi_helper.ps1');

class VaultIntegrityError extends Error {
  constructor(message) {
    super(`VAULT INTEGRITY ERROR: ${message}`);
    this.name = 'VaultIntegrityError';
  }
}

let cachedKey = null;

/**
 * Windows DPAPI encryption helper using PowerShell ProtectedData (CurrentUser scope).
 * Uses stdin stream pipeline to avoid command line argument exposure.
 */
function dpapiProtect(buffer) {
  if (process.platform !== 'win32') return buffer;
  const b64 = buffer.toString('base64');
  const out = execFileSync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-File', DPAPI_HELPER,
    'protect'
  ], {
    input: b64,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000
  });
  return Buffer.from(out.trim(), 'base64');
}

/**
 * Windows DPAPI decryption helper using PowerShell ProtectedData (CurrentUser scope).
 */
function dpapiUnprotect(encryptedBuffer) {
  if (process.platform !== 'win32') return encryptedBuffer;
  const b64 = encryptedBuffer.toString('base64');
  const out = execFileSync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-File', DPAPI_HELPER,
    'unprotect'
  ], {
    input: b64,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000
  });
  return Buffer.from(out.trim(), 'base64');
}

function getOrCreateMasterKey() {
  if (cachedKey) return cachedKey;

  if (!fs.existsSync(VAULT_DIR)) {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
  }

  // 1. Check for Windows DPAPI-protected key envelope
  if (process.platform === 'win32' && fs.existsSync(DPAPI_KEY_FILE)) {
    try {
      const protectedBytes = fs.readFileSync(DPAPI_KEY_FILE);
      const decrypted = dpapiUnprotect(protectedBytes);
      if (decrypted && decrypted.length === 32) {
        cachedKey = decrypted;
        return cachedKey;
      }
    } catch (err) {
      // If DPAPI unprotect failed (e.g. wrong user profile), throw integrity error
      throw new VaultIntegrityError(`Failed to decrypt DPAPI-protected master key: ${err.message}`);
    }
  }

  // 2. Check for legacy/plaintext key file and migrate if on Windows
  if (fs.existsSync(KEY_FILE)) {
    try {
      const savedKey = fs.readFileSync(KEY_FILE);
      if (savedKey.length === 32) {
        if (process.platform === 'win32') {
          // Transparent migration to DPAPI
          try {
            const protectedBytes = dpapiProtect(savedKey);
            fs.writeFileSync(DPAPI_KEY_FILE, protectedBytes);
            // Safely overwrite and remove legacy plaintext key
            fs.writeFileSync(KEY_FILE, crypto.randomBytes(32));
            fs.unlinkSync(KEY_FILE);
          } catch {}
        }
        cachedKey = savedKey;
        return cachedKey;
      }
    } catch {}
  }

  // 3. Generate a brand new 32-byte master key
  const newKey = crypto.randomBytes(32);
  if (process.platform === 'win32') {
    try {
      const protectedBytes = dpapiProtect(newKey);
      fs.writeFileSync(DPAPI_KEY_FILE, protectedBytes);
      cachedKey = newKey;
      return cachedKey;
    } catch (err) {
      // Fallback to POSIX file permissions if DPAPI execution is restricted
      try {
        fs.writeFileSync(KEY_FILE, newKey, { mode: 0o600 });
      } catch {
        fs.writeFileSync(KEY_FILE, newKey);
      }
      cachedKey = newKey;
      return cachedKey;
    }
  } else {
    try {
      fs.writeFileSync(KEY_FILE, newKey, { mode: 0o600 });
    } catch {
      fs.writeFileSync(KEY_FILE, newKey);
    }
    cachedKey = newKey;
    return cachedKey;
  }
}

/**
 * Reads and decrypts the vault store.
 * @param {object} [options]
 * @param {boolean} [options.allowCorrupt=false]
 * @returns {object}
 */
function readVault(options = {}) {
  if (!fs.existsSync(VAULT_FILE)) {
    return {};
  }

  const raw = fs.readFileSync(VAULT_FILE);
  if (raw.length < 28) {
    if (options.allowCorrupt) return {};
    throw new VaultIntegrityError('Vault file is truncated or corrupted (minimum 28 bytes required).');
  }

  const key = getOrCreateMasterKey();
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const encrypted = raw.subarray(28);

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8'));
  } catch (err) {
    if (options.allowCorrupt) return {};
    throw new VaultIntegrityError(`Vault authentication or decryption failed: ${err.message}`);
  }
}

/**
 * Encrypts and writes the vault store to disk using AES-256-GCM.
 * @param {object} store
 */
function writeVault(store) {
  if (!fs.existsSync(VAULT_DIR)) {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
  }

  const key = getOrCreateMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  const plainText = Buffer.from(JSON.stringify(store), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plainText), cipher.final()]);
  const tag = cipher.getAuthTag();

  const combined = Buffer.concat([iv, tag, encrypted]);
  try {
    fs.writeFileSync(VAULT_FILE, combined, { mode: 0o600 });
  } catch {
    fs.writeFileSync(VAULT_FILE, combined);
  }
}

/**
 * Stores a raw secret string in the vault and returns an opaque credential reference.
 * @param {string} secretString
 * @param {string} [prefix='sec']
 * @returns {string} credRef
 */
function storeSecret(secretString, prefix = 'sec') {
  if (!secretString || typeof secretString !== 'string') {
    throw new Error('Secret must be a non-empty string.');
  }

  const credRef = `${prefix}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const store = readVault();
  store[credRef] = {
    value: secretString.trim(),
    createdAt: new Date().toISOString()
  };
  writeVault(store);
  return credRef;
}

/**
 * Retrieves the raw secret for an opaque credential reference.
 * @param {string} credRef
 * @returns {string|null}
 */
function getSecret(credRef) {
  if (!credRef) return null;
  const store = readVault();
  const item = store[credRef];
  return item && item.value ? item.value : null;
}

/**
 * Removes a secret from the vault by reference.
 * @param {string} credRef
 * @returns {boolean}
 */
function deleteSecret(credRef) {
  if (!credRef) return false;
  const store = readVault();
  if (store[credRef]) {
    delete store[credRef];
    writeVault(store);
    return true;
  }
  return false;
}

/**
 * Rotates the vault master key, re-encrypts all stored secrets, and saves the new key using DPAPI.
 * @returns {{success: boolean, rotatedAt: string}}
 */
function rotateMasterKey() {
  const currentStore = readVault();
  const newKey = crypto.randomBytes(32);

  if (process.platform === 'win32') {
    try {
      const protectedBytes = dpapiProtect(newKey);
      fs.writeFileSync(DPAPI_KEY_FILE, protectedBytes);
      if (fs.existsSync(KEY_FILE)) {
        try { fs.unlinkSync(KEY_FILE); } catch {}
      }
    } catch {
      fs.writeFileSync(KEY_FILE, newKey, { mode: 0o600 });
    }
  } else {
    fs.writeFileSync(KEY_FILE, newKey, { mode: 0o600 });
  }

  cachedKey = newKey;
  writeVault(currentStore);
  return {
    success: true,
    rotatedAt: new Date().toISOString()
  };
}

/**
 * Masks a secret key for safe presentation in UI responses without exposing credentials.
 * e.g. "sk-proj-1234567890abcdef" -> "sk-...cdef"
 * @param {string} secretString
 * @returns {string}
 */
function maskSecret(secretString) {
  if (!secretString || typeof secretString !== 'string') return '********';
  const trimmed = secretString.trim();
  if (trimmed.length <= 8) return '********';

  const prefix = trimmed.startsWith('sk-') ? 'sk-...' : trimmed.substring(0, 3) + '...';
  const suffix = trimmed.substring(trimmed.length - 4);
  return `${prefix}${suffix}`;
}

/**
 * Checks if a credential reference exists in the vault.
 * @param {string} credRef
 * @returns {boolean}
 */
function hasSecret(credRef) {
  if (!credRef) return false;
  const store = readVault();
  return Boolean(store[credRef]);
}

/**
 * Resets cached key in memory (useful for testing key reload).
 */
function resetKeyCache() {
  cachedKey = null;
}

module.exports = {
  storeSecret,
  getSecret,
  deleteSecret,
  rotateMasterKey,
  maskSecret,
  hasSecret,
  resetKeyCache,
  dpapiProtect,
  dpapiUnprotect,
  VaultIntegrityError,
  VAULT_FILE,
  KEY_FILE,
  DPAPI_KEY_FILE
};
