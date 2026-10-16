/**
 * Audit Logging & Trace Persistence Module
 * Records sanitized structured execution logs to .orchestrator/logs/
 */

const fs = require('fs');
const path = require('path');
const { redactSecrets } = require('./security');
const { VERSION, AGENTS } = require('./config');

class AuditLogger {
  constructor(workspacePath, taskId) {
    this.workspacePath = workspacePath;
    this.taskId = taskId || `TASK-${Date.now()}`;
    this.orchestrationId = `ORCH-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    this.logDir = path.join(workspacePath, '.orchestrator', 'logs');

    this.record = {
      orchestrationId: this.orchestrationId,
      taskId: this.taskId,
      timestamp: new Date().toISOString(),
      status: 'INITIALIZED',
      environment: {
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.version,
        orchestratorVersion: VERSION,
        agents: AGENTS,
        workspace: this.workspacePath,
        securityBaseline: 'PHASE_8_HARDENED_LEAST_PRIVILEGE'
      },
      phases: {},
      governance: {
        agentReviewAdvisory: 'NOTICE: Automated QA review results are advisory technical quality checks. Automated agent approval (isApproved: true) DOES NOT constitute human authorization for production deployment or merging.',
        deploymentGated: true
      }
    };
  }

  setPhase(phaseName, data) {
    this.record.phases[phaseName] = redactSecrets(data);
  }

  setStatus(status) {
    this.record.status = status;
  }

  save() {
    try {
      if (!fs.existsSync(this.logDir)) {
        fs.mkdirSync(this.logDir, { recursive: true });
      }

      this.record.completionTimestamp = new Date().toISOString();
      const sanitized = redactSecrets(this.record);
      const logFilePath = path.join(this.logDir, `audit-${this.taskId}.json`);
      fs.writeFileSync(logFilePath, JSON.stringify(sanitized, null, 2), 'utf8');
      return logFilePath;
    } catch (err) {
      console.error(`Failed to persist audit log: ${err.message}`);
      return null;
    }
  }

  getRecord() {
    return this.record;
  }
}

module.exports = {
  AuditLogger
};
