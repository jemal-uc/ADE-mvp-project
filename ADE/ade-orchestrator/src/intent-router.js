/**
 * Natural Language Intent Router (Phase 10.10)
 * Interprets user messages in task context into structured interaction types:
 * - QUESTION
 * - REVISION_REQUEST
 * - APPROVAL
 * - REJECTION
 * - FOLLOW_UP_FEATURE
 * - GENERAL_DISCUSSION
 *
 * Enforces safety: Plain questions are strictly read-only.
 * Any filesystem-mutating revisions require explicit confirmation before execution.
 */

const INTENT_TYPES = {
  QUESTION: 'QUESTION',
  REVISION_REQUEST: 'REVISION_REQUEST',
  APPROVAL: 'APPROVAL',
  REJECTION: 'REJECTION',
  FOLLOW_UP_FEATURE: 'FOLLOW_UP_FEATURE',
  GENERAL_DISCUSSION: 'GENERAL_DISCUSSION'
};

class IntentRouter {
  /**
   * Deterministically classifies user input based on linguistic patterns, keywords, and task context.
   *
   * @param {string} message - Raw user message
   * @param {object} context - Task context including status, contract, and previous verdicts
   * @returns {object} { intentType, confidence, requiresConfirmation, isReadOnly, explanation, suggestedAction }
   */
  classifyIntent(message, context = {}) {
    if (!message || typeof message !== 'string') {
      return {
        intentType: INTENT_TYPES.QUESTION,
        confidence: 0.5,
        requiresConfirmation: false,
        isReadOnly: true,
        explanation: 'Empty or invalid message treated as read-only inquiry.',
        suggestedAction: 'ASK_AGENT'
      };
    }

    const trimmed = message.trim();
    const lower = trimmed.toLowerCase();

    // 1. APPROVAL PATTERNS
    const approvalPatterns = [
      /^(approve|approved|setuju|setujui|terima|acc|accept|accepted|looks good|lgtm|ok to proceed)/i,
      /\b(approve this|approve result|terima hasil|setujui hasil|approve with exceptions)\b/i
    ];
    if (approvalPatterns.some(p => p.test(lower))) {
      return {
        intentType: INTENT_TYPES.APPROVAL,
        confidence: 0.95,
        requiresConfirmation: true,
        isReadOnly: false,
        explanation: 'User indicated approval of the current task outcome.',
        suggestedAction: 'APPROVE_RESULT'
      };
    }

    // 2. REJECTION PATTERNS
    const rejectionPatterns = [
      /^(reject|rejected|tolak|batalkan hasil|tidak setuju|unacceptable|do not approve)/i,
      /\b(reject this|reject result|tolak hasil)\b/i
    ];
    if (rejectionPatterns.some(p => p.test(lower))) {
      return {
        intentType: INTENT_TYPES.REJECTION,
        confidence: 0.95,
        requiresConfirmation: true,
        isReadOnly: false,
        explanation: 'User rejected the current implementation outcome.',
        suggestedAction: 'REJECT_RESULT'
      };
    }

    // 3. FOLLOW-UP FEATURE PATTERNS
    const followUpPatterns = [
      /\b(tambahkan fitur|add feature|tambah fitur|fitur baru|new feature|buat fitur|follow[\s-]?up|next feature)\b/i,
      /\b(add (a )?(new )?feature|add support for|tambahkan dukungan)\b/i,
      /\b(add|tambahkan)\b.+\b(feature|fitur|page|halaman|endpoint|export)\b/i,
      /\b(tambahkan export|add export|tambahkan halaman|add page|tambahkan endpoint|add endpoint)\b/i
    ];
    if (followUpPatterns.some(p => p.test(lower))) {
      return {
        intentType: INTENT_TYPES.FOLLOW_UP_FEATURE,
        confidence: 0.9,
        requiresConfirmation: true,
        isReadOnly: false,
        explanation: 'User requested additional functionality beyond the original task contract.',
        suggestedAction: 'CREATE_FOLLOW_UP'
      };
    }

    // 4. REVISION REQUEST PATTERNS
    const revisionPatterns = [
      /\b(perbaiki|fix|revise|revision|revisi|koreksi|ubah|change|modify|update|tweak|repair|sesuaikan)\b/i,
      /\b(layout|styling|responsive|overflow|css|bug|error|mismatch|failing test|broken)\b/i
    ];
    // Check if it's asking a question about a bug vs demanding a fix
    const questionMarkers = [
      /^(why|kenapa|mengapa|apa|what|which|how|bagaimana|is|apakah|show|jelaskan|explain|tell me)\b/i,
      /\?$/
    ];

    const isQuestion = questionMarkers.some(p => p.test(lower));

    if (isQuestion) {
      return {
        intentType: INTENT_TYPES.QUESTION,
        confidence: 0.92,
        requiresConfirmation: false,
        isReadOnly: true,
        explanation: 'User asked a question regarding task details, status, or implementation.',
        suggestedAction: 'ASK_AGENT'
      };
    }

    if (revisionPatterns.some(p => p.test(lower))) {
      return {
        intentType: INTENT_TYPES.REVISION_REQUEST,
        confidence: 0.88,
        requiresConfirmation: true,
        isReadOnly: false,
        explanation: 'User requested code modifications to address feedback or defects.',
        suggestedAction: 'REQUEST_REVISION'
      };
    }

    // 5. GENERAL DISCUSSION
    const discussionPatterns = [
      /\b(bagaimana menurutmu|what do you think|arsitektur|architecture|diskusikan|discuss|pendapat|opinion)\b/i
    ];
    if (discussionPatterns.some(p => p.test(lower))) {
      return {
        intentType: INTENT_TYPES.GENERAL_DISCUSSION,
        confidence: 0.8,
        requiresConfirmation: false,
        isReadOnly: true,
        explanation: 'User opened general technical discussion without requesting mutations.',
        suggestedAction: 'DISCUSS'
      };
    }

    // Default fallback: Default to safe read-only QUESTION
    return {
      intentType: INTENT_TYPES.QUESTION,
      confidence: 0.7,
      requiresConfirmation: false,
      isReadOnly: true,
      explanation: 'Message routed as read-only inquiry by default safe policy.',
      suggestedAction: 'ASK_AGENT'
    };
  }
}

const defaultIntentRouter = new IntentRouter();

module.exports = {
  INTENT_TYPES,
  IntentRouter,
  defaultIntentRouter
};
