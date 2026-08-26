const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yolo', {
  bootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  saveApiKey: (apiKey) => ipcRenderer.invoke('settings:save-api-key', apiKey),
  clearApiKey: () => ipcRenderer.invoke('settings:clear-api-key'),
  selectWorkspace: () => ipcRenderer.invoke('workspace:select'),
  setWorkspace: (workspaceRoot) => ipcRenderer.invoke('workspace:set', workspaceRoot),
  revealWorkspace: () => ipcRenderer.invoke('workspace:reveal'),
  openLogs: () => ipcRenderer.invoke('logs:open'),
  getUpdateStatus: () => ipcRenderer.invoke('updates:status'),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  fileSuggestions: (sessionId, query) => ipcRenderer.invoke('workspace:file-suggestions', sessionId, query),
  explorerListDir: (sessionId, relativePath) => ipcRenderer.invoke('workspace:list-dir', sessionId, relativePath),
  explorerReadFile: (sessionId, relativePath) => ipcRenderer.invoke('workspace:read-file', sessionId, relativePath),
  skillSuggestions: (sessionId, query) => ipcRenderer.invoke('skills:suggestions', sessionId, query),
  listSkills: (sessionId) => ipcRenderer.invoke('skills:list', sessionId),
  setSkillEnabled: (sessionId, skillName, enabled) => ipcRenderer.invoke('skills:set-enabled', sessionId, skillName, enabled),
  setExtraSkillDirs: (sessionId, extraDirs) => ipcRenderer.invoke('skills:set-extra-dirs', sessionId, extraDirs),
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  getConcurrencyState: () => ipcRenderer.invoke('sessions:concurrency'),
  createSession: () => ipcRenderer.invoke('sessions:create'),
  branchSession: (sessionId) => ipcRenderer.invoke('sessions:branch', sessionId),
  selectSession: (sessionId) => ipcRenderer.invoke('sessions:select', sessionId),
  setSessionThinkingLevel: (sessionId, thinkingLevel) => ipcRenderer.invoke('sessions:set-thinking-level', sessionId, thinkingLevel),
  deleteSession: (sessionId) => ipcRenderer.invoke('sessions:delete', sessionId),
  sendMessage: (sessionId, message, images, mode) => ipcRenderer.invoke('chat:send', sessionId, message, images, mode),
  decidePlanApproval: (sessionId, planId, decision) => ipcRenderer.invoke('plan:decide', sessionId, planId, decision),
  getUsageInsights: () => ipcRenderer.invoke('usage:insights'),
  getQuotaState: () => ipcRenderer.invoke('quota:state'),
  refreshQuotaUsage: () => ipcRenderer.invoke('quota:refresh-usage'),
  setEditReview: (mode) => ipcRenderer.invoke('settings:set-edit-review', mode),
  getMcpPrompt: (sessionId, serverName, promptName) => ipcRenderer.invoke('mcp:get-prompt', sessionId, serverName, promptName),
  steer: (sessionId, message) => ipcRenderer.invoke('chat:steer', sessionId, message),
  followUp: (sessionId, message) => ipcRenderer.invoke('chat:follow-up', sessionId, message),
  cancelRun: (sessionId) => ipcRenderer.invoke('chat:cancel', sessionId),
  resetChat: (sessionId) => ipcRenderer.invoke('chat:reset', sessionId),
  listCheckpoints: (sessionId) => ipcRenderer.invoke('checkpoints:list', sessionId),
  restoreCheckpoint: (sessionId, checkpointId) => ipcRenderer.invoke('checkpoints:restore', sessionId, checkpointId),
  revertCheckpointFile: (sessionId, checkpointId, absolutePath) => ipcRenderer.invoke('checkpoints:revert-file', sessionId, checkpointId, absolutePath),
  listMcpServers: (sessionId) => ipcRenderer.invoke('mcp:list', sessionId),
  setMcpServerEnabled: (sessionId, serverName, enabled) => ipcRenderer.invoke('mcp:set-enabled', sessionId, serverName, enabled),
  probeMcpServer: (sessionId, serverName) => ipcRenderer.invoke('mcp:probe', sessionId, serverName),
  decideEditReview: (sessionId, reviewId, decision) => ipcRenderer.invoke('edit-review:decide', sessionId, reviewId, decision),
  gitSummary: (sessionId) => ipcRenderer.invoke('git:summary', sessionId),
  listCustomCommands: () => ipcRenderer.invoke('commands:list'),
  terminalRun: (terminalId, command) => ipcRenderer.invoke('terminal:run', terminalId, command),
  terminalDispose: (terminalId) => ipcRenderer.invoke('terminal:dispose', terminalId),
  createSkillFromSession: (sessionId, input) => ipcRenderer.invoke('skills:create-from-session', sessionId, input),
  onTerminalEvent: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('terminal:event', listener);
    return () => ipcRenderer.removeListener('terminal:event', listener);
  },
  onAgentEvent: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('agent:event', listener);
    return () => ipcRenderer.removeListener('agent:event', listener);
  },
  onUpdateEvent: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('update:event', listener);
    return () => ipcRenderer.removeListener('update:event', listener);
  }
});
