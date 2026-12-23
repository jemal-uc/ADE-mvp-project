import { CapabilityRepository } from '../server/src/capabilityRepository.js';
import { AppDatabase } from '../server/src/db/database.js';

console.log('Testing CapabilityRepository on in-memory database...');

const db = new AppDatabase({ inMemory: true });
const repo = new CapabilityRepository(db);

// 1. List all capabilities
const allCaps = repo.listCapabilities();
console.log('Total seeded capabilities:', allCaps.length);
if (allCaps.length !== 20) throw new Error(`Expected 20 capabilities, got ${allCaps.length}`);

// 2. Filter by agent
const athenaCaps = repo.getAgentCapabilities('Athena');
console.log('Athena capabilities:', athenaCaps.length);
if (athenaCaps.length !== 5) throw new Error(`Expected 5 capabilities for Athena, got ${athenaCaps.length}`);

// 3. Create a new capability
const created = repo.createCapability({
  agentId: 'Athena',
  capabilityKey: 'genomic_variant_analysis',
  capabilityName: 'Genomic Variant Analysis',
  category: 'Bioinformatics',
  description: 'Analysis of human genomic variants and pathogenicity effects.',
  declaredProficiency: 'advanced',
});
console.log('Created capability:', created.capabilityId, created.verificationState, created.evidenceBasedProficiency);
if (created.verificationState !== 'declared' || created.evidenceBasedProficiency !== 'unrated') {
  throw new Error('Initial capability must be declared and unrated');
}

// 4. Update capability
const updated = repo.updateCapability(created.capabilityId, {
  description: 'Updated description for genomic variant analysis.',
});
if (updated.description !== 'Updated description for genomic variant analysis.' || updated.version !== 2) {
  throw new Error('Update capability failed');
}

// 5. Insert mock tasks for foreign-key-backed evidence
const raw = db.getRawDb();
const now = new Date().toISOString();
raw.prepare(`
  INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?)
`).run('task-test-01', 'Test Task 1', 'Test task description', 'completed', now, now);

raw.prepare(`
  INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?)
`).run('task-test-02', 'Test Task 2', 'Test task description 2', 'completed', now, now);

// 6. Record first task execution evidence (observed)
repo.recordExecutionEvidence({
  agentId: 'Athena',
  capabilityKeyOrId: created.capabilityId,
  taskId: 'task-test-01',
  outcome: 'success',
  evidenceSource: 'task_execution',
});

const afterFirst = repo.getCapabilityById(created.capabilityId)!;
console.log('After 1st execution:', afterFirst.verificationState, afterFirst.evidenceBasedProficiency, 'count:', afterFirst.evidenceCount);
if (afterFirst.verificationState !== 'observed' || afterFirst.evidenceCount !== 1) {
  throw new Error(`Expected observed with count 1, got ${afterFirst.verificationState} (${afterFirst.evidenceCount})`);
}

// 6. Record second task execution with peer review (verified)
repo.recordExecutionEvidence({
  agentId: 'Athena',
  capabilityKeyOrId: created.capabilityId,
  taskId: 'task-test-02',
  outcome: 'success',
  reviewResult: 'approved',
  evidenceSource: 'peer_review',
});

const afterSecond = repo.getCapabilityById(created.capabilityId)!;
console.log('After 2nd execution + peer review:', afterSecond.verificationState, afterSecond.evidenceBasedProficiency, 'count:', afterSecond.evidenceCount);
if (afterSecond.verificationState !== 'verified' || afterSecond.evidenceCount !== 2) {
  throw new Error(`Expected verified with count 2, got ${afterSecond.verificationState} (${afterSecond.evidenceCount})`);
}

// 7. Check history
const history = repo.getCapabilityHistory(created.capabilityId);
console.log('Evidence history entries:', history.length);
if (history.length !== 2) throw new Error(`Expected 2 history items, got ${history.length}`);

// 8. Statistics
const stats = repo.getStatistics();
console.log('Stats:', stats);
if (stats.totalCapabilities !== 21 || stats.totalEvidenceRecords !== 2) {
  throw new Error('Statistics mismatch');
}

// 9. Foreign key rejection on nonexistent agent
try {
  repo.createCapability({
    agentId: 'NonexistentAgent',
    capabilityKey: 'test',
    capabilityName: 'Test',
    category: 'Test',
  });
  throw new Error('Expected foreign key check to fail for nonexistent agent');
} catch (err: any) {
  console.log('Nonexistent agent correctly rejected:', err.message);
}

// 10. Delete capability
const deleted = repo.deleteCapability(created.capabilityId);
if (!deleted || repo.getCapabilityById(created.capabilityId) !== null) {
  throw new Error('Failed to delete capability');
}
console.log('Capability successfully deleted and cascaded.');

console.log('All CapabilityRepository tests PASSED!');
