const THINKING_LEVELS = ['none', 'low', 'medium', 'high', 'xhigh'];
const FALLBACK_TOOL_DEFINITIONS = [
  { name: 'read', label: 'Read files', group: 'Filesystem read', description: 'Read text files and supported images from the workspace.' },
  { name: 'grep', label: 'Search file text', group: 'Filesystem read', description: 'Search file contents for matching text.' },
  { name: 'find', label: 'Find files', group: 'Filesystem read', description: 'Find files and folders by path/name.' },
  { name: 'ls', label: 'List folders', group: 'Filesystem read', description: 'List directory contents.' },
  { name: 'write', label: 'Write files', group: 'Filesystem write', description: 'Create or overwrite files.' },
  { name: 'edit', label: 'Edit files', group: 'Filesystem write', description: 'Patch existing files with exact text replacements.' },
  { name: 'bash', label: 'Shell / exec', group: 'Shell', description: 'Run terminal commands through the AI bash tool.' },
  { name: 'web_search', label: 'Web search', group: 'Web', description: 'Search the web for titles, URLs, and snippets.' },
  { name: 'web_fetch', label: 'Web fetch', group: 'Web', description: 'Fetch one URL and return cleaned readable text/markdown.' },
  { name: 'get_web', label: 'Get web compatibility', group: 'Web', description: 'Compatibility wrapper for web_search/web_fetch. Disabled automatically unless both are enabled.' },
  { name: 'browser', label: 'Browser automation', group: 'Browser', description: 'Open live pages and interact with visible controls.' }
];
const COMMAND_SUGGESTIONS = Object.freeze([
  { name: '/goal-set', description: 'Create and start a goal immediately' },
  { name: '/goals', description: 'Discuss and confirm a goal first' },
  { name: '/goals-set', description: 'Create and start a goal immediately' },
  { name: '/goal-status', description: 'Show focused goal state' },
  { name: '/goal-list', description: 'List open goals' },
  { name: '/goal-focus', description: 'Switch focused goal' },
  { name: '/goal-pause', description: 'Pause the focused goal' },
  { name: '/goal-resume', description: 'Resume a paused goal' },
  { name: '/goal-tweak', description: 'Revise the focused goal' },
  { name: '/goal-abort', description: 'Abort/archive the focused goal' },
  { name: '/goal-clear', description: 'Archive the focused goal' },
  { name: '/goal-settings', description: 'Configure goal settings' },
  { name: '/sisyphus', description: 'Discuss an ordered step-by-step goal' },
  { name: '/sisyphus-set', description: 'Start an ordered step-by-step goal immediately' },
  { name: '/skill:', description: 'Run a loaded skill', insert: '/skill:' },
  { name: '/compact', description: 'Compact the current session context' },
  { name: '/session', description: 'Show current session stats' },
  { name: '/tools', description: 'List active tools' },
  { name: '/loop-police', description: 'Show loop detection status or tune loop police' },
  { name: '/stop', description: 'Cancel the running session' }
]);
const RECENT_SESSION_LIMIT = 5;
const BOTTOM_SCROLL_THRESHOLD = 32;
const AUTO_SCROLL_SETTLE_FRAMES = 4;
const AUTO_SCROLL_INTERACTION_PAUSE_MS = 900;
const AUTO_SCROLL_PROGRAMMATIC_RESET_MS = 80;
const SESSION_REVIEW_STORAGE_KEY = 'yolo-session-reviews';
const SESSION_REVIEW_LIMIT = 500;
const DEFAULT_COMPACTION_SETTINGS = Object.freeze({ enabled: true, reserveTokens: 32_000, keepRecentTokens: 20_000 });
const CHAT_HISTORY_PAGE_SIZE = 80;
const SESSION_REMOVE_ARM_MS = 2500;
const MESSAGE_TEXT_COLLAPSE_CHARS = 24_000;
const THINKING_TEXT_COLLAPSE_CHARS = 12_000;
const MESSAGE_PREVIEW_HEAD_CHARS = 12_000;
const MESSAGE_PREVIEW_TAIL_CHARS = 6_000;

// ---- SVG icon system (Kern) ----
// One consistent line-icon vocabulary: 16x16 viewBox, 1.5px stroke, round
// caps/joins, color inherited from currentColor so hover/active/muted
// states keep working. No unicode glyph icons in the chrome.
const ICONS = Object.freeze({
  sessions: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.75" y="2.75" width="10.5" height="4.25" rx="1.5"/><path d="M5.25 7v1.5L7 7"/><rect x="2.75" y="9.25" width="10.5" height="4" rx="1.5"/></svg>',
  folder: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.25 11.75V4.25c0-.83.67-1.5 1.5-1.5h2.6c.44 0 .86.19 1.15.53l.9 1.04c.29.33.7.53 1.14.53h2.71c.83 0 1.5.67 1.5 1.5v5.4c0 .83-.67 1.5-1.5 1.5h-8.5c-.83 0-1.5-.67-1.5-1.5z"/></svg>',
  sliders: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.25 3.25h3.75M9.75 3.25h4M8 2.25v2"/><path d="M2.25 8h2M7.25 8h6.5M5.75 7v2"/><path d="M2.25 12.75h6M11.25 12.75h2.5M10 11.75v2"/></svg>',
  theme: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 2.75a5.25 5.25 0 0 1 0 10.5z" fill="currentColor" stroke="none"/></svg>',
  terminal: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.75" width="12" height="10.5" rx="1.75"/><path d="M4.75 6.25l2.25 2.25-2.25 2.25"/><path d="M8.75 10.75h2.5"/></svg>',
  git: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="2" x2="4" y2="10"/><circle cx="4" cy="12" r="2"/><circle cx="12" cy="4" r="2"/><path d="M12 6a6 6 0 0 1-6 6"/></svg>',
  checkpoints: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 8a6 6 0 1 0 6-6 6.5 6.5 0 0 0-4.49 1.83L2 5.33"/><path d="M2 2v3.33h3.33"/></svg>',
  eye: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.75 8c1.4-2.5 3.6-4.25 6.25-4.25S12.85 5.5 14.25 8c-1.4 2.5-3.6 4.25-6.25 4.25S3.15 10.5 1.75 8z"/><circle cx="8" cy="8" r="1.9"/></svg>',
  refresh: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 8a6 6 0 1 1-6-6 6.5 6.5 0 0 1 4.49 1.83L14 5.33"/><path d="M14 2v3.33h-3.33"/></svg>',
  x: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  'chevron-right': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5l5 4.5-5 4.5"/></svg>',
  'chevron-up': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 10.5L8 6l4.5 4.5"/></svg>',
  'chevron-down': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5.5L8 10l4.5-4.5"/></svg>',
  'folder-plus': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.25 11.75V4.25c0-.83.67-1.5 1.5-1.5h2.6c.44 0 .86.19 1.15.53l.9 1.04c.29.33.7.53 1.14.53h2.71c.83 0 1.5.67 1.5 1.5v5.4c0 .83-.67 1.5-1.5 1.5h-8.5c-.83 0-1.5-.67-1.5-1.5z"/><path d="M8 7.5v3.5M6.25 9.25h3.5"/></svg>',
  'external-link': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 8.75v3.5a1.25 1.25 0 0 1-1.25 1.25H4.25A1.25 1.25 0 0 1 3 12.25v-7A1.25 1.25 0 0 1 4.25 4h3.5"/><path d="M6.75 9.25l7-7"/><path d="M10.25 2.25h3.5v3.5"/></svg>',
  'arrow-down': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.75v9.5"/><path d="M4.25 8.75L8 12.5l3.75-3.75"/></svg>',
  circle: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5"/></svg>',
  'circle-half': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5"/><path d="M8 3a5 5 0 0 1 0 10z" fill="currentColor" stroke="none"/></svg>',
  check: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.75l2.75 2.75 6.25-6.5"/></svg>',
  minus: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8h9"/></svg>'
});

function icon(name) {
  return ICONS[name] || '';
}

const state = {
  settings: {},
  homeBaseRoot: '',
  workspaceRoot: '',
  sessions: [],
  sessionReviews: loadSessionReviews(),
  reviewBaselineReady: false,
  activeSessionId: '',
  activeSession: null,
  busy: false,
  currentAssistant: null,
  stickToBottom: true,
  autoScroll: {
    frameId: 0,
    framesRemaining: 0,
    force: false,
    pendingSticky: false,
    programmatic: false,
    programmaticTimer: 0,
    userInteracting: false,
    interactionTimer: 0
  },
  chatRender: {
    items: [],
    renderedStart: 0,
    partialAssistantText: '',
    partialAssistantThinkingText: '',
    renderingHistory: false
  },
  queues: { steering: [], followUp: [] },
  concurrency: { maxConcurrency: 2, runningCount: 0, runningSessions: [], canStart: true, pendingText: '' },
  quota: null,
  skills: { skills: [], diagnostics: [], extraDirs: [], skillDirs: [], loading: false, error: '' },
  filePicker: { open: false, mode: 'file', query: '', results: [], selectedIndex: 0, anchor: null, requestId: 0 },
  sessionBrowser: { query: '', sortKey: 'date', sortDir: 'desc', tab: 'all' },
  sidebarCollapsed: localStorage.getItem('yolo-sidebar-collapsed') === 'true',
  theme: localStorage.getItem('yolo-theme') || document.documentElement.dataset.theme || 'dark',
  updates: { type: 'idle', message: 'Updates are idle.', checking: false },
  customCommands: [],
  composerImages: [],
  skillsQuery: '',
  agentMode: localStorage.getItem('yolo-agent-mode') || 'chat',
  explorer: { open: false, expanded: new Set(), dirty: new Set(), activePath: '', cache: new Map() }
};

const els = {
  appShell: document.querySelector('.app-shell'),
  workspaceWrap: document.querySelector('.workspace-wrap'),
  composerWrap: document.querySelector('.composer-wrap'),
  workspaceSelect: document.getElementById('workspaceSelect'),
  workspacePath: document.getElementById('workspacePath'),
  chatWorkspaceName: document.getElementById('chatWorkspaceName'),
  chatWorkspacePath: document.getElementById('chatWorkspacePath'),
  modelName: document.getElementById('modelName'),
  statusIndicator: document.getElementById('statusIndicator'),
  statusLight: document.getElementById('statusLight'),
  statusText: document.getElementById('statusText'),
  sessionMetrics: document.getElementById('sessionMetrics'),
  contextUsageText: document.getElementById('contextUsageText'),
  tokenUsageText: document.getElementById('tokenUsageText'),
  thinkingLevelSelect: document.getElementById('thinkingLevelSelect'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  messages: document.getElementById('messages'),
  returnToBottomBtn: document.getElementById('returnToBottomBtn'),
  queuePanel: document.getElementById('queuePanel'),
  filePicker: document.getElementById('filePicker'),
  sessionsList: document.getElementById('sessionsList'),
  newSessionBtn: document.getElementById('newSessionBtn'),
  collapseSidebarBtn: document.getElementById('collapseSidebarBtn'),
  sessionsPaneBtn: document.getElementById('sessionsPaneBtn'),
  sessionsModal: document.getElementById('sessionsModal'),
  closeSessionsBtn: document.getElementById('closeSessionsBtn'),
  newSessionFromPaneBtn: document.getElementById('newSessionFromPaneBtn'),
  sessionsSearchInput: document.getElementById('sessionsSearchInput'),
  sessionsTabs: [...document.querySelectorAll('.sessions-tab')],
  sessionsPanels: [...document.querySelectorAll('.sessions-tab-panel')],
  allSessionsList: document.getElementById('allSessionsList'),
  runningSessionsStatus: document.getElementById('runningSessionsStatus'),
  runningSessionsList: document.getElementById('runningSessionsList'),
  refreshRunningSessionsBtn: document.getElementById('refreshRunningSessionsBtn'),
  skillsPaneBtn: document.getElementById('skillsPaneBtn'),
  logsBtn: document.getElementById('logsBtn'),
  checkUpdatesBtn: document.getElementById('checkUpdatesBtn'),
  updatesStatus: document.getElementById('updatesStatus'),
  skillsModal: document.getElementById('skillsModal'),
  closeSkillsBtn: document.getElementById('closeSkillsBtn'),
  refreshSkillsBtn: document.getElementById('refreshSkillsBtn'),
  saveSkillDirsBtn: document.getElementById('saveSkillDirsBtn'),
  skillsList: document.getElementById('skillsList'),
  skillsSearchInput: document.getElementById('skillsSearchInput'),
  skillsStatus: document.getElementById('skillsStatus'),
  skillsDirsSummary: document.getElementById('skillsDirsSummary'),
  skillsExtraDirsInput: document.getElementById('skillsExtraDirsInput'),
  toolsList: document.getElementById('toolsList'),
  toolsStatus: document.getElementById('toolsStatus'),
  promptInput: document.getElementById('promptInput'),
  sendBtn: document.getElementById('sendBtn'),
  setGoalBtn: document.getElementById('setGoalBtn'),
  followUpBtn: document.getElementById('followUpBtn'),
  cancelBtn: document.getElementById('cancelBtn'),
  chooseWorkspaceBtn: document.getElementById('chooseWorkspaceBtn'),
  revealWorkspaceBtn: document.getElementById('revealWorkspaceBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  resetBtn: document.getElementById('resetBtn'),
  settingsModal: document.getElementById('settingsModal'),
  settingsTabs: [...document.querySelectorAll('.settings-tab')],
  settingsPanels: [...document.querySelectorAll('.settings-panel')],
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  cancelSettingsBtn: document.getElementById('cancelSettingsBtn'),
  saveSettingsBtn: document.getElementById('saveSettingsBtn'),
  apiBaseUrlInput: document.getElementById('apiBaseUrlInput'),
  apiKeyInput: document.getElementById('apiKeyInput'),
  apiKeyStatus: document.getElementById('apiKeyStatus'),
  clearApiKeyBtn: document.getElementById('clearApiKeyBtn'),
  modelInput: document.getElementById('modelInput'),
  settingsThinkingLevelInput: document.getElementById('settingsThinkingLevelInput'),
  compatibilityPresetInput: document.getElementById('compatibilityPresetInput'),
  maxConcurrencyInput: document.getElementById('maxConcurrencyInput'),
  compactionEnabledInput: document.getElementById('compactionEnabledInput'),
  compactionReserveTokensInput: document.getElementById('compactionReserveTokensInput'),
  compactionKeepRecentTokensInput: document.getElementById('compactionKeepRecentTokensInput'),
  guardrailsModeInput: document.getElementById('guardrailsModeInput'),
  concurrencyModal: document.getElementById('concurrencyModal'),
  concurrencyModalSummary: document.getElementById('concurrencyModalSummary'),
  concurrencyBlockersList: document.getElementById('concurrencyBlockersList'),
  closeConcurrencyBtn: document.getElementById('closeConcurrencyBtn'),
  cancelConcurrencyBtn: document.getElementById('cancelConcurrencyBtn'),
  openSessionManagementBtn: document.getElementById('openSessionManagementBtn'),
  checkpointsBtn: document.getElementById('checkpointsBtn'),
  checkpointsModal: document.getElementById('checkpointsModal'),
  closeCheckpointsBtn: document.getElementById('closeCheckpointsBtn'),
  closeCheckpointsFooterBtn: document.getElementById('closeCheckpointsFooterBtn'),
  refreshCheckpointsBtn: document.getElementById('refreshCheckpointsBtn'),
  checkpointsList: document.getElementById('checkpointsList'),
  checkpointsStatus: document.getElementById('checkpointsStatus'),
  mcpStatus: document.getElementById('mcpStatus'),
  mcpList: document.getElementById('mcpList'),
  refreshMcpBtn: document.getElementById('refreshMcpBtn'),
  enableAllMcpBtn: document.getElementById('enableAllMcpBtn'),
  editReviewInput: document.getElementById('editReviewInput'),
  saveSkillBtn: document.getElementById('saveSkillBtn'),
  saveSkillModal: document.getElementById('saveSkillModal'),
  closeSaveSkillBtn: document.getElementById('closeSaveSkillBtn'),
  cancelSaveSkillBtn: document.getElementById('cancelSaveSkillBtn'),
  confirmSaveSkillBtn: document.getElementById('confirmSaveSkillBtn'),
  skillNameInput: document.getElementById('skillNameInput'),
  skillDescriptionInput: document.getElementById('skillDescriptionInput'),
  saveSkillStatus: document.getElementById('saveSkillStatus'),
  gitBtn: document.getElementById('gitBtn'),
  gitModal: document.getElementById('gitModal'),
  closeGitBtn: document.getElementById('closeGitBtn'),
  closeGitFooterBtn: document.getElementById('closeGitFooterBtn'),
  refreshGitBtn: document.getElementById('refreshGitBtn'),
  gitModalSubtitle: document.getElementById('gitModalSubtitle'),
  gitStatusBody: document.getElementById('gitStatusBody'),
  terminalBtn: document.getElementById('terminalBtn'),
  terminalPanel: document.getElementById('terminalPanel'),
  terminalCloseBtn: document.getElementById('terminalCloseBtn'),
  terminalClearBtn: document.getElementById('terminalClearBtn'),
  terminalOutput: document.getElementById('terminalOutput'),
  terminalInput: document.getElementById('terminalInput'),
  composerImages: document.getElementById('composerImages'),
  reviewToggleBtn: document.getElementById('reviewToggleBtn'),
  reviewToggleState: document.getElementById('reviewToggleState'),
  cacheUsageText: document.getElementById('cacheUsageText'),
  quotaUsageText: document.getElementById('quotaUsageText'),
  quotaModeAutoBtn: document.getElementById('quotaModeAutoBtn'),
  quotaModeManualBtn: document.getElementById('quotaModeManualBtn'),
  quotaAutoPane: document.getElementById('quotaAutoPane'),
  quotaPlanSelect: document.getElementById('quotaPlanSelect'),
  quotaCustomUnitsField: document.getElementById('quotaCustomUnitsField'),
  quotaCustomUnitsInput: document.getElementById('quotaCustomUnitsInput'),
  quotaUsageSummary: document.getElementById('quotaUsageSummary'),
  quotaRefreshBtn: document.getElementById('quotaRefreshBtn'),
  quotaManualNote: document.getElementById('quotaManualNote'),
  modeChatBtn: document.getElementById('modeChatBtn'),
  modeAgentBtn: document.getElementById('modeAgentBtn'),
  modePlanBtn: document.getElementById('modePlanBtn'),
  contextWindowSelect: document.getElementById('contextWindowSelect'),
  customContextWindowField: document.getElementById('customContextWindowField'),
  customContextWindowInput: document.getElementById('customContextWindowInput'),
  maxTokensInput: document.getElementById('maxTokensInput'),
  smartContextInput: document.getElementById('smartContextInput'),
  sharpModeInput: document.getElementById('sharpModeInput'),
  usageInsightsBody: document.getElementById('usageInsightsBody'),
  explorerPanel: document.getElementById('explorerPanel'),
  explorerTree: document.getElementById('explorerTree'),
  explorerWorkspaceName: document.getElementById('explorerWorkspaceName'),
  explorerRefreshBtn: document.getElementById('explorerRefreshBtn'),
  explorerCloseBtn: document.getElementById('explorerCloseBtn'),
  explorerToggleBtn: document.getElementById('explorerToggleBtn'),
  fileViewerModal: document.getElementById('fileViewerModal'),
  fileViewerBody: document.getElementById('fileViewerBody'),
  fileViewerCloseBtn: document.getElementById('fileViewerCloseBtn'),
  fileViewerCloseFooterBtn: document.getElementById('fileViewerCloseFooterBtn'),
  railSessionsViewBtn: document.getElementById('railSessionsViewBtn'),
  railFilesViewBtn: document.getElementById('railFilesViewBtn'),
  sideSessions: document.getElementById('sideSessions'),
  chatPage: document.getElementById('chatPage'),
  settingsPage: document.getElementById('settingsPage'),
  appearanceThemeBtn: document.getElementById('appearanceThemeBtn'),
  appearanceThemeStatus: document.getElementById('appearanceThemeStatus')
};

init();

async function init() {
  applyTheme(state.theme);
  applySidebarState();
  bindEvents();
  setInterval(renderSessions, 60_000);
  window.yolo.onAgentEvent((event) => {
    try {
      handleAgentEvent(event);
    } catch (error) {
      console.error('Failed to render agent event', event, error);
      setStatus(`Event render error: ${error?.message || String(error)}`);
    }
  });

  if (typeof window.yolo.onUpdateEvent === 'function') {
    window.yolo.onUpdateEvent((event) => handleUpdateEvent(event));
  }

  if (typeof window.yolo.getUpdateStatus === 'function') {
    window.yolo.getUpdateStatus()
      .then((status) => handleUpdateEvent(status))
      .catch(() => {});
  }

  try {
    const bootstrap = await window.yolo.bootstrap();
    state.settings = bootstrap.settings || {};
    state.concurrency.maxConcurrency = normalizeMaxConcurrency(state.settings.maxConcurrency);
    window.yolo.getQuotaState().then(updateQuotaSnapshot).catch(() => {});
    state.homeBaseRoot = bootstrap.homeBaseRoot || '';
    state.workspaceRoot = bootstrap.workspaceRoot || '';
    applySessionPayload(bootstrap);
    renderMessagesFromHistory(bootstrap.active?.messages || [], {
      partialAssistantText: bootstrap.active?.partialAssistantText || '',
      partialAssistantThinkingText: bootstrap.active?.partialAssistantThinkingText || ''
    });
    renderChrome();
    welcomeSkillsCache = { sessionId: '', skills: [] };
    renderWelcomeSkills();
    loadCustomCommandsIntoState();
    refreshGitButtonVisibility();
    syncReviewToggleState();
  } catch (error) {
    setStatus(error.message || 'Failed to load app');
  }
}

function bindEvents() {
  els.promptInput.spellcheck = false;
  els.promptInput.setAttribute('spellcheck', 'false');

  els.sendBtn.addEventListener('click', primaryAction);
  els.setGoalBtn.addEventListener('click', prefixGoalCommand);
  els.followUpBtn.addEventListener('click', () => queuePrompt('followUp'));
  els.cancelBtn.addEventListener('click', cancelRun);
  els.messages.addEventListener('scroll', handleMessagesScroll, { passive: true });
  els.messages.addEventListener('wheel', markMessagesUserInteraction, { passive: true });
  els.messages.addEventListener('touchmove', markMessagesUserInteraction, { passive: true });
  els.messages.addEventListener('pointerdown', markMessagesUserInteraction, { passive: true });
  if (els.returnToBottomBtn) els.returnToBottomBtn.addEventListener('click', () => scrollToBottom({ force: true }));
  if (els.composerWrap && 'ResizeObserver' in window) {
    new ResizeObserver(() => {
      updateReturnToBottomButton();
      scrollToBottom();
    }).observe(els.composerWrap);
  }
  window.addEventListener('resize', () => {
    updateReturnToBottomButton();
    scrollToBottom();
    renderWorkspaceSelect();
  });
  els.promptInput.addEventListener('input', () => {
    autoGrowPrompt();
    updateFilePickerFromCaret();
  });
  els.promptInput.addEventListener('paste', pastePlainText);
  els.promptInput.addEventListener('dragover', (event) => {
    if ([...(event.dataTransfer?.types || [])].includes('Files')) event.preventDefault();
  });
  els.promptInput.addEventListener('drop', (event) => {
    const files = [...(event.dataTransfer?.files || [])].filter((file) => file.type.startsWith('image/'));
    if (files.length === 0) return;
    event.preventDefault();
    for (const file of files) addComposerImage(file);
  });
  els.promptInput.addEventListener('keydown', (event) => {
    if (handleFilePickerKeydown(event)) return;

    if (event.key === 'Escape' && state.busy) {
      event.preventDefault();
      cancelRun();
      return;
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (state.busy && event.altKey) queuePrompt('followUp');
      else primaryAction();
    }
  });

  document.addEventListener('selectionchange', () => {
    if (document.activeElement === els.promptInput) updateFilePickerFromCaret();
  });

  document.addEventListener('mousedown', (event) => {
    if (!els.filePicker.contains(event.target) && !els.promptInput.contains(event.target)) hideFilePicker();
    if (!getSessionContextMenu()?.contains(event.target)) hideSessionContextMenu();
  });
  document.addEventListener('click', handleCodeCopyClick);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isSessionContextMenuOpen()) {
      event.preventDefault();
      hideSessionContextMenu();
      return;
    }

    if (event.key === 'Escape' && state.busy && !els.promptInput.contains(event.target)) {
      event.preventDefault();
      cancelRun();
    }
  });

  bindExamplePrompts(document);

  els.newSessionBtn.addEventListener('click', createNewSession);
  if (els.collapseSidebarBtn) els.collapseSidebarBtn.addEventListener('click', toggleSidebar);
  if (els.railSessionsViewBtn) els.railSessionsViewBtn.addEventListener('click', () => setSideView('sessions'));
  if (els.railFilesViewBtn) els.railFilesViewBtn.addEventListener('click', () => setSideView('files'));
  if (els.appearanceThemeBtn) els.appearanceThemeBtn.addEventListener('click', toggleTheme);
  if (els.quotaModeAutoBtn) els.quotaModeAutoBtn.addEventListener('click', () => { setQuotaMode('auto'); });
  if (els.quotaModeManualBtn) els.quotaModeManualBtn.addEventListener('click', () => { setQuotaMode('manual'); });
  if (els.quotaPlanSelect) els.quotaPlanSelect.addEventListener('change', () => {
    if (els.quotaCustomUnitsField) els.quotaCustomUnitsField.hidden = els.quotaPlanSelect.value !== 'custom';
  });
  if (els.quotaRefreshBtn) els.quotaRefreshBtn.addEventListener('click', async () => {
    els.quotaRefreshBtn.disabled = true;
    try {
      updateQuotaSnapshot(await window.yolo.refreshQuotaUsage());
    } catch (error) {
      setStatus(error?.message || 'Failed to fetch usage');
    } finally {
      els.quotaRefreshBtn.disabled = false;
    }
  });
  if (els.workspaceSelect) els.workspaceSelect.addEventListener('change', handleWorkspaceSelectChange);
  if (els.sessionsPaneBtn) els.sessionsPaneBtn.addEventListener('click', () => openSessionsPane());
  if (els.closeSessionsBtn) els.closeSessionsBtn.addEventListener('click', closeSessionsPane);
  if (els.newSessionFromPaneBtn) els.newSessionFromPaneBtn.addEventListener('click', async () => {
    await createNewSession();
    closeSessionsPane();
  });
  if (els.sessionsSearchInput) els.sessionsSearchInput.addEventListener('input', () => {
    state.sessionBrowser.query = els.sessionsSearchInput.value;
    renderAllSessions();
  });
  els.sessionsTabs.forEach((button) => {
    button.addEventListener('click', () => setSessionsTab(button.dataset.sessionsTab || 'all'));
  });
  if (els.refreshRunningSessionsBtn) els.refreshRunningSessionsBtn.addEventListener('click', refreshConcurrencyState);
  if (els.skillsPaneBtn) els.skillsPaneBtn.addEventListener('click', openSkillsPane);
  if (els.logsBtn) els.logsBtn.addEventListener('click', openLogs);
  if (els.checkUpdatesBtn) els.checkUpdatesBtn.addEventListener('click', checkForUpdates);
  if (els.closeSkillsBtn) els.closeSkillsBtn.addEventListener('click', closeSkillsPane);
  if (els.refreshSkillsBtn) els.refreshSkillsBtn.addEventListener('click', loadSkillsPane);
  if (els.saveSkillDirsBtn) els.saveSkillDirsBtn.addEventListener('click', saveSkillDirs);
  els.settingsTabs.forEach((button) => {
    button.addEventListener('click', () => setSettingsTab(button.dataset.settingsTab || 'model'));
  });
  if (els.sessionsModal) els.sessionsModal.addEventListener('mousedown', (event) => {
    if (event.target === els.sessionsModal) closeSessionsPane();
  });
  if (els.skillsModal) els.skillsModal.addEventListener('mousedown', (event) => {
    if (event.target === els.skillsModal) closeSkillsPane();
  });
  if (els.settingsModal) els.settingsModal.addEventListener('mousedown', (event) => {
    if (event.target === els.settingsModal) closeSettings();
  });
  // Settings is an embedded page now — Escape returns to chat.
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && els.settingsPage && !els.settingsPage.classList.contains('hidden')) {
      if (document.activeElement && els.settingsPage.contains(document.activeElement)) return;
      closeSettings();
    }
  });
  if (els.concurrencyModal) els.concurrencyModal.addEventListener('mousedown', (event) => {
    if (event.target === els.concurrencyModal) closeConcurrencyModal();
  });
  if (els.closeConcurrencyBtn) els.closeConcurrencyBtn.addEventListener('click', closeConcurrencyModal);
  if (els.cancelConcurrencyBtn) els.cancelConcurrencyBtn.addEventListener('click', closeConcurrencyModal);
  if (els.openSessionManagementBtn) els.openSessionManagementBtn.addEventListener('click', () => {
    closeConcurrencyModal();
    openSessionsPane('running');
  });
  if (els.checkpointsBtn) els.checkpointsBtn.addEventListener('click', openCheckpointsModal);
  if (els.reviewToggleBtn) els.reviewToggleBtn.addEventListener('click', toggleEditReview);
  for (const [button, mode] of [[els.modeChatBtn, 'chat'], [els.modeAgentBtn, 'agent'], [els.modePlanBtn, 'plan']]) {
    if (!button) continue;
    button.addEventListener('click', () => setAgentMode(mode));
  }
  syncModePills();
  if (els.closeCheckpointsBtn) els.closeCheckpointsBtn.addEventListener('click', closeCheckpointsModal);
  if (els.closeCheckpointsFooterBtn) els.closeCheckpointsFooterBtn.addEventListener('click', closeCheckpointsModal);
  if (els.refreshCheckpointsBtn) els.refreshCheckpointsBtn.addEventListener('click', () => renderCheckpoints());
  if (els.checkpointsModal) els.checkpointsModal.addEventListener('mousedown', (event) => {
    if (event.target === els.checkpointsModal) closeCheckpointsModal();
  });
  if (els.refreshMcpBtn) els.refreshMcpBtn.addEventListener('click', loadMcpPane);
  if (els.skillsSearchInput) {
    els.skillsSearchInput.addEventListener('input', () => {
      state.skillsQuery = els.skillsSearchInput.value;
      renderSkillsPane();
    });
    els.skillsSearchInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      els.skillsSearchInput.value = '';
      state.skillsQuery = '';
      renderSkillsPane();
    });
  }
  if (els.gitBtn) els.gitBtn.addEventListener('click', openGitModal);
  if (els.closeGitBtn) els.closeGitBtn.addEventListener('click', closeGitModal);
  if (els.closeGitFooterBtn) els.closeGitFooterBtn.addEventListener('click', closeGitModal);
  if (els.refreshGitBtn) els.refreshGitBtn.addEventListener('click', () => renderGitStatus());
  if (els.gitModal) els.gitModal.addEventListener('mousedown', (event) => {
    if (event.target === els.gitModal) closeGitModal();
  });
  if (els.terminalBtn) els.terminalBtn.addEventListener('click', toggleTerminalPanel);
  if (els.terminalCloseBtn) els.terminalCloseBtn.addEventListener('click', toggleTerminalPanel);
  if (els.terminalClearBtn) els.terminalClearBtn.addEventListener('click', () => {
    if (els.terminalOutput) els.terminalOutput.textContent = '';
  });
  if (els.terminalInput) els.terminalInput.addEventListener('keydown', async (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const command = els.terminalInput.value.trim();
    if (!command) return;
    els.terminalInput.value = '';
    await runTerminalCommand(command);
  });
  if (window.yolo?.onTerminalEvent) {
    window.yolo.onTerminalEvent((event) => {
      if (event?.type === 'output' && els.terminalOutput) {
        appendTerminalOutput(event.chunk || '');
      }
    });
  }
  if (els.saveSkillBtn) els.saveSkillBtn.addEventListener('click', openSaveSkillModal);
  if (els.closeSaveSkillBtn) els.closeSaveSkillBtn.addEventListener('click', closeSaveSkillModal);
  if (els.cancelSaveSkillBtn) els.cancelSaveSkillBtn.addEventListener('click', closeSaveSkillModal);
  if (els.confirmSaveSkillBtn) els.confirmSaveSkillBtn.addEventListener('click', confirmSaveSkill);
  if (els.saveSkillModal) els.saveSkillModal.addEventListener('mousedown', (event) => {
    if (event.target === els.saveSkillModal) closeSaveSkillModal();
  });
  if (els.enableAllMcpBtn) els.enableAllMcpBtn.addEventListener('click', async () => {
    const servers = await window.yolo.listMcpServers(state.activeSessionId).catch(() => []);
    const disabled = (servers || []).filter((server) => !server.enabled);
    if (!disabled.length) return;
    els.enableAllMcpBtn.disabled = true;
    try {
      let latest = servers;
      for (const server of disabled) {
        latest = await window.yolo.setMcpServerEnabled(state.activeSessionId, server.name, true);
      }
      renderMcpList(Array.isArray(latest) ? latest : []);
      setStatus(`Enabled ${disabled.length} MCP server(s) — their tools join new sessions`);
    } catch (error) {
      setStatus(displayError(error));
    } finally {
      els.enableAllMcpBtn.disabled = false;
    }
  });

  els.chooseWorkspaceBtn.addEventListener('click', chooseWorkspace);
  els.revealWorkspaceBtn.addEventListener('click', () => window.yolo.revealWorkspace());
  els.thinkingLevelSelect.addEventListener('change', updateSessionThinkingLevel);
  els.settingsBtn.addEventListener('click', () => openSettings('model'));
  if (els.themeToggleBtn) els.themeToggleBtn.addEventListener('click', toggleTheme);
  els.closeSettingsBtn.addEventListener('click', closeSettings);
  els.cancelSettingsBtn.addEventListener('click', closeSettings);

  els.saveSettingsBtn.addEventListener('click', saveSettings);
  if (els.contextWindowSelect) els.contextWindowSelect.addEventListener('change', syncCustomContextField);
  if (els.explorerToggleBtn) els.explorerToggleBtn.addEventListener('click', toggleExplorerPanel);
  if (els.explorerCloseBtn) els.explorerCloseBtn.addEventListener('click', () => setSideView('sessions'));
  if (els.explorerRefreshBtn) els.explorerRefreshBtn.addEventListener('click', () => refreshExplorer({ deep: true }));
  if (els.fileViewerCloseBtn) els.fileViewerCloseBtn.addEventListener('click', closeFileViewer);
  if (els.fileViewerCloseFooterBtn) els.fileViewerCloseFooterBtn.addEventListener('click', closeFileViewer);
  if (els.fileViewerModal) els.fileViewerModal.addEventListener('mousedown', (event) => {
    if (event.target === els.fileViewerModal) closeFileViewer();
  });
  if (els.clearApiKeyBtn) els.clearApiKeyBtn.addEventListener('click', clearApiKey);
  els.resetBtn.addEventListener('click', async () => {
    if (state.busy) {
      await cancelRun();
      setStatus('Cancelling. Reset after it stops.');
      return;
    }

    const payload = await window.yolo.resetChat(state.activeSessionId);
    applySessionPayload(payload);
    state.currentAssistant = null;
    state.queues = { steering: [], followUp: [] };
    state.activeSession = { ...(state.activeSession || {}), title: 'New chat', busy: false };
    state.sessions = state.sessions.map((session) => session.id === state.activeSessionId ? { ...session, title: 'New chat', busy: false } : session);
    renderQueue();
    clearMessages();
    renderSessions();
    setStatus('Session reset');
  });
}

function bindExamplePrompts(root) {
  root.querySelectorAll('.example-prompt').forEach((button) => {
    button.addEventListener('click', () => {
      setPromptText(button.textContent.trim());
      autoGrowPrompt();
      focusPromptEnd();
    });
  });
}

function getPromptText() {
  const clone = els.promptInput.cloneNode(true);
  clone.querySelectorAll('.file-pill').forEach((pill) => {
    pill.replaceWith(document.createTextNode(`@${pill.dataset.path || pill.textContent || ''}`));
  });
  return extractEditorText(clone, clone).replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n');
}

function extractEditorText(node, root) {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  if (node.tagName === 'BR') return '\n';

  let text = '';
  node.childNodes.forEach((child) => {
    text += extractEditorText(child, root);
  });

  if (node !== root && ['DIV', 'P'].includes(node.tagName) && text && !text.endsWith('\n')) {
    text += '\n';
  }
  return text;
}

function setPromptText(text) {
  hideFilePicker();
  els.promptInput.textContent = String(text || '');
}

function prefixGoalCommand() {
  const text = getPromptText().trim();
  const goalPrefix = /^\/(?:goals-set|goal-set)(?:\s+|$)/i.test(text);
  setPromptText(goalPrefix ? text.replace(/^(\/(?:goals-set|goal-set))$/i, '$1 ') : text ? `/goals-set ${text}` : '/goals-set ');
  autoGrowPrompt();
  focusPromptEnd();
}

function clearPrompt() {
  hideFilePicker();
  els.promptInput.innerHTML = '';
}

function focusPromptEnd() {
  els.promptInput.focus();
  const range = document.createRange();
  range.selectNodeContents(els.promptInput);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function pastePlainText(event) {
  const images = collectClipboardImages(event.clipboardData);
  if (images.length > 0) {
    event.preventDefault();
    for (const image of images) addComposerImage(image);
    return;
  }
  event.preventDefault();
  const text = event.clipboardData?.getData('text/plain') || '';
  insertTextAtCaret(text);
  autoGrowPrompt();
  updateFilePickerFromCaret();
}

// ---- Run modes: Chat (ask), Agent (autonomous + live plan), Plan (approve first) ----

function setAgentMode(mode) {
  const next = ['chat', 'agent', 'plan'].includes(mode) ? mode : 'chat';
  state.agentMode = next;
  localStorage.setItem('yolo-agent-mode', next);
  syncModePills();
  const hint = next === 'agent'
    ? 'Agent mode — autonomous run with a live plan you can steer'
    : next === 'plan'
      ? 'Plan mode — the agent drafts a megaplan; you approve before it executes'
      : 'Chat mode';
  setStatus(hint);
}

function syncModePills() {
  for (const [button, mode] of [[els.modeChatBtn, 'chat'], [els.modeAgentBtn, 'agent'], [els.modePlanBtn, 'plan']]) {
    if (!button) continue;
    const active = state.agentMode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  }
}

// ---- composer image attachments ----

const MAX_COMPOSER_IMAGES = 4;
const MAX_COMPOSER_IMAGE_BYTES = 5 * 1024 * 1024;

function collectClipboardImages(clipboardData) {
  const files = [];
  if (!clipboardData?.items) return files;
  for (const item of clipboardData.items) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file && file.size <= MAX_COMPOSER_IMAGE_BYTES) files.push(file);
    }
  }
  return files;
}

function addComposerImage(file) {
  if (!state.composerImages) state.composerImages = [];
  if (state.composerImages.length >= MAX_COMPOSER_IMAGES) {
    setStatus(`Up to ${MAX_COMPOSER_IMAGES} images per message.`);
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    state.composerImages.push({ dataUrl: String(reader.result || '') });
    renderComposerImages();
    setStatus('Image attached');
  };
  reader.readAsDataURL(file);
}

function renderComposerImages() {
  if (!els.composerImages) return;
  els.composerImages.innerHTML = '';
  const images = state.composerImages || [];
  els.composerImages.classList.toggle('hidden', images.length === 0);
  images.forEach((image, index) => {
    const chip = document.createElement('div');
    chip.className = 'composer-image-chip';
    const thumb = document.createElement('img');
    thumb.src = image.dataUrl;
    thumb.alt = 'Attached image';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'composer-image-remove';
    remove.innerHTML = icon('x');
    remove.title = 'Remove image';
    remove.addEventListener('click', () => {
      state.composerImages.splice(index, 1);
      renderComposerImages();
    });
    chip.appendChild(thumb);
    chip.appendChild(remove);
    els.composerImages.appendChild(chip);
  });
}

function clearComposerImages() {
  state.composerImages = [];
  renderComposerImages();
}

function insertTextAtCaret(text) {
  const selection = window.getSelection();
  if (!selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function handleFilePickerKeydown(event) {
  if (!state.filePicker.open) return false;

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const direction = event.key === 'ArrowDown' ? 1 : -1;
    const count = Math.max(1, state.filePicker.results.length);
    state.filePicker.selectedIndex = (state.filePicker.selectedIndex + direction + count) % count;
    renderFilePicker();
    return true;
  }

  if (event.key === 'Tab' || event.key === 'Enter') {
    event.preventDefault();
    const selected = state.filePicker.results[state.filePicker.selectedIndex];
    if (selected) {
      if (state.filePicker.mode === 'skill') insertSkillCommand(selected.name);
      else if (state.filePicker.mode === 'command') insertSlashCommand(selected);
      else insertFilePill(selected.path);
    }
    return true;
  }

  if (event.key === 'Escape') {
    event.preventDefault();
    hideFilePicker();
    return true;
  }

  return false;
}

async function updateFilePickerFromCaret() {
  const mention = getActiveMention();
  if (mention) {
    await openPickerFromCaret({
      mode: 'file',
      anchor: mention,
      loadingLabel: 'Searching files…',
      emptyLabel: 'No matching files',
      load: () => window.yolo.fileSuggestions(state.activeSessionId, mention.query)
    });
    return;
  }

  const skillCommand = getActiveSkillCommand();
  if (skillCommand) {
    await openPickerFromCaret({
      mode: 'skill',
      anchor: skillCommand,
      loadingLabel: 'Loading skills…',
      emptyLabel: 'No matching skills',
      load: () => window.yolo.skillSuggestions(state.activeSessionId, skillCommand.query)
    });
    return;
  }

  const slashCommand = getActiveSlashCommand();
  if (slashCommand) {
    await openPickerFromCaret({
      mode: 'command',
      anchor: slashCommand,
      loadingLabel: 'Loading commands…',
      emptyLabel: 'No matching commands',
      load: () => matchingSlashCommands(slashCommand.query)
    });
    return;
  }

  hideFilePicker();
}

async function openPickerFromCaret({ mode, anchor, loadingLabel, emptyLabel, load }) {
  const requestId = state.filePicker.requestId + 1;
  state.filePicker = {
    ...state.filePicker,
    open: true,
    mode,
    query: anchor.query,
    results: [],
    selectedIndex: 0,
    anchor,
    emptyLabel,
    requestId
  };
  renderFilePicker([{ name: loadingLabel, type: 'hint' }]);

  try {
    const results = await load();
    if (state.filePicker.requestId !== requestId) return;
    state.filePicker.results = Array.isArray(results) ? results : [];
    state.filePicker.selectedIndex = 0;
    renderFilePicker();
  } catch {
    if (state.filePicker.requestId !== requestId) return;
    state.filePicker.results = [];
    renderFilePicker();
  }
}

function getActiveMention() {
  const selection = window.getSelection();
  if (!selection.rangeCount || document.activeElement !== els.promptInput) return null;
  const range = selection.getRangeAt(0);
  if (!range.collapsed || !els.promptInput.contains(range.startContainer)) return null;
  if (range.startContainer.nodeType !== Node.TEXT_NODE) return null;

  const node = range.startContainer;
  const offset = range.startOffset;
  const before = node.textContent.slice(0, offset);
  const match = before.match(/(^|[\s([{])@([^\s@]*)$/);
  if (!match) return null;

  return {
    node,
    startOffset: offset - match[2].length - 1,
    endOffset: offset,
    query: match[2]
  };
}

function getActiveSkillCommand() {
  const selection = window.getSelection();
  if (!selection.rangeCount || document.activeElement !== els.promptInput) return null;
  const range = selection.getRangeAt(0);
  if (!range.collapsed || !els.promptInput.contains(range.startContainer)) return null;
  if (range.startContainer.nodeType !== Node.TEXT_NODE) return null;

  const node = range.startContainer;
  const offset = range.startOffset;
  const before = node.textContent.slice(0, offset);
  const match = before.match(/(^|[\n\r])([ \t]*)\/skill(?::([^\s]*))?$/);
  if (!match) return null;

  const commandStart = (match.index || 0) + match[1].length;
  if (getEditorTextBefore(node, commandStart).trim()) return null;

  return {
    node,
    startOffset: commandStart,
    endOffset: offset,
    query: match[3] || ''
  };
}

function getActiveSlashCommand() {
  const selection = window.getSelection();
  if (!selection.rangeCount || document.activeElement !== els.promptInput) return null;
  const range = selection.getRangeAt(0);
  if (!range.collapsed || !els.promptInput.contains(range.startContainer)) return null;
  if (range.startContainer.nodeType !== Node.TEXT_NODE) return null;

  const node = range.startContainer;
  const offset = range.startOffset;
  const before = node.textContent.slice(0, offset);
  const match = before.match(/(^|[\n\r])([ \t]*)\/([^\s/]*)$/);
  if (!match) return null;

  const commandStart = (match.index || 0) + match[1].length;
  if (getEditorTextBefore(node, commandStart).trim()) return null;

  return {
    node,
    startOffset: commandStart,
    endOffset: offset,
    query: match[3] || ''
  };
}

function matchingSlashCommands(query) {
  const needle = String(query || '').toLowerCase();
  const custom = (state.customCommands || [])
    .filter((command) => command.name.toLowerCase().startsWith(needle))
    .map((command) => ({ name: `/${command.name}`, description: command.description || 'Custom command' }));
  return [
    ...COMMAND_SUGGESTIONS.filter((command) => command.name.slice(1).toLowerCase().startsWith(needle)),
    ...custom
  ].slice(0, 30);
}

async function loadCustomCommandsIntoState() {
  if (!window.yolo?.listCustomCommands) return;
  try {
    const payload = await window.yolo.listCustomCommands();
    state.customCommands = payload?.commands || [];
  } catch {
    state.customCommands = [];
  }
}

function getEditorTextBefore(node, offset) {
  const range = document.createRange();
  range.setStart(els.promptInput, 0);
  range.setEnd(node, offset);
  const holder = document.createElement('div');
  holder.appendChild(range.cloneContents());
  return extractEditorText(holder, holder);
}

function renderFilePicker(overrideResults) {
  const results = overrideResults || state.filePicker.results;
  if (!state.filePicker.open) {
    els.filePicker.classList.add('hidden');
    els.filePicker.innerHTML = '';
    return;
  }

  els.filePicker.classList.remove('hidden');
  els.filePicker.dataset.mode = state.filePicker.mode || 'file';
  if (!results.length) {
    const label = state.filePicker.emptyLabel || (state.filePicker.mode === 'skill' ? 'No matching skills' : state.filePicker.mode === 'command' ? 'No matching commands' : 'No matching files');
    els.filePicker.innerHTML = `<div class="file-picker-empty">${escapeHtml(label)}</div>`;
    return;
  }

  els.filePicker.innerHTML = '';
  results.forEach((item, index) => {
    if (item.type === 'hint') {
      const empty = document.createElement('div');
      empty.className = 'file-picker-empty';
      empty.textContent = item.name;
      els.filePicker.appendChild(empty);
      return;
    }

    const isSkill = state.filePicker.mode === 'skill';
    const isCommand = state.filePicker.mode === 'command';
    const isGoalCommand = isCommand && isGoalCommandName(item.name);
    const isRich = isSkill || isCommand;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `file-picker-item${isRich ? ' skill-picker-item' : ''}${isGoalCommand ? ' goal-command' : ''}${index === state.filePicker.selectedIndex ? ' active' : ''}`;
    button.innerHTML = isRich ? `
      <span class="file-picker-type">${isSkill ? 'skill' : 'cmd'}</span>
      <span class="file-picker-path skill-picker-copy">
        <strong></strong>
        <small></small>
      </span>
      <span class="file-picker-hint">Tab</span>
    ` : `
      <span class="file-picker-type">${item.type === 'folder' ? 'folder' : 'file'}</span>
      <span class="file-picker-path"></span>
      <span class="file-picker-hint">Tab</span>
    `;

    if (isSkill) {
      button.querySelector('strong').textContent = `/skill:${item.name}`;
      button.querySelector('small').textContent = item.description || item.location || '';
    } else if (isCommand) {
      button.querySelector('strong').textContent = item.name;
      button.querySelector('small').textContent = item.description || '';
    } else {
      button.querySelector('.file-picker-path').textContent = item.path;
    }

    button.addEventListener('mousedown', (event) => {
      event.preventDefault();
      if (isSkill) insertSkillCommand(item.name);
      else if (isCommand) insertSlashCommand(item);
      else insertFilePill(item.path);
    });
    els.filePicker.appendChild(button);
  });
}

function hideFilePicker() {
  state.filePicker.open = false;
  state.filePicker.results = [];
  state.filePicker.anchor = null;
  state.filePicker.emptyLabel = '';
  if (els.filePicker) {
    els.filePicker.classList.add('hidden');
    els.filePicker.innerHTML = '';
    delete els.filePicker.dataset.mode;
  }
}

function insertFilePill(filePath) {
  const anchor = state.filePicker.anchor;
  if (!anchor?.node?.isConnected) return;

  const range = document.createRange();
  range.setStart(anchor.node, anchor.startOffset);
  range.setEnd(anchor.node, anchor.endOffset);
  range.deleteContents();

  const pill = document.createElement('span');
  pill.className = 'file-pill';
  pill.contentEditable = 'false';
  pill.dataset.path = filePath;
  pill.title = filePath;
  pill.textContent = `@ ${displayMentionName(filePath)}`;

  const space = document.createTextNode(' ');
  range.insertNode(pill);
  range.setStartAfter(pill);
  range.collapse(true);
  range.insertNode(space);
  range.setStartAfter(space);
  range.collapse(true);

  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);

  hideFilePicker();
  els.promptInput.focus();
  autoGrowPrompt();
}

function insertSkillCommand(skillName) {
  insertPickerText(skillName ? `/skill:${skillName} ` : '');
}

function insertSlashCommand(command) {
  const text = command?.insert ?? `${command?.name || ''} `;
  insertPickerText(text);
  updateFilePickerFromCaret();
}

function insertPickerText(text) {
  const anchor = state.filePicker.anchor;
  if (!anchor?.node?.isConnected || !text) return;

  const range = document.createRange();
  range.setStart(anchor.node, anchor.startOffset);
  range.setEnd(anchor.node, anchor.endOffset);
  range.deleteContents();

  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);

  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);

  hideFilePicker();
  els.promptInput.focus();
  autoGrowPrompt();
}

function displayMentionName(filePath) {
  const normalized = String(filePath || '').replace(/[\\/]+$/, '');
  return normalized.split(/[\\/]/).filter(Boolean).pop() || normalized || 'file';
}

function applySessionPayload(payload = {}) {
  state.sessions = payload.sessions || state.sessions || [];
  state.activeSessionId = payload.activeSessionId || state.activeSessionId || '';
  if (payload.active?.session) state.activeSession = payload.active.session;
  state.busy = !!payload.active?.busy;
  state.queues = payload.active?.queues || { steering: [], followUp: [] };
  state.concurrency.runningSessions = state.sessions.filter((session) => session.busy);
  state.concurrency.runningCount = state.concurrency.runningSessions.length;
  ensureSessionReviewBaseline();
}

async function createNewSession() {
  try {
    const payload = await window.yolo.createSession();
    applySessionPayload(payload);
    state.currentAssistant = null;
    renderMessagesFromHistory(payload.active?.messages || [], {
      partialAssistantText: payload.active?.partialAssistantText || '',
      partialAssistantThinkingText: payload.active?.partialAssistantThinkingText || ''
    });
    renderChrome();
    setStatus('New session');
  } catch (error) {
    addAssistantError(error);
  }
}

async function selectSession(sessionId) {
  if (!sessionId) return false;
  if (sessionId === state.activeSessionId) {
    markSessionReviewed(sessionId);
    renderSessions();
    return true;
  }

  try {
    const payload = await window.yolo.selectSession(sessionId);
    applySessionPayload(payload);
    if (payload.active?.session) markSessionReviewed(payload.active.session);
    state.currentAssistant = null;
    renderMessagesFromHistory(payload.active?.messages || [], {
      partialAssistantText: payload.active?.partialAssistantText || '',
      partialAssistantThinkingText: payload.active?.partialAssistantThinkingText || ''
    });
    renderChrome();
    setStatus(state.busy ? 'Working…' : 'Ready');
    return true;
  } catch (error) {
    addAssistantError(error);
    return false;
  }
}

async function branchSession(sessionOrId) {
  const session = typeof sessionOrId === 'string'
    ? state.sessions.find((candidate) => candidate.id === sessionOrId) || { id: sessionOrId }
    : sessionOrId;
  const sessionId = session?.id;
  if (!sessionId) return false;

  if (getSessionStatus(session) === 'running') {
    setStatus('Cancel the running session before branching it');
    return false;
  }

  try {
    hideSessionContextMenu();
    setStatus('Branching session…');
    const payload = await window.yolo.branchSession(sessionId);
    applySessionPayload(payload);
    if (payload.active?.session) markSessionReviewed(payload.active.session);
    state.currentAssistant = null;
    renderMessagesFromHistory(payload.active?.messages || [], {
      partialAssistantText: payload.active?.partialAssistantText || '',
      partialAssistantThinkingText: payload.active?.partialAssistantThinkingText || ''
    });
    renderChrome();
    closeSessionsPane();
    setStatus('Branched session');
    return true;
  } catch (error) {
    addAssistantError(error);
    return false;
  }
}

function toggleSidebar() {
  state.sidebarCollapsed = !state.sidebarCollapsed;
  localStorage.setItem('yolo-sidebar-collapsed', String(state.sidebarCollapsed));
  applySidebarState();
}

function applySidebarState() {
  if (!els.appShell) return;
  els.appShell.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
  setChromeToggle(
    els.collapseSidebarBtn,
    state.sidebarCollapsed ? 'right' : 'left',
    state.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar',
    !state.sidebarCollapsed
  );
}

async function chooseWorkspace() {
  try {
    const result = await window.yolo.selectWorkspace();
    applyWorkspaceResult(result);
  } catch (error) {
    addAssistantError(error);
  }
}

async function handleWorkspaceSelectChange() {
  const value = els.workspaceSelect?.value || '';
  if (!value) return;

  if (value === '__choose__') {
    await chooseWorkspace();
    renderWorkspaceSelect();
    return;
  }

  const activeWorkspace = getActiveWorkspace();
  if (samePath(value, activeWorkspace)) {
    renderWorkspaceSelect();
    return;
  }

  try {
    const result = await window.yolo.setWorkspace(value);
    applyWorkspaceResult(result);
  } catch (error) {
    addAssistantError(error);
    renderWorkspaceSelect();
  }
}

function applyWorkspaceResult(result = {}) {
  const previousWorkspace = getActiveWorkspace();
  const previousSessionId = state.activeSessionId;
  const nextWorkspace = result.workspaceRoot || state.workspaceRoot || '';
  const nextSessionId = result.session?.id || state.activeSessionId;
  const changed = !samePath(previousWorkspace, nextWorkspace) || nextSessionId !== previousSessionId;

  state.workspaceRoot = nextWorkspace;
  if (result.session) {
    state.activeSession = result.session;
    state.activeSessionId = result.session.id || state.activeSessionId;
  }
  state.sessions = state.sessions.map((session) => session.id === state.activeSessionId ? { ...session, title: 'New chat', workspaceRoot: state.workspaceRoot } : session);
  if (changed) clearMessages();
  renderChrome();
  refreshGitButtonVisibility();
  if (changed) refreshExplorer({ deep: true });
}

function setChromeToggle(button, direction, label, expanded) {
  if (!button) return;
  const chevron = button.querySelector('.chevron');
  if (chevron) chevron.className = `chevron chevron-${direction}`;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-expanded', String(expanded));
}

async function openSessionsPane(tab = state.sessionBrowser.tab || 'all') {
  if (!els.sessionsModal) return;
  els.sessionsModal.classList.remove('hidden');
  if (els.sessionsSearchInput) els.sessionsSearchInput.value = state.sessionBrowser.query || '';
  setSessionsTab(tab);
  renderAllSessions();
  renderRunningSessions();

  try {
    const payload = await window.yolo.listSessions();
    state.sessions = payload.sessions || state.sessions;
    state.activeSessionId = payload.activeSessionId || state.activeSessionId;
    await refreshConcurrencyState();
    renderSessions();
  } catch (error) {
    setStatus(error.message || 'Failed to load sessions');
  }
}

function closeSessionsPane() {
  if (els.sessionsModal) els.sessionsModal.classList.add('hidden');
}

async function openSkillsPane() {
  await openSettings('skills');
}

function closeSkillsPane() {
  setSettingsTab('model', { loadSkills: false });
}

async function loadSkillsPane() {
  if (!els.skillsList) return;
  state.skills = { ...state.skills, loading: true, error: '' };
  renderSkillsPane();

  try {
    const payload = await window.yolo.listSkills(state.activeSessionId);
    state.skills = {
      skills: payload.skills || [],
      diagnostics: payload.diagnostics || [],
      extraDirs: payload.extraDirs || [],
      skillDirs: payload.skillDirs || [],
      loading: false,
      error: ''
    };
  } catch (error) {
    state.skills = { ...state.skills, loading: false, error: error.message || 'Failed to load skills' };
  }

  renderSkillsPane();
}

function renderSkillsPane() {
  if (!els.skillsList) return;

  if (els.skillsExtraDirsInput && document.activeElement !== els.skillsExtraDirsInput) {
    els.skillsExtraDirsInput.value = (state.skills.extraDirs || []).join('\n');
  }

  renderSkillDirsSummary();

  const allSkills = state.skills.skills || [];
  const query = String(state.skillsQuery || '').trim().toLowerCase();
  const skills = query
    ? allSkills.filter((skill) => skillMatchesQuery(skill, query))
    : allSkills;
  const diagnostics = state.skills.diagnostics || [];
  const skillDirs = state.skills.skillDirs || [];
  if (els.skillsStatus) {
    if (state.skills.loading) {
      els.skillsStatus.textContent = 'Loading skills…';
      els.skillsStatus.title = '';
    } else if (state.skills.error) {
      els.skillsStatus.textContent = state.skills.error;
      els.skillsStatus.title = '';
    } else {
      const matchText = query ? `${skills.length} of ${allSkills.length} skills match “${query}”` : `${allSkills.length} skills available`;
      els.skillsStatus.textContent = `${matchText}${!query && diagnostics.length ? ` · ${diagnostics.length} notices` : ''}${skillDirs.length ? ` · ${skillDirs.length} locations` : ''}`;
      els.skillsStatus.title = skillDirs.map((entry) => `${entry.label || 'folder'}: ${entry.path}`).join('\n');
    }
    els.skillsStatus.classList.toggle('error-text', !!state.skills.error);
  }

  if (state.skills.loading) {
    els.skillsList.innerHTML = '<div class="sessions-empty">Loading skills…</div>';
    return;
  }

  if (state.skills.error) {
    els.skillsList.innerHTML = `<div class="sessions-empty">${escapeHtml(state.skills.error)}</div>`;
    return;
  }

  els.skillsList.innerHTML = '';
  if (!query) {
    for (const diagnostic of diagnostics) {
      els.skillsList.appendChild(createSkillDiagnosticItem(diagnostic));
    }
  }

  if (!skills.length) {
    const empty = document.createElement('div');
    empty.className = 'sessions-empty';
    empty.textContent = query
      ? `No skills match “${query}” — try a shorter search, or add skills in your YOLO Auto home.`
      : (diagnostics.length ? 'No loadable skills found' : 'No skills found');
    els.skillsList.appendChild(empty);
    return;
  }

  for (const skill of skills) {
    els.skillsList.appendChild(createSkillManageItem(skill));
  }
}

function skillMatchesQuery(skill, query) {
  const haystack = [
    skill.name,
    skill.description,
    skill.location,
    skill.source
  ].map((part) => String(part || '').toLowerCase()).join('\n');
  return haystack.includes(query);
}

function renderSkillDirsSummary() {
  if (!els.skillsDirsSummary) return;
  const skillDirs = state.skills.skillDirs || [];
  els.skillsDirsSummary.innerHTML = '';
  els.skillsDirsSummary.classList.toggle('hidden', skillDirs.length === 0);
  if (!skillDirs.length) return;

  const title = document.createElement('div');
  title.className = 'skills-dirs-title';
  title.textContent = 'Skill search locations';

  const list = document.createElement('div');
  list.className = 'skills-dirs-list';
  for (const entry of skillDirs) {
    const row = document.createElement('div');
    row.className = 'skills-dirs-entry';

    const label = document.createElement('span');
    label.className = 'skills-dirs-label';
    label.textContent = entry.label || 'Folder';

    const pathText = document.createElement('code');
    pathText.textContent = entry.path || '';
    if (entry.path) row.title = entry.path;

    row.appendChild(label);
    row.appendChild(pathText);
    list.appendChild(row);
  }

  els.skillsDirsSummary.appendChild(title);
  els.skillsDirsSummary.appendChild(list);
}

function createSkillDiagnosticItem(diagnostic) {
  const item = document.createElement('div');
  item.className = `skill-diagnostic-item ${String(diagnostic?.type || 'warning').toLowerCase()}`;

  const title = document.createElement('div');
  title.className = 'skill-diagnostic-title';
  title.textContent = `${formatDiagnosticType(diagnostic?.type)}: ${diagnostic?.message || 'Skill notice'}`;

  const meta = document.createElement('div');
  meta.className = 'skill-diagnostic-meta';
  meta.textContent = diagnostic?.path || diagnostic?.location || '';
  if (meta.textContent) meta.title = meta.textContent;

  item.appendChild(title);
  if (meta.textContent) item.appendChild(meta);

  if (diagnostic?.code === 'skill-frontmatter-missing-opening-delimiter') {
    const fix = document.createElement('div');
    fix.className = 'skill-diagnostic-fix';
    fix.textContent = 'Fix: add a line containing --- before name: and keep the existing closing --- after the frontmatter block.';
    item.appendChild(fix);
  }

  return item;
}

function formatDiagnosticType(type) {
  const text = String(type || 'warning').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : 'Warning';
}

function createSkillManageItem(skill) {
  const item = document.createElement('div');
  item.className = `skill-manage-item${skill.enabled === false ? ' disabled' : ''}`;

  const copy = document.createElement('div');
  copy.className = 'skill-manage-copy';

  const title = document.createElement('div');
  title.className = 'skill-manage-title';
  title.textContent = skill.name || 'skill';

  const description = document.createElement('div');
  description.className = 'skill-manage-description';
  description.textContent = skill.description || 'No description';

  const meta = document.createElement('div');
  meta.className = 'skill-manage-meta';
  meta.textContent = [
    skill.source,
    skill.usageCount ? `used ${skill.usageCount}×` : 'never used',
    skill.disableModelInvocation ? 'manual only' : '',
    skill.location
  ].filter(Boolean).join(' · ');
  if (skill.location) meta.title = skill.location;

  copy.appendChild(title);
  copy.appendChild(description);
  copy.appendChild(meta);

  const toggle = document.createElement('label');
  toggle.className = 'toggle';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = skill.enabled !== false;
  input.disabled = state.busy;
  input.addEventListener('change', () => setSkillEnabled(skill.name, input.checked));
  const slider = document.createElement('span');
  slider.className = 'toggle-slider';
  toggle.appendChild(input);
  toggle.appendChild(slider);

  item.appendChild(copy);
  item.appendChild(toggle);
  return item;
}

async function setSkillEnabled(skillName, enabled) {
  try {
    state.skills = { ...state.skills, loading: true, error: '' };
    renderSkillsPane();
    const payload = await window.yolo.setSkillEnabled(state.activeSessionId, skillName, enabled);
    state.skills = {
      skills: payload.skills || [],
      diagnostics: payload.diagnostics || [],
      extraDirs: payload.extraDirs || [],
      skillDirs: payload.skillDirs || [],
      loading: false,
      error: ''
    };
    renderSkillsPane();
    setStatus(`${skillName} ${enabled ? 'enabled' : 'disabled'}`);
  } catch (error) {
    state.skills = { ...state.skills, loading: false, error: error.message || 'Failed to update skill' };
    renderSkillsPane();
  }
}

async function saveSkillDirs() {
  if (!els.skillsExtraDirsInput) return;
  const extraDirs = uniqueLines(els.skillsExtraDirsInput.value);

  try {
    state.skills = { ...state.skills, loading: true, error: '' };
    renderSkillsPane();
    const payload = await window.yolo.setExtraSkillDirs(state.activeSessionId, extraDirs);
    state.skills = {
      skills: payload.skills || [],
      diagnostics: payload.diagnostics || [],
      extraDirs: payload.extraDirs || [],
      skillDirs: payload.skillDirs || [],
      loading: false,
      error: ''
    };
    renderSkillsPane();
    setStatus('Skill folders saved');
  } catch (error) {
    state.skills = { ...state.skills, loading: false, error: error.message || 'Failed to save skill folders' };
    renderSkillsPane();
  }
}

function renderToolsPane() {
  if (!els.toolsList) return;

  const tools = getToolDefinitions();
  els.toolsList.innerHTML = '';

  if (!tools.length) {
    els.toolsList.innerHTML = '<div class="sessions-empty">No tools found</div>';
    if (els.toolsStatus) els.toolsStatus.textContent = 'No tools available';
    return;
  }

  let lastGroup = '';
  for (const tool of tools) {
    const group = tool.group || 'Tools';
    if (group !== lastGroup) {
      const heading = document.createElement('div');
      heading.className = 'tool-group-heading';
      heading.textContent = group;
      els.toolsList.appendChild(heading);
      lastGroup = group;
    }
    els.toolsList.appendChild(createToolManageItem(tool));
  }

  updateToolsStatus();
}

function createToolManageItem(tool) {
  const item = document.createElement('div');
  const enabled = isToolEnabled(tool.name);
  item.className = `skill-manage-item${enabled ? '' : ' disabled'}`;

  const copy = document.createElement('div');
  copy.className = 'skill-manage-copy';

  const title = document.createElement('div');
  title.className = 'skill-manage-title';
  title.textContent = tool.label ? `${tool.label} (${tool.name})` : tool.name;

  const description = document.createElement('div');
  description.className = 'skill-manage-description';
  description.textContent = tool.description || 'Model tool';

  const meta = document.createElement('div');
  meta.className = 'skill-manage-meta';
  meta.textContent = tool.name === 'get_web'
    ? 'compatibility wrapper · requires web_search and web_fetch'
    : tool.name;

  copy.appendChild(title);
  copy.appendChild(description);
  copy.appendChild(meta);

  const toggle = document.createElement('label');
  toggle.className = 'toggle';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.dataset.toolName = tool.name;
  input.checked = enabled;
  input.addEventListener('change', () => {
    item.classList.toggle('disabled', !input.checked);
    updateToolsStatus();
  });
  const slider = document.createElement('span');
  slider.className = 'toggle-slider';
  toggle.appendChild(input);
  toggle.appendChild(slider);

  item.appendChild(copy);
  item.appendChild(toggle);
  return item;
}

function updateToolsStatus() {
  if (!els.toolsStatus) return;
  const tools = getToolDefinitions();
  const settings = collectToolSettingsFromUi();
  const enabledCount = tools.filter((tool) => settings.entries?.[tool.name]?.enabled !== false).length;
  const getWebConfigured = settings.entries?.get_web?.enabled !== false;
  const getWebExposed = getWebConfigured
    && settings.entries?.web_search?.enabled !== false
    && settings.entries?.web_fetch?.enabled !== false;
  const effectiveCount = enabledCount - (getWebConfigured && !getWebExposed ? 1 : 0);
  els.toolsStatus.textContent = `${enabledCount}/${tools.length} tools enabled${effectiveCount !== enabledCount ? ` · ${effectiveCount} exposed after dependencies` : ''}`;
}

function getToolDefinitions() {
  const fromSettings = Array.isArray(state.settings.toolDefinitions) ? state.settings.toolDefinitions : [];
  const normalized = fromSettings
    .map((tool) => ({
      name: String(tool?.name || '').trim(),
      label: String(tool?.label || '').trim(),
      group: String(tool?.group || '').trim(),
      description: String(tool?.description || '').trim()
    }))
    .filter((tool) => tool.name);
  return normalized.length ? normalized : FALLBACK_TOOL_DEFINITIONS;
}

function isToolEnabled(name, settings = state.settings) {
  return settings?.tools?.entries?.[name]?.enabled !== false;
}

function collectToolSettingsFromUi() {
  const tools = getToolDefinitions();
  const entries = {};
  const inputs = els.toolsList ? [...els.toolsList.querySelectorAll('input[data-tool-name]')] : [];
  const byName = new Map(inputs.map((input) => [input.dataset.toolName, input]));

  for (const tool of tools) {
    const input = byName.get(tool.name);
    entries[tool.name] = { enabled: input ? input.checked : isToolEnabled(tool.name) };
  }

  return { entries };
}

function uniqueLines(value) {
  const seen = new Set();
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => {
      if (!line || seen.has(line)) return false;
      seen.add(line);
      return true;
    });
}

function getActiveThinkingLevel() {
  return normalizeThinkingLevel(state.activeSession?.thinkingLevel || state.settings.thinkingLevel);
}

function normalizeThinkingLevel(value) {
  const raw = String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!raw || raw === 'none' || raw === 'off' || raw === 'no') return 'none';
  if (raw === 'xhigh' || raw === 'extrahigh' || raw === 'veryhigh') return 'xhigh';
  return THINKING_LEVELS.includes(raw) ? raw : 'none';
}

function displayThinkingLevel(value) {
  const level = normalizeThinkingLevel(value);
  return level === 'none' ? 'None' : level;
}

function normalizeCompatibilityPreset(value) {
  const raw = String(value || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (raw === 'local' || raw === 'basic' || raw === 'localbasic') return 'local-basic';
  if (raw === 'open-ai' || raw === 'default') return 'openai';
  return raw === 'local-basic' ? 'local-basic' : 'openai';
}

function displayCompatibilityPreset(value) {
  return normalizeCompatibilityPreset(value) === 'local-basic' ? 'local basic' : 'openai';
}

function normalizeMaxConcurrency(value, fallback = 2) {
  const number = Number.parseInt(String(value ?? ''), 10);
  const fallbackNumber = Number.isFinite(Number(fallback)) ? Number(fallback) : 2;
  const normalizedFallback = Math.min(8, Math.max(1, Math.round(fallbackNumber)));
  if (!Number.isFinite(number)) return normalizedFallback;
  return Math.min(8, Math.max(1, number));
}

function normalizeGuardrailsMode(value) {
  const raw = String(value || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (raw === 'off' || raw === 'yolo' || raw === 'disabled' || raw === 'disable' || raw === 'none' || raw === 'false' || raw === '0') return 'off';
  return 'ask';
}

function getGuardrailsMode(settings = state.settings) {
  return normalizeGuardrailsMode(settings?.guardrails?.mode || settings?.guardrailsMode || 'ask');
}

function normalizeCompactionSettings(value = {}, fallback = DEFAULT_COMPACTION_SETTINGS) {
  const source = value && typeof value === 'object' ? value : {};
  const fallbackSource = fallback && typeof fallback === 'object' ? fallback : DEFAULT_COMPACTION_SETTINGS;
  return {
    enabled: normalizeBooleanSetting(source.enabled, normalizeBooleanSetting(fallbackSource.enabled, DEFAULT_COMPACTION_SETTINGS.enabled)),
    reserveTokens: normalizeTokenSetting(source.reserveTokens, normalizeTokenSetting(fallbackSource.reserveTokens, DEFAULT_COMPACTION_SETTINGS.reserveTokens)),
    keepRecentTokens: normalizeTokenSetting(source.keepRecentTokens, normalizeTokenSetting(fallbackSource.keepRecentTokens, DEFAULT_COMPACTION_SETTINGS.keepRecentTokens))
  };
}

function normalizeBooleanSetting(value, fallback = true) {
  if (typeof value === 'boolean') return value;
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return fallback !== false;
  if (['1', 'true', 'yes', 'on', 'enabled', 'enable'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off', 'disabled', 'disable'].includes(raw)) return false;
  return fallback !== false;
}

function normalizeTokenSetting(value, fallback) {
  const number = Number.parseInt(String(value ?? ''), 10);
  const fallbackNumber = Number.isFinite(Number(fallback)) ? Number(fallback) : DEFAULT_COMPACTION_SETTINGS.reserveTokens;
  const normalizedFallback = Math.min(1_000_000, Math.max(1_000, Math.round(fallbackNumber)));
  if (!Number.isFinite(number)) return normalizedFallback;
  return Math.min(1_000_000, Math.max(1_000, number));
}

function renderChrome() {
  applyTheme(state.theme);
  updateBusyUi();
  renderQueue();
  renderSessionMetrics();
  renderSessions();

  const activeWorkspace = getActiveWorkspace();
  const workspaceTitle = displayWorkspaceName(activeWorkspace);
  renderWorkspaceSelect(activeWorkspace);
  if (activeWorkspace) {
    if (els.workspacePath) {
      els.workspacePath.textContent = activeWorkspace;
      els.workspacePath.title = activeWorkspace;
      els.workspacePath.classList.remove('empty');
    }
    if (els.chatWorkspaceName) els.chatWorkspaceName.textContent = workspaceTitle;
    if (els.chatWorkspacePath) els.chatWorkspacePath.textContent = activeWorkspace;
  } else {
    if (els.workspacePath) {
      els.workspacePath.textContent = 'workspace';
      els.workspacePath.classList.add('empty');
    }
    if (els.chatWorkspaceName) els.chatWorkspaceName.textContent = 'workspace';
    if (els.chatWorkspacePath) els.chatWorkspacePath.textContent = 'No folder selected';
  }

  const thinkingLevel = getActiveThinkingLevel();
  if (els.thinkingLevelSelect) els.thinkingLevelSelect.value = thinkingLevel;

  if (state.settings.model) {
    if (els.modelName) {
      els.modelName.textContent = state.settings.model;
      els.modelName.classList.remove('empty');
    }
  } else {
    if (els.modelName) {
      els.modelName.textContent = 'Not configured';
      els.modelName.classList.add('empty');
    }
  }
}

function renderSessionMetrics() {
  const metrics = state.activeSession?.metrics || null;
  if (!els.sessionMetrics || !els.contextUsageText || !els.tokenUsageText) return;

  if (!metrics) {
    els.contextUsageText.textContent = 'Context: ? / 128k';
    els.tokenUsageText.textContent = 'I/O: 0 in · 0 out';
    if (els.cacheUsageText) els.cacheUsageText.hidden = true;
    els.sessionMetrics.title = 'Session context and token usage are not available yet.';
    return;
  }

  els.contextUsageText.textContent = `Context: ${formatContextMetric(metrics.context)}`;
  els.tokenUsageText.textContent = `I/O: ${formatTokenMetric(metrics.usage?.input)} in · ${formatTokenMetric(metrics.usage?.output)} out`;
  renderCacheChip(metrics.cache, metrics.usage);
  els.sessionMetrics.title = buildSessionMetricsTitle(metrics);
}

// Cache chip: ratio when the endpoint reports cached tokens, an explicit "—"
// when it does not, and nothing at all before any usage exists.
function renderCacheChip(cache = {}, usage = {}) {
  if (!els.cacheUsageText) return;
  if (cache.hitRatio !== null && cache.reported) {
    els.cacheUsageText.hidden = false;
    els.cacheUsageText.textContent = `Cache: ${Math.round(cache.hitRatio * 100)}%`;
    els.cacheUsageText.title = [
      `${formatTokenMetric(cache.read)} prompt tokens served from cache`,
      `${formatTokenMetric(cache.write)} written to cache`,
      `${formatTokenMetric(cache.uncached)} uncached`,
      `${Math.round(cache.hitRatio * 100)}% of all prompt tokens hit the cache`
    ].join('\n');
    els.cacheUsageText.classList.remove('muted');
    return;
  }
  if (cache.reported === false && (Number(usage.input) > 0 || Number(usage.cacheRead) > 0)) {
    els.cacheUsageText.hidden = false;
    els.cacheUsageText.textContent = 'Cache: —';
    els.cacheUsageText.title = 'This endpoint reports no cached-token usage, so the hit ratio is unknown. Prompt caching may still apply internally.';
    els.cacheUsageText.classList.add('muted');
    return;
  }
  els.cacheUsageText.hidden = true;
}

function formatContextMetric(context = {}) {
  const windowTokens = normalizeMetricNumber(context.contextWindow, 128_000);
  const tokens = context.tokens === null || context.tokens === undefined ? null : normalizeMetricNumber(context.tokens, 0);
  const percent = context.percent === null || context.percent === undefined ? null : Number(context.percent);
  const percentText = Number.isFinite(percent) ? ` (${Math.round(percent)}%)` : '';
  return `${tokens === null ? '?' : formatTokenMetric(tokens)} / ${formatTokenMetric(windowTokens)}${percentText}`;
}

function formatCompactSessionMetrics(metrics = {}) {
  if (!metrics.context && !metrics.usage) return '';
  const context = metrics.context || {};
  const usage = metrics.usage || {};
  const cache = metrics.cache || {};
  const parts = [];
  if (Number.isFinite(Number(context.percent))) parts.push(`${Math.round(Number(context.percent))}% ctx`);
  else if (context.contextWindow) parts.push('? ctx');
  if (cache.hitRatio !== null && cache.reported) parts.push(`${Math.round(cache.hitRatio * 100)}% cache`);
  if (Number(usage.input) || Number(usage.output)) parts.push(`${formatTokenMetric(usage.input)} in/${formatTokenMetric(usage.output)} out`);
  return parts.join(' · ');
}

function buildSessionMetricsTitle(metrics = {}) {
  const usage = metrics.usage || {};
  const compaction = metrics.compaction || {};
  const cache = metrics.cache || {};
  const cacheLine = cache.hitRatio !== null && cache.reported
    ? `Cache: ${Math.round(cache.hitRatio * 100)}% hit (${formatTokenMetric(cache.read)} read · ${formatTokenMetric(cache.write)} written · ${formatTokenMetric(cache.uncached)} uncached)`
    : cache.reported === false ? 'Cache: endpoint reports no cached tokens' : '';
  return [
    `Context: ${formatContextMetric(metrics.context || {})}`,
    `Input tokens: ${formatTokenMetric(usage.input)}`,
    `Output tokens: ${formatTokenMetric(usage.output)}`,
    `Total tokens: ${formatTokenMetric(usage.total)}`,
    `Cost: $${Number(usage.cost || 0).toFixed(4)}`,
    cacheLine,
    `Auto compaction: ${compaction.enabled === false ? 'off' : 'on'}`,
    compaction.reserveTokens ? `Reserve tokens: ${formatTokenMetric(compaction.reserveTokens)}` : '',
    compaction.keepRecentTokens ? `Keep recent tokens: ${formatTokenMetric(compaction.keepRecentTokens)}` : '',
    compaction.lastCompactedAt ? `Last compaction: ${formatDateTime(compaction.lastCompactedAt)} (cache prefix rebuilt after it)` : ''
  ].filter(Boolean).join('\n');
}

function formatTokenMetric(value) {
  const number = normalizeMetricNumber(value, 0);
  if (number >= 1_000_000) return `${trimMetricNumber(number / 1_000_000)}M`;
  if (number >= 1_000) return `${trimMetricNumber(number / 1_000)}k`;
  return String(number);
}

function trimMetricNumber(value) {
  const fixed = value >= 10 ? value.toFixed(0) : value.toFixed(1);
  return fixed.replace(/\.0$/, '');
}

function normalizeMetricNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.round(number)) : fallback;
}

function getActiveWorkspace() {
  return state.activeSession?.workspaceRoot || state.workspaceRoot || state.homeBaseRoot || '';
}

function renderWorkspaceSelect(activeWorkspace = getActiveWorkspace()) {
  if (!els.workspaceSelect) return;

  const selected = activeWorkspace || '';
  const choices = getWorkspaceChoices(selected);
  const labelBudget = getWorkspaceLabelBudget();
  els.workspaceSelect.innerHTML = '';

  if (!choices.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'No folder selected';
    els.workspaceSelect.appendChild(option);
  }

  for (const choice of choices) {
    const option = document.createElement('option');
    option.value = choice.path;
    option.textContent = truncatePathFromLeft(choice.path, labelBudget);
    option.title = choice.path;
    els.workspaceSelect.appendChild(option);
  }

  const chooseOption = document.createElement('option');
  chooseOption.value = '__choose__';
  chooseOption.textContent = 'Choose another folder…';
  els.workspaceSelect.appendChild(chooseOption);

  els.workspaceSelect.value = selected;
  els.workspaceSelect.title = selected || 'No folder selected';
}

function getWorkspaceChoices(activeWorkspace) {
  const choices = [];
  const add = (folderPath) => {
    const pathValue = String(folderPath || '').trim();
    if (!pathValue || choices.some((choice) => samePath(choice.path, pathValue))) return;
    choices.push({ path: pathValue });
  };

  add(activeWorkspace);
  add(state.workspaceRoot);
  add(state.homeBaseRoot);
  for (const session of getSessionsNewestFirst()) add(session.workspaceRoot);
  return choices.slice(0, 24);
}

function getWorkspaceLabelBudget() {
  const width = els.workspaceSelect?.clientWidth || 420;
  return Math.max(28, Math.floor(width / 7.2));
}

function truncatePathFromLeft(folderPath, maxChars = 72) {
  const text = String(folderPath || '').trim();
  if (!text || text.length <= maxChars) return text || 'No folder selected';
  const tailLength = Math.max(10, maxChars - 4);
  let tail = text.slice(-tailLength);
  const separatorIndex = tail.search(/[\\/]/);
  if (separatorIndex > 0 && tail.length - separatorIndex >= Math.floor(tailLength * 0.65)) {
    tail = tail.slice(separatorIndex);
  }
  return `....${tail}`;
}

function displayWorkspaceName(folderPath) {
  if (!folderPath) return 'workspace';
  const normalized = String(folderPath).replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || normalized || 'Selected folder';
}

function samePath(a, b) {
  if (!a || !b) return false;
  const normalize = (value) => String(value).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return normalize(a) === normalize(b);
}

function loadSessionReviews() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SESSION_REVIEW_STORAGE_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).map(([id, token]) => [id, Number(token) || 0]));
  } catch {
    return {};
  }
}

function saveSessionReviews() {
  try {
    const entries = Object.entries(state.sessionReviews || {})
      .filter(([id, token]) => id && Number.isFinite(Number(token)))
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, SESSION_REVIEW_LIMIT);
    state.sessionReviews = Object.fromEntries(entries.map(([id, token]) => [id, Number(token) || 0]));
    localStorage.setItem(SESSION_REVIEW_STORAGE_KEY, JSON.stringify(state.sessionReviews));
  } catch {
    // Ignore storage failures; review dots will still work for this render pass.
  }
}

function ensureSessionReviewBaseline() {
  if (state.reviewBaselineReady || !state.sessions.length) return;
  state.reviewBaselineReady = true;
  markSessionsReviewed(state.sessions, { onlyMissing: true });
}

function markSessionsReviewed(sessions = [], options = {}) {
  let changed = false;
  for (const session of sessions || []) {
    if (!session?.id || session.busy || getSessionStatus(session) === 'running') continue;
    const token = getSessionReviewToken(session);
    if (token <= 0) continue;
    if (options.onlyMissing && Number(state.sessionReviews[session.id] || 0) > 0) continue;
    if (Number(state.sessionReviews[session.id] || 0) >= token) continue;
    state.sessionReviews[session.id] = token;
    changed = true;
  }
  if (changed) saveSessionReviews();
}

function markSessionReviewed(sessionOrId) {
  const session = typeof sessionOrId === 'string'
    ? state.sessions.find((candidate) => candidate.id === sessionOrId) || { id: sessionOrId }
    : sessionOrId;
  if (!session?.id) return;
  const token = getSessionReviewToken(session);
  if (token <= 0 || Number(state.sessionReviews[session.id] || 0) >= token) return;
  state.sessionReviews[session.id] = token;
  saveSessionReviews();
}

function getSessionReviewToken(session) {
  const count = Number(session?.messageCount);
  if (Number.isFinite(count)) return Math.max(0, count);
  return getSessionTimestamp(session);
}

function isSessionUnreviewed(session) {
  if (!session?.id || session.busy || getSessionStatus(session) !== 'idle') return false;
  const token = getSessionReviewToken(session);
  if (token <= 0) return false;
  return token > Number(state.sessionReviews[session.id] || 0);
}

function getSessionStatus(session) {
  if (session?.busy) return 'running';
  const raw = String(session?.status || '').trim().toLowerCase();
  if (raw === 'running') return 'running';
  if (raw === 'cancelled' || raw === 'canceled') return 'cancelled';
  return 'idle';
}

function getSessionIndicatorState(session) {
  const status = getSessionStatus(session);
  if (status === 'running') return 'running';
  if (status === 'cancelled') return 'cancelled';
  return isSessionUnreviewed(session) ? 'ready' : 'reviewed';
}

function getSessionsNewestFirst() {
  return [...state.sessions].sort((a, b) => {
    const bTime = new Date(b?.updatedAt || b?.createdAt || 0).getTime() || 0;
    const aTime = new Date(a?.updatedAt || a?.createdAt || 0).getTime() || 0;
    return bTime - aTime;
  });
}

function renderSessions() {
  if (!els.sessionsList) return;

  const recentSessions = getSessionsNewestFirst().slice(0, RECENT_SESSION_LIMIT);
  if (!recentSessions.length) {
    els.sessionsList.innerHTML = '<div class="sessions-empty">No sessions yet</div>';
    renderAllSessions();
    renderRunningSessions();
    return;
  }

  els.sessionsList.innerHTML = '';
  for (const session of recentSessions) {
    els.sessionsList.appendChild(createSessionItem(session));
  }
  renderAllSessions();
  renderRunningSessions();
}

function renderAllSessions() {
  if (!els.allSessionsList) return;

  const sessions = getFilteredSortedSessions();
  if (!state.sessions.length) {
    els.allSessionsList.innerHTML = '<div class="sessions-empty table-empty">No sessions yet</div>';
    return;
  }
  if (!sessions.length) {
    els.allSessionsList.innerHTML = '<div class="sessions-empty table-empty">No matching sessions</div>';
    return;
  }

  const table = document.createElement('table');
  table.className = 'sessions-table';
  table.appendChild(createSessionsTableHead());

  const body = document.createElement('tbody');
  for (const session of sessions) body.appendChild(createSessionTableRow(session));
  table.appendChild(body);

  els.allSessionsList.innerHTML = '';
  els.allSessionsList.appendChild(table);
}

function setSessionsTab(tab = 'all') {
  const nextTab = tab === 'running' ? 'running' : 'all';
  state.sessionBrowser.tab = nextTab;
  els.sessionsTabs.forEach((button) => {
    const active = button.dataset.sessionsTab === nextTab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  els.sessionsPanels.forEach((panel) => {
    const active = panel.dataset.sessionsPanel === nextTab;
    panel.classList.toggle('active', active);
    panel.classList.toggle('hidden', !active);
  });
  if (nextTab === 'running') refreshConcurrencyState();
}

async function refreshConcurrencyState() {
  try {
    const concurrency = await window.yolo.getConcurrencyState();
    state.concurrency = {
      ...state.concurrency,
      ...normalizeConcurrencyState(concurrency)
    };
    renderRunningSessions();
    return state.concurrency;
  } catch (error) {
    if (els.runningSessionsStatus) els.runningSessionsStatus.textContent = error.message || 'Failed to load running sessions';
    return state.concurrency;
  }
}

async function waitForSendSlot(timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const concurrency = await refreshConcurrencyState();
    if (concurrency.runningCount < concurrency.maxConcurrency) return true;
    await delay(180);
  }
  return false;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeConcurrencyState(concurrency = {}) {
  const runningSessions = Array.isArray(concurrency.runningSessions) ? concurrency.runningSessions : [];
  const maxConcurrency = normalizeMaxConcurrency(concurrency.maxConcurrency, state.settings.maxConcurrency);
  return {
    maxConcurrency,
    runningCount: Number.isFinite(Number(concurrency.runningCount)) ? Number(concurrency.runningCount) : runningSessions.length,
    runningSessions,
    canStart: concurrency.canStart !== false && runningSessions.length < maxConcurrency
  };
}

function getRunningSessionsForDisplay() {
  const byId = new Map();
  for (const session of state.sessions || []) {
    if (session?.busy) byId.set(session.id, session);
  }
  for (const session of state.concurrency.runningSessions || []) {
    if (session?.id) byId.set(session.id, { ...(byId.get(session.id) || {}), ...session, busy: true });
  }
  return [...byId.values()];
}

function renderRunningSessions() {
  if (!els.runningSessionsList) return;
  const running = getRunningSessionsForDisplay();
  const max = normalizeMaxConcurrency(state.concurrency.maxConcurrency, state.settings.maxConcurrency);
  if (els.runningSessionsStatus) {
    els.runningSessionsStatus.textContent = `${running.length} / ${max} sessions running. Terminate one here if you need a send slot now.`;
  }

  if (!running.length) {
    els.runningSessionsList.innerHTML = '<div class="sessions-empty table-empty">No sessions are running.</div>';
    return;
  }

  els.runningSessionsList.innerHTML = '';
  for (const session of running) els.runningSessionsList.appendChild(createRunningSessionItem(session));
}

function createRunningSessionItem(session, options = {}) {
  const item = document.createElement('div');
  item.className = 'running-session-item';

  const copy = document.createElement('div');
  copy.className = 'running-session-copy';

  const title = document.createElement('div');
  title.className = 'running-session-title';
  title.textContent = session.title || 'Running session';

  const meta = document.createElement('div');
  meta.className = 'running-session-meta';
  meta.textContent = [displayWorkspaceName(session.workspaceRoot), session.sessionFile].filter(Boolean).join(' · ');
  if (meta.textContent) meta.title = meta.textContent;

  copy.appendChild(title);
  copy.appendChild(meta);

  const actions = document.createElement('div');
  actions.className = 'running-session-actions';

  const viewBtn = document.createElement('button');
  viewBtn.type = 'button';
  viewBtn.className = 'button button-ghost';
  viewBtn.textContent = 'View';
  viewBtn.addEventListener('click', async () => {
    await selectSession(session.id);
    closeConcurrencyModal();
    closeSessionsPane();
  });
  actions.appendChild(viewBtn);

  const terminateBtn = document.createElement('button');
  terminateBtn.type = 'button';
  terminateBtn.className = 'button button-primary';
  terminateBtn.textContent = options.pendingText ? 'Terminate & send' : 'Terminate';
  terminateBtn.addEventListener('click', async () => {
    terminateBtn.disabled = true;
    await terminateSession(session.id, options.pendingText || '');
  });
  actions.appendChild(terminateBtn);

  item.appendChild(copy);
  item.appendChild(actions);
  return item;
}

function getSessionContextMenu() {
  return document.getElementById('sessionContextMenu');
}

function isSessionContextMenuOpen() {
  const menu = getSessionContextMenu();
  return !!menu && !menu.classList.contains('hidden');
}

function ensureSessionContextMenu() {
  let menu = getSessionContextMenu();
  if (menu) return menu;

  menu = document.createElement('div');
  menu.id = 'sessionContextMenu';
  menu.className = 'session-context-menu hidden';
  menu.setAttribute('role', 'menu');
  menu.addEventListener('mousedown', (event) => event.stopPropagation());
  menu.addEventListener('click', (event) => event.stopPropagation());
  document.body.appendChild(menu);
  return menu;
}

function showSessionContextMenu(event, session) {
  if (!session?.id) return;
  event.preventDefault();
  event.stopPropagation();

  const menu = ensureSessionContextMenu();
  menu.innerHTML = '';

  const branchBtn = document.createElement('button');
  branchBtn.type = 'button';
  branchBtn.className = 'session-context-menu-item';
  branchBtn.setAttribute('role', 'menuitem');
  branchBtn.textContent = 'Branch session';
  if (getSessionStatus(session) === 'running') {
    branchBtn.disabled = true;
    branchBtn.title = 'Cancel the running session before branching it';
  }
  branchBtn.addEventListener('click', () => branchSession(session));
  menu.appendChild(branchBtn);

  menu.classList.remove('hidden');
  const padding = 8;
  const rect = menu.getBoundingClientRect();
  const left = Math.max(padding, Math.min(event.clientX || padding, window.innerWidth - rect.width - padding));
  const top = Math.max(padding, Math.min(event.clientY || padding, window.innerHeight - rect.height - padding));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  branchBtn.focus({ preventScroll: true });
}

function hideSessionContextMenu() {
  const menu = getSessionContextMenu();
  if (!menu) return;
  menu.classList.add('hidden');
  menu.innerHTML = '';
}

async function terminateSession(sessionId, pendingText = '') {
  try {
    setStatus('Terminating session…');
    const result = await window.yolo.cancelRun(sessionId);
    state.sessions = state.sessions.map((session) => session.id === sessionId ? { ...session, busy: false, status: 'cancelled' } : session);
    if (state.activeSessionId === sessionId) {
      state.busy = false;
      restoreQueuedToEditor(result?.queued);
      updateBusyUi();
    }
    await refreshConcurrencyState();
    renderSessions();
    setStatus('Session terminated');
    if (pendingText) {
      closeConcurrencyModal();
      await waitForSendSlot();
      await sendPrompt(pendingText);
    }
  } catch (error) {
    addAssistantError(error);
  }
}

async function deleteSession(sessionOrId, triggerButton) {
  const session = typeof sessionOrId === 'string'
    ? state.sessions.find((candidate) => candidate.id === sessionOrId) || { id: sessionOrId }
    : sessionOrId;
  const sessionId = session?.id;
  if (!sessionId) return;

  const previousActiveId = state.activeSessionId;
  try {
    if (triggerButton) triggerButton.disabled = true;
    setStatus('Removing session…');
    const payload = await window.yolo.deleteSession(sessionId);
    if (Object.prototype.hasOwnProperty.call(state.sessionReviews || {}, sessionId)) {
      delete state.sessionReviews[sessionId];
      saveSessionReviews();
    }
    applySessionPayload(payload);
    if (previousActiveId === sessionId || payload.activeSessionId !== previousActiveId) {
      state.currentAssistant = null;
      renderMessagesFromHistory(payload.active?.messages || [], {
        partialAssistantText: payload.active?.partialAssistantText || '',
        partialAssistantThinkingText: payload.active?.partialAssistantThinkingText || ''
      });
    }
    renderSessions();
    renderChrome();
    setStatus('Session removed');
  } catch (error) {
    addAssistantError(error);
  } finally {
    if (triggerButton?.isConnected) triggerButton.disabled = false;
  }
}

// Two-step inline confirm: first click arms for SESSION_REMOVE_ARM_MS, second click removes.
function bindSessionRemoveButton(button, session) {
  let armed = false;
  let disarmTimer = 0;

  const disarm = () => {
    armed = false;
    window.clearTimeout(disarmTimer);
    button.classList.remove('armed');
    button.title = 'Remove session';
  };

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!armed) {
      armed = true;
      button.classList.add('armed');
      button.title = 'Click again to remove';
      disarmTimer = window.setTimeout(disarm, SESSION_REMOVE_ARM_MS);
      return;
    }
    disarm();
    void deleteSession(session, button);
  });
  button.addEventListener('keydown', (event) => event.stopPropagation());
}

function getFilteredSortedSessions() {
  const query = normalizeSessionSearch(state.sessionBrowser.query);
  const filtered = query
    ? state.sessions.filter((session) => sessionMatchesQuery(session, query))
    : [...state.sessions];

  const sortKey = state.sessionBrowser.sortKey || 'date';
  const direction = state.sessionBrowser.sortDir === 'asc' ? 1 : -1;
  return filtered.sort((a, b) => compareSessionsForTable(a, b, sortKey) * direction || compareSessionsForTable(a, b, 'date') * -1);
}

function createSessionsTableHead() {
  const head = document.createElement('thead');
  const row = document.createElement('tr');
  row.appendChild(createSessionSortHeader('Date', 'date'));
  row.appendChild(createSessionSortHeader('Time', 'time'));
  row.appendChild(createSessionSortHeader('Preview', 'preview'));
  row.appendChild(createSessionActionsHeader());
  head.appendChild(row);
  return head;
}

function createSessionSortHeader(label, key) {
  const th = document.createElement('th');
  th.scope = 'col';
  th.className = `sessions-col-${key}`;
  th.setAttribute('aria-sort', state.sessionBrowser.sortKey === key ? (state.sessionBrowser.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');

  const button = document.createElement('button');
  button.type = 'button';
  button.className = `sessions-sort-button${state.sessionBrowser.sortKey === key ? ' active' : ''}`;
  button.textContent = label;
  if (state.sessionBrowser.sortKey === key) {
    const arrow = document.createElement('span');
    arrow.className = 'sort-arrow';
    arrow.innerHTML = state.sessionBrowser.sortDir === 'asc' ? icon('chevron-up') : icon('chevron-down');
    button.appendChild(arrow);
  }
  button.addEventListener('click', () => toggleSessionSort(key));
  th.appendChild(button);
  return th;
}

function createSessionActionsHeader() {
  const th = document.createElement('th');
  th.scope = 'col';
  th.className = 'sessions-col-actions';
  th.setAttribute('aria-label', 'Session actions');
  return th;
}

function createSessionTableRow(session) {
  const row = document.createElement('tr');
  row.className = `session-table-row${session.id === state.activeSessionId ? ' active' : ''}${getSessionStatus(session) === 'running' ? ' running' : ''}`;
  row.tabIndex = 0;
  row.setAttribute('role', 'button');
  row.dataset.sessionId = session.id;

  const date = document.createElement('td');
  date.className = 'sessions-date-cell';
  date.textContent = formatSessionDate(session.updatedAt || session.createdAt);

  const time = document.createElement('td');
  time.className = 'sessions-time-cell';
  time.textContent = getSessionStatus(session) === 'running'
    ? 'running'
    : getSessionStatus(session) === 'cancelled'
      ? 'cancelled'
      : formatSessionClock(session.updatedAt || session.createdAt);

  const preview = document.createElement('td');
  preview.className = 'sessions-preview-cell';
  const previewHoverText = [session.title || 'New chat', getSessionFullPathText(session)].filter(Boolean).join('\n');
  if (previewHoverText) preview.title = previewHoverText;
  const title = document.createElement('div');
  title.className = 'session-preview-title';
  title.textContent = session.title || 'New chat';
  if (previewHoverText) title.title = previewHoverText;
  const meta = document.createElement('div');
  meta.className = 'session-preview-meta';
  const metricsText = formatCompactSessionMetrics(session.metrics);
  meta.textContent = [session.workspaceRoot, metricsText, session.sessionFile].filter(Boolean).join(' · ');
  const metaTitle = [previewHoverText, metricsText ? buildSessionMetricsTitle(session.metrics) : ''].filter(Boolean).join('\n\n');
  if (metaTitle) meta.title = metaTitle;
  preview.appendChild(title);
  if (meta.textContent) preview.appendChild(meta);

  const actions = document.createElement('td');
  actions.className = 'sessions-actions-cell';
  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'session-remove-button';
  deleteBtn.innerHTML = icon('x');
  deleteBtn.setAttribute('aria-label', `Remove session ${session.title || 'New chat'}`);
  deleteBtn.title = 'Remove session';
  bindSessionRemoveButton(deleteBtn, session);
  actions.appendChild(deleteBtn);

  row.appendChild(date);
  row.appendChild(time);
  row.appendChild(preview);
  row.appendChild(actions);

  const select = async () => {
    markSessionReviewed(session);
    renderSessions();
    const selected = await selectSession(session.id);
    if (selected) closeSessionsPane();
  };
  row.addEventListener('click', select);
  row.addEventListener('contextmenu', (event) => showSessionContextMenu(event, session));
  row.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      select();
    }
  });
  return row;
}

function toggleSessionSort(key) {
  if (state.sessionBrowser.sortKey === key) {
    state.sessionBrowser.sortDir = state.sessionBrowser.sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    state.sessionBrowser.sortKey = key;
    state.sessionBrowser.sortDir = key === 'preview' ? 'asc' : 'desc';
  }
  renderAllSessions();
}

function compareSessionsForTable(a, b, key) {
  if (key === 'preview') return getSessionPreviewText(a).localeCompare(getSessionPreviewText(b), undefined, { sensitivity: 'base' });
  if (key === 'time') return getSessionTimeOfDay(a) - getSessionTimeOfDay(b);
  return getSessionTimestamp(a) - getSessionTimestamp(b);
}

function sessionMatchesQuery(session, query) {
  const haystack = normalizeSessionSearch([
    session.title,
    session.workspaceRoot,
    session.sessionFile,
    formatSessionDate(session.updatedAt || session.createdAt),
    formatSessionClock(session.updatedAt || session.createdAt)
  ].filter(Boolean).join(' '));
  return query.split(' ').filter(Boolean).every((part) => haystack.includes(part));
}

function normalizeSessionSearch(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getSessionPreviewText(session) {
  return String(session?.title || 'New chat');
}

function getSessionFullPathText(session) {
  return [
    session?.workspaceRoot ? `Workspace: ${session.workspaceRoot}` : '',
    session?.sessionFile ? `Session file: ${session.sessionFile}` : ''
  ].filter(Boolean).join('\n');
}

function getSessionTimestamp(session) {
  const time = new Date(session?.updatedAt || session?.createdAt || 0).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function getSessionTimeOfDay(session) {
  const date = new Date(session?.updatedAt || session?.createdAt || 0);
  const time = date.getTime();
  if (Number.isNaN(time)) return 0;
  return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
}

function formatSessionListStatus(session) {
  const status = getSessionStatus(session);
  if (status === 'running') return 'running';
  if (status === 'cancelled') return 'cancelled';
  return formatSessionTime(session.updatedAt);
}

function getSessionIndicatorTitle(indicatorState) {
  if (indicatorState === 'running') return 'Running';
  if (indicatorState === 'ready') return 'New result ready';
  if (indicatorState === 'cancelled') return 'Cancelled';
  return 'Reviewed';
}

function getSessionIndicatorLabel(indicatorState) {
  if (indicatorState === 'running') return 'Session running';
  if (indicatorState === 'ready') return 'Session has a new result';
  if (indicatorState === 'cancelled') return 'Session cancelled';
  return 'Session reviewed';
}

function createSessionItem(session, { showWorkspace = false, closeOnSelect = false } = {}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `session-item${session.id === state.activeSessionId ? ' active' : ''}`;
  button.dataset.sessionId = session.id;

  const title = document.createElement('div');
  title.className = 'session-item-title';
  title.textContent = session.title || 'New chat';

  const indicatorState = getSessionIndicatorState(session);
  const meta = document.createElement('div');
  meta.className = `session-item-meta${indicatorState === 'running' ? ' running' : ''}${indicatorState === 'cancelled' ? ' cancelled' : ''}`;

  const time = document.createElement('span');
  time.className = 'session-item-time';
  time.textContent = formatSessionListStatus(session);
  meta.appendChild(time);

  const status = document.createElement('span');
  status.className = `session-status-dot ${indicatorState}`;
  status.title = getSessionIndicatorTitle(indicatorState);
  status.setAttribute('aria-label', getSessionIndicatorLabel(indicatorState));
  meta.appendChild(status);

  if (showWorkspace && session.workspaceRoot) {
    const separator = document.createElement('span');
    separator.className = 'session-item-separator';
    separator.textContent = '·';

    const workspace = document.createElement('span');
    workspace.className = 'session-item-workspace';
    workspace.textContent = displayWorkspaceName(session.workspaceRoot);

    meta.appendChild(separator);
    meta.appendChild(workspace);
  }

  const metricsText = formatCompactSessionMetrics(session.metrics);
  if (metricsText) {
    const separator = document.createElement('span');
    separator.className = 'session-item-separator';
    separator.textContent = '·';

    const usage = document.createElement('span');
    usage.className = 'session-item-usage';
    usage.textContent = metricsText;
    usage.title = buildSessionMetricsTitle(session.metrics);

    meta.appendChild(separator);
    meta.appendChild(usage);
  }

  button.appendChild(title);
  button.appendChild(meta);

  // A <span>, not a <button>: interactive descendants are invalid inside the row button.
  const removeBtn = document.createElement('span');
  removeBtn.className = 'session-remove-button';
  removeBtn.setAttribute('role', 'button');
  removeBtn.setAttribute('aria-label', `Remove session ${session.title || 'New chat'}`);
  removeBtn.title = 'Remove session';
  removeBtn.tabIndex = -1;
  removeBtn.innerHTML = icon('x');
  removeBtn.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    removeBtn.click();
  });
  bindSessionRemoveButton(removeBtn, session);
  button.appendChild(removeBtn);

  button.addEventListener('click', async () => {
    markSessionReviewed(session);
    renderSessions();
    const selected = await selectSession(session.id);
    if (selected && closeOnSelect) closeSessionsPane();
  });
  button.addEventListener('contextmenu', (event) => showSessionContextMenu(event, session));
  return button;
}

function formatSessionDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: '2-digit' }).format(date);
}

function formatSessionClock(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(date);
}

function formatDateTime(value) {
  const date = formatSessionDate(value);
  const time = formatSessionClock(value);
  return [date, time].filter(Boolean).join(' ');
}

function formatSessionTime(value) {
  if (!value) return '';
  const date = new Date(value);
  const time = date.getTime();
  if (Number.isNaN(time)) return '';

  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.max(1, Math.floor(seconds / 60));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 52) return `${weeks}w ago`;
  const years = Math.floor(weeks / 52);
  return `${years}y ago`;
}

function updateBusyUi() {
  const label = els.sendBtn.querySelector('span');
  if (label) label.textContent = state.busy ? 'Steer' : 'Send';
  els.followUpBtn.classList.toggle('hidden', !state.busy);
  els.cancelBtn.classList.toggle('hidden', !state.busy);
  if (!state.busy) els.cancelBtn.disabled = false;
  if (isSettingsTabActive('skills')) renderSkillsPane();
}

async function primaryAction() {
  const text = getPromptText().trim();
  if (isStopCommand(text)) {
    clearPrompt();
    autoGrowPrompt();
    if (state.busy) return cancelRun();
    setStatus('No active run to stop');
    return;
  }
  if (state.busy) return queuePrompt('steer');
  return sendPrompt(text);
}

async function ensureCanSendNow(text) {
  try {
    const concurrency = await window.yolo.getConcurrencyState();
    state.concurrency = {
      ...state.concurrency,
      ...normalizeConcurrencyState(concurrency),
      pendingText: text
    };
    renderRunningSessions();
    if (state.concurrency.runningCount < state.concurrency.maxConcurrency) return true;
    openConcurrencyModal(text);
    return false;
  } catch (error) {
    setStatus(error.message || 'Failed to check session concurrency');
    return true;
  }
}

function openConcurrencyModal(pendingText) {
  if (!els.concurrencyModal) return;
  const running = getRunningSessionsForDisplay();
  const max = normalizeMaxConcurrency(state.concurrency.maxConcurrency, state.settings.maxConcurrency);
  state.concurrency.pendingText = pendingText;
  if (els.concurrencyModalSummary) {
    els.concurrencyModalSummary.textContent = `${running.length} / ${max} sessions are running. Terminate one blocking session to send this message now, or cancel and wait.`;
  }
  if (els.concurrencyBlockersList) {
    els.concurrencyBlockersList.innerHTML = '';
    if (!running.length) {
      els.concurrencyBlockersList.innerHTML = '<div class="sessions-empty table-empty">No blocking sessions found. Try Send again.</div>';
    } else {
      for (const session of running) els.concurrencyBlockersList.appendChild(createRunningSessionItem(session, { pendingText }));
    }
  }
  els.concurrencyModal.classList.remove('hidden');
}

function closeConcurrencyModal() {
  if (els.concurrencyModal) els.concurrencyModal.classList.add('hidden');
  state.concurrency.pendingText = '';
}

async function openCheckpointsModal() {
  if (!window.yolo?.listCheckpoints || !els.checkpointsModal) return;
  els.checkpointsModal.classList.remove('hidden');
  await renderCheckpoints();
}

// ---- Git panel ----

async function openGitModal() {
  if (!els.gitModal || !window.yolo?.gitSummary) return;
  els.gitModal.classList.remove('hidden');
  await renderGitStatus();
}

function closeGitModal() {
  if (els.gitModal) els.gitModal.classList.add('hidden');
}

async function renderGitStatus() {
  if (!els.gitStatusBody) return;
  els.gitStatusBody.innerHTML = '<div class="git-loading">Checking repository…</div>';
  let summary;
  try {
    summary = await window.yolo.gitSummary(state.activeSessionId);
  } catch (error) {
    els.gitStatusBody.innerHTML = `<div class="git-empty">${escapeHtml(displayError(error))}</div>`;
    return;
  }

  if (!summary?.repo) {
    if (els.gitBtn) els.gitBtn.hidden = true;
    els.gitStatusBody.innerHTML = '<div class="git-empty">This workspace is not a git repository.</div>';
    return;
  }
  if (els.gitBtn) els.gitBtn.hidden = false;

  const trackBadge = `${summary.ahead || 0}↑ ${summary.behind || 0}↓`;
  if (els.gitModalSubtitle) {
    els.gitModalSubtitle.textContent = `${summary.branch || 'HEAD'} · ${trackBadge} · ${summary.diffStat?.files || 0} changed file(s) (+${summary.diffStat?.insertions || 0}/-${summary.diffStat?.deletions || 0})`;
  }

  const sections = [];

  const fileSection = (title, rows, render) => {
    if (!rows?.length) return '';
    const list = document.createElement('div');
    list.className = 'git-file-list';
    for (const row of rows.slice(0, 30)) list.appendChild(render(row));
    return `<div class="git-section-title">${title} (${rows.length})</div>` + list.outerHTML;
  };
  const fileRow = (path, label, tone) => `<div class="git-file-row ${tone || ''}"><span class="git-file-status">${escapeHtml(label)}</span><span class="git-file-path">${escapeHtml(path)}</span></div>`;

  sections.push(fileSection('Staged', summary.staged, (entry) => fileRow(entry.path, entry.status, 'staged')));
  sections.push(fileSection('Unstaged', summary.unstaged, (entry) => fileRow(entry.path, entry.status, '')));
  sections.push(fileSection('Untracked', summary.untracked, (path) => fileRow(path, 'new', 'untracked')));

  if (summary.log?.length) {
    const logHtml = summary.log.map((entry) => `<div class="git-log-row"><span class="git-log-hash">${escapeHtml(entry.hash)}</span><span class="git-log-subject">${escapeHtml(entry.subject)}</span><span class="git-log-meta">${escapeHtml(entry.author)} · ${escapeHtml((entry.date || '').slice(0, 10))}</span></div>`).join('');
    sections.push(`<div class="git-section-title">Recent commits</div><div class="git-log">${logHtml}</div>`);
  }

  sections.push('<div class="git-hint">Ask the agent to commit — it proposes the message and files, you confirm before anything is committed.</div>');

  els.gitStatusBody.innerHTML = sections.filter(Boolean).join('') || '<div class="git-empty">Working tree clean.</div>';
}

async function refreshGitButtonVisibility() {
  if (!els.gitBtn || !window.yolo?.gitSummary) return;
  try {
    const summary = await window.yolo.gitSummary(state.activeSessionId);
    els.gitBtn.hidden = !summary?.repo;
  } catch {
    els.gitBtn.hidden = false;
  }
}

// ---- Terminal panel ----

// Quick edit-review toggle on the control strip: flips between applying
// edits immediately and gating each change behind in-chat approval.
async function toggleEditReview() {
  if (!window.yolo?.setEditReview || !els.reviewToggleBtn) return;
  if (state.busy) {
    setStatus('Cancel the running session before changing edit review.');
    return;
  }
  const next = state.settings.editReview === 'review' ? 'auto' : 'review';
  els.reviewToggleBtn.disabled = true;
  try {
    const result = await window.yolo.setEditReview(next);
    state.settings.editReview = result?.editReview || next;
    syncReviewToggleState();
    setStatus(state.settings.editReview === 'review'
      ? 'Edit review on — the agent will pause for your approval on every file change'
      : 'Edit review off — changes apply immediately (checkpoints still protect you)');
  } catch (error) {
    setStatus(displayError(error));
  } finally {
    els.reviewToggleBtn.disabled = false;
  }
}

function syncReviewToggleState() {
  if (els.reviewToggleState) {
    els.reviewToggleState.textContent = state.settings.editReview === 'review' ? 'On' : 'Auto';
  }
  if (els.reviewToggleBtn) {
    els.reviewToggleBtn.classList.toggle('active', state.settings.editReview === 'review');
  }
}

// A checkpoint just landed — a gentle green pulse tells the user a safety
// net appeared, without interrupting the run.
function pulseCheckpointControl() {
  if (!els.checkpointsBtn) return;
  els.checkpointsBtn.classList.remove('pulse-green');
  void els.checkpointsBtn.offsetWidth;
  els.checkpointsBtn.classList.add('pulse-green');
}

function markAssistantStreaming(shell, streaming) {
  if (!shell?.message) return;
  shell.message.classList.toggle('streaming', !!streaming);
}

function flashRunComplete() {
  const message = els.messages.querySelector('.message.assistant:last-of-type');
  if (!message) return;
  message.classList.remove('run-complete');
  void message.offsetWidth;
  message.classList.add('run-complete');
}

function toggleTerminalPanel() {
  if (!els.terminalPanel) return;
  const opening = els.terminalPanel.classList.contains('hidden');
  els.terminalPanel.classList.toggle('hidden');
  if (opening) els.terminalInput?.focus();
}

function appendTerminalOutput(chunk) {
  if (!els.terminalOutput) return;
  els.terminalOutput.textContent += chunk;
  // Keep the buffer bounded so a runaway command can't balloon the DOM.
  if (els.terminalOutput.textContent.length > 200_000) {
    els.terminalOutput.textContent = els.terminalOutput.textContent.slice(-150_000);
  }
  els.terminalOutput.scrollTop = els.terminalOutput.scrollHeight;
}

async function runTerminalCommand(command) {
  appendTerminalOutput(`\n§ ${command}\n`);
  if (!window.yolo?.terminalRun) return;
  try {
    const result = await window.yolo.terminalRun('main', command);
    if (result?.output) appendTerminalOutput(`${result.output}\n`);
    if (result?.exitCode > 0) appendTerminalOutput(`[exit ${result.exitCode}]\n`);
    if (result?.timedOut) appendTerminalOutput('[command timed out]\n');
  } catch (error) {
    appendTerminalOutput(`Terminal error: ${displayError(error)}\n`);
  }
}

// ---- Run change-set summary ----

function renderRunChanges(event = {}) {
  const shell = ensureAssistantShell();
  const root = document.createElement('div');
  root.className = 'run-changes-card';

  const head = document.createElement('div');
  head.className = 'run-changes-head';
  const title = document.createElement('span');
  title.className = 'run-changes-title';
  title.textContent = `Changed ${event.totals?.files || 0} file(s)`;
  const stats = document.createElement('span');
  stats.className = 'diff-stats';
  stats.innerHTML = `<span class="diff-added">+${formatCount(event.totals?.added)}</span><span class="diff-removed">-${formatCount(event.totals?.removed)}</span>`;
  head.appendChild(title);
  head.appendChild(stats);
  root.appendChild(head);

  const list = document.createElement('div');
  list.className = 'run-changes-files';
  for (const file of (event.files || []).slice(0, 12)) {
    const line = document.createElement('div');
    line.className = 'run-changes-file';

    const label = document.createElement('span');
    label.textContent = `${file.created ? '+' : '✎'} ${file.path} (+${formatCount(file.added)}/-${formatCount(file.removed)})`;
    line.appendChild(label);

    // Per-file revert: restores just this file from the run checkpoint.
    if (event.checkpointId && file.absolutePath) {
      const fileRevert = document.createElement('button');
      fileRevert.type = 'button';
      fileRevert.className = 'run-changes-file-revert';
      fileRevert.textContent = 'revert';
      fileRevert.title = `Revert ${file.path} to its pre-run state`;
      fileRevert.addEventListener('click', async () => {
        fileRevert.disabled = true;
        fileRevert.textContent = '…';
        try {
          const result = await window.yolo.revertCheckpointFile(state.activeSessionId, event.checkpointId, file.absolutePath);
          fileRevert.textContent = result?.removed ? 'removed' : 'reverted';
          setStatus(`Reverted ${file.path}.`);
        } catch (error) {
          fileRevert.textContent = 'revert';
          fileRevert.disabled = false;
          setStatus(displayError(error));
        }
      });
      line.appendChild(fileRevert);
    }
    list.appendChild(line);
  }
  if ((event.files || []).length > 12) {
    const more = document.createElement('div');
    more.className = 'run-changes-file more';
    more.textContent = `+${event.files.length - 12} more…`;
    list.appendChild(more);
  }
  root.appendChild(list);

  if (event.checkpointId) {
    const revert = document.createElement('button');
    revert.type = 'button';
    revert.className = 'diff-revert-btn run-changes-revert';
    revert.textContent = 'Revert all changes';
    revert.addEventListener('click', async () => {
      revert.disabled = true;
      revert.textContent = 'Restoring…';
      try {
        const result = await window.yolo.restoreCheckpoint(state.activeSessionId, event.checkpointId);
        if (result?.cancelled) {
          revert.textContent = 'Revert all changes';
          revert.disabled = false;
          return;
        }
        revert.textContent = `Reverted ${result?.restored ?? 0} file(s)`;
        setStatus('Run reverted. Ask the agent to re-read files before further edits.');
      } catch (error) {
        revert.textContent = 'Revert all changes';
        revert.disabled = false;
        setStatus(displayError(error));
      }
    });
    root.appendChild(revert);
  }

  shell.activity.appendChild(root);
  markAssistantHasActivity(shell);
  scrollToBottom();
}

function openSaveSkillModal() {  if (!els.saveSkillModal || !window.yolo?.createSkillFromSession) return;
  if (els.saveSkillStatus) els.saveSkillStatus.textContent = '';
  if (els.skillNameInput) els.skillNameInput.value = '';
  if (els.skillDescriptionInput) els.skillDescriptionInput.value = '';
  els.saveSkillModal.classList.remove('hidden');
  els.skillNameInput?.focus();
}

function closeSaveSkillModal() {
  if (els.saveSkillModal) els.saveSkillModal.classList.add('hidden');
}

async function confirmSaveSkill() {
  if (!els.skillNameInput || !els.confirmSaveSkillBtn) return;
  const name = els.skillNameInput.value.trim();
  const description = els.skillDescriptionInput?.value?.trim() || '';
  if (!name) {
    if (els.saveSkillStatus) els.saveSkillStatus.textContent = 'Give the skill a name first.';
    els.skillNameInput.focus();
    return;
  }

  els.confirmSaveSkillBtn.disabled = true;
  if (els.saveSkillStatus) els.saveSkillStatus.textContent = 'Creating skill…';
  try {
    const result = await window.yolo.createSkillFromSession(state.activeSessionId, { name, description });
    closeSaveSkillModal();
    setStatus(`Skill "${result?.name || name}" saved to your YOLO Auto home — edit it in Settings → Skills.`);
  } catch (error) {
    if (els.saveSkillStatus) els.saveSkillStatus.textContent = displayError(error);
  } finally {
    els.confirmSaveSkillBtn.disabled = false;
  }
}

function closeCheckpointsModal() {
  if (els.checkpointsModal) els.checkpointsModal.classList.add('hidden');
}

async function renderCheckpoints() {
  if (!els.checkpointsList) return;
  if (els.checkpointsModal?.classList.contains('hidden')) return;

  els.checkpointsList.innerHTML = '';
  if (els.checkpointsStatus) els.checkpointsStatus.textContent = 'Loading checkpoints…';

  let checkpoints = [];
  try {
    checkpoints = await window.yolo.listCheckpoints(state.activeSessionId) || [];
  } catch (error) {
    if (els.checkpointsStatus) els.checkpointsStatus.textContent = `Failed to load checkpoints: ${displayError(error)}`;
    return;
  }

  if (els.checkpointsStatus) {
    els.checkpointsStatus.textContent = checkpoints.length === 0
      ? 'No checkpoints yet. One is created automatically the first time an agent run edits a file.'
      : `${checkpoints.length} checkpoint(s) kept for this session (newest first, oldest pruned).`;
  }

  for (const checkpoint of checkpoints) {
    els.checkpointsList.appendChild(createCheckpointItem(checkpoint));
  }
}

function createCheckpointItem(checkpoint = {}) {
  const root = document.createElement('div');
  root.className = 'checkpoint-item';

  const info = document.createElement('div');
  info.className = 'checkpoint-info';
  const title = document.createElement('div');
  title.className = 'checkpoint-title';
  title.textContent = checkpoint.label || 'Agent run';
  const meta = document.createElement('div');
  meta.className = 'checkpoint-meta';
  const created = Array.isArray(checkpoint.files) ? checkpoint.files.filter((file) => !file.existed).length : 0;
  meta.textContent = `${formatDateTime(checkpoint.createdAt)} · ${checkpoint.fileCount || 0} file(s)${created ? ` · ${created} created` : ''}`;
  info.appendChild(title);
  info.appendChild(meta);

  if (Array.isArray(checkpoint.files) && checkpoint.files.length > 0) {
    const files = document.createElement('div');
    files.className = 'checkpoint-files';
    for (const file of checkpoint.files.slice(0, 12)) {
      const line = document.createElement('div');
      line.className = 'checkpoint-file';
      line.textContent = `${file.existed ? '✎' : '+'} ${shortenFilePath(file.path)}`;
      files.appendChild(line);
    }
    if (checkpoint.files.length > 12) {
      const more = document.createElement('div');
      more.className = 'checkpoint-file more';
      more.textContent = `+${checkpoint.files.length - 12} more…`;
      files.appendChild(more);
    }
    info.appendChild(files);
  }

  const restore = document.createElement('button');
  restore.type = 'button';
  restore.className = 'button button-ghost checkpoint-restore-btn';
  restore.textContent = 'Restore';
  restore.addEventListener('click', async () => {
    restore.disabled = true;
    restore.textContent = 'Restoring…';
    try {
      const result = await window.yolo.restoreCheckpoint(state.activeSessionId, checkpoint.id);
      if (result?.cancelled) {
        restore.textContent = 'Restore';
        restore.disabled = false;
        return;
      }
      setStatus(`Restored ${result?.restored ?? 0} file(s), removed ${result?.removed ?? 0} created file(s).`);
      restore.textContent = 'Restored';
    } catch (error) {
      restore.textContent = 'Restore';
      restore.disabled = false;
      setStatus(displayError(error));
    }
  });

  root.appendChild(info);
  root.appendChild(restore);
  return root;
}

function shortenFilePath(value) {
  const text = String(value || '');
  return text.length > 72 ? `…${text.slice(-71)}` : text;
}

async function sendPrompt(providedText) {
  const text = (providedText ?? getPromptText()).trim();
  const images = [...(state.composerImages || [])];
  if ((!text && images.length === 0) || state.busy) return;

  const canSend = await ensureCanSendNow(text);
  if (!canSend) return;

  const runSessionId = state.activeSessionId;
  state.stickToBottom = true;
  state.busy = true;
  updateBusyUi();
  clearPrompt();
  clearComposerImages();
  autoGrowPrompt();
  setStatus('Thinking…');

  removeWelcome();
  const optimisticUser = addMessage('user', images.length > 0 ? `${text}${text ? ' ' : ''}[🖼 ${images.length} image${images.length > 1 ? 's' : ''} attached]`.trim() : text);
  state.currentAssistant = addAssistantShell();
  let runCancelled = false;

  try {
    updateLocalSessionAfterSend(text || 'Image message', runSessionId);
    const response = await window.yolo.sendMessage(
      runSessionId,
      text,
      images.length > 0 ? images : undefined,
      state.agentMode !== 'chat' ? state.agentMode : undefined
    );
    if (state.activeSessionId === runSessionId && response?.content && state.currentAssistant && isAssistantShellEmpty(state.currentAssistant)) {
      setAssistantContent(state.currentAssistant, response.content || '(no response)');
    }
  } catch (error) {
    const errorText = displayError(error);
    if (/max concurrent sessions reached/i.test(errorText)) {
      if (state.activeSessionId === runSessionId) {
        setPromptText(text);
        autoGrowPrompt();
        if (state.currentAssistant && isAssistantShellEmpty(state.currentAssistant)) {
          state.currentAssistant.message.remove();
          removeHistoryItem(state.currentAssistant.historyItem);
        }
        optimisticUser?.message?.remove();
        removeHistoryItem(optimisticUser?.historyItem);
        state.currentAssistant = null;
        await refreshConcurrencyState();
        openConcurrencyModal(text);
      }
    } else if (isCancellationMessage(errorText) && state.activeSessionId === runSessionId) {
      runCancelled = true;
      markPendingToolsCancelled(state.currentAssistant);
      setStatus('Cancelled');
    } else if (state.activeSessionId === runSessionId) {
      renderAssistantError(errorText);
    }
  } finally {
    state.sessions = state.sessions.map((session) => {
      if (session.id !== runSessionId) return session;
      const cancelled = runCancelled || getSessionStatus(session) === 'cancelled';
      return { ...session, busy: false, status: cancelled ? 'cancelled' : 'idle' };
    });
    if (state.activeSessionId === runSessionId) {
      state.busy = false;
      markAssistantStreaming(state.currentAssistant, false);
      if (!runCancelled) flashRunComplete();
      state.currentAssistant = null;
      updateBusyUi();
      if (!els.statusText.textContent || isWorkingStatus(els.statusText.textContent)) setStatus(runCancelled ? 'Cancelled' : 'Ready');
      scrollToBottom();
    }
    renderSessions();
  }
}

function updateLocalSessionAfterSend(text, sessionId = state.activeSessionId) {
  if (!sessionId) return;
  const title = makeSessionTitle(text);
  state.sessions = state.sessions.map((session) => {
    if (session.id !== sessionId) return session;
    const nextTitle = session.title === 'New chat' ? title : session.title;
    const next = { ...session, title: nextTitle, busy: true, status: 'running', updatedAt: new Date().toISOString() };
    if (sessionId === state.activeSessionId) state.activeSession = next;
    return next;
  });
  renderSessions();
}

function makeSessionTitle(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'New chat';
  return clean.length > 48 ? `${clean.slice(0, 45)}…` : clean;
}

function isStopCommand(text) {
  const normalized = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[.!?！？…,，。;；:：'"’”)]*$/u, '')
    .replace(/\s+/g, ' ');
  return new Set(['/stop', 'stop', '/abort', 'abort', '/cancel', 'cancel', 'esc', 'escape']).has(normalized);
}

async function queuePrompt(mode) {
  const text = getPromptText().trim();
  if (!text || !state.busy) return;

  if (isStopCommand(text)) {
    clearPrompt();
    autoGrowPrompt();
    await cancelRun();
    return;
  }

  clearPrompt();
  autoGrowPrompt();
  setStatus(mode === 'followUp' ? 'Queueing follow-up…' : 'Queueing steering…');

  try {
    if (mode === 'followUp') await window.yolo.followUp(state.activeSessionId, text);
    else await window.yolo.steer(state.activeSessionId, text);
  } catch (error) {
    setPromptText(text);
    autoGrowPrompt();
    addAssistantError(error);
  }
}

async function updateSessionThinkingLevel() {
  const level = normalizeThinkingLevel(els.thinkingLevelSelect.value);
  if (!state.activeSessionId) return;

  try {
    const payload = await window.yolo.setSessionThinkingLevel(state.activeSessionId, level);
    applySessionPayload(payload);
    renderChrome();
    setStatus(`Thinking: ${displayThinkingLevel(level)}`);
  } catch (error) {
    els.thinkingLevelSelect.value = getActiveThinkingLevel();
    addAssistantError(error);
  }
}

async function cancelRun() {
  if (!state.busy) return;
  const cancelSessionId = state.activeSessionId;
  els.cancelBtn.disabled = true;
  setStatus('Cancelling…');
  markPendingToolsCancelled(state.currentAssistant);

  try {
    const result = await window.yolo.cancelRun(cancelSessionId);
    restoreQueuedToEditor(result?.queued);
    state.sessions = state.sessions.map((session) => session.id === cancelSessionId ? { ...session, busy: false, status: 'cancelled' } : session);
    if (state.activeSessionId === cancelSessionId) {
      state.busy = false;
      updateBusyUi();
      setStatus('Cancelled');
    }
    renderSessions();
  } catch (error) {
    els.cancelBtn.disabled = false;
    addAssistantError(error);
  }
}

function restoreQueuedToEditor(queued) {
  const messages = [
    ...(queued?.steering || []),
    ...(queued?.followUp || [])
  ];
  if (messages.length === 0) return;

  const restored = messages.join('\n\n');
  const current = getPromptText().trim();
  setPromptText(current ? `${current}\n\n${restored}` : restored);
  autoGrowPrompt();
  focusPromptEnd();
}

function recordHistoryItem(item) {
  if (state.chatRender.renderingHistory || !item) return null;
  state.chatRender.items.push(item);
  return item;
}

function removeHistoryItem(item) {
  if (!item) return;
  const index = state.chatRender.items.indexOf(item);
  if (index === -1) return;
  state.chatRender.items.splice(index, 1);
  state.chatRender.renderedStart = Math.min(state.chatRender.renderedStart, state.chatRender.items.length);
}

function assistantHistoryItemHasDisplay(item = {}) {
  return String(item.content || item.thinking || item.error || '').trim() || (item.tools || []).length > 0;
}

function addMessage(role, content, options = {}) {
  const message = document.createElement('article');
  message.className = `message ${role}${isGoalMessage(role, content) ? ' goal' : ''}`;

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = role === 'user' ? 'you' : 'ya';

  const bubble = document.createElement('div');
  bubble.className = 'bubble';

  let thinking;
  if (role === 'assistant' && String(options.thinking || '').trim()) {
    thinking = createThinkingBlock();
    setRenderedText(thinking.content, options.thinking, { limit: THINKING_TEXT_COLLAPSE_CHARS, label: 'thinking' });
    thinking.root.hidden = false;
    message.classList.add('has-thinking');
    bubble.appendChild(thinking.root);
  }

  const contentEl = document.createElement('div');
  contentEl.className = 'content';
  setRenderedText(contentEl, content);

  bubble.appendChild(contentEl);
  message.appendChild(avatar);
  message.appendChild(bubble);
  els.messages.appendChild(message);
  const historyItem = recordHistoryItem({ type: 'message', role, content });
  scrollToBottom();
  return { message, bubble, thinking: thinking?.root, thinkingContent: thinking?.content, content: contentEl, historyItem };
}

function addSkillMessage(skillBlock) {
  const message = document.createElement('article');
  message.className = 'message skill';

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = 'sk';

  const bubble = document.createElement('div');
  bubble.className = 'bubble';

  const contentEl = document.createElement('div');
  contentEl.className = 'content';

  const title = document.createElement('div');
  title.className = 'skill-title';
  title.textContent = `Skill used: ${skillBlock.name || 'skill'}`;
  contentEl.appendChild(title);

  if (skillBlock.location) {
    const meta = document.createElement('div');
    meta.className = 'skill-meta';
    meta.textContent = skillBlock.location;
    contentEl.appendChild(meta);
  }

  bubble.appendChild(contentEl);
  message.appendChild(avatar);
  message.appendChild(bubble);
  els.messages.appendChild(message);
  const historyItem = recordHistoryItem({ type: 'skill', skillBlock });
  scrollToBottom();
  return { message, bubble, content: contentEl, historyItem };
}

function createThinkingBlock() {
  const root = document.createElement('div');
  root.className = 'thinking-block';
  root.hidden = true;

  const label = document.createElement('div');
  label.className = 'thinking-label';
  label.textContent = 'Thinking';

  const content = document.createElement('div');
  content.className = 'thinking-content';

  root.appendChild(label);
  root.appendChild(content);
  return { root, content };
}

function addAssistantShell() {
  const message = document.createElement('article');
  message.className = 'message assistant';

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = 'ya';

  const bubble = document.createElement('div');
  bubble.className = 'bubble';

  const thinking = createThinkingBlock();

  const activity = document.createElement('div');
  activity.className = 'activity';

  const content = document.createElement('div');
  content.className = 'content';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'message-copy-btn';
  copyBtn.textContent = 'Copy';
  copyBtn.title = 'Copy the full reply as markdown';
  copyBtn.addEventListener('click', async () => {
    const raw = String(shell.historyItem?.content || content.textContent || '');
    const ok = await copyTextToClipboard(raw);
    copyBtn.textContent = ok ? 'Copied' : 'Failed';
    setTimeout(() => {
      copyBtn.textContent = 'Copy';
    }, 1500);
  });

  bubble.appendChild(copyBtn);
  bubble.appendChild(thinking.root);
  bubble.appendChild(activity);
  bubble.appendChild(content);
  message.appendChild(avatar);
  message.appendChild(bubble);
  els.messages.appendChild(message);
  const historyItem = recordHistoryItem({ type: 'assistant', content: '', thinking: '', tools: [], error: '' });
  scrollToBottom();

  const shell = { message, bubble, thinking: thinking.root, thinkingContent: thinking.content, activity, content, tools: new Map(), historyItem };
  return shell;
}

function ensureAssistantShell() {
  if (!state.currentAssistant) state.currentAssistant = addAssistantShell();
  return state.currentAssistant;
}

function setAssistantThinking(shell, thinkingText) {
  const text = String(thinkingText || '').trim();
  if (!shell?.thinking || !shell?.thinkingContent || !text) return;

  setRenderedText(shell.thinkingContent, text, { limit: THINKING_TEXT_COLLAPSE_CHARS, label: 'thinking' });
  if (shell.historyItem) shell.historyItem.thinking = text;
  shell.thinking.hidden = false;
  shell.message.classList.add('has-thinking');
}

// Markdown re-rendering on every stream delta is O(text) per token, which
// janks long outputs. Coalesce renders to at most one per frame window; the
// trailing timer always flushes the final state.
const STREAM_RENDER_INTERVAL_MS = 150;
const streamRenderState = new WeakMap();

function setAssistantContent(shell, contentText) {
  if (!shell?.content) return;
  const text = String(contentText || '');
  if (shell.message) shell.message.classList.toggle('goal', isGoalAssistantText(text));
  markAssistantStreaming(shell, true);
  scheduleStreamRender(shell.content, text || '(no response)');
  if (shell.historyItem) shell.historyItem.content = text;
}

function scheduleStreamRender(element, text) {
  const state = streamRenderState.get(element) || { lastRenderAt: 0, timer: null, text: '' };
  state.text = text;
  streamRenderState.set(element, state);

  const elapsed = Date.now() - state.lastRenderAt;
  if (state.timer) clearTimeout(state.timer);

  if (elapsed >= STREAM_RENDER_INTERVAL_MS) {
    flushStreamRender(element);
    return;
  }
  state.timer = setTimeout(() => flushStreamRender(element), STREAM_RENDER_INTERVAL_MS - elapsed);
}

function flushStreamRender(element) {
  const state = streamRenderState.get(element);
  if (!state) return;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  state.lastRenderAt = Date.now();
  setRenderedText(element, state.text);
}

function markAssistantHasActivity(shell) {
  if (shell?.message) shell.message.classList.add('has-activity');
}

function isAssistantShellEmpty(shell) {
  return !shell.content.textContent.trim()
    && !shell.thinkingContent?.textContent?.trim()
    && shell.activity.childElementCount === 0;
}

function addAssistantError(error) {
  renderAssistantError(error);
}

function renderAssistantError(error) {
  removeWelcome();
  const errorText = displayError(error);
  const shell = ensureAssistantShell();
  if (shell.errorText === errorText) return;
  markPendingToolsFailed(shell, errorText);
  shell.content.innerHTML = `<span class="error-text">Error: ${escapeHtml(errorText)}</span>`;
  if (shell.historyItem) shell.historyItem.error = errorText;
  shell.message.classList.add('has-error');
  shell.errorText = errorText;
  setStatus(`Error: ${errorText}`);
  scrollToBottom();
}

function displayError(error) {
  const message = error?.message || String(error);
  return message
    .replace(/^Error invoking remote method '[^']+': Error:\s*/, '')
    .replace(/^Error:\s*/, '');
}

function isCancellationMessage(message) {
  return /\b(abort(?:ed)?|cancelled|canceled)\b/i.test(String(message || ''));
}

function handleAgentEvent(event) {
  if (!event) return;

  if (event.type === 'sessions:update') {
    state.sessions = event.sessions || [];
    ensureSessionReviewBaseline();
    state.concurrency.runningSessions = state.sessions.filter((session) => session.busy);
    state.concurrency.runningCount = state.concurrency.runningSessions.length;
    const active = state.sessions.find((session) => session.id === state.activeSessionId);
    if (active) {
      state.activeSession = active;
      state.busy = !!active.busy;
      renderSessionMetrics();
      updateBusyUi();
    }
    renderSessions();
    renderWorkspaceSelect();
    renderRunningSessions();
    return;
  }

  if (event.type === 'session:metrics') {
    applySessionMetricsEvent(event);
    return;
  }

  if (event.type === 'quota:snapshot') {
    updateQuotaSnapshot(event.quota);
    return;
  }

  if (event.sessionId && event.sessionId !== state.activeSessionId) {
    return;
  }

  if (event.type === 'status') {
    setStatus(event.message || 'Ready');
    return;
  }

  if (event.type === 'run:error') {
    renderAssistantError(event.message || 'Run failed');
    return;
  }

  if (event.type === 'queue:update') {
    state.queues = {
      steering: event.steering || [],
      followUp: event.followUp || []
    };
    renderQueue();
    return;
  }

  if (event.type === 'assistant:thinking') {
    const shell = ensureAssistantShell();
    setAssistantThinking(shell, event.content || '');
    scrollToBottom();
    return;
  }

  if (event.type === 'assistant:content') {
    const shell = ensureAssistantShell();
    setAssistantContent(shell, event.content || '(no response)');
    scrollToBottom();
    return;
  }

  if (event.type === 'user:delivered') {
    if (state.currentAssistant && isAssistantShellEmpty(state.currentAssistant)) {
      state.currentAssistant.message.remove();
      removeHistoryItem(state.currentAssistant.historyItem);
    }
    addMessage('user', event.text || '');
    state.currentAssistant = addAssistantShell();
    return;
  }

  if (event.type === 'skill:used') {
    const shell = ensureAssistantShell();
    shell.activity.appendChild(createSkillActivityItem(event));
    markAssistantHasActivity(shell);
    scrollToBottom();
    return;
  }

  if (event.type === 'tool:composing') {
    const shell = ensureAssistantShell();
    const item = upsertPendingTool(shell, event);
    item.summary.textContent = compactToolLabel(item.name, item.args, 'Composing…');
    scrollToBottom();
    return;
  }

  if (event.type === 'edit:review-request') {
    renderEditReviewRequest(event);
    return;
  }

  if (event.type === 'edit:review-settled') {
    settleEditReviewCard(event);
    return;
  }

  if (event.type === 'run:changes') {
    renderRunChanges(event);
    markExplorerDirty(event.files || []);
    return;
  }

  if (event.type === 'checkpoint:created') {
    pulseCheckpointControl();
    return;
  }

  if (event.type === 'plan:update') {
    renderPlanCard(event.plan);
    return;
  }

  if (event.type === 'tool:start') {
    const shell = ensureAssistantShell();
    upsertPendingTool(shell, event);
    scrollToBottom();
    return;
  }

  if (event.type === 'tool:result') {
    const shell = ensureAssistantShell();
    const item = shell.tools.get(event.id) || createToolItem(event);
    if (!shell.tools.has(event.id)) {
      shell.tools.set(event.id, item);
      shell.activity.appendChild(item.root);
    }
    markAssistantHasActivity(shell);
    const ok = event.result?.ok !== false;
    item.name = event.name || item.name;
    item.args = event.args || item.args || {};
    item.root.classList.remove('pending', 'cancelled');
    item.root.classList.add(ok ? 'ok' : 'error');
    item.summary.textContent = compactToolLabel(item.name, item.args, event.result?.summary || (ok ? 'Completed' : 'Failed'));
    if (event.result?.preview) {
      item.root.classList.add('has-preview');
      item.root.title = 'Click to show or hide tool output';
      item.preview.textContent = event.result.preview;
    }
    if (event.result?.fileChange) applyToolFileChange(item, event.result.fileChange);
    trackAssistantHistoryTool(shell, item, event, { status: ok ? 'ok' : 'error', result: event.result });
    scrollToBottom();
    return;
  }

  if (event.type === 'tool:cancelled') {
    const shell = ensureAssistantShell();
    const item = shell.tools.get(event.id) || createToolItem(event);
    if (!shell.tools.has(event.id)) {
      shell.tools.set(event.id, item);
      shell.activity.appendChild(item.root);
    }
    markAssistantHasActivity(shell);
    markToolCancelled(item, event);
    trackAssistantHistoryTool(shell, item, event, { status: 'cancelled', result: event.result || { ok: false, summary: 'Cancelled' } });
    scrollToBottom();
    return;
  }
}

function applySessionMetricsEvent(event) {
  const sessionId = event.sessionId;
  if (!sessionId) return;
  const incoming = event.session || { id: sessionId, metrics: event.metrics };
  state.sessions = state.sessions.map((session) => session.id === sessionId
    ? { ...session, ...incoming, metrics: event.metrics || incoming.metrics || session.metrics }
    : session);

  if (!state.sessions.some((session) => session.id === sessionId) && incoming.id) {
    state.sessions.unshift(incoming);
  }

  if (sessionId === state.activeSessionId) {
    state.activeSession = {
      ...(state.activeSession || {}),
      ...incoming,
      metrics: event.metrics || incoming.metrics || state.activeSession?.metrics
    };
    state.busy = !!state.activeSession.busy;
    renderSessionMetrics();
    updateBusyUi();
  }

  renderSessions();
  renderRunningSessions();
}

function renderQueue() {
  const items = [
    ...state.queues.steering.map((text) => ({ label: 'steer queued', text })),
    ...state.queues.followUp.map((text) => ({ label: 'follow-up queued', text }))
  ];

  if (items.length === 0) {
    els.queuePanel.classList.add('hidden');
    els.queuePanel.innerHTML = '';
    return;
  }

  els.queuePanel.classList.remove('hidden');
  els.queuePanel.innerHTML = items.map((item) => `
    <div class="queue-chip"><strong>${escapeHtml(item.label)}</strong><span>${escapeHtml(item.text)}</span></div>
  `).join('');
}

function upsertPendingTool(shell, event) {
  const item = shell.tools.get(event.id) || createToolItem(event);
  if (!shell.tools.has(event.id)) {
    shell.tools.set(event.id, item);
    shell.activity.appendChild(item.root);
  }
  item.name = event.name || item.name;
  item.args = event.args || item.args || {};
  item.root.classList.remove('ok', 'error', 'cancelled');
  item.root.classList.add('pending');
  item.summary.textContent = compactToolLabel(item.name, item.args);
  trackAssistantHistoryTool(shell, item, event, { status: 'pending' });
  markAssistantHasActivity(shell);
  return item;
}

function markPendingToolsCancelled(shell = state.currentAssistant) {
  if (!shell?.tools) return;
  for (const item of shell.tools.values()) {
    if (!item?.root?.classList.contains('pending')) continue;
    markToolCancelled(item);
    trackAssistantHistoryTool(shell, item, {}, { status: 'cancelled', result: { ok: false, summary: 'Cancelled' } });
  }
}

function markPendingToolsFailed(shell = state.currentAssistant, message = 'Failed') {
  if (!shell?.tools) return;
  for (const item of shell.tools.values()) {
    if (!item?.root?.classList.contains('pending')) continue;
    item.root.classList.remove('pending', 'ok', 'cancelled');
    item.root.classList.add('error');
    item.summary.textContent = compactToolLabel(item.name, item.args, 'Failed');
    if (item.preview) {
      item.root.classList.add('has-preview');
      item.root.title = 'Click to show or hide tool output';
      item.preview.textContent = message;
    }
    trackAssistantHistoryTool(shell, item, {}, { status: 'error', result: { ok: false, summary: 'Failed', preview: message } });
  }
}

function trackAssistantHistoryTool(shell, item, event = {}, patch = {}) {
  if (!shell?.historyItem || !item) return;
  const tools = Array.isArray(shell.historyItem.tools) ? shell.historyItem.tools : [];
  shell.historyItem.tools = tools;

  const id = event.id || item.id || item.historyTool?.id || `tool-${tools.length}`;
  let record = item.historyTool || tools.find((tool) => tool.id === id);
  if (!record) {
    record = { id, name: event.name || item.name || '', args: event.args || item.args || {}, status: 'pending' };
    tools.push(record);
  }

  record.id = id;
  record.name = event.name || item.name || record.name || '';
  record.args = event.args || item.args || record.args || {};
  Object.assign(record, patch);
  item.historyTool = record;
}

function markToolCancelled(item, event = {}) {
  if (!item?.root) return;
  item.name = event.name || item.name;
  item.args = event.args || item.args || {};
  item.root.classList.remove('pending', 'ok', 'error');
  item.root.classList.add('cancelled');
  item.summary.textContent = compactToolLabel(item.name, item.args, event.result?.summary || 'Cancelled');
}

function addAssistantHistoryMessage(item = {}) {
  const { content = '', thinking = '', tools = [], error = '' } = item;
  const shell = addAssistantShell();
  shell.historyItem = item;
  if (thinking) setAssistantThinking(shell, thinking);
  for (const [index, tool] of tools.entries()) {
    const item = createToolItem({
      id: tool.id || `history-tool-${Date.now()}-${index}`,
      name: tool.name,
      args: tool.args || {}
    });
    item.historyTool = tool;
    shell.tools.set(tool.id || item.id || `history-tool-${index}`, item);
    shell.activity.appendChild(item.root);
    markAssistantHasActivity(shell);
    applyToolHistoryState(item, tool);
  }
  if (error) {
    shell.content.innerHTML = `<span class="error-text">Error: ${escapeHtml(displayError(error))}</span>`;
    shell.message.classList.add('has-error');
  } else if (content) {
    setAssistantContent(shell, content);
  }
  state.currentAssistant = null;
  scrollToBottom();
  return shell;
}

function applyToolHistoryState(item, tool = {}) {
  if (!item?.root) return;
  const status = String(tool.status || '').toLowerCase();
  item.name = tool.name || item.name;
  item.args = tool.args || item.args || {};

  if (status === 'cancelled' || status === 'canceled') {
    markToolCancelled(item, { name: item.name, args: item.args, result: tool.result });
    return;
  }

  if (status === 'ok' || status === 'error' || tool.result) {
    const ok = status ? status === 'ok' : tool.result?.ok !== false;
    item.root.classList.remove('pending', 'cancelled');
    item.root.classList.add(ok ? 'ok' : 'error');
    item.summary.textContent = compactToolLabel(item.name, item.args, tool.result?.summary || (ok ? 'Completed' : 'Failed'));
    if (tool.result?.preview) {
      item.root.classList.add('has-preview');
      item.root.title = 'Click to show or hide tool output';
      item.preview.textContent = tool.result.preview;
    }
    if (tool.result?.fileChange) applyToolFileChange(item, tool.result.fileChange);
  }
}

const DIFF_COLLAPSED_LINES = 16;

// Renders a structured file change (from the tracked write/edit tools) as an
// inline diff card with +/- coloring and a per-file revert control.
function applyToolFileChange(item, fileChange) {
  if (!item?.root || !fileChange || !fileChange.path) return;
  item.root.classList.add('has-diff');

  const existing = item.root.querySelector('.diff-card');
  if (existing) existing.remove();

  const card = document.createElement('div');
  card.className = 'diff-card';

  const header = document.createElement('div');
  header.className = 'diff-header';

  const title = document.createElement('span');
  title.className = 'diff-file';
  title.textContent = fileChange.path;
  title.title = fileChange.absolutePath || fileChange.path;

  const badge = document.createElement('span');
  badge.className = `diff-badge ${fileChange.created ? 'created' : 'modified'}`;
  badge.textContent = fileChange.binary ? 'binary' : fileChange.created ? 'created' : 'modified';

  header.appendChild(title);
  if (!fileChange.binary) {
    const stats = document.createElement('span');
    stats.className = 'diff-stats';
    stats.innerHTML = `<span class="diff-added">+${formatCount(fileChange.added)}</span><span class="diff-removed">-${formatCount(fileChange.removed)}</span>`;
    header.appendChild(stats);
  }
  header.appendChild(badge);

  const revert = document.createElement('button');
  revert.type = 'button';
  revert.className = 'diff-revert-btn';
  revert.textContent = 'Revert';
  revert.hidden = !fileChange.checkpointId || !fileChange.absolutePath;
  revert.addEventListener('click', async (event) => {
    event.stopPropagation();
    await revertFileFromDiff(item, fileChange, revert);
  });
  header.appendChild(revert);

  card.appendChild(header);
  card.appendChild(buildDiffBody(fileChange));
  item.root.appendChild(card);
}

// Shared diff hunks renderer — used by applied-change cards and by the
// review-before-apply card.
function buildDiffBody(fileChange) {
  const wrapper = document.createElement('div');
  if (fileChange.binary || !Array.isArray(fileChange.hunks) || fileChange.hunks.length === 0) {
    return wrapper;
  }

  const body = document.createElement('div');
  body.className = 'diff-body';
  let totalLines = 0;

  for (const hunk of fileChange.hunks) {
    const hunkEl = document.createElement('div');
    hunkEl.className = 'diff-hunk';

    const hunkHeader = document.createElement('div');
    hunkHeader.className = 'diff-hunk-header';
    hunkHeader.textContent = hunk.header || `@@ -${hunk.oldStart ?? 0} +${hunk.newStart ?? 0} @@`;
    hunkEl.appendChild(hunkHeader);

    const table = document.createElement('table');
    table.className = 'diff-table';
    for (const line of hunk.lines || []) {
      totalLines += 1;
      const row = document.createElement('tr');
      row.className = `diff-line ${line.type === 'add' ? 'add' : line.type === 'del' ? 'del' : 'ctx'}`;

      const oldNum = document.createElement('td');
      oldNum.className = 'diff-line-num';
      oldNum.textContent = line.oldNumber ?? '';

      const newNum = document.createElement('td');
      newNum.className = 'diff-line-num';
      newNum.textContent = line.newNumber ?? '';

      const sign = document.createElement('td');
      sign.className = 'diff-line-sign';
      sign.textContent = line.type === 'add' ? '+' : line.type === 'del' ? '-' : '';

      const text = document.createElement('td');
      text.className = 'diff-line-text';
      text.textContent = line.text ?? '';

      row.appendChild(oldNum);
      row.appendChild(newNum);
      row.appendChild(sign);
      row.appendChild(text);
      table.appendChild(row);
    }
    hunkEl.appendChild(table);
    body.appendChild(hunkEl);
  }

  if (fileChange.truncated) {
    const note = document.createElement('div');
    note.className = 'diff-truncated';
    note.textContent = 'Diff truncated — open the file to see all changes.';
    body.appendChild(note);
  }

  if (totalLines > DIFF_COLLAPSED_LINES) {
    body.classList.add('collapsed');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'diff-toggle-btn';
    const updateToggle = () => {
      body.classList.toggle('collapsed', !body.dataset.expanded);
      toggle.textContent = body.dataset.expanded ? 'Show less' : `Show all ${totalLines} diff lines`;
    };
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      body.dataset.expanded = body.dataset.expanded === 'true' ? '' : 'true';
      updateToggle();
    });
    updateToggle();
    body.appendChild(toggle);
  }

  wrapper.appendChild(body);
  return wrapper;
}

async function revertFileFromDiff(item, fileChange, button) {
  if (!window.yolo?.revertCheckpointFile || !fileChange.checkpointId || !fileChange.absolutePath) return;
  button.disabled = true;
  button.textContent = 'Reverting…';
  try {
    const result = await window.yolo.revertCheckpointFile(state.activeSessionId, fileChange.checkpointId, fileChange.absolutePath);
    if (result?.cancelled) {
      button.textContent = 'Revert';
      button.disabled = false;
      return;
    }
    button.textContent = 'Reverted';
    setStatus(`Reverted ${fileChange.path}. Ask the agent to re-read the file before further edits.`);
  } catch (error) {
    button.textContent = 'Revert';
    button.disabled = false;
    setStatus(displayError(error));
  }
}

function formatCount(value) {
  return Number.isFinite(Number(value)) ? Number(value) : '?';
}

// Review-before-apply: the run pauses on this card until the user decides.
function renderEditReviewRequest(event = {}) {
  const fileChange = event.fileChange || {};
  const shell = ensureAssistantShell();
  const toolItem = event.toolCallId ? shell.tools.get(event.toolCallId) : null;

  const card = document.createElement('div');
  card.className = 'edit-review-card';
  card.dataset.reviewId = event.id || '';

  const head = document.createElement('div');
  head.className = 'edit-review-head';

  const label = document.createElement('span');
  label.className = 'edit-review-label';
  label.textContent = 'Review before applying';

  const title = document.createElement('span');
  title.className = 'diff-file';
  title.textContent = fileChange.path || 'file';
  title.title = fileChange.absolutePath || fileChange.path;
  head.appendChild(label);
  head.appendChild(title);

  const badge = document.createElement('span');
  badge.className = `diff-badge ${fileChange.created ? 'created' : 'modified'}`;
  badge.textContent = fileChange.binary ? 'binary' : fileChange.created ? 'create' : 'modify';
  head.appendChild(badge);

  if (!fileChange.binary) {
    const stats = document.createElement('span');
    stats.className = 'diff-stats';
    stats.innerHTML = `<span class="diff-added">+${formatCount(fileChange.added)}</span><span class="diff-removed">-${formatCount(fileChange.removed)}</span>`;
    head.appendChild(stats);
  }
  card.appendChild(head);

  if (fileChange.note) {
    const note = document.createElement('div');
    note.className = 'edit-review-note';
    note.textContent = fileChange.note;
    card.appendChild(note);
  }

  card.appendChild(buildDiffBody(fileChange));

  const actions = document.createElement('div');
  actions.className = 'edit-review-actions';

  const decide = (decision, buttons) => async () => {
    for (const button of buttons) button.disabled = true;
    try {
      await window.yolo.decideEditReview(state.activeSessionId, event.id, decision);
    } catch (error) {
      setStatus(displayError(error));
      for (const button of buttons) button.disabled = false;
    }
  };

  const rejectBtn = document.createElement('button');
  rejectBtn.type = 'button';
  rejectBtn.className = 'button button-ghost edit-review-reject';
  rejectBtn.textContent = 'Reject';
  const acceptBtn = document.createElement('button');
  acceptBtn.type = 'button';
  acceptBtn.className = 'button button-primary';
  acceptBtn.textContent = 'Accept';
  const acceptAllBtn = document.createElement('button');
  acceptAllBtn.type = 'button';
  acceptAllBtn.className = 'button button-ghost';
  acceptAllBtn.textContent = 'Accept all this run';
  acceptAllBtn.title = 'Apply this edit and every remaining edit in this run without asking';

  const buttons = [rejectBtn, acceptBtn, acceptAllBtn];
  rejectBtn.addEventListener('click', decide('reject', buttons));
  acceptBtn.addEventListener('click', decide('accept', buttons));
  acceptAllBtn.addEventListener('click', decide('accept-all', buttons));

  actions.appendChild(rejectBtn);
  actions.appendChild(acceptAllBtn);
  actions.appendChild(acceptBtn);
  card.appendChild(actions);

  if (toolItem?.root) {
    toolItem.root.classList.add('has-review');
    toolItem.root.appendChild(card);
  } else {
    shell.activity.appendChild(card);
  }
  markAssistantHasActivity(shell);
  scrollToBottom();
}

function settleEditReviewCard(event = {}) {
  const card = els.messages.querySelector(`.edit-review-card[data-review-id="${cssEscape(event.id || '')}"]`);
  if (!card) return;

  const actions = card.querySelector('.edit-review-actions');
  if (actions) {
    const verdict = document.createElement('div');
    verdict.className = `edit-review-verdict ${event.decision === 'accept' ? 'accepted' : 'rejected'}`;
    verdict.textContent = event.decision === 'accept'
      ? 'Accepted — applying…'
      : event.decision === 'cancelled' ? 'Cancelled' : 'Rejected — the agent will adjust';
    actions.replaceWith(verdict);
  }
  card.classList.add('settled');
  setTimeout(() => card.remove(), 4000);
}

function cssEscape(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '\\$&');
}

// ---- Plan card (Agent + Plan modes) ----
// One card per plan, upserted by id into the current assistant turn: goal,
// numbered steps with live state chips, and the approval gate in Plan mode.

const PLAN_STEP_ICONS = { pending: 'circle', active: 'circle-half', done: 'check', failed: 'x', skipped: 'minus' };

function renderPlanCard(plan = {}) {
  if (!plan?.id) return;
  const shell = ensureAssistantShell();
  let card = els.messages.querySelector(`.plan-card[data-plan-id="${cssEscape(plan.id)}"]`);
  if (!card) {
    card = document.createElement('div');
    card.className = 'plan-card';
    card.dataset.planId = plan.id;
    shell.activity.appendChild(card);
    markAssistantHasActivity(shell);
  }

  card.innerHTML = '';
  card.classList.toggle('awaiting', plan.status === 'awaiting-approval');

  const head = document.createElement('div');
  head.className = 'plan-head';
  const label = document.createElement('span');
  label.className = 'plan-label';
  label.textContent = plan.mode === 'plan' ? 'Megaplan' : 'Execution plan';
  const goal = document.createElement('span');
  goal.className = 'plan-goal';
  goal.textContent = plan.goal || 'Untitled plan';
  head.appendChild(label);
  head.appendChild(goal);
  card.appendChild(head);

  const list = document.createElement('ol');
  list.className = 'plan-steps';
  for (const step of plan.steps || []) {
    const item = document.createElement('li');
    item.className = `plan-step ${step.status}`;

    const glyph = document.createElement('span');
    glyph.className = 'plan-step-glyph';
    glyph.innerHTML = icon(PLAN_STEP_ICONS[step.status] || 'circle');

    const body = document.createElement('div');
    body.className = 'plan-step-body';
    const title = document.createElement('div');
    title.className = 'plan-step-title';
    title.textContent = step.title;
    body.appendChild(title);
    if (step.detail) {
      const detail = document.createElement('div');
      detail.className = 'plan-step-detail';
      detail.textContent = step.detail;
      body.appendChild(detail);
    }
    if (step.note) {
      const note = document.createElement('div');
      note.className = 'plan-step-note';
      note.textContent = step.note;
      body.appendChild(note);
    }

    item.appendChild(glyph);
    item.appendChild(body);
    list.appendChild(item);
  }
  card.appendChild(list);

  const footer = document.createElement('div');
  footer.className = 'plan-foot';
  const totals = plan.totals || {};
  const progress = document.createElement('span');
  progress.className = 'plan-progress';
  progress.textContent = `${totals.done || 0}/${totals.total || 0} done${totals.failed ? ` · ${totals.failed} failed` : ''}`;
  footer.appendChild(progress);

  if (plan.status === 'awaiting-approval') {
    const actions = document.createElement('div');
    actions.className = 'plan-actions';
    const decide = (decision, buttons) => async () => {
      for (const button of buttons) button.disabled = true;
      try {
        await window.yolo.decidePlanApproval(state.activeSessionId, plan.id, decision);
        if (decision === 'revise') {
          setPromptText('Revise the plan: ');
          autoGrowPrompt();
          focusPromptEnd();
        }
      } catch (error) {
        setStatus(displayError(error));
        for (const button of buttons) button.disabled = false;
      }
    };
    const reviseBtn = document.createElement('button');
    reviseBtn.type = 'button';
    reviseBtn.className = 'button button-ghost';
    reviseBtn.textContent = 'Revise';
    const rejectBtn = document.createElement('button');
    rejectBtn.type = 'button';
    rejectBtn.className = 'button button-ghost plan-reject';
    rejectBtn.textContent = 'Reject';
    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'button button-primary';
    approveBtn.textContent = 'Approve & run';
    const buttons = [reviseBtn, rejectBtn, approveBtn];
    reviseBtn.addEventListener('click', decide('revise', buttons));
    rejectBtn.addEventListener('click', decide('reject', buttons));
    approveBtn.addEventListener('click', decide('approve', buttons));
    actions.appendChild(reviseBtn);
    actions.appendChild(rejectBtn);
    actions.appendChild(approveBtn);
    footer.appendChild(actions);
  } else if (plan.status === 'running') {
    const status = document.createElement('span');
    status.className = 'plan-status-chip running';
    status.textContent = 'executing';
    footer.appendChild(status);
  } else if (plan.status === 'done') {
    const status = document.createElement('span');
    status.className = 'plan-status-chip done';
    status.textContent = 'complete';
    footer.appendChild(status);
  } else if (plan.status === 'rejected') {
    const status = document.createElement('span');
    status.className = 'plan-status-chip rejected';
    status.textContent = 'rejected';
    footer.appendChild(status);
  }
  card.appendChild(footer);

  scrollToBottom();
}

function createToolItem(event) {
  const root = document.createElement('div');
  root.className = `tool-item pending${isGoalToolName(event.name) ? ' goal' : ''}`;

  const head = document.createElement('div');
  head.className = 'tool-head';

  const pill = document.createElement('span');
  pill.className = 'tool-pill';

  const name = document.createElement('span');
  name.className = 'tool-name';
  name.textContent = 'Tool Call:';

  const summary = document.createElement('span');
  summary.className = 'tool-summary';
  summary.textContent = compactToolLabel(event.name, event.args);

  head.appendChild(pill);
  head.appendChild(name);
  head.appendChild(summary);

  const body = document.createElement('div');
  body.className = 'tool-body';
  const preview = document.createElement('pre');
  body.appendChild(preview);

  root.appendChild(head);
  root.appendChild(body);
  head.addEventListener('click', () => {
    if (root.classList.contains('has-preview')) root.classList.toggle('expanded');
  });

  return { root, summary, preview, id: event.id || '', name: event.name, args: event.args || {} };
}

function createSkillActivityItem(event) {
  const root = document.createElement('div');
  root.className = 'tool-item skill ok';

  const head = document.createElement('div');
  head.className = 'tool-head';

  const pill = document.createElement('span');
  pill.className = 'tool-pill';

  const name = document.createElement('span');
  name.className = 'tool-name';
  name.textContent = 'Skill:';

  const summary = document.createElement('span');
  summary.className = 'tool-summary';
  summary.textContent = [event.name || 'skill', event.source ? `(${event.source})` : ''].filter(Boolean).join(' ');

  head.appendChild(pill);
  head.appendChild(name);
  head.appendChild(summary);
  root.appendChild(head);

  if (event.location) {
    const body = document.createElement('div');
    body.className = 'tool-body';
    const preview = document.createElement('pre');
    preview.textContent = event.location;
    body.appendChild(preview);
    root.appendChild(body);
    root.classList.add('has-preview');
    root.title = 'Click to show skill location';
    head.addEventListener('click', () => root.classList.toggle('expanded'));
  }

  return root;
}

function compactToolLabel(name, args = {}, resultSummary = '') {
  const action = displayToolName(name);
  const detail = summarizeArgs(name, args);
  const left = [action, detail].filter(Boolean).join(': ');
  return resultSummary ? `${left || action} — ${resultSummary}` : left || action;
}

function isGoalCommandName(name) {
  return /^\/(?:goal|goals|sisyphus)(?:-|$)/.test(String(name || '')) || String(name || '') === '/goals' || String(name || '') === '/sisyphus';
}

function isGoalMessage(role, content) {
  return role === 'user' && /^\s*\/(?:goal|goals|sisyphus)(?:\b|-)/i.test(String(content || ''));
}

function isGoalAssistantText(text) {
  return /^\s*(?:Goal set\.|Goal |Sisyphus |Auto-continue)/i.test(String(text || ''));
}

function isGoalToolName(name) {
  return /^(?:goal_|get_goal|create_goal|propose_goal_|complete_goal|pause_goal|abort_goal|step_complete|propose_task_list|complete_task|skip_task)/.test(String(name || ''));
}

function displayToolName(name) {
  if (name === 'read') return 'inspect';
  if (name === 'write') return 'create';
  if (name === 'edit') return 'update';
  if (name === 'bash') return 'run';
  if (name === 'grep') return 'search files';
  if (name === 'find') return 'find files';
  if (name === 'ls') return 'list files';
  if (name === 'web_fetch') return 'web fetch';
  if (name === 'web_search') return 'web search';
  if (name === 'get_web') return 'get web';
  if (name === 'browser') return 'browser';
  if (name === 'git_commit') return 'git commit';
  if (name === 'search_symbols') return 'symbol search';
  if (name === 'spawn_agent') return 'subagent';
  if (name === 'plan_submit') return 'plan';
  if (name === 'plan_update') return 'plan step';
  if (name === 'code_search') return 'code search';
  if (name === 'read_section') return 'read section';
  if (name === 'find_and_read') return 'find + read';
  if (name === 'exec') return 'run';
  if (String(name || '').startsWith('mcp__')) {
    const parts = String(name).split('__');
    return `mcp: ${parts[1] || 'server'}/${parts.slice(2).join('__') || 'tool'}`;
  }
  return name || 'action';
}

function summarizeArgs(name, args = {}) {
  if (name === 'read') return args.path || '';
  if (name === 'write') return args.path || '';
  if (name === 'edit') return `${args.path || ''} (${Array.isArray(args.edits) ? args.edits.length : 0} changes)`;
  if (name === 'bash') return args.command || '';
  if (name === 'grep') return [args.pattern, args.path || args.glob || ''].filter(Boolean).join(' in ');
  if (name === 'find') return [args.pattern, args.path || ''].filter(Boolean).join(' in ');
  if (name === 'ls') return args.path || '.';
  if (name === 'web_fetch') return args.url || '';
  if (name === 'web_search') return args.query || '';
  if (name === 'get_web') return args.url || args.query || '';
  if (name === 'browser') return [args.action, args.label || args.targetId || args.url || args.ref || ''].filter(Boolean).join(' ');
  if (name === 'exec') return args.command || '';
  return '';
}

async function openSettings(tab = 'model') {
  els.apiBaseUrlInput.value = state.settings.apiBaseUrl || '';
  els.apiKeyInput.value = '';
  updateApiKeyUi();
  els.modelInput.value = state.settings.model || '';
  els.settingsThinkingLevelInput.value = normalizeThinkingLevel(state.settings.thinkingLevel);
  if (els.editReviewInput) els.editReviewInput.value = state.settings.editReview === 'review' ? 'review' : 'auto';
  const contextManagement = state.settings.contextManagement || {};
  if (els.contextWindowSelect) {
    els.contextWindowSelect.value = ['128k', '256k', 'custom'].includes(contextManagement.preset) ? contextManagement.preset : 'auto';
    syncCustomContextField();
  }
  if (els.customContextWindowInput) {
    els.customContextWindowInput.value = contextManagement.preset === 'custom' && contextManagement.contextWindow
      ? String(contextManagement.contextWindow)
      : '';
  }
  if (els.maxTokensInput) {
    els.maxTokensInput.value = contextManagement.maxTokens ? String(contextManagement.maxTokens) : '';
  }
  if (els.smartContextInput) els.smartContextInput.checked = state.settings.smartContext !== false;
  if (els.sharpModeInput) els.sharpModeInput.checked = state.settings.sharpMode === 'on';
  renderUsageInsights();
  if (els.compatibilityPresetInput) els.compatibilityPresetInput.value = normalizeCompatibilityPreset(state.settings.compatibilityPreset);
  if (els.maxConcurrencyInput) els.maxConcurrencyInput.value = normalizeMaxConcurrency(state.settings.maxConcurrency);
  renderQuotaSettings();
  const compaction = normalizeCompactionSettings(state.settings.compaction);
  if (els.compactionEnabledInput) els.compactionEnabledInput.checked = compaction.enabled;
  if (els.compactionReserveTokensInput) els.compactionReserveTokensInput.value = compaction.reserveTokens;
  if (els.compactionKeepRecentTokensInput) els.compactionKeepRecentTokensInput.value = compaction.keepRecentTokens;
  if (els.guardrailsModeInput) els.guardrailsModeInput.value = getGuardrailsMode();
  renderToolsPane();
  // Settings is an embedded page in the main area, not a modal.
  if (els.settingsPage) els.settingsPage.classList.remove('hidden');
  if (els.chatPage) els.chatPage.classList.add('hidden');
  await setSettingsTab(typeof tab === 'string' ? tab : 'model');
  if (tab === 'model') els.apiBaseUrlInput.focus();
}

// Renderer-local mirror of the main-process context-management normalizer
// (the sandboxed renderer cannot require settings.js).
function normalizeContextManagement(value = {}) {
  const raw = String(value?.preset ?? '').trim().toLowerCase();
  const preset = ['auto', '128k', '256k', 'custom'].includes(raw) ? raw : 'auto';
  let contextWindow = null;
  let maxTokens = null;
  if (preset === 'custom') {
    const window = Number.parseInt(String(value?.contextWindow ?? ''), 10);
    if (Number.isFinite(window)) contextWindow = Math.min(2_000_000, Math.max(16_000, window));
  }
  const tokens = Number.parseInt(String(value?.maxTokens ?? ''), 10);
  if (Number.isFinite(tokens)) maxTokens = Math.min(131_072, Math.max(1_024, tokens));
  return { preset, contextWindow, maxTokens };
}

function syncCustomContextField() {
  if (!els.customContextWindowField || !els.contextWindowSelect) return;
  els.customContextWindowField.hidden = els.contextWindowSelect.value !== 'custom';
}

function collectContextManagementFromUi() {
  const preset = ['128k', '256k', 'custom'].includes(els.contextWindowSelect?.value) ? els.contextWindowSelect.value : 'auto';
  const maxTokens = Number.parseInt(String(els.maxTokensInput?.value || ''), 10);
  const customWindow = Number.parseInt(String(els.customContextWindowInput?.value || ''), 10);
  return normalizeContextManagement({
    preset,
    ...(preset === 'custom' && Number.isFinite(customWindow) ? { contextWindow: customWindow } : {}),
    ...(Number.isFinite(maxTokens) ? { maxTokens } : {})
  });
}

// Usage insights: 24-hour local histogram with peak detection, rendered as
// a compact bar strip. All data is local.
async function renderUsageInsights() {
  if (!els.usageInsightsBody || !window.yolo?.getUsageInsights) return;
  let insights;
  try {
    insights = await window.yolo.getUsageInsights();
  } catch {
    els.usageInsightsBody.textContent = 'Usage data is not available yet.';
    return;
  }

  if (!insights || insights.totalRuns === 0) {
    els.usageInsightsBody.textContent = 'No runs recorded yet — this fills in as you use the agent.';
    return;
  }

  const max = Math.max(...insights.histogram.map((bucket) => bucket.tokens), 1);
  const bars = insights.histogram.map((bucket) => {
    const height = Math.max(bucket.tokens > 0 ? 8 : 2, Math.round((bucket.tokens / max) * 56));
    const isPeak = insights.peakHours.some((peak) => peak.hour === bucket.hour);
    return `<div class="usage-bar-col" title="${String(bucket.hour).padStart(2, '0')}:00 — ${formatTokenMetric(bucket.tokens)} tokens · ${bucket.runs} run(s)"><div class="usage-bar${isPeak ? ' peak' : ''}" style="height:${height}px"></div></div>`;
  }).join('');

  const peaks = insights.peakHours
    .map((peak) => formatHourLabel(peak.hour))
    .join(' · ');
  els.usageInsightsBody.innerHTML = `
    <div class="usage-bars" role="img" aria-label="Token usage by hour of day">${bars}</div>
    <div class="usage-summary">${insights.totalRuns} run(s) · ${formatTokenMetric(insights.totalTokens)} tokens all-time · <strong>peak: ${peaks || '—'}</strong></div>
  `;
}

function formatHourLabel(hour) {
  const number = Number(hour);
  if (!Number.isFinite(number)) return '—';
  if (number === 0) return '12am';
  if (number === 12) return '12pm';
  return number < 12 ? `${number}am` : `${number - 12}pm`;
}

// ---- Workspace explorer (Kern-style panel) ----
// Cache + full re-render: expanded dirs are the source of truth, listings
// are cached per path, and one render pass draws the whole visible tree.
// Agent-edited files carry a dirty dot; clicking a file opens the read-only
// syntax-highlighted viewer.

// Side-panel view switching (activity rail): sessions or the file explorer.
function setSideView(view) {
  const target = view === 'files' ? 'files' : 'sessions';
  const showFiles = target === 'files';
  if (els.sideSessions) els.sideSessions.classList.toggle('hidden', showFiles);
  if (els.explorerPanel) els.explorerPanel.classList.toggle('hidden', !showFiles);
  if (els.railSessionsViewBtn) els.railSessionsViewBtn.classList.toggle('active', !showFiles);
  if (els.railFilesViewBtn) els.railFilesViewBtn.classList.toggle('active', showFiles);
  state.explorer.open = showFiles;
  if (els.explorerToggleBtn) els.explorerToggleBtn.classList.toggle('active', showFiles);
  if (showFiles && state.explorer.cache.size === 0) refreshExplorer({ deep: true });
}

function toggleExplorerPanel() {
  setSideView(state.explorer.open ? 'sessions' : 'files');
}

async function refreshExplorer({ deep = false } = {}) {
  if (!state.explorer.open || !els.explorerTree || !window.yolo?.explorerListDir) return;
  if (els.explorerWorkspaceName) {
    const workspace = state.workspaceRoot || '';
    els.explorerWorkspaceName.textContent = workspace ? String(workspace).split('/').pop() : '';
    els.explorerWorkspaceName.title = workspace;
  }
  if (deep) {
    state.explorer.expanded = new Set();
    state.explorer.dirty = new Set();
    state.explorer.cache = new Map();
  }

  // (Re)fetch every visible directory — root plus each expanded one.
  const paths = ['', ...state.explorer.expanded];
  await Promise.all(paths.map(async (dirPath) => {
    if (state.explorer.cache.has(dirPath)) return;
    try {
      const result = await window.yolo.explorerListDir(state.activeSessionId, dirPath);
      state.explorer.cache.set(dirPath, result?.ok ? result : { ok: false, error: result?.error || 'unreadable' });
    } catch (error) {
      state.explorer.cache.set(dirPath, { ok: false, error: displayError(error) });
    }
  }));
  renderExplorerTree();
}

function renderExplorerTree() {
  if (!els.explorerTree) return;
  els.explorerTree.innerHTML = '';
  appendExplorerDir(els.explorerTree, '', 0);
}

function appendExplorerDir(host, dirPath, depth) {
  const listing = state.explorer.cache.get(dirPath || '');
  if (!listing) return;

  if (!listing.ok) {
    const error = document.createElement('div');
    error.className = 'explorer-error';
    error.textContent = listing.error;
    host.appendChild(error);
    return;
  }
  if (listing.entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'explorer-empty';
    empty.textContent = '(empty)';
    empty.style.paddingLeft = `${8 + depth * 14}px`;
    host.appendChild(empty);
    return;
  }

  for (const entry of listing.entries) {
    const row = document.createElement('div');
    row.className = `explorer-row ${entry.kind}`;
    row.setAttribute('role', 'treeitem');
    row.dataset.path = entry.path;
    row.style.paddingLeft = `${6 + depth * 14}px`;

    const caret = document.createElement('span');
    caret.className = 'explorer-caret leaf';
    if (entry.kind === 'dir') {
      caret.classList.remove('leaf');
      caret.classList.toggle('open', state.explorer.expanded.has(entry.path));
      caret.innerHTML = icon('chevron-right');
    }

    const name = document.createElement('span');
    name.className = 'explorer-row-name';
    name.textContent = entry.name;
    row.appendChild(caret);
    row.appendChild(name);

    if (entry.kind === 'file' && state.explorer.dirty.has(entry.path)) {
      const dot = document.createElement('span');
      dot.className = 'explorer-dirty';
      dot.title = 'Changed by the agent this session';
      row.appendChild(dot);
    }
    if (entry.path === state.explorer.activePath) row.classList.add('active');

    row.addEventListener('click', () => {
      if (entry.kind === 'dir') toggleExplorerDir(entry.path);
      else openFileViewer(entry.path);
    });
    host.appendChild(row);

    if (entry.kind === 'dir' && state.explorer.expanded.has(entry.path)) {
      const childHost = document.createElement('div');
      childHost.className = 'explorer-dir';
      host.appendChild(childHost);
      appendExplorerDir(childHost, entry.path, depth + 1);
    }
  }
}

async function toggleExplorerDir(dirPath) {
  if (state.explorer.expanded.has(dirPath)) {
    state.explorer.expanded.delete(dirPath);
    renderExplorerTree();
    return;
  }
  state.explorer.expanded.add(dirPath);
  await refreshExplorer({ deep: false });
}

async function openFileViewer(relativePath) {
  if (!window.yolo?.explorerReadFile) return;
  state.explorer.activePath = relativePath;
  renderExplorerTree();

  if (!els.fileViewerModal) return;
  els.fileViewerModal.classList.remove('hidden');
  if (els.fileViewerBody) els.fileViewerBody.innerHTML = '<div class="explorer-empty">Reading…</div>';

  let result;
  try {
    result = await window.yolo.explorerReadFile(state.activeSessionId, relativePath);
  } catch (error) {
    if (els.fileViewerBody) els.fileViewerBody.innerHTML = `<div class="explorer-error">${escapeHtml(displayError(error))}</div>`;
    return;
  }
  if (!els.fileViewerBody) return;

  if (!result?.ok) {
    els.fileViewerBody.innerHTML = `<div class="explorer-error">${escapeHtml(result?.error || 'unreadable')}</div>`;
    return;
  }

  const extension = relativePath.split('.').pop() || '';
  const highlighted = YoloHighlight.highlightCode(result.text, extension);
  els.fileViewerBody.innerHTML = `
    <div class="file-meta">${escapeHtml(relativePath)} · ${result.lines} lines · ${formatTokenMetric(result.bytes)} bytes</div>
    <pre><code>${highlighted}</code></pre>
    <div class="file-actions">
      <button type="button" class="button button-ghost" id="fileMentionBtn">Insert @mention</button>
      <button type="button" class="button button-ghost" id="fileCopyBtn">Copy contents</button>
    </div>
  `;
  els.fileViewerBody.querySelector('#fileMentionBtn')?.addEventListener('click', () => {
    const current = getPromptText().trimEnd();
    setPromptText(`${current}${current ? ' ' : ''}@${relativePath} `);
    autoGrowPrompt();
    focusPromptEnd();
    closeFileViewer();
    setStatus(`@${relativePath} added to your prompt`);
  });
  const copyBtn = els.fileViewerBody.querySelector('#fileCopyBtn');
  copyBtn?.addEventListener('click', async () => {
    const ok = await copyTextToClipboard(result.text);
    copyBtn.textContent = ok ? 'Copied' : 'Failed';
    setTimeout(() => { copyBtn.textContent = 'Copy contents'; }, 1500);
  });
}

function closeFileViewer() {
  if (els.fileViewerModal) els.fileViewerModal.classList.add('hidden');
  state.explorer.activePath = '';
}

function markExplorerDirty(files = []) {
  let changed = false;
  for (const file of files) {
    const relative = String(file?.path || '');
    if (relative && !state.explorer.dirty.has(relative)) {
      state.explorer.dirty.add(relative);
      changed = true;
    }
  }
  if (changed && state.explorer.open) refreshExplorer({ deep: true });
}

function isSettingsTabActive(tab) {
  return !!els.settingsPanels.find((panel) => panel.dataset.settingsPanel === tab && !panel.classList.contains('hidden'));
}

async function setSettingsTab(tab = 'model', options = {}) {
  const nextTab = ['model', 'skills', 'mcp', 'tools', 'appearance', 'logs'].includes(tab) ? tab : 'model';
  els.settingsTabs.forEach((button) => {
    const active = button.dataset.settingsTab === nextTab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  els.settingsPanels.forEach((panel) => {
    const active = panel.dataset.settingsPanel === nextTab;
    panel.classList.toggle('active', active);
    panel.classList.toggle('hidden', !active);
  });

  if (nextTab === 'skills' && options.loadSkills !== false) {
    await loadSkillsPane();
    if (els.skillsSearchInput && !options.skipFocus) els.skillsSearchInput.focus();
  }
  if (nextTab === 'mcp') await loadMcpPane();
  if (nextTab === 'tools') renderToolsPane();
  if (nextTab === 'logs') renderUpdateStatus();
}

async function loadMcpPane() {
  if (!els.mcpList || !window.yolo?.listMcpServers) return;
  if (els.mcpStatus) els.mcpStatus.textContent = 'Scanning MCP configs…';
  els.mcpList.innerHTML = '';
  let servers = [];
  try {
    servers = await window.yolo.listMcpServers(state.activeSessionId) || [];
  } catch (error) {
    if (els.mcpStatus) els.mcpStatus.textContent = `Failed to scan MCP configs: ${displayError(error)}`;
    return;
  }
  renderMcpList(servers);
}

function renderMcpList(servers = []) {
  if (els.mcpStatus) {
    if (servers.length === 0) {
      els.mcpStatus.textContent = 'No MCP servers found. Add a server to Claude Desktop, Cursor, VS Code, or a .mcp.json file and press Refresh.';
    } else {
      const enabledCount = servers.filter((server) => server.enabled).length;
      const sourceLabels = [...new Set(servers.flatMap((server) => (server.sources || []).map((source) => source.label)))];
      els.mcpStatus.textContent = `Found ${servers.length} server(s) from ${sourceLabels.join(', ')}. ${enabledCount} enabled — enabled servers connect when sessions start.`;
    }
  }

  els.mcpList.innerHTML = '';
  for (const server of servers) els.mcpList.appendChild(createMcpServerItem(server));
  if (els.enableAllMcpBtn) els.enableAllMcpBtn.disabled = servers.every((server) => server.enabled);
}

function createMcpServerItem(server) {
  const root = document.createElement('div');
  root.className = `mcp-item${server.enabled ? ' enabled' : ''}`;

  const info = document.createElement('div');
  info.className = 'mcp-info';

  const titleRow = document.createElement('div');
  titleRow.className = 'mcp-title-row';
  const title = document.createElement('strong');
  title.className = 'mcp-name';
  title.textContent = server.name;
  titleRow.appendChild(title);
  for (const source of (server.sources || []).slice(0, 3)) {
    const badge = document.createElement('span');
    badge.className = 'mcp-source-badge';
    badge.textContent = source.label + (source.scope === 'project' ? ' · project' : '');
    titleRow.appendChild(badge);
  }
  const transport = document.createElement('span');
  transport.className = `mcp-transport mcp-transport-${server.transport}`;
  transport.textContent = server.transport;
  titleRow.appendChild(transport);
  info.appendChild(titleRow);

  const detail = document.createElement('div');
  detail.className = 'mcp-detail';
  detail.textContent = server.transport === 'stdio'
    ? [server.command, server.argsPreview].filter(Boolean).join(' ')
    : server.url;
  info.appendChild(detail);

  if (server.hasSecrets) {
    const secrets = document.createElement('div');
    secrets.className = 'mcp-note';
    secrets.textContent = `Uses ${server.headerKeys.length || server.envKeys.length} credential value(s) — kept local, never shown.`;
    info.appendChild(secrets);
  }
  if (server.unresolvedEnv) {
    const unresolved = document.createElement('div');
    unresolved.className = 'mcp-note warn';
    unresolved.textContent = 'Has unresolved $ENV references — set the variable before enabling.';
    info.appendChild(unresolved);
  }

  const statusLine = document.createElement('div');
  statusLine.className = 'mcp-probe-status';
  info.appendChild(statusLine);

  // Server-defined prompt templates: one click loads the rendered text
  // into the composer for review.
  const promptRow = document.createElement('div');
  promptRow.className = 'mcp-prompt-row hidden';
  info.appendChild(promptRow);

  const renderPromptChips = (promptNames) => {
    promptRow.innerHTML = '';
    promptRow.classList.toggle('hidden', !promptNames?.length);
    for (const promptName of promptNames || []) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'mcp-prompt-chip';
      chip.textContent = `/${promptName}`;
      chip.title = `Load the "${promptName}" prompt from ${server.name} into the composer`;
      chip.addEventListener('click', async () => {
        chip.disabled = true;
        try {
          const result = await window.yolo.getMcpPrompt(state.activeSessionId, server.name, promptName);
          if (result?.ok && result.text) {
            setPromptText(result.text);
            autoGrowPrompt();
            focusPromptEnd();
            setStatus(`Loaded MCP prompt "${promptName}" — review and send.`);
            closeSettings();
          } else {
            setStatus(result?.error ? `Prompt failed: ${result.error}` : 'This prompt has no text content.');
          }
        } catch (error) {
          setStatus(displayError(error));
        } finally {
          chip.disabled = false;
        }
      });
      promptRow.appendChild(chip);
    }
  };

  const controls = document.createElement('div');
  controls.className = 'mcp-controls';
  const probeBtn = document.createElement('button');
  probeBtn.type = 'button';
  probeBtn.className = 'button button-ghost';
  probeBtn.textContent = 'Test';
  probeBtn.addEventListener('click', async () => {
    probeBtn.disabled = true;
    statusLine.textContent = 'Connecting…';
    statusLine.className = 'mcp-probe-status busy';
    try {
      const result = await window.yolo.probeMcpServer(state.activeSessionId, server.name);
      if (result?.ok) {
        statusLine.className = 'mcp-probe-status ok';
        const extras = [
          result.resourceCount ? `${result.resourceCount} resource(s)` : '',
          result.promptNames?.length ? `${result.promptNames.length} prompt(s)` : ''
        ].filter(Boolean).join(' · ');
        statusLine.textContent = `Connected — ${result.toolNames.length} tool(s)${extras ? ` · ${extras}` : ''}${result.serverInfo?.name ? ` · ${result.serverInfo.name}` : ''}: ${result.toolNames.slice(0, 8).join(', ')}${result.toolNames.length > 8 ? '…' : ''}`;
        renderPromptChips(result.promptNames || []);
      } else {
        statusLine.className = 'mcp-probe-status error';
        statusLine.textContent = result?.error || 'Connection failed.';
      }
    } catch (error) {
      statusLine.className = 'mcp-probe-status error';
      statusLine.textContent = displayError(error);
    } finally {
      probeBtn.disabled = false;
    }
  });
  controls.appendChild(probeBtn);

  const toggleLabel = document.createElement('label');
  toggleLabel.className = 'toggle';
  toggleLabel.title = 'Enable this MCP server for new agent sessions';
  const toggleInput = document.createElement('input');
  toggleInput.type = 'checkbox';
  toggleInput.checked = !!server.enabled;
  toggleInput.addEventListener('change', async () => {
    toggleInput.disabled = true;
    statusLine.textContent = toggleInput.checked ? 'Enabling…' : 'Disabling…';
    try {
      const servers = await window.yolo.setMcpServerEnabled(state.activeSessionId, server.name, toggleInput.checked);
      renderMcpList(Array.isArray(servers) ? servers : []);
      setStatus(toggleInput.checked ? `MCP server "${server.name}" enabled — its tools join new sessions` : `MCP server "${server.name}" disabled`);
    } catch (error) {
      toggleInput.checked = !toggleInput.checked;
      statusLine.textContent = displayError(error);
    } finally {
      toggleInput.disabled = false;
    }
  });
  const slider = document.createElement('span');
  slider.className = 'toggle-slider';
  slider.setAttribute('aria-hidden', 'true');
  toggleLabel.appendChild(toggleInput);
  toggleLabel.appendChild(slider);
  controls.appendChild(toggleLabel);

  root.appendChild(info);
  root.appendChild(controls);
  return root;
}

async function openLogs() {
  try {
    const result = await window.yolo.openLogs();
    setStatus(result?.logPath ? `Opened logs: ${result.logPath}` : 'Opened logs');
  } catch (error) {
    addAssistantError(error);
  }
}

async function checkForUpdates() {
  if (!window.yolo.checkForUpdates) return;
  if (els.checkUpdatesBtn) els.checkUpdatesBtn.disabled = true;
  handleUpdateEvent({ type: 'checking', message: 'Checking for updates…', checking: true });

  try {
    const result = await window.yolo.checkForUpdates();
    if (result?.status) handleUpdateEvent(result.status);
    if (result?.error) setStatus(result.error);
    else if (result?.status?.message) setStatus(result.status.message);
  } catch (error) {
    handleUpdateEvent({ type: 'error', message: error.message || 'Failed to check for updates', checking: false });
    setStatus(error.message || 'Failed to check for updates');
  } finally {
    renderUpdateStatus();
  }
}

function handleUpdateEvent(event = {}) {
  state.updates = {
    ...state.updates,
    ...event,
    message: event.message || state.updates.message || 'Updates are idle.',
    checking: !!event.checking
  };
  renderUpdateStatus();
}

function renderUpdateStatus() {
  if (els.updatesStatus) {
    const pieces = [state.updates.message || 'Updates are idle.'];
    if (state.updates.updatedAt) pieces.push(`Last update check: ${formatDateTime(state.updates.updatedAt)}`);
    els.updatesStatus.textContent = pieces.join(' ');
  }

  if (els.checkUpdatesBtn) {
    els.checkUpdatesBtn.disabled = !!state.updates.checking;
    els.checkUpdatesBtn.textContent = state.updates.type === 'downloading'
      ? 'Downloading…'
      : state.updates.checking ? 'Checking…' : 'Check for updates';
  }
}

function closeSettings() {
  if (els.settingsPage) els.settingsPage.classList.add('hidden');
  if (els.chatPage) els.chatPage.classList.remove('hidden');
  els.promptInput?.focus();
}

function toggleTheme() {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
}

function applyTheme(theme) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = state.theme;
  localStorage.setItem('yolo-theme', state.theme);

  if (els.themeToggleBtn) {
    const isLight = state.theme === 'light';
    const label = isLight ? 'Switch to dark mode' : 'Switch to light mode';
    const statusText = isLight ? 'Light mode' : 'Dark mode';
    const railStatus = els.themeToggleBtn.querySelector('#themeToggleStatus');
    if (railStatus) railStatus.textContent = statusText;
    els.themeToggleBtn.title = label;
    els.themeToggleBtn.setAttribute('aria-label', label);
    els.themeToggleBtn.setAttribute('aria-pressed', String(isLight));
  }
  if (els.appearanceThemeStatus) {
    els.appearanceThemeStatus.textContent = state.theme === 'light' ? 'Light mode' : 'Dark mode';
  }
}

// ---- Concurrency & plan (yolo-auto unit budget) ----

function normalizeQuotaSettingsLocal(value = {}) {
  const mode = value?.mode === 'manual' ? 'manual' : 'auto';
  const plan = ['auto-detect', 'starter', 'builder', 'pro', 'custom'].includes(value?.plan) ? value.plan : 'auto-detect';
  const customUnits = Math.min(16, Math.max(1, Math.round(Number(value?.customUnits) || 2)));
  return { mode, plan, customUnits };
}

function collectQuotaSettingsFromUi() {
  const mode = els.quotaModeManualBtn?.classList.contains('active') ? 'manual' : 'auto';
  const plan = ['auto-detect', 'starter', 'builder', 'pro', 'custom'].includes(els.quotaPlanSelect?.value)
    ? els.quotaPlanSelect.value
    : 'auto-detect';
  const customUnits = Math.min(16, Math.max(1, Math.round(Number(els.quotaCustomUnitsInput?.value) || 2)));
  return { mode, plan, customUnits };
}

function setQuotaMode(mode) {
  const isAuto = mode !== 'manual';
  if (els.quotaModeAutoBtn) els.quotaModeAutoBtn.classList.toggle('active', isAuto);
  if (els.quotaModeManualBtn) els.quotaModeManualBtn.classList.toggle('active', !isAuto);
  if (els.quotaModeAutoBtn) els.quotaModeAutoBtn.setAttribute('aria-selected', String(isAuto));
  if (els.quotaModeManualBtn) els.quotaModeManualBtn.setAttribute('aria-selected', String(!isAuto));
  if (els.quotaAutoPane) els.quotaAutoPane.hidden = !isAuto;
  if (els.quotaManualNote) els.quotaManualNote.hidden = isAuto;
}

function renderQuotaSettings() {
  const quota = normalizeQuotaSettingsLocal(state.settings.quota);
  const isAuto = quota.mode === 'auto';
  if (els.quotaModeAutoBtn) els.quotaModeAutoBtn.classList.toggle('active', isAuto);
  if (els.quotaModeManualBtn) els.quotaModeManualBtn.classList.toggle('active', !isAuto);
  if (els.quotaModeAutoBtn) els.quotaModeAutoBtn.setAttribute('aria-selected', String(isAuto));
  if (els.quotaModeManualBtn) els.quotaModeManualBtn.setAttribute('aria-selected', String(!isAuto));
  if (els.quotaAutoPane) els.quotaAutoPane.hidden = !isAuto;
  if (els.quotaManualNote) els.quotaManualNote.hidden = isAuto;
  if (els.quotaPlanSelect) els.quotaPlanSelect.value = quota.plan;
  if (els.quotaCustomUnitsField) els.quotaCustomUnitsField.hidden = quota.plan !== 'custom';
  if (els.quotaCustomUnitsInput) els.quotaCustomUnitsInput.value = String(quota.customUnits);
  if (state.quota) updateQuotaSummaryLine(state.quota);
}

function updateQuotaSummaryLine(quota) {
  if (!els.quotaUsageSummary || !quota) return;
  const project = quota.usage?.projectName ? `${quota.usage.projectName} · ` : '';
  const budget = quota.mode === 'auto' ? `Unit budget: ${quota.budget}` : 'Manual mode';
  let usage = '';
  const u = quota.usage;
  if (u?.requests && typeof u.requests === 'object') {
    const total = u.requests.total ?? u.requests.count;
    if (total !== undefined && total !== null) usage += ` · ${total} requests`;
  } else if (typeof u?.requests === 'number') {
    usage += ` · ${u.requests} requests`;
  }
  if (u?.tokens && typeof u.tokens === 'object') {
    const total = u.tokens.total ?? u.tokens.count;
    if (total !== undefined && total !== null) usage += ` · ${total} tokens`;
  } else if (typeof u?.tokens === 'number') {
    usage += ` · ${u.tokens} tokens`;
  }
  const status = quota.mode !== 'auto'
    ? ''
    : quota.usageError
      ? ` (${quota.usageError})`
      : u?.plan ? '' : ' (plan not detected yet — assuming Builder)';
  els.quotaUsageSummary.textContent = `${project}${quota.planLabel ?? ''} · ${budget}${usage}${status}`.trim();
}

function updateQuotaSnapshot(quota) {
  if (!quota) return;
  state.quota = quota;
  updateQuotaSummaryLine(quota);
  if (els.quotaUsageText) {
    const show = quota.mode === 'auto';
    els.quotaUsageText.hidden = !show;
    if (show) {
      const queued = quota.queued > 0 ? ` +${quota.queued}` : '';
      els.quotaUsageText.textContent = `u ${quota.activeUnits}/${quota.budget}${queued}`;
    }
  }
}

async function saveSettings() {
  const apiKey = els.apiKeyInput.value.trim();
  const next = {
    apiBaseUrl: els.apiBaseUrlInput.value.trim(),
    model: els.modelInput.value.trim(),
    thinkingLevel: normalizeThinkingLevel(els.settingsThinkingLevelInput.value),
    compatibilityPreset: normalizeCompatibilityPreset(els.compatibilityPresetInput?.value),
    maxConcurrency: normalizeMaxConcurrency(els.maxConcurrencyInput?.value, state.settings.maxConcurrency),
    quota: collectQuotaSettingsFromUi(),
    guardrails: {
      mode: normalizeGuardrailsMode(els.guardrailsModeInput?.value)
    },
    editReview: els.editReviewInput?.value === 'review' ? 'review' : 'auto',
    sharpMode: els.sharpModeInput?.checked ? 'on' : 'off',
    smartContext: els.smartContextInput ? els.smartContextInput.checked : true,
    contextManagement: collectContextManagementFromUi(),
    tools: collectToolSettingsFromUi(),
    compaction: collectCompactionSettingsFromUi()
  };

  try {
    state.settings = await window.yolo.saveSettings(next);
    syncReviewToggleState();
    if (apiKey) state.settings = await window.yolo.saveApiKey(apiKey);
    if (els.apiKeyInput) els.apiKeyInput.value = '';
    state.concurrency.maxConcurrency = normalizeMaxConcurrency(state.settings.maxConcurrency);
    updateApiKeyUi();
    renderChrome();
    renderRunningSessions();
    closeSettings();
    setStatus(apiKey ? 'Settings and API key saved' : 'Settings saved');
  } catch (error) {
    setStatus(error.message || 'Failed to save settings');
  }
}

function collectCompactionSettingsFromUi() {
  const current = normalizeCompactionSettings(state.settings.compaction);
  return normalizeCompactionSettings({
    enabled: els.compactionEnabledInput ? els.compactionEnabledInput.checked : current.enabled,
    reserveTokens: els.compactionReserveTokensInput ? els.compactionReserveTokensInput.value : current.reserveTokens,
    keepRecentTokens: els.compactionKeepRecentTokensInput ? els.compactionKeepRecentTokensInput.value : current.keepRecentTokens
  }, current);
}

async function clearApiKey() {
  if (!state.settings.apiKeyConfigured) {
    if (els.apiKeyInput) els.apiKeyInput.value = '';
    updateApiKeyUi();
    setStatus('No saved API key to clear');
    return;
  }

  try {
    state.settings = await window.yolo.clearApiKey();
    if (els.apiKeyInput) els.apiKeyInput.value = '';
    updateApiKeyUi();
    renderChrome();
    setStatus('API key cleared');
  } catch (error) {
    setStatus(error.message || 'Failed to clear API key');
  }
}

function updateApiKeyUi() {
  const configured = !!state.settings.apiKeyConfigured;
  if (els.apiKeyInput) {
    els.apiKeyInput.placeholder = configured ? 'Configured — leave blank to keep current key' : 'yolo_…';
  }
  if (els.apiKeyStatus) {
    els.apiKeyStatus.textContent = configured
      ? 'API key is configured and is not shown here. Saved keys live in your YOLO Auto home folder.'
      : 'No API key saved. Enter one to store it in your YOLO Auto home folder.';
  }
  if (els.clearApiKeyBtn) {
    els.clearApiKeyBtn.disabled = !configured;
    els.clearApiKeyBtn.textContent = configured ? 'Clear API key' : 'No API key saved';
  }
}

function autoGrowPrompt() {
  els.promptInput.style.height = 'auto';
  els.promptInput.style.height = `${Math.min(260, Math.max(92, els.promptInput.scrollHeight))}px`;
  updateReturnToBottomButton();
}

function setStatus(message) {
  const text = message || 'Ready';
  els.statusText.textContent = text;
  updateStatusIndicator(text);
}

function updateStatusIndicator(message) {
  if (!els.statusIndicator) return;
  const level = getStatusLevel(message);
  els.statusIndicator.classList.toggle('status-ok', level === 'ok');
  els.statusIndicator.classList.toggle('status-warn', level === 'warn');
  els.statusIndicator.classList.toggle('status-error', level === 'error');
  els.statusIndicator.classList.toggle('status-goal', isGoalStatus(message));
  els.statusIndicator.classList.toggle('status-working', level === 'warn' && isWorkingStatus(message));
}

function getStatusLevel(message) {
  const text = String(message || '').toLowerCase();
  if (/cancelled|canceled/.test(text)) return 'warn';
  if (/error|failed|failure|blocked|denied|not found/.test(text)) return 'error';
  if (/thinking|working|running|queue|cancell?ing|compact|retrying|waiting|preparing|composing|loading|saving|refreshing|approv/.test(text)) return 'warn';
  return 'ok';
}

function isWorkingStatus(message) {
  const text = String(message || '').toLowerCase();
  return state.busy || /thinking|working|running|queue|cancell?ing|compact|retrying|waiting|preparing|composing|loading|saving|refreshing/.test(text);
}

function isGoalStatus(message) {
  return /\b(goal|sisyphus|auto-continue)\b/i.test(String(message || ''));
}

function parseSkillBlock(text) {
  const match = String(text || '').match(/^<skill name="([^"]+)" location="([^"]+)">\n([\s\S]*?)\n<\/skill>(?:\n\n([\s\S]+))?$/);
  if (!match) return null;
  return {
    name: match[1],
    location: match[2],
    content: match[3],
    userMessage: match[4]?.trim() || undefined
  };
}

function renderMessagesFromHistory(messages = [], options = {}) {
  const items = normalizeHistoryMessages(messages);
  state.chatRender.items = items;
  state.chatRender.renderedStart = Math.max(0, items.length - CHAT_HISTORY_PAGE_SIZE);
  state.chatRender.partialAssistantText = String(options.partialAssistantText || '').trim();
  state.chatRender.partialAssistantThinkingText = String(options.partialAssistantThinkingText || '').trim();
  renderVisibleHistory({ forceBottom: true });
}

function normalizeHistoryMessages(messages = []) {
  const items = [];

  for (const message of messages) {
    if (message?.role === 'user' && typeof message.content === 'string' && message.content.trim()) {
      const skillBlock = parseSkillBlock(message.content);
      if (skillBlock) {
        items.push({ type: 'skill', skillBlock });
        if (skillBlock.userMessage) items.push({ type: 'message', role: 'user', content: skillBlock.userMessage });
      } else {
        items.push({ type: 'message', role: 'user', content: message.content });
      }
    } else if (message?.role === 'assistant') {
      const content = typeof message.content === 'string' ? message.content : '';
      const thinking = typeof message.thinking === 'string' ? message.thinking : '';
      const tools = Array.isArray(message.tools) ? message.tools : [];
      const error = typeof message.error === 'string' ? message.error : '';
      if (content.trim() || thinking.trim() || tools.length || error.trim()) {
        items.push({ type: 'assistant', content, thinking, tools, error });
      }
    }
  }

  return items;
}

function renderVisibleHistory(options = {}) {
  const items = state.chatRender.items || [];
  const start = Math.max(0, Math.min(state.chatRender.renderedStart || 0, items.length));
  const previousScrollHeight = els.messages.scrollHeight;
  const previousScrollTop = els.messages.scrollTop;

  els.messages.innerHTML = '';
  state.currentAssistant = null;

  if (items.length === 0) {
    clearMessages();
    return;
  }

  state.chatRender.renderingHistory = true;
  if (start > 0) els.messages.appendChild(createHistoryPager(start));

  let lastDisplayRole = '';
  let lastAssistantShell = null;
  for (const item of items.slice(start)) {
    if (item.type === 'skill') {
      addSkillMessage(item.skillBlock);
      lastDisplayRole = 'skill';
      lastAssistantShell = null;
    } else if (item.type === 'message') {
      addMessage(item.role, item.content);
      lastDisplayRole = item.role;
      lastAssistantShell = null;
    } else if (item.type === 'assistant' && (state.busy || assistantHistoryItemHasDisplay(item))) {
      lastAssistantShell = addAssistantHistoryMessage(item);
      lastDisplayRole = 'assistant';
    }
  }
  state.chatRender.renderingHistory = false;

  if (state.busy) {
    state.currentAssistant = lastDisplayRole === 'assistant' && lastAssistantShell
      ? lastAssistantShell
      : addAssistantShell();
    if (state.chatRender.partialAssistantThinkingText) {
      setAssistantThinking(state.currentAssistant, state.chatRender.partialAssistantThinkingText);
    }
    if (state.chatRender.partialAssistantText) {
      setAssistantContent(state.currentAssistant, state.chatRender.partialAssistantText);
    }
  }

  if (options.forceBottom) {
    scrollToBottom({ force: true });
  } else if (options.preserveScroll) {
    els.messages.scrollTop = previousScrollTop + (els.messages.scrollHeight - previousScrollHeight);
    updateReturnToBottomButton();
  } else {
    updateReturnToBottomButton();
  }
}

function createHistoryPager(hiddenCount) {
  const wrap = document.createElement('div');
  wrap.className = 'history-pager-wrap';

  const button = document.createElement('button');
  button.className = 'history-pager';
  button.type = 'button';
  button.textContent = `Load ${Math.min(CHAT_HISTORY_PAGE_SIZE, hiddenCount)} older messages (${hiddenCount} hidden)`;
  button.addEventListener('click', () => loadOlderMessages());

  wrap.appendChild(button);
  return wrap;
}

function loadOlderMessages() {
  const previousStart = state.chatRender.renderedStart || 0;
  if (previousStart <= 0) return;
  state.chatRender.renderedStart = Math.max(0, previousStart - CHAT_HISTORY_PAGE_SIZE);
  renderVisibleHistory({ preserveScroll: true });
}

function clearMessages() {
  state.stickToBottom = true;
  state.chatRender.items = [];
  state.chatRender.renderedStart = 0;
  state.chatRender.partialAssistantText = '';
  state.chatRender.partialAssistantThinkingText = '';
  state.chatRender.renderingHistory = false;
  els.messages.innerHTML = '';
  const welcome = document.createElement('div');
  welcome.className = 'welcome-card';
  welcome.innerHTML = `
    <div class="welcome-kicker">ready when you are</div>
    <h2>New session.</h2>
    <p>Ask anything, or pick a folder and let YOLO Auto organize, summarize, build, or fix — every change visible, every change undoable.</p>
    <div class="example-grid">
      <button class="example-prompt">Clean up this folder and group files by type.</button>
      <button class="example-prompt">Summarize the documents here into a short notes file.</button>
      <button class="example-prompt">Rename these photos with dates and make a shareable zip.</button>
    </div>
    <div class="welcome-skills hidden">
      <div class="welcome-skills-label">Skills ready</div>
      <div class="welcome-skills-row"></div>
    </div>
  `;
  els.messages.appendChild(welcome);
  bindExamplePrompts(welcome);
  renderWelcomeSkills(welcome);
  scrollToBottom({ force: true });
}

// Surfaces the most-used enabled skills as one-click starters on the welcome
// card so discovery doesn't depend on knowing /skill: exists.
let welcomeSkillsCache = { sessionId: '', skills: [] };

async function renderWelcomeSkills(container = els.messages.querySelector('.welcome-card')) {
  if (!container || !window.yolo?.listSkills) return;
  const host = container.querySelector('.welcome-skills');
  if (!host) return;

  let skills = [];
  if (welcomeSkillsCache.sessionId === state.activeSessionId) {
    skills = welcomeSkillsCache.skills;
  } else {
    try {
      const payload = await window.yolo.listSkills(state.activeSessionId);
      skills = (payload?.skills || []).filter((skill) => skill.enabled !== false);
      welcomeSkillsCache = { sessionId: state.activeSessionId, skills };
    } catch {
      skills = [];
    }
  }

  const row = host.querySelector('.welcome-skills-row');
  if (!row) return;
  row.innerHTML = '';
  if (skills.length === 0) {
    host.classList.add('hidden');
    return;
  }

  const top = [...skills]
    .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0) || a.name.localeCompare(b.name))
    .slice(0, 6);
  for (const skill of top) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'welcome-skill-chip';
    chip.textContent = skill.name;
    chip.title = skill.description || `Run the ${skill.name} skill`;
    chip.addEventListener('click', () => {
      setPromptText(`/skill:${skill.name} `);
      autoGrowPrompt();
      focusPromptEnd();
    });
    row.appendChild(chip);
  }
  host.classList.remove('hidden');
}

function removeWelcome() {
  const welcome = els.messages.querySelector('.welcome-card');
  if (welcome) welcome.remove();
}

function handleMessagesScroll() {
  const nearBottom = isNearBottom();
  if (nearBottom || !state.autoScroll.programmatic) state.stickToBottom = nearBottom;
  updateReturnToBottomButton();
}

function markMessagesUserInteraction() {
  if (!state.autoScroll) return;
  state.autoScroll.userInteracting = true;
  state.autoScroll.pendingSticky = false;
  state.autoScroll.framesRemaining = 0;
  state.autoScroll.force = false;
  state.autoScroll.programmatic = false;
  if (!isNearBottom()) state.stickToBottom = false;
  if (state.autoScroll.frameId) cancelAnimationFrame(state.autoScroll.frameId);
  state.autoScroll.frameId = 0;
  if (state.autoScroll.programmaticTimer) window.clearTimeout(state.autoScroll.programmaticTimer);
  state.autoScroll.programmaticTimer = 0;
  if (state.autoScroll.interactionTimer) window.clearTimeout(state.autoScroll.interactionTimer);
  state.autoScroll.interactionTimer = window.setTimeout(() => {
    state.autoScroll.userInteracting = false;
    state.autoScroll.interactionTimer = 0;
  }, AUTO_SCROLL_INTERACTION_PAUSE_MS);
}

function clearMessagesUserInteraction() {
  if (!state.autoScroll) return;
  state.autoScroll.userInteracting = false;
  if (state.autoScroll.interactionTimer) window.clearTimeout(state.autoScroll.interactionTimer);
  state.autoScroll.interactionTimer = 0;
}

function isNearBottom() {
  if (!els.messages) return true;
  const distance = Math.max(0, els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight);
  return distance <= BOTTOM_SCROLL_THRESHOLD;
}

function updateReturnToBottomButton() {
  if (!els.returnToBottomBtn || !els.messages) return;
  const canScroll = els.messages.scrollHeight > els.messages.clientHeight + BOTTOM_SCROLL_THRESHOLD;
  const show = canScroll && !isNearBottom();
  els.returnToBottomBtn.classList.toggle('hidden', !show);
  if (els.composerWrap) {
    els.returnToBottomBtn.style.bottom = `${els.composerWrap.offsetHeight + 18}px`;
  }
}

function scrollToBottom(options = {}) {
  if (!els.messages) return;
  const force = options === true || options.force === true;
  if (state.chatRender.renderingHistory && !force) return;
  const shouldStick = force || state.stickToBottom || state.autoScroll.pendingSticky || isNearBottom();

  if (force) {
    state.stickToBottom = true;
    clearMessagesUserInteraction();
  }

  if (!shouldStick) {
    updateReturnToBottomButton();
    return;
  }

  state.autoScroll.pendingSticky = true;
  state.autoScroll.force = state.autoScroll.force || force;
  state.autoScroll.framesRemaining = Math.max(
    state.autoScroll.framesRemaining,
    force ? 1 : AUTO_SCROLL_SETTLE_FRAMES
  );
  scheduleAutoScrollFrame();
}

function scheduleAutoScrollFrame() {
  if (state.autoScroll.frameId) return;
  state.autoScroll.frameId = requestAnimationFrame(runAutoScrollFrame);
}

function runAutoScrollFrame() {
  state.autoScroll.frameId = 0;
  const force = state.autoScroll.force;
  state.autoScroll.force = false;

  const shouldScroll = state.autoScroll.pendingSticky && (force || !state.autoScroll.userInteracting);
  if (shouldScroll && els.messages) {
    state.autoScroll.programmatic = true;
    els.messages.scrollTop = els.messages.scrollHeight;
    state.stickToBottom = true;
    if (state.autoScroll.programmaticTimer) window.clearTimeout(state.autoScroll.programmaticTimer);
    state.autoScroll.programmaticTimer = window.setTimeout(() => {
      state.autoScroll.programmatic = false;
      state.autoScroll.programmaticTimer = 0;
    }, AUTO_SCROLL_PROGRAMMATIC_RESET_MS);
  }

  state.autoScroll.framesRemaining = Math.max(0, state.autoScroll.framesRemaining - 1);
  if (shouldScroll && state.autoScroll.framesRemaining > 0) {
    scheduleAutoScrollFrame();
  } else {
    state.autoScroll.pendingSticky = false;
    state.autoScroll.framesRemaining = 0;
  }

  updateReturnToBottomButton();
}

function setRenderedText(element, text, options = {}) {
  if (!element) return;
  const source = String(text || '');
  const limit = Math.max(1_000, Number(options.limit) || MESSAGE_TEXT_COLLAPSE_CHARS);
  const label = options.label || 'message';
  const isLong = source.length > limit;
  const expanded = isLong && element._yoloExpanded === true;
  const displayText = isLong && !expanded ? createTextPreview(source, limit) : source;

  element.innerHTML = renderText(displayText);
  element._yoloSourceText = source;

  if (!isLong) {
    element._yoloExpanded = false;
    return;
  }

  const notice = document.createElement('div');
  notice.className = 'message-truncation';

  const summary = document.createElement('span');
  summary.textContent = expanded
    ? `${capitalize(label)} expanded (${formatNumber(source.length)} chars).`
    : `${capitalize(label)} preview only; ${formatNumber(source.length - displayText.length)} chars hidden.`;

  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = expanded ? 'Collapse' : 'Show full';
  button.addEventListener('click', () => {
    element._yoloExpanded = !expanded;
    setRenderedText(element, source, options);
    scrollToBottom();
  });

  notice.appendChild(summary);
  notice.appendChild(button);
  element.appendChild(notice);
}

function createTextPreview(text, limit) {
  const source = String(text || '');
  if (source.length <= limit) return source;
  const headLength = Math.min(MESSAGE_PREVIEW_HEAD_CHARS, Math.floor(limit * 0.68), source.length);
  const tailLength = Math.min(MESSAGE_PREVIEW_TAIL_CHARS, Math.max(1_000, limit - headLength), Math.max(0, source.length - headLength));
  const hidden = Math.max(0, source.length - headLength - tailLength);
  return [
    source.slice(0, headLength).trimEnd(),
    '',
    `… ${formatNumber(hidden)} chars hidden. Click “Show full” to render the entire message. …`,
    '',
    source.slice(source.length - tailLength).trimStart()
  ].join('\n');
}

function formatNumber(value) {
  return new Intl.NumberFormat().format(Math.max(0, Number(value) || 0));
}

function capitalize(value) {
  const text = String(value || '');
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : '';
}

function renderText(text) {
  const source = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!source) return '';

  const codeBlocks = [];
  const withTokens = source.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (_match, language, code) => {
    const token = `@@CODE_BLOCK_${codeBlocks.length}@@`;
    const lang = String(language || '').trim().toLowerCase();
    const body = code.replace(/^\n/, '').replace(/\n$/, '');
    const langLabel = lang ? escapeHtml(lang) : 'text';
    codeBlocks.push(
      `<div class="code-block-wrap"><div class="code-block-header"><span>${langLabel}</span>` +
      `<button type="button" class="code-copy-btn" data-copy-target>Copy</button></div>` +
      `<pre><code class="${lang ? `language-${escapeHtml(lang)}` : ''}">${YoloHighlight.highlightCode(body, lang)}</code></pre></div>`
    );
    return `\n${token}\n`;
  });

  return renderMarkdownBlocks(withTokens)
    .replace(/@@CODE_BLOCK_(\d+)@@/g, (_match, index) => codeBlocks[Number(index)] || '');
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to execCommand
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

function handleCodeCopyClick(event) {
  const button = event.target?.closest?.('.code-copy-btn');
  if (!button) return;
  const wrap = button.closest('.code-block-wrap');
  const code = wrap?.querySelector('pre code');
  if (!code) return;
  copyTextToClipboard(code.textContent || '').then((ok) => {
    button.textContent = ok ? 'Copied' : 'Failed';
    button.classList.toggle('copied', ok);
    setTimeout(() => {
      button.textContent = 'Copy';
      button.classList.remove('copied');
    }, 1600);
  });
}

function renderMarkdownBlocks(markdown) {
  const lines = markdown.split('\n');
  const html = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    const codeToken = trimmed.match(/^@@CODE_BLOCK_\d+@@$/);
    if (codeToken) {
      html.push(trimmed);
      index += 1;
      continue;
    }

    const table = parseMarkdownTable(lines, index);
    if (table) {
      html.push(renderMarkdownTable(table));
      index = table.nextIndex;
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      html.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      html.push('<hr>');
      index += 1;
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      const quote = [];
      while (index < lines.length && /^>\s?/.test(lines[index].trim())) {
        quote.push(lines[index].trim().replace(/^>\s?/, ''));
        index += 1;
      }
      html.push(`<blockquote>${renderMarkdownBlocks(quote.join('\n'))}</blockquote>`);
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (index < lines.length && /^[-*+]\s+/.test(lines[index].trim())) {
        items.push(lines[index].trim().replace(/^[-*+]\s+/, ''));
        index += 1;
      }
      html.push(`<ul>${items.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</ul>`);
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = [];
      while (index < lines.length && /^\d+[.)]\s+/.test(lines[index].trim())) {
        items.push(lines[index].trim().replace(/^\d+[.)]\s+/, ''));
        index += 1;
      }
      html.push(`<ol>${items.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</ol>`);
      continue;
    }

    const paragraph = [];
    while (index < lines.length && lines[index].trim() && !isMarkdownBlockStart(lines[index].trim(), lines, index)) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    html.push(`<p>${renderInlineMarkdown(paragraph.join('\n')).replace(/\n/g, '<br>')}</p>`);
  }

  return html.join('');
}

function parseMarkdownTable(lines, startIndex) {
  if (startIndex + 1 >= lines.length) return null;

  const headers = splitMarkdownTableRow(lines[startIndex]);
  if (!headers || headers.length === 0) return null;

  const aligns = parseMarkdownTableDivider(lines[startIndex + 1], headers.length);
  if (!aligns) return null;

  const columnCount = headers.length;
  const rows = [];
  let index = startIndex + 2;

  while (index < lines.length && lines[index].trim()) {
    const cells = splitMarkdownTableRow(lines[index]);
    if (!cells) break;
    rows.push(normalizeMarkdownTableCells(cells, columnCount));
    index += 1;
  }

  return {
    headers: normalizeMarkdownTableCells(headers, columnCount),
    aligns,
    rows,
    nextIndex: index
  };
}

function parseMarkdownTableDivider(line, expectedColumns) {
  const cells = splitMarkdownTableRow(line);
  if (!cells || cells.length !== expectedColumns) return null;

  const aligns = [];
  for (const cell of cells) {
    const marker = cell.replace(/\s+/g, '');
    if (!/^:?-{3,}:?$/.test(marker)) return null;

    if (marker.startsWith(':') && marker.endsWith(':')) aligns.push('center');
    else if (marker.endsWith(':')) aligns.push('right');
    else if (marker.startsWith(':')) aligns.push('left');
    else aligns.push('');
  }
  return aligns;
}

function splitMarkdownTableRow(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed.includes('|')) return null;

  let value = trimmed;
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|')) value = value.slice(0, -1);

  const cells = [];
  let cell = '';
  let inCode = false;

  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];

    if (char === '\\' && value[index + 1] === '|') {
      cell += '|';
      index += 1;
      continue;
    }

    if (char === '`') {
      inCode = !inCode;
      cell += char;
      continue;
    }

    if (char === '|' && !inCode) {
      cells.push(cell.trim());
      cell = '';
      continue;
    }

    cell += char;
  }

  cells.push(cell.trim());
  return cells;
}

function normalizeMarkdownTableCells(cells, columnCount) {
  const normalized = cells.slice(0, columnCount);
  while (normalized.length < columnCount) normalized.push('');
  return normalized;
}

function renderMarkdownTable(table) {
  const head = table.headers
    .map((cell, index) => renderMarkdownTableCell('th', cell, table.aligns[index]))
    .join('');
  const body = table.rows
    .map((row) => `<tr>${row.map((cell, index) => renderMarkdownTableCell('td', cell, table.aligns[index])).join('')}</tr>`)
    .join('');

  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead>${body ? `<tbody>${body}</tbody>` : ''}</table></div>`;
}

function renderMarkdownTableCell(tag, cell, align) {
  const className = align ? ` class="align-${align}"` : '';
  return `<${tag}${className}>${renderInlineMarkdown(cell)}</${tag}>`;
}

function isMarkdownBlockStart(trimmed, lines, index) {
  return /^@@CODE_BLOCK_\d+@@$/.test(trimmed)
    || parseMarkdownTable(lines || [], index || 0)
    || /^(#{1,6})\s+/.test(trimmed)
    || /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)
    || /^>\s?/.test(trimmed)
    || /^[-*+]\s+/.test(trimmed)
    || /^\d+[.)]\s+/.test(trimmed);
}

function renderInlineMarkdown(value) {
  const inlineCode = [];
  let html = escapeHtml(value);

  html = html.replace(/`([^`]+)`/g, (_match, code) => {
    const token = `<!--INLINECODE${inlineCode.length}-->`;
    inlineCode.push(`<code>${code}</code>`);
    return token;
  });

  html = html.replace(/\[([^\]]+)]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_match, label, rawUrl) => {
    const href = sanitizeMarkdownUrl(rawUrl);
    return `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer">${label}</a>`;
  });

  html = html
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');

  return html.replace(/<!--INLINECODE(\d+)-->/g, (_match, index) => inlineCode[Number(index)] || '');
}

function sanitizeMarkdownUrl(value) {
  const url = String(value || '').replaceAll('&amp;', '&').replaceAll('&quot;', '').trim();
  if (/^(https?:|mailto:|#)/i.test(url)) return url;
  return '#';
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
