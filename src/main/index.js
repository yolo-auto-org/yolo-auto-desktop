installSafeConsoleGuards();

const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { APP_ID, getAppIcon } = require('./app-icon');
const { setupAutoUpdates, checkForUpdates, getUpdateStatus } = require('./auto-updater');
const { loadSettings, saveSettings, normalizeCompatibilityPreset, normalizeGuardrails, normalizeMaxConcurrency, normalizeCompactionSettings, normalizeContextManagement, normalizeSharpMode, normalizeSmartContext, normalizeEditReviewMode, normalizeToolSettings, isKnownToolName, TOOL_DEFINITIONS } = require('./settings');
const { normalizeQuotaSettings } = require('./quota');
const { createLogger } = require('./logger');
const { ensureHomeBase, getHomeWorkspacePath } = require('./home-base');
const { THINKING_LEVELS, normalizeThinkingLevel } = require('./thinking-levels');
const { PiSdkSessionManager } = require('./pi-sdk-session-manager');
const { ShellSession } = require('./shell-session');
const { listDir, readWorkspaceFile } = require('./explorer');
const {
  validatePlainObject,
  validateString,
  validateNumberLike,
  validateBoolean,
  validateStringArray
} = require('./ipc-validation');

const MAX_PATH_CHARS = 4096;
const MAX_SESSION_ID_CHARS = 4096;
const MAX_CHAT_CHARS = 1_000_000;
const MAX_API_KEY_CHARS = 20_000;
const MAX_MODEL_CHARS = 512;
const MAX_URL_CHARS = 2048;
const MAX_QUERY_CHARS = 512;
const MAX_SKILL_NAME_CHARS = 256;
const MAX_TOOL_NAME_CHARS = 128;

if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

let mainWindow;
let settings;
let homeBaseRoot = '';
let workspaceRoot = '';
let activeSessionId = '';
let sessionManager;
let logger = () => {};
const terminalSessions = new Map();

function installSafeConsoleGuards() {
  for (const method of ['log', 'info', 'warn', 'error']) {
    const original = console[method]?.bind(console);
    if (typeof original !== 'function') continue;

    console[method] = (...args) => {
      try {
        original(...args);
      } catch (error) {
        if (!isBrokenPipeError(error)) throw error;
      }
    };
  }

  for (const stream of [process.stdout, process.stderr]) {
    if (!stream || typeof stream.on !== 'function') continue;
    stream.on('error', (error) => {
      if (isBrokenPipeError(error)) return;
      process.nextTick(() => {
        throw error;
      });
    });
  }
}

function isBrokenPipeError(error) {
  return error?.code === 'EPIPE';
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 860,
    minHeight: 620,
    backgroundColor: '#08080d',
    title: 'yolo-auto desktop',
    icon: getAppIcon(),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  setupMainWindowSecurity(mainWindow);
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function setupMainWindowSecurity(window) {
  const rendererUrl = pathToFileURL(path.join(__dirname, '..', 'renderer', 'index.html')).toString();

  window.webContents.on('will-navigate', (event, url) => {
    if (url === rendererUrl) return;
    event.preventDefault();
    openExternalUrl(url);
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternalUrl(url);
    return { action: 'deny' };
  });

  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
}

function openExternalUrl(rawUrl) {
  try {
    const url = new URL(String(rawUrl || ''));
    if (['http:', 'https:', 'mailto:'].includes(url.protocol)) {
      shell.openExternal(url.toString()).catch((error) => {
        logger('warn', 'shell:open-external-failed', { error: error?.message || String(error) });
      });
    }
  } catch {
    // Ignore invalid or unsupported external navigation attempts.
  }
}

function emitAgentEvent(payload) {
  sendRendererEvent('agent:event', payload);
}

function emitUpdateEvent(payload) {
  sendRendererEvent('update:event', payload);
}

function sendRendererEvent(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  try {
    mainWindow.webContents.send(channel, toIpcSafePayload(payload));
  } catch (error) {
    logger('error', 'renderer:event:send-failed', {
      channel,
      type: payload?.type || '',
      sessionId: payload?.sessionId || '',
      error: error?.message || String(error)
    });
  }
}

function toIpcSafePayload(value, depth = 0, seen = new WeakSet()) {
  if (depth > 8) return '[MaxDepth]';
  if (value === null || value === undefined) return value;

  const type = typeof value;
  if (type === 'string' || type === 'number' || type === 'boolean') return value;
  if (type === 'bigint') return value.toString();
  if (type === 'symbol' || type === 'function') return undefined;

  if (value instanceof Error) {
    return { name: value.name || 'Error', message: value.message || String(value) };
  }
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  if (Array.isArray(value)) return value.map((entry) => toIpcSafePayload(entry, depth + 1, seen));

  if (type === 'object') {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    const output = {};
    for (const [key, entry] of Object.entries(value)) {
      const safe = toIpcSafePayload(entry, depth + 1, seen);
      if (safe !== undefined) output[key] = safe;
    }
    seen.delete(value);
    return output;
  }

  return String(value);
}

function publicSettings() {
  return {
    apiBaseUrl: settings.apiBaseUrl || '',
    apiKeyConfigured: !!String(settings.apiKey || '').trim(),
    model: settings.model || '',
    thinkingLevel: normalizeThinkingLevel(settings.thinkingLevel),
    compatibilityPreset: normalizeCompatibilityPreset(settings.compatibilityPreset),
    maxConcurrency: normalizeMaxConcurrency(settings.maxConcurrency),
    quota: normalizeQuotaSettings(settings.quota),
    guardrails: normalizeGuardrails(settings.guardrails),
    editReview: normalizeEditReviewMode(settings.editReview),
    sharpMode: normalizeSharpMode(settings.sharpMode),
    smartContext: normalizeSmartContext(settings.smartContext),
    contextManagement: normalizeContextManagement(settings.contextManagement),
    tools: normalizeToolSettings(settings.tools),
    compaction: normalizeCompactionSettings(settings.compaction),
    toolDefinitions: TOOL_DEFINITIONS,
    thinkingLevels: THINKING_LEVELS
  };
}

function saveAppSettings(patch = {}) {
  settings = saveSettings({
    workspaceRoot,
    activeSessionId,
    apiBaseUrl: settings.apiBaseUrl || '',
    apiKey: settings.apiKey || '',
    model: settings.model || '',
    thinkingLevel: normalizeThinkingLevel(settings.thinkingLevel),
    compatibilityPreset: normalizeCompatibilityPreset(settings.compatibilityPreset),
    maxConcurrency: normalizeMaxConcurrency(settings.maxConcurrency),
    quota: normalizeQuotaSettings(settings.quota),
    guardrails: normalizeGuardrails(settings.guardrails),
    tools: normalizeToolSettings(settings.tools),
    compaction: normalizeCompactionSettings(settings.compaction),
    skills: settings.skills || {},
    agents: settings.agents || {},
    ...patch
  });
  workspaceRoot = settings.workspaceRoot || workspaceRoot || '';
  activeSessionId = settings.activeSessionId || activeSessionId || '';
  return settings;
}

async function requestCommandApproval({ command, reason, rule, source, cwd, sessionId } = {}) {
  const detail = [
    source ? `Source: ${source}` : '',
    cwd ? `Folder: ${cwd}` : '',
    reason ? `Reason: ${reason}` : '',
    rule ? `Rule: ${rule}` : '',
    '',
    String(command || '')
  ].filter((line, index) => line || index === 4).join('\n');

  logger('warn', 'guardrails:approval-requested', { source, rule, sessionId, command: String(command || '') });

  const options = {
    type: 'warning',
    title: 'AI Guardrails',
    message: 'Approve this dangerous command?',
    detail,
    buttons: ['Cancel', 'Run anyway'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  };
  const result = mainWindow
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);
  const approved = result.response === 1;
  logger(approved ? 'warn' : 'info', approved ? 'guardrails:approved' : 'guardrails:denied', { source, rule, sessionId });
  return approved;
}

async function requestCheckpointRestoreApproval({ fileCount, createdCount, conflicts = [], singleFile = false } = {}) {
  const conflictLines = conflicts.length > 0
    ? [
      '',
      '⚠ These files were changed outside YOLO Auto since that run — restoring will overwrite those changes:',
      ...conflicts.slice(0, 8).map((conflict) => `- ${conflict.path || conflict.absolutePath} (${conflict.reason})`)
    ]
    : [];
  const detail = singleFile
    ? 'This file will be replaced with its content from before the agent edit.'
    : [
      `${fileCount} file(s) will be restored to their state before that agent run.`,
      `${createdCount} file(s) created by the agent will be deleted.`,
      'Any edits made after that point (by you or the agent) to those files will be lost.',
      ...conflictLines
    ].join('\n');

  logger('warn', 'checkpoints:restore-approval-requested', { fileCount, createdCount, singleFile });

  const options = {
    type: 'warning',
    title: 'Restore checkpoint',
    message: singleFile ? 'Revert this file?' : 'Restore this checkpoint?',
    detail,
    buttons: ['Cancel', 'Restore'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  };
  const result = mainWindow
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);
  return result.response === 1;
}

async function requestGitCommitApproval({ message, files, cwd } = {}) {
  const detail = [
    cwd ? `Folder: ${cwd}` : '',
    `Files: ${files}`,
    '',
    String(message || '')
  ].filter((line, index) => line || index === 3).join('\n');

  logger('warn', 'git:commit-approval-requested', { files, message: String(message || '') });

  const options = {
    type: 'warning',
    title: 'Git commit proposal',
    message: 'Let the agent commit these changes?',
    detail,
    buttons: ['Cancel', 'Commit'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  };
  const result = mainWindow
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);
  const approved = result.response === 1;
  logger(approved ? 'info' : 'warn', approved ? 'git:commit-approved' : 'git:commit-declined', { files });
  return approved;
}

// One terminal session per id (the UI uses a single 'main' panel). It is a
// long-lived login shell, not a full PTY: great for running commands and
// reading output, not for ncurses apps.
function ensureTerminalSession(id) {
  const key = String(id || 'main');
  let session = terminalSessions.get(key);
  if (!session || !session.alive) {
    session = new ShellSession({
      cwd: workspaceRoot || homeBaseRoot || process.cwd(),
      onOutput: (chunk) => {
        sendRendererEvent('terminal:event', { type: 'output', terminalId: key, chunk });
      },
      onExit: (code) => {
        sendRendererEvent('terminal:event', { type: 'exit', terminalId: key, code });
        terminalSessions.delete(key);
      }
    });
    terminalSessions.set(key, session);
  }
  return session;
}

function disposeTerminalSessions() {
  for (const [key, session] of [...terminalSessions]) {
    try {
      session.dispose();
    } catch {}
    terminalSessions.delete(key);
  }
}

async function activeSessionPayload() {
  const session = await sessionManager.ensureSession(activeSessionId);
  if (session?.id && session.id !== activeSessionId) {
    activeSessionId = session.id;
    saveAppSettings({ activeSessionId });
  }

  return {
    activeSessionId,
    sessions: await sessionManager.listSessions(),
    active: await sessionManager.getPayload(activeSessionId)
  };
}

async function setWorkspaceRoot(nextRoot) {
  const root = validatePathInput(nextRoot, 'workspaceRoot');
  if (!root) throw new Error('Workspace folder is empty.');

  workspaceRoot = root;
  const session = await sessionManager.updateSessionWorkspace(activeSessionId, workspaceRoot);
  activeSessionId = session.id;
  saveAppSettings({ workspaceRoot, activeSessionId });
  return { workspaceRoot, session };
}

function setupIpc() {
  ipcMain.handle('app:bootstrap', async () => ({
    settings: publicSettings(),
    homeBaseRoot,
    workspaceRoot,
    appVersion: app.getVersion(),
    ...(await activeSessionPayload())
  }));

  ipcMain.handle('settings:save', async (_event, nextSettings) => {
    const safeSettings = validateSettingsInput(nextSettings);
    const patch = {
      apiBaseUrl: safeSettings.apiBaseUrl,
      model: safeSettings.model,
      thinkingLevel: normalizeThinkingLevel(safeSettings.thinkingLevel, settings.thinkingLevel),
      compatibilityPreset: normalizeCompatibilityPreset(safeSettings.compatibilityPreset, settings.compatibilityPreset),
      maxConcurrency: normalizeMaxConcurrency(safeSettings.maxConcurrency, settings.maxConcurrency),
      quota: safeSettings.quota === undefined
        ? normalizeQuotaSettings(settings.quota)
        : normalizeQuotaSettings(safeSettings.quota),
      guardrails: normalizeGuardrails(safeSettings.guardrails, settings.guardrails),
      tools: normalizeToolSettings(safeSettings.tools, settings.tools),
      compaction: normalizeCompactionSettings(safeSettings.compaction, settings.compaction)
    };

    const toolsChanged = toolSettingsKey(patch.tools) !== toolSettingsKey(settings.tools);
    const compactionChanged = compactionSettingsKey(patch.compaction) !== compactionSettingsKey(settings.compaction);
    const needsReload = patch.apiBaseUrl !== String(settings.apiBaseUrl || '').trim()
      || patch.model !== String(settings.model || '').trim()
      || patch.compatibilityPreset !== normalizeCompatibilityPreset(settings.compatibilityPreset)
      || toolsChanged
      || compactionChanged;

    if (needsReload && sessionManager.hasBusySessions()) {
      throw new Error(toolsChanged
        ? 'Cancel running sessions before changing tool availability.'
        : compactionChanged
          ? 'Cancel running sessions before changing context compaction settings.'
          : 'Cancel running sessions before changing model provider settings. Max concurrency can be changed by itself while sessions run.');
    }

    saveAppSettings(patch);

    // A new endpoint or key changes the project behind the unit budget —
    // re-detect the plan when either changed and auto mode is active.
    const endpointChanged = patch.apiBaseUrl !== String(settings.apiBaseUrl || '').trim();
    const quotaModeChanged = patch.quota?.mode !== normalizeQuotaSettings(settings.quota).mode;
    if (patch.quota?.mode === 'auto' && (endpointChanged || quotaModeChanged)) {
      sessionManager.quota.usage = null;
      sessionManager.quota.usageError = null;
      sessionManager.maybeFetchQuotaUsage();
    }

    if (needsReload) await sessionManager.reloadActive();
    return publicSettings();
  });

  ipcMain.handle('quota:state', async () => {
    sessionManager.maybeFetchQuotaUsage();
    return sessionManager.getQuotaState();
  });

  ipcMain.handle('quota:refresh-usage', async () => {
    sessionManager.quota.usage = null;
    sessionManager.quota.usageError = null;
    return sessionManager.refreshQuotaUsage();
  });

  ipcMain.handle('settings:set-edit-review', async (_event, mode) => {
    const nextMode = normalizeEditReviewMode(validateString(mode, 'mode', { max: 32, required: true }));
    await assertAllSessionsIdle();
    settings = saveAppSettings({ editReview: nextMode });
    await sessionManager.reloadActive();
    logger('info', 'settings:edit-review', { mode: nextMode });
    return { editReview: nextMode };
  });

  ipcMain.handle('settings:save-api-key', async (_event, apiKey) => {
    const nextApiKey = validateString(apiKey, 'apiKey', { max: MAX_API_KEY_CHARS });
    const needsReload = nextApiKey !== String(settings.apiKey || '').trim();

    if (needsReload && sessionManager.hasBusySessions()) {
      throw new Error('Cancel running sessions before changing the API key.');
    }

    saveAppSettings({ apiKey: nextApiKey });
    if (needsReload) await sessionManager.reloadActive();
    return publicSettings();
  });

  ipcMain.handle('settings:clear-api-key', async () => {
    const hadApiKey = !!String(settings.apiKey || '').trim();

    if (hadApiKey && sessionManager.hasBusySessions()) {
      throw new Error('Cancel running sessions before clearing the API key.');
    }

    saveAppSettings({ apiKey: '' });
    if (hadApiKey) await sessionManager.reloadActive();
    return publicSettings();
  });

  ipcMain.handle('sessions:list', async () => ({
    activeSessionId,
    sessions: await sessionManager.listSessions()
  }));

  ipcMain.handle('sessions:concurrency', async () => sessionManager.getConcurrencyState());

  ipcMain.handle('sessions:create', async () => {
    const session = await sessionManager.createSession({ workspaceRoot });
    activeSessionId = session.id;
    saveAppSettings({ activeSessionId });
    return activeSessionPayload();
  });

  ipcMain.handle('sessions:branch', async (_event, sessionId) => {
    const id = validateSessionIdInput(sessionId);
    if (!id) throw new Error('Session not found.');

    const session = await sessionManager.branchSession(id);
    activeSessionId = session.id;
    workspaceRoot = session.workspaceRoot || workspaceRoot;
    saveAppSettings({ activeSessionId, workspaceRoot });
    return activeSessionPayload();
  });

  ipcMain.handle('sessions:select', async (_event, sessionId) => {
    const session = await sessionManager.ensureSession(validateSessionIdInput(sessionId));
    if (!session) throw new Error('Session not found.');

    activeSessionId = session.id;
    workspaceRoot = session.workspaceRoot || workspaceRoot;
    saveAppSettings({ activeSessionId, workspaceRoot });
    return activeSessionPayload();
  });

  ipcMain.handle('sessions:set-thinking-level', async (_event, sessionId, thinkingLevel) => {
    const id = await resolveSessionId(sessionId);
    const level = validateString(thinkingLevel, 'thinkingLevel', { max: 32 });
    await sessionManager.updateSessionThinkingLevel(id, level);
    return activeSessionPayload();
  });

  ipcMain.handle('sessions:delete', async (_event, sessionId) => {
    const id = validateSessionIdInput(sessionId);
    if (!id) throw new Error('Session not found.');

    const wasActive = activeSessionId === id;
    await sessionManager.deleteSession(id);
    if (wasActive) {
      // Deleting the active chat lands on a fresh empty session, same as sessions:create.
      const session = await sessionManager.createSession({ workspaceRoot });
      activeSessionId = session.id;
    }
    const payload = await activeSessionPayload();
    saveAppSettings({ activeSessionId: payload.activeSessionId });
    return payload;
  });

  ipcMain.handle('workspace:select', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a folder',
      properties: ['openDirectory', 'createDirectory']
    });

    if (result.canceled || !result.filePaths[0]) {
      return { workspaceRoot, session: await sessionManager.getSession(activeSessionId) };
    }

    return setWorkspaceRoot(result.filePaths[0]);
  });

  ipcMain.handle('workspace:set', async (_event, nextRoot) => setWorkspaceRoot(validatePathInput(nextRoot, 'workspaceRoot')));

  ipcMain.handle('workspace:reveal', async () => {
    const session = await sessionManager.getSession(activeSessionId);
    const root = session?.workspaceRoot || workspaceRoot;
    if (root) await shell.openPath(root);
    return { workspaceRoot: root };
  });

  ipcMain.handle('logs:open', async () => {
    const logPath = path.join(app.getPath('userData'), 'app.log');
    await fs.mkdir(path.dirname(logPath), { recursive: true });
    await fs.appendFile(logPath, '', 'utf8');
    shell.showItemInFolder(logPath);
    return { logPath };
  });

  ipcMain.handle('updates:status', async () => getUpdateStatus());
  ipcMain.handle('updates:check', async () => checkForUpdates('manual'));

  ipcMain.handle('workspace:file-suggestions', async (_event, sessionId, query) => {
    const id = await resolveSessionId(sessionId);
    const root = await sessionManager.getSessionWorkspace(id);
    return listWorkspaceFileSuggestions(root, validateQueryInput(query, 'query'));
  });

  ipcMain.handle('skills:suggestions', async (_event, sessionId, query) => {
    const id = await resolveSessionId(sessionId);
    return sessionManager.listSkillSuggestions(id, validateQueryInput(query, 'query'));
  });

  ipcMain.handle('skills:list', async (_event, sessionId) => {
    const id = await resolveSessionId(sessionId);
    return sessionManager.listSkills(id);
  });

  ipcMain.handle('skills:set-enabled', async (_event, sessionId, skillName, enabled) => {
    const id = await resolveSessionId(sessionId);
    const name = validateSkillNameInput(skillName);
    const isEnabled = validateBoolean(enabled, 'enabled');
    await assertAllSessionsIdle();
    saveAppSettings({ skills: setSkillEntryEnabled(settings.skills, name, isEnabled) });
    await sessionManager.reloadActive();
    return sessionManager.listSkills(id);
  });

  ipcMain.handle('skills:set-extra-dirs', async (_event, sessionId, extraDirs) => {
    const id = await resolveSessionId(sessionId);
    const dirs = validateStringArray(extraDirs, 'extraDirs', { maxItems: 100, maxItemLength: MAX_PATH_CHARS });
    await assertAllSessionsIdle();
    saveAppSettings({ skills: setExtraSkillDirs(settings.skills, dirs) });
    await sessionManager.reloadActive();
    return sessionManager.listSkills(id);
  });

  ipcMain.handle('skills:create-from-session', async (_event, sessionId, input) => {
    const id = await resolveSessionId(sessionId);
    const payload = validatePlainObject(input, 'input');
    const name = validateSkillNameInput(payload.name);
    const description = validateString(payload.description ?? '', 'input.description', { max: 1000 });
    const result = await sessionManager.createSkillFromSession(id, { name, description });
    await sessionManager.reloadActive();
    return result;
  });

  ipcMain.handle('chat:send', async (_event, maybeSessionId, maybeUserText, maybeImages, maybeMode) => {
    const { sessionId, text } = await parseChatArgs(maybeSessionId, maybeUserText);
    const images = validateImageAttachments(maybeImages);
    const mode = ['agent', 'plan'].includes(maybeMode) ? maybeMode : 'chat';
    if (!text && images.length === 0) throw new Error('Message is empty.');

    logger('info', 'chat:send', { sessionId, chars: text.length, images: images.length, mode });
    try {
      return await sessionManager.run(sessionId, text, {
        ...(images.length > 0 ? { images } : {}),
        ...(mode !== 'chat' ? { mode } : {})
      });
    } catch (error) {
      logger('error', 'chat:send:error', {
        sessionId,
        name: error?.name || 'Error',
        message: error?.message || String(error)
      });
      throw error;
    }
  });

  ipcMain.handle('chat:steer', async (_event, maybeSessionId, maybeUserText) => {
    const { sessionId, text } = await parseChatArgs(maybeSessionId, maybeUserText);
    if (!text) throw new Error('Message is empty.');

    return sessionManager.queueSteer(sessionId, text);
  });

  ipcMain.handle('chat:follow-up', async (_event, maybeSessionId, maybeUserText) => {
    const { sessionId, text } = await parseChatArgs(maybeSessionId, maybeUserText);
    if (!text) throw new Error('Message is empty.');

    return sessionManager.queueFollowUp(sessionId, text);
  });

  ipcMain.handle('chat:cancel', async (_event, sessionId) => sessionManager.cancel(await resolveSessionId(sessionId, { select: false })));

  ipcMain.handle('chat:reset', async (_event, sessionId) => {
    const session = await sessionManager.reset(await resolveSessionId(sessionId));
    activeSessionId = session.id;
    saveAppSettings({ activeSessionId });
    return activeSessionPayload();
  });

  ipcMain.handle('checkpoints:list', async (_event, sessionId) => sessionManager.listCheckpoints(await resolveSessionId(sessionId, { select: false })));

  ipcMain.handle('checkpoints:restore', async (_event, sessionId, checkpointId) => {
    const id = await resolveSessionId(sessionId, { select: false });
    const checkpoint = validateString(checkpointId, 'checkpointId', { max: 128, required: true });
    const checkpoints = await sessionManager.listCheckpoints(id);
    const target = checkpoints.find((entry) => entry.id === checkpoint);
    if (!target) throw new Error('Checkpoint not found.');

    const conflicts = await sessionManager.listCheckpointConflicts(id, checkpoint);
    const approved = await requestCheckpointRestoreApproval({
      fileCount: target.fileCount,
      createdCount: target.files.filter((file) => !file.existed).length,
      conflicts
    });
    if (!approved) return { cancelled: true };

    return sessionManager.restoreCheckpoint(id, checkpoint);
  });

  ipcMain.handle('checkpoints:revert-file', async (_event, sessionId, checkpointId, absolutePath) => {
    const id = await resolveSessionId(sessionId, { select: false });
    const checkpoint = validateString(checkpointId, 'checkpointId', { max: 128, required: true });
    const filePath = validatePathInput(absolutePath, 'absolutePath');
    if (!filePath) throw new Error('File path is empty.');

    const approved = await requestCheckpointRestoreApproval({ singleFile: true });
    if (!approved) return { cancelled: true };

    return sessionManager.revertCheckpointFile(id, checkpoint, filePath);
  });

  ipcMain.handle('mcp:list', async (_event, sessionId) => {
    const cwd = await sessionWorkspaceRoot(sessionId);
    return sessionManager.listMcpForRenderer(cwd);
  });

  ipcMain.handle('mcp:set-enabled', async (_event, sessionId, serverName, enabled) => {
    const id = await resolveSessionId(sessionId, { select: false });
    const name = validateString(serverName, 'serverName', { max: 128, required: true });
    const isEnabled = validateBoolean(enabled, 'enabled');
    await assertAllSessionsIdle();

    const { entries } = await sessionManager.setMcpEnabled(name, isEnabled, await sessionWorkspaceRoot(id));
    saveAppSettings({ mcp: { entries } });
    await sessionManager.reloadActive();
    logger('info', 'mcp:set-enabled', { server: name, enabled: isEnabled });
    const cwd = await sessionWorkspaceRoot(id);
    return sessionManager.listMcpForRenderer(cwd);
  });

  ipcMain.handle('mcp:probe', async (_event, sessionId, serverName) => {
    const id = await resolveSessionId(sessionId, { select: false });
    const name = validateString(serverName, 'serverName', { max: 128, required: true });
    const cwd = await sessionWorkspaceRoot(id);
    return sessionManager.probeMcpServer(name, cwd);
  });

  ipcMain.handle('mcp:get-prompt', async (_event, sessionId, serverName, promptName) => {
    const id = await resolveSessionId(sessionId, { select: false });
    const server = validateString(serverName, 'serverName', { max: 128, required: true });
    const prompt = validateString(promptName, 'promptName', { max: 256, required: true });
    return sessionManager.getMcpPromptText(id, server, prompt);
  });

  ipcMain.handle('edit-review:decide', async (_event, sessionId, reviewId, decision) => {
    const id = await resolveSessionId(sessionId, { select: false });
    const review = validateString(reviewId, 'reviewId', { max: 128, required: true });
    const choice = validateString(decision, 'decision', { max: 32, required: true });
    return sessionManager.decideEditReview(id, review, choice);
  });

  ipcMain.handle('plan:decide', async (_event, sessionId, planId, decision) => {
    const id = await resolveSessionId(sessionId, { select: false });
    const plan = validateString(planId, 'planId', { max: 128, required: true });
    const choice = validateString(decision, 'decision', { max: 32, required: true });
    return sessionManager.decidePlanApproval(id, plan, choice);
  });

  ipcMain.handle('usage:insights', () => sessionManager.getUsageInsights());

  ipcMain.handle('workspace:list-dir', async (_event, sessionId, relativePath) => {
    await resolveSessionId(sessionId, { select: false });
    const rel = validateString(relativePath, 'relativePath', { max: MAX_PATH_CHARS, allowUndefined: true });
    return listDir(workspaceRoot || homeBaseRoot, rel);
  });

  ipcMain.handle('workspace:read-file', async (_event, sessionId, relativePath) => {
    await resolveSessionId(sessionId, { select: false });
    const rel = validateString(relativePath, 'relativePath', { max: MAX_PATH_CHARS, required: true });
    return readWorkspaceFile(workspaceRoot || homeBaseRoot, rel);
  });

  ipcMain.handle('git:summary', async (_event, sessionId) => {
    const id = await resolveSessionId(sessionId, { select: false });
    return sessionManager.listGitSummary(id);
  });

  ipcMain.handle('commands:list', async () => {
    const { commands, diagnostics } = await sessionManager.loadCustomCommands({ maxAgeMs: 0 });
    return {
      commands: commands.map((command) => ({
        name: command.name,
        description: command.description,
        sourceDir: command.sourceDir
      })),
      diagnostics
    };
  });

  ipcMain.handle('terminal:run', async (_event, terminalId, command) => {
    const id = validateString(terminalId, 'terminalId', { max: 64, allowUndefined: true }) || 'main';
    const cmd = validateString(command, 'command', { max: 20_000, required: true });
    logger('info', 'terminal:run', { terminalId: id, chars: cmd.length });
    try {
      const session = ensureTerminalSession(id);
      const result = await session.runCommand(cmd);
      return result;
    } catch (error) {
      return { exitCode: -1, output: `Terminal error: ${error?.message || String(error)}` };
    }
  });

  ipcMain.handle('terminal:dispose', async (_event, terminalId) => {
    const id = validateString(terminalId, 'terminalId', { max: 64, allowUndefined: true }) || 'main';
    const session = terminalSessions.get(id);
    if (session) {
      session.dispose();
      terminalSessions.delete(id);
    }
    return { ok: true };
  });
}

async function sessionWorkspaceRoot(sessionId) {
  try {
    const session = await sessionManager.getSession(await resolveSessionId(sessionId, { select: false }));
    return session?.cwd || workspaceRoot || '';
  } catch {
    return workspaceRoot || '';
  }
}

function validateSettingsInput(value) {
  const input = validatePlainObject(value, 'settings');
  const guardrails = validateGuardrailsInput(input.guardrails);

  return {
    apiBaseUrl: validateString(input.apiBaseUrl ?? '', 'settings.apiBaseUrl', { max: MAX_URL_CHARS }),
    model: validateString(input.model ?? '', 'settings.model', { max: MAX_MODEL_CHARS }),
    thinkingLevel: validateString(input.thinkingLevel ?? '', 'settings.thinkingLevel', { max: 32 }),
    compatibilityPreset: validateString(input.compatibilityPreset ?? '', 'settings.compatibilityPreset', { max: 64 }),
    maxConcurrency: validateNumberLike(input.maxConcurrency, 'settings.maxConcurrency', { min: 1, max: 8 }),
    quota: input.quota === undefined || input.quota === null ? undefined : validateQuotaInput(input.quota),
    guardrails,
    editReview: validateString(input.editReview ?? '', 'settings.editReview', { max: 32 }),
    sharpMode: validateString(input.sharpMode ?? '', 'settings.sharpMode', { max: 16 }),
    smartContext: input.smartContext === undefined || input.smartContext === null ? undefined : validateBoolean(input.smartContext, 'settings.smartContext'),
    contextManagement: validateContextManagementInput(input.contextManagement),
    tools: validateToolsInput(input.tools),
    compaction: validateCompactionInput(input.compaction)
  };
}

function validateQuotaInput(value) {
  const input = validatePlainObject(value, 'settings.quota');
  const plan = ['auto-detect', 'starter', 'builder', 'pro', 'custom'].includes(input.plan)
    ? String(input.plan)
    : 'auto-detect';
  return {
    mode: input.mode === 'manual' ? 'manual' : 'auto',
    plan,
    customUnits: validateNumberLike(input.customUnits ?? 2, 'settings.quota.customUnits', { min: 1, max: 16 })
  };
}

function validateContextManagementInput(value) {
  if (value === undefined || value === null) return undefined;
  const input = validatePlainObject(value, 'settings.contextManagement');
  return {
    preset: validateString(input.preset ?? '', 'settings.contextManagement.preset', { max: 16 }),
    contextWindow: validateNumberLike(input.contextWindow, 'settings.contextManagement.contextWindow', { min: 16000, max: 2000000 }),
    maxTokens: validateNumberLike(input.maxTokens, 'settings.contextManagement.maxTokens', { min: 1024, max: 131072 })
  };
}

function validateCompactionInput(value) {
  if (value === undefined || value === null) return undefined;
  const compaction = validatePlainObject(value, 'settings.compaction');
  return {
    enabled: compaction.enabled === undefined || compaction.enabled === null
      ? undefined
      : validateBoolean(compaction.enabled, 'settings.compaction.enabled'),
    reserveTokens: validateNumberLike(compaction.reserveTokens, 'settings.compaction.reserveTokens', { min: 1000, max: 1000000 }),
    keepRecentTokens: validateNumberLike(compaction.keepRecentTokens, 'settings.compaction.keepRecentTokens', { min: 1000, max: 1000000 })
  };
}

function validateToolsInput(value) {
  if (value === undefined || value === null) return undefined;
  const tools = validatePlainObject(value, 'settings.tools');
  const rawEntries = tools.entries === undefined || tools.entries === null
    ? {}
    : validatePlainObject(tools.entries, 'settings.tools.entries');
  const entries = {};

  for (const [rawName, rawEntry] of Object.entries(rawEntries)) {
    const name = validateToolNameInput(rawName);
    if (!isKnownToolName(name)) continue;

    if (typeof rawEntry === 'boolean') {
      entries[name] = { enabled: rawEntry };
      continue;
    }

    const entry = validatePlainObject(rawEntry, `settings.tools.entries.${name}`);
    entries[name] = { enabled: validateBoolean(entry.enabled ?? true, `settings.tools.entries.${name}.enabled`) };
  }

  return { entries };
}

function validateGuardrailsInput(value) {
  if (value === undefined || value === null) return { mode: '' };
  if (typeof value === 'string') {
    return { mode: validateString(value, 'settings.guardrails', { max: 32 }) };
  }
  const guardrails = validatePlainObject(value, 'settings.guardrails');
  return {
    mode: validateString(guardrails.mode ?? '', 'settings.guardrails.mode', { max: 32 })
  };
}

function validatePathInput(value, name = 'path') {
  return validateString(value, name, { max: MAX_PATH_CHARS });
}

function validateSessionIdInput(value) {
  return validateString(value, 'sessionId', { max: MAX_SESSION_ID_CHARS });
}

function validateQueryInput(value, name = 'query') {
  return validateString(value, name, { max: MAX_QUERY_CHARS });
}

function validateChatTextInput(value) {
  return validateString(value, 'message', { max: MAX_CHAT_CHARS });
}

// Renderer image attachments arrive as dataUrls; capped hard so a paste
// cannot flood the bridge (main re-validates size/mime against the vision
// allowlist before prompting).
function validateImageAttachments(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error('images must be an array.');
  if (value.length > 4) throw new Error('Too many images (max 4).');
  return value.map((entry, index) => {
    const dataUrl = validateString(
      typeof entry === 'object' && entry !== null ? entry.dataUrl : entry,
      `images[${index}]`,
      { max: 7_500_000 }
    );
    if (!dataUrl.startsWith('data:image/')) throw new Error(`images[${index}] must be an image data URL.`);
    return { dataUrl };
  });
}

function validateSkillNameInput(value) {
  return validateString(value, 'skillName', { max: MAX_SKILL_NAME_CHARS, required: true });
}

function validateToolNameInput(value) {
  return validateString(value, 'toolName', { max: MAX_TOOL_NAME_CHARS, required: true });
}

async function listWorkspaceFileSuggestions(root, query) {
  if (!root) return [];

  const workspaceRoot = path.resolve(root);
  const needle = normalizeFileQuery(query);
  const results = [];
  const maxResults = 60;
  const maxVisited = 2500;
  let visited = 0;

  async function walk(relativeDir = '', depth = 0) {
    if (results.length >= maxResults || visited >= maxVisited || depth > 5) return;

    const dir = path.join(workspaceRoot, relativeDir);
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (results.length >= maxResults || visited >= maxVisited) return;
      if (shouldSkipFilePickerEntry(entry.name)) continue;
      visited += 1;

      const relativePath = path.join(relativeDir, entry.name);
      const displayPath = relativePath.split(path.sep).join('/');
      const isDirectory = entry.isDirectory();

      if (matchesFileQuery(displayPath, needle)) {
        results.push({
          path: displayPath,
          name: entry.name,
          type: isDirectory ? 'folder' : 'file'
        });
      }

      if (isDirectory && needle) await walk(relativePath, depth + 1);
    }
  }

  await walk();
  return results;
}

function normalizeFileQuery(query) {
  return String(query || '').trim().replace(/\\/g, '/').toLowerCase();
}

function matchesFileQuery(filePath, query) {
  if (!query) return true;
  const haystack = String(filePath || '').toLowerCase();
  return query.split(/\s+/).filter(Boolean).every((part) => haystack.includes(part));
}

function shouldSkipFilePickerEntry(name) {
  return name === '.git' || name === 'node_modules' || name === '.DS_Store' || name === '.pi';
}

async function parseChatArgs(maybeSessionId, maybeUserText) {
  if (maybeUserText === undefined) {
    return {
      sessionId: await resolveSessionId(),
      text: validateChatTextInput(maybeSessionId)
    };
  }

  return {
    sessionId: await resolveSessionId(maybeSessionId),
    text: validateChatTextInput(maybeUserText)
  };
}

async function resolveSessionId(sessionId, options = {}) {
  const requestedId = validateSessionIdInput(sessionId);
  const select = options.select !== false;
  const session = await sessionManager.ensureSession(requestedId || activeSessionId || '', { select });

  if (select && (!requestedId || requestedId === activeSessionId || activeSessionId !== session.id)) {
    activeSessionId = session.id;
    workspaceRoot = session.workspaceRoot || workspaceRoot;
    saveAppSettings({ activeSessionId, workspaceRoot });
  }

  return session.id;
}

async function assertAllSessionsIdle() {
  if (sessionManager.hasBusySessions()) throw new Error('Cancel running sessions before changing skills.');
}

function setSkillEntryEnabled(currentSkills = {}, skillName, enabled) {
  const name = validateSkillNameInput(skillName);

  const skills = normalizeSkillSettings(currentSkills);
  const entries = { ...skills.entries };
  const existing = { ...(entries[name] || {}) };

  if (enabled) {
    delete existing.enabled;
    if (Object.keys(existing).length) entries[name] = existing;
    else delete entries[name];
  } else {
    entries[name] = { ...existing, enabled: false };
  }

  return { ...skills, entries };
}

function setExtraSkillDirs(currentSkills = {}, extraDirs = []) {
  const skills = normalizeSkillSettings(currentSkills);
  const unique = [];
  for (const entry of Array.isArray(extraDirs) ? extraDirs : []) {
    const value = String(entry || '').trim();
    if (value && !unique.includes(value)) unique.push(value);
  }

  return {
    ...skills,
    load: {
      ...skills.load,
      extraDirs: unique
    }
  };
}

function toolSettingsKey(tools = {}) {
  return JSON.stringify(normalizeToolSettings(tools));
}

function compactionSettingsKey(compaction = {}) {
  return JSON.stringify(normalizeCompactionSettings(compaction));
}

function normalizeSkillSettings(currentSkills = {}) {
  const source = currentSkills && typeof currentSkills === 'object' ? currentSkills : {};
  return {
    ...source,
    entries: { ...(source.entries || {}) },
    load: {
      ...(source.load || {}),
      extraDirs: Array.isArray(source.load?.extraDirs) ? source.load.extraDirs : []
    }
  };
}

function samePath(a, b) {
  if (!a || !b) return false;
  return path.resolve(String(a)).replace(/[\\/]+$/, '').toLowerCase() === path.resolve(String(b)).replace(/[\\/]+$/, '').toLowerCase();
}

app.whenReady().then(async () => {
  logger = createLogger(app.getPath('userData'));
  logger('info', 'app:ready', { version: app.getVersion() });

  const homeBase = ensureHomeBase(logger);
  homeBaseRoot = homeBase.homeBaseRoot;
  const defaultWorkspaceRoot = homeBase.workspaceRoot || getHomeWorkspacePath();

  settings = loadSettings();
  workspaceRoot = (!settings.workspaceRoot || samePath(settings.workspaceRoot, homeBaseRoot)) ? defaultWorkspaceRoot : settings.workspaceRoot;
  activeSessionId = settings.activeSessionId || '';
  if (workspaceRoot !== settings.workspaceRoot) saveAppSettings({ workspaceRoot });

  sessionManager = new PiSdkSessionManager({
    userDataDir: app.getPath('userData'),
    agentDir: homeBaseRoot,
    getSettings: () => settings,
    getDefaultWorkspaceRoot: () => workspaceRoot || homeBaseRoot,
    emit: emitAgentEvent,
    requestCommandApproval,
    requestGitCommitApproval,
    log: logger,
    appVersion: app.getVersion()
  });

  setupIpc();
  createWindow();
  setupAutoUpdates({ getMainWindow: () => mainWindow, emit: emitUpdateEvent, log: logger });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((error) => {
  logger('error', 'app:ready:error', { message: error?.message || String(error) });
  throw error;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  try {
    sessionManager?.closeMcpClients?.();
  } catch {}
  disposeTerminalSessions();
});
