const fs = require('node:fs/promises');
const fssync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { getAppIcon } = require('./app-icon');
const { shouldAskCommandApproval, shouldBlockShellWriteCommand } = require('./command-guardrails');
const { CheckpointStore } = require('./checkpoints');
const { computeFileChange, capHunksForDisplay, looksBinary } = require('./diff');
const { discoverMcpServers, toRendererServer } = require('./mcp-discovery');
const { McpClient } = require('./mcp-client');
const { listResources, listPrompts } = require('./mcp-extras');
const { buildWorkspaceTree } = require('./workspace-tree');
const { isRepo, gitStatus, gitDiffStat, gitLog, getCurrentBranch, commitFiles } = require('./git-ops');
const { ChangeSetTracker } = require('./changesets');
const { QuotaManager, installQuotaFetchGate, normalizeQuotaSettings } = require('./quota');
const { loadCustomCommands, expandCommand } = require('./custom-commands');
const { buildSymbolIndex, searchSymbols } = require('./symbols');
const { searchCode, readSection, findAndRead } = require('./combo-tools');
const { PlanStore } = require('./plans');
const { resolveModelCapabilities } = require('./model-catalog');
const { captureScreenshot } = require('./capture');
const { SUPPORTED_IMAGE_MIMES, MAX_IMAGES, MAX_IMAGE_BYTES } = require('./vision-content');
const { normalizeCompactionSettings, normalizeMaxConcurrency, normalizeModelId, normalizeMcpSettings, normalizeEditReviewMode, normalizeContextManagement, normalizeSharpMode, normalizeSmartContext } = require('./settings');
const { contextWindowForPreset } = require('./settings');
const { metricsFromAgentSession, metricsFromSessionFile, formatSessionMetrics } = require('./session-metrics');

const PI_PROVIDER = 'yolo-openai-compatible';
const DEFAULT_MODEL = 'qwen3.6-35b-a3b';
const DEFAULT_BASE_URL = 'https://yolo-auto.com/v1';
const DEFAULT_CONTEXT_WINDOW = 131_072;
const DEFAULT_MAX_TOKENS = 16_384;
const GOAL_EXTENSION_TOOL_NAMES = Object.freeze([
  'goal_question',
  'goal_questionnaire',
  'get_goal',
  'create_goal',
  'propose_goal_draft',
  'propose_goal_tweak',
  'complete_goal',
  'pause_goal',
  'abort_goal',
  'step_complete',
  'propose_task_list',
  'complete_task',
  'skip_task'
]);
const TOOL_TEXT_LIMIT = 50_000;
const WEB_MAX_RESPONSE_BYTES = 8_000_000;
const MENTION_MAX_FILES = 8;
const MENTION_MAX_FILE_CHARS = 32_000;
const MENTION_MAX_TOTAL_CHARS = 96_000;
const MENTION_MAX_FILE_BYTES = 256 * 1024;
const ATTACHED_FILES_OPEN = '\n\n<attached-files>';
const ATTACHED_FILES_CLOSE = '</attached-files>';
const EMPTY_RESPONSE_RETRY_PROMPT = 'The previous turn produced no user-visible answer. Continue from the current state and produce the visible answer now. Do not restart from scratch.';
const MODEL_COMPATIBILITY_PRESETS = new Set(['openai', 'local-basic']);
// Command namespaces owned by built-in handlers; custom commands never
// shadow these.
const BUILTIN_COMMAND_PREFIXES = Object.freeze([
  'skill', 'goal', 'goals', 'sisyphus', 'compact', 'session', 'tools',
  'loop-police', 'stop', 'reset', 'debug'
]);

class PiSdkSessionManager {
  constructor({ userDataDir, agentDir, getSettings, getDefaultWorkspaceRoot, emit, requestCommandApproval, requestGitCommitApproval, log, appVersion = '' }) {
    this.userDataDir = userDataDir;
    this.agentDir = agentDir;
    this.sessionDir = path.join(userDataDir, 'pi-sessions');
    this.checkpoints = new CheckpointStore(path.join(userDataDir, 'checkpoints'));
    this.mcpClients = new Map();
    this.mcpDiscoveryCache = null;
    this.appVersion = String(appVersion || '');
    this.skillUsagePath = path.join(userDataDir, 'skill-usage.json');
    this.skillUsage = null;
    this.pendingEditReviews = new Map();
    this.requestGitCommitApproval = typeof requestGitCommitApproval === 'function' ? requestGitCommitApproval : async () => false;
    this.changesets = new ChangeSetTracker();
    this.checkpointRunIds = new Map();
    this.customCommandsCache = null;
    this.symbolIndexCache = null;
    this.plans = new PlanStore();
    this.pendingPlanApprovals = new Map();
    this.usageHoursPath = path.join(userDataDir, 'usage-hours.json');
    this.usageHoursCache = null;
    this.recentTurnTokens = [];
    this.getSettings = getSettings;
    this.getDefaultWorkspaceRoot = getDefaultWorkspaceRoot;
    this.emit = emit || (() => {});
    this.quota = new QuotaManager({
      getSettings: () => this.getSettings?.() || {},
      log: (...args) => this.log(...args),
      onChange: (snapshot) => this.emit({ type: 'quota:snapshot', quota: snapshot })
    });
    // Gate every chat-completions call to the configured endpoint (sessions
    // and subagents share one project key, so they share one unit budget).
    installQuotaFetchGate(this.quota, {
      resolveBaseUrl: () => String(this.getSettings?.()?.apiBaseUrl || '').trim()
    });
    this.requestCommandApproval = typeof requestCommandApproval === 'function' ? requestCommandApproval : async () => false;
    this.log = typeof log === 'function' ? log : () => {};
    this.sdkPromise = null;
    this.typeboxPromise = null;
    this.customToolsPromise = null;
    this.active = null;
    this.runtimes = new Map();
    this.sessionIndex = new Map();
    this.browserTabs = new Map();
    this.browserNextTabId = 1;
  }

  async sdk() {
    if (!this.sdkPromise) this.sdkPromise = import('@earendil-works/pi-coding-agent');
    return this.sdkPromise;
  }

  async typebox() {
    if (!this.typeboxPromise) this.typeboxPromise = import('typebox');
    return this.typeboxPromise;
  }

  async ensureSession(preferredIdOrPath, options = {}) {
    const runtime = await this.ensureRuntime(preferredIdOrPath, options);
    return this.runtimeSummary(runtime);
  }

  async ensureRuntime(preferredIdOrPath, options = {}) {
    const select = options.select !== false;
    const preferred = String(preferredIdOrPath || '').trim();
    const existing = preferred ? this.findRuntime(preferred) : this.active;
    if (existing) {
      if (select) this.setSelectedRuntime(existing);
      return existing;
    }

    const sdk = await this.sdk();
    await fs.mkdir(this.sessionDir, { recursive: true });

    let piSessionManager;
    const target = await this.resolveSessionTarget(preferred);
    if (target?.path) {
      const loaded = this.findRuntime(target.id || target.path);
      if (loaded) {
        if (select) this.setSelectedRuntime(loaded);
        return loaded;
      }
      piSessionManager = sdk.SessionManager.open(target.path, this.sessionDir);
    } else {
      piSessionManager = sdk.SessionManager.continueRecent(this.getDefaultWorkspaceRoot() || process.cwd(), this.sessionDir);
    }

    const managerId = typeof piSessionManager.getSessionId === 'function' ? piSessionManager.getSessionId() : '';
    const loaded = managerId ? this.findRuntime(managerId) : null;
    if (loaded) {
      if (select) this.setSelectedRuntime(loaded);
      return loaded;
    }

    const summary = await this.activatePiSessionManager(piSessionManager, {
      reason: options.reason || 'startup',
      thinkingLevel: options.thinkingLevel,
      select
    });
    return this.findRuntime(summary?.id) || this.active;
  }

  async createSession({ workspaceRoot, thinkingLevel, select = true, isSubagent = false } = {}) {
    const sdk = await this.sdk();
    const cwd = workspaceRoot || this.getDefaultWorkspaceRoot() || process.cwd();
    await fs.mkdir(cwd, { recursive: true }).catch(() => {});
    this.maybeFetchQuotaUsage();
    const piSessionManager = sdk.SessionManager.create(cwd, this.sessionDir);
    const summary = await this.activatePiSessionManager(piSessionManager, {
      reason: 'new',
      thinkingLevel: toPiThinkingLevel(thinkingLevel, this.getSettings()?.thinkingLevel),
      select,
      isSubagent
    });
    this.emitSessionsChanged();
    return summary;
  }

  async branchSession(idOrPath) {
    const sourceRuntime = this.findRuntime(idOrPath);
    if (sourceRuntime?.session?.isStreaming || sourceRuntime?.runInProgress) {
      throw new Error('Cancel the running session before branching it.');
    }

    const info = sourceRuntime ? this.runtimeInfo(sourceRuntime) : await this.getSessionInfo(idOrPath);
    if (!info) throw new Error('Session not found.');

    const sdk = await this.sdk();
    await fs.mkdir(this.sessionDir, { recursive: true });

    const sourcePath = sourceRuntime?.sessionFile || info.path || '';
    const sourceManager = sourcePath && fssync.existsSync(sourcePath)
      ? sdk.SessionManager.open(sourcePath, this.sessionDir)
      : sourceRuntime?.session?.sessionManager;

    if (!sourceManager) throw new Error('Session is not available for branching yet.');

    const leafId = typeof sourceManager.getLeafId === 'function' ? sourceManager.getLeafId() : null;
    if (!leafId) throw new Error('Cannot branch an empty session.');

    let branchedManager;
    if (sourcePath && fssync.existsSync(sourcePath)) {
      sourceManager.createBranchedSession(leafId);
      branchedManager = sourceManager;
    } else {
      const branchFile = await this.writeBranchedSessionFile(sourceManager, leafId, sourcePath || undefined);
      branchedManager = sdk.SessionManager.open(branchFile, this.sessionDir);
    }

    this.tryNameBranchedSession(branchedManager, info.name || firstUserMessageTitle(branchedManager.buildSessionContext().messages) || info.firstMessage || 'New chat');

    const summary = await this.activatePiSessionManager(branchedManager, {
      reason: 'fork',
      select: true,
      previousSessionFile: sourcePath || sourceRuntime?.sessionFile || info.path
    });
    this.emitSessionsChanged();
    return summary;
  }

  async writeBranchedSessionFile(sourceManager, leafId, parentSession) {
    const branch = typeof sourceManager.getBranch === 'function' ? sourceManager.getBranch(leafId) : [];
    if (!branch.length) throw new Error(`Entry ${leafId} not found`);

    const newSessionId = randomUUID();
    const timestamp = new Date().toISOString();
    const fileTimestamp = timestamp.replace(/[:.]/g, '-');
    const newSessionFile = path.join(this.sessionDir, `${fileTimestamp}_${newSessionId}.jsonl`);
    const cwd = sourceManager.getCwd?.() || this.getDefaultWorkspaceRoot() || process.cwd();
    const header = {
      type: 'session',
      version: 3,
      id: newSessionId,
      timestamp,
      cwd,
      parentSession
    };

    const entries = [];
    let parentId = null;
    for (const entry of branch) {
      if (!entry || entry.type === 'label') continue;
      const next = { ...entry, parentId };
      entries.push(next);
      parentId = next.id;
    }

    await fs.writeFile(newSessionFile, [header, ...entries].map((entry) => JSON.stringify(entry)).join('\n') + '\n', 'utf8');
    return newSessionFile;
  }

  tryNameBranchedSession(piSessionManager, title) {
    if (typeof piSessionManager?.appendSessionInfo !== 'function') return;
    const name = makeBranchSessionName(title);
    if (!name) return;
    try {
      piSessionManager.appendSessionInfo(name);
    } catch (error) {
      this.log('warn', 'pi:session:branch-name-failed', { error: error?.message || String(error) });
    }
  }

  async listSessions() {
    const sdk = await this.sdk();
    await fs.mkdir(this.sessionDir, { recursive: true });
    let sessions = [];
    try {
      sessions = await sdk.SessionManager.listAll(this.sessionDir);
    } catch (error) {
      this.log('warn', 'pi:sessions:list-failed', { error: error?.message || String(error) });
      sessions = [];
    }

    sessions.sort((a, b) => new Date(b.modified).getTime() - new Date(a.modified).getTime());
    this.sessionIndex = new Map(sessions.map((info) => [info.id, info]));

    const summaries = sessions.map((info) => this.sessionInfoToSummary(info));
    for (const runtime of this.runtimes.values()) {
      if (!summaries.some((session) => session.id === runtime.id)) summaries.unshift(this.runtimeSummary(runtime));
    }
    return summaries;
  }

  async getSession(id) {
    const runtime = this.findRuntime(id);
    if (runtime) return this.runtimeSummary(runtime);
    const info = await this.getSessionInfo(id);
    return info ? this.sessionInfoToSummary(info) : null;
  }

  async listSkillSuggestions(id, query = '') {
    const active = await this.requireActive(id);
    const needle = normalizeSkillQuery(query);
    const skillsResult = active.session.resourceLoader?.getSkills?.();
    const skills = Array.isArray(skillsResult?.skills) ? skillsResult.skills : [];
    return skills
      .map((skill) => this.skillToSummary(skill))
      .filter((skill) => matchesSkillQuery(skill, needle))
      .sort((a, b) => skillSortScore(a, needle) - skillSortScore(b, needle) || a.name.localeCompare(b.name))
      .slice(0, 50);
  }

  async listSkills(id) {
    const active = await this.requireActive(id);
    const settings = this.getSettings() || {};
    const loader = active.session.resourceLoader;
    const loadedResult = loader?.getSkills?.() || { skills: [], diagnostics: [] };
    const skillPaths = Array.isArray(loader?.lastSkillPaths) ? loader.lastSkillPaths : [];
    let result = loadedResult;

    try {
      const sdk = await this.sdk();
      if (typeof sdk.loadSkills === 'function' && skillPaths.length > 0) {
        result = sdk.loadSkills({
          cwd: active.cwd,
          agentDir: this.agentDir,
          skillPaths,
          includeDefaults: false
        });
      }
    } catch (error) {
      this.log('warn', 'skills:list-failed', { error: error?.message || String(error) });
    }

    const loadedByPath = new Map((loadedResult.skills || []).map((skill) => [skill.filePath, skill]));
    const loadedByName = new Map((loadedResult.skills || []).map((skill) => [skill.name, skill]));
    const skills = (result.skills || [])
      .map((skill) => this.skillToSummary(loadedByPath.get(skill.filePath) || loadedByName.get(skill.name) || skill, settings))
      .sort((a, b) => a.name.localeCompare(b.name));
    const skillDirs = getSkillDirectorySummaries(settings, active.cwd, this.agentDir, skillPaths);
    const diagnostics = mergeSkillDiagnostics(
      result.diagnostics || loadedResult.diagnostics || [],
      collectSkillFrontmatterDiagnostics(skillDirs.map((entry) => entry.path), active.cwd)
    );

    return {
      skills,
      diagnostics,
      extraDirs: getExtraSkillDirs(settings),
      skillDirs
    };
  }

  skillToSummary(skill, settings = this.getSettings() || {}) {
    const sourceInfo = skill.sourceInfo || {};
    const usage = this.loadSkillUsage()[skill.name || ''];
    return {
      name: skill.name || 'skill',
      description: skill.description || '',
      location: skill.filePath || skill.location || '',
      source: sourceInfo.scope || sourceInfo.origin || sourceInfo.source || sourceInfo.type || 'skill',
      enabled: isSkillEnabled(skill, settings),
      disableModelInvocation: !!skill.disableModelInvocation,
      ...(usage && Number(usage.count) > 0 ? { usageCount: Number(usage.count) || 0, lastUsedAt: usage.lastUsedAt || '' } : {})
    };
  }

  async getPayload(id) {
    const active = await this.ensureRuntime(id, { select: true });

    return {
      session: this.runtimeSummary(active),
      messages: this.getRendererMessages(active),
      queues: this.queueSnapshot(active),
      busy: !!(active?.session?.isStreaming || active?.runInProgress),
      partialAssistantText: active?.currentAssistantText || '',
      partialAssistantThinkingText: active?.currentAssistantThinkingText || ''
    };
  }

  async updateSessionWorkspace(id, workspaceRoot) {
    const runtime = this.findRuntime(id || this.active?.id);
    if (runtime?.session?.isStreaming || runtime?.runInProgress) {
      throw new Error('Cancel the running session before changing folders.');
    }

    return this.createSession({ workspaceRoot, thinkingLevel: this.getSettings()?.thinkingLevel });
  }

  async run(id, text, options = {}) {
    // Internal (subagent) runs must not steal the active-session selection
    // from the parent the user is watching.
    const active = await this.requireActive(id, { select: options.internal !== true });
    if (active.session.isStreaming || active.runInProgress) {
      if (isStopCommandText(text)) {
        await this.cancel(id);
        return { content: 'Cancelled.', cancelled: true };
      }
      throw new Error('Agent is already running. Use steer or follow-up while it works.');
    }

    if (!options.internal && !this.canStartRun(active.id)) {
      const concurrency = this.getConcurrencyState();
      throw new Error(`Max concurrent sessions reached (${concurrency.runningCount}/${concurrency.maxConcurrency}). Terminate a running session from Session Management, or wait for one to finish.`);
    }

    // Composer image attachments: vision models see them inline; text-only
    // models get the file saved into the workspace instead.
    const imagePrep = await this.preparePromptImages(options.images, active);

    active.runInProgress = true;
    active.initialPromptText = '';
    active.initialUserSeen = false;
    this.emitSessionsChanged();

    try {
      const localCommand = await this.tryRunLocalCommand(active, text);
      if (localCommand) return localCommand;

      // User-defined /commands from the home base expand into full prompts.
      const customExpanded = await this.expandCustomCommand(String(text || ''));
      const promptSource = customExpanded || String(text || '');

      active.initialPromptText = String(text || '').trim();
      active.initialUserSeen = false;
      active.currentAssistantText = '';
      active.currentAssistantThinkingText = '';
      active.lastAssistantText = '';
      active.seenSkillKeys = new Set();
      active.suppressedUserTexts = new Set();
      active.cancelRequested = false;
      active.emptyResponseRetried = false;
      active.currentRunCheckpointId = null;
      active.editReviewAcceptAll = false;
      active.changeRunId = `run-${randomUUID()}`;
      this.changesets.beginRun(active.changeRunId, shortStatusValue(active.initialPromptText, 80) || 'Agent run');
      active.toolCalls.clear();
      active.cancelledToolCallIds.clear();
      active.failedToolCallIds.clear();
      assertToolSettingsCompatibleWithSession(active);

      this.emit({ type: 'status', message: `Thinking (${displayPiThinkingLevel(active.session.thinkingLevel)})…`, sessionId: active.id });

      let promptText = customExpanded
        ? customExpanded
        : await this.expandPromptMentions(active, active.initialPromptText);
      if (imagePrep.notes.length > 0) {
        promptText = `${promptText}\n\n${imagePrep.notes.join('\n')}`;
      }
      // Agent/Plan modes prepend their operating contract to the prompt.
      active.agentMode = ['agent', 'plan'].includes(options.mode) ? options.mode : 'chat';
      const modePrompt = this.MODE_PROMPTS[active.agentMode];
      if (modePrompt) {
        promptText = `${modePrompt}\n\n=== USER REQUEST ===\n${promptText}`;
      }
      if (promptText !== active.initialPromptText) active.suppressedUserTexts.add(promptText);
      await active.session.prompt(promptText, {
        source: 'interactive',
        ...(imagePrep.parts.length > 0 ? { images: imagePrep.parts } : {})
      });
      let content = getActiveLastAssistantText(active);

      if (shouldRetryEmptyResponse(active, content)) {
        active.emptyResponseRetried = true;
        active.suppressedUserTexts.add(EMPTY_RESPONSE_RETRY_PROMPT);
        this.log('warn', 'pi:empty-response-retry', { sessionId: active.id, model: this.getSettings()?.model || '' });
        this.emit({ type: 'status', message: 'No visible answer — asking once more…', sessionId: active.id });
        await active.session.prompt(EMPTY_RESPONSE_RETRY_PROMPT, {
          expandPromptTemplates: false,
          source: 'extension'
        });
        content = getActiveLastAssistantText(active);
      }

      return { content };
    } catch (error) {
      if (isCannotContinueFromAssistantError(error)) {
        this.log('error', 'pi:cannot-continue-from-assistant', this.continuationDiagnostics(active, error));
      }
      if (!active.cancelRequested && !isCancellationError(error)) {
        const message = cleanErrorMessage(error);
        this.setRuntimeStatus(active, 'error', message);
        this.emitPendingToolFailures(active, message);
        this.emit({ type: 'run:error', message, sessionId: active.id });
        this.emitMetricsChanged(active);
        this.emitSessionsChanged();
      }
      throw error;
    } finally {
      active.runInProgress = false;
      active.initialPromptText = '';
      active.initialUserSeen = false;
      this.emitSessionsChanged();
      // Smart context + usage insights feed on real per-turn totals.
      try {
        const stats = active.session?.getSessionStats?.();
        const turnTotal = Number(stats?.tokens?.total) || 0;
        if (turnTotal > 0) {
          this.recentTurnTokens.push(turnTotal);
          if (this.recentTurnTokens.length > 20) this.recentTurnTokens.shift();
          this.recordUsageHour(turnTotal);
        }
      } catch {}
      this.checkpoints.pruneSession(active.id).catch((error) => {
        this.log('warn', 'checkpoints:prune-failed', { sessionId: active.id, error: error?.message || String(error) });
      });
    }
  }

  async tryRunLocalCommand(active, text) {
    const input = String(text || '').trim();
    let content = '';

    if (input.startsWith('!')) {
      const excludeFromContext = input.startsWith('!!');
      const command = input.slice(excludeFromContext ? 2 : 1).trim();
      if (!command) return null;

      const approval = await this.ensureCommandApproved(active, command, 'local ! command');
      if (!approval.approved) {
        content = formatGuardrailBlockedMessage(command, approval.decision);
        active.lastAssistantText = content;
        this.emit({ type: 'assistant:content', content, sessionId: active.id });
        this.emit({ type: 'status', message: 'Command blocked by AI Guardrails', sessionId: active.id });
        return { content, blocked: true };
      }

      let streamed = '';
      this.emit({ type: 'status', message: 'Running command…', sessionId: active.id });
      const result = await active.session.executeBash(command, (chunk) => {
        streamed += chunk;
        this.emit({ type: 'assistant:content', content: streamed, sessionId: active.id });
      }, { excludeFromContext });
      content = [
        `Command: ${command}`,
        `Exit code: ${result.exitCode ?? 'cancelled'}`,
        result.truncated && result.fullOutputPath ? `Full output: ${result.fullOutputPath}` : '',
        '',
        result.output || '(no output)'
      ].filter(Boolean).join('\n');
      active.lastAssistantText = content;
      this.emit({ type: 'assistant:content', content, sessionId: active.id });
      this.emit({ type: 'status', message: 'Done', sessionId: active.id });
      return { content };
    }

    if (!input.startsWith('/')) return null;

    const [command, ...rest] = input.slice(1).split(/\s+/);
    const args = rest.join(' ').trim();

    if (command === 'goal-set') {
      await active.session.prompt(`/goals-set${args ? ` ${args}` : ''}`, { source: 'interactive' });
      content = 'Goal set. Auto-continue is on.';
    } else if (command === 'compact') {
      this.emit({ type: 'status', message: 'Compacting context…', sessionId: active.id });
      await active.session.compact(args || undefined);
      content = 'Context compacted.';
    } else if (command === 'session') {
      const stats = active.session.getSessionStats();
      content = [
        `Session: ${stats.sessionId}`,
        stats.sessionFile ? `File: ${stats.sessionFile}` : '',
        `Messages: ${stats.totalMessages} (${stats.userMessages} user, ${stats.assistantMessages} assistant, ${stats.toolCalls} tool calls, ${stats.toolResults} tool results)`,
        ...formatSessionMetrics(this.runtimeMetrics(active))
      ].filter(Boolean).join('\n');
    } else if (command === 'tools') {
      content = active.session.getActiveToolNames().join(', ');
    } else {
      return null;
    }

    active.lastAssistantText = content;
    this.emit({ type: 'assistant:content', content, sessionId: active.id });
    this.emit({ type: 'status', message: 'Done', sessionId: active.id });
    return { content };
  }

  async ensureCommandApproved(active, command, source) {
    const decision = shouldAskCommandApproval(command, this.getSettings() || {}, {
      cwd: active?.cwd || this.getDefaultWorkspaceRoot() || process.cwd()
    });

    if (!decision.requiresApproval) return { approved: true, decision };

    const sessionId = active?.id || this.active?.id || '';
    this.log('warn', 'guardrails:command-needs-approval', {
      sessionId,
      source,
      rule: decision.rule,
      reason: decision.reason,
      command
    });
    this.emit({ type: 'status', message: 'Waiting for AI Guardrails approval…', sessionId });

    let approved = false;
    try {
      approved = await this.requestCommandApproval({
        command,
        reason: decision.reason,
        rule: decision.rule,
        source,
        cwd: active?.cwd || this.getDefaultWorkspaceRoot() || process.cwd(),
        sessionId
      });
    } catch (error) {
      this.log('error', 'guardrails:approval-failed', { error: error?.message || String(error), sessionId, source });
      approved = false;
    }

    this.emit({
      type: 'status',
      message: approved ? 'Command approved' : 'Command blocked by AI Guardrails',
      sessionId
    });
    return { approved, decision };
  }

  async queueSteer(id, text) {
    const active = await this.requireActive(id);
    await active.session.steer(String(text || '').trim());
    return this.queueSnapshot(active);
  }

  async queueFollowUp(id, text) {
    const active = await this.requireActive(id);
    await active.session.followUp(String(text || '').trim());
    return this.queueSnapshot(active);
  }

  async updateSessionThinkingLevel(id, thinkingLevel) {
    const active = await this.requireActive(id);
    const compatibilityPreset = normalizeCompatibilityPreset(this.getSettings()?.compatibilityPreset);
    active.session.setThinkingLevel(
      compatibilityPreset === 'local-basic'
        ? 'off'
        : toPiThinkingLevel(thinkingLevel, this.getSettings()?.thinkingLevel)
    );
    this.emitSessionsChanged();
    return this.runtimeSummary(active);
  }

  async cancel(id) {
    const active = await this.requireActive(id, { select: false });
    active.cancelRequested = true;
    const queued = active.session.clearQueue();
    this.rejectPendingEditReviews(active.id, 'cancelled');
    this.rejectPendingPlanApprovals(active.id, 'revise');
    this.emitPendingToolCancellations(active);
    this.setRuntimeStatus(active, 'cancelling', 'Cancelling…');
    this.emit({ type: 'status', message: 'Cancelled', sessionId: active.id });
    this.emitMetricsChanged(active);
    await active.session.abort();
    this.emitPendingToolCancellations(active);
    active.runInProgress = false;
    this.setRuntimeStatus(active, 'cancelled', 'Cancelled');
    this.emitMetricsChanged(active);
    this.emitSessionsChanged();
    return { ok: true, status: 'cancelled', busy: !!(active.session.isStreaming || active.runInProgress), queued };
  }

  emitPendingToolCancellations(active) {
    if (!active?.toolCalls?.size) return;
    if (!active.cancelledToolCallIds) active.cancelledToolCallIds = new Set();

    for (const [toolCallId, toolCall] of active.toolCalls.entries()) {
      active.cancelledToolCallIds.add(toolCallId);
      active.toolCalls.delete(toolCallId);
      this.emit({
        type: 'tool:cancelled',
        id: toolCallId,
        name: toolCall.name,
        args: toolCall.args || {},
        result: { ok: false, status: 'cancelled', summary: 'Cancelled' },
        sessionId: active.id
      });
    }
  }

  emitPendingToolFailures(active, message = 'Failed') {
    if (!active?.toolCalls?.size) return;
    if (!active.failedToolCallIds) active.failedToolCallIds = new Set();

    for (const [toolCallId, toolCall] of active.toolCalls.entries()) {
      active.failedToolCallIds.add(toolCallId);
      active.toolCalls.delete(toolCallId);
      this.emit({
        type: 'tool:result',
        id: toolCallId,
        name: toolCall.name,
        args: toolCall.args || {},
        result: { ok: false, summary: 'Failed', preview: String(message || 'Failed') },
        sessionId: active.id
      });
    }
  }

  async reset(id) {
    const active = await this.requireActive(id);
    if (active.session.isStreaming || active.runInProgress) await active.session.abort();
    return this.createSession({ workspaceRoot: active.cwd, thinkingLevel: active.session.thinkingLevel });
  }

  async reloadActive() {
    if (!this.active?.sessionFile) return this.activeSummary();
    if (this.hasBusySessions()) throw new Error('Cancel running sessions before changing model settings.');

    const sdk = await this.sdk();
    const previousId = this.active.id;
    const previousSessionFile = this.active.sessionFile;
    for (const runtime of [...this.runtimes.values()]) this.disposeRuntime(runtime);
    this.closeBrowserTabs();
    const piSessionManager = sdk.SessionManager.open(previousSessionFile, this.sessionDir);
    const summary = await this.activatePiSessionManager(piSessionManager, { reason: 'resume', select: true });
    if (summary?.id !== previousId) this.log('warn', 'pi:session:reload-id-changed', { previousId, nextId: summary?.id });
    return summary;
  }

  async deleteSession(id) {
    const info = await this.getSessionInfo(id);
    if (!info) return { ok: false };

    const runtime = this.findRuntime(info.id);
    if (runtime) {
      // Same cancellation path as chat:cancel, so a running session can be removed directly.
      if (runtime.session.isStreaming || runtime.runInProgress) await this.cancel(info.id);
      this.disposeRuntime(runtime);
    }

    // getSessionInfo also resolves raw file paths, so never unlink outside sessionDir.
    const sessionFile = path.resolve(String(info.path || ''));
    const storageRoot = path.resolve(this.sessionDir);
    if (!sessionFile.startsWith(`${storageRoot}${path.sep}`)) {
      throw new Error('Refusing to delete a file outside the sessions storage.');
    }

    await fs.unlink(sessionFile).catch((error) => {
      if (error?.code !== 'ENOENT') throw error;
    });
    this.sessionIndex.delete(info.id);
    this.emitSessionsChanged();
    return { ok: true };
  }

  async getSessionWorkspace(id) {
    const runtime = this.findRuntime(id || this.active?.id);
    if (runtime) return runtime.cwd;
    const info = await this.getSessionInfo(id);
    return info?.cwd || this.getDefaultWorkspaceRoot() || '';
  }

  async activatePiSessionManager(piSessionManager, { reason = 'startup', thinkingLevel, select = true, previousSessionFile: explicitPreviousSessionFile, isSubagent = false } = {}) {
    const existing = this.findRuntime(typeof piSessionManager.getSessionId === 'function' ? piSessionManager.getSessionId() : '');
    if (existing) {
      if (select) this.setSelectedRuntime(existing);
      return this.runtimeSummary(existing);
    }

    const previousSessionFile = explicitPreviousSessionFile || this.active?.sessionFile;
    const runtimeRef = { current: null };

    const cwd = piSessionManager.getCwd() || this.getDefaultWorkspaceRoot() || process.cwd();
    const { session } = await this.createAgentSessionForManager(piSessionManager, {
      cwd,
      reason,
      previousSessionFile,
      thinkingLevel,
      runtimeRef,
      isSubagent
    });

    const active = {
      session,
      id: session.sessionId,
      cwd,
      sessionFile: session.sessionFile,
      isSubagent,
      parentSessionId: '',
      activeSubagents: 0,
      unsubscribe: null,
      currentAssistantText: '',
      currentAssistantThinkingText: '',
      lastAssistantText: session.getLastAssistantText?.() || '',
      initialPromptText: '',
      initialUserSeen: false,
      toolCalls: new Map(),
      composingToolSummaries: new Map(),
      cancelledToolCallIds: new Set(),
      failedToolCallIds: new Set(),
      seenSkillKeys: new Set(),
      suppressedUserTexts: new Set(),
      cancelRequested: false,
      emptyResponseRetried: false,
      runInProgress: false,
      statusState: 'idle',
      statusMessage: 'Ready',
      statusUpdatedAt: new Date().toISOString()
    };

    runtimeRef.current = active;
    active.unsubscribe = session.subscribe((event) => this.handlePiEvent(event, active));
    this.runtimes.set(active.id, active);
    if (select) this.setSelectedRuntime(active);

    await session.bindExtensions({
      onError: (error) => {
        this.log('error', 'pi:extension:error', error);
        this.emit({ type: 'status', message: `Extension error: ${error?.error || 'unknown'}`, sessionId: active.id });
      }
    });

    if (thinkingLevel) {
      const compatibilityPreset = normalizeCompatibilityPreset(this.getSettings()?.compatibilityPreset);
      session.setThinkingLevel(compatibilityPreset === 'local-basic' ? 'off' : toPiThinkingLevel(thinkingLevel));
    }

    this.log('info', select ? 'pi:session:selected' : 'pi:session:loaded', { sessionId: active.id, sessionFile: active.sessionFile, cwd });
    this.emitSessionsChanged();
    return this.runtimeSummary(active);
  }

  async createAgentSessionForManager(piSessionManager, { cwd, reason, previousSessionFile, thinkingLevel, runtimeRef, isSubagent = false }) {
    const sdk = await this.sdk();
    const settings = this.getSettings() || {};
    const apiBaseUrl = String(settings.apiBaseUrl || DEFAULT_BASE_URL).trim() || DEFAULT_BASE_URL;
    const apiKey = String(settings.apiKey || '').trim();
    const modelId = normalizeModelId(settings.model, DEFAULT_MODEL);
    const compatibilityPreset = normalizeCompatibilityPreset(settings.compatibilityPreset);
    const compaction = normalizeCompactionSettings(settings.compaction);
    const piThinkingLevel = compatibilityPreset === 'local-basic'
      ? 'off'
      : toPiThinkingLevel(thinkingLevel, settings.thinkingLevel);

    const authStorage = sdk.AuthStorage.inMemory();
    if (apiKey) authStorage.setRuntimeApiKey(PI_PROVIDER, apiKey);

    const modelRegistry = sdk.ModelRegistry.inMemory(authStorage);
    modelRegistry.registerProvider(PI_PROVIDER, {
      name: 'YOLO OpenAI Compatible',
      baseUrl: apiBaseUrl,
      apiKey: apiKey || '$OPENAI_API_KEY',
      authHeader: true,
      api: 'openai-completions',
      models: [makeProviderModel(modelId, compatibilityPreset, settings.contextManagement)]
    });

    const model = modelRegistry.find(PI_PROVIDER, modelId);
    if (!model) throw new Error(`Model not available: ${modelId}`);

    const settingsManager = sdk.SettingsManager.create(cwd, this.agentDir);
    settingsManager.applyOverrides({
      defaultProvider: PI_PROVIDER,
      defaultModel: modelId,
      defaultThinkingLevel: piThinkingLevel,
      sessionDir: this.sessionDir,
      steeringMode: 'one-at-a-time',
      followUpMode: 'one-at-a-time',
      compaction: this.applySmartReserve(compaction, modelId),
      retry: {
        enabled: true,
        maxRetries: 4,
        baseDelayMs: 750,
        provider: {
          maxRetries: 0,
          maxRetryDelayMs: 10_000,
          timeoutMs: 120_000
        }
      },
      enableSkillCommands: true
    });

    const resourceLoader = new sdk.DefaultResourceLoader({
      cwd,
      agentDir: this.agentDir,
      settingsManager,
      additionalSkillPaths: getExtraSkillDirs(settings),
      additionalExtensionPaths: getBundledPiPackagePaths(),
      skillsOverride: (result) => filterSkillsForSettings(result, settings),
      agentsFilesOverride: (base) => this.appendSoulContext(base, cwd),
      appendSystemPromptOverride: (base) => [
        ...base,
        buildYoloDesktopSystemPrompt(settings, cwd, this.agentDir)
      ]
    });
    await resourceLoader.reload();

    const customTools = (await this.createCustomTools(cwd, settingsManager, runtimeRef, { isSubagent }))
      .filter((tool) => isAgentToolEnabled(tool?.name, settings));
    // The `tools` allow-list gates the registry, so enabled MCP tools must be
    // added by name (same treatment the goal extension's tools get).
    const mcpToolNames = customTools
      .map((tool) => String(tool?.name || ''))
      .filter((name) => name.startsWith('mcp__'));
    const toolNames = [...new Set([...allowedToolNamesForSettings(settings), ...mcpToolNames])];
    return sdk.createAgentSession({
      cwd,
      agentDir: this.agentDir,
      authStorage,
      modelRegistry,
      model,
      thinkingLevel: piThinkingLevel,
      settingsManager,
      resourceLoader,
      sessionManager: piSessionManager,
      tools: toolNames,
      customTools,
      sessionStartEvent: {
        type: 'session_start',
        reason: toPiSessionStartReason(reason),
        previousSessionFile
      }
    });
  }

  // ---- Smart context management ----
  // The configured reserve is a floor; when recent turns are heavy, the
  // effective reserve grows (avg of the last 5 turns × 2) so compaction
  // fires early enough that a big turn never gets clipped.
  applySmartReserve(compaction, modelId) {
    if (normalizeSmartContext(this.getSettings()?.smartContext) === false) return compaction;
    if (this.recentTurnTokens.length === 0) return compaction;

    const overrides = normalizeContextManagement(this.getSettings()?.contextManagement || {});
    const window = overrides.preset === 'custom' && overrides.contextWindow
      ? overrides.contextWindow
      : (contextWindowForPreset(overrides.preset) || resolveModelCapabilities(modelId).contextWindow);

    const avg = this.recentTurnTokens.slice(-5).reduce((sum, value) => sum + value, 0) / this.recentTurnTokens.length;
    const smartReserve = Math.ceil((avg * 2) / 1000) * 1000;
    const capped = Math.min(Math.floor(window * 0.6), Math.max(compaction.reserveTokens, smartReserve));
    if (capped <= compaction.reserveTokens) return compaction;

    this.log('info', 'context:smart-reserve', {
      configured: compaction.reserveTokens,
      effective: capped,
      avgTurn: Math.round(avg),
      turns: this.recentTurnTokens.length
    });
    return { ...compaction, reserveTokens: capped };
  }

  // ---- Peak usage hours ----
  // Lightweight local telemetry: tokens + runs bucketed by local hour, so
  // the Settings pane can show when this machine actually uses the agent.
  loadUsageHours() {
    if (this.usageHoursCache) return this.usageHoursCache;
    try {
      const parsed = JSON.parse(fssync.readFileSync(this.usageHoursPath, 'utf8'));
      this.usageHoursCache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      this.usageHoursCache = {};
    }
    return this.usageHoursCache;
  }

  recordUsageHour(tokens) {
    try {
      const total = Number(tokens) || 0;
      if (total <= 0) return;
      const hours = this.loadUsageHours();
      const hour = new Date().getHours();
      const entry = hours[hour] || { runs: 0, tokens: 0 };
      entry.runs += 1;
      entry.tokens += total;
      hours[hour] = entry;
      this.usageHoursCache = hours;
      fs.writeFile(this.usageHoursPath, JSON.stringify(hours, null, 2), 'utf8').catch(() => {});
    } catch (error) {
      this.log('warn', 'usage-hours:record-failed', { error: error?.message || String(error) });
    }
  }

  getUsageInsights() {
    const hours = this.loadUsageHours();
    const histogram = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      runs: Number(hours[hour]?.runs) || 0,
      tokens: Number(hours[hour]?.tokens) || 0
    }));
    const active = histogram.filter((bucket) => bucket.runs > 0);
    const peaks = [...active].sort((a, b) => b.tokens - a.tokens).slice(0, 3);
    const totalTokens = active.reduce((sum, bucket) => sum + bucket.tokens, 0);
    const totalRuns = active.reduce((sum, bucket) => sum + bucket.runs, 0);
    return {
      histogram,
      totalTokens,
      totalRuns,
      peakHours: peaks.map((bucket) => ({ hour: bucket.hour, tokens: bucket.tokens, runs: bucket.runs }))
    };
  }

  appendSoulContext(base, cwd) {
    const agentsFiles = [...(base?.agentsFiles || [])];
    const candidates = [
      path.join(this.agentDir, 'SOUL.md'),
      cwd ? path.join(cwd, 'SOUL.md') : ''
    ].filter(Boolean);

    for (const filePath of candidates) {
      try {
        if (!fssync.existsSync(filePath)) continue;
        const content = fssync.readFileSync(filePath, 'utf8');
        if (!content.trim()) continue;
        agentsFiles.push({ path: filePath, content: `# SOUL.md\n\n${content}` });
      } catch (error) {
        this.log('warn', 'pi:soul:read-failed', { path: filePath, error: error?.message || String(error) });
      }
    }

    return { agentsFiles };
  }

  async createCustomTools(cwd, settingsManager, runtimeRef, options = {}) {
    return this.buildCustomTools(cwd, settingsManager, runtimeRef, options);
  }

  async createGuardedBashTool(cwd, settingsManager, runtimeRef) {
    const sdk = await this.sdk();
    const base = sdk.createBashToolDefinition(cwd, {
      commandPrefix: settingsManager?.getShellCommandPrefix?.(),
      shellPath: settingsManager?.getShellPath?.()
    });
    const execute = base.execute.bind(base);

    return {
      ...base,
      description: `${base.description} Use bash for inspection and running checks only; do not create, delete, rename, copy, or modify files through shell. Use write or edit for file changes. YOLO Auto may ask for user approval before extremely dangerous commands unless AI Guardrails are in YOLO mode.`,
      promptGuidelines: [
        ...(Array.isArray(base.promptGuidelines) ? base.promptGuidelines : []),
        'Use bash only for read-only inspection and running checks/tests; do not create, delete, rename, copy, or edit files through shell commands.',
        'For file changes, call write or edit. Shell file mutations via redirection/heredocs, tee, cp/mv/touch/mkdir/rm, sed -i, node/python one-liners, PowerShell content commands, git apply/checkout/reset, package installs, downloads-to-file, or archive extraction are blocked.',
        'Extremely dangerous shell commands may require user approval from YOLO Auto before execution.'
      ],
      execute: async (toolCallId, params, signal, onUpdate, ctx) => {
        const command = String(params?.command || '').trim();
        const active = runtimeRef?.current || this.active;
        const writeDecision = shouldBlockShellWriteCommand(command, this.getSettings() || {}, {
          cwd: active?.cwd || this.getDefaultWorkspaceRoot() || process.cwd()
        });
        if (writeDecision.blocked) {
          const sessionId = active?.id || this.active?.id || '';
          this.log('warn', 'guardrails:shell-write-blocked', {
            sessionId,
            source: 'AI bash tool',
            rule: writeDecision.rule,
            reason: writeDecision.reason,
            command
          });
          this.emit({ type: 'status', message: 'Command blocked: use write/edit for file changes', sessionId });
          throw new Error(formatShellWriteBlockedMessage(command, writeDecision));
        }
        const approval = await this.ensureCommandApproved(active, command, 'AI bash tool');
        if (!approval.approved) {
          throw new Error(formatGuardrailBlockedMessage(command, approval.decision));
        }
        return execute(toolCallId, params, signal, onUpdate, ctx);
      }
    };
  }

  // write/edit wrappers that snapshot the pre-edit file (checkpoint) and
  // attach a structured diff to the tool result so the renderer can show a
  // real diff card with revert controls. In "review" mode each change pauses
  // the run until the user accepts it in the chat.
  async createTrackedWriteTool(cwd, runtimeRef) {
    const sdk = await this.sdk();
    const base = sdk.createWriteToolDefinition(cwd);
    const execute = base.execute.bind(base);
    const self = this;

    return {
      ...base,
      execute: async (toolCallId, params, signal, onUpdate, ctx) => {
        const active = runtimeRef?.current || self.active;
        await self.gateEditReview(active, toolCallId, 'write', params);
        const tracking = await self.beginFileEdit(active, params?.path);
        const result = await execute(toolCallId, params, signal, onUpdate, ctx);
        return self.finishFileEdit(active, tracking, result);
      }
    };
  }

  async createTrackedEditTool(cwd, runtimeRef) {
    const sdk = await this.sdk();
    const base = sdk.createEditToolDefinition(cwd);
    const execute = base.execute.bind(base);
    const self = this;

    return {
      ...base,
      execute: async (toolCallId, params, signal, onUpdate, ctx) => {
        const active = runtimeRef?.current || self.active;
        await self.gateEditReview(active, toolCallId, 'edit', params);
        const tracking = await self.beginFileEdit(active, params?.path);
        const result = await execute(toolCallId, params, signal, onUpdate, ctx);
        return self.finishFileEdit(active, tracking, result);
      }
    };
  }

  // Reads the pre-change file state without touching checkpoints yet — the
  // review gate needs it to preview the diff before anything is applied.
  async captureFileState(active, rawPath) {
    const cwd = active?.cwd || this.getDefaultWorkspaceRoot() || process.cwd();
    const absPath = path.resolve(cwd, String(rawPath || '').trim());

    let before = null;
    let existed = false;
    try {
      before = await fs.readFile(absPath);
      existed = true;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    return { absPath, before, existed, cwd };
  }

  // Returns when the edit may proceed. Throws when the user rejected it (or
  // the run was cancelled) so the model sees the refusal as a tool error.
  async gateEditReview(active, toolCallId, toolName, params) {
    if (normalizeEditReviewMode(this.getSettings()?.editReview) !== 'review') return;
    if (active?.editReviewAcceptAll) return;
    if (!active) return;

    const pre = await this.captureFileState(active, params?.path);
    const preview = this.buildEditPreview(toolName, params, pre);
    const reviewId = randomUUID();
    const fileChange = {
      path: relativeDisplayPath(pre.absPath, pre.cwd),
      absolutePath: pre.absPath,
      created: !pre.existed,
      added: preview.change.added,
      removed: preview.change.removed,
      hunks: preview.change.hunks,
      truncated: preview.change.truncated,
      binary: preview.change.binary,
      checkpointId: null,
      ...(preview.note ? { note: preview.note } : {})
    };

    const message = `Waiting for edit review — ${fileChange.path}`;
    this.setRuntimeStatus(active, 'running', message);
    this.emit({ type: 'status', message: `${message}. Accept it in the chat to continue.`, sessionId: active.id });
    this.emit({
      type: 'edit:review-request',
      id: reviewId,
      toolCallId: String(toolCallId || ''),
      toolName,
      fileChange,
      sessionId: active.id
    });
    this.log('info', 'edit-review:requested', { sessionId: active.id, reviewId, tool: toolName, path: fileChange.path });

    const decision = await new Promise((resolve) => {
      this.pendingEditReviews.set(reviewId, { resolve, active, toolCallId: String(toolCallId || '') });
    });

    this.emit({ type: 'edit:review-settled', id: reviewId, decision, sessionId: active.id });
    active.lastEditReviewDecision = decision;
    if (decision !== 'accept') {
      const message = decision === 'cancelled'
        ? 'Edit review cancelled — the run was stopped before this change was applied.'
        : 'The user rejected this edit. Do not retry the same change; ask how to proceed or adjust the approach.';
      this.log('info', 'edit-review:rejected', { sessionId: active.id, reviewId, cancelled: decision === 'cancelled' });
      throw new Error(message);
    }
    this.log('info', 'edit-review:accepted', { sessionId: active.id, reviewId });
  }

  buildEditPreview(toolName, params, pre) {
    if (looksBinary(pre.before)) {
      return { change: { binary: true, hunks: [], truncated: false, added: null, removed: null }, note: 'Binary file — contents not shown.' };
    }
    const beforeText = pre.existed ? pre.before.toString('utf8') : null;

    if (toolName === 'write') {
      const change = computeFileChange(beforeText, String(params?.content ?? ''), { cap: { maxLines: 200, maxLineChars: 500 } });
      return { change };
    }

    const applied = applyExactEdits(beforeText ?? '', Array.isArray(params?.edits) ? params.edits : []);
    const change = computeFileChange(beforeText, applied.text, { cap: { maxLines: 200, maxLineChars: 500 } });
    return {
      change,
      ...(applied.unmatched > 0
        ? { note: `${applied.unmatched} of ${params.edits.length} edits could not be preview-matched exactly; the applied result may use fuzzy matching.` }
        : {})
    };
  }

  async decideEditReview(sessionId, reviewId, decision) {
    const entry = this.pendingEditReviews.get(String(reviewId || ''));
    if (!entry) throw new Error('This edit review is no longer pending.');
    if (entry.active?.id && sessionId && entry.active.id !== sessionId) {
      throw new Error('Edit review belongs to a different session.');
    }

    const normalized = ['accept', 'reject', 'accept-all'].includes(decision) ? decision : 'reject';
    if (normalized === 'accept-all') {
      entry.active.editReviewAcceptAll = true;
      this.emit({ type: 'status', message: 'Edit review: accepting the remaining edits in this run', sessionId: entry.active?.id });
      // A single turn can fire several parallel write/edit calls that are
      // all waiting; accept-all must release every one of them. Each gate
      // emits its own settled event once its promise resolves.
      for (const [otherId, other] of [...this.pendingEditReviews]) {
        if (other.active?.id !== entry.active?.id) continue;
        this.pendingEditReviews.delete(otherId);
        other.resolve('accept');
      }
    } else {
      this.emit({
        type: 'status',
        message: normalized === 'accept' ? 'Applying reviewed edit…' : 'Edit rejected — telling the agent',
        sessionId: entry.active?.id
      });
      this.pendingEditReviews.delete(String(reviewId));
      entry.resolve(normalized);
    }
    return { ok: true, decision: normalized };
  }

  rejectPendingEditReviews(sessionId, reason = 'cancelled') {
    for (const [reviewId, entry] of [...this.pendingEditReviews]) {
      if (sessionId && entry.active?.id !== sessionId) continue;
      this.pendingEditReviews.delete(reviewId);
      this.emit({ type: 'edit:review-settled', id: reviewId, decision: reason, sessionId: entry.active?.id });
      entry.resolve(reason);
    }
  }

  async beginFileEdit(active, rawPath, preState = null) {
    const cwd = active?.cwd || this.getDefaultWorkspaceRoot() || process.cwd();
    const absPath = preState?.absPath || path.resolve(cwd, String(rawPath || '').trim());
    let before = preState ? preState.before : null;
    let existed = preState ? preState.existed : false;

    if (!preState) {
      try {
        before = await fs.readFile(absPath);
        existed = true;
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }

    let checkpointId = active?.currentRunCheckpointId || null;
    if (active) {
      try {
        if (!checkpointId) {
          const label = active.initialPromptText
            ? `Before: ${shortStatusValue(active.initialPromptText, 80)}`
            : 'Before agent edits';
          const checkpoint = await this.checkpoints.createCheckpoint(active.id, label);
          checkpointId = checkpoint.id;
          active.currentRunCheckpointId = checkpointId;
          if (active.changeRunId) this.checkpointRunIds.set(checkpointId, active.changeRunId);
          this.emit({
            type: 'checkpoint:created',
            sessionId: active.id,
            checkpointId,
            label
          });
        }
        await this.checkpoints.snapshotFile(active.id, checkpointId, absPath);
      } catch (error) {
        checkpointId = null;
        if (active) active.currentRunCheckpointId = null;
        this.log('warn', 'checkpoints:snapshot-failed', {
          sessionId: active?.id,
          path: absPath,
          error: error?.message || String(error)
        });
      }
    }

    return { absPath, before, existed, checkpointId, cwd };
  }

  async finishFileEdit(active, tracking, result) {
    try {
      let after = null;
      try {
        after = await fs.readFile(tracking.absPath);
      } catch {
        after = null;
      }

      const binary = looksBinary(tracking.before) || looksBinary(after);
      const change = binary
        ? { binary: true, hunks: [], truncated: false, added: null, removed: null }
        : computeFileChange(
          tracking.existed ? tracking.before.toString('utf8') : null,
          after ? after.toString('utf8') : ''
        );

      result.details = {
        ...(result?.details || {}),
        yoloFileChange: {
          path: relativeDisplayPath(tracking.absPath, tracking.cwd),
          absolutePath: tracking.absPath,
          created: !tracking.existed,
          added: change.added,
          removed: change.removed,
          hunks: change.hunks,
          truncated: change.truncated,
          binary: change.binary || false,
          checkpointId: tracking.checkpointId || null
        }
      };

      // Track the run's change set (for the run summary + conflict-safe
      // restore).
      const runId = active?.changeRunId;
      if (runId) {
        try {
          this.changesets.record(runId, {
            absolutePath: tracking.absPath,
            path: result.details.yoloFileChange.path,
            created: !tracking.existed,
            added: change.added || 0,
            removed: change.removed || 0,
            reviewDecision: active.editReviewAcceptAll ? 'accept-all' : (active.lastEditReviewDecision || null)
          });
          await this.changesets.recordPostState(runId, tracking.absPath);
        } catch (error) {
          this.log('warn', 'changesets:record-failed', { path: tracking.absPath, error: error?.message || String(error) });
        }
      }
    } catch (error) {
      this.log('warn', 'diff:compute-failed', {
        sessionId: active?.id,
        path: tracking?.absPath,
        error: error?.message || String(error)
      });
    }
    return result;
  }

  // Converts renderer dataUrls into SDK ImageContent parts. Vision-capable
  // models get the parts; text-only models get files saved under
  // .yolo-auto/attachments/ plus a textual note so the model can read them
  // back or reference the paths.
  async preparePromptImages(images, active) {
    const result = { parts: [], notes: [] };
    if (!Array.isArray(images) || images.length === 0) return result;

    const valid = images
      .map((entry) => String(entry?.dataUrl || entry || ''))
      .filter((dataUrl) => dataUrl.startsWith('data:'))
      .slice(0, MAX_IMAGES);

    if (valid.length === 0) return result;

    const capabilities = resolveModelCapabilities(this.getSettings()?.model);
    const vision = capabilities.input.includes('image');
    const cwd = active?.cwd || this.getDefaultWorkspaceRoot() || process.cwd();

    for (const dataUrl of valid) {
      const match = dataUrl.match(/^data:([a-zA-Z0-9/+.-]+);base64,(.+)$/);
      if (!match) continue;
      const mime = match[1].toLowerCase();
      const data = match[2];
      if (!SUPPORTED_IMAGE_MIMES.includes(mime) || data.length > MAX_IMAGE_BYTES) continue;

      if (vision) {
        result.parts.push({ type: 'image', data, mimeType: mime });
        continue;
      }

      try {
        const ext = mime.split('/')[1].replace('jpeg', 'jpg');
        const dir = path.join(cwd, '.yolo-auto', 'attachments');
        await fs.mkdir(dir, { recursive: true });
        const file = path.join(dir, `pasted-${Date.now()}-${result.notes.length}.${ext}`);
        await fs.writeFile(file, Buffer.from(data, 'base64'));
        result.notes.push(`Image attachment saved to ${relativeDisplayPath(file, cwd)} (this model cannot see images inline).`);
      } catch (error) {
        this.log('warn', 'vision:paste-save-failed', { error: error?.message || String(error) });
      }
    }

    if (vision && result.parts.length > 0) {
      this.log('info', 'vision:images-attached', { count: result.parts.length });
    }
    return result;
  }

  // ---- user-defined /commands (home base commands/*.md) ----

  customCommandDirs() {
    return [path.join(this.agentDir, 'commands')].filter(Boolean);
  }

  async loadCustomCommands({ maxAgeMs = 30_000 } = {}) {
    if (this.customCommandsCache && Date.now() - this.customCommandsCache.at < maxAgeMs) {
      return this.customCommandsCache.result;
    }
    const result = loadCustomCommands(this.customCommandDirs());
    this.customCommandsCache = { at: Date.now(), result };
    return result;
  }

  // Returns the expanded prompt when the text invokes a custom command,
  // otherwise null. /skill:, /goal*, /compact and the other built-ins are
  // left untouched for their own handlers.
  async expandCustomCommand(text) {
    const source = String(text || '').trim();
    if (!source.startsWith('/')) return null;
    const match = source.match(/^\/([a-z0-9][a-z0-9-]*)(?:\s+([\s\S]+))?$/);
    if (!match) return null;
    if (BUILTIN_COMMAND_PREFIXES.some((prefix) => match[1] === prefix || match[1].startsWith(prefix))) return null;

    const { commands } = await this.loadCustomCommands();
    const command = commands.find((entry) => entry.name === match[1]);
    if (!command) return null;

    this.log('info', 'custom-command:expanded', { name: command.name, sourceDir: command.sourceDir });
    return expandCommand(command.template, match[2] || '');
  }

  async expandPromptMentions(active, text) {
    const source = String(text || '');
    if (!source.trim() || /^[!/<]/.test(source.trim())) return source;

    const cwd = active?.cwd || this.getDefaultWorkspaceRoot() || process.cwd();
    const tokens = new Set();
    for (const match of source.matchAll(/(^|[\s([{])@([^\s@<>]+)/g)) {
      // Trim sentence punctuation that trails the mention, keeping interior
      // dots/slashes that belong to the path.
      const token = String(match[2] || '').replace(/[,.;:!?)\]}'"]+$/g, '').trim();
      if (token) tokens.add(token);
    }
    if (tokens.size === 0) return source;

    const blocks = [];
    let totalChars = 0;
    let attached = 0;

    for (const token of tokens) {
      if (attached >= MENTION_MAX_FILES || totalChars >= MENTION_MAX_TOTAL_CHARS) break;
      const absPath = path.resolve(cwd, token);
      try {
        const stat = await fs.stat(absPath);
        if (!stat.isFile() || stat.size > MENTION_MAX_FILE_BYTES) continue;
        const content = await fs.readFile(absPath);
        if (looksBinary(content)) continue;
        let text = content.toString('utf8');
        if (text.length > MENTION_MAX_FILE_CHARS) {
          text = `${text.slice(0, MENTION_MAX_FILE_CHARS)}\n… (truncated)`;
        }
        if (totalChars + text.length > MENTION_MAX_TOTAL_CHARS) {
          text = text.slice(0, Math.max(0, MENTION_MAX_TOTAL_CHARS - totalChars));
        }
        if (!text.trim()) continue;
        blocks.push(`<file path="${relativeDisplayPath(absPath, cwd)}">\n${text}\n</file>`);
        totalChars += text.length;
        attached += 1;
      } catch {
        continue;
      }
    }

    if (blocks.length === 0) return source;
    return `${source.trimEnd()}${ATTACHED_FILES_OPEN}\n${blocks.join('\n')}\n${ATTACHED_FILES_CLOSE}`;
  }

  async listCheckpoints(id) {
    const active = await this.requireActive(id);
    return this.checkpoints.listCheckpoints(active.id);
  }

  async restoreCheckpoint(id, checkpointId) {
    const active = await this.requireActive(id);
    if (active.session.isStreaming || active.runInProgress) {
      throw new Error('Cancel the running session before restoring a checkpoint.');
    }
    const result = await this.checkpoints.restoreCheckpoint(active.id, checkpointId);
    this.log('info', 'checkpoints:restored', {
      sessionId: active.id,
      checkpointId,
      restored: result.restored,
      removed: result.removed,
      failures: result.failures.length
    });
    this.emit({
      type: 'status',
      message: `Checkpoint restored: ${result.restored} file(s) reverted, ${result.removed} created file(s) removed`,
      sessionId: active.id
    });
    return result;
  }

  async revertCheckpointFile(id, checkpointId, absolutePath) {
    const active = await this.requireActive(id);
    if (active.session.isStreaming || active.runInProgress) {
      throw new Error('Cancel the running session before restoring files.');
    }
    const result = await this.checkpoints.revertFile(active.id, checkpointId, absolutePath);
    this.log('info', 'checkpoints:file-reverted', { sessionId: active.id, checkpointId, path: absolutePath });
    this.emit({
      type: 'status',
      message: result.restored ? `Reverted ${relativeDisplayPath(absolutePath, active.cwd)}` : `Removed ${relativeDisplayPath(absolutePath, active.cwd)}`,
      sessionId: active.id
    });
    return result;
  }

  // ---- MCP integration ----
  // Discovered servers are opt-in: nothing connects until the user enables a
  // server in Settings → MCP. Enabled servers' tools join the session as
  // mcp__<server>__<tool> custom tools; a failing server never blocks
  // session creation.

  async discoverMcp(cwd, { maxAgeMs = 30_000 } = {}) {
    const now = Date.now();
    if (this.mcpDiscoveryCache && now - this.mcpDiscoveryCache.at < maxAgeMs && this.mcpDiscoveryCache.cwd === (cwd || '')) {
      return this.mcpDiscoveryCache.result;
    }
    const result = await discoverMcpServers({ workspaceRoot: cwd || this.getDefaultWorkspaceRoot() || process.cwd() });
    this.mcpDiscoveryCache = { at: now, cwd: cwd || '', result };
    return result;
  }

  mcpEnabledEntries() {
    const mcp = normalizeMcpSettings(this.getSettings()?.mcp);
    return mcp.entries || {};
  }

  async listMcpForRenderer(cwd) {
    const { servers } = await this.discoverMcp(cwd, { maxAgeMs: 0 });
    const entries = this.mcpEnabledEntries();
    return servers.map((server) => toRendererServer(server, { enabled: entries[server.name]?.enabled === true }));
  }

  async setMcpEnabled(name, enabled, cwd) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Server name is required.');
    const entries = this.mcpEnabledEntries();
    entries[cleanName] = { enabled: enabled !== false };
    if (!enabled) this.closeMcpClient(cleanName);
    this.mcpDiscoveryCache = null;
    return { entries };
  }

  ensureMcpClient(definition) {
    let client = this.mcpClients.get(definition.name);
    if (!client || client.closing || (!client.initialized && client.initPromise === null)) {
      client = new McpClient(definition, { log: this.log, clientVersion: this.appVersion || '' });
      this.mcpClients.set(definition.name, client);
    }
    return client;
  }

  closeMcpClient(name) {
    const client = this.mcpClients.get(name);
    if (client) {
      client.close();
      this.mcpClients.delete(name);
    }
  }

  closeMcpClients() {
    for (const name of [...this.mcpClients.keys()]) this.closeMcpClient(name);
  }

  // Probe connects once (without persisting the client unless the server is
  // enabled) so the Settings pane can show real tool counts and errors.
  async probeMcpServer(name, cwd) {
    const { servers } = await this.discoverMcp(cwd, { maxAgeMs: 0 });
    const definition = servers.find((server) => server.name === name);
    if (!definition) throw new Error(`MCP server "${name}" was not found. Refresh discovery and try again.`);

    const enabled = this.mcpEnabledEntries()[name]?.enabled === true;
    const client = enabled ? this.ensureMcpClient(definition) : new McpClient(definition, { log: this.log });
    try {
      const tools = await client.listTools();
      const [resources, prompts] = await Promise.all([
        listResources(client).catch(() => []),
        listPrompts(client).catch(() => [])
      ]);
      return {
        ok: true,
        enabled,
        serverInfo: client.serverInfo ? { name: client.serverInfo.name || '', version: client.serverInfo.version || '' } : null,
        toolNames: tools.map((tool) => String(tool?.name || '')).filter(Boolean),
        resourceCount: resources.length,
        promptNames: prompts.map((prompt) => String(prompt?.name || '')).filter(Boolean)
      };
    } catch (error) {
      if (!enabled) client.close();
      return { ok: false, enabled, error: cleanErrorMessage(error) };
    }
  }

  // Renders an MCP server prompt template into plain text for the composer,
  // so the user can review and edit it before sending.
  async getMcpPromptText(id, serverName, promptName) {
    const active = await this.requireActive(id, { select: false });
    const cwd = active?.cwd || this.getDefaultWorkspaceRoot() || process.cwd();
    const { servers } = await this.discoverMcp(cwd);
    const definition = servers.find((server) => server.name === serverName);
    if (!definition) throw new Error(`MCP server "${serverName}" was not found.`);

    const enabled = this.mcpEnabledEntries()[serverName]?.enabled === true;
    const client = enabled ? this.ensureMcpClient(definition) : new McpClient(definition, { log: this.log });
    try {
      const { getPrompt } = require('./mcp-extras');
      const result = await getPrompt(client, promptName, {});
      if (!result.ok) return result;
      const messages = Array.isArray(result.messages) ? result.messages : [];
      const userTexts = [];
      for (const message of messages) {
        const content = Array.isArray(message?.content) ? message.content : [];
        const text = content.filter((part) => part?.type === 'text').map((part) => part.text || '').join('\n').trim();
        if (text && (message.role === 'user' || userTexts.length === 0)) userTexts.push(text);
      }
      const text = userTexts.join('\n\n').trim();
      if (!text) return { ok: false, error: 'This prompt has no text content.' };
      return { ok: true, text };
    } finally {
      if (!enabled) client.close();
    }
  }

  async createMcpTools(cwd, runtimeRef) {
    const entries = this.mcpEnabledEntries();
    const enabledNames = Object.entries(entries).filter(([, entry]) => entry?.enabled).map(([name]) => name);
    if (enabledNames.length === 0) return [];

    const { servers } = await this.discoverMcp(cwd);
    const { Type } = await this.typebox();
    const tools = [];

    for (const name of enabledNames) {
      const definition = servers.find((server) => server.name === name);
      if (!definition) {
        this.log('warn', 'mcp:server-definition-missing', { server: name, hint: 'the config may have been removed' });
        continue;
      }

      let serverTools;
      try {
        const client = this.ensureMcpClient(definition);
        serverTools = await client.listTools();
      } catch (error) {
        this.log('warn', 'mcp:server-unavailable', { server: name, error: error?.message || String(error) });
        this.emit({
          type: 'status',
          message: `MCP server "${name}" unavailable — its tools are skipped this session`,
          sessionId: runtimeRef?.current?.id || this.active?.id || ''
        });
        continue;
      }

      for (const serverTool of serverTools) {
        const tool = this.mcpToolToCustomTool(definition, serverTool, Type);
        if (tool) tools.push(tool);
      }
      this.log('info', 'mcp:tools-registered', { server: name, tools: serverTools.length });
    }

    return tools;
  }

  mcpToolToCustomTool(definition, serverTool, Type) {
    const toolName = String(serverTool?.name || '').trim();
    if (!toolName) return null;
    const fullName = `mcp__${definition.name}__${toolName}`;
    const description = String(serverTool?.description || toolName).slice(0, 2000);
    const inputSchema = serverTool?.inputSchema && typeof serverTool.inputSchema === 'object'
      ? serverTool.inputSchema
      : null;
    const self = this;

    return {
      name: fullName,
      label: `${definition.name} · ${toolName}`,
      description: `[MCP server: ${definition.name}] ${description}`,
      promptSnippet: `Call the ${toolName} tool on the ${definition.name} MCP server.`,
      parameters: inputSchema && inputSchema.type === 'object'
        ? Type.Unsafe(inputSchema)
        : Type.Object({}, { additionalProperties: true }),
      execute: async (_toolCallId, params, signal) => {
        if (signal?.aborted) throw new Error('MCP call cancelled before it started.');
        const client = self.ensureMcpClient(definition);
        const result = await client.callTool(toolName, params || {});
        if (signal?.aborted) throw new Error('MCP call cancelled.');
        if (!result.ok) throw new Error(result.text.slice(0, 2000) || `MCP tool ${fullName} failed.`);
        return {
          content: [{ type: 'text', text: result.text }],
          details: { mcp: { server: definition.name, tool: toolName, truncated: result.truncated } }
        };
      }
    };
  }

  // The sanctioned git path: bash blocks the agent from git mutations, so
  // commits flow through this tool with a human confirmation dialog.
  async createGitCommitTool(runtimeRef) {
    const { Type } = await this.typebox();
    const self = this;
    return {
      name: 'git_commit',
      label: 'Git Commit',
      description: 'Propose a git commit for the workspace. YOLO Auto asks the user to confirm before anything is committed. Omit files (or pass "all") to stage every change; otherwise pass explicit paths.',
      promptSnippet: 'Propose a git commit; the user confirms before it runs.',
      parameters: Type.Object({
        message: Type.String({ description: 'Commit message (clear, imperative, conventional style).' }),
        files: Type.Optional(Type.Array(Type.String({ description: 'Paths to stage. Omit for all changes.' })))
      }, { additionalProperties: false }),
      execute: async (_toolCallId, params, _signal) => {
        const active = runtimeRef?.current || self.active;
        const cwd = active?.cwd || self.getDefaultWorkspaceRoot() || process.cwd();
        const message = String(params?.message || '').trim();
        if (message.length < 3) throw new Error('Commit message is too short.');

        const files = Array.isArray(params?.files) && params.files.length > 0
          ? params.files.map((file) => String(file))
          : 'all';

        const approved = await self.requestGitCommitApproval({
          message,
          files: files === 'all' ? 'all changed files' : files.join(', '),
          cwd
        });
        if (!approved) {
          throw new Error('The user declined this commit. Nothing was committed — ask how they want to proceed.');
        }

        const result = await commitFiles(cwd, { message, files });
        if (!result.ok) throw new Error(`Commit failed: ${result.error}`);
        const branch = await getCurrentBranch(cwd).catch(() => null);
        return {
          content: [{ type: 'text', text: `Committed ${result.hash}${branch ? ` on ${branch}` : ''}: ${message}` }],
          details: { git: { hash: result.hash, branch: branch || '' } }
        };
      }
    };
  }

  // Symbol search over a cached index of the workspace (regex-level
  // extraction; no AST dependency). Gives the model jump-to-symbol without
  // burning grep calls.
  async createSearchSymbolsTool(runtimeRef) {
    const { Type } = await this.typebox();
    const self = this;
    return {
      name: 'search_symbols',
      label: 'Search Symbols',
      description: 'Search function/class/definition symbols in the workspace code by name. Returns symbol name, kind, file, and line. Much cheaper than grep for finding where something is defined.',
      promptSnippet: 'Find where a function/class/definition lives by symbol name.',
      parameters: Type.Object({
        query: Type.String({ description: 'Symbol name or prefix to search for.' })
      }, { additionalProperties: false }),
      execute: async (_toolCallId, params, _signal) => {
        const query = String(params?.query || '').trim();
        if (!query) throw new Error('query is required.');
        const active = runtimeRef?.current || self.active;
        const cwd = active?.cwd || self.getDefaultWorkspaceRoot() || process.cwd();

        const index = await self.ensureSymbolIndex(cwd);
        const matches = searchSymbols(index, query, { limit: 30 });
        if (matches.length === 0) {
          return { content: [{ type: 'text', text: `No symbols matching "${query}".` }], details: { symbols: { query, count: 0 } } };
        }
        const lines = matches.map((match) => `${match.kind.padEnd(9)} ${match.name}  (${match.path}:${match.line})`);
        return {
          content: [{ type: 'text', text: lines.join('\n') }],
          details: { symbols: { query, count: matches.length } }
        };
      }
    };
  }

  // Subagents: a fresh session per focused task, run in its own context and
  // inspected like any other session. Parallel calls from one parent turn
  // execute concurrently (the SDK runs tool calls in parallel). Children are
  // one level deep and bypass the user concurrency limit with their own cap.
  async createSpawnAgentTool(runtimeRef) {
    const { Type } = await this.typebox();
    const self = this;
    return {
      name: 'spawn_agent',
      label: 'Spawn Agent',
      description: 'Run a subagent on a focused task in a fresh session (same workspace and tools, except it cannot spawn further agents). Returns the subagent\'s final answer. Spawn several in one turn for parallel independent work. Subagent sessions appear in the Sessions list for inspection.',
      promptSnippet: 'Delegate a focused task to a subagent session; results come back as text.',
      parameters: Type.Object({
        task: Type.String({ description: 'Complete, self-contained instructions for the subagent.' }),
        context: Type.Optional(Type.String({ description: 'Background the subagent needs (file paths, decisions, constraints).' }))
      }, { additionalProperties: false }),
      execute: async (_toolCallId, params, _signal) => {
        const parent = runtimeRef?.current || self.active;
        const task = String(params?.task || '').trim();
        if (!task) throw new Error('task is required.');
        if (parent?.isSubagent) throw new Error('Subagents cannot spawn their own agents.');
        if (!parent) throw new Error('No parent session to delegate from.');

        if ((parent.activeSubagents || 0) >= 3) {
          throw new Error('Subagent limit reached (3 concurrent). Let the running ones finish first.');
        }
        parent.activeSubagents = (parent.activeSubagents || 0) + 1;

        let subSummary;
        try {
          subSummary = await self.createSession({
            workspaceRoot: parent.cwd,
            thinkingLevel: parent.session?.thinkingLevel,
            select: false,
            isSubagent: true
          });
          const subRuntime = self.runtimes.get(subSummary.id);
          if (subRuntime) {
            subRuntime.parentSessionId = parent.id;
            subRuntime.initialPromptText = task;
          }
          self.emitSessionsChanged();

          const prompt = params?.context
            ? `${task}\n\nContext from the coordinating agent:\n${String(params.context).slice(0, 8000)}`
            : task;

          const timeoutMs = 5 * 60 * 1000;
          let timeoutHandle;
          const timeout = new Promise((_, reject) => {
            timeoutHandle = setTimeout(() => reject(new Error('subagent-timeout')), timeoutMs);
            timeoutHandle.unref?.();
          });
          let result;
          try {
            result = await Promise.race([self.run(subSummary.id, prompt, { internal: true }), timeout]);
          } finally {
            clearTimeout(timeoutHandle);
          }

          const content = String(result?.content || '').trim() || '(subagent finished without a visible answer)';
          return {
            content: [{ type: 'text', text: `${content}\n\n(Subagent session "${shortStatusValue(task, 60)}" is kept in the Sessions list for inspection.)` }],
            details: { subagent: { sessionId: subSummary.id, task: shortStatusValue(task, 120) } }
          };
        } catch (error) {
          if (String(error?.message || '') === 'subagent-timeout' && subSummary?.id) {
            self.cancel(subSummary.id).catch(() => {});
            throw new Error('The subagent timed out after 5 minutes and was cancelled.');
          }
          throw error;
        } finally {
          parent.activeSubagents = Math.max(0, (parent.activeSubagents || 1) - 1);
        }
      }
    };
  }

  // ---- Plan mode / Agent mode ----
  // One engine, two UX: Agent mode auto-approves the plan as a live todo
  // list; Plan mode (Devin-style megaplan) pauses the run until the user
  // approves, rejects, or asks for revisions.

  MODE_PROMPTS = {
    agent: [
      'AGENT MODE. Work autonomously end-to-end until the goal is done:',
      '1. First call plan_submit with the goal broken into 3-8 concrete steps.',
      '2. Execute the steps yourself, calling plan_update(step, status) as you start and finish each one ("active" when starting, "done" or "failed" when finished).',
      '3. Verify your work (run checks/tests/read back files). If something fails, fix it and iterate — do not stop to ask unless truly blocked.',
      '4. When all steps are done, summarize what changed.'
    ].join('\n'),
    plan: [
      'PLAN MODE (megaplan). Draft first, execute after approval:',
      '1. Call plan_submit with the goal broken into 3-8 concrete, reviewable steps (mention files each step will touch). Then STOP and wait — your plan_submit call blocks until the user decides.',
      '2. If approved, execute step by step, calling plan_update(step, status) as each starts and finishes.',
      '3. If rejected, do not execute; ask the user how to adjust the plan.'
    ].join('\n')
  };

  async createPlanTools(runtimeRef) {
    const { Type } = await this.typebox();
    const self = this;
    return [{
      name: 'plan_submit',
      label: 'Plan',
      description: 'Submit the execution plan for this run: a short goal plus 3-8 concrete steps. In Plan mode the user must approve it before you may execute; in Agent mode it becomes your live todo list immediately.',
      promptSnippet: 'Break the work into steps and track them with the plan tools.',
      parameters: Type.Object({
        goal: Type.String({ description: 'One sentence describing what this run will accomplish.' }),
        steps: Type.Array(Type.Object({
          title: Type.String({ description: 'Short imperative step title.' }),
          detail: Type.Optional(Type.String({ description: 'What this step involves; mention files it touches.' }))
        }), { minItems: 1, maxItems: 30 })
      }, { additionalProperties: false }),
      execute: async (_toolCallId, params, _signal) => {
        const active = runtimeRef?.current || self.active;
        const mode = active?.agentMode === 'plan' ? 'plan' : 'agent';
        const planId = `plan-${randomUUID()}`;
        const plan = self.plans.create({
          id: planId,
          sessionId: active?.id || '',
          goal: String(params?.goal || ''),
          mode,
          steps: Array.isArray(params?.steps) ? params.steps : []
        });
        self.emitPlan(active, plan);

        if (mode === 'plan') {
          self.setRuntimeStatus(active, 'running', `Waiting for plan approval — ${plan.goal}`);
          self.emit({ type: 'status', message: 'Plan ready — approve it in the chat to start execution.', sessionId: active.id });
          self.log('info', 'plan:awaiting-approval', { sessionId: active.id, planId, steps: plan.totals.total });

          const decision = await new Promise((resolve) => {
            self.pendingPlanApprovals.set(planId, { resolve, active });
          });
          self.emitPlan(active, self.plans.get(planId));
          if (decision.decision !== 'approve') {
            const message = decision.decision === 'rejected'
              ? 'The user rejected the plan. Do not execute it; ask how they want to adjust the approach.'
              : 'The user wants to revise the plan before any execution. Stop and wait for their revised instructions.';
            self.log('info', 'plan:not-approved', { sessionId: active.id, planId, decision: decision.decision });
            throw new Error(message);
          }
          self.log('info', 'plan:approved', { sessionId: active.id, planId });
          return {
            content: [{ type: 'text', text: 'Plan approved by the user. Execute the steps now, updating each one with plan_update as you go.' }],
            details: { plan: { planId } }
          };
        }

        return {
          content: [{ type: 'text', text: `Plan accepted (${plan.totals.total} steps). Execute now and track progress with plan_update.` }],
          details: { plan: { planId } }
        };
      }
    }, {
      name: 'plan_update',
      label: 'Plan Step',
      description: 'Update the status of one step of the current run\'s plan. Call with "active" when you start a step and "done"/"failed"/"skipped" when it settles.',
      promptSnippet: 'Mark plan steps active/done/failed as you work.',
      parameters: Type.Object({
        step: Type.Number({ description: 'Step index (0-based) from your plan.' }),
        status: Type.String({ description: 'active, done, failed, skipped, or pending.' }),
        note: Type.Optional(Type.String({ description: 'Short outcome note (what happened, what failed).' }))
      }, { additionalProperties: false }),
      execute: async (_toolCallId, params, _signal) => {
        const active = runtimeRef?.current || self.active;
        const latest = self.latestPlanFor(active?.id);
        if (!latest) throw new Error('No plan submitted for this run yet — call plan_submit first.');
        const summary = self.plans.updateStep(latest.id, params?.step, String(params?.status || ''), params?.note);
        self.emitPlan(active, summary);
        return {
          content: [{ type: 'text', text: `Step ${summary.steps[Number(params?.step)]?.title || params?.step} → ${params?.status}.` }],
          details: { plan: { planId: latest.id } }
        };
      }
    }];
  }

  // ---- Zero-token combo tools ----
  // Single calls that replace the grep → read-chunk → pull chains small
  // models fumble. The system prompt tells the model to prefer these.

  async createComboTools(runtimeRef) {
    const { Type } = await this.typebox();
    const self = this;
    return [{
      name: 'code_search',
      label: 'Code Search',
      description: 'Grep + chunk + pull in ONE call: search file contents for a substring and get back the matching regions WITH surrounding context, merged and line-numbered — ready to reason about without any follow-up reads.',
      promptSnippet: 'Find code with context in a single call; prefer over grep+read chains.',
      parameters: Type.Object({
        pattern: Type.String({ description: 'Substring to search for.' }),
        glob: Type.Optional(Type.String({ description: 'Filter, e.g. "*.js" or "src/".' })),
        caseSensitive: Type.Optional(Type.Boolean({ description: 'Default false.' })),
        contextLines: Type.Optional(Type.Number({ description: 'Context lines around each hit (default 4). Adjacent hits merge.' })),
        maxMatches: Type.Optional(Type.Number({ description: 'Max matching regions (default 20).' }))
      }, { additionalProperties: false }),
      execute: async (_toolCallId, params, _signal) => {
        const active = runtimeRef?.current || self.active;
        const cwd = active?.cwd || self.getDefaultWorkspaceRoot() || process.cwd();
        const result = searchCode(cwd, {
          pattern: params?.pattern,
          glob: params?.glob,
          caseSensitive: params?.caseSensitive,
          contextLines: params?.contextLines,
          maxMatches: params?.maxMatches
        });
        return { content: [{ type: 'text', text: formatCodeSearchResult(result) }], details: { codeSearch: { matches: result.matches ?? 0, files: result.files ?? 0 } } };
      }
    }, {
      name: 'read_section',
      label: 'Read Section',
      description: 'Read just the section of a file you need: jump to a function/class symbol (or a line range) and get that slice with line numbers — instead of streaming the whole file back.',
      promptSnippet: 'Read one function or line range instead of whole files.',
      parameters: Type.Object({
        path: Type.String({ description: 'File path.' }),
        symbol: Type.Optional(Type.String({ description: 'Function/class name to jump to.' })),
        startLine: Type.Optional(Type.Number({ description: 'Explicit range start (1-based).' })),
        endLine: Type.Optional(Type.Number({ description: 'Explicit range end.' }))
      }, { additionalProperties: false }),
      execute: async (_toolCallId, params, _signal) => {
        const active = runtimeRef?.current || self.active;
        const cwd = active?.cwd || self.getDefaultWorkspaceRoot() || process.cwd();
        const result = readSection(cwd, params || {});
        return { content: [{ type: 'text', text: formatReadSectionResult(result) }], details: { section: { path: params?.path, ok: result.ok } } };
      }
    }, {
      name: 'find_and_read',
      label: 'Find & Read',
      description: 'Find files by name AND read their contents in ONE call — replaces find → ls → read chains when exploring unfamiliar code.',
      promptSnippet: 'Locate files by name and read their heads in one call.',
      parameters: Type.Object({
        pattern: Type.String({ description: 'File-name substring to match.' }),
        readTop: Type.Optional(Type.Number({ description: 'How many top matches to read (default 3).' })),
        maxCharsPerFile: Type.Optional(Type.Number({ description: 'Head budget per file (default 4000).' }))
      }, { additionalProperties: false }),
      execute: async (_toolCallId, params, _signal) => {
        const active = runtimeRef?.current || self.active;
        const cwd = active?.cwd || self.getDefaultWorkspaceRoot() || process.cwd();
        const result = findAndRead(cwd, params || {});
        return { content: [{ type: 'text', text: formatFindAndReadResult(result) }], details: { findRead: { matches: result.matches ?? 0 } } };
      }
    }];
  }

  latestPlanFor(sessionId) {
    let latest = null;
    for (const plan of this.plans.plans.values()) {
      if (sessionId && plan.sessionId !== sessionId) continue;
      if (!latest || plan.createdAt > latest.createdAt) latest = plan;
    }
    return latest;
  }

  emitPlan(active, plan) {
    if (!plan) return;
    this.emit({ type: 'plan:update', sessionId: active?.id || plan.sessionId, plan });
  }

  async decidePlanApproval(sessionId, planId, decision) {
    const entry = this.pendingPlanApprovals.get(String(planId || ''));
    if (!entry) throw new Error('This plan is no longer awaiting approval.');
    if (entry.active?.id && sessionId && entry.active.id !== sessionId) {
      throw new Error('Plan belongs to a different session.');
    }

    const normalized = ['approve', 'reject', 'revise'].includes(decision) ? decision : 'reject';
    this.pendingPlanApprovals.delete(String(planId));
    try {
      this.plans.decide(planId, normalized);
    } catch (error) {
      this.log('warn', 'plan:decide-store-failed', { planId, error: error?.message || String(error) });
    }
    if (normalized === 'approve') {
      this.emit({ type: 'status', message: 'Plan approved — starting execution', sessionId: entry.active?.id });
    } else if (normalized === 'reject') {
      this.emit({ type: 'status', message: 'Plan rejected — telling the agent', sessionId: entry.active?.id });
    } else {
      this.emit({ type: 'status', message: 'Plan sent back for revision', sessionId: entry.active?.id });
    }
    entry.resolve({ decision: normalized });
    return { ok: true, decision: normalized };
  }

  rejectPendingPlanApprovals(sessionId, reason = 'revise') {
    for (const [planId, entry] of [...this.pendingPlanApprovals]) {
      if (sessionId && entry.active?.id !== sessionId) continue;
      this.pendingPlanApprovals.delete(planId);
      entry.resolve({ decision: reason });
    }
  }

  async ensureSymbolIndex(cwd, { maxAgeMs = 60_000 } = {}) {
    const key = path.resolve(String(cwd || '.'));
    const cached = this.symbolIndexCache;
    if (cached && cached.key === key && Date.now() - cached.at < maxAgeMs) return cached.index;
    const index = buildSymbolIndex(key);
    this.symbolIndexCache = { key, at: Date.now(), index };
    return index;
  }

  async buildCustomTools(cwd, settingsManager, runtimeRef, { isSubagent = false } = {}) {
    const { Type } = await this.typebox();
    const mcpTools = await this.createMcpTools(cwd, runtimeRef);
    return [
      await this.createGuardedBashTool(cwd, settingsManager, runtimeRef),
      await this.createTrackedWriteTool(cwd, runtimeRef),
      await this.createTrackedEditTool(cwd, runtimeRef),
      await this.createGitCommitTool(runtimeRef),
      await this.createSearchSymbolsTool(runtimeRef),
      // Subagents never get spawn_agent — decomposition stops one level deep.
      ...(isSubagent ? [] : [await this.createSpawnAgentTool(runtimeRef)]),
      ...(await this.createPlanTools(runtimeRef)),
      ...(await this.createComboTools(runtimeRef)),
      ...mcpTools,
      {
        name: 'web_fetch',
        label: 'Web Fetch',
        description: 'Fetch one HTTP(S) URL and return readable markdown or text. Lightweight page access; does not run a browser.',
        promptSnippet: 'Fetch an HTTP(S) URL and extract readable page text/markdown.',
        parameters: Type.Object({
          url: Type.String({ description: 'HTTP or HTTPS URL to fetch.' }),
          extractMode: Type.Optional(Type.String({ description: 'markdown or text. Defaults to markdown.' })),
          maxChars: Type.Optional(Type.Number({ description: 'Maximum extracted characters to return.' })),
          timeoutSeconds: Type.Optional(Type.Number({ description: 'Timeout in seconds.' }))
        }, { additionalProperties: false }),
        execute: async (_toolCallId, params, signal) => {
          const result = await toolWebFetch(params, signal);
          return {
            content: [{ type: 'text', text: formatWebToolContent(result) }],
            details: result
          };
        }
      },
      {
        name: 'web_search',
        label: 'Web Search',
        description: 'Search the web and return structured results with titles, URLs, and snippets. Use this when no specific URL is known.',
        promptSnippet: 'Search the web for current or external information.',
        parameters: Type.Object({
          query: Type.String({ description: 'Search query.' }),
          count: Type.Optional(Type.Number({ description: 'Number of results. Defaults to 10.' })),
          timeoutSeconds: Type.Optional(Type.Number({ description: 'Timeout in seconds.' }))
        }, { additionalProperties: false }),
        execute: async (_toolCallId, params, signal) => {
          const result = await toolWebSearch(params, signal);
          return {
            content: [{ type: 'text', text: result.text }],
            details: result
          };
        }
      },
      {
        name: 'get_web',
        label: 'Get Web',
        description: 'Compatibility wrapper: if url is provided, behaves like web_fetch; if query is provided, behaves like web_search.',
        promptSnippet: 'Compatibility web helper for URL fetches or web searches.',
        parameters: Type.Object({
          url: Type.Optional(Type.String({ description: 'HTTP or HTTPS URL to fetch.' })),
          query: Type.Optional(Type.String({ description: 'Web search query.' })),
          extractMode: Type.Optional(Type.String({ description: 'For URL fetches: markdown or text.' })),
          count: Type.Optional(Type.Number({ description: 'For searches: number of results.' })),
          maxChars: Type.Optional(Type.Number({ description: 'For URL fetches: max characters.' })),
          timeoutSeconds: Type.Optional(Type.Number({ description: 'Timeout in seconds.' }))
        }, { additionalProperties: false }),
        execute: async (_toolCallId, params, signal) => {
          const result = params.url ? await toolWebFetch(params, signal) : await toolWebSearch(params, signal);
          return {
            content: [{ type: 'text', text: result.tool === 'web_search' ? result.text : formatWebToolContent(result) }],
            details: result
          };
        }
      },
      {
        name: 'browser',
        label: 'Browser',
        description: 'Light browser automation for live HTTP(S) pages: open tabs, list tabs, snapshot readable page state, click visible controls, fill fields, press keys, wait, screenshot, and close tabs. Use only when web_fetch is not enough.',
        promptSnippet: 'Automate live browser pages when fetch/search cannot handle dynamic content.',
        parameters: Type.Object({
          action: Type.String({ description: 'status, tabs, open, snapshot, click, fill, press, wait, screenshot, or close.' }),
          url: Type.Optional(Type.String({ description: 'HTTP(S) URL for open.' })),
          label: Type.Optional(Type.String({ description: 'Stable label for a tab.' })),
          targetId: Type.Optional(Type.String({ description: 'Tab id or label.' })),
          ref: Type.Optional(Type.String({ description: 'Element ref from latest snapshot.' })),
          text: Type.Optional(Type.String({ description: 'Text for fill, or visible text fallback for click.' })),
          key: Type.Optional(Type.String({ description: 'Key to press.' })),
          maxChars: Type.Optional(Type.Number({ description: 'Snapshot text budget.' })),
          timeoutSeconds: Type.Optional(Type.Number({ description: 'Timeout seconds.' })),
          visible: Type.Optional(Type.Boolean({ description: 'Show browser window. Defaults true.' }))
        }, { additionalProperties: false }),
        execute: async (_toolCallId, params, signal) => {
          const result = await toolBrowser(this, params, signal);
          const content = [{ type: 'text', text: formatBrowserToolContent(result) }];

          if (result?.screenshotImage) {
            const capabilities = resolveModelCapabilities(this.getSettings()?.model);
            if (capabilities.input.includes('image')) {
              content.push({ type: 'image', data: result.screenshotImage.data, mimeType: result.screenshotImage.mimeType });
              content[0].text += '\n\nA screenshot of the tab is attached as an image — inspect it visually.';
            } else {
              const savedTo = path.join(os.tmpdir(), `yolo-screenshot-${Date.now()}.png`);
              try {
                await fs.writeFile(savedTo, Buffer.from(result.screenshotImage.data, 'base64'));
                content[0].text += `\n\nThe current model cannot see images; the screenshot was saved to ${savedTo}.`;
              } catch {
                content[0].text += '\n\nThe current model cannot see images and saving the screenshot failed.';
              }
            }
            delete result.screenshotImage;
          }

          return {
            content,
            details: result
          };
        }
      }
    ];
  }

  handlePiEvent(event, active) {
    if (!event || !active || this.runtimes.get(active.id) !== active) return;
    const sessionId = active.id;

    if (event.type === 'agent_start') {
      const message = `Thinking (${displayPiThinkingLevel(active.session.thinkingLevel)})…`;
      this.setRuntimeStatus(active, 'running', message);
      this.emit({ type: 'status', message, sessionId });
      this.logToolDrift(active);
      this.emitMetricsChanged(active);
      this.emitSessionsChanged();
      return;
    }

    if (event.type === 'queue_update') {
      this.emit({ type: 'queue:update', steering: [...event.steering], followUp: [...event.followUp], sessionId });
      return;
    }

    if (event.type === 'message_start' && event.message?.role === 'assistant') {
      active.currentAssistantText = '';
      active.currentAssistantThinkingText = '';
      active.composingToolSummaries?.clear?.();
      return;
    }

    if (event.type === 'message_update') {
      const update = event.assistantMessageEvent;
      if (update?.type === 'text_delta') {
        active.currentAssistantText += update.delta || '';
        this.emit({ type: 'assistant:content', content: active.currentAssistantText, sessionId });
      } else if (update?.type === 'thinking_start') {
        active.currentAssistantThinkingText = messageThinking(update.partial) || active.currentAssistantThinkingText || '';
        this.emit({ type: 'status', message: `Thinking (${displayPiThinkingLevel(active.session.thinkingLevel)})…`, sessionId });
        if (active.currentAssistantThinkingText) this.emit({ type: 'assistant:thinking', content: active.currentAssistantThinkingText, sessionId });
      } else if (update?.type === 'thinking_delta') {
        active.currentAssistantThinkingText = messageThinking(update.partial) || `${active.currentAssistantThinkingText || ''}${update.delta || ''}`;
        this.emit({ type: 'assistant:thinking', content: active.currentAssistantThinkingText, sessionId });
        this.emit({ type: 'status', message: `Thinking (${displayPiThinkingLevel(active.session.thinkingLevel)})…`, sessionId });
      } else if (update?.type === 'thinking_end') {
        active.currentAssistantThinkingText = messageThinking(update.partial) || update.content || active.currentAssistantThinkingText || '';
        if (active.currentAssistantThinkingText) this.emit({ type: 'assistant:thinking', content: active.currentAssistantThinkingText, sessionId });
      } else if (update?.type === 'toolcall_start' || update?.type === 'toolcall_delta') {
        const composing = composingToolCall(update);
        const message = composing ? `Composing ${toolStatusLabel(composing.name, composing.args)}…` : composingToolStatus(update);
        if (active.statusMessage !== message) {
          this.setRuntimeStatus(active, 'running', message);
          this.emit({ type: 'status', message, sessionId });
        }
        if (composing) {
          const summary = toolStatusLabel(composing.name, composing.args);
          if (active.composingToolSummaries?.get(composing.id) !== summary) {
            active.composingToolSummaries?.set(composing.id, summary);
            this.emit({ type: 'tool:composing', id: composing.id, name: composing.name, args: composing.args, sessionId });
          }
        }
      }
      return;
    }

    if (event.type === 'message_end') {
      if (event.message?.role === 'assistant') {
        const thinking = messageThinking(event.message);
        if (thinking) {
          active.currentAssistantThinkingText = thinking;
          this.emit({ type: 'assistant:thinking', content: thinking, sessionId });
        }
        const content = messageText(event.message);
        if (content) {
          active.lastAssistantText = content;
          active.currentAssistantText = content;
          this.emit({ type: 'assistant:content', content, sessionId });
        }
        if (event.message.errorMessage) {
          const message = event.message.errorMessage;
          if (active.cancelRequested || isCancellationError(message)) {
            this.setRuntimeStatus(active, 'cancelled', 'Cancelled');
            this.emit({ type: 'status', message: 'Cancelled', sessionId });
            return;
          }
          this.setRuntimeStatus(active, 'error', message);
          this.emit({ type: 'status', message, sessionId });
          this.emit({ type: 'run:error', message, sessionId });
        } else {
          const lengthMessage = outputLimitMessage(event.message);
          if (lengthMessage) {
            this.setRuntimeStatus(active, 'error', lengthMessage);
            this.emit({ type: 'status', message: lengthMessage, sessionId });
            this.emit({ type: 'run:error', message: lengthMessage, sessionId });
          }
        }
        this.emitMetricsChanged(active);
      } else if (event.message?.role === 'user') {
        const text = messageText(event.message);
        if (active.suppressedUserTexts?.has(text)) {
          active.suppressedUserTexts.delete(text);
          return;
        }
        const skillBlock = parseSkillBlock(text);
        if (skillBlock) {
          this.emitSkillUsed(active, {
            name: skillBlock.name,
            location: skillBlock.location,
            source: 'command'
          });
          if (!active.initialUserSeen && isInitialSkillInvocation(active.initialPromptText, skillBlock)) {
            active.initialUserSeen = true;
          } else if (skillBlock.userMessage) {
            this.emit({ type: 'user:delivered', mode: 'queued', text: skillBlock.userMessage, sessionId });
          }
        } else if (!active.initialUserSeen && text === active.initialPromptText) {
          active.initialUserSeen = true;
        } else if (text) {
          this.emit({ type: 'user:delivered', mode: 'queued', text, sessionId });
        }
      }
      return;
    }

    if (event.type === 'tool_execution_start') {
      const args = event.args || {};
      active.toolCalls.set(event.toolCallId, { name: event.toolName, args });
      const message = `Running ${toolStatusLabel(event.toolName, args)}…`;
      this.setRuntimeStatus(active, 'running', message);
      this.emit({ type: 'status', message, sessionId });
      const readSkill = event.toolName === 'read' ? skillFromReadArgs(args) : null;
      if (readSkill) this.emitSkillUsed(active, { ...readSkill, source: 'read' });
      this.emit({ type: 'tool:start', id: event.toolCallId, name: event.toolName, args, sessionId });
      return;
    }

    if (event.type === 'tool_execution_update') {
      return;
    }

    if (event.type === 'tool_execution_end') {
      if (active.cancelledToolCallIds?.has(event.toolCallId)) {
        active.cancelledToolCallIds.delete(event.toolCallId);
        return;
      }
      if (active.failedToolCallIds?.has(event.toolCallId)) {
        active.failedToolCallIds.delete(event.toolCallId);
        return;
      }

      const toolCall = active.toolCalls.get(event.toolCallId);
      const args = toolCall?.args || {};
      active.toolCalls.delete(event.toolCallId);

      if (active.cancelRequested && event.isError) {
        this.emit({
          type: 'tool:cancelled',
          id: event.toolCallId,
          name: event.toolName || toolCall?.name,
          args,
          result: { ok: false, status: 'cancelled', summary: 'Cancelled' },
          sessionId
        });
        return;
      }

      const result = summarizePiToolResult(event.toolName, event.result, !event.isError);
      this.emit({
        type: 'tool:result',
        id: event.toolCallId,
        name: event.toolName,
        args,
        result,
        sessionId
      });
      const stillRunning = [...active.toolCalls.values()].at(-1);
      const message = stillRunning
        ? `Running ${toolStatusLabel(stillRunning.name, stillRunning.args)}…`
        : `${result.ok === false ? 'Action failed' : 'Finished'}: ${result.summary || toolStatusLabel(event.toolName, args)}`;
      this.setRuntimeStatus(active, 'running', message);
      this.emit({ type: 'status', message, sessionId });
      return;
    }

    if (event.type === 'compaction_start') {
      const message = `Compacting context (${event.reason})…`;
      this.setRuntimeStatus(active, 'compacting', message);
      this.emit({ type: 'status', message, sessionId });
      this.emitMetricsChanged(active);
      this.emitSessionsChanged();
      return;
    }

    if (event.type === 'compaction_end') {
      const message = event.errorMessage || 'Context compacted';
      this.setRuntimeStatus(active, event.errorMessage ? 'error' : 'idle', message);
      this.emit({ type: 'status', message, sessionId });
      this.emitMetricsChanged(active);
      this.emitSessionsChanged();
      return;
    }

    if (event.type === 'auto_retry_start') {
      const message = `Retrying model request (${event.attempt}/${event.maxAttempts})…`;
      this.setRuntimeStatus(active, 'retrying', message);
      this.emit({ type: 'status', message, sessionId });
      this.emitMetricsChanged(active);
      this.emitSessionsChanged();
      return;
    }

    if (event.type === 'agent_end') {
      const hadError = active.statusState === 'error';
      const message = active.cancelRequested
        ? 'Cancelled'
        : event.willRetry
          ? 'Retrying…'
          : hadError
            ? errorStatusMessage(active.statusMessage || 'Run failed')
            : 'Done';
      this.setRuntimeStatus(active, active.cancelRequested ? 'cancelled' : event.willRetry ? 'retrying' : hadError ? 'error' : 'idle', message);
      this.emit({ type: 'status', message, sessionId });
      this.emitRunChanges(active);
      this.emitMetricsChanged(active);
      this.emitSessionsChanged();
      return;
    }

    if (event.type === 'thinking_level_changed' || event.type === 'session_info_changed') {
      this.emitSessionsChanged();
    }
  }

  // Run-level change summary for the renderer: one card listing everything
  // the run touched, with the run checkpoint for whole-run revert.
  emitRunChanges(active) {
    if (!active?.changeRunId) return;
    const summary = this.changesets.summarize(active.changeRunId);
    if (!summary || summary.totals.files === 0) return;
    this.emit({
      type: 'run:changes',
      sessionId: active.id,
      label: summary.label,
      files: summary.files,
      totals: summary.totals,
      checkpointId: active.currentRunCheckpointId || null
    });
  }

  // Files changed outside the app since the run finished — surfaces in the
  // restore confirmation so users don't blindly overwrite their own edits.
  async listCheckpointConflicts(id, checkpointId) {
    const runId = this.checkpointRunIds.get(String(checkpointId || ''));
    if (!runId) return [];
    try {
      return await this.changesets.findConflicts(runId);
    } catch {
      return [];
    }
  }

  async listGitSummary(id) {
    const active = await this.requireActive(id, { select: false });
    const cwd = active?.cwd || this.getDefaultWorkspaceRoot() || process.cwd();
    const repo = await isRepo(cwd);
    if (!repo) return { repo: false };
    const [status, diffStat, log, branch] = await Promise.all([
      gitStatus(cwd).catch(() => null),
      gitDiffStat(cwd).catch(() => ({ files: 0, insertions: 0, deletions: 0 })),
      gitLog(cwd, { limit: 10 }).catch(() => []),
      getCurrentBranch(cwd).catch(() => null)
    ]);
    return {
      repo: true,
      branch: branch || status?.branch || '',
      ahead: status?.ahead || 0,
      behind: status?.behind || 0,
      staged: status?.staged || [],
      unstaged: status?.unstaged || [],
      untracked: status?.untracked || [],
      diffStat,
      log
    };
  }

  // The tools array is part of the provider's cacheable prefix. If the
  // active set changes shape mid-session (e.g. an extension flipping tools
  // on), every following request re-sends an uncacheable prefix. Log it so
  // cache-hit regressions are diagnosable.
  logToolDrift(active) {
    if (!active?.session || typeof active.session.getActiveToolNames !== 'function') return;
    const names = [...active.session.getActiveToolNames()].sort();
    if (!active.lastToolNames) {
      active.lastToolNames = names;
      return;
    }
    const previous = active.lastToolNames;
    const added = names.filter((name) => !previous.includes(name));
    const removed = previous.filter((name) => !names.includes(name));
    if (added.length > 0 || removed.length > 0) {
      this.log('warn', 'cache:tools-changed', {
        sessionId: active.id,
        added,
        removed,
        hint: 'tool list changes bust the provider prefix cache'
      });
    }
    active.lastToolNames = names;
  }

  setRuntimeStatus(active, state, message) {
    if (!active) return;
    active.statusState = state || 'idle';
    active.statusMessage = message || '';
    active.statusUpdatedAt = new Date().toISOString();
  }

  emitMetricsChanged(active) {
    if (!active) return;
    this.emit({
      type: 'session:metrics',
      sessionId: active.id,
      metrics: this.runtimeMetrics(active),
      session: this.runtimeSummary(active)
    });
  }

  continuationDiagnostics(active, error) {
    const session = active?.session;
    const messages = Array.isArray(session?.messages) ? session.messages : [];
    const settings = this.getSettings() || {};
    const stats = callSafely(() => session?.getSessionStats?.()) || null;
    const contextUsage = callSafely(() => session?.getContextUsage?.()) || stats?.contextUsage || null;
    const steering = callSafely(() => session?.getSteeringMessages?.()) || [];
    const followUp = callSafely(() => session?.getFollowUpMessages?.()) || [];

    return {
      sessionId: active?.id || '',
      sessionFile: active?.sessionFile || session?.sessionFile || '',
      cwd: active?.cwd || '',
      error: error?.message || String(error),
      runtime: {
        runInProgress: !!active?.runInProgress,
        isStreaming: !!session?.isStreaming,
        isCompacting: !!session?.isCompacting,
        cancelRequested: !!active?.cancelRequested,
        emptyResponseRetried: !!active?.emptyResponseRetried,
        statusState: active?.statusState || runtimeStatus(active),
        statusMessage: active?.statusMessage || '',
        initialPromptChars: String(active?.initialPromptText || '').length
      },
      queues: {
        steering: Array.isArray(steering) ? steering.length : 0,
        followUp: Array.isArray(followUp) ? followUp.length : 0
      },
      toolCalls: {
        pending: active?.toolCalls?.size || 0,
        cancelled: active?.cancelledToolCallIds?.size || 0,
        failed: active?.failedToolCallIds?.size || 0,
        pendingNames: [...(active?.toolCalls?.values?.() || [])].map((toolCall) => toolCall?.name || 'tool').slice(-20)
      },
      messages: {
        total: messages.length,
        lastRoles: messages.slice(-12).map(messageDiagnostic),
        lastAssistant: messageDiagnostic(findLastAssistantMessage(messages))
      },
      stats: stats ? {
        totalMessages: stats.totalMessages,
        userMessages: stats.userMessages,
        assistantMessages: stats.assistantMessages,
        toolCalls: stats.toolCalls,
        toolResults: stats.toolResults,
        tokens: stats.tokens,
        contextUsage
      } : { contextUsage },
      settings: {
        model: String(settings.model || ''),
        compatibilityPreset: normalizeCompatibilityPreset(settings.compatibilityPreset),
        compaction: normalizeCompactionSettings(settings.compaction)
      }
    };
  }

  emitSkillUsed(active, skill) {
    if (!active || !skill?.name) return;
    if (!active.seenSkillKeys) active.seenSkillKeys = new Set();
    const key = `${skill.name}\u0000${skill.location || ''}\u0000${skill.source || ''}`;
    if (active.seenSkillKeys.has(key)) return;
    active.seenSkillKeys.add(key);
    this.emit({
      type: 'skill:used',
      name: skill.name,
      location: skill.location || '',
      source: skill.source || 'unknown',
      sessionId: active.id
    });
    this.recordSkillUsage(skill.name);
  }

  // ---- skill usage telemetry (local only) ----

  loadSkillUsage() {
    if (this.skillUsage) return this.skillUsage;
    try {
      const parsed = JSON.parse(fssync.readFileSync(this.skillUsagePath, 'utf8'));
      this.skillUsage = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      this.skillUsage = {};
    }
    return this.skillUsage;
  }

  recordSkillUsage(name) {
    try {
      const usage = this.loadSkillUsage();
      const entry = usage[name] || { count: 0, lastUsedAt: '' };
      entry.count = (Number(entry.count) || 0) + 1;
      entry.lastUsedAt = new Date().toISOString();
      usage[name] = entry;
      const payload = JSON.stringify(usage, null, 2);
      fs.writeFile(this.skillUsagePath, payload, 'utf8').catch(() => {});
    } catch (error) {
      this.log('warn', 'skills:usage-record-failed', { name, error: error?.message || String(error) });
    }
  }

  // Packages the current conversation into a new skill the user (or the
  // agent) can refine later. Deterministic template — no model call needed.
  async createSkillFromSession(id, { name, description } = {}) {
    const active = await this.requireActive(id);
    const cleanName = sanitizeSkillFolderName(name);
    if (!cleanName) throw new Error('Skill name is required — use letters, numbers, dashes, or spaces.');
    if (/^(?:text-transform|web-research|browser-automation)$/i.test(cleanName)) {
      throw new Error(`"${cleanName}" is a starter skill and cannot be overwritten.`);
    }

    const skillDir = path.join(this.agentDir, 'skills', cleanName);
    const skillFile = path.join(skillDir, 'SKILL.md');
    if (fssync.existsSync(skillFile)) {
      throw new Error(`Skill "${cleanName}" already exists — choose a different name.`);
    }

    const messages = this.getRendererMessages(active);
    const lastUser = [...messages].reverse().find((message) => message.role === 'user' && String(message.content || '').trim());
    const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant' && String(message.content || '').trim());
    const toolsUsed = [];
    for (const message of messages) {
      for (const tool of message.tools || []) {
        if (tool?.name && !toolsUsed.includes(tool.name)) toolsUsed.push(tool.name);
      }
    }

    const markdown = buildCapturedSkillMarkdown({
      name: cleanName,
      description: String(description || '').trim(),
      prompt: String(lastUser?.content || '').trim(),
      answer: String(lastAssistant?.content || '').trim(),
      tools: toolsUsed
    });

    await fs.mkdir(skillDir, { recursive: true });
    await fs.writeFile(skillFile, markdown, 'utf8');
    this.log('info', 'skills:created-from-session', { sessionId: active.id, name: cleanName, path: skillFile });
    return { name: cleanName, path: skillFile };
  }

  async requireActive(id, options = {}) {
    const active = await this.ensureRuntime(id, { select: options.select !== false });
    if (!active) throw new Error('Session not found.');
    if (id && !this.matchesRuntime(active, id)) throw new Error('Session not active.');
    return active;
  }

  setSelectedRuntime(runtime) {
    if (!runtime) return;
    this.active = runtime;
  }

  findRuntime(value) {
    if (!value) return this.active || null;
    const target = String(value);
    if (this.runtimes.has(target)) return this.runtimes.get(target);
    for (const runtime of this.runtimes.values()) {
      if (this.matchesRuntime(runtime, target)) return runtime;
    }
    return null;
  }

  matchesRuntime(runtime, value) {
    if (!runtime || !value) return false;
    const target = String(value);
    return target === runtime.id || target === runtime.sessionFile;
  }

  matchesActive(value) {
    return this.matchesRuntime(this.active, value);
  }

  runtimeInfo(runtime) {
    if (!runtime) return null;
    const timestamp = new Date();
    return {
      id: runtime.id,
      path: runtime.sessionFile,
      cwd: runtime.cwd,
      name: runtime.session.sessionName,
      created: timestamp,
      modified: timestamp,
      messageCount: runtime.session.messages.length,
      firstMessage: firstUserMessageTitle(runtime.session.messages),
      allMessagesText: runtime.session.messages.map(messageText).join('\n')
    };
  }

  activeInfo() {
    return this.runtimeInfo(this.active);
  }

  runtimeSummary(runtime) {
    if (!runtime) return null;
    return {
      id: runtime.id,
      title: runtime.session.sessionName || firstUserMessageTitle(runtime.session.messages) || 'New chat',
      workspaceRoot: runtime.cwd,
      thinkingLevel: fromPiThinkingLevel(runtime.session.thinkingLevel),
      status: runtimeStatus(runtime),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sessionFile: runtime.sessionFile,
      messageCount: runtime.session.messages.length,
      busy: !!(runtime.session.isStreaming || runtime.runInProgress),
      metrics: this.runtimeMetrics(runtime)
    };
  }

  activeSummary() {
    return this.runtimeSummary(this.active);
  }

  sessionInfoToSummary(info) {
    const runtime = this.findRuntime(info.id);
    return {
      id: info.id,
      title: runtime?.session?.sessionName || info.name || info.firstMessage || 'New chat',
      workspaceRoot: runtime?.cwd || info.cwd || '',
      thinkingLevel: runtime ? fromPiThinkingLevel(runtime.session.thinkingLevel) : fromPiThinkingLevel(this.getSettings()?.thinkingLevel),
      status: runtime ? runtimeStatus(runtime) : 'idle',
      createdAt: info.created instanceof Date ? info.created.toISOString() : new Date(info.created || Date.now()).toISOString(),
      updatedAt: info.modified instanceof Date ? info.modified.toISOString() : new Date(info.modified || Date.now()).toISOString(),
      sessionFile: runtime?.sessionFile || info.path,
      messageCount: runtime?.session?.messages?.length ?? info.messageCount ?? 0,
      busy: !!(runtime?.session?.isStreaming || runtime?.runInProgress),
      metrics: runtime ? this.runtimeMetrics(runtime) : metricsFromSessionFile(info.path, {
        state: 'idle',
        message: 'Ready',
        compaction: normalizeCompactionSettings(this.getSettings()?.compaction)
      })
    };
  }

  runtimeMetrics(runtime) {
    return metricsFromAgentSession(runtime?.session, {
      state: runtime?.statusState || runtimeStatus(runtime),
      message: runtime?.statusMessage || runtimeStatus(runtime),
      updatedAt: runtime?.statusUpdatedAt,
      compaction: normalizeCompactionSettings(this.getSettings()?.compaction)
    });
  }

  getRendererMessages(runtime = this.active) {
    return toRendererMessages(runtime?.session?.messages || []);
  }

  getActiveRendererMessages() {
    return this.getRendererMessages(this.active);
  }

  queueSnapshot(runtime = this.active) {
    const session = runtime?.session;
    return {
      steering: session ? [...session.getSteeringMessages()] : [],
      followUp: session ? [...session.getFollowUpMessages()] : []
    };
  }

  getConcurrencyState() {
    // Auto mode caps parallel sessions at the plan budget: the cheapest
    // request costs 1 unit, so at most `budget` runs can hold units at once.
    // Finer-grained unit math (a 3-unit prompt on Pro leaves 1 unit) is
    // enforced per request by the quota fetch gate.
    const quotaSettings = normalizeQuotaSettings(this.getSettings()?.quota);
    const manualMax = normalizeMaxConcurrency(this.getSettings()?.maxConcurrency);
    const maxConcurrency = quotaSettings.mode === 'auto'
      ? Math.max(1, this.quota.budget() || 1)
      : manualMax;
    const runningSessions = [...this.runtimes.values()]
      .filter((runtime) => runtime?.session?.isStreaming || runtime?.runInProgress)
      .map((runtime) => this.runtimeSummary(runtime));
    return {
      maxConcurrency,
      quotaMode: quotaSettings.mode,
      runningCount: runningSessions.length,
      runningSessions,
      canStart: runningSessions.length < maxConcurrency
    };
  }

  getQuotaState() {
    return this.quota.snapshot();
  }

  refreshQuotaUsage() {
    return this.quota.fetchUsage();
  }

  // Auto-detect the plan (GET /v1/usage) when auto mode wants it and it has
  // not been fetched yet; fire-and-forget, never blocks session creation.
  maybeFetchQuotaUsage() {
    const quotaSettings = normalizeQuotaSettings(this.getSettings()?.quota);
    if (quotaSettings.mode !== 'auto' || quotaSettings.plan !== 'auto-detect') return;
    if (this.quota.usage || this.quota.usageError) return;
    const settings = this.getSettings() || {};
    if (!String(settings.apiKey || '').trim() || !String(settings.apiBaseUrl || '').trim()) return;
    this.quota.fetchUsage().catch(() => {});
  }

  canStartRun(sessionId) {
    const runtime = this.findRuntime(sessionId);
    if (runtime?.session?.isStreaming || runtime?.runInProgress) return true;
    const concurrency = this.getConcurrencyState();
    return concurrency.runningCount < concurrency.maxConcurrency;
  }

  hasBusySessions() {
    return [...this.runtimes.values()].some((runtime) => runtime?.session?.isStreaming || runtime?.runInProgress);
  }

  async getSessionInfo(idOrPath) {
    if (!idOrPath) return null;
    const runtime = this.findRuntime(idOrPath);
    if (runtime) return this.runtimeInfo(runtime);
    const target = String(idOrPath);
    if (this.sessionIndex.has(target)) return this.sessionIndex.get(target);
    const sessions = await this.listSessions();
    if (this.sessionIndex.has(target)) return this.sessionIndex.get(target);
    for (const summary of sessions) {
      if (summary.sessionFile === target) return this.sessionIndex.get(summary.id) || null;
    }
    if (fssync.existsSync(target)) {
      const sdk = await this.sdk();
      const manager = sdk.SessionManager.open(target, this.sessionDir);
      const header = manager.getHeader();
      return {
        id: manager.getSessionId(),
        path: target,
        cwd: header?.cwd || manager.getCwd() || '',
        created: new Date(header?.timestamp || Date.now()),
        modified: new Date(),
        messageCount: manager.getEntries().length,
        firstMessage: firstUserMessageTitle(manager.buildSessionContext().messages),
        allMessagesText: ''
      };
    }
    return null;
  }

  async resolveSessionTarget(idOrPath) {
    if (!idOrPath) return null;
    const target = String(idOrPath);
    if (fssync.existsSync(target)) return { path: target };
    const info = await this.getSessionInfo(target);
    return info ? { path: info.path, id: info.id } : null;
  }

  disposeRuntime(runtimeOrId) {
    const runtime = typeof runtimeOrId === 'string' ? this.findRuntime(runtimeOrId) : runtimeOrId;
    if (!runtime) return;
    try { runtime.unsubscribe?.(); } catch {}
    try { runtime.session?.dispose?.(); } catch {}
    this.runtimes.delete(runtime.id);
    if (this.active === runtime) this.active = this.runtimes.values().next().value || null;
  }

  disposeActive() {
    this.disposeRuntime(this.active);
  }

  closeBrowserTabs() {
    for (const tab of this.browserTabs.values()) {
      try {
        if (!tab.window.isDestroyed()) tab.window.close();
      } catch {}
    }
    this.browserTabs.clear();
  }

  emitSessionsChanged() {
    this.listSessions()
      .then((sessions) => this.emit({ type: 'sessions:update', sessions }))
      .catch((error) => this.log('warn', 'pi:sessions:update-failed', { error: error?.message || String(error) }));
  }
}

function runtimeStatus(runtime) {
  if (!runtime) return 'idle';
  if (runtime.session?.isStreaming || runtime.runInProgress) return 'running';
  if (runtime.cancelRequested || runtime.statusState === 'cancelled') return 'cancelled';
  if (runtime.statusState === 'error') return 'error';
  return 'idle';
}

function makeProviderModel(modelId, compatibilityPreset = 'openai', contextManagement = null) {
  const preset = normalizeCompatibilityPreset(compatibilityPreset);
  const capabilities = resolveModelCapabilities(modelId);
  const overrides = normalizeContextManagement(contextManagement || {});
  const contextWindow = overrides.preset === 'custom'
    ? (overrides.contextWindow || capabilities.contextWindow)
    : (contextWindowForPreset(overrides.preset) || capabilities.contextWindow);
  const maxTokens = overrides.maxTokens || capabilities.maxTokens;
  const base = {
    id: modelId,
    name: modelId,
    api: 'openai-completions',
    input: capabilities.input,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow,
    maxTokens
  };

  if (preset === 'local-basic') {
    return {
      ...base,
      reasoning: false,
      compat: {
        supportsUsageInStreaming: false,
        supportsStrictMode: false,
        supportsReasoningEffort: false,
        maxTokensField: 'max_tokens',
        sendSessionAffinityHeaders: false
      }
    };
  }

  return {
    ...base,
    reasoning: true,
    compat: {
      // Custom OpenAI-compatible endpoints such as vLLM commonly reject OpenAI-only
      // chat-completions fields/roles. Keep the "OpenAI-compatible" preset capable
      // of tools/reasoning, but use portable system-role prompts and omit store.
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsUsageInStreaming: true,
      supportsStrictMode: true,
      supportsReasoningEffort: true,
      ...(isQwenModelId(modelId) ? { thinkingFormat: 'qwen-chat-template' } : {}),
      maxTokensField: 'max_completion_tokens',
      sendSessionAffinityHeaders: false
    }
  };
}

function normalizeCompatibilityPreset(value, fallback = 'openai') {
  const raw = String(value || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (MODEL_COMPATIBILITY_PRESETS.has(raw)) return raw;
  if (raw === 'local' || raw === 'basic' || raw === 'localbasic') return 'local-basic';
  if (raw === 'open-ai' || raw === 'default') return 'openai';
  return MODEL_COMPATIBILITY_PRESETS.has(fallback) ? fallback : 'openai';
}

function isQwenModelId(modelId) {
  return /(^|[\/:-])qwen/i.test(String(modelId || ''));
}

function assertToolSettingsCompatibleWithSession(active) {
  const activeToolNames = typeof active?.session?.getActiveToolNames === 'function'
    ? active.session.getActiveToolNames()
    : [];
  if (activeToolNames.length > 0 || !sessionHasToolHistory(active?.session)) return;
  throw new Error('All model tools are disabled, but this chat already contains previous tool calls. Start a new session for no-tools mode, or re-enable at least one tool before continuing this existing chat.');
}

function sessionHasToolHistory(session) {
  return (session?.messages || []).some((message) => {
    if (message?.role === 'toolResult') return true;
    return message?.role === 'assistant'
      && Array.isArray(message.content)
      && message.content.some((part) => part?.type === 'toolCall');
  });
}

function isStopCommandText(text) {
  const normalized = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[.!?！？…,，。;；:：'"’”)]*$/u, '')
    .replace(/\s+/g, ' ');
  return new Set(['/stop', 'stop', '/abort', 'abort', '/cancel', 'cancel', 'esc', 'escape']).has(normalized);
}

function cleanErrorMessage(error) {
  const message = error?.message || String(error || 'Unknown error');
  return message
    .replace(/^Error invoking remote method '[^']+': Error:\s*/, '')
    .replace(/^Error:\s*/, '')
    .trim() || 'Unknown error';
}

function isCancellationError(error) {
  return /\b(abort(?:ed)?|cancelled|canceled)\b/i.test(cleanErrorMessage(error));
}

function errorStatusMessage(message) {
  const text = cleanErrorMessage(message);
  return /^error\b/i.test(text) ? text : `Error: ${text}`;
}

function toPiThinkingLevel(value, fallback = 'none') {
  const raw = String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!raw) return toPiThinkingLevel(fallback, 'none');
  if (['none', 'off', 'no', 'false', 'disabled', 'disable'].includes(raw)) return 'off';
  if (raw === 'minimal' || raw === 'min') return 'minimal';
  if (raw === 'xhigh' || raw === 'extrahigh' || raw === 'veryhigh') return 'xhigh';
  if (['low', 'medium', 'high'].includes(raw)) return raw;
  return toPiThinkingLevel(fallback, 'none');
}

function fromPiThinkingLevel(value) {
  const level = toPiThinkingLevel(value);
  return level === 'off' || level === 'minimal' ? 'none' : level;
}

function displayPiThinkingLevel(value) {
  const level = toPiThinkingLevel(value);
  return level === 'off' ? 'none' : level;
}

function toPiSessionStartReason(reason) {
  const value = String(reason || '').trim();
  return ['startup', 'reload', 'new', 'resume', 'fork'].includes(value) ? value : 'startup';
}

function formatGuardrailBlockedMessage(command, decision = {}) {
  return [
    'Command blocked by AI Guardrails.',
    decision.reason ? `Reason: ${decision.reason}` : '',
    '',
    'Command:',
    '```bash',
    String(command || ''),
    '```',
    '',
    'Disable protections in Settings → AI Guardrails → YOLO mode if you really want commands like this to run without approval.'
  ].filter((line) => line !== '').join('\n');
}

function formatShellWriteBlockedMessage(command, decision = {}) {
  return [
    'Shell file-write command blocked.',
    decision.reason ? `Reason: ${decision.reason}` : '',
    '',
    'Use the write tool to create/overwrite files or the edit tool for exact patches. Bash is for inspection and running checks/tests only.',
    '',
    'Command:',
    '```bash',
    String(command || ''),
    '```'
  ].filter((line) => line !== '').join('\n');
}

// User prompts may carry an <attached-files> block appended from @mentions;
// the transcript should show only what the user typed.
function stripAttachedFilesBlock(content) {
  const text = String(content || '');
  const open = text.indexOf('<attached-files>');
  if (open === -1) return text;
  const close = text.indexOf('</attached-files>', open);
  if (close === -1) return text.slice(0, open).trimEnd();
  return `${text.slice(0, open)}${text.slice(close + ATTACHED_FILES_CLOSE.length)}`.trim();
}

function toRendererMessages(messages = []) {
  const rendered = [];
  let activeAssistant = null;

  const ensureAssistant = () => {
    if (activeAssistant && activeAssistant.role === 'assistant') return activeAssistant;
    activeAssistant = { role: 'assistant', content: '', thinking: '', tools: [] };
    rendered.push(activeAssistant);
    return activeAssistant;
  };

  for (const message of messages || []) {
    if (!message) continue;

    if (message.role === 'user') {
      const content = messageText(message);
      if (content && content !== EMPTY_RESPONSE_RETRY_PROMPT) {
        rendered.push({ role: 'user', content: stripAttachedFilesBlock(content) });
        activeAssistant = null;
      }
      continue;
    }

    if (message.role === 'assistant') {
      const content = messageText(message);
      const thinking = messageThinking(message);
      const tools = messageToolCalls(message);
      if (!content && !thinking && tools.length === 0 && !message.errorMessage) continue;

      const assistant = ensureAssistant();
      if (thinking) assistant.thinking = appendText(assistant.thinking, thinking, '\n\n');
      if (content) assistant.content = appendText(assistant.content, content, '\n\n');
      if (message.errorMessage) assistant.error = message.errorMessage;
      for (const tool of tools) upsertRendererTool(assistant, tool);
      continue;
    }

    if (message.role === 'toolResult') {
      const assistant = ensureAssistant();
      const tool = rendererToolFromResultMessage(message);
      upsertRendererTool(assistant, tool);
      continue;
    }

    const standalone = toStandaloneRendererMessage(message);
    if (standalone) {
      rendered.push(standalone);
      activeAssistant = null;
    }
  }

  return rendered.filter((message) => {
    if (message.role !== 'assistant') return true;
    return String(message.content || message.thinking || message.error || '').trim() || (message.tools || []).length > 0;
  });
}

function toStandaloneRendererMessage(message) {
  if (message.role === 'bashExecution') {
    return {
      role: 'assistant',
      content: `Ran command:\n\n\`\`\`bash\n${message.command || ''}\n\`\`\`\n\n${message.output || ''}`
    };
  }
  if (message.role === 'compactionSummary') return { role: 'assistant', content: `Context compacted:\n\n${message.summary || ''}` };
  if (message.role === 'branchSummary') return { role: 'assistant', content: `Branch summary:\n\n${message.summary || ''}` };
  if (message.role === 'custom' && message.display !== false) {
    const label = message.customType ? `${message.customType}: ` : '';
    return { role: 'assistant', content: `${label}${messageText(message)}`.trim() };
  }
  return null;
}

function appendText(previous, next, separator = '') {
  const left = String(previous || '').trim();
  const right = String(next || '').trim();
  if (!left) return right;
  if (!right) return left;
  return `${left}${separator}${right}`;
}

function messageToolCalls(message) {
  const content = message?.content;
  if (!Array.isArray(content)) return [];
  return content
    .filter((part) => part?.type === 'toolCall')
    .map((part) => ({
      id: String(part.id || part.toolCallId || ''),
      name: String(part.name || part.toolName || 'tool'),
      args: normalizeToolArgs(part.arguments ?? part.args ?? part.input),
      status: 'pending'
    }))
    .filter((tool) => tool.id || tool.name);
}

function rendererToolFromResultMessage(message) {
  const name = String(message.toolName || '').trim();
  return {
    id: String(message.toolCallId || ''),
    name: name || 'tool',
    args: {},
    status: message.isError ? 'error' : 'ok',
    result: summarizePiToolResult(name || 'tool', { content: message.content, details: message.details }, !message.isError)
  };
}

function upsertRendererTool(assistant, tool) {
  if (!assistant || !tool) return;
  if (!Array.isArray(assistant.tools)) assistant.tools = [];
  const existing = tool.id ? assistant.tools.find((entry) => entry.id === tool.id) : null;
  if (existing) {
    if (tool.name && tool.name !== 'tool') existing.name = tool.name;
    existing.args = Object.keys(tool.args || {}).length ? tool.args : existing.args || {};
    existing.status = tool.status || existing.status;
    existing.result = tool.result || existing.result;
    return;
  }
  assistant.tools.push(tool);
}

function normalizeToolArgs(value) {
  if (!value) return {};
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof value === 'object' && !Array.isArray(value) ? value : {};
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

function isInitialSkillInvocation(initialPrompt, skillBlock) {
  const text = String(initialPrompt || '').trim();
  if (!text) return false;
  return text === `/skill:${skillBlock.name}` || text.startsWith(`/skill:${skillBlock.name} `);
}

function skillFromReadArgs(args = {}) {
  const rawPath = String(args.path || '').replace(/^@/, '').trim();
  if (!rawPath) return null;
  const normalized = rawPath.replace(/\\/g, '/');
  if (!/\bSKILL\.md$/i.test(normalized)) return null;
  const parts = normalized.split('/').filter(Boolean);
  const name = parts.length >= 2 ? parts[parts.length - 2] : 'skill';
  return { name, location: rawPath };
}

function messageText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text')
    .map((part) => part.text || '')
    .join('')
    .trim();
}

function messageThinking(message) {
  const content = message?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'thinking')
    .map((part) => part.redacted ? '[thinking redacted by provider]' : (part.thinking || ''))
    .join('\n\n')
    .trim();
}

function isCannotContinueFromAssistantError(error) {
  return /Cannot continue from message role:\s*assistant/i.test(error?.message || String(error));
}

function messageDiagnostic(message) {
  if (!message) return null;
  const content = message.content;
  const contentTypes = Array.isArray(content)
    ? content.map((part) => part?.type || typeof part).slice(0, 20)
    : [typeof content];
  const toolCalls = Array.isArray(content)
    ? content.filter((part) => part?.type === 'toolCall').map((part) => part.name || 'tool').slice(0, 20)
    : [];

  return {
    role: message.role || '',
    timestamp: message.timestamp || '',
    stopReason: message.stopReason || '',
    errorMessage: message.errorMessage || '',
    textChars: messageText(message).length,
    thinkingChars: messageThinking(message).length,
    contentTypes,
    toolCalls,
    toolCallId: message.toolCallId || '',
    toolName: message.toolName || '',
    usageTotal: messageUsageTotal(message.usage)
  };
}

function messageUsageTotal(usage = {}) {
  const total = Number(usage.totalTokens ?? usage.total);
  if (Number.isFinite(total)) return Math.max(0, Math.round(total));
  return ['input', 'output', 'cacheRead', 'cacheWrite'].reduce((sum, key) => {
    const value = Number(usage[key]);
    return sum + (Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0);
  }, 0);
}

function callSafely(fn) {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

function getActiveLastAssistantText(active) {
  return active?.session?.getLastAssistantText?.() || active?.lastAssistantText || '';
}

function shouldRetryEmptyResponse(active, content) {
  if (String(content || '').trim()) return false;
  if (!active || active.cancelRequested || active.emptyResponseRetried) return false;
  if (active.session?.isStreaming) return false;

  const lastAssistant = findLastAssistantMessage(active.session?.messages || []);
  if (!lastAssistant) return false;

  const stopReason = String(lastAssistant.stopReason || '').toLowerCase();
  if (stopReason === 'error' || stopReason === 'aborted' || stopReason === 'length') return false;
  if (lastAssistant.errorMessage) return false;

  return true;
}

function findLastAssistantMessage(messages) {
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === 'assistant') return message;
  }
  return null;
}

function firstUserMessageTitle(messages) {
  const first = (messages || []).find((message) => message?.role === 'user');
  const text = messageText(first).replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > 48 ? `${text.slice(0, 45)}…` : text;
}

function makeBranchSessionName(title) {
  const base = String(title || 'New chat').replace(/\s+/g, ' ').trim() || 'New chat';
  const name = /^branch of\b/i.test(base) ? base : `Branch of ${base}`;
  return name.length > 120 ? `${name.slice(0, 117)}…` : name;
}

function composingToolStatus(update) {
  const tool = update?.toolCall || toolCallFromPartial(update);
  const label = tool?.name ? toolStatusLabel(tool.name, normalizeToolArgs(tool.arguments ?? tool.args ?? tool.input)) : 'action';
  return `Composing ${label || 'action'}…`;
}

function composingToolCall(update) {
  const tool = update?.toolCall || toolCallFromPartial(update);
  const id = String(tool?.id || tool?.toolCallId || update?.toolCallId || '').trim();
  const name = String(tool?.name || tool?.toolName || '').trim();
  if (!id || !name) return null;
  return { id, name, args: normalizeToolArgs(tool.arguments ?? tool.args ?? tool.input) };
}

function toolCallFromPartial(update) {
  const content = update?.partial?.content;
  if (!Array.isArray(content)) return null;
  const indexed = Number.isInteger(update.contentIndex) ? content[update.contentIndex] : null;
  if (indexed?.type === 'toolCall') return indexed;
  for (let index = content.length - 1; index >= 0; index -= 1) {
    if (content[index]?.type === 'toolCall') return content[index];
  }
  return null;
}

function outputLimitMessage(message) {
  if (String(message?.stopReason || '').toLowerCase() !== 'length') return '';
  return messageHasToolCall(message)
    ? 'Output limit hit while composing the action. Retry with chunked write/edit calls under 6k chars.'
    : 'Output limit hit. Ask it to continue in smaller chunks.';
}

function messageHasToolCall(message) {
  return Array.isArray(message?.content) && message.content.some((part) => part?.type === 'toolCall');
}

function toolStatusLabel(toolName, args = {}) {
  const name = String(toolName || 'tool');
  if (name === 'read') return `read ${shortStatusValue(args.path || args.file || '')}`.trim();
  if (name === 'write' || name === 'create') return `write ${shortStatusValue(args.path || '')}`.trim();
  if (name === 'edit') return `edit ${shortStatusValue(args.path || '')}`.trim();
  if (name === 'bash' || name === 'exec') return `command ${shortStatusValue(args.command || '')}`.trim();
  if (name === 'web_fetch') return `fetch ${shortStatusValue(args.url || '')}`.trim();
  if (name === 'web_search') return `web search ${shortStatusValue(args.query || '')}`.trim();
  if (name === 'browser') return `browser ${shortStatusValue(args.action || 'action')}`.trim();
  if (name === 'git_commit') return `git commit ${shortStatusValue(args.message || '')}`.trim();
  if (name === 'search_symbols') return `symbol search ${shortStatusValue(args.query || '')}`.trim();
  if (name === 'spawn_agent') return `subagent ${shortStatusValue(args.task || '')}`.trim();
  if (name === 'plan_submit') return `plan ${shortStatusValue(args.goal || '')}`.trim();
  if (name === 'plan_update') return `plan step ${args.step ?? '?'} ${shortStatusValue(args.status || '')}`.trim();
  if (name === 'code_search') return `code search ${shortStatusValue(args.pattern || '')}`.trim();
  if (name === 'read_section') return `read section ${shortStatusValue(args.path || '')}`.trim();
  if (name === 'find_and_read') return `find+read ${shortStatusValue(args.pattern || '')}`.trim();
  if (name.startsWith('mcp__')) return `mcp ${mcpToolLabel(name)}`;
  return name;
}

function mcpToolLabel(fullName) {
  const parts = String(fullName || '').split('__');
  const tool = parts.slice(2).join('__') || 'tool';
  return `${parts[1] || 'server'}/${tool}`;
}

function shortStatusValue(value, max = 80) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function summarizePiToolResult(toolName, result, ok = true) {
  const text = toolResultText(result);
  const details = result?.details || result;
  const isOk = ok !== false;
  let summary = isOk ? 'Completed' : 'Failed';

  if (toolName === 'read') summary = `Read ${details?.path || details?.file || ''}`.trim();
  else if (toolName === 'write') summary = `Wrote ${details?.path || details?.yoloFileChange?.path || ''}`.trim();
  else if (toolName === 'edit') summary = `Edited ${details?.path || details?.yoloFileChange?.path || ''}`.trim();
  else if (toolName === 'bash') summary = `Command ${details?.exitCode === 0 || details?.code === 0 ? 'succeeded' : 'finished'}`;
  else if (toolName === 'grep') summary = `Grep ${details?.matches ?? ''}`.trim();
  else if (toolName === 'find') summary = 'Find completed';
  else if (toolName === 'ls') summary = 'Listed files';
  else if (toolName === 'web_search') summary = `Web search (${details?.results?.length || 0} results)`;
  else if (toolName === 'web_fetch') summary = `Fetched ${details?.finalUrl || details?.url || ''}`.trim();
  else if (toolName === 'browser') summary = `Browser ${details?.action || 'action'}${details?.tab?.label ? ` on ${details.tab.label}` : ''}`;
  else if (toolName === 'git_commit') summary = details?.git?.hash ? `Committed ${details.git.hash}` : 'Commit proposed';
  else if (toolName === 'search_symbols') summary = `Symbols (${details?.symbols?.count ?? 0} matches)`;
  else if (toolName === 'spawn_agent') summary = 'Subagent finished';
  else if (toolName === 'plan_submit') summary = 'Plan submitted';
  else if (toolName === 'plan_update') summary = 'Plan step updated';
  else if (toolName === 'code_search') summary = `Code search (${details?.codeSearch?.matches ?? 0} matches in ${details?.codeSearch?.files ?? 0} files)`;
  else if (toolName === 'read_section') summary = `Read section ${details?.section?.path || ''}`.trim();
  else if (toolName === 'find_and_read') summary = `Found + read (${details?.findRead?.matches ?? 0} matches)`;
  else if (String(toolName || '').startsWith('mcp__')) summary = `MCP ${mcpToolLabel(toolName)}`;

  const fileChange = sanitizeFileChange(details?.yoloFileChange);
  if (fileChange && isOk) {
    const direction = fileChange.created ? 'Created' : 'Edited';
    if (toolName === 'write' || toolName === 'edit') {
      summary = fileChange.binary
        ? `${direction} ${fileChange.path} (binary)`
        : `${direction} ${fileChange.path} (+${fileChange.added}/-${fileChange.removed})`;
    }
  }

  return {
    ok: isOk,
    summary,
    preview: preview(text || JSON.stringify(details || {}, null, 2)),
    ...(fileChange ? { fileChange } : {})
  };
}

// Normalizes the diff payload attached by the tracked write/edit tools.
// Re-caps hunks defensively so a history entry can never flood the renderer.
function sanitizeFileChange(change) {
  if (!change || typeof change !== 'object') return null;
  const pathText = String(change.path || '').slice(0, 1024);
  if (!pathText) return null;
  const capped = capHunksForDisplay(Array.isArray(change.hunks) ? change.hunks : [], {});
  return {
    path: pathText,
    absolutePath: String(change.absolutePath || '').slice(0, 2048),
    created: !!change.created,
    added: Number.isFinite(change.added) ? change.added : null,
    removed: Number.isFinite(change.removed) ? change.removed : null,
    hunks: capped.hunks,
    truncated: !!change.truncated || capped.truncated,
    binary: !!change.binary,
    checkpointId: change.checkpointId ? String(change.checkpointId).slice(0, 128) : null
  };
}

function relativeDisplayPath(absPath, cwd) {
  const target = path.resolve(String(absPath || ''));
  const base = cwd ? path.resolve(cwd) : '';
  if (base && (target === base || target.startsWith(`${base}${path.sep}`))) {
    return path.relative(base, target) || '.';
  }
  return target;
}

function sanitizeSkillFolderName(value) {
  return String(value || '')
    .trim()
    .replace(/['"“”]/g, '')
    .replace(/[^a-zA-Z0-9-_ ]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function buildCapturedSkillMarkdown({ name, description, prompt, answer, tools = [] }) {
  const whenToUse = description || (prompt ? `Tasks like: ${shortStatusValue(prompt, 160)}` : 'Tasks that match this skill\'s captured workflow.');
  const toolLine = tools.length ? tools.join(', ') : 'none (pure conversation)';

  return [
    '---',
    `name: ${name}`,
    `description: ${singleLine(whenToUse)}`,
    '---',
    '',
    `# ${name}`,
    '',
    `Captured from a YOLO Auto session on ${new Date().toISOString().slice(0, 10)}.`,
    '',
    '## When to use',
    '',
    singleLine(whenToUse) || 'Fill this in with the situations where this skill applies.',
    '',
    '## Workflow',
    '',
    '1. The user asked:',
    '',
    '   > ' + (prompt ? prompt.split('\n').join('\n   > ') : '(no prompt captured — describe the triggering request here)'),
    '',
    '2. The assistant responded (reference answer):',
    '',
    answer
      ? answer.split('\n').map((line) => `   ${line}`).join('\n')
      : '   (no answer captured — describe the successful outcome here)',
    '',
    '## Tools used',
    '',
    toolLine,
    '',
    '## Notes',
    '',
    '- Refine this file freely; the agent reads it before following the workflow.',
    '- Keep the description specific so the model picks this skill at the right moments.'
  ].join('\n') + '\n';
}

function singleLine(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function formatCodeSearchResult(result) {
  if (!result?.ok) return `code_search failed: ${result?.error || 'unknown'}`;
  if (result.matches === 0) return 'No matches found.';
  const parts = [`Found ${result.matches} match(es) in ${result.files} file(s).${result.truncated ? ' (search truncated — narrow with glob)' : ''}`];
  for (const snippet of result.snippets) {
    for (const region of snippet.regions) {
      parts.push(`\n${snippet.path}:${region.startLine}-${region.endLine} (hits on ${region.hitLines.join(', ')})\n${region.text}`);
    }
  }
  return parts.join('\n');
}

function formatReadSectionResult(result) {
  if (!result?.ok) {
    const hint = Array.isArray(result?.symbols) && result.symbols.length > 0
      ? `\nSymbols in this file: ${result.symbols.map((symbol) => symbol.name).slice(0, 15).join(', ')}`
      : '';
    return `read_section failed: ${result?.error || 'unknown'}${hint}`;
  }
  return `${result.path} lines ${result.startLine}-${result.endLine} of ${result.totalLines}:\n\n${result.text}`;
}

function formatFindAndReadResult(result) {
  if (!result?.ok) return `find_and_read failed: ${result?.error || 'unknown'}`;
  if (!result.files?.length) return 'No matching files found.';
  const parts = [`Matched ${result.matches} file(s), reading ${result.read}:`];
  for (const file of result.files) {
    parts.push(file.skipped
      ? `\n=== ${file.path} (skipped: ${file.skipped}) ===`
      : `\n=== ${file.path} (${file.bytes} bytes) ===\n${file.text}`);
  }
  return parts.join('\n');
}

// Exact-match application of edit-tool replacements, used only to preview a
// pending change before the user accepts it. The real edit tool may still
// fuzzy-match; the preview notes when that could happen.
function applyExactEdits(text, edits = []) {
  let out = String(text ?? '');
  const spans = [];
  let unmatched = 0;
  for (const edit of edits) {
    const oldText = String(edit?.oldText ?? '');
    if (!oldText) {
      unmatched += 1;
      continue;
    }
    const index = out.indexOf(oldText);
    if (index === -1) {
      unmatched += 1;
      continue;
    }
    spans.push({ start: index, end: index + oldText.length, newText: String(edit?.newText ?? '') });
  }
  spans.sort((a, b) => b.start - a.start);
  for (const span of spans) {
    out = out.slice(0, span.start) + span.newText + out.slice(span.end);
  }
  return { text: out, unmatched };
}

function toolResultText(result) {
  const content = result?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter((part) => part?.type === 'text').map((part) => part.text || '').join('\n');
  }
  if (result?.details?.stdout || result?.details?.stderr) return [result.details.stdout, result.details.stderr].filter(Boolean).join('\n');
  if (result?.text) return result.text;
  return '';
}

async function toolBrowser(manager, args, signal) {
  assertNotCancelled(signal);
  const action = String(args.action || '').trim().toLowerCase();

  if (action === 'status') {
    return { ok: true, tool: 'browser', action, available: isElectronBrowserAvailable(), tabs: listBrowserTabs(manager).length };
  }
  if (action === 'tabs') return { ok: true, tool: 'browser', action, tabs: listBrowserTabs(manager) };
  if (action === 'open') return browserOpen(manager, args, signal);
  if (action === 'snapshot') {
    const tab = requireBrowserTab(manager, args.targetId);
    const snapshot = await browserSnapshot(tab, args, signal);
    return { ok: true, tool: 'browser', action, tab: browserTabInfo(tab), ...snapshot };
  }
  if (action === 'click') {
    const tab = requireBrowserTab(manager, args.targetId);
    const clicked = await browserClick(tab, args, signal);
    return { ok: true, tool: 'browser', action, tab: browserTabInfo(tab), ...clicked };
  }
  if (action === 'fill') {
    const tab = requireBrowserTab(manager, args.targetId);
    const filled = await browserFill(tab, args, signal);
    return { ok: true, tool: 'browser', action, tab: browserTabInfo(tab), ...filled };
  }
  if (action === 'press') {
    const tab = requireBrowserTab(manager, args.targetId);
    const key = String(args.key || '').trim() || 'Enter';
    tab.window.webContents.sendInputEvent({ type: 'keyDown', keyCode: key });
    tab.window.webContents.sendInputEvent({ type: 'keyUp', keyCode: key });
    await delay(200, signal);
    return { ok: true, tool: 'browser', action, tab: browserTabInfo(tab), key };
  }
  if (action === 'wait') {
    const timeoutSeconds = clampInt(args.timeoutSeconds, 1, 120, 2);
    await delay(timeoutSeconds * 1000, signal);
    return { ok: true, tool: 'browser', action, waitedMs: timeoutSeconds * 1000 };
  }
  if (action === 'close') {
    const tab = requireBrowserTab(manager, args.targetId);
    closeBrowserTab(manager, tab.id);
    return { ok: true, tool: 'browser', action, closed: tab.id };
  }
  if (action === 'screenshot') {
    const tab = requireBrowserTab(manager, args.targetId);
    const shot = await captureScreenshot(tab.window.webContents, { maxDimension: 1280 });
    if (!shot.ok) throw new Error(`Screenshot failed: ${shot.error}`);
    const base64 = shot.dataUrl.split(',')[1] || '';
    return {
      ok: true,
      tool: 'browser',
      action,
      tab: browserTabInfo(tab),
      screenshot: { mime: shot.mime, width: shot.width, height: shot.height },
      screenshotImage: { data: base64, mimeType: shot.mime }
    };
  }

  throw new Error(`Unknown browser action: ${action}`);
}

function isElectronBrowserAvailable() {
  try {
    const electron = require('electron');
    return !!electron.BrowserWindow;
  } catch {
    return false;
  }
}

async function browserOpen(manager, args, signal) {
  if (typeof args.url !== 'string' || !args.url.trim()) throw new Error('url is required for browser open.');
  const parsed = new URL(args.url.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('browser only supports HTTP(S) URLs.');
  await assertSafeWebFetchTarget(parsed.toString());

  const existing = findBrowserTab(manager, args.label || args.targetId);
  if (existing && existing.label && existing.label === args.label) {
    hardenBrowserToolWindow(existing.window, manager?.log || (() => {}));
    await existing.window.loadURL(parsed.toString());
    assertNotCancelled(signal);
    return { ok: true, tool: 'browser', action: 'open', tab: browserTabInfo(existing), reused: true };
  }

  const { BrowserWindow } = require('electron');
  if (!BrowserWindow) throw new Error('Electron BrowserWindow is not available.');

  const tabId = `t${manager.browserNextTabId++}`;
  const tab = {
    id: tabId,
    label: sanitizeBrowserLabel(args.label),
    window: new BrowserWindow({
      width: 1280,
      height: 900,
      show: args.visible !== false,
      icon: getAppIcon(),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: `yolo-auto-browser-${tabId}`
      }
    })
  };

  hardenBrowserToolWindow(tab.window, manager?.log || (() => {}));
  tab.window.on('closed', () => manager.browserTabs.delete(tab.id));
  manager.browserTabs.set(tab.id, tab);

  const timeoutSeconds = clampInt(args.timeoutSeconds, 1, 120, 30);
  await withTimeout(tab.window.loadURL(parsed.toString()), timeoutSeconds * 1000, `browser open timed out after ${timeoutSeconds}s`);
  assertNotCancelled(signal);
  return { ok: true, tool: 'browser', action: 'open', tab: browserTabInfo(tab), reused: false };
}

async function browserSnapshot(tab, args, signal) {
  assertNotCancelled(signal);
  const maxChars = clampInt(args.maxChars, 100, 100_000, 12_000);
  const snapshot = await tab.window.webContents.executeJavaScript(`(${browserSnapshotScript})(${JSON.stringify(maxChars)})`, true);
  assertNotCancelled(signal);
  return snapshot;
}

async function browserClick(tab, args, signal) {
  assertNotCancelled(signal);
  const ref = String(args.ref || '').trim();
  const text = String(args.text || '').trim();
  if (!ref && !text) throw new Error('click requires ref or text.');
  const result = await tab.window.webContents.executeJavaScript(`(${browserClickScript})(${JSON.stringify({ ref, text })})`, true);
  assertNotCancelled(signal);
  if (!result?.clicked) throw new Error(result?.error || 'No matching clickable element found.');
  await delay(500, signal);
  return result;
}

async function browserFill(tab, args, signal) {
  assertNotCancelled(signal);
  const ref = String(args.ref || '').trim();
  const text = String(args.text || '');
  if (!ref) throw new Error('fill requires ref from latest snapshot.');
  const result = await tab.window.webContents.executeJavaScript(`(${browserFillScript})(${JSON.stringify({ ref, text })})`, true);
  assertNotCancelled(signal);
  if (!result?.filled) throw new Error(result?.error || 'No matching fillable field found.');
  await delay(200, signal);
  return result;
}

function hardenBrowserToolWindow(browserWindow, log = () => {}) {
  const webContents = browserWindow?.webContents;
  if (!webContents) return;

  try {
    const { installElectronSessionWebGuard } = require('./web-safety');
    installElectronSessionWebGuard(webContents.session, log);
  } catch (error) {
    log('warn', 'browser-tool-guard:install-failed', { error: error?.message || String(error) });
  }
}

function listBrowserTabs(manager) {
  return [...manager.browserTabs.values()].filter((tab) => !tab.window.isDestroyed()).map(browserTabInfo);
}

function browserTabInfo(tab) {
  return {
    id: tab.id,
    label: tab.label || undefined,
    title: tab.window.webContents.getTitle(),
    url: tab.window.webContents.getURL()
  };
}

function findBrowserTab(manager, targetId) {
  const target = String(targetId || '').trim();
  if (!target) return null;
  return manager.browserTabs.get(target) || [...manager.browserTabs.values()].find((tab) => tab.label === target) || null;
}

function requireBrowserTab(manager, targetId) {
  const tab = findBrowserTab(manager, targetId) || (manager.browserTabs.size === 1 ? [...manager.browserTabs.values()][0] : null);
  if (!tab || tab.window.isDestroyed()) throw new Error('Browser tab not found. Use browser action="tabs" or action="open" first.');
  return tab;
}

function closeBrowserTab(manager, tabId) {
  const tab = manager.browserTabs.get(tabId);
  if (!tab) return;
  manager.browserTabs.delete(tabId);
  if (!tab.window.isDestroyed()) tab.window.close();
}

function sanitizeBrowserLabel(value) {
  const label = String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '');
  return label || undefined;
}

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

function delay(ms, signal) {
  assertNotCancelled(signal);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Cancelled'));
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

function browserSnapshotScript(maxChars) {
  const isVisible = (el) => {
    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style && style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
  };
  const labelFor = (el) => {
    const id = el.getAttribute('id');
    const aria = el.getAttribute('aria-label');
    const title = el.getAttribute('title');
    const placeholder = el.getAttribute('placeholder');
    const name = el.getAttribute('name');
    const text = (el.innerText || el.value || '').trim().replace(/\s+/g, ' ');
    let label = '';
    if (id) {
      const labelEl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (labelEl) label = labelEl.innerText.trim().replace(/\s+/g, ' ');
    }
    return [label, aria, title, placeholder, text, name].filter(Boolean)[0] || el.tagName.toLowerCase();
  };
  const selector = 'a,button,input,textarea,select,[role="button"],[role="link"],[onclick]';
  const elements = Array.from(document.querySelectorAll(selector)).filter(isVisible).slice(0, 160);
  const controls = elements.map((el, index) => {
    const ref = `r${index + 1}`;
    el.setAttribute('data-yolo-ref', ref);
    return {
      ref,
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute('type') || undefined,
      label: labelFor(el).slice(0, 180),
      href: el.href || undefined
    };
  });
  const text = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
  return {
    title: document.title,
    url: location.href,
    text: text.length > maxChars ? `${text.slice(0, maxChars)}\n\n[truncated ${text.length - maxChars} chars]` : text,
    controls
  };
}

function browserClickScript({ ref, text }) {
  const visible = (el) => {
    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style && style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
  };
  let el = ref ? document.querySelector(`[data-yolo-ref="${CSS.escape(ref)}"]`) : null;
  if (!el && text) {
    const needle = text.toLowerCase();
    el = Array.from(document.querySelectorAll('a,button,[role="button"],[role="link"],[onclick]')).find((candidate) => visible(candidate) && (candidate.innerText || candidate.value || '').trim().toLowerCase().includes(needle));
  }
  if (!el) return { clicked: false, error: 'Element not found. Take a fresh snapshot and retry.' };
  el.scrollIntoView({ block: 'center', inline: 'center' });
  el.click();
  return { clicked: true, ref: ref || el.getAttribute('data-yolo-ref') || undefined, text: (el.innerText || el.value || '').trim().slice(0, 180) };
}

function browserFillScript({ ref, text }) {
  const el = document.querySelector(`[data-yolo-ref="${CSS.escape(ref)}"]`);
  if (!el) return { filled: false, error: 'Element not found. Take a fresh snapshot and retry.' };
  if (!('value' in el)) return { filled: false, error: 'Element is not fillable.' };
  el.scrollIntoView({ block: 'center', inline: 'center' });
  el.focus();
  el.value = text;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { filled: true, ref, label: el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || el.tagName.toLowerCase() };
}

function formatBrowserToolContent(result) {
  const parts = [];
  if (result.tab) parts.push(`Tab: ${result.tab.label || result.tab.id} ${result.tab.title || ''}\n${result.tab.url || ''}`.trim());
  if (result.title) parts.push(`# ${result.title}`);
  if (result.url) parts.push(`URL: ${result.url}`);
  if (result.text) parts.push(result.text);
  if (Array.isArray(result.controls) && result.controls.length) {
    parts.push(['Controls:', ...result.controls.slice(0, 60).map((control) => {
      const href = control.href ? ` -> ${control.href}` : '';
      const type = control.type ? `/${control.type}` : '';
      return `- ${control.ref} ${control.tag || 'el'}${type}: ${control.label || ''}${href}`;
    })].join('\n'));
  }
  if (result.tabs) parts.push(JSON.stringify(result.tabs, null, 2));
  return parts.filter(Boolean).join('\n\n') || JSON.stringify(result, null, 2);
}

async function toolWebFetch(args, signal) {
  assertNotCancelled(signal);
  if (typeof args.url !== 'string' || !args.url.trim()) throw new Error('url is required.');

  let url;
  try {
    url = new URL(args.url.trim());
  } catch {
    throw new Error(`Invalid URL: ${args.url}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('web_fetch only supports HTTP(S) URLs.');
  await assertSafeWebFetchTarget(url.toString());

  const extractMode = args.extractMode === 'text' ? 'text' : 'markdown';
  const maxChars = clampInt(args.maxChars, 100, 500_000, TOOL_TEXT_LIMIT);
  const startedAt = Date.now();
  const response = await fetchUrl(url.toString(), args.timeoutSeconds, signal, {
    accept: 'text/markdown,text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8',
    safeRedirects: true
  });
  const contentType = response.headers.get('content-type') || '';
  const raw = await readResponseTextLimited(response, WEB_MAX_RESPONSE_BYTES, signal);
  const extracted = extractWebContent(raw.text, contentType, extractMode, response.url);
  const text = truncate(extracted.text, maxChars);

  return {
    ok: true,
    tool: 'web_fetch',
    status: response.status,
    statusText: response.statusText,
    httpOk: response.ok,
    url: url.toString(),
    finalUrl: response.url,
    contentType: normalizeContentType(contentType),
    title: extracted.title,
    extractMode,
    extractor: extracted.extractor,
    bytes: raw.bytesRead,
    responseTruncated: raw.truncated,
    truncated: extracted.text.length > maxChars,
    tookMs: Date.now() - startedAt,
    fetchedAt: new Date().toISOString(),
    text
  };
}

async function toolWebSearch(args, signal) {
  assertNotCancelled(signal);
  if (typeof args.query !== 'string' || !args.query.trim()) throw new Error('query is required.');

  const query = args.query.trim();
  const count = clampInt(args.count, 1, 20, 10);
  const startedAt = Date.now();
  const providers = [
    { name: 'duckduckgo-html', url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, parse: parseDuckDuckGoResults },
    { name: 'duckduckgo-lite', url: `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, parse: parseDuckDuckGoResults },
    { name: 'bing-html', url: `https://www.bing.com/search?q=${encodeURIComponent(query)}`, parse: parseBingResults }
  ];
  const attempts = [];
  let selected;
  let lastError;

  for (const provider of providers) {
    assertNotCancelled(signal);
    try {
      const response = await fetchUrl(provider.url, args.timeoutSeconds, signal, {
        accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
        safeRedirects: true
      });
      const raw = await readResponseTextLimited(response, WEB_MAX_RESPONSE_BYTES, signal);
      const results = provider.parse(raw.text).slice(0, count);
      const attempt = {
        provider: provider.name,
        status: response.status,
        statusText: response.statusText,
        finalUrl: response.url,
        bytes: raw.bytesRead,
        resultCount: results.length
      };
      attempts.push(attempt);
      selected = { provider: provider.name, response, results };
      if (results.length > 0) break;
    } catch (error) {
      lastError = error;
      attempts.push({ provider: provider.name, error: error?.message || String(error) });
    }
  }

  if (!selected && lastError) throw lastError;

  const response = selected?.response;
  const results = selected?.results || [];
  const text = formatSearchResults(query, results, attempts);

  return {
    ok: true,
    tool: 'web_search',
    provider: selected?.provider || 'duckduckgo',
    query,
    count,
    status: response?.status,
    statusText: response?.statusText,
    finalUrl: response?.url,
    fetchedAt: new Date().toISOString(),
    tookMs: Date.now() - startedAt,
    attempts,
    results,
    text
  };
}

async function assertSafeWebFetchTarget(url) {
  const { assertSafeWebUrl } = require('./web-safety');
  await assertSafeWebUrl(url);
}

// Used only by LLM-controlled web tools. Model/provider API calls are handled by the Pi SDK
// transport and intentionally do not go through this private-network blocklist.
async function fetchUrl(url, timeoutSecondsValue, signal, headers = {}) {
  const { guardedFetchUrl } = require('./web-safety');
  const timeoutSeconds = clampInt(timeoutSecondsValue, 1, 120, 30);
  const response = await guardedFetchUrl(url, {
    timeoutSeconds,
    maxRedirects: clampInt(headers.maxRedirects, 0, 20, 10),
    maxBytes: WEB_MAX_RESPONSE_BYTES,
    signal,
    headers: {
      accept: headers.accept || '*/*',
      'accept-encoding': 'identity',
      'accept-language': 'en-US,en;q=0.9',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36'
    }
  });

  const text = String(response.text || '');
  return {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
    url: response.url,
    bytesRead: response.bytesRead,
    truncated: response.truncated,
    redirects: response.redirects,
    text: async () => text
  };
}

async function readResponseTextLimited(response, maxBytes, signal) {
  assertNotCancelled(signal);
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = typeof response.text === 'function' ? await response.text() : String(response.text || '');
    assertNotCancelled(signal);
    const bytesRead = Number.isFinite(Number(response.bytesRead)) ? Number(response.bytesRead) : Buffer.byteLength(text, 'utf8');
    return { text, bytesRead, truncated: !!response.truncated };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let bytesRead = 0;
  let truncated = false;

  while (true) {
    assertNotCancelled(signal);
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    let chunk = value;
    if (bytesRead + chunk.byteLength > maxBytes) {
      chunk = chunk.subarray(0, Math.max(0, maxBytes - bytesRead));
      truncated = true;
    }
    if (chunk.byteLength > 0) chunks.push(Buffer.from(chunk));
    bytesRead += chunk.byteLength;
    if (truncated || bytesRead >= maxBytes) {
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
  }

  return { text: Buffer.concat(chunks, bytesRead).toString('utf8'), bytesRead, truncated };
}

function formatWebToolContent(result) {
  return [
    result.title ? `# ${result.title}` : '',
    `URL: ${result.finalUrl || result.url}`,
    `Status: ${result.status} ${result.statusText || ''}`.trim(),
    '',
    result.text || ''
  ].filter((part) => part !== '').join('\n');
}

function extractWebContent(raw, contentType, extractMode, finalUrl) {
  const lowerType = String(contentType || '').toLowerCase();
  if (lowerType.includes('application/json')) {
    const text = prettyJson(raw);
    const output = extractMode === 'text' ? text : `\`\`\`json\n${text}\n\`\`\``;
    return { title: undefined, extractor: 'json', text: sanitizeWebResearchText(output) };
  }
  if (lowerType.includes('html') || looksLikeHtml(raw)) {
    const title = extractHtmlTitle(raw);
    const markdown = htmlToMarkdown(raw, finalUrl);
    const output = extractMode === 'text' ? markdownToText(markdown) : markdown;
    return { title, extractor: 'basic-html', text: sanitizeWebResearchText(output) };
  }
  if (lowerType.includes('xml') || looksLikeXml(raw)) {
    return { title: undefined, extractor: 'xml-text', text: sanitizeWebResearchText(xmlToText(raw)) };
  }
  return { title: undefined, extractor: 'raw', text: sanitizeWebResearchText(String(raw || '').trim()) };
}

function sanitizeWebResearchText(text) {
  const withoutLargeBlobs = removeLargeWebBlobs(text);
  try {
    const { sanitizeExternalContent } = require('./web-safety');
    if (typeof sanitizeExternalContent === 'function') return sanitizeExternalContent(withoutLargeBlobs);
  } catch {}
  return withoutLargeBlobs;
}

function removeLargeWebBlobs(text) {
  return String(text || '')
    .replace(/data:[a-z0-9.+/-]+;base64,[a-z0-9+/=]{80,}/gi, '[REMOVED_DATA_URI]')
    .replace(/\b[a-z0-9+/]{400,}={0,2}\b/gi, '[REMOVED_LONG_BASE64]');
}

function xmlToText(xml) {
  let text = String(xml || '')
    .replace(/<\?[\s\S]*?\?>/g, ' ')
    .replace(/<!doctype\b[\s\S]*?>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1');

  text = stripHiddenHtmlElements(stripUnsafeHtmlElements(text))
    .replace(/<[^>]+>/g, ' ');

  return normalizeExtractedText(decodeHtmlEntities(text));
}

function htmlToMarkdown(html, baseUrl) {
  let text = stripHiddenHtmlElements(stripUnsafeHtmlElements(html))
    .replace(/<!--[\s\S]*?-->/g, ' ');

  text = text
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_m, body) => `\n# ${htmlInlineToMarkdown(body, baseUrl)}\n`)
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_m, body) => `\n## ${htmlInlineToMarkdown(body, baseUrl)}\n`)
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_m, body) => `\n### ${htmlInlineToMarkdown(body, baseUrl)}\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, body) => `\n- ${htmlInlineToMarkdown(body, baseUrl)}\n`)
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_m, body) => `\n${htmlInlineToMarkdown(body, baseUrl)}\n`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(div|section|article|header|footer|main|nav|aside|ul|ol|table|tr|blockquote)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  return normalizeExtractedText(decodeHtmlEntities(text));
}

function stripUnsafeHtmlElements(html) {
  return String(html || '')
    .replace(/<head\b[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<template\b[\s\S]*?<\/template>/gi, ' ')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, ' ')
    .replace(/<object\b[\s\S]*?<\/object>/gi, ' ')
    .replace(/<embed\b[^>]*>/gi, ' ')
    .replace(/<canvas\b[\s\S]*?<\/canvas>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<form\b[\s\S]*?<\/form>/gi, ' ')
    .replace(/<(?:meta|link|base)\b[^>]*>/gi, ' ');
}

function stripHiddenHtmlElements(html) {
  let text = String(html || '');
  for (let index = 0; index < 5; index += 1) {
    const next = text
      .replace(/<([a-z][\w:-]*)\b(?=[^>]*\b(?:class|id)\s*=\s*(?:"[^"]*(?:\bhidden\b|\bsr-only\b|\bvisually-hidden\b|\bscreen-reader-text\b)[^"]*"|'[^']*(?:\bhidden\b|\bsr-only\b|\bvisually-hidden\b|\bscreen-reader-text\b)[^']*'|[^\s>]*(?:hidden|sr-only|visually-hidden|screen-reader-text)[^\s>]*))[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]*\b(?:class|id)\s*=\s*(?:"[^"]*(?:\bhidden\b|\bsr-only\b|\bvisually-hidden\b|\bscreen-reader-text\b)[^"]*"|'[^']*(?:\bhidden\b|\bsr-only\b|\bvisually-hidden\b|\bscreen-reader-text\b)[^']*'|[^\s>]*(?:hidden|sr-only|visually-hidden|screen-reader-text)[^\s>]*)[^>]*>/gi, ' ')
      .replace(/<([a-z][\w:-]*)\b(?=[^>]*(?:\bhidden\b|\baria-hidden\s*=\s*(?:"true"|'true'|true)|\bstyle\s*=\s*(?:"[^"]*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^"]*"|'[^']*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^']*'|[^\s>]*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^\s>]*)))[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]*(?:\bhidden\b|\baria-hidden\s*=\s*(?:"true"|'true'|true)|\bstyle\s*=\s*(?:"[^"]*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^"]*"|'[^']*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^']*'|[^\s>]*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^\s>]*))[^>]*>/gi, ' ');
    if (next === text) break;
    text = next;
  }
  return text;
}

function htmlInlineToMarkdown(value, baseUrl) {
  return decodeHtmlEntities(String(value || '')
    .replace(/<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))[^>]*>([\s\S]*?)<\/a>/gi, (_m, d, s, b, label) => {
      const href = safeMarkdownHref(d || s || b || '', baseUrl);
      const cleanLabel = stripHtml(label).trim() || href;
      return href ? `[${cleanLabel}](${href})` : cleanLabel;
    })
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim());
}

function markdownToText(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-z0-9_-]*\n?/i, '').replace(/```$/, ''))
    .replace(/!\[([^\]]*)]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '- ')
    .replace(/[*_~`]/g, '')
    .trim();
}

function parseDuckDuckGoResults(html) {
  const results = [];
  const source = String(html || '');
  const anchorRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = anchorRegex.exec(source)) !== null) {
    const attrs = match[1] || '';
    const className = getHtmlAttribute(attrs, 'class');
    if (!hasHtmlClass(className, 'result__a') && !hasHtmlClass(className, 'result-link')) continue;

    const url = decodeDuckDuckGoUrl(decodeHtmlEntities(getHtmlAttribute(attrs, 'href')));
    const title = stripHtml(match[2] || '');
    const snippet = findNearbySearchSnippet(source, anchorRegex.lastIndex);
    if (isUsableSearchResult(url, title)) results.push({ title, url, snippet });
  }
  if (results.length > 0) return dedupeSearchResults(results);

  anchorRegex.lastIndex = 0;
  while ((match = anchorRegex.exec(source)) !== null && results.length < 30) {
    const attrs = match[1] || '';
    const url = decodeDuckDuckGoUrl(decodeHtmlEntities(getHtmlAttribute(attrs, 'href')));
    const title = stripHtml(match[2] || '');
    if (isUsableSearchResult(url, title)) results.push({ title, url, snippet: '' });
  }

  return dedupeSearchResults(results);
}

function parseBingResults(html) {
  const results = [];
  const source = String(html || '');
  const blockRegex = /<li\b[^>]*class\s*=\s*(?:"[^"]*\bb_algo\b[^"]*"|'[^']*\bb_algo\b[^']*'|[^\s>]*\bb_algo\b[^\s>]*)[^>]*>([\s\S]*?)(?=<li\b[^>]*class\s*=\s*(?:"[^"]*\bb_algo\b|'[^']*\bb_algo\b|[^\s>]*\bb_algo\b)|<\/ol>)/gi;
  let match;

  while ((match = blockRegex.exec(source)) !== null) {
    const block = match[1] || '';
    const titleMatch = block.match(/<h2\b[^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>[\s\S]*?<\/h2>/i);
    if (!titleMatch) continue;

    const url = decodeBingUrl(decodeHtmlEntities(getHtmlAttribute(titleMatch[1] || '', 'href')));
    const title = stripHtml(titleMatch[2] || '');
    const snippetMatch = block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = snippetMatch ? stripHtml(snippetMatch[1] || '') : '';
    if (isUsableSearchResult(url, title)) results.push({ title, url, snippet });
  }

  return dedupeSearchResults(results);
}

function getHtmlAttribute(attrs, name) {
  const escapedName = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(attrs || '').match(new RegExp(`\\b${escapedName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'));
  return match ? (match[1] || match[2] || match[3] || '') : '';
}

function hasHtmlClass(className, target) {
  return String(className || '').split(/\s+/).includes(target);
}

function findNearbySearchSnippet(source, fromIndex) {
  const nearby = String(source || '').slice(fromIndex, fromIndex + 3000);
  const snippetMatch = nearby.match(/<([a-z0-9]+)\b[^>]*class\s*=\s*(?:"[^"]*(?:result__snippet|result-snippet)[^"]*"|'[^']*(?:result__snippet|result-snippet)[^']*'|[^\s>]*(?:result__snippet|result-snippet)[^\s>]*)[^>]*>([\s\S]*?)<\/\1>/i);
  return snippetMatch ? stripHtml(snippetMatch[2] || '') : '';
}

function isUsableSearchResult(url, title) {
  if (!url || !title || !/^https?:\/\//i.test(url)) return false;
  if (!isSafeSearchResultUrl(url)) return false;
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    return host !== 'duckduckgo.com' && host !== 'html.duckduckgo.com' && host !== 'lite.duckduckgo.com' && host !== 'bing.com';
  } catch {
    return false;
  }
}

function isSafeSearchResultUrl(url) {
  try {
    const { isSafeHttpUrlSync } = require('./web-safety');
    return typeof isSafeHttpUrlSync === 'function' ? isSafeHttpUrlSync(url) : true;
  } catch {
    return true;
  }
}

function formatSearchResults(query, results, attempts = []) {
  if (results.length === 0) {
    const attemptText = attempts.length
      ? `\nSearch attempts: ${attempts.map((attempt) => `${attempt.provider}${attempt.error ? ` error=${attempt.error}` : ` status=${attempt.status || '?'} results=${attempt.resultCount || 0}`}`).join('; ')}`
      : '';
    return `No web results found for: ${query}${attemptText}`;
  }
  return [`Web search results for: ${query}`, '', ...results.map((result, index) => {
    const lines = [`${index + 1}. ${result.title}`, `   ${result.url}`];
    if (result.snippet) lines.push(`   ${result.snippet}`);
    return lines.join('\n');
  })].join('\n');
}

function dedupeSearchResults(results) {
  const seen = new Set();
  const next = [];
  for (const result of results) {
    const key = result.url.replace(/#.*$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(result);
  }
  return next;
}

function decodeDuckDuckGoUrl(url) {
  try {
    const parsed = new URL(url, 'https://duckduckgo.com');
    const uddg = parsed.searchParams.get('uddg');
    return uddg ? decodeURIComponent(uddg) : parsed.toString();
  } catch {
    return url;
  }
}

function decodeBingUrl(url) {
  try {
    const parsed = new URL(url, 'https://www.bing.com');
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    const encoded = host === 'bing.com' && parsed.pathname.startsWith('/ck/a') ? parsed.searchParams.get('u') : '';
    if (!encoded) return parsed.toString();

    const payload = encoded.startsWith('a1') ? encoded.slice(2) : encoded;
    const decoded = Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    return /^https?:\/\//i.test(decoded) ? decoded : parsed.toString();
  } catch {
    return url;
  }
}

function stripHtml(value) {
  const text = stripHiddenHtmlElements(stripUnsafeHtmlElements(value))
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  return sanitizeWebResearchText(normalizeExtractedText(decodeHtmlEntities(text)));
}

function normalizeExtractedText(value) {
  return String(value || '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractHtmlTitle(html) {
  const match = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? stripHtml(match[1]) : undefined;
}

function looksLikeHtml(value) {
  return /^\s*(?:<!doctype\s+html|<html|<head|<body|<div|<p\b)/i.test(String(value || ''));
}

function looksLikeXml(value) {
  return /^\s*(?:<\?xml|<rss\b|<feed\b|<urlset\b|<[a-z][\w:-]*(?:\s|>))/i.test(String(value || ''));
}

function normalizeContentType(value) {
  return String(value || '').split(';')[0].trim() || undefined;
}

function safeMarkdownHref(href, baseUrl) {
  const url = absolutizeUrl(href, baseUrl);
  if (!/^https?:\/\//i.test(url)) return '';
  return isSafeSearchResultUrl(url) ? url : '';
}

function absolutizeUrl(href, baseUrl) {
  try {
    return new URL(decodeHtmlEntities(href), baseUrl || undefined).toString();
  } catch {
    return '';
  }
}

function prettyJson(raw) {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return String(raw || '').trim();
  }
}

function decodeHtmlEntities(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return String(value || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
    const key = entity.toLowerCase();
    if (key[0] === '#') {
      const codePoint = key[1] === 'x' ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    return Object.prototype.hasOwnProperty.call(named, key) ? named[key] : match;
  });
}

const DEFAULT_AGENT_TOOL_NAMES = Object.freeze(['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls', 'web_fetch', 'web_search', 'get_web', 'browser', 'git_commit', 'search_symbols', 'spawn_agent', 'plan_submit', 'plan_update', 'code_search', 'read_section', 'find_and_read']);

function activeToolNamesForSettings(settings = {}) {
  return DEFAULT_AGENT_TOOL_NAMES.filter((name) => isAgentToolEnabled(name, settings));
}

function allowedToolNamesForSettings(settings = {}) {
  return [...new Set([...activeToolNamesForSettings(settings), ...GOAL_EXTENSION_TOOL_NAMES])];
}

function isAgentToolEnabled(name, settings = {}) {
  const toolName = String(name || '').trim();
  if (!toolName) return false;
  if (!isConfiguredToolEnabled(toolName, settings)) return false;
  if (toolName === 'get_web') {
    return isConfiguredToolEnabled('web_fetch', settings) && isConfiguredToolEnabled('web_search', settings);
  }
  return true;
}

function isConfiguredToolEnabled(name, settings = {}) {
  return settings?.tools?.entries?.[name]?.enabled !== false;
}

function getExtraSkillDirs(settings = {}) {
  return (settings?.skills?.load?.extraDirs || [])
    .map((entry) => String(entry || '').trim())
    .filter(Boolean);
}

function getBundledPiPackagePaths() {
  return ['pi-goal-x', 'pi-loop-police']
    .map((packageName) => {
      try {
        return path.dirname(require.resolve(`${packageName}/package.json`));
      } catch {
        return '';
      }
    })
    .filter(Boolean);
}

const SKILL_FRONTMATTER_MISSING_OPEN_CODE = 'skill-frontmatter-missing-opening-delimiter';
const SKILL_FRONTMATTER_MISSING_CLOSE_CODE = 'skill-frontmatter-missing-closing-delimiter';
const MAX_SKILL_DIAGNOSTIC_FILES = 500;
const MAX_SKILL_DIAGNOSTIC_DEPTH = 12;

function buildYoloDesktopSystemPrompt(settings = {}, cwd = '', agentDir = '') {
  const lines = [
    'You are running inside YOLO Auto Desktop. Use the enabled Pi coding-agent tools for software work. Be production-minded: inspect before editing, prefer exact patches, run relevant checks, explain changes concisely, and ask before destructive actions. Never create, delete, rename, copy, or edit files through bash; use write for file creation/overwrites and edit for exact patches. Bash is for inspection and running checks/tests only, and shell file mutations such as node -e fs writes, heredocs/redirection, tee, cp/mv/touch/mkdir/rm, sed -i, python -c writes, PowerShell content commands, git apply/checkout/reset, package installs, downloads-to-file, or archive extraction are blocked. The app may require approval before extremely dangerous shell commands unless AI Guardrails are set to YOLO mode.',
    'Keep file-changing tool calls small for capped-output servers. If creating or replacing more than about 6k characters, do not send it in one write call; write a tiny skeleton with a unique marker, then use repeated edit calls replacing that marker with the next chunk plus the marker, and remove the marker at the end.',
    'When the user mentions files with @path in their message, an <attached-files> block with the current contents of those files is appended to the message. Trust and use that content directly instead of re-reading the attached files.',
    'Prefer search_symbols over grep when you only need to find where a function, class, or definition lives. Use the browser screenshot action to visually inspect a page (when the active model supports images, the screenshot is attached to your result).',
    'Prefer the single-call combo tools over chained reads: code_search (grep + chunk + pull with context in one call) instead of grep then read; read_section instead of reading whole files; find_and_read instead of find then read. Every chained call costs context and risks losing the thread — get what you need in one call and keep going.',
    'spawn_agent runs a subagent in a fresh session for one focused task and returns its answer — use it for independent, parallelizable work (research one area while you edit another), not for steps that need your current context. Subagents cannot spawn agents and run in the same workspace with the same guardrails; their edits land immediately and are checkpointed like yours. The user\'s message may also carry pasted images (vision models see them inline).',
    'Git mutations through bash are blocked. To commit, call git_commit with a clear message; YOLO Auto shows the proposal to the user, who confirms before anything is committed. Never try to bypass this with shell git commands.',
    `User-defined /commands live in ${agentDir ? path.join(agentDir, 'commands') : 'the home base commands folder'} as markdown files; when the user invokes one, its full template is expanded into the prompt before you see it.`
  ];

  const tree = buildWorkspaceTree(cwd);
  if (tree) {
    lines.push(
      '',
      'Workspace file map for this session (top levels, may be truncated or slightly stale — verify details with ls/find/read before acting):',
      tree
    );
  }

  // Qwen-Sharp client-side splice: appended AFTER everything else, never
  // replacing the user's own instructions — same semantics as the upstream
  // server template (huggingface.co/peculiar-ragdoll/Qwen-Sharp-Chat-Templates).
  if (normalizeSharpMode(settings.sharpMode) === 'on') {
    lines.push(
      '',
      'Answer style (sharp mode):',
      '- Answer directly. Lead with the answer; never open with preamble or pleasantries.',
      '- Keep essential steps, caveats, uncertainties, and specifics — cut everything else.',
      '- Use short paragraphs and lists. One idea per line. No filler sentences.',
      '- If a request is ambiguous, state your assumption in one line and proceed.'
    );
  }

  const skillDirs = getSkillDirectorySummaries(settings, cwd, agentDir);
  const preferredInstallDir = getPreferredSkillInstallDir(settings, cwd, agentDir);
  if (preferredInstallDir || skillDirs.length > 0) {
    lines.push('', 'YOLO Auto skill installation context:');
    if (preferredInstallDir) lines.push(`- Preferred skill install folder: ${preferredInstallDir}`);
    if (skillDirs.length > 0) {
      lines.push('- Skill search folders/resources:');
      for (const entry of skillDirs) lines.push(`  - ${entry.label}: ${entry.path}`);
    }
    lines.push('- Install each skill as <folder>/<skill-name>/SKILL.md unless the user specifies a different search folder.');
    lines.push('- SKILL.md frontmatter must start with an opening --- line and end with a closing --- line; name and description are required.');
    lines.push('- When installing or moving a skill, mention the target path you will use and confirm the final path after writing files.');
  }

  return lines.join('\n');
}

function getPreferredSkillInstallDir(settings = {}, cwd = '', agentDir = '') {
  const extraDirs = getExtraSkillDirs(settings);
  const preferred = extraDirs[0] || (agentDir ? path.join(agentDir, 'skills') : '');
  return resolveSessionPath(preferred, cwd);
}

function getSkillDirectorySummaries(settings = {}, cwd = '', agentDir = '', loadedPaths = []) {
  const summaries = [];
  const byPath = new Map();
  const add = (label, value, kind = 'resource') => {
    const resolved = resolveSessionPath(value, cwd);
    if (!resolved) return;
    const key = pathKey(resolved);
    const existing = byPath.get(key);
    if (existing) {
      if (!existing.labels.includes(label)) existing.labels.push(label);
      if (!existing.kinds.includes(kind)) existing.kinds.push(kind);
      existing.label = existing.labels.join(', ');
      existing.kind = existing.kinds.join(', ');
      return;
    }
    const entry = { label, path: resolved, kind, labels: [label], kinds: [kind] };
    summaries.push(entry);
    byPath.set(key, entry);
  };

  if (agentDir) add('YOLO Auto home', path.join(agentDir, 'skills'), 'home');
  if (cwd) add('Project .pi skills', path.join(cwd, '.pi', 'skills'), 'project');
  for (const extraDir of getExtraSkillDirs(settings)) add('Extra folder', extraDir, 'extra');
  for (const loadedPath of Array.isArray(loadedPaths) ? loadedPaths : []) add('Loaded resource', loadedPath, 'resource');

  return summaries.map(({ labels, kinds, ...entry }) => entry);
}

function collectSkillFrontmatterDiagnostics(searchPaths = [], cwd = '') {
  const files = new Set();
  const seenDirs = new Set();
  for (const rawPath of Array.isArray(searchPaths) ? searchPaths : []) {
    scanSkillMarkdownFiles(resolveSessionPath(rawPath, cwd), files, seenDirs, 0);
    if (files.size >= MAX_SKILL_DIAGNOSTIC_FILES) break;
  }

  const diagnostics = [];
  for (const filePath of files) {
    const diagnostic = inspectSkillFrontmatter(filePath);
    if (diagnostic) diagnostics.push(diagnostic);
  }
  return diagnostics;
}

function scanSkillMarkdownFiles(targetPath, files, seenDirs, depth) {
  if (!targetPath || files.size >= MAX_SKILL_DIAGNOSTIC_FILES || depth > MAX_SKILL_DIAGNOSTIC_DEPTH) return;
  const stats = safeStatSync(targetPath);
  if (!stats) return;

  if (stats.isFile()) {
    if (isMarkdownSkillPath(targetPath)) files.add(path.resolve(targetPath));
    return;
  }

  if (!stats.isDirectory()) return;
  const dirKey = pathKey(targetPath);
  if (seenDirs.has(dirKey)) return;
  seenDirs.add(dirKey);

  const directSkill = path.join(targetPath, 'SKILL.md');
  if (safeStatSync(directSkill)?.isFile()) {
    files.add(path.resolve(directSkill));
    return;
  }

  for (const entry of safeReadDirSync(targetPath)) {
    if (files.size >= MAX_SKILL_DIAGNOSTIC_FILES) return;
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;

    const fullPath = path.join(targetPath, entry.name);
    const entryStats = entry.isSymbolicLink() ? safeStatSync(fullPath) : null;
    const isFile = entry.isFile() || !!entryStats?.isFile();
    const isDirectory = entry.isDirectory() || !!entryStats?.isDirectory();

    if (depth === 0 && isFile && isMarkdownSkillPath(fullPath)) files.add(path.resolve(fullPath));
    else if (isDirectory) scanSkillMarkdownFiles(fullPath, files, seenDirs, depth + 1);
  }
}

function inspectSkillFrontmatter(filePath) {
  let content;
  try {
    content = fssync.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  } catch {
    return null;
  }

  if (!content.startsWith('---')) {
    const trimmed = content.trimStart();
    if (trimmed.startsWith('---')) {
      return {
        type: 'warning',
        code: SKILL_FRONTMATTER_MISSING_OPEN_CODE,
        message: 'Frontmatter opening --- must be the first line of the skill file.',
        path: filePath
      };
    }
    if (looksLikeUndelimitedSkillFrontmatter(content)) {
      return {
        type: 'warning',
        code: SKILL_FRONTMATTER_MISSING_OPEN_CODE,
        message: 'Frontmatter appears to be missing the opening --- delimiter. Add --- before name: so YOLO Auto can parse the skill.',
        path: filePath
      };
    }
    return null;
  }

  if (content.indexOf('\n---', 3) === -1) {
    return {
      type: 'warning',
      code: SKILL_FRONTMATTER_MISSING_CLOSE_CODE,
      message: 'Frontmatter is missing the closing --- delimiter.',
      path: filePath
    };
  }
  return null;
}

function looksLikeUndelimitedSkillFrontmatter(content) {
  const head = String(content || '').slice(0, 4096).split('\n').slice(0, 80).join('\n');
  const beforeBody = head.split(/^\s*#/m)[0];
  return /^name:\s*\S/im.test(beforeBody) && /^description:\s*/im.test(beforeBody);
}

function mergeSkillDiagnostics(...groups) {
  const out = [];
  const seen = new Set();
  const missingOpeningPaths = new Set(groups
    .flat()
    .filter((diagnostic) => diagnostic?.code === SKILL_FRONTMATTER_MISSING_OPEN_CODE)
    .map((diagnostic) => pathKey(diagnostic.path || '')));

  for (const diagnostic of groups.flat()) {
    if (!diagnostic) continue;
    const message = String(diagnostic.message || '').trim();
    const keyPath = pathKey(diagnostic.path || '');
    if (missingOpeningPaths.has(keyPath) && message.toLowerCase() === 'description is required') continue;

    const key = `${diagnostic.type || ''}\u0000${message}\u0000${keyPath}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(diagnostic);
  }
  return out;
}

function isMarkdownSkillPath(filePath) {
  const basename = path.basename(filePath);
  return basename === 'SKILL.md' || basename.endsWith('.md');
}

function safeStatSync(value) {
  try {
    return fssync.statSync(value);
  } catch {
    return null;
  }
}

function safeReadDirSync(value) {
  try {
    return fssync.readdirSync(value, { withFileTypes: true });
  } catch {
    return [];
  }
}

function resolveSessionPath(value, cwd = '') {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const expanded = expandHomePath(raw);
  return path.resolve(path.isAbsolute(expanded) ? expanded : path.join(cwd || process.cwd(), expanded));
}

function expandHomePath(value) {
  if (value === '~') return os.homedir();
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(os.homedir(), value.slice(2));
  return value;
}

function pathKey(value) {
  const resolved = path.resolve(String(value || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isSkillEnabled(skill, settings = {}) {
  const name = String(skill?.name || '').trim();
  if (!name) return true;
  return settings?.skills?.entries?.[name]?.enabled !== false;
}

function filterSkillsForSettings(result = {}, settings = {}) {
  return {
    ...result,
    skills: (result.skills || []).filter((skill) => isSkillEnabled(skill, settings))
  };
}

function normalizeSkillQuery(query) {
  return String(query || '').trim().replace(/^skill:?/i, '').toLowerCase();
}

function matchesSkillQuery(skill, query) {
  if (!query) return true;
  const haystack = `${skill.name || ''} ${skill.description || ''}`.toLowerCase();
  return query.split(/\s+/).filter(Boolean).every((part) => haystack.includes(part));
}

function skillSortScore(skill, query) {
  if (!query) return 0;
  const name = String(skill.name || '').toLowerCase();
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  return 3;
}

function assertNotCancelled(signal) {
  if (signal?.aborted) throw new Error('Cancelled');
}

function clampInt(value, min, max, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function truncate(value, limit) {
  const text = String(value || '');
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n\n[truncated ${text.length - limit} chars]`;
}

function preview(value) {
  const text = String(value || '');
  return text.length > 1200 ? `${text.slice(0, 1200)}\n…` : text;
}

module.exports = {
  PiSdkSessionManager,
  __testing: {
    extractWebContent,
    htmlToMarkdown,
    markdownToText,
    sanitizeWebResearchText,
    stripHtml,
    isUsableSearchResult,
    fetchUrl,
    hardenBrowserToolWindow,
    stripAttachedFilesBlock,
    makeProviderModel,
    buildYoloDesktopSystemPrompt,
    applySmartReserve: PiSdkSessionManager.prototype.applySmartReserve
  }
};
