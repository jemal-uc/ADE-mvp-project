/**
 * Artifact Manifest & Cryptographic Verification Module (Phase 10.7)
 * Produces deterministic, verifiable manifests for all produced deliverables,
 * computing SHA-256 cryptographic digests, file sizes, and architecture metadata.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SIGNING_STATUSES = Object.freeze({
  UNSIGNED: 'UNSIGNED',
  VERIFIED_SIGNATURE: 'VERIFIED_SIGNATURE',
  TEST_SIGNED: 'TEST_SIGNED',
  NOT_APPLICABLE: 'NOT_APPLICABLE'
});

/**
 * Computes SHA-256 hash for a given file path.
 */
function computeFileSha256(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Cannot compute hash: file does not exist on disk: ${filePath}`);
  }
  const fileBuffer = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(fileBuffer).digest('hex');
}

/**
 * Infers MIME type from file extension.
 */
function inferMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.html': return 'text/html';
    case '.css': return 'text/css';
    case '.js': return 'application/javascript';
    case '.json': return 'application/json';
    case '.py': return 'text/x-python';
    case '.rs': return 'text/rust';
    case '.png': return 'image/png';
    case '.diff': return 'text/x-diff';
    case '.exe': return 'application/vnd.microsoft.portable-executable';
    case '.apk': return 'application/vnd.android.package-archive';
    case '.zip': return 'application/zip';
    default: return 'application/octet-stream';
  }
}

class ArtifactManifest {
  constructor({ taskId, projectProfile = 'generic-unknown' }) {
    this.manifestId = `ART-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    this.taskId = taskId;
    this.projectProfile = projectProfile;
    this.createdAt = new Date().toISOString();
    this.artifacts = [];
  }

  /**
   * Registers a real on-disk artifact.
   *
   * @param {object} params
   * @param {string} params.filePath Absolute or relative path to file
   * @param {string} [params.artifactType='deliverable']
   * @param {string} [params.targetOs='win32']
   * @param {string} [params.targetArch='x64']
   * @param {boolean} [params.isDeliverable=true]
   * @param {string} [params.signingStatus='NOT_APPLICABLE']
   * @param {string} [params.verificationMethod='sha256_hash_verification']
   */
  addArtifact({
    filePath,
    artifactType = 'deliverable',
    targetOs = process.platform,
    targetArch = process.arch,
    isDeliverable = true,
    signingStatus = SIGNING_STATUSES.NOT_APPLICABLE,
    verificationMethod = 'sha256_hash_verification'
  }) {
    const resolvedPath = path.resolve(filePath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`Refusing to manifest non-existent artifact: ${resolvedPath}. Synthetic fabrication is strictly forbidden.`);
    }

    const stat = fs.statSync(resolvedPath);
    const sha256 = computeFileSha256(resolvedPath);
    const mimeType = inferMimeType(resolvedPath);
    const fileName = path.basename(resolvedPath);

    const entry = {
      artifactId: `ART-ENTRY-${crypto.randomBytes(4).toString('hex')}`,
      fileName,
      filePath: resolvedPath,
      sizeBytes: stat.size,
      sha256,
      mimeType,
      artifactType,
      targetOs,
      targetArch,
      isDeliverable,
      signingStatus,
      verificationMethod,
      registeredAt: new Date().toISOString()
    };

    this.artifacts.push(entry);
    return entry;
  }

  /**
   * Summarizes all manifested artifacts.
   */
  summarize() {
    const deliverables = this.artifacts.filter(a => a.isDeliverable);
    const totalBytes = this.artifacts.reduce((sum, a) => sum + a.sizeBytes, 0);

    return {
      manifestId: this.manifestId,
      taskId: this.taskId,
      projectProfile: this.projectProfile,
      totalArtifacts: this.artifacts.length,
      deliverablesCount: deliverables.length,
      totalBytes,
      hasDeliverables: deliverables.length > 0,
      createdAt: this.createdAt
    };
  }

  toJSON() {
    return {
      manifestId: this.manifestId,
      taskId: this.taskId,
      projectProfile: this.projectProfile,
      createdAt: this.createdAt,
      summary: this.summarize(),
      artifacts: this.artifacts
    };
  }
}

module.exports = {
  SIGNING_STATUSES,
  computeFileSha256,
  inferMimeType,
  ArtifactManifest
};
