import { useState } from 'react';

import {
  type AgentAliases,
  getApprovalItems,
  getProviderName,
} from '../agentDisplay.js';
import { getAgentNumbers } from '../agentNumbers.js';
import type { SubagentCharacter } from '../hooks/useExtensionMessages.js';
import type { OfficeState } from '../office/engine/officeState.js';
import type { ToolActivity } from '../office/types.js';
import type { ADETaskApproval } from '../task.js';
import { Button } from './ui/Button.js';

interface ApprovalInboxProps {
  officeState: OfficeState;
  agents: number[];
  agentTools: Record<number, ToolActivity[]>;
  subagentTools: Record<number, Record<string, ToolActivity[]>>;
  subagentCharacters: SubagentCharacter[];
  aliases: AgentAliases;
  onSelectAgent: (agentId: number) => void;
  taskApprovals?: ADETaskApproval[];
  onDecideApproval?: (approvalId: string, decision: 'approved' | 'rejected' | 'deferred') => void;
}

export function ApprovalInbox({
  officeState,
  agents,
  agentTools,
  subagentTools,
  subagentCharacters,
  aliases,
  onSelectAgent,
  taskApprovals = [],
  onDecideApproval,
}: ApprovalInboxProps) {
  const [open, setOpen] = useState(false);
  const toolApprovals = getApprovalItems(
    officeState,
    agentTools,
    aliases,
    subagentTools,
    subagentCharacters,
  );
  const numbers = getAgentNumbers(agents, subagentCharacters);

  const pendingTaskApprovals = taskApprovals.filter((a) => a.status === 'pending');
  const totalCount = toolApprovals.length + pendingTaskApprovals.length;

  const counts = new Map<string, number>();
  for (const id of agents) {
    const provider = getProviderName(officeState.characters.get(id));
    counts.set(provider, (counts.get(provider) ?? 0) + 1);
  }

  return (
    <div className="absolute top-8 right-8 z-30 flex flex-col items-end gap-4">
      <div className="pixel-panel p-3 flex items-center gap-4">
        {[...counts].map(([provider, count]) => (
          <button
            key={provider}
            className="bg-bg-dark border-2 border-border text-text text-2xs px-4 py-2 cursor-default"
            title={`${count.toString()} ${provider} agent${count === 1 ? '' : 's'}`}
          >
            {provider} {count}
          </button>
        ))}
        <Button
          variant={totalCount > 0 ? 'accent' : 'default'}
          size="sm"
          onClick={() => setOpen((value) => !value)}
          title="Approval inbox"
          aria-label={`${totalCount.toString()} approvals`}
          className="h-28 min-w-44 flex items-center justify-center gap-3 px-4"
        >
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path
              d="M5 8C5 5.2 7 3 10 3C13 3 15 5.2 15 8V12L17 15H3L5 12V8Z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path d="M8 17H12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <span>{totalCount}</span>
        </Button>
      </div>

      {open && (
        <div className="pixel-panel w-96 max-w-[calc(100vw_-_20px)] p-6 max-h-[75vh] overflow-y-auto">
          <div className="flex items-center justify-between gap-6 mb-6">
            <div className="text-base leading-none font-bold uppercase text-accent-bright">
              Approval Inbox
            </div>
            <Button variant="ghost" size="icon" onClick={() => setOpen(false)}>
              x
            </Button>
          </div>

          {totalCount === 0 ? (
            <div className="text-sm text-text-muted">No pending approvals or permission requests.</div>
          ) : (
            <div className="flex flex-col gap-6">
              {/* Task Administrative Approvals */}
              {pendingTaskApprovals.length > 0 && (
                <div className="flex flex-col gap-3">
                  <div className="text-2xs font-semibold uppercase text-amber-400">
                    Administrative Task Authorizations ({pendingTaskApprovals.length})
                  </div>
                  {pendingTaskApprovals.map((appr) => (
                    <div
                      key={appr.approvalId}
                      className="bg-bg-dark border-2 border-amber-500/50 p-3 text-xs flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-amber-300 uppercase text-2xs">
                          {appr.actionType.replace('_', ' ')}
                        </span>
                        <span className="text-2xs px-1.5 py-0.5 bg-amber-950 text-amber-400 border border-amber-600">
                          {appr.riskLevel}
                        </span>
                      </div>
                      <div className="text-text font-medium">{appr.actionDetails}</div>
                      <div className="text-2xs text-text-muted">
                        Task: <span className="font-mono">{appr.taskId}</span> • Req by:{' '}
                        {appr.requestedBy}
                      </div>
                      <div className="flex items-center gap-2 pt-2 border-t border-border/50">
                        <Button
                          variant="accent"
                          size="sm"
                          onClick={() => onDecideApproval?.(appr.approvalId, 'approved')}
                        >
                          Approve
                        </Button>
                        <Button
                          variant="default"
                          size="sm"
                          className="text-red-400 hover:text-red-300"
                          onClick={() => onDecideApproval?.(appr.approvalId, 'rejected')}
                        >
                          Reject
                        </Button>
                        <Button
                          variant="default"
                          size="sm"
                          onClick={() => onDecideApproval?.(appr.approvalId, 'deferred')}
                        >
                          Defer
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Tool Permission Requests */}
              {toolApprovals.length > 0 && (
                <div className="flex flex-col gap-3">
                  <div className="text-2xs font-semibold uppercase text-text-muted">
                    Agent Tool Permissions ({toolApprovals.length})
                  </div>
                  {toolApprovals.map((item) => (
                    <button
                      key={`${item.id.toString()}:${item.toolId}`}
                      className="text-left bg-bg-dark border-2 border-border hover:bg-btn-hover text-text px-4 py-3 cursor-pointer"
                      onClick={() => {
                        onSelectAgent(item.id);
                        setOpen(false);
                      }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="shrink-0 w-6 h-6 flex items-center justify-center bg-bg border border-border text-2xs leading-none">
                          {numbers.get(item.id) ?? item.id}
                        </span>
                        <span className="text-xs truncate font-medium">{item.label}</span>
                      </div>
                      {item.isSubagent && (
                        <div className="text-2xs text-text-muted truncate mt-1">
                          ↳ Sub-agent of #{numbers.get(item.parentAgentId ?? 0) ?? item.parentAgentId}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
