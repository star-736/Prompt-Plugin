import type { Database, AssetType, Privacy, LibraryScope, SortBy, ProviderInput, SyncStatus, SkillPackage, DiskInspection, SyncSettings, SyncDraft, DatabaseChange } from '../../core/types.js';
import { createAssetEditor } from './asset-editor.js';
import { createPromptUse } from './prompt-use.js';
import { promptTemplateEnabled } from '../../core/prompt-template.js';
import { EXTENSION_PATHS } from '../../platform/extension-paths.js';
import {
  APP_STORAGE_KEY,
  applyDatabaseChange,
  assetsFor,
  categoriesFor,
  categoryUsage,
  createBackup,
  createCategory,
  deleteCategory,
  disableSite,
  displayTitle,
  enableSite,
  exportRequiresUnlock,
  formatSkillInsert,
  hasPrivacyLock,
  ignoreSite,
  importBackupRecords,
  isReadOnlyDatabase,
  loadDatabase,
  moveAigcAsset,
  normalizeDatabase,
  READ_ONLY_MESSAGE,
  recordAssetUse,
  removeAssetAndPackage,
  resolveStructureProposal,
  renameCategory,
  setAssetCategory,
  setAssetPinned,
  setLastNormalTab,
  setSortBy,
  sortByFor,
  SORT_OPTIONS,
  updateAiSettings,
  updateInPlaceSettings,
  updateStructureProposal,
  scopeFor,
  setPrivacyPassword,
  applyDiskDeliveries,
  usageSummary,
  verifyPrivacyPassword
} from '../../core/store.js';
import { PROVIDER_PRESETS, providerOrigin } from '../../features/ai/ai-organizer.js';
import { githubToken, saveGitHubToken } from '../../features/github/github-auth.js';
import { buildPackageFileTree, deletePackage, exportPackages, getPackage, putPackage, isTextFile } from '../../platform/package-store.js';
import { githubSkillUrlError, inspectGitHubSkillUrl } from '../../features/github/github-skill.js';
import { isPromptableSite, isRestrictedTabUrl, normalizeSiteOrigin, originCoveredBySites, originOfUrl, PALETTE_SCRIPT_FILE, patternsForSites, relatedMatchPatterns, SHORTCUT_LABEL, SITE_PRESETS, siteHost } from '../../content/in-place.js';
import { AGENT_TARGETS, agentFolderBindGuide, agentPathHint, deliveryActionPlan, deliveryRecord, deliveryStateLabel, deliverySummary, resolveDeliveryStatus, usesSharedAgentsDirectory } from '../../features/agents/agent-deliver.js';
import { getBinding, listBindings } from '../../features/agents/agent-folders.js';
import { canReadHandle, indexSkillDirectories, resolveSkillsDirectory, scanSkillPresence } from '../../features/agents/agent-fs.js';
import { runDeliverAction } from '../../features/agents/delivery-service.js';
import { createSkillWorkspace } from './skill-workspace.js';
import { escapeHtml, folderIcon } from '../markup.js';
import { decodePackageText } from './package-text.js';

const app = document.querySelector<HTMLElement>('#app');
const toast = document.querySelector<HTMLElement>('#toast');
const backupInput = document.querySelector<HTMLInputElement>('#backup-input');
const confirmDialog = document.querySelector<HTMLDialogElement>('#confirm-dialog');
const confirmTitle = document.querySelector<HTMLElement>('#confirm-title');
const confirmDescription = document.querySelector<HTMLElement>('#confirm-description');
const confirmAction = document.querySelector<HTMLButtonElement>('#confirm-action');
const pageParams = new URLSearchParams(window.location.search);
const standaloneTab = pageParams.get('mode') === 'tab';
const drawerMode = pageParams.get('mode') === 'drawer';
const sidePanelMode = !standaloneTab && (drawerMode || Boolean(chrome?.sidePanel));
if (standaloneTab) {
  document.documentElement.classList.remove('toolbar-popup');
  document.querySelector<HTMLElement>('[data-action="open-tab"]').hidden = true;
} else if (sidePanelMode) {
  document.documentElement.classList.remove('toolbar-popup');
  document.documentElement.classList.add('side-panel');
}
if (drawerMode) {
  const closeButton = document.querySelector<HTMLElement>('[data-action="close-drawer"]');
  if (closeButton) closeButton.hidden = false;
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || confirmDialog?.open) return;
    if (state.categoryMenuOpen || state.sortMenuOpen) {
      state.categoryMenuOpen = false;
      state.sortMenuOpen = false;
      render();
      return;
    }
    window.parent?.postMessage?.({ type: 'fc-drawer-close' }, '*');
  });
  window.addEventListener('message', (event) => {
    if (event.data?.type === 'fc-drawer-open' && state.view === 'library') {
      const search = document.querySelector<HTMLInputElement>('#search');
      search?.focus();
      search?.select();
    }
  });
}

// Toolbar popups are auto-sized by the browser, with an 800 × 600 ceiling.
// Set the document size; keep its content scrolling inside that rectangle.
if (!standaloneTab && !sidePanelMode) {
  const root = document.documentElement;
  const grip = document.querySelector<HTMLButtonElement>('#popup-resize');
  const resize = (width, height) => {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    root.style.width = `${Math.round(Math.min(800, Math.max(320, width)))}px`;
    root.style.height = `${Math.round(Math.min(600, Math.max(300, height)))}px`;
  };
  const remember = () => {
    try { window.localStorage.setItem('futurecontext.popup-size', JSON.stringify({ width: parseFloat(root.style.width), height: parseFloat(root.style.height) })); } catch { /* Resizing works even if preferences cannot be saved. */ }
  };
  try {
    const saved = JSON.parse(window.localStorage.getItem('futurecontext.popup-size'));
    if (saved) resize(saved.width, saved.height);
  } catch { /* Ignore missing or invalid preferences. */ }
  let drag = null;
  const finish = () => { if (drag) { drag = null; remember(); } };
  document.querySelectorAll<HTMLElement>('[data-resize]').forEach((handle) => {
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      drag = { x: event.screenX, y: event.screenY, width: root.getBoundingClientRect().width, height: root.getBoundingClientRect().height, axis: handle.dataset.resize };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', (event) => {
      // The toolbar popup is anchored on the right: moving its left edge left widens it.
      if (drag) resize(drag.width + (drag.axis === 'height' ? 0 : drag.x - event.screenX), drag.height + (drag.axis === 'width' ? 0 : event.screenY - drag.y));
    });
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('lostpointercapture', finish);
  });
  grip.addEventListener('keydown', (event) => {
    const delta = { ArrowLeft: [20, 0], ArrowRight: [-20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[event.key];
    if (!delta) return;
    event.preventDefault();
    const bounds = root.getBoundingClientRect();
    resize(bounds.width + delta[0], bounds.height + delta[1]);
    remember();
  });
}

const labels = { generic: 'General Prompt', skill: 'Skill', aigc: 'AIGC Prompt', command: 'Command' };
interface PopupState {
  database: Database;
  view: string; activeTab: AssetType; privacy: Privacy; search: string;
  selectedIndex: number;
  categoryId: string; categoryMenuOpen: boolean; sortMenuOpen: boolean;
  unlockedPrivate: boolean; readOnly: boolean; notice: string;
  tabId: number; tabUrl: string; tabOrigin: string;
  manageScope: LibraryScope; categoryEditId: string; lockReturn: string;
  providerEditId: string; packageAssetId: string; packageRecord: SkillPackage;
  packageCategoryCreating: boolean; aiUnlockAction: {type: string; providerId?: string};
  proposalEditingId: string;
  agentBindings: Awaited<ReturnType<typeof listBindings>>;
  deliveryDisk: Record<string, Record<string, DiskInspection>>;
  deliveryAccess: Record<string, string>;
  librarySyncDraft?: SyncDraft; librarySync?: SyncSettings;
  librarySyncBusy?: boolean; githubTokenConfigured?: boolean;
}
const state: PopupState = {
  database: null,
  view: 'library',
  activeTab: 'generic',
  privacy: 'normal',
  search: '',
  selectedIndex: -1,
  categoryId: null,
  categoryMenuOpen: false,
  sortMenuOpen: false,
  unlockedPrivate: false,
  readOnly: false,
  notice: null,
  tabId: null,
  tabUrl: '',
  tabOrigin: null,
  manageScope: null,
  categoryEditId: null,
  lockReturn: null,
  providerEditId: null,
  packageAssetId: null,
  packageRecord: null,
  packageCategoryCreating: false,
  aiUnlockAction: null,
  proposalEditingId: null,
  agentBindings: [],
  deliveryDisk: {},
  deliveryAccess: {}
};

let syncDraftRequest = 0;
let syncDraftTask: Promise<boolean | void> = Promise.resolve();
let syncDraftMessage = '';

function syncFormValues(form: HTMLFormElement) {
  return {
    repository: form.querySelector<HTMLInputElement>('[name=repository]').value,
    token: form.querySelector<HTMLInputElement>('[name=token]').value,
    enabled: form.querySelector<HTMLInputElement>('[name=enabled]').checked,
    automatic: form.querySelector<HTMLInputElement>('[name=automatic]').checked,
    includePrivate: form.querySelector<HTMLInputElement>('[name=includePrivate]')?.checked === true
  };
}

function syncDraftFeedback() {
  const status = document.querySelector<HTMLElement>('#library-sync-draft-status');
  if (status) {
    status.textContent = syncDraftMessage;
    status.hidden = !syncDraftMessage;
  }
}

function persistSyncForm(form: HTMLFormElement) {
  state.librarySyncDraft = syncFormValues(form);
  const request = ++syncDraftRequest;
  syncDraftMessage = '正在暂存…';
  syncDraftFeedback();
  // Send immediately; the background owns serialization after this page closes.
  syncDraftTask = sendBackground({ type: 'library-sync-draft-write', draft: state.librarySyncDraft }).then(() => {
    if (request === syncDraftRequest) { syncDraftMessage = '输入已暂存，重新打开可继续填写；尚未应用。'; syncDraftFeedback(); }
    return true;
  }, () => {
    if (request === syncDraftRequest) { syncDraftMessage = '暂存失败，关闭前请重试，或在新标签页中继续填写。'; syncDraftFeedback(); }
    return false;
  });
  return syncDraftTask;
}

function resetSyncFormDraft(result) {
  ++syncDraftRequest;
  state.librarySyncDraft = null;
  syncDraftMessage = result?.draftWarning ?? '';
}

const reader = createSkillWorkspace({
  selectedId: pageParams.get('asset'),
  onChange: () => { if (state.view === 'library' && state.activeTab === 'skill') render(); },
  showToast
});

const editor = createAssetEditor({
  getDatabase: () => state.database,
  commit,
  onChange: render,
  onExit: () => { state.view = 'library'; render(); },
  showConfirm,
  showToast,
  scheduleAi: () => sendBackground({ type: 'schedule-ai' })
});

function templateSessionProblem(session, database = state.database) {
  if (session.asset.privacy === 'private' && !state.unlockedPrivate) return '请先解锁私密库。';
  if (session.fromEditor) return '';
  const latest = database.assets.find((asset) => asset.id === session.asset.id);
  return !latest || latest.privacy !== session.asset.privacy || latest.content !== session.asset.content || !promptTemplateEnabled(latest)
    ? '模板已修改、移动或删除，请返回资料库重新打开。' : '';
}

const promptUse = createPromptUse({
  validateSession: templateSessionProblem,
  onExit: (session) => { state.view = session.fromEditor ? 'editor' : 'library'; render(); },
  onEdit: (session) => {
    if (session.fromEditor) { state.view = 'editor'; render(); }
    else { const asset = assetById(session.asset.id); if (asset && (asset.privacy !== 'private' || state.unlockedPrivate)) openEditor(asset); else { state.view = 'library'; render(); } }
  },
  onCopy: async (content, session) => {
    const latest = await loadDatabase();
    if (promptUse.current !== session || state.view !== 'prompt-use') return;
    const problem = templateSessionProblem(session, latest);
    if (problem) throw new Error(problem);
    await navigator.clipboard.writeText(content);
    showToast('已复制到剪贴板');
    if (!session.fromEditor && !isReadOnlyDatabase(latest)) {
      try { await commit((db) => recordAssetUse(db, session.asset.id)); }
      catch { showToast('已复制，取用次数暂未保存。'); }
    }
  }
});

function openPromptUse(asset, options = {}) {
  if (!asset || (asset.privacy === 'private' && !state.unlockedPrivate)) return;
  try { promptUse.open(asset, options); state.view = 'prompt-use'; render(); }
  catch (error) { showToast(error.message); }
}

let toastTimer;
let confirmCallback = null;

function lockIcon() {
  return '<svg class="lock-line" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
}

function backIcon() {
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5-7 7 7 7"/><path d="M8 12h10"/></svg>';
}

function searchIcon() {
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="5.6"/><path d="m15.2 15.2 4 4"/></svg>';
}

function chevronIcon() {
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>';
}

function isPrivateView() {
  return state.activeTab === 'aigc' && state.privacy === 'private';
}

function activePrivacy() {
  return state.activeTab === 'aigc' ? state.privacy : 'normal';
}

function currentScope() {
  return scopeFor(state.activeTab, activePrivacy());
}

function categoryName(id) {
  return state.database.categories.find((category) => category.id === id)?.name ?? '未分类';
}

function currentCategoryLabel() {
  return state.categoryId ? categoryName(state.categoryId) : '全部分类';
}

function showToast(message, sticky = false) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add('is-visible');
  if (sticky) return;
  toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 2400);
}

async function withGithubProgress(selector, pendingMessage, run) {
  const button = document.querySelector(selector);
  if (button?.disabled) return;
  if (button) button.disabled = true;
  showToast(pendingMessage, true);
  try { await run(); }
  finally {
    const current = document.querySelector(selector);
    if (current) current.disabled = false;
  }
}

function githubSuccessToast(base, hasToken) {
  return `${base}（${hasToken ? '已使用 GitHub Token' : '当前为匿名额度'}）`;
}

async function sendBackground(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || '后台操作失败。');
  return response.result;
}

async function requestOrigins(origins) {
  if (!await chrome.permissions.request({ origins })) throw new Error('需要授权对应网站后才能继续。');
}

let applyingOwnWrite = false;
let commitQueue = Promise.resolve();

function commit(mutator: DatabaseChange) {
  const operation = commitQueue.then(() => commitNow(mutator));
  commitQueue = operation.catch(() => {});
  return operation;
}

async function commitNow(mutator: DatabaseChange) {
  if (state.readOnly) {
    showToast('当前为只读，修改不会保存。');
    throw new Error(READ_ONLY_MESSAGE);
  }
  try {
    applyingOwnWrite = true;
    if (!await applyDatabaseChange(mutator, chrome.storage.local, { onSaved: (database) => {
      if ((database.revision ?? 0) >= (state.database?.revision ?? 0)) state.database = database;
      state.readOnly = isReadOnlyDatabase(state.database);
    } })) {
      showToast('当前为只读，修改不会保存。');
      throw new Error(READ_ONLY_MESSAGE);
    }
  } catch (error) {
    if (error.message === READ_ONLY_MESSAGE) showToast('当前为只读，修改不会保存。');
    throw error;
  } finally {
    applyingOwnWrite = false;
  }
}

function renderReadOnlyBanner() {
  return state.readOnly ? `<div class="notice-banner is-readonly">${escapeHtml(READ_ONLY_MESSAGE)}</div>` : '';
}

function renderNoticeBanner() {
  if (!state.notice) return '';
  return `<div class="notice-banner"><span>${escapeHtml(state.notice)}</span><button class="button button-ghost button-small" type="button" data-action="dismiss-notice">关闭</button></div>`;
}

function renderSiteHint() {
  const inPlace = state.database.settings.inPlace;
  if (!inPlace.enabled || !state.tabOrigin || !isPromptableSite(state.tabOrigin) || inPlace.sites.includes(state.tabOrigin) || inPlace.ignoredSites.includes(state.tabOrigin)) return '';
  const host = siteHost(state.tabOrigin);
  return `<div class="site-hint"><span>在 ${escapeHtml(host)} 启用就地取用？</span><span class="site-hint-actions"><button class="button button-primary button-small" type="button" data-action="enable-current-site">启用</button><button class="button button-ghost button-small" type="button" data-action="ignore-current-site">忽略</button></span></div>`;
}

function renderSortPicker() {
  if (state.activeTab === 'aigc' && state.privacy === 'private') return '';
  const current = sortByFor(state.database, state.activeTab);
  const label = SORT_OPTIONS[current] ?? SORT_OPTIONS.updated;
  return `<div class="sort-picker category-picker">
    <button class="category-trigger" type="button" data-action="toggle-sort-menu">${escapeHtml(label)}${chevronIcon()}</button>
    <div class="category-menu" ${state.sortMenuOpen ? '' : 'hidden'}>
      ${Object.entries(SORT_OPTIONS).map(([value, text]) => `<button class="menu-item ${current === value ? 'is-active' : ''}" type="button" data-action="set-sort" data-sort="${value}">${escapeHtml(text)}</button>`).join('')}
    </div>
  </div>`;
}

async function enableSiteOrigin(origin) {
  await requestOrigins(relatedMatchPatterns(origin));
  await commit((db) => enableSite(db, origin));
  try {
    await sendBackground({ type: 'sync-sites' });
  } catch (error) {
    showToast(`启用后同步失败：${error.message || '后台无响应'}`);
    throw error;
  }
  if (state.tabId && state.tabOrigin && originCoveredBySites(state.tabOrigin, [origin])) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: state.tabId, allFrames: true }, files: [PALETTE_SCRIPT_FILE] });
    } catch (error) {
      showToast(`启用后无法注入页面代码：${error.message || '未知错误'}`);
      return;
    }
    try {
      await chrome.tabs.sendMessage(state.tabId, { type: 'fc-ping' });
    } catch (error) {
      showToast(`已授权但当前页未响应：${error.message || '请刷新页面后再试'}`);
      return;
    }
    showToast(`已启用就地取用，当前页可直接输入 // 或按 ${SHORTCUT_LABEL}`);
    return;
  }
  showToast('已启用就地取用');
}

async function disableSiteOrigin(origin) {
  await commit((db) => disableSite(db, origin));
  await sendBackground({ type: 'sync-sites' });
  const leftover = relatedMatchPatterns(origin).filter((pattern) => !patternsForSites(state.database.settings.inPlace.sites).includes(pattern));
  try { if (leftover.length) await chrome.permissions.remove({ origins: leftover }); } catch { /* 权限可能已撤销。 */ }
  showToast('已停用就地取用');
}

function pageHeading(title, backAction = 'library', trailing = '<span aria-hidden="true"></span>') {
  return `<div class="page-heading"><button class="back-button" type="button" data-action="${backAction}">${backIcon()}返回</button><h1>${escapeHtml(title)}</h1>${trailing}</div>`;
}

function renderTabs() {
  return `<nav class="tabs" aria-label="资产类型">
    ${Object.entries(labels).map(([type, label]) => `<button class="tab ${state.activeTab === type ? 'is-active' : ''}" type="button" data-tab="${type}">${label}</button>`).join('')}
  </nav>`;
}

function renderSubtabs() {
  if (state.activeTab !== 'aigc') return '';
  return `<div class="subtabs" aria-label="AIGC 资料库">
    <button class="subtab ${state.privacy === 'normal' ? 'is-active' : ''}" type="button" data-privacy="normal">普通</button>
    <button class="subtab private-tab ${state.privacy === 'private' ? 'is-active' : ''}" type="button" data-privacy="private">${lockIcon()}私密库</button>
  </div>`;
}

function renderCategoryPicker() {
  const categories = categoriesFor(state.database, currentScope());
  return `<div class="category-picker">
    <button class="category-trigger" type="button" data-action="toggle-category-menu">${escapeHtml(currentCategoryLabel())}${chevronIcon()}</button>
    <div class="category-menu" ${state.categoryMenuOpen ? '' : 'hidden'}>
      <button class="menu-item ${state.categoryId ? '' : 'is-active'}" type="button" data-category="">全部分类</button>
      ${categories.map((category) => `<button class="menu-item ${state.categoryId === category.id ? 'is-active' : ''}" type="button" data-category="${category.id}">${escapeHtml(category.name)}</button>`).join('')}
      <hr class="menu-separator" />
      <button class="menu-item" type="button" data-action="manage-categories">管理分类</button>
    </div>
  </div>`;
}

function showsCategoryPicker() {
  return ['generic', 'skill', 'command'].includes(state.activeTab) && !isPrivateView();
}

function emptyName() {
  return labels[state.activeTab];
}

function previewFor(asset) {
  if (asset.type === 'skill' && asset.skillDescription) return asset.skillDescription;
  return asset.content.replace(/\s+/g, ' ').trim();
}

function visibleLibraryAssets() {
  return assetsFor(state.database, { type: state.activeTab, privacy: activePrivacy(), query: state.search, categoryId: state.categoryId, sortBy: sortByFor(state.database, state.activeTab) });
}

function renderCommandBody(asset) {
  const escaped = escapeHtml(asset.content);
  const body = promptTemplateEnabled(asset)
    ? escaped.replace(/\{\{([^{}\r\n]+?)\}\}/g, '<mark class="command-var">{{$1}}</mark>')
    : escaped;
  return `<span class="command-line"><span class="command-prompt" aria-hidden="true">&gt;</span><span class="asset-command-content">${body}</span></span>`;
}

function renderAssetList() {
  const assets = visibleLibraryAssets();
  if (state.selectedIndex >= assets.length) state.selectedIndex = assets.length ? assets.length - 1 : -1;
  const githubCollect = state.activeTab === 'skill' ? '<button class="button button-ghost" type="button" data-action="collect-github-skill">从当前 GitHub 页面收集</button>' : '';
  const pinBtn = (asset) => asset.privacy === 'normal' ? `<button class="button button-ghost button-small pin-button ${asset.pinned ? 'is-pinned' : ''}" type="button" data-action="toggle-pin" data-id="${asset.id}">${asset.pinned ? '已置顶' : '置顶'}</button>` : '';
  if (!assets.length) return `<div class="empty-state"><p>暂无${escapeHtml(emptyName())}</p><div class="empty-actions"><button class="button button-primary" type="button" data-action="new-asset">新建${escapeHtml(emptyName())}</button>${githubCollect}</div></div>`;
  const metaFor = (asset) => {
    const badges = [];
    if (asset.categoryId) badges.push(`<span class="category-badge">${escapeHtml(categoryName(asset.categoryId))}</span>`);
    if (asset.type === 'skill' && deliverySummary(asset).length) badges.push(`<span class="delivery-badge">已投递 ${escapeHtml(deliverySummary(asset).join('、'))}</span>`);
    return badges.length ? `<span class="asset-meta">${badges.join('')}</span>` : '';
  };
  return `<ul class="asset-list">${assets.map((asset, index) => `<li class="asset-row${state.selectedIndex >= 0 && index === state.selectedIndex ? ' is-selected' : ''}">
    <button class="asset-open" type="button" data-action="open-asset" data-id="${asset.id}">
      ${asset.type === 'aigc' ? `<span class="asset-aigc-content">${escapeHtml(asset.content)}</span>` : asset.type === 'command' ? `${renderCommandBody(asset)}${metaFor(asset)}` : `<span class="asset-title">${escapeHtml(displayTitle(asset))}</span><span class="asset-preview">${escapeHtml(previewFor(asset))}</span>${asset.privacy === 'normal' ? metaFor(asset) : ''}`}
    </button>
    <div class="asset-actions">${pinBtn(asset)}<button class="button button-ghost button-small copy-button" type="button" data-action="copy-asset" data-id="${asset.id}">${promptTemplateEnabled(asset) ? '使用' : '复制'}</button><button class="button button-ghost button-small" type="button" data-action="delete-asset" data-id="${asset.id}">删除</button></div>
  </li>`).join('')}</ul>${githubCollect ? `<div class="library-secondary-action">${githubCollect}</div>` : ''}`;
}

function renderPrivateGate() {
  const isSetup = !hasPrivacyLock(state.database);
  return `<div class="gate"><section class="gate-card">
    <div class="gate-icon">${lockIcon()}</div>
    <h1>${isSetup ? '设置隐私锁' : '私密库'}</h1>
    <form class="editor-form" id="private-gate-form" data-mode="${isSetup ? 'setup' : 'unlock'}">
      <div class="field"><label>${isSetup ? '隐私锁密码' : '密码'}<input id="gate-password" type="password" minlength="6" autocomplete="${isSetup ? 'new-password' : 'current-password'}" required /></label></div>
      ${isSetup ? '<div class="field"><label>再次输入密码<input id="gate-confirm" type="password" minlength="6" autocomplete="new-password" required /></label></div>' : ''}
      <p class="form-help" id="gate-error" hidden></p>
      <button class="button button-primary" type="submit">${isSetup ? '设置并进入私密库' : '解锁'}</button>
    </form>
    <button class="back-button" type="button" data-action="private-gate-back">返回普通 AIGC</button>
  </section></div>`;
}

function renderLibrary() {
  const privateGate = isPrivateView() && !state.unlockedPrivate;
  const tools = privateGate ? renderSubtabs() : `<div class="library-tools">
    <label class="search-box">${searchIcon()}<input id="search" type="search" value="${escapeHtml(state.search)}" placeholder="搜索标题或内容" aria-label="搜索当前内容" /></label>
    ${isPrivateView() ? '' : renderSortPicker()}
    ${showsCategoryPicker() ? renderCategoryPicker() : renderSubtabs()}
    <button class="button button-primary" type="button" data-action="new-asset">+ 新建</button>
  </div>`;
  return `${renderReadOnlyBanner()}${renderNoticeBanner()}${renderSiteHint()}${renderTabs()}${tools}${privateGate ? renderPrivateGate() : standaloneTab && state.activeTab === 'skill' ? renderSkillWorkspace() : renderAssetList()}`;
}

function renderSkillWorkspace() {
  const assets = assetsFor(state.database, { type: 'skill', privacy: 'normal', query: state.search, categoryId: state.categoryId, sortBy: sortByFor(state.database, 'skill') });
  return assets.length ? reader.render({ assets, categories: state.database.categories }) : renderAssetList();
}

function categoryOptions(type, privacy, selectedId, creating = false) {
  if (privacy === 'private' || type === 'aigc') return '';
  const options = categoriesFor(state.database, scopeFor(type, privacy));
  const selectedName = options.find((category) => category.id === selectedId)?.name ?? '未分类';
  return `<div class="field">
    <div class="field-head"><label for="editor-category">分类</label>${creating ? '' : '<button class="inline-action" type="button" data-action="new-category-from-editor">+ 新建分类</button>'}</div>
    <div class="editor-select-wrap">
      <select id="editor-category" class="sr-only" tabindex="-1" aria-hidden="true"><option value="">未分类</option>${options.map((category) => `<option value="${category.id}" ${selectedId === category.id ? 'selected' : ''}>${escapeHtml(category.name)}</option>`).join('')}</select>
      <button class="editor-select-trigger" type="button" data-action="toggle-editor-category" aria-expanded="false"><span>${escapeHtml(selectedName)}</span>${chevronIcon()}</button>
      <div class="category-menu editor-category-menu" hidden>
        <button class="menu-item ${!selectedId ? 'is-active' : ''}" type="button" data-action="pick-editor-category" data-value="">未分类</button>
        ${options.map((category) => `<button class="menu-item ${selectedId === category.id ? 'is-active' : ''}" type="button" data-action="pick-editor-category" data-value="${category.id}">${escapeHtml(category.name)}</button>`).join('')}
      </div>
    </div>
    ${creating ? `<div class="inline-create editor-category-create"><input id="editor-new-category" maxlength="40" placeholder="输入新分类名称" /><button class="button button-soft button-small" type="button" data-action="create-category-from-editor">创建</button><button class="button button-ghost button-small" type="button" data-action="cancel-category-from-editor">取消</button></div>` : ''}
  </div>`;
}

function openEditor(asset = null) {
  editor.open({ asset, type: asset?.type ?? state.activeTab, privacy: asset?.privacy ?? activePrivacy(), categoryId: state.categoryId });
  state.view = 'editor';
  render();
}

function renderEditor() {
  const { type, privacy, assetId, values, categoryCreating } = editor.current;
  const existing = assetId ? assetById(assetId) : null;
  return editor.render({
    readOnlyBanner: renderReadOnlyBanner(),
    heading: pageHeading(`${existing ? '编辑' : '新建'} ${labels[type]}`, 'editor-back'),
    categories: categoryOptions(type, privacy, values.categoryId, categoryCreating),
    delivery: existing?.type === 'skill' ? renderSkillDelivery(existing) : ''
  });
}

function renderDeliveryActions(asset, target, status) {
  const plan = deliveryActionPlan(status);
  const actionId = status.via === 'agents' ? 'agents' : target.id;
  const buttons = [];
  if (plan.bind) buttons.push(`<button class="button button-ghost button-small" type="button" data-action="open-agent-settings">去设置</button>`);
  if (plan.allow) buttons.push(`<button class="button button-ghost button-small" type="button" data-action="allow-agent-folder" data-target="${actionId}">允许访问</button>`);
  if (plan.deliver === 'deliver') buttons.push(`<button class="button button-ghost button-small" type="button" data-action="deliver-skill" data-id="${asset.id}" data-target="${actionId}">投递</button>`);
  if (plan.deliver === 'update') buttons.push(`<button class="button button-ghost button-small" type="button" data-action="deliver-skill" data-id="${asset.id}" data-target="${actionId}">更新投递</button>`);
  if (plan.refresh) buttons.push(`<button class="button button-ghost button-small" type="button" data-action="refresh-skill" data-id="${asset.id}" data-target="${actionId}">更新本地</button>`);
  if (plan.recall) buttons.push(`<button class="button button-ghost button-small" type="button" data-action="recall-skill" data-id="${asset.id}" data-target="${actionId}">撤回</button>`);
  return buttons.length ? `<div class="setting-actions">${buttons.join('')}</div>` : '<span></span>';
}

function renderSkillDelivery(asset) {
  const rows = AGENT_TARGETS.map((target) => {
    const bound = state.agentBindings.some((item) => item.id === target.id);
    const disk = state.deliveryDisk?.[asset.id]?.[target.id];
    const sharedDisk = usesSharedAgentsDirectory(target.id) ? state.deliveryDisk?.[asset.id]?.agents : undefined;
    const status = resolveDeliveryStatus(asset, target.id, { bound, disk, sharedDisk });
    return `<div class="setting-row"><div><div class="setting-title">${escapeHtml(target.label)}</div><div class="setting-description">${escapeHtml(deliveryStateLabel(status, { bound }))}</div></div>${renderDeliveryActions(asset, target, status)}</div>`;
  }).join('');
  return `<details class="section-card skill-delivery" open>
    <summary class="agent-folder-summary"><span class="setting-title">投递到 Agent</span></summary>
    <div class="settings-list">${rows}</div>
  </details>`;
}

function renderCategories() {
  const scope = state.manageScope;
  const categories = categoriesFor(state.database, scope);
  return `${pageHeading('管理分类', 'library')}<form class="inline-create" id="category-create-form"><input id="new-category-name" maxlength="40" placeholder="新建分类" required /><button class="button button-primary" type="submit">新建</button></form>
    <div class="category-list">${categories.map((category) => state.categoryEditId === category.id ? `<form class="category-row" id="category-rename-form" data-id="${category.id}"><input class="inline-edit" name="name" value="${escapeHtml(category.name)}" maxlength="40" required /><div class="category-actions"><button class="button button-soft button-small" type="submit">保存</button><button class="button button-ghost button-small" type="button" data-action="cancel-category-rename">取消</button></div></form>` : `<div class="category-row"><div><div class="category-name">${escapeHtml(category.name)}</div><div class="category-count">${categoryUsage(state.database, category.id)} 项</div></div><div class="category-actions"><button class="button button-ghost button-small" type="button" data-action="rename-category" data-id="${category.id}">重命名</button><button class="button button-ghost button-small" type="button" data-action="delete-category" data-id="${category.id}">删除</button></div></div>`).join('') || '<div class="empty-state"><p>暂无分类</p></div>'}</div>`;
}

function renderSettings() {
  const lockStatus = hasPrivacyLock(state.database) ? '已设置' : '未设置';
  const ai = state.database.ai;
  const current = ai.providers.find((provider) => provider.id === ai.activeProviderId);
  const aiMeta = ai.status?.state === 'paused' ? ai.status.message : (current ? current.label : '');
  const inPlace = state.database.settings.inPlace;
  const usage = usageSummary(state.database);
  const syncForm = state.librarySyncDraft ?? state.librarySync;
  const pendingProposals = ai.proposals.filter((proposal) => proposal.status === 'pending').length;
  return `${renderReadOnlyBanner()}${pageHeading('设置', 'library')}<div class="settings-sections">
    <section class="settings-group">
      <div class="setting-row setting-row-stack">
        <div class="setting-title">资料库云同步</div>
        <form id="library-sync-form">
          <div class="library-sync-fields"><label>同步地址或私有仓库<input name="repository" aria-label="同步仓库" placeholder="https://xxx.workers.dev 或 owner/repo" value="${escapeHtml(syncForm?.repository ?? '')}" maxlength="200" required /></label><label>同步口令 / Token<input name="token" type="password" autocomplete="new-password" aria-label="同步专用 Token" placeholder="${state.librarySync?.configured ? '已配置；留空保留' : '粘贴同步口令或 Token'}" maxlength="512" /></label></div>
          <div class="library-sync-options"><label><input name="enabled" type="checkbox" ${syncForm?.enabled ? 'checked' : ''} />启用同步</label><label><input name="automatic" type="checkbox" ${syncForm?.automatic !== false ? 'checked' : ''} />自动同步</label><label><input name="includePrivate" type="checkbox" ${syncForm?.includePrivate ? 'checked' : ''} />加密同步私密库</label></div>
          <div class="library-sync-actions"><button class="button button-primary button-small" type="submit" ${state.librarySyncBusy ? 'disabled' : ''}>保存设置</button><button class="button button-ghost button-small" type="button" data-action="library-sync-now" ${state.librarySyncBusy ? 'disabled' : ''}>${state.librarySyncBusy ? '正在同步…' : '立即同步'}</button><button class="button button-ghost button-small" type="button" data-action="library-sync-remove">移除设置</button>${state.librarySyncDraft ? '<button class="button button-ghost button-small" type="button" data-action="library-sync-draft-discard">放弃暂存</button>' : ''}</div>
          <div class="library-sync-status ${state.librarySync?.status?.state === 'error' ? 'is-error' : ''}" role="status">${escapeHtml(state.librarySync?.status?.message ?? '尚未同步')}${state.librarySync?.status?.lastSyncedAt ? ` · ${new Date(state.librarySync.status.lastSyncedAt).toLocaleString()}` : ''}</div>
          <div id="library-sync-draft-status" class="library-sync-status" role="status"${syncDraftMessage ? '' : ' hidden'}>${escapeHtml(syncDraftMessage)}</div>
        </form>
      </div>
    </section>
    <section class="settings-group">
      <div class="setting-row"><div class="setting-head"><span class="setting-title">隐私锁</span><span class="setting-meta">${lockStatus}</span></div><button class="button button-ghost button-small" type="button" data-action="reset-lock">${hasPrivacyLock(state.database) ? '重设' : '设置'}</button></div>
      <div class="setting-row"><div class="setting-head"><span class="setting-title">就地取用</span><span class="setting-meta">${inPlace.sites.length} 站点</span></div><div class="setting-actions"><label class="switch-label"><input id="inplace-enabled" type="checkbox" ${inPlace.enabled ? 'checked' : ''} />开启</label><label class="switch-label" title="在输入框键入 // 触发取用面板"><input id="inplace-trigger" type="checkbox" ${inPlace.triggerEnabled ? 'checked' : ''} />//</label><button class="button button-ghost button-small" type="button" data-action="manage-sites">站点</button></div></div>
      <details class="setting-disclosure"><summary class="agent-folder-summary"><span class="setting-title">GitHub Skill 收集 Token（可选）</span><span class="setting-meta">${state.githubTokenConfigured ? '已配置' : '未配置'}</span></summary><form id="github-token-form"><input id="github-token" type="password" autocomplete="new-password" aria-label="GitHub Skill 收集 Token" placeholder="粘贴 Token" maxlength="512" required /><button class="button button-primary button-small" type="submit">保存</button><button class="button button-ghost button-small" type="button" data-action="remove-github-token">移除</button><div id="github-token-status" role="status"></div></form></details>
      <div id="agent-folder-list">${renderAgentFolderRows()}</div>
    </section>
    <section class="settings-group">
      <div class="setting-row"><div class="setting-head"><span class="setting-title">后台 AI 整理</span>${aiMeta ? `<span class="setting-meta">${escapeHtml(aiMeta)}</span>` : ''}</div><div class="setting-actions"><label class="switch-label"><input id="ai-enabled" type="checkbox" ${ai.enabled ? 'checked' : ''} />开启</label><button class="button button-ghost button-small" type="button" data-action="manage-providers">Provider</button></div></div>
      <div class="setting-row"><div class="setting-head"><span class="setting-title">整理现有内容</span></div><button class="button button-ghost button-small" type="button" data-action="organize-existing">整理</button></div>
      <div class="setting-row"><div class="setting-head"><span class="setting-title">分类结构建议</span></div><button class="button button-ghost button-small" type="button" data-action="view-proposals">${pendingProposals ? `查看（${pendingProposals}）` : '暂无'}</button></div>
      <div class="setting-row"><div class="setting-head"><span class="setting-title">整理阈值</span><span class="setting-meta">${ai.thresholds.uncategorized} / ${ai.thresholds.restructureChanges} / ${ai.thresholds.restructureDays}天</span></div><button class="button button-ghost button-small" type="button" data-action="edit-ai-thresholds">调整</button></div>
    </section>
    <section class="settings-group">
      <div class="setting-row"><div class="setting-head"><span class="setting-title">取用概览</span></div><span class="setting-meta">周 ${usage.week} · 月 ${usage.month} · 累计 ${usage.total}</span></div>
      <div class="setting-row"><div class="setting-head"><span class="setting-title">数据备份</span></div><div class="setting-actions"><button class="button button-ghost button-small" type="button" data-action="export-backup">导出</button><button class="button button-ghost button-small" type="button" data-action="import-backup">导入</button></div></div>
    </section>
  </div>`;
}

function renderAgentFolderRows() {
  const nodes = AGENT_TARGETS.map((target) => {
    const bound = state.agentBindings.find((item) => item.id === target.id);
    const readable = state.deliveryAccess[target.id] === 'granted';
    const status = !bound
      ? `未选择 · ${agentPathHint(target.id)}`
      : readable
        ? '已绑定'
        : '已记住，需要允许访问';
    const buttons = [];
    if (bound && !readable) buttons.push(`<button class="button button-ghost button-small" type="button" data-action="allow-agent-folder" data-target="${target.id}">允许访问</button>`);
    buttons.push(`<button class="button button-ghost button-small" type="button" data-action="bind-agent-folder" data-target="${target.id}">${bound ? '更换目录' : '选择目录'}</button>`);
    if (bound) buttons.push(`<button class="button button-ghost button-small" type="button" data-action="unbind-agent-folder" data-target="${target.id}">解除绑定</button>`);
    return `<div class="setting-row agent-folder-child"><div><div class="setting-title">${escapeHtml(target.label)}</div><div class="setting-description">${escapeHtml(status)}</div></div><div class="setting-actions">${buttons.join('')}</div></div>`;
  }).join('');
  return `<details class="agent-folder-root" open>
    <summary class="agent-folder-summary"><span class="setting-title">Agent 目录</span></summary>
    <div class="agent-folder-tree">${nodes}</div>
  </details>`;
}

function refreshAgentFolderSettings() {
  const host = document.querySelector<HTMLElement>('#agent-folder-list');
  if (!host) return;
  host.innerHTML = renderAgentFolderRows();
}

async function scanBoundDeliveries() {
  if (!state.database) return;
  const disk = {};
  const updates = [];
  const access = {};
  const skills = state.database.assets.filter((asset) => asset.type === 'skill');
  for (const target of AGENT_TARGETS) {
    if (!state.agentBindings.some((item) => item.id === target.id)) continue;
    let root = null;
    try {
      const binding = await getBinding(target.id);
      if (await canReadHandle(binding?.handle)) root = binding.handle;
    } catch { root = null; }
    access[target.id] = root ? 'granted' : 'prompt';
    if (!root) continue;
    try {
      const resolved = await resolveSkillsDirectory(root, target.id);
      root = resolved.handle;
    } catch { continue; }
    if (!root) {
      for (const asset of skills) {
        disk[asset.id] ??= {};
        disk[asset.id][target.id] = { kind: 'missing' };
        updates.push({ assetId: asset.id, target: target.id, status: resolveDeliveryStatus(asset, target.id, { bound: true, disk: { kind: 'missing' } }) });
      }
      continue;
    }
    let index;
    try { index = await indexSkillDirectories(root); } catch { continue; }
    for (const asset of skills) {
      let inspection;
      try { inspection = await scanSkillPresence(root, { asset, assetId: asset.id, record: deliveryRecord(asset, target.id) }, index); } catch { continue; }
      disk[asset.id] ??= {};
      disk[asset.id][target.id] = inspection;
      updates.push({ assetId: asset.id, target: target.id, status: resolveDeliveryStatus(asset, target.id, { bound: true, disk: inspection }) });
    }
  }
  state.deliveryAccess = access;
  state.deliveryDisk = disk;
  if (!updates.length || state.readOnly) return;
  try {
    await commit((database) => applyDiskDeliveries(database, updates));
  } catch { /* 扫描写回失败时仍按磁盘结果展示。 */ }
}

async function refreshBindingsAndDisk() {
  if (!state.database) return;
  try { state.agentBindings = await listBindings(); } catch { state.agentBindings = []; }
  await scanBoundDeliveries();
  if (state.view === 'settings') {
    refreshAgentFolderSettings();
    return;
  }
  if (state.view === 'prompt-use') { promptUse.feedback(); return; }
  if (state.view === 'editor' && editor.current) editor.capture();
  render();
}

function renderProviders() {
  const providers = state.database.ai.providers;
  return `${pageHeading('Provider', 'settings')}<div class="settings-list">${providers.map((provider) => `<div class="setting-row"><div><div class="setting-title">${escapeHtml(provider.label)}${provider.id === state.database.ai.activeProviderId ? ' · 当前' : ''}</div><div class="setting-description">${escapeHtml(provider.model)} · ${escapeHtml(provider.baseUrl)}</div></div><div class="setting-actions"><button class="button button-ghost button-small" type="button" data-action="activate-provider" data-id="${provider.id}">设为当前</button><button class="button button-ghost button-small" type="button" data-action="test-provider" data-id="${provider.id}">测试</button><button class="button button-ghost button-small" type="button" data-action="edit-provider" data-id="${provider.id}">编辑</button><button class="button button-danger button-small" type="button" data-action="delete-provider" data-id="${provider.id}">删除</button></div></div>`).join('') || '<div class="empty-state compact-empty"><p>暂无 Provider</p></div>'}</div><div class="editor-footer"><button class="button button-primary" type="button" data-action="new-provider">+ 添加 Provider</button></div>`;
}

function renderProviderEditor() {
  const existing = state.providerEditId ? state.database.ai.providers.find((provider) => provider.id === state.providerEditId) : null;
  const provider: ProviderInput = existing ?? { kind: 'openai', label: 'OpenAI', baseUrl: PROVIDER_PRESETS.openai.baseUrl, model: PROVIDER_PRESETS.openai.modelHint };
  return `${pageHeading(existing ? '编辑 Provider' : '添加 Provider', 'manage-providers')}<form class="editor-form" id="provider-form" data-id="${escapeHtml(provider.id ?? '')}"><div class="field"><label>Provider<select id="provider-kind">${Object.entries(PROVIDER_PRESETS).map(([key, item]) => `<option value="${key}" ${provider.kind === key ? 'selected' : ''}>${item.label}</option>`).join('')}</select></label></div><div class="field"><label>显示名称<input id="provider-label" maxlength="60" value="${escapeHtml(provider.label)}" required /></label></div><div class="field"><label>Base URL<input id="provider-base-url" value="${escapeHtml(provider.baseUrl)}" required /></label></div><div class="field"><label>Model ID<input id="provider-model" value="${escapeHtml(provider.model)}" required /></label></div><div class="field"><label>${existing ? '新的 API Key（留空则保留原 Key）' : 'API Key'}<input id="provider-api-key" type="password" autocomplete="off" ${existing ? '' : 'required'} /></label></div><div class="field"><label>隐私锁密码<input id="provider-password" type="password" autocomplete="current-password" required /></label></div><button class="button button-primary" type="submit">保存 Provider</button></form>`;
}

function renderThresholds() {
  const values = state.database.ai.thresholds;
  return `${pageHeading('整理阈值', 'settings')}<form class="editor-form" id="threshold-form"><div class="field"><label>未分类条目数<input name="uncategorized" type="number" min="2" max="50" value="${values.uncategorized}" required /></label></div><div class="field"><label>结构检查新增/编辑条数<input name="restructureChanges" type="number" min="1" max="100" value="${values.restructureChanges}" required /></label></div><div class="field"><label>结构检查最短间隔天数<input name="restructureDays" type="number" min="1" max="365" value="${values.restructureDays}" required /></label></div><button class="button button-primary" type="submit">保存阈值</button></form>`;
}

function renderAiUnlock() {
  return `<div class="gate"><section class="gate-card"><div class="gate-icon">${lockIcon()}</div><h1>解锁后台 AI</h1><form class="editor-form" id="ai-unlock-form"><div class="field"><label>隐私锁密码<input id="ai-unlock-password" type="password" autocomplete="current-password" required /></label></div><p class="form-help" id="ai-unlock-error" hidden></p><button class="button button-primary" type="submit">解锁并继续</button></form><button class="back-button" type="button" data-action="manage-providers">返回 Provider</button></section></div>`;
}

function renderProposals() {
  const proposals = state.database.ai.proposals.filter((proposal) => proposal.status === 'pending');
  return `${pageHeading('分类结构建议', 'settings')}<div class="proposal-list">${proposals.map((proposal) => state.proposalEditingId === proposal.id ? `<section class="section-card"><h2>调整分类方案</h2><form id="proposal-form" data-id="${proposal.id}">${(proposal.groups ?? []).map((group, index) => `<div class="proposal-edit-row"><label>现有分类（用 / 分隔）<input name="from-${index}" value="${escapeHtml((group.from ?? []).join(' / '))}" required /></label><label>归纳为<input name="to-${index}" value="${escapeHtml(group.to ?? '')}" required /></label></div>`).join('')}<div class="section-actions"><button class="button button-primary button-small" type="submit">保存并应用</button><button class="button button-ghost button-small" type="button" data-action="cancel-proposal-edit">取消</button></div></form></section>` : `<section class="section-card"><h2>${escapeHtml(proposal.summary || '分类结构建议')}</h2>${(proposal.groups ?? []).map((group) => `<p>${escapeHtml((group.from ?? []).join(' / '))} → ${escapeHtml(group.to ?? '')}</p>`).join('')}<div class="section-actions"><button class="button button-primary button-small" type="button" data-action="apply-proposal" data-id="${proposal.id}">应用方案</button><button class="button button-ghost button-small" type="button" data-action="edit-proposal" data-id="${proposal.id}">调整方案</button><button class="button button-ghost button-small" type="button" data-action="dismiss-proposal" data-id="${proposal.id}">保持现有</button></div></section>`).join('') || '<div class="empty-state compact-empty"><p>暂无分类结构建议</p></div>'}</div>`;
}

function renderPackageFile(file, label) {
  const body = isTextFile(file.path, file.contentType) ? `${/\.(py|sh|bash|zsh|ps1|js|mjs|cjs)$/i.test(file.path) ? '<p class="script-note">仅保存，不执行。</p>' : ''}<pre>${escapeHtml(decodePackageText(file))}</pre>` : '<p class="script-note">二进制资源：仅保存，不执行。</p>';
  return `<details class="package-file"${file.path === 'SKILL.md' ? ' open' : ''}><summary>${escapeHtml(label)} <span>${Math.ceil(file.size / 1024)} KB</span></summary>${body}</details>`;
}

function renderPackageTreeNodes(nodes) {
  return nodes.map((node) => node.type === 'dir' ? `<details class="package-folder" open><summary>${folderIcon()}${escapeHtml(node.name)}/</summary>\n<div class="package-tree-children">${renderPackageTreeNodes(node.children)}</div></details>` : renderPackageFile(node.file, node.name)).join('');
}

function renderPackageDetail() {
  const asset = state.database.assets.find((item) => item.id === state.packageAssetId);
  const record = state.packageRecord;
  if (!asset || !record) return `${pageHeading('Skill 文件', 'library')}<div class="empty-state"><p>无法读取本地 Skill 文件。</p></div>`;
  return `${renderReadOnlyBanner()}${pageHeading(asset.title, 'library')}<section class="section-card package-source"><h2>GitHub Skill</h2><p>${escapeHtml(asset.skillPackage.source.repository)} · ${escapeHtml(asset.skillPackage.source.directory)} · ${escapeHtml(asset.skillPackage.source.commit.slice(0, 7))}</p><div class="section-actions"><button class="button button-ghost button-small" type="button" data-action="update-github-skill" data-id="${asset.id}">检查 GitHub 更新</button><button class="button button-ghost button-small pin-button ${asset.pinned ? 'is-pinned' : ''}" type="button" data-action="toggle-pin" data-id="${asset.id}">${asset.pinned ? '已置顶' : '置顶'}</button><button class="button button-ghost button-small" type="button" data-action="copy-asset" data-id="${asset.id}">复制 SKILL.md</button><button class="button button-ghost button-small" type="button" data-action="delete-asset" data-id="${asset.id}">永久删除</button></div></section>${renderSkillDelivery(asset)}<div class="package-category">${categoryOptions('skill', 'normal', asset.categoryId, state.packageCategoryCreating)}</div><div class="package-tree">${renderPackageTreeNodes(buildPackageFileTree(record.files))}</div>`;
}

function renderLockReset() {
  return `<div class="gate"><section class="gate-card"><div class="gate-icon">${lockIcon()}</div><h1>设置新的隐私锁</h1><form class="editor-form" id="reset-lock-form"><div class="field"><label>新密码<input id="reset-password" type="password" minlength="6" autocomplete="new-password" required /></label></div><div class="field"><label>再次输入密码<input id="reset-confirm" type="password" minlength="6" autocomplete="new-password" required /></label></div><p class="form-help" id="reset-error" hidden></p><button class="button button-primary" type="submit">设置新密码</button></form><button class="back-button" type="button" data-action="settings">返回设置</button></section></div>`;
}

function renderSites() {
  const enabled = new Set(state.database.settings.inPlace.sites);
  const extra = state.database.settings.inPlace.sites.filter((origin) => !SITE_PRESETS.some((preset) => preset.origin === origin));
  const presetRows = SITE_PRESETS.map((preset) => `<div class="setting-row"><div><div class="setting-title">${escapeHtml(preset.label)}</div><div class="setting-description">${escapeHtml(siteHost(preset.origin))}</div></div><button class="button button-ghost button-small" type="button" data-action="${enabled.has(preset.origin) ? 'disable-site' : 'enable-site'}" data-origin="${escapeHtml(preset.origin)}">${enabled.has(preset.origin) ? '停用' : '启用'}</button></div>`).join('');
  const extraRows = extra.map((origin) => `<div class="setting-row"><div><div class="setting-title">${escapeHtml(siteHost(origin))}</div><div class="setting-description">${escapeHtml(origin)}</div></div><button class="button button-ghost button-small" type="button" data-action="disable-site" data-origin="${escapeHtml(origin)}">停用</button></div>`).join('');
  return `${renderReadOnlyBanner()}${pageHeading('启用站点', 'settings')}<form class="inline-create" id="site-form"><input id="site-origin" placeholder="例如 chat.example.com" required /><button class="button button-primary" type="submit">启用</button></form><div class="settings-list">${presetRows}${extraRows}</div>`;
}

let renderedView = null;

function updateSyncDot() {
  const dot = document.querySelector<HTMLButtonElement>('#sync-dot');
  if (!dot) return;
  if (!state.librarySync?.enabled) { dot.hidden = true; return; }
  dot.hidden = false;
  const syncState = state.librarySyncBusy ? 'syncing' : (state.librarySync?.status?.state ?? 'idle');
  dot.classList.toggle('is-syncing', syncState === 'syncing');
  dot.classList.toggle('is-error', syncState === 'error');
  dot.classList.toggle('is-ok', syncState === 'success');
  const timeText = state.librarySync?.status?.lastSyncedAt ? ` · ${new Date(state.librarySync.status.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
  const tip = syncState === 'syncing'
    ? '正在同步…'
    : syncState === 'error'
      ? `${state.librarySync?.status?.message || '同步失败'}（点击查看设置）`
      : syncState === 'success'
        ? `已同步${timeText}（点击立即同步）`
        : `${state.librarySync?.status?.message || '等待同步'}（点击立即同步）`;
  dot.title = tip;
  dot.setAttribute('aria-label', tip);
}

function render() {
  updateSyncDot();
  if (!state.database) return;
  const navigationScroll = document.querySelector<HTMLElement>('.skill-navigation')?.scrollTop ?? 0;
  const viewChanged = state.view !== renderedView;
  renderedView = state.view;
  if (state.view !== 'prompt-use') promptUse.clear();
  if (state.view === 'prompt-use') {
    const editAction = `<button class="page-heading-action" type="button" data-action="prompt-edit">${promptUse.current.fromEditor ? '继续编辑' : '编辑'}</button>`;
    app.innerHTML = `${renderReadOnlyBanner()}${pageHeading(`使用 ${labels[promptUse.current.asset.type]}`, 'prompt-back', editAction)}${promptUse.render()}`;
  }
  else if (state.view === 'editor') app.innerHTML = renderEditor();
  else if (state.view === 'categories') app.innerHTML = renderReadOnlyBanner() + renderCategories();
  else if (state.view === 'settings') app.innerHTML = renderSettings();
  else if (state.view === 'sites') app.innerHTML = renderSites();
  else if (state.view === 'providers') app.innerHTML = renderReadOnlyBanner() + renderProviders();
  else if (state.view === 'provider-editor') app.innerHTML = renderReadOnlyBanner() + renderProviderEditor();
  else if (state.view === 'thresholds') app.innerHTML = renderReadOnlyBanner() + renderThresholds();
  else if (state.view === 'ai-unlock') app.innerHTML = renderReadOnlyBanner() + renderAiUnlock();
  else if (state.view === 'proposals') app.innerHTML = renderReadOnlyBanner() + renderProposals();
  else if (state.view === 'package-detail') app.innerHTML = renderPackageDetail();
  else if (state.view === 'reset-lock') app.innerHTML = renderReadOnlyBanner() + renderLockReset();
  else app.innerHTML = renderLibrary();
  if (state.view === 'settings') {
    // Restore only an unsubmitted draft, never the configured credential.
    document.querySelector<HTMLInputElement>('#library-sync-form [name=token]').value = state.librarySyncDraft?.token ?? '';
    if (state.librarySyncBusy) document.querySelectorAll<HTMLInputElement | HTMLButtonElement>('#library-sync-form input, #library-sync-form button').forEach((control) => { control.disabled = true; });
  }
  if (state.view === 'editor') editor.feedback();
  if (state.view === 'prompt-use') {
    promptUse.feedback();
    if (viewChanged) document.querySelector<HTMLTextAreaElement>('#prompt-use-form [data-variable="0"]')?.focus();
  }
  for (const menu of document.querySelectorAll<HTMLElement>('.category-menu:not([hidden])')) {
    const picker = menu.parentElement;
    const rect = picker?.getBoundingClientRect();
    const menuWidth = menu.offsetWidth || 190;
    const overflowRight = rect ? rect.left + menuWidth > window.innerWidth - 12 : false;
    const fitsRightAligned = rect ? rect.right - menuWidth >= 12 : false;
    menu.classList.toggle('align-right', overflowRight && fitsRightAligned);
  }
  const navigation = document.querySelector<HTMLElement>('.skill-navigation');
  if (navigation) navigation.scrollTop = navigationScroll;
  if (viewChanged) {
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }
}

async function setNormalTab(tab) {
  state.activeTab = tab;
  state.privacy = 'normal';
  state.search = '';
  state.selectedIndex = -1;
  state.categoryId = null;
  await commit((db) => setLastNormalTab(db, tab));
  render();
}

function openPrivate() {
  state.activeTab = 'aigc';
  state.privacy = 'private';
  state.search = '';
  state.categoryId = null;
  state.view = 'library';
  render();
}

function assetById(id) {
  return state.database.assets.find((asset) => asset.id === id);
}

async function beginPackageCategoryCreate() {
  state.packageCategoryCreating = true;
  render();
  document.querySelector<HTMLInputElement>('#editor-new-category')?.focus();
}

async function createPackageCategory() {
  const name = document.querySelector<HTMLInputElement>('#editor-new-category')?.value ?? '';
  try {
    await commit((db) => {
      const created = createCategory(db, 'skill', name);
      return setAssetCategory(created.database, state.packageAssetId, created.category.id);
    });
    state.packageCategoryCreating = false;
    render();
    showToast('分类已新建并选中');
  } catch (error) {
    showToast(error.message || '新建分类失败。');
  }
}

async function updatePackageCategory(categoryId) {
  const asset = assetById(state.packageAssetId);
  if (!asset) return;
  const nextId = categoryId || null;
  if ((asset.categoryId || null) === nextId && asset.categorySource === 'manual') return;
  try {
    await commit((db) => setAssetCategory(db, asset.id, nextId));
    render();
    showToast('分类已更新');
  } catch (error) {
    showToast(error.message || '分类更新失败。');
    render();
  }
}

function showConfirm({ title, description, actionLabel, danger = false, onConfirm }) {
  confirmTitle.textContent = title;
  confirmDescription.textContent = description;
  confirmAction.textContent = actionLabel;
  confirmAction.className = `button ${danger ? 'button-danger' : 'button-primary'}`;
  confirmCallback = onConfirm;
  confirmDialog.returnValue = '';
  confirmDialog.showModal();
}

function flashCopiedButton(button: HTMLElement | null) {
  if (!button) return;
  const original = button.dataset.originalHtml ?? button.innerHTML;
  button.dataset.originalHtml = original;
  button.classList.add('is-copied');
  button.closest('.asset-row')?.classList.add('is-copied-row');
  button.innerHTML = '<span class="copied-check" aria-hidden="true">✓</span>已复制';
  const prevTimer = Number(button.dataset.copiedTimer || 0);
  if (prevTimer) clearTimeout(prevTimer);
  const timer = window.setTimeout(() => {
    button.classList.remove('is-copied');
    button.closest('.asset-row')?.classList.remove('is-copied-row');
    if (button.dataset.originalHtml) button.innerHTML = button.dataset.originalHtml;
    delete button.dataset.copiedTimer;
  }, 1100);
  button.dataset.copiedTimer = String(timer);
}

async function copyText(text, { recordId = null, feedbackEl = null }: { recordId?: string | null; feedbackEl?: HTMLElement | null } = {}) {
  try {
    await navigator.clipboard.writeText(text);
    flashCopiedButton(feedbackEl);
    showToast('已复制到剪贴板');
    if (recordId && !state.readOnly) await commit((db) => recordAssetUse(db, recordId));
  } catch {
    showToast('复制失败，请手动复制。');
  }
}

async function deleteAsset(id) {
  const asset = assetById(id);
  if (!asset) return;
  showConfirm({
    title: '永久删除',
    description: `“${displayTitle(asset)}”将被永久删除，无法恢复。${asset.type === 'skill' && deliverySummary(asset).length ? `已投递到 ${deliverySummary(asset).join('、')} 的副本不会自动删除，请先在详情页撤回。` : ''}`,
    actionLabel: '永久删除',
    danger: true,
    onConfirm: async () => {
      if (state.readOnly) {
        showToast('当前为只读，修改不会保存。');
        throw new Error(READ_ONLY_MESSAGE);
      }
      state.database = await removeAssetAndPackage(state.database, id, {
        deletePackage
      });
      editor.clear();
      state.view = 'library';
      render();
      showToast('已永久删除');
    }
  });
}

function moveAsset(id, target) {
  const asset = assetById(id);
  if (!asset) return;
  const isPrivateTarget = target === 'private';
  showConfirm({
    title: isPrivateTarget ? '移入私密库' : '移出私密库',
    description: isPrivateTarget
      ? `“${displayTitle(asset)}”将从普通 AIGC Prompt 移入私密库。移入成功后，普通库中的原件将被删除。`
      : `“${displayTitle(asset)}”将转为普通 AIGC Prompt，可在未解锁状态下直接查看。移出成功后，私密库中的原件将被删除。`,
    actionLabel: isPrivateTarget ? '移入私密库' : '移出私密库',
    onConfirm: async () => {
      await commit((db) => moveAigcAsset(db, id, target));
      editor.clear();
      state.activeTab = 'aigc';
      state.privacy = target;
      state.view = 'library';
      render();
      showToast(isPrivateTarget ? '已移入私密库' : '已移出私密库');
    }
  });
}

async function handlePrivateGate(form: HTMLFormElement) {
  const mode = form.dataset.mode;
  const password = form.querySelector<HTMLInputElement>('#gate-password').value;
  const error = form.querySelector<HTMLElement>('#gate-error');
  const setError = (message) => { error.textContent = message; error.hidden = false; };
  if (mode === 'setup') {
    if (password !== form.querySelector<HTMLInputElement>('#gate-confirm').value) return setError('两次输入的密码不一致。');
    try { await commit((db) => setPrivacyPassword(db, password)); } catch (reason) { return setError(reason.message); }
  } else if (!await verifyPrivacyPassword(state.database, password)) return setError('密码不正确。');
  state.unlockedPrivate = true;
  void sendBackground({ type: 'library-sync-unlock-private', password }).catch(() => {});
  if (state.lockReturn === 'export') {
    state.lockReturn = null;
    state.view = 'settings';
    render();
    await requestExport();
  } else {
    state.view = 'library';
    render();
  }
}

async function resetLock(form: HTMLFormElement) {
  const password = form.querySelector<HTMLInputElement>('#reset-password').value;
  const error = form.querySelector<HTMLElement>('#reset-error');
  if (password !== form.querySelector<HTMLInputElement>('#reset-confirm').value) {
    error.textContent = '两次输入的密码不一致。';
    error.hidden = false;
    return;
  }
  try {
    await commit((db) => setPrivacyPassword(db, password));
    void sendBackground({ type: 'clear-ai-session' });
    void sendBackground({ type: 'clear-private-sync-session' }).catch(() => {});
    void sendBackground({ type: 'library-sync-unlock-private', password }).catch(() => {});
    state.unlockedPrivate = true;
    state.view = 'settings';
    render();
    showToast('隐私锁已更新');
  } catch (reason) {
    error.textContent = reason.message || '设置失败，请重试。';
    error.hidden = false;
  }
}

async function requestExport() {
  if (exportRequiresUnlock(state.database) && !state.unlockedPrivate) {
    showConfirm({
      title: '需要解锁私密库',
      description: '解锁后才能导出包含私密内容的完整备份。',
      actionLabel: '前往解锁',
      onConfirm: () => {
        state.lockReturn = 'export';
        openPrivate();
      }
    });
    return;
  }
  showConfirm({
    title: '导出全部数据',
    description: '备份文件包含私密内容，请自行妥善保存。',
    actionLabel: '导出备份',
    onConfirm: performExport
  });
}

async function performExport() {
  const packages = await exportPackages(state.database.assets.map((asset) => asset.skillPackage?.packageId));
  const backup = createBackup(state.database, Date.now(), packages);
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `futurecontext-backup-${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  showToast('备份已导出，请妥善保存。');
}

async function importBackup(file) {
  if (!file) return;
  try {
    const result = await importBackupRecords(state.database, await file.text(), { putPackage, deletePackage });
    state.database = result.database;
    state.readOnly = isReadOnlyDatabase(state.database);
    state.categoryId = null;
    render();
    showToast(`已导入 ${result.imported} 项，跳过 ${result.skipped} 项`);
  } catch (error) {
    showToast(error.message || '导入失败，请选择有效的备份文件。');
  } finally {
    backupInput.value = '';
  }
}

async function openAsset(asset, manage = false) {
  if (!asset) return;
  if (promptTemplateEnabled(asset) && !manage) return openPromptUse(asset);
  if (standaloneTab && asset.type === 'skill' && !manage) {
    reader.open(asset.id);
    state.view = 'library';
    state.activeTab = 'skill';
    render();
    document.querySelector<HTMLElement>('.reader-header')?.scrollIntoView?.({ block: 'start' });
    return;
  }
  if (asset.skillPackage?.packageId) {
    state.packageAssetId = asset.id;
    state.packageRecord = await getPackage(asset.skillPackage.packageId);
    state.packageCategoryCreating = false;
    state.view = 'package-detail';
    render();
    await scanBoundDeliveries();
    if (state.view === 'package-detail' && state.packageAssetId === asset.id) render();
    return;
  }
  openEditor(asset);
  await scanBoundDeliveries();
  if (state.view === 'editor' && editor.current?.assetId === asset.id) render();
}

async function activateProvider(id) {
  await commit((db) => updateAiSettings(db, { activeProviderId: id }));
  render();
  showToast('已设为当前 Provider');
}

function deleteProvider(id) {
  const provider = state.database.ai.providers.find((item) => item.id === id);
  if (!provider) return;
  showConfirm({ title: '删除 Provider', description: `“${provider.label}”的加密 API Key 将被删除。`, actionLabel: '删除 Provider', danger: true, onConfirm: async () => {
    await sendBackground({ type: 'delete-provider', id });
    state.database = await loadDatabase(); state.view = 'providers'; render(); showToast('Provider 已删除');
  } });
}

async function beginAiAction(action) {
  const provider = action.providerId ? state.database.ai.providers.find((item) => item.id === action.providerId) : state.database.ai.providers.find((item) => item.id === state.database.ai.activeProviderId);
  if (!provider) return showToast('请先配置并选择一个 Provider。');
  if (action.providerId && action.providerId !== state.database.ai.activeProviderId) await activateProvider(action.providerId);
  const status = await sendBackground({ type: 'ai-session-status' });
  state.aiUnlockAction = action;
  if (!status.unlocked) { state.view = 'ai-unlock'; return render(); }
  await completeAiAction();
}

async function completeAiAction() {
  const action = state.aiUnlockAction;
  if (!action) return;
  if (action.type === 'test') { await sendBackground({ type: 'test-provider', id: action.providerId ?? state.database.ai.activeProviderId }); showToast('连接测试成功'); state.view = 'providers'; }
  if (action.type === 'organize') { const result = await sendBackground({ type: 'queue-existing' }); showToast(result.count ? `已加入 ${result.count} 项后台整理` : '没有可整理的内容'); state.view = 'settings'; }
  state.aiUnlockAction = null;
  state.database = await loadDatabase(); render();
}

async function resolveProposal(id, action) {
  await commit((db) => resolveStructureProposal(db, id, action));
  render();
  showToast(action === 'apply' ? '分类方案已应用' : '已保留当前分类');
}

async function queryContentTab() {
  const sourceTab = pageParams.get('tab');
  if (standaloneTab && sourceTab && /^\d+$/.test(sourceTab)) {
    try {
      const tab = await chrome.tabs.get(Number(sourceTab));
      if (tab?.id && !isRestrictedTabUrl(tab.url)) return tab;
    } catch { /* 来源标签已关闭时查询当前网页。 */ }
  }
  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (current?.id && !isRestrictedTabUrl(current.url)) return current;
  const [focused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (focused?.id && !isRestrictedTabUrl(focused.url)) return focused;
  return current ?? focused ?? null;
}

async function collectGitHubSkillFromPage() {
  await withGithubProgress('[data-action="collect-github-skill"]', '正在从 GitHub 收集…', async () => {
    try {
      let tabId = state.tabId;
      let tabUrl = state.tabUrl || '';
      await requestOrigins(['https://github.com/*', 'https://api.github.com/*']);
      if (tabId) {
        try {
          const tab = await chrome.tabs.get(tabId);
          if (tab?.url) tabUrl = tab.url;
        } catch { /* 打开弹窗时的标签可能已关闭。 */ }
      }
      if (isRestrictedTabUrl(tabUrl)) {
        const tab = await queryContentTab();
        tabId = tab?.id ?? tabId;
        tabUrl = tab?.url || tabUrl;
      }
      const inspection = inspectGitHubSkillUrl(tabUrl);
      if (inspection.kind !== 'skill-file') throw new Error(githubSkillUrlError(inspection.kind));
      if (!tabId) throw new Error('无法读取该文件页的仓库信息，请刷新后重试。');
      const result = await sendBackground({ type: 'collect-github-skill', tabId, url: tabUrl });
      state.database = await loadDatabase(); render();
      showToast(githubSuccessToast(result.duplicate ? '已是当前保存版本' : 'GitHub Skill 已保存', result.hasToken));
    } catch (error) { showToast(error.message || '收集 GitHub Skill 失败。'); }
  });
}

async function updateGitHubSkill(id) {
  await withGithubProgress('[data-action="update-github-skill"]', '正在检查 GitHub 更新…', async () => {
    try {
      const result = await sendBackground({ type: 'update-github-skill', assetId: id });
      state.database = await loadDatabase();
      if (result.changed) { state.packageRecord = await getPackage(result.asset.skillPackage.packageId); render(); showToast(githubSuccessToast('已更新为 GitHub 最新版本', result.hasToken)); }
      else showToast(githubSuccessToast('已是当前保存版本', result.hasToken));
    } catch (error) { showToast(error.message || '检查 GitHub 更新失败。'); }
  });
}

async function handleClick(event: MouseEvent) {
  const targetElement = event.target as HTMLElement;
  const readerLink = targetElement.closest<HTMLAnchorElement>('.skill-markdown a');
  if (readerLink?.dataset.readerFile) { event.preventDefault(); reader.readFile(readerLink.dataset.readerFile, readerLink.dataset.readerHash); return; }
  if (readerLink?.dataset.readerHash !== undefined) { event.preventDefault(); reader.scrollHeading(readerLink.dataset.readerHash); return; }
  if (!targetElement.closest('.editor-select-wrap')) {
    document.querySelectorAll<HTMLElement>('.editor-category-menu:not([hidden])').forEach((menu) => {
      menu.hidden = true;
      menu.previousElementSibling?.setAttribute('aria-expanded', 'false');
      menu.previousElementSibling?.classList.remove('is-open');
    });
  }
  const button = targetElement.closest('button');
  if (!button) {
    if (!targetElement.closest('.category-picker') && (state.categoryMenuOpen || state.sortMenuOpen)) {
      state.categoryMenuOpen = false;
      state.sortMenuOpen = false;
      render();
    }
    return;
  }
  const action = button.dataset.action;
  if (button.dataset.tab) return setNormalTab(button.dataset.tab);
  if (button.dataset.privacy === 'normal') return setNormalTab('aigc');
  if (button.dataset.privacy === 'private') return openPrivate();
  if (button.dataset.category !== undefined) {
    state.categoryId = button.dataset.category || null;
    state.categoryMenuOpen = false;
    return render();
  }
  if (!action) return;
  if (editor.current?.saving || editor.current?.closing) return;
  if (action.startsWith('prompt-')) return promptUse.action(action);
  if (action === 'read-skill') return openAsset(assetById(button.dataset.id));
  if (action === 'read-skill-file') return reader.readFile(button.dataset.path);
  if (action === 'manage-reader-skill') return openAsset(assetById(button.dataset.id), true);
  if (action === 'open-tab') {
    button.disabled = true;
    try {
      if (state.view === 'editor') await editor.persistDraft();
      if (state.view === 'settings' && !await persistSyncForm(document.querySelector<HTMLFormElement>('#library-sync-form'))) throw new Error('暂存失败');
      const url = new URL(chrome.runtime.getURL(EXTENSION_PATHS.popup));
      url.searchParams.set('mode', 'tab');
      if (state.view === 'settings') url.searchParams.set('view', 'settings');
      if (state.tabId != null) url.searchParams.set('tab', String(state.tabId));
      const selectedId = editor.current?.assetId ?? state.packageAssetId ?? reader.selectedId;
      if (selectedId && assetById(selectedId)?.type === 'skill') url.searchParams.set('asset', selectedId);
      await chrome.tabs.create({ url: url.href });
    } catch { showToast('无法打开新标签页，请重试。'); }
    finally { button.disabled = false; }
    return;
  }
  if (action === 'close-drawer') { window.parent?.postMessage?.({ type: 'fc-drawer-close' }, '*'); return; }
  if (action === 'home') return state.view === 'editor' ? editor.requestReturn() : (state.view = 'library', render());
  if (action === 'library-sync-remove' || action === 'library-sync-draft-discard') {
    if (state.librarySyncBusy) return;
    state.librarySyncBusy = true; render();
    try {
      const result = await sendBackground({ type: action });
      if (action === 'library-sync-remove') state.librarySync = result;
      resetSyncFormDraft(result);
    } catch (error) { showToast(error.message); }
    finally { state.librarySyncBusy = false; render(); }
    return;
  }
  if (action === 'library-sync-now') {
    state.librarySyncBusy = true; render();
    try { state.librarySync = await sendBackground({ type: 'library-sync-now' }); showToast(state.librarySync.status.message); }
    catch (error) { showToast(error.message); try { state.librarySync = await sendBackground({ type: 'library-sync-settings' }); } catch { /* Existing status remains. */ } }
    finally { state.librarySyncBusy = false; render(); }
    return;
  }
  if (action === 'remove-github-token') {
    try { await saveGitHubToken(''); state.githubTokenConfigured = false; render(); showToast('GitHub Token 已移除，将使用匿名请求。'); }
    catch { showToast('无法移除 GitHub Token，请重试。'); }
    return;
  }
  if (action === 'settings') {
    if (state.view === 'editor') return editor.requestReturn();
    return openAgentFolderSettings();
  }
  if (action === 'open-agent-settings') return openAgentFolderSettings();
  if (action === 'library') { state.view = 'library'; return render(); }
  if (action === 'editor-back') return editor.requestReturn();
  if (action === 'new-asset') return openEditor();
  if (action === 'open-asset') return openAsset(assetById(button.dataset.id));
  if (action === 'sync-dot') {
    if (state.librarySync?.status?.state === 'error') { state.view = 'settings'; return render(); }
    if (state.librarySyncBusy) return;
    state.librarySyncBusy = true; updateSyncDot();
    try { state.librarySync = await sendBackground({ type: 'library-sync-now' }); showToast(state.librarySync.status.message); }
    catch (error) { showToast(error.message); try { state.librarySync = await sendBackground({ type: 'library-sync-settings' }); } catch { /* Existing status remains. */ } }
    finally { state.librarySyncBusy = false; updateSyncDot(); }
    return;
  }
  if (action === 'copy-asset') {
    const asset = assetById(button.dataset.id);
    if (promptTemplateEnabled(asset)) return openPromptUse(asset);
    return copyText(formatSkillInsert(asset?.content ?? '', asset?.type), { recordId: button.dataset.id, feedbackEl: button });
  }
  if (action === 'copy-editor') {
    const values = editor.values();
    if (values.templateEnabled) {
      editor.capture();
      return openPromptUse({ id: editor.current.assetId, type: editor.current.type, privacy: editor.current.privacy, ...values }, { fromEditor: true });
    }
    const content = formatSkillInsert(values.content, editor.current?.type);
    return editor.current?.assetId ? copyText(content, { recordId: editor.current.assetId }) : copyText(content);
  }
  if (action === 'toggle-editor-category') {
    const wrap = button.closest('.editor-select-wrap');
    const menu = wrap?.querySelector<HTMLElement>('.editor-category-menu');
    if (menu) {
      const opening = Boolean(menu.hidden);
      menu.hidden = !opening;
      button.setAttribute('aria-expanded', String(opening));
      button.classList.toggle('is-open', opening);
    }
    return;
  }
  if (action === 'pick-editor-category') {
    const wrap = button.closest('.editor-select-wrap');
    const select = wrap?.querySelector<HTMLSelectElement>('#editor-category');
    const trigger = wrap?.querySelector<HTMLButtonElement>('.editor-select-trigger');
    const menu = wrap?.querySelector<HTMLElement>('.editor-category-menu');
    const value = button.dataset.value ?? '';
    if (select) {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (trigger) {
      const label = trigger.querySelector('span');
      if (label) label.textContent = button.textContent ?? '未分类';
      trigger.setAttribute('aria-expanded', 'false');
      trigger.classList.remove('is-open');
    }
    if (menu) {
      menu.querySelectorAll<HTMLElement>('.menu-item').forEach((item) => item.classList.toggle('is-active', item === button));
      menu.hidden = true;
    }
    return;
  }
  if (action === 'new-category-from-editor') return state.view === 'package-detail' ? beginPackageCategoryCreate() : editor.beginCategoryCreate();
  if (action === 'create-category-from-editor') return state.view === 'package-detail' ? createPackageCategory() : editor.createCategory();
  if (action === 'cancel-category-from-editor') {
    if (state.view === 'package-detail') state.packageCategoryCreating = false;
    else if (editor.current) editor.cancelCategoryCreate();
    return render();
  }
  if (action === 'toggle-category-menu') { state.categoryMenuOpen = !state.categoryMenuOpen; state.sortMenuOpen = false; return render(); }
  if (action === 'toggle-sort-menu') { state.sortMenuOpen = !state.sortMenuOpen; state.categoryMenuOpen = false; return render(); }
  if (action === 'set-sort') { try { await commit((db) => setSortBy(db, state.activeTab, button.dataset.sort as SortBy)); state.sortMenuOpen = false; render(); } catch (error) { showToast(error.message || '排序切换失败。'); } return; }
  if (action === 'toggle-pin') { try { const asset = assetById(button.dataset.id); await commit((db) => setAssetPinned(db, button.dataset.id, !asset?.pinned)); render(); showToast(asset?.pinned ? '已取消置顶' : '已置顶'); } catch (error) { showToast(error.message || '置顶操作失败。'); } return; }
  if (action === 'dismiss-notice') { state.notice = null; return render(); }
  if (action === 'enable-current-site') { try { await enableSiteOrigin(state.tabOrigin); render(); } catch (error) { showToast(error.message || '启用失败。'); } return; }
  if (action === 'ignore-current-site') { try { await commit((db) => ignoreSite(db, state.tabOrigin)); render(); } catch (error) { showToast(error.message || '操作失败。'); } return; }
  if (action === 'manage-sites') { state.view = 'sites'; return render(); }
  if (action === 'enable-site') { try { await enableSiteOrigin(button.dataset.origin); render(); } catch (error) { showToast(error.message || '启用失败。'); } return; }
  if (action === 'disable-site') { try { await disableSiteOrigin(button.dataset.origin); render(); } catch (error) { showToast(error.message || '停用失败。'); } return; }
  if (action === 'manage-categories') { state.manageScope = currentScope(); state.categoryEditId = null; state.view = 'categories'; return render(); }
  if (action === 'rename-category') { state.categoryEditId = button.dataset.id; return render(); }
  if (action === 'cancel-category-rename') { state.categoryEditId = null; return render(); }
  if (action === 'delete-category') return deleteManagedCategory(button.dataset.id);
  if (action === 'delete-asset') return deleteAsset(button.dataset.id);
  if (action === 'move-asset') return moveAsset(button.dataset.id, button.dataset.target);
  if (action === 'private-gate-back') { state.lockReturn = null; state.privacy = 'normal'; return render(); }
  if (action === 'reset-lock') return beginResetLock();
  if (action === 'export-backup') return requestExport();
  if (action === 'import-backup') return backupInput.click();
  if (action === 'manage-providers') { state.view = 'providers'; return render(); }
  if (action === 'new-provider') { state.providerEditId = null; state.view = 'provider-editor'; return render(); }
  if (action === 'edit-provider') { state.providerEditId = button.dataset.id; state.view = 'provider-editor'; return render(); }
  if (action === 'activate-provider') return activateProvider(button.dataset.id);
  if (action === 'delete-provider') return deleteProvider(button.dataset.id);
  if (action === 'test-provider') return beginAiAction({ type: 'test', providerId: button.dataset.id });
  if (action === 'organize-existing') return beginAiAction({ type: 'organize' });
  if (action === 'view-proposals') { state.view = 'proposals'; return render(); }
  if (action === 'edit-ai-thresholds') { state.view = 'thresholds'; return render(); }
  if (action === 'apply-proposal') return resolveProposal(button.dataset.id, 'apply');
  if (action === 'dismiss-proposal') return resolveProposal(button.dataset.id, 'dismiss');
  if (action === 'edit-proposal') { state.proposalEditingId = button.dataset.id; return render(); }
  if (action === 'cancel-proposal-edit') { state.proposalEditingId = null; return render(); }
  if (action === 'collect-github-skill') return collectGitHubSkillFromPage();
  if (action === 'update-github-skill') return updateGitHubSkill(button.dataset.id);
  if (action === 'deliver-skill') return runFolderAction('deliver', { assetId: button.dataset.id, target: button.dataset.target });
  if (action === 'refresh-skill') return confirmRefreshSkill(button.dataset.id, button.dataset.target);
  if (action === 'recall-skill') return confirmRecallSkill(button.dataset.id, button.dataset.target);
  if (action === 'bind-agent-folder') return runFolderAction('bind', { target: button.dataset.target });
  if (action === 'allow-agent-folder') return runFolderAction('allow', { target: button.dataset.target });
  if (action === 'unbind-agent-folder') return runFolderAction('unbind', { target: button.dataset.target });
}

async function openAgentFolderSettings() {
  if (editor.current) editor.clear();
  state.view = 'settings';
  render();
  try {
    state.agentBindings = await listBindings();
    await scanBoundDeliveries();
    if (state.view === 'settings') refreshAgentFolderSettings();
  } catch { state.agentBindings = []; }
}

async function runFolderAction(action: string, { assetId = '', target }: {assetId?: string; target?: string} = {}) {
  if (state.readOnly) return showToast('当前为只读，修改不会保存。');
  try {
    const result = await runDeliverAction({
      action,
      assetId,
      target,
      pickFolder: action === 'bind',
      allowAccess: action !== 'bind' && action !== 'unbind'
    });
    await refreshBindingsAndDisk();
    showToast(result.message);
  } catch (error) {
    if (error?.name === 'AbortError' || /aborted|The user aborted/i.test(String(error.message || ''))) return;
    showToast(error.message || '操作失败。');
  }
}

function confirmRefreshSkill(assetId, target) {
  const label = AGENT_TARGETS.find((item) => item.id === target)?.label ?? target;
  showConfirm({
    title: '更新本地',
    description: `将用库里的版本覆盖 ${label} 里已有的同名 Skill。不写投递标记，撤回不会删除它。`,
    actionLabel: '更新本地',
    onConfirm: () => runFolderAction('refresh', { assetId, target })
  });
}

function confirmRecallSkill(assetId, target) {
  const label = AGENT_TARGETS.find((item) => item.id === target)?.label ?? target;
  showConfirm({
    title: '撤回投递',
    description: `将从 ${label} 的 skills 目录删除 Cue 写下的副本。库里的收藏保留。`,
    actionLabel: '撤回投递',
    onConfirm: () => runFolderAction('recall', { assetId, target })
  });
}

async function deleteManagedCategory(id) {
  const category = state.database.categories.find((item) => item.id === id);
  if (!category) return;
  const count = categoryUsage(state.database, id);
  showConfirm({
    title: '删除分类',
    description: count ? `“${category.name}”中的 ${count} 项内容将移入未分类。` : `“${category.name}”将被删除。`,
    actionLabel: '删除分类',
    danger: true,
    onConfirm: async () => {
      await commit((db) => deleteCategory(db, id));
      if (state.categoryId === id) state.categoryId = null;
      render();
      showToast('分类已删除');
    }
  });
}

function beginResetLock() {
  const goToReset = () => { state.view = 'reset-lock'; render(); };
  if (!hasPrivacyLock(state.database)) return goToReset();
  showConfirm({
    title: '重设隐私锁',
    description: '重设后可直接进入私密库并设置新密码。',
    actionLabel: '重设隐私锁',
    danger: true,
    onConfirm: goToReset
  });
}

async function handleSubmit(event) {
  const form = event.target as HTMLFormElement;
  event.preventDefault();
  if (form.id === 'library-sync-form') {
    if (state.librarySyncBusy) return;
    const config = syncFormValues(form);
    void persistSyncForm(form);
    state.librarySyncBusy = true; render();
    try {
      const target = String(config.repository ?? '').trim();
      const origins = /^https:\/\//i.test(target) && !/^https:\/\/github\.com\//i.test(target)
        ? [`${new URL(target).origin}/*`]
        : ['https://api.github.com/*'];
      await requestOrigins(origins);
      state.librarySync = await sendBackground({ type: 'library-sync-configure', config });
      resetSyncFormDraft(state.librarySync);
      render();
      if (state.librarySync.enabled) state.librarySync = await sendBackground({ type: 'library-sync-now' });
    } catch (error) { showToast(error.message); }
    finally { state.librarySyncBusy = false; render(); }
    return;
  }
  if (form.id === 'github-token-form') {
    const input = form.querySelector<HTMLInputElement>('#github-token');
    const token = input.value;
    input.value = '';
    try {
      if (!token.trim()) throw new Error('请输入 Token；如需清除，请使用移除按钮。');
      await saveGitHubToken(token);
      state.githubTokenConfigured = true;
      render();
      showToast('GitHub Token 已保存，后续收集和更新将使用认证请求。');
    } catch (error) {
      const status = document.querySelector<HTMLElement>('#github-token-status');
      if (status) status.textContent = error.message;
    }
    return;
  }
  if (form.id === 'editor-form') return editor.save();
  if (form.id === 'prompt-use-form') return promptUse.copy();
  if (form.id === 'private-gate-form') return handlePrivateGate(form);
  if (form.id === 'reset-lock-form') return resetLock(form);
  if (form.id === 'provider-form') {
    const kind = form.querySelector<HTMLSelectElement>('#provider-kind').value;
    const provider = {
      id: form.dataset.id || undefined,
      kind,
      label: form.querySelector<HTMLInputElement>('#provider-label').value,
      baseUrl: form.querySelector<HTMLInputElement>('#provider-base-url').value,
      model: form.querySelector<HTMLInputElement>('#provider-model').value,
      apiKey: form.querySelector<HTMLInputElement>('#provider-api-key').value
    };
    try {
      await requestOrigins([`${providerOrigin({ baseUrl: provider.baseUrl })}/*`]);
      await sendBackground({ type: 'save-provider', provider, password: form.querySelector<HTMLInputElement>('#provider-password').value });
      state.database = await loadDatabase(); state.view = 'providers'; render(); showToast('Provider 已保存');
    } catch (error) { showToast(error.message || '保存 Provider 失败。'); }
    return;
  }
  if (form.id === 'threshold-form') {
    const thresholds = Object.fromEntries(['uncategorized', 'restructureChanges', 'restructureDays'].map((name) => [name, Number(form.elements[name].value)]));
    await commit((db) => updateAiSettings(db, { thresholds: thresholds as Database['ai']['thresholds'] })); state.view = 'settings'; render(); showToast('整理阈值已保存'); return;
  }
  if (form.id === 'ai-unlock-form') {
    const error = form.querySelector<HTMLElement>('#ai-unlock-error');
    try { await sendBackground({ type: 'unlock-ai', password: form.querySelector<HTMLInputElement>('#ai-unlock-password').value }); await completeAiAction(); }
    catch (reason) { error.textContent = reason.message || '解锁失败。'; error.hidden = false; }
    return;
  }
  if (form.id === 'proposal-form') {
    const proposal = state.database.ai.proposals.find((item) => item.id === form.dataset.id);
    const groups = (proposal?.groups ?? []).map((_, index) => ({ from: form.elements[`from-${index}`].value.split('/'), to: form.elements[`to-${index}`].value }));
    await commit((db) => updateStructureProposal(db, form.dataset.id, groups));
    state.proposalEditingId = null;
    await resolveProposal(form.dataset.id, 'apply');
    return;
  }
  if (form.id === 'category-create-form') {
    try {
      await commit((db) => createCategory(db, state.manageScope, form.querySelector<HTMLInputElement>('#new-category-name').value).database);
      render();
      showToast('分类已新建');
    } catch (error) { showToast(error.message || '新建分类失败。'); }
  }
  if (form.id === 'category-rename-form') {
    try {
      await commit((db) => renameCategory(db, form.dataset.id, form.querySelector<HTMLInputElement>('[name=name]').value));
      state.categoryEditId = null;
      render();
      showToast('分类已重命名');
    } catch (error) { showToast(error.message || '重命名失败。'); }
  }
  if (form.id === 'site-form') {
    try {
      const origin = normalizeSiteOrigin(form.querySelector<HTMLInputElement>('#site-origin').value);
      await enableSiteOrigin(origin);
      state.view = 'sites';
      render();
    } catch (error) { showToast(error.message || '启用失败。'); }
  }
}

async function initialize() {
  try {
    state.database = await loadDatabase();
    state.readOnly = isReadOnlyDatabase(state.database);
    state.githubTokenConfigured = Boolean(await githubToken());
    try { state.librarySync = await sendBackground({ type: 'library-sync-open' }); } catch { /* Offline local use remains available. */ }
    try {
      state.librarySyncDraft = await sendBackground({ type: 'library-sync-draft-read' });
      if (state.librarySyncDraft) syncDraftMessage = '已恢复未保存的输入，请继续填写或放弃暂存。';
    } catch { syncDraftMessage = '暂存读取失败，关闭前请重试，或在新标签页中继续填写。'; }
    if (pageParams.get('view') === 'settings' || (state.librarySyncDraft && !pageParams.has('asset'))) state.view = 'settings';
    state.activeTab = ['generic', 'skill', 'aigc', 'command'].includes(state.database.settings.lastNormalTab) ? state.database.settings.lastNormalTab : 'generic';
    if (standaloneTab && assetById(reader.selectedId)?.type === 'skill') state.activeTab = 'skill';
    try { state.agentBindings = await listBindings(); } catch { state.agentBindings = []; }
    try { await scanBoundDeliveries(); } catch { /* 未授权读取时按元数据展示。 */ }
    try {
      const notice = await sendBackground({ type: 'read-notice' });
      if (notice?.message) state.notice = notice.message;
    } catch { /* 后台可能尚未就绪。 */ }
    try {
      const tab = await queryContentTab();
      state.tabId = tab?.id ?? null;
      state.tabUrl = tab?.url ?? '';
      state.tabOrigin = originOfUrl(tab?.url ?? '');
    } catch { /* 无 tabs 权限时跳过。 */ }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes['futurecontext.github-sync-status']) { state.librarySync = { ...state.librarySync, status: changes['futurecontext.github-sync-status'].newValue as SyncStatus }; updateSyncDot(); if (state.view === 'settings' && !document.querySelector<HTMLFormElement>('#library-sync-form')?.contains(document.activeElement)) render(); }
      if (area !== 'local' || !changes[APP_STORAGE_KEY]) return;
      const next = normalizeDatabase(changes[APP_STORAGE_KEY].newValue);
      if ((next.revision ?? 0) === (state.database?.revision ?? 0)) return;
      state.database = next;
      state.readOnly = isReadOnlyDatabase(next);
      if (applyingOwnWrite) return;
      if (state.view === 'prompt-use') { promptUse.feedback(); return; }
      if (state.view === 'editor' && editor.current) {
        editor.capture();
        // External background writes must not replace focused form controls.
        editor.feedback();
        return;
      }
      if (state.view === 'settings' && document.querySelector<HTMLFormElement>('#library-sync-form')?.contains(document.activeElement)) return;
      render();
    });
    render();
    if (sidePanelMode && state.view === 'library') document.querySelector<HTMLInputElement>('#search')?.focus();
  } catch {
    app.innerHTML = '<div class="empty-state"><p>无法读取本地资料库。</p></div>';
  }
}

document.addEventListener('click', (event) => { void handleClick(event); });
app.addEventListener('keydown', (event) => {
  const targetElement = event.target as HTMLElement;
  if (state.view === 'prompt-use' && event.key === 'Enter' && (event.ctrlKey || event.metaKey) && targetElement.closest('#prompt-use-form')) {
    event.preventDefault();
    void promptUse.copy();
    return;
  }
  if (targetElement.id !== 'search' || state.view !== 'library' || state.categoryMenuOpen || state.sortMenuOpen) return;
  const assets = visibleLibraryAssets();
  if (!assets.length) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    state.selectedIndex = event.key === 'ArrowDown'
      ? (state.selectedIndex < 0 ? 0 : Math.min(assets.length - 1, state.selectedIndex + 1))
      : (state.selectedIndex < 0 ? assets.length - 1 : Math.max(0, state.selectedIndex - 1));
    const rows = document.querySelectorAll<HTMLElement>('.asset-row');
    rows.forEach((row, index) => row.classList.toggle('is-selected', index === state.selectedIndex));
    rows[state.selectedIndex]?.scrollIntoView?.({ block: 'nearest' });
    return;
  }
  if (event.key === 'Enter') {
    if (state.selectedIndex < 0 && !state.search.trim()) return;
    event.preventDefault();
    const asset = assets[state.selectedIndex] ?? assets[0];
    if (!asset) return;
    if (promptTemplateEnabled(asset)) { openPromptUse(asset); return; }
    void copyText(formatSkillInsert(asset.content, asset.type), { recordId: asset.id }).then(() => {
      if (drawerMode) setTimeout(() => window.parent?.postMessage?.({ type: 'fc-drawer-close' }, '*'), 180);
    });
  }
});
app.addEventListener('input', (event) => {
  const targetElement = event.target as HTMLInputElement;
  if (targetElement.closest('#prompt-use-form')) { promptUse.input(event.target as HTMLTextAreaElement); return; }
  const syncForm = targetElement.closest<HTMLFormElement>('#library-sync-form');
  if (syncForm) { void persistSyncForm(syncForm); return; }
  if (targetElement.id === 'search') {
    state.search = targetElement.value;
    state.selectedIndex = state.search.trim() ? 0 : -1;
    render();
    const search = document.querySelector<HTMLInputElement>('#search');
    search?.focus();
    search?.setSelectionRange(state.search.length, state.search.length);
    return;
  }
  if (targetElement.closest('#editor-form')) void editor.persistDraft();
});
app.addEventListener('change', (event) => {
  const targetElement = event.target as HTMLInputElement;
  if (targetElement.id === 'editor-category' && state.view === 'package-detail') {
    void updatePackageCategory(targetElement.value || null);
    return;
  }
  if (targetElement.closest('#editor-form')) void editor.persistDraft();
  if (targetElement.id === 'ai-enabled') {
    void commit((db) => updateAiSettings(db, { enabled: targetElement.checked })).then(() => { if (targetElement.checked) return sendBackground({ type: 'schedule-ai' }); }).then(() => { render(); showToast(targetElement.checked ? '后台 AI 已开启' : '后台 AI 已关闭'); }).catch(() => showToast('更新后台 AI 设置失败。'));
  }
  if (targetElement.id === 'inplace-enabled' || targetElement.id === 'inplace-trigger') {
    const patch = targetElement.id === 'inplace-enabled' ? { enabled: targetElement.checked } : { triggerEnabled: targetElement.checked };
    void commit((db) => updateInPlaceSettings(db, patch)).then(() => sendBackground({ type: 'sync-sites' })).then(() => { render(); showToast('就地取用设置已保存'); }).catch(() => showToast('更新就地取用设置失败。'));
  }
  if (targetElement.id === 'provider-kind') {
    const preset = PROVIDER_PRESETS[targetElement.value];
    const form = targetElement.closest('form');
    if (preset && !form.dataset.id) {
      form.querySelector<HTMLInputElement>('#provider-label').value = preset.label;
      form.querySelector<HTMLInputElement>('#provider-base-url').value = preset.baseUrl;
      form.querySelector<HTMLInputElement>('#provider-model').value = preset.modelHint;
    }
  }
});
app.addEventListener('submit', (event) => { void handleSubmit(event); });
backupInput.addEventListener('change', () => { void importBackup(backupInput.files[0]); });
confirmDialog.addEventListener('close', () => {
  if (confirmDialog.returnValue === 'confirm') void confirmCallback?.();
  confirmCallback = null;
});

window.addEventListener('focus', () => { void refreshBindingsAndDisk(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void refreshBindingsAndDisk();
});
initialize();
