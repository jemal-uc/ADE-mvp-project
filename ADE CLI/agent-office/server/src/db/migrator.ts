/**
 * ADE Headquarters JSON-to-SQLite Migration Engine (Phase 5)
 *
 * Implements crash-safe, idempotent, transactional migration from JSON files to SQLite:
 * 1. Creates full timestamped JSON backups (never overwrites or deletes originals).
 * 2. Supports dry-run analysis.
 * 3. Migrates agents, tasks, executions, approvals, messages, handoffs, memories, and reviews.
 * 4. Performs strict record-count and integrity reconciliation.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import type { AppDatabase } from './database.js';
import {
  AgentRepository,
  CollaborationRepository,
  MemoryRepository,
  ReviewRepository,
  TaskRepository,
} from './repositories.js';

export interface MigrationOptions {
  storageDir?: string;
  dryRun?: boolean;
}

export interface ReconciliationReport {
  timestamp: string;
  dryRun: boolean;
  success: boolean;
  backupPath?: string;
  reconciliation: {
    identities: { source: number; destination: number; match: boolean };
    tasks: { source: number; destination: number; match: boolean };
    executions: { source: number; destination: number; match: boolean };
    approvals: { source: number; destination: number; match: boolean };
    messages: { source: number; destination: number; match: boolean };
    handoffs: { source: number; destination: number; match: boolean };
    memories: { source: number; destination: number; match: boolean };
    reviews: { source: number; destination: number; match: boolean };
  };
  errors: string[];
}

export class JsonToSqliteMigrator {
  private storageDir: string;
  private agentRepo: AgentRepository;
  private taskRepo: TaskRepository;
  private collabRepo: CollaborationRepository;
  private memoryRepo: MemoryRepository;
  private reviewRepo: ReviewRepository;

  constructor(private db: AppDatabase, options: MigrationOptions = {}) {
    this.storageDir = options.storageDir || path.join(os.homedir(), '.agent-office');
    this.agentRepo = new AgentRepository(db);
    this.taskRepo = new TaskRepository(db);
    this.collabRepo = new CollaborationRepository(db);
    this.memoryRepo = new MemoryRepository(db);
    this.reviewRepo = new ReviewRepository(db);
  }

  /**
   * Creates an immutable timestamped backup of all source JSON files.
   */
  public backupJsonFiles(): string {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupDir = path.join(this.storageDir, 'backups', `json-backup-${timestamp}`);
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

    const files = [
      'identities.json',
      'tasks.json',
      'approvals.json',
      'messages.json',
      'handoffs.json',
      'memory.json',
      'reviews.json',
    ];

    for (const f of files) {
      const src = path.join(this.storageDir, f);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(backupDir, f));
      }
    }

    return backupDir;
  }

  /**
   * Executes migration with full reconciliation.
   */
  public migrate(options: { dryRun?: boolean } = {}): ReconciliationReport {
    const dryRun = Boolean(options.dryRun);
    const errors: string[] = [];
    let backupPath: string | undefined;

    if (!dryRun) {
      backupPath = this.backupJsonFiles();
    }

    // Source data counters
    let srcIdentitiesCount = 0;
    let srcTasksCount = 0;
    let srcExecutionsCount = 0;
    let srcApprovalsCount = 0;
    let srcMessagesCount = 0;
    let srcHandoffsCount = 0;
    let srcMemoriesCount = 0;
    let srcReviewsCount = 0;

    // 1. Read Identities
    const idPath = path.join(this.storageDir, 'identities.json');
    let identitiesData: any = {};
    if (fs.existsSync(idPath)) {
      try {
        identitiesData = JSON.parse(fs.readFileSync(idPath, 'utf8'));
        if (identitiesData?.identities) {
          srcIdentitiesCount = Object.keys(identitiesData.identities).length;
        }
      } catch (err) {
        errors.push(`Error reading identities.json: ${err}`);
      }
    }

    // 2. Read Tasks & Executions
    const taskPath = path.join(this.storageDir, 'tasks.json');
    let tasksData: any = {};
    if (fs.existsSync(taskPath)) {
      try {
        tasksData = JSON.parse(fs.readFileSync(taskPath, 'utf8'));
        if (tasksData?.tasks) {
          const list = Object.values(tasksData.tasks) as any[];
          srcTasksCount = list.length;
          for (const t of list) {
            if (Array.isArray(t.executionHistory)) {
              srcExecutionsCount += t.executionHistory.length;
            }
          }
        }
      } catch (err) {
        errors.push(`Error reading tasks.json: ${err}`);
      }
    }

    // 3. Read Approvals
    const apprPath = path.join(this.storageDir, 'approvals.json');
    let approvalsData: any = {};
    if (fs.existsSync(apprPath)) {
      try {
        approvalsData = JSON.parse(fs.readFileSync(apprPath, 'utf8'));
        if (approvalsData?.approvals) {
          srcApprovalsCount = Object.keys(approvalsData.approvals).length;
        }
      } catch (err) {
        errors.push(`Error reading approvals.json: ${err}`);
      }
    }

    // 4. Read Messages
    const msgPath = path.join(this.storageDir, 'messages.json');
    let messagesData: any = {};
    if (fs.existsSync(msgPath)) {
      try {
        messagesData = JSON.parse(fs.readFileSync(msgPath, 'utf8'));
        if (messagesData?.messages) {
          srcMessagesCount = Object.keys(messagesData.messages).length;
        }
      } catch (err) {
        errors.push(`Error reading messages.json: ${err}`);
      }
    }

    // 5. Read Handoffs
    const hndPath = path.join(this.storageDir, 'handoffs.json');
    let handoffsData: any = {};
    if (fs.existsSync(hndPath)) {
      try {
        handoffsData = JSON.parse(fs.readFileSync(hndPath, 'utf8'));
        if (handoffsData?.handoffs) {
          srcHandoffsCount = Object.keys(handoffsData.handoffs).length;
        }
      } catch (err) {
        errors.push(`Error reading handoffs.json: ${err}`);
      }
    }

    // 6. Read Memories
    const memPath = path.join(this.storageDir, 'memory.json');
    let memoriesData: any = {};
    if (fs.existsSync(memPath)) {
      try {
        memoriesData = JSON.parse(fs.readFileSync(memPath, 'utf8'));
        if (memoriesData?.memories) {
          srcMemoriesCount = Object.keys(memoriesData.memories).length;
        }
      } catch (err) {
        errors.push(`Error reading memory.json: ${err}`);
      }
    }

    // 7. Read Reviews
    const revPath = path.join(this.storageDir, 'reviews.json');
    let reviewsData: any = {};
    if (fs.existsSync(revPath)) {
      try {
        reviewsData = JSON.parse(fs.readFileSync(revPath, 'utf8'));
        if (reviewsData?.reviews) {
          srcReviewsCount = Object.keys(reviewsData.reviews).length;
        }
      } catch (err) {
        errors.push(`Error reading reviews.json: ${err}`);
      }
    }

    if (!dryRun) {
      // Execute transactional migration
      try {
        this.db.transaction(() => {
          // 1. Migrate Identities
          if (identitiesData?.identities) {
            for (const item of Object.values(identitiesData.identities) as any[]) {
              this.agentRepo.upsertInstance(item);
            }
          }

          // 2. Migrate Tasks & Executions
          if (tasksData?.tasks) {
            for (const item of Object.values(tasksData.tasks) as any[]) {
              this.taskRepo.upsertTask(item);
            }
          }

          // 3. Migrate Approvals
          if (approvalsData?.approvals) {
            for (const item of Object.values(approvalsData.approvals) as any[]) {
              this.taskRepo.upsertApproval(item);
            }
          }

          // 4. Migrate Messages
          if (messagesData?.messages) {
            for (const item of Object.values(messagesData.messages) as any[]) {
              this.collabRepo.upsertMessage(item);
            }
          }

          // 5. Migrate Handoffs
          if (handoffsData?.handoffs) {
            for (const item of Object.values(handoffsData.handoffs) as any[]) {
              this.collabRepo.upsertHandoff(item);
            }
          }

          // 6. Migrate Memories
          if (memoriesData?.memories) {
            for (const item of Object.values(memoriesData.memories) as any[]) {
              this.memoryRepo.upsertMemory(item);
            }
          }

          // 7. Migrate Reviews
          if (reviewsData?.reviews) {
            for (const item of Object.values(reviewsData.reviews) as any[]) {
              this.reviewRepo.upsertReview(item);
            }
          }
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`Transaction error during migration: ${msg}`);
      }
    }

    // Measure destination counts from SQLite
    const raw = this.db.getRawDb();
    const dstIdentities = (raw.prepare('SELECT COUNT(*) as c FROM agent_instances').get() as any)?.c ?? 0;
    const dstTasks = (raw.prepare('SELECT COUNT(*) as c FROM tasks').get() as any)?.c ?? 0;
    const dstExecutions = (raw.prepare('SELECT COUNT(*) as c FROM executions').get() as any)?.c ?? 0;
    const dstApprovals = (raw.prepare('SELECT COUNT(*) as c FROM task_approvals').get() as any)?.c ?? 0;
    const dstMessages = (raw.prepare('SELECT COUNT(*) as c FROM messages').get() as any)?.c ?? 0;
    const dstHandoffs = (raw.prepare('SELECT COUNT(*) as c FROM handoffs').get() as any)?.c ?? 0;
    const dstMemories = (raw.prepare('SELECT COUNT(*) as c FROM memories').get() as any)?.c ?? 0;
    const dstReviews = (raw.prepare('SELECT COUNT(*) as c FROM reviews').get() as any)?.c ?? 0;

    const reconciliation = {
      identities: {
        source: srcIdentitiesCount,
        destination: dryRun ? srcIdentitiesCount : dstIdentities,
        match: dryRun ? true : srcIdentitiesCount === dstIdentities,
      },
      tasks: {
        source: srcTasksCount,
        destination: dryRun ? srcTasksCount : dstTasks,
        match: dryRun ? true : srcTasksCount === dstTasks,
      },
      executions: {
        source: srcExecutionsCount,
        destination: dryRun ? srcExecutionsCount : dstExecutions,
        match: dryRun ? true : srcExecutionsCount === dstExecutions,
      },
      approvals: {
        source: srcApprovalsCount,
        destination: dryRun ? srcApprovalsCount : dstApprovals,
        match: dryRun ? true : srcApprovalsCount === dstApprovals,
      },
      messages: {
        source: srcMessagesCount,
        destination: dryRun ? srcMessagesCount : dstMessages,
        match: dryRun ? true : srcMessagesCount === dstMessages,
      },
      handoffs: {
        source: srcHandoffsCount,
        destination: dryRun ? srcHandoffsCount : dstHandoffs,
        match: dryRun ? true : srcHandoffsCount === dstHandoffs,
      },
      memories: {
        source: srcMemoriesCount,
        destination: dryRun ? srcMemoriesCount : dstMemories,
        match: dryRun ? true : srcMemoriesCount === dstMemories,
      },
      reviews: {
        source: srcReviewsCount,
        destination: dryRun ? srcReviewsCount : dstReviews,
        match: dryRun ? true : srcReviewsCount === dstReviews,
      },
    };

    const allMatched = Object.values(reconciliation).every((r) => r.match);
    const success = errors.length === 0 && allMatched;

    return {
      timestamp: new Date().toISOString(),
      dryRun,
      success,
      backupPath,
      reconciliation,
      errors,
    };
  }
}
