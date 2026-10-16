/**
 * Secure Local Secret Vault
 * AES-256-GCM encrypted local secret store for API keys and provider tokens.
 * Persists opaque credential references in SQLite while keeping raw secrets protected.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const VAULT_DIR = path.resolve(__dirname, '..', 'data');
const KEY_FILE = path.join(VAULT_DIR, 'vault.key');
const VAULT_FILE = path.join(VAULT_DIR, 'vault.enc');

let cachedKey = null;

function getOrCreateMasterKey() {
  if (cachedKey) return cachedKey;

  if (!fs.existsSync(VAULT_DIR)) {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
  }

  if (fs.existsSync(KEY_FILE)) {
    try {
      const savedKey = fs.readFileSync(KEY_FILE);
      if (savedKey.length === 32) {
        cachedKey = savedKey;
        return cachedKey;
      }
    } catch {}
  }

  const newKey = crypto.randomBytes(32);
  try {
    fs.writeFileSync(KEY_FILE, newKey, { mode: 0o600 });
  } catch {
    fs.writeFileSync(KEY_FILE, newKey);
  }
  cachedKey = newKey;
  return cachedKey;
}

function readVault() {
  if (!fs.existsSync(VAULT_FILE)) {
    return {};
  }

  try {
    const raw = fs.readFileSync(VAULT_FILE);
    if (raw.length < 28) return {}; // 12-byte IV + 16-byte tag minimum

    const key = getOrCreateMasterKey();
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const encrypted = raw.subarray(28);

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);

    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8'));
  } catch (err) {
    // If decryption fails (e.g. key mismatch or corrupted file), return empty map
    return {};
  }
}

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

module.exports = {
  storeSecret,
  getSecret,
  deleteSecret,
  maskSecret,
  hasSecret,
  VAULT_FILE,
  KEY_FILE
};
