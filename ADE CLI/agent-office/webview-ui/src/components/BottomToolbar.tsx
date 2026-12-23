import { useEffect, useRef, useState } from 'react';

import type { WorkspaceFolder } from '../hooks/useExtensionMessages.js';
import { vscode } from '../vscodeApi.js';
import { Button } from './ui/Button.js';
import { Dropdown, DropdownItem } from './ui/Dropdown.js';

interface BottomToolbarProps {
  isEditMode: boolean;
  onOpenClaude: () => void;
  onToggleEditMode: () => void;
  isSettingsOpen: boolean;
  onToggleSettings: () => void;
  onOpenService: () => void;
  isMissionsOpen?: boolean;
  onToggleMissions?: () => void;
  taskCount?: number;
  isCollaborationOpen?: boolean;
  onToggleCollaboration?: () => void;
  messageCount?: number;
  isIntelligenceOpen?: boolean;
  onToggleIntelligence?: () => void;
  isRuntimesOpen?: boolean;
  onToggleRuntimes?: () => void;
  workspaceFolders: WorkspaceFolder[];
  canLaunchAgents?: boolean;
  agentCount?: number;
  needsAttention?: boolean;
}

export function BottomToolbar({
  isEditMode,
  onOpenClaude,
  onToggleEditMode,
  isSettingsOpen,
  onToggleSettings,
  onOpenService,
  isMissionsOpen = false,
  onToggleMissions,
  taskCount = 0,
  isCollaborationOpen = false,
  onToggleCollaboration,
  messageCount = 0,
  isIntelligenceOpen = false,
  onToggleIntelligence,
  isRuntimesOpen = false,
  onToggleRuntimes,
  workspaceFolders,
  canLaunchAgents = true,
  agentCount = 0,
  needsAttention = false,
}: BottomToolbarProps) {
  const [isFolderPickerOpen, setIsFolderPickerOpen] = useState(false);
  const [isBypassMenuOpen, setIsBypassMenuOpen] = useState(false);
  const folderPickerRef = useRef<HTMLDivElement>(null);
  const pendingBypassRef = useRef(false);
  // Close folder picker / bypass menu on outside click
  useEffect(() => {
    if (!isFolderPickerOpen && !isBypassMenuOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (folderPickerRef.current && !folderPickerRef.current.contains(e.target as Node)) {
        setIsFolderPickerOpen(false);
        setIsBypassMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [isFolderPickerOpen, isBypassMenuOpen]);

  const hasMultipleFolders = workspaceFolders.length > 1;

  const handleAgentClick = () => {
    setIsBypassMenuOpen(false);
    pendingBypassRef.current = false;
    if (hasMultipleFolders) {
      setIsFolderPickerOpen((v) => !v);
    } else {
      onOpenClaude();
    }
  };

  const handleAgentHover = () => {
    if (!isFolderPickerOpen) {
      setIsBypassMenuOpen(true);
    }
  };

  const handleAgentLeave = () => {
    if (!isFolderPickerOpen) {
      setIsBypassMenuOpen(false);
    }
  };

  const handleFolderSelect = (folder: WorkspaceFolder) => {
    setIsFolderPickerOpen(false);
    const bypassPermissions = pendingBypassRef.current;
    pendingBypassRef.current = false;
    vscode.postMessage({ type: 'openClaude', folderPath: folder.path, bypassPermissions });
  };

  const handleBypassSelect = (bypassPermissions: boolean) => {
    setIsBypassMenuOpen(false);
    if (hasMultipleFolders) {
      pendingBypassRef.current = bypassPermissions;
      setIsFolderPickerOpen(true);
    } else {
      vscode.postMessage({ type: 'openClaude', bypassPermissions });
    }
  };

  return (
    <div className="absolute bottom-8 left-8 z-20 flex items-center gap-3 pixel-panel p-3">
      <div
        className="flex items-center gap-3 pr-6 mr-1 border-r-2 border-border"
        title={
          needsAttention
            ? `${agentCount.toString()} agents, approval needed`
            : `${agentCount.toString()} agents`
        }
      >
        <img
          src="/agent-office.svg"
          alt=""
          className="w-24 h-24 shrink-0"
          style={{ imageRendering: 'pixelated' }}
        />
        <span className="hidden sm:inline text-sm text-text whitespace-nowrap">Agent Office</span>
        <span className="min-w-22 text-center text-sm text-text bg-bg-dark border-2 border-border px-3 py-1">
          {agentCount}
        </span>
        {needsAttention && (
          <span
            className="text-warning leading-none"
            title="Approval needed"
            aria-label="Approval needed"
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
          </span>
        )}
      </div>
      {canLaunchAgents && (
        <div
          ref={folderPickerRef}
          className="relative"
          onMouseEnter={handleAgentHover}
          onMouseLeave={handleAgentLeave}
        >
          <Button
            variant="accent"
            size="md"
            onClick={handleAgentClick}
            className={
              isFolderPickerOpen || isBypassMenuOpen
                ? 'bg-accent-bright'
                : 'bg-accent hover:bg-accent-bright'
            }
          >
            + Agent
          </Button>
          <Dropdown isOpen={isBypassMenuOpen}>
            <DropdownItem onClick={() => handleBypassSelect(true)}>
              Skip permissions mode <span className="text-2xs text-warning">⚠</span>
            </DropdownItem>
          </Dropdown>
          <Dropdown isOpen={isFolderPickerOpen} className="min-w-128">
            {workspaceFolders.map((folder) => (
              <DropdownItem
                key={folder.path}
                onClick={() => handleFolderSelect(folder)}
                className="text-base"
              >
                {folder.name}
              </DropdownItem>
            ))}
          </Dropdown>
        </div>
      )}
      <Button
        variant={isMissionsOpen ? 'accent' : 'default'}
        size="md"
        onClick={onToggleMissions}
        title="Open ADE Mission & Task Command Center"
        className="flex items-center gap-2"
      >
        <span>Missions</span>
        {taskCount !== undefined && taskCount > 0 && (
          <span className="bg-bg-dark border border-border px-1.5 py-0.2 text-2xs text-text">
            {taskCount}
          </span>
        )}
      </Button>
      <Button
        variant={isCollaborationOpen ? 'accent' : 'default'}
        size="md"
        onClick={onToggleCollaboration}
        title="Open Multi-Agent Collaboration Center"
        className="flex items-center gap-2"
      >
        <span>🤝 Collaboration</span>
        {messageCount !== undefined && messageCount > 0 && (
          <span className="bg-bg-dark border border-border px-1.5 py-0.2 text-2xs text-text">
            {messageCount}
          </span>
        )}
      </Button>
      <Button
        variant={isIntelligenceOpen ? 'accent' : 'default'}
        size="md"
        onClick={onToggleIntelligence}
        title="Open Historical Telemetry & Intelligence Center"
        className="flex items-center gap-2"
      >
        <span>📊 Intelligence</span>
      </Button>
      <Button
        variant={isRuntimesOpen ? 'accent' : 'default'}
        size="md"
        onClick={onToggleRuntimes}
        title="Open Multi-Runtime Account & Authentication Manager"
        className="flex items-center gap-2"
      >
        <span>🛡️ Runtimes</span>
      </Button>
      <Button
        variant={isEditMode ? 'active' : 'default'}
        size="md"
        onClick={onToggleEditMode}
        title="Edit office layout"
      >
        Layout
      </Button>
      <Button
        variant={isSettingsOpen ? 'active' : 'default'}
        size="md"
        onClick={onToggleSettings}
        title="Settings"
      >
        Settings
      </Button>
      <Button variant="default" size="md" onClick={onOpenService} title="Service health and setup">
        Service
      </Button>
    </div>
  );
}
