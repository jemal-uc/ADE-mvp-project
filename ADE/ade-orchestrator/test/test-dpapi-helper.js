const { execFileSync } = require('child_process');
const path = require('path');
const crypto = require('crypto');

const scriptPath = path.resolve(__dirname, '..', 'src', 'dpapi_helper.ps1');

function dpapiProtect(buffer) {
  const b64 = buffer.toString('base64');
  const out = execFileSync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-File', scriptPath,
    'protect'
  ], {
    input: b64,
    encoding: 'utf8',
    windowsHide: true
  });
  return Buffer.from(out.trim(), 'base64');
}

function dpapiUnprotect(encryptedBuffer) {
  const b64 = encryptedBuffer.toString('base64');
  const out = execFileSync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-File', scriptPath,
    'unprotect'
  ], {
    input: b64,
    encoding: 'utf8',
    windowsHide: true
  });
  return Buffer.from(out.trim(), 'base64');
}

console.log('Testing DPAPI helper...');
const testKey = crypto.randomBytes(32);
console.log('Original key hex:', testKey.toString('hex'));

const protectedBytes = dpapiProtect(testKey);
console.log('Protected bytes length:', protectedBytes.length);

const decryptedKey = dpapiUnprotect(protectedBytes);
console.log('Decrypted key hex:', decryptedKey.toString('hex'));

if (testKey.equals(decryptedKey)) {
  console.log('SUCCESS: DPAPI protect and unprotect verified identical!');
  process.exit(0);
} else {
  console.error('FAILURE: Keys did not match!');
  process.exit(1);
}
