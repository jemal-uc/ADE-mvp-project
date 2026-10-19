/**
 * Deterministic Context Builder Module
 * Phase 10.4.2: Bounded Context Accumulation & Safe Subprocess Input Formatting.
 *
 * Prevents unbounded context growth, CLI argument overflow (ENAMETOOLONG),
 * and context drift across multi-round revision loops while preserving
 * mandatory criteria, scope boundaries, and verification evidence.
 */

const DEFAULT_MAX_DIFF_CHARS = 16384;      // 16 KB inline diff budget
const DEFAULT_MAX_TEST_CHARS = 4096;       // 4 KB test output budget
const DEFAULT_MAX_FEEDBACK_CHARS = 2048;   // 2 KB revision feedback budget
const DEFAULT_MAX_PROMPT_CHARS = 28000;    // 28 KB safe ceiling

/**
 * Extracts a concise summary of modified and added files from a raw git diff.
 * @param {string} diff
 * @returns {string[]} List of relative file paths in diff
 */
function extractChangedFilesFromDiff(diff) {
  if (!diff || typeof diff !== 'string') return [];
  const files = new Set();
  const regex = /^diff --git a\/(.+?) b\/(.+?)$/gm;
  let match;
  while ((match = regex.exec(diff)) !== null) {
    if (match[2]) files.add(match[2]);
  }
  return Array.from(files);
}

/**
 * Deterministically formats and budgets a git diff for inclusion in LLM prompts.
 * If the diff exceeds maxChars, an inventory of changed files is preserved
 * and the diff is truncated with an explicit diagnostic banner.
 *
 * @param {string} gitDiff
 * @param {object} [options]
 * @param {number} [options.maxChars=16384]
 * @returns {{ formattedDiff: string, isTruncated: boolean, originalLength: number, changedFiles: string[] }}
 */
function formatDiff(gitDiff, options = {}) {
  const maxChars = options.maxChars || DEFAULT_MAX_DIFF_CHARS;

  if (!gitDiff || typeof gitDiff !== 'string' || gitDiff.trim() === '') {
    return {
      formattedDiff: '(NO DIFF WAS GENERATED)',
      isTruncated: false,
      originalLength: 0,
      changedFiles: []
    };
  }

  const originalLength = gitDiff.length;
  const changedFiles = extractChangedFilesFromDiff(gitDiff);

  if (originalLength <= maxChars) {
    return {
      formattedDiff: gitDiff,
      isTruncated: false,
      originalLength,
      changedFiles
    };
  }

  // Budget exceeded: preserve changed file inventory and truncate diff body
  const fileInventory = changedFiles.length > 0
    ? `Changed File Inventory (${changedFiles.length} file${changedFiles.length === 1 ? '' : 's'}):\n${changedFiles.map(f => `  - ${f}`).join('\n')}\n\n`
    : '';

  const reservation = 600; // Space for headers and diagnostic notice
  const sliceLength = Math.max(1000, maxChars - reservation);
  const truncatedBody = gitDiff.slice(0, sliceLength);
  const omittedBytes = originalLength - sliceLength;

  const formattedDiff = `${fileInventory}Diff Excerpt (truncated to safe length budget):\n${truncatedBody}\n\n` +
    `[... DIFF TRUNCATED: ${omittedBytes} bytes omitted from LLM prompt to prevent buffer overflow ...]\n` +
    `[... Total diff size: ${originalLength} bytes across ${changedFiles.length || 'multiple'} files ...]\n` +
    `[... Complete full diff is persisted to SQLite and task-artifacts directory for audit ...]\n`;

  return {
    formattedDiff,
    isTruncated: true,
    originalLength,
    changedFiles
  };
}

/**
 * Formats automated test execution evidence with bounded length.
 * Preserves head and tail of output so error messages and exit status are intact.
 *
 * @param {object|null} testEvidence
 * @param {object} [options]
 * @param {number} [options.maxChars=4096]
 * @returns {string} Formatted test section
 */
function formatTestEvidence(testEvidence, options = {}) {
  if (!testEvidence) {
    return 'Automated Verification / Test Evidence: Not executed.';
  }

  const maxChars = options.maxChars || DEFAULT_MAX_TEST_CHARS;
  const strategy = testEvidence.strategy || 'standard';
  const status = testEvidence.status || (testEvidence.passed ? 'PASSED' : 'FAILED');
  const exitCode = testEvidence.exitCode !== undefined ? testEvidence.exitCode : 'N/A';
  const command = testEvidence.command || 'N/A';
  const rawOutput = (testEvidence.output || '').trim();

  let formattedOutput = rawOutput;
  if (rawOutput.length > maxChars) {
    const headLen = Math.floor(maxChars * 0.6);
    const tailLen = Math.floor(maxChars * 0.35);
    const head = rawOutput.slice(0, headLen);
    const tail = rawOutput.slice(rawOutput.length - tailLen);
    const omitted = rawOutput.length - headLen - tailLen;
    formattedOutput = `${head}\n\n[... ${omitted} characters of test output omitted ...]\n\n${tail}`;
  }

  let note = '';
  if (status === 'TEST_NOT_CONFIGURED') {
    note = '\nNOTE: No automated tests were configured for this project. Do not fail the task solely because tests were not configured if the code satisfies the user requirements.';
  }

  return `Automated Verification / Test Evidence:
Strategy: ${strategy}
Status: ${status} (Exit Code: ${exitCode})
Command: ${command}
Output:
${formattedOutput || '(No stdout/stderr produced)'}${note}`;
}

/**
 * Formats scope and boundary compliance information.
 * @param {object|null} scopeEvaluation
 * @returns {string} Formatted scope section
 */
function formatScopeInfo(scopeEvaluation) {
  if (!scopeEvaluation) {
    return 'Scope & Boundary Enforcement: Not evaluated.';
  }

  const isValid = Boolean(scopeEvaluation.valid);
  const violations = Array.isArray(scopeEvaluation.violations) ? scopeEvaluation.violations : [];
  const modified = Array.isArray(scopeEvaluation.modifiedFiles) ? scopeEvaluation.modifiedFiles : [];
  const created = Array.isArray(scopeEvaluation.createdFiles) ? scopeEvaluation.createdFiles : [];

  let text = `Scope & Boundary Enforcement:
Status: ${isValid ? 'PASSED (Strict boundary compliance)' : 'FAILED (Scope violation detected)'}`;

  if (modified.length > 0) {
    text += `\nModified Files: ${modified.join(', ')}`;
  }
  if (created.length > 0) {
    text += `\nCreated Files: ${created.join(', ')}`;
  }

  if (violations.length > 0) {
    text += `\nViolations:\n${violations.map(v => `  - ${v}`).join('\n')}`;
  } else {
    text += '\nNo unauthorized files were modified or created.';
  }

  return text;
}

/**
 * Formats revision feedback concisely without runaway context growth.
 * @param {string|object|null} feedback
 * @param {number} [maxChars=2048]
 * @returns {string} Formatted feedback section
 */
function formatRevisionFeedback(feedback, maxChars = DEFAULT_MAX_FEEDBACK_CHARS) {
  if (!feedback) return '';
  let str = typeof feedback === 'string' ? feedback : JSON.stringify(feedback, null, 2);
  str = str.trim();
  if (str.length > maxChars) {
    str = str.slice(0, maxChars) + `\n[... Revision feedback truncated to ${maxChars} chars ...]`;
  }
  return `\nREVISION FEEDBACK FROM PREVIOUS ROUND:
${str}\n`;
}

/**
 * Builds the Analyst Planning prompt.
 * @param {string} taskPrompt
 * @param {string} workspacePath
 * @param {object} [options]
 * @returns {string}
 */
function buildAnalystPrompt(taskPrompt, workspacePath, options = {}) {
  const userIntent = options.userIntent;
  const deliverableType = userIntent?.deliverableType || 'APPLICATION';
  const relativeProjectDir = (options.relativeProjectDir !== undefined)
    ? options.relativeProjectDir
    : (userIntent?.targetDirectory || null);

  const sampleTarget1 = relativeProjectDir ? `${relativeProjectDir}/main.py` : 'primary/entrypoint/file.py';
  const sampleTarget2 = relativeProjectDir ? `${relativeProjectDir}/frontend/App.tsx` : 'supporting/component/file.tsx';
  const sampleDir = relativeProjectDir ? `"${relativeProjectDir}"` : '"project-directory-if-applicable"';

  let deliverableGuidance = '';
  if (deliverableType === 'APPLICATION') {
    deliverableGuidance = `
DELIVERABLE INTEGRITY MANDATE:
The user has requested a working APPLICATION or software deliverable.
You MUST plan actual source code files, entrypoints, and runtime configurations.
STRICTLY FORBIDDEN: Planning ONLY documentation, plans, or contract files (such as "implementation-contract.json", "plan.md", or "README.md").
Any plan targeting only non-executable documentation or contract documents will be REJECTED by the intent validator.

ORCHESTRATION & EVIDENCE INTEGRITY MANDATE:
Do NOT include orchestrator governance files (such as checkpoints.json, analyst-verification.json, qa-review.json, or evidence-manifest.json) in "targetFile" or "targetFiles".
Verification evidence, checkpoints, and QA reviews are generated and managed strictly by ADE Orchestrator.
The worker's targetFile and targetFiles MUST be genuine application deliverables (e.g., HTML, CSS, JavaScript, TypeScript, Python, config files).

STRUCTURED MILESTONES (Phase 10.12):
If the user requests a multi-stage, sequential, or milestone-based task, produce structured milestones in an optional "milestones" array:
"milestones": [
  {
    "id": "MS-1",
    "sequenceOrder": 1,
    "objective": "Stage 1 objective",
    "requiredDeliverables": ["${sampleTarget1}"],
    "allowedFiles": ["${sampleTarget1}"],
    "acceptanceCriteria": ["Criterion 1"],
    "dependencies": []
  }
]`;
  }

  let projectDirGuidance = '';
  if (relativeProjectDir) {
    projectDirGuidance = `
PROJECT ROOT CONFINEMENT MANDATE:
All planned source code files and directories MUST be placed within the designated project directory: "${relativeProjectDir}/".
Example: "${relativeProjectDir}/backend/main.py", "${relativeProjectDir}/frontend/src/App.tsx".
You MUST set "allowedDirectories": ["${relativeProjectDir}"].
All file paths in "targetFile" and "targetFiles" MUST be prefixed with "${relativeProjectDir}/".
Do NOT place implementation files in the root workspace directory unless they are root-level project descriptors.`;
  }

  return `You are a Senior System Analyst and Software Architect.
Analyze the repository in the current working directory to plan the following task:
"${taskPrompt}"
${deliverableGuidance}
${projectDirGuidance}

Produce a structured JSON implementation task adhering strictly to this schema:
{
  "taskId": "TASK-${Date.now()}",
  "targetFile": "${sampleTarget1}",
  "targetFiles": [
    "${sampleTarget1}",
    "${sampleTarget2}"
  ],
  "allowedDirectories": [${sampleDir}],
  "taskDescription": "Clear description of the feature or fix",
  "acceptanceCriteria": [
    "Specific verifiable criterion 1",
    "Specific verifiable criterion 2"
  ],
  "implementationInstructions": "Exact technical instructions for the implementation worker"
}

CRITICAL RULES:
1. Target file(s) MUST be local file paths inside the designated project root or current workspace${relativeProjectDir ? ` (prefixed with "${relativeProjectDir}/")` : ''}.
2. Provide explicit, unambiguous acceptance criteria that can be evaluated against a git diff.
3. Return ONLY the raw JSON object. Do not include markdown codeblocks or surrounding conversational text.
4. Do NOT instruct the worker to run terminal commands, shell commands, or test runners. Focus instructions strictly on the file edits to make in the target file(s). Testing is executed separately by the orchestrator.
5. If the project is multi-file or modular, specify all necessary implementation files in "targetFiles" and designate "allowedDirectories".`;
}

/**
 * Builds the Implementation Worker prompt with strict boundary enforcement and bounded feedback.
 * @param {object} params
 * @param {object} [params.contract]
 * @param {object} params.taskPlan
 * @param {string} params.validatedTargetFile
 * @param {string|object|null} [params.revisionFeedback]
 * @param {object} [params.options]
 * @returns {string}
 */
function buildWorkerPrompt({ contract, taskPlan, validatedTargetFile, revisionFeedback = null, options = {} }) {
  if (options.scopedPrompt) {
    return options.scopedPrompt;
  }

  const originalRequest = contract?.originalRequest || taskPlan.taskDescription;
  const targetFiles = contract?.targetFiles?.length ? contract.targetFiles : [validatedTargetFile];
  const allowedMods = contract?.allowedModifications || targetFiles;
  const allowedDirs = contract?.allowedDirectories || [];
  const forbidden = contract?.forbiddenPaths || [];

  const feedbackSection = formatRevisionFeedback(revisionFeedback);

  let directoryNotice = '';
  if (allowedDirs.length > 0) {
    directoryNotice = `\nALLOWED PROJECT DIRECTORIES:\n${allowedDirs.map(d => `- ${d} (all files within this directory are authorized)`).join('\n')}\n`;
  }

  let initializationNotice = '';
  if (options.isNewWorkspace || options.hasNoFiles) {
    initializationNotice = `
WORKSPACE INITIALIZATION MANDATE:
The target deliverables do NOT exist on disk yet.
Directly CREATE the required target file(s) with their complete implementation using your file tools.
Do NOT attempt to read, view, or check non-existent files before creating them.
`;
  }

  return `You are the Implementation Worker.
Do not inspect, read, or mutate any external files or directories outside this project.
${initializationNotice}
ORIGINAL USER REQUEST:
"${originalRequest}"

TARGET FILE(S):
${targetFiles.join(', ')}
${directoryNotice}
IMPLEMENTATION INSTRUCTIONS:
${taskPlan.implementationInstructions}

ACCEPTANCE CRITERIA:
${taskPlan.acceptanceCriteria.map((c) => `- ${typeof c === 'string' ? c : (c.description || JSON.stringify(c))}`).join('\n')}
${feedbackSection}
STRICT EXECUTION BOUNDARIES:
1. ONLY modify or create the allowed target file(s)${allowedDirs.length > 0 ? ` or files inside allowed directories: ${allowedDirs.join(', ')}` : ''}: ${allowedMods.join(', ')}
2. DO NOT modify or create any other files outside authorized boundaries${forbidden.length > 0 ? ` (explicitly forbidden: ${forbidden.join(', ')})` : ''}.
3. Satisfy the user request exactly without introducing unwanted features, extraneous operations, or code regressions.
4. CRITICAL: Do NOT execute shell commands or test runners in the terminal. Apply file edits directly using file tools.`;
}

/**
 * Builds the Analyst Verification Gate prompt with bounded diff and test evidence.
 * @param {object} params
 * @param {string} params.taskId
 * @param {string} params.originalRequest
 * @param {string[]} params.targetFiles
 * @param {any[]} params.criteria
 * @param {object|null} params.scopeEvaluation
 * @param {string} params.gitDiff
 * @param {object|null} params.testEvidence
 * @param {object} [params.options]
 * @returns {string}
 */
function buildVerificationPrompt({
  taskId,
  originalRequest,
  targetFiles,
  criteria,
  scopeEvaluation,
  gitDiff,
  testEvidence,
  options = {}
}) {
  const diffInfo = formatDiff(gitDiff, { maxChars: options.maxDiffChars || DEFAULT_MAX_DIFF_CHARS });
  const testInfo = formatTestEvidence(testEvidence, { maxChars: options.maxTestChars || DEFAULT_MAX_TEST_CHARS });
  const scopeInfo = formatScopeInfo(scopeEvaluation);

  return `You are the Senior System Analyst responsible for the Analyst Verification Gate.
Your role is to independently verify whether the implementation worker's code diff matches the original user request and acceptance criteria in the immutable task contract.

Task ID: ${taskId}
Original User Request: "${originalRequest}"
Authorized Target Files: ${targetFiles.join(', ')}

Acceptance Criteria:
${JSON.stringify(criteria, null, 2)}

${scopeInfo}

Comprehensive Git Diff:
${diffInfo.formattedDiff}

${testInfo}

Verification Guidelines:
1. Compare the diff against EVERY acceptance criterion.
2. Check for unwanted/extraneous features that violate user intent (negative requirements).
3. Determine verdict:
   - "ALIGNED": All criteria met, no unwanted features, diff strictly satisfies contract.
   - "MISMATCH": Criteria unmet, unwanted features introduced, or incorrect implementation.
   - "INSUFFICIENT_EVIDENCE": Cannot verify due to ambiguous or incomplete output.
4. Provide structured decision explanation with summary, detailed rationale, specific evidence list, and confidenceScore (0.0 - 1.0).

Return ONLY a valid JSON object adhering to this schema:
{
  "taskId": "${taskId}",
  "verdict": "ALIGNED" | "MISMATCH" | "INSUFFICIENT_EVIDENCE",
  "aligned": true | false,
  "decisionExplanation": {
    "summary": "One-line verification summary",
    "rationale": "Detailed analytical rationale explaining why this implementation does or does not align with requirements",
    "evidence": ["Specific diff snippet or test result line 1", "Evidence line 2"],
    "confidenceScore": 0.95
  },
  "criteriaEvaluations": [
    {
      "criterion": "Description of criterion",
      "satisfied": true | false,
      "evidence": "Specific evidence from diff"
    }
  ]
}

Return raw JSON only without markdown formatting.`;
}

/**
 * Builds the QA Reviewer prompt with bounded diff, test evidence, criteria, and scope compliance.
 * @param {object} params
 * @param {string} params.taskId
 * @param {string} params.originalRequest
 * @param {string[]} params.targetFiles
 * @param {any[]} params.criteria
 * @param {object|null} params.scopeEvaluation
 * @param {string} params.gitDiff
 * @param {object|null} params.testEvidence
 * @param {string|object|null} [params.revisionFeedback]
 * @param {object} [params.options]
 * @returns {string}
 */
function buildReviewerPrompt({
  taskId,
  originalRequest,
  targetFiles,
  criteria,
  scopeEvaluation,
  gitDiff,
  testEvidence,
  revisionFeedback = null,
  options = {}
}) {
  const diffInfo = formatDiff(gitDiff, { maxChars: options.maxDiffChars || DEFAULT_MAX_DIFF_CHARS });
  const testInfo = formatTestEvidence(testEvidence, { maxChars: options.maxTestChars || DEFAULT_MAX_TEST_CHARS });
  const scopeInfo = formatScopeInfo(scopeEvaluation);
  const feedbackSection = formatRevisionFeedback(revisionFeedback);

  return `You are the Reviewer / Quality Assurance agent.
Evaluate the implementation diff for ${targetFiles.join(', ')} against the user's original request and acceptance criteria.

Task ID: ${taskId}
Original User Request: "${originalRequest}"
Target File(s): ${targetFiles.join(', ')}

Acceptance Criteria:
${JSON.stringify(criteria, null, 2)}

${scopeInfo}

Git Diff Produced by Implementation Worker:
${diffInfo.formattedDiff}

${testInfo}
${feedbackSection}
Review Instructions:
1. Verify whether the code changes strictly fulfill the user's request without adding unnecessary or unwanted features.
2. If there are Scope Violations (unauthorized files modified or forbidden paths touched), the implementation must be marked as FAILED with isApproved: false.
3. If all acceptance criteria are met, no regressions are introduced, and verification passed, approve the task.

Return ONLY a valid JSON object adhering to this schema:
{
  "taskId": "${taskId}",
  "reviewStatus": "PASSED" or "FAILED",
  "criteriaEvaluations": [
    {
      "criterion": "Criterion description",
      "satisfied": true or false,
      "evidence": "Explanation of whether criterion was satisfied"
    }
  ],
  "qaVerdict": "Summary of code quality, scope compliance, criteria verification, and test results",
  "isApproved": true or false
}

Return raw JSON only without markdown formatting.`;
}

module.exports = {
  DEFAULT_MAX_DIFF_CHARS,
  DEFAULT_MAX_TEST_CHARS,
  DEFAULT_MAX_FEEDBACK_CHARS,
  DEFAULT_MAX_PROMPT_CHARS,
  extractChangedFilesFromDiff,
  formatDiff,
  formatTestEvidence,
  formatScopeInfo,
  formatRevisionFeedback,
  buildAnalystPrompt,
  buildWorkerPrompt,
  buildVerificationPrompt,
  buildReviewerPrompt
};
