import { getCurrentUser } from './supabase/client.js';
import * as taskRepo from './repositories/task.repository.js';
import * as historyRepo from './repositories/history.repository.js';
import * as sessionRepo from './repositories/session.repository.js';
import * as prefRepo from './repositories/preference.repository.js';
import { GUEST_ID, guestUser, readGuest, clearGuest } from './repositories/guest.store.js';
import { getTodayStr } from './utils/dateTime.js';
import { safeParse, readJSON, writeJSON } from './utils/safeStorage.js';
import { normalizeTaskIds, shouldSkipTaskPersist } from './services/taskIdentity.service.js';
import { trackWrite } from './services/syncStatus.service.js';
import {
  readPending,
  setPendingSnapshot,
  clearPendingEntity,
  addPendingHistoryAppend,
  clearPendingHistoryAppends
} from './services/pendingWrites.service.js';

let syncedWidgetUser = null;

export function getRuntimeUser() {
  return appState.auth.user || syncedWidgetUser;
}

// --- Global App State ---
export const appState = {
  auth: { user: null },
  tasks: [],
  history: [],
  session: sessionRepo.getLocalCache(null),
  prefs: prefRepo.getLocalCache(null),
  isCloudLoaded: false,
  // 서버의 할 일을 끝까지 불러왔는지. false면 저장할 때 서버 쪽을 지우지 않음
  isListComplete: false
};

// Start initialization
(async () => {
  const user = (await getCurrentUser()) || guestUser();
  appState.auth.user = user;
  await loadCloudState();
  window.dispatchEvent(new CustomEvent('tomato:auth-ready', { detail: { user } }));
})();

export async function loadCloudState() {
  const user = appState.auth.user;
  if (!user) return;
  
  // 이미 다 불러온 뒤에 다시 부른 것이면 새로 고침. 보고 있던 목록을 그대로 두고 바꿔 끼움
  const isRefresh = appState.isListComplete;
  if (!isRefresh) {
    appState.isCloudLoaded = false;
    // Load cached first so UI can paint something immediately if it wants
    appState.session = sessionRepo.getLocalCache(user.id);
  }
  await lastWrite;
  const seen = writeCount;

  let loadOk = false;
  let prefs;
  try {
    prefs = await prefRepo.getPreferences(user.id);
    // Fetch from Supabase
    const [tasks, history, session] = await Promise.all([
      taskRepo.getTasks(user.id),
      historyRepo.getHistory(user.id),
      sessionRepo.getSession(user.id) // This will fetch from DB and fallback to cache
    ]);

    // 기다리는 사이 로그인이나 로그아웃을 했으면 앞사람의 자료를 쓰지 않음
    if (appState.auth.user !== user) return;
    // 기다리는 사이 사용자가 고친 것이 있으면 방금 받은 것은 옛것이라 다시 부름
    if (writeCount !== seen) return loadCloudState();
    appState.tasks = tasks;
    appState.history = history;
    appState.session = session;
    appState.isListComplete = true;
    loadOk = true;
  } catch (err) {
    console.error("Cloud sync failed, falling back to local cache:", err);
    if (appState.auth.user !== user || isRefresh) return;
    // 마지막으로 불러온 목록을 보여 줌
    ({ tasks: appState.tasks, history: appState.history } = readJSON(cacheKey(user.id), { tasks: [], history: [] }));
  }
  if (prefs) appState.prefs = prefs;
  // Offline-first: overlay any unsynced local edits over what we just loaded
  // (or over the empty/cached state on failure) so the user always sees their
  // own most recent work, then push them back to remote when online.
  applyPendingOverlay(user.id);
  if (loadOk && adoptGuestData(user)) applyPendingOverlay(user.id);
  appState.isCloudLoaded = true;
  cacheData();
  checkDayRollover();
  window.dispatchEvent(new CustomEvent('tomato:cloud-loaded'));
  if (loadOk) flushPendingWrites();
}

// 오프라인으로 열었을 때 보여 줄 마지막 목록. 손님은 원래 기기에 저장하므로 필요 없음
const cacheKey = (userId) => `tomato_user_${userId}_data`;
function cacheData() {
  const user = appState.auth.user;
  if (user && !user.isGuest) writeJSON(cacheKey(user.id), { tasks: appState.tasks, history: appState.history });
}

// 로그인 전에 이 기기에서 만든 할 일과 기록을 로그인한 계정으로 옮김. 기기 쪽은 비워서 한 번만 옮겨짐
// 바로 보내지 않고 대기열에 넣음. 할 일이 먼저 들어가야 기록이 그 할 일을 가리킬 수 있음
function adoptGuestData(user) {
  if (user.isGuest) return false;
  const guest = readGuest();
  if (!guest.tasks.length && !guest.history.length) return false;

  const have = new Set(appState.tasks.map(t => t.id));
  setPendingSnapshot(user.id, 'tasks', [...appState.tasks, ...guest.tasks.filter(t => !have.has(t.id))]);
  guest.history.forEach(h => addPendingHistoryAppend(user.id, h));
  const session = sessionRepo.getLocalCache(GUEST_ID);
  if (session.mode !== 'idle' && appState.session.mode === 'idle') setPendingSnapshot(user.id, 'session', session);
  clearGuest();
  sessionRepo.saveSession(GUEST_ID, {});
  return true;
}

// Overlay unsynced local edits (offline-first): pending wins over just-loaded
// remote, so the user keeps seeing their own most recent work after a reload.
function applyPendingOverlay(userId) {
  const pending = readPending(userId);
  if (pending.tasks) {
    // 목록을 다 못 불러온 채 저장한 것이면 서버 쪽 할 일과 합침
    const mine = new Set(pending.tasks.map(t => t.id));
    appState.tasks = pending.tasksPartial ? [...pending.tasks, ...appState.tasks.filter(t => !mine.has(t.id))] : pending.tasks;
  }
  if (pending.session) appState.session = { ...appState.session, ...pending.session };
  if (Array.isArray(pending.historyAppends) && pending.historyAppends.length) {
    const seen = new Set(appState.history.map(h => h.completionKey));
    pending.historyAppends.forEach((item) => {
      if (!seen.has(item.completionKey)) appState.history.push(item);
    });
  }
}

// Replay every queued write to remote. Runs when connectivity returns (online
// event), after a successful cloud load, and on the manual retry affordance.
let isFlushing = false;
export async function flushPendingWrites() {
  const user = getRuntimeUser();
  if (!user || isFlushing) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const pending = readPending(user.id);
  isFlushing = true;
  try {
    if (pending.tasks) {
      const tasks = pending.tasksPartial ? appState.tasks : pending.tasks;
      const ok = await trackWrite(taskRepo.saveTasks(user.id, tasks, { prune: appState.isListComplete }));
      if (ok !== false) { clearPendingEntity(user.id, 'tasks'); clearPendingEntity(user.id, 'tasksPartial'); }
    }
    if (pending.session) {
      const ok = await trackWrite(sessionRepo.saveSession(user.id, pending.session));
      if (ok !== false) clearPendingEntity(user.id, 'session');
    }
    if (Array.isArray(pending.historyAppends) && pending.historyAppends.length) {
      let allOk = true;
      for (const item of pending.historyAppends) {
        const ok = await trackWrite(historyRepo.appendHistory(user.id, item));
        if (ok === false) allOk = false;
      }
      if (allOk) clearPendingHistoryAppends(user.id);
    }
  } finally {
    isFlushing = false;
  }
}

if (typeof window !== 'undefined') {
  // 목록을 못 불러온 채 열려 있었으면 다시 불러오고, 아니면 밀린 것만 보냄
  window.addEventListener('online', () => (appState.isListComplete ? flushPendingWrites() : loadCloudState()));
}

export function saveLang() {
  const user = getRuntimeUser();
  if (user) enqueue(() => prefRepo.savePreferences(user.id, { ...appState.prefs }));
}

export async function reloadForCurrentUser() {
  syncedWidgetUser = null;
  appState.auth.user = (await getCurrentUser()) || guestUser();
  appState.isListComplete = false;
  await loadCloudState();
  window.dispatchEvent(new CustomEvent('tomato:userchange'));
}

// Day rollover check: if todayDate doesn't match, reset pomodoro count
export function checkDayRollover() {
  if (!appState.auth.user) return;
  const today = getTodayStr();
  if (appState.session.todayDate !== today) {
    appState.session.pomodoroCount = 0;
    appState.session.todayDate = today;
    // 날짜가 지난 할 일만 missed로 바꿈. 오늘과 앞으로 할 일은 그대로 둠
    appState.tasks.forEach(t => {
      if (t.id === appState.session.activeTaskId && appState.session.mode !== 'idle') return;
      if (t.targetDate < today && (t.status === 'active' || t.status === 'open')) {
        t.status = 'missed';
      }
    });
    saveTasks();
    saveSession();
  }
}

// --- Persistence ---
// These are fire-and-forget. Each remote write is tracked (for the sync badge)
// and, on failure, the payload is persisted to localStorage so it survives a
// reload and can be replayed once connectivity returns (see pendingWrites).

// 쓰기를 부른 순서대로 하나씩 보냄
// 한꺼번에 보내면 먼저 멈추고 나중에 다시 시작한 것이 거꾸로 도착하거나, 할 일보다 그 할 일을 가리키는 세션이 먼저 도착해 거절됨
let lastWrite = Promise.resolve();
let writeCount = 0;
function enqueue(run) {
  writeCount += 1;
  const done = lastWrite.then(run);
  lastWrite = done.catch(() => {});
  return done;
}

// 보내던 것이 모두 끝날 때까지 기다림. 로그아웃하기 전에 씀
export const settleWrites = () => lastWrite;

// Wrap an idempotent full-state save: queue the snapshot on failure, clear it
// on success.
function persistedSnapshotWrite(userId, entity, snapshot, run) {
  trackWrite(enqueue(run)).then((ok) => {
    if (ok === false) {
      setPendingSnapshot(userId, entity, snapshot);
      if (entity === 'tasks' && !appState.isListComplete) setPendingSnapshot(userId, 'tasksPartial', true);
    } else {
      clearPendingEntity(userId, entity);
      if (entity === 'tasks') clearPendingEntity(userId, 'tasksPartial');
    }
  });
}

export function saveTasks() {
  const user = getRuntimeUser();
  if (!user) return;
  // Never let an empty list wipe remote tasks before the cloud state has loaded.
  if (shouldSkipTaskPersist({ isCloudLoaded: appState.isCloudLoaded, taskCount: appState.tasks.length })) return;
  normalizeTaskIds(appState.tasks, { session: appState.session });
  const snapshot = appState.tasks.map(t => ({ ...t }));
  cacheData();
  const prune = appState.isListComplete;
  persistedSnapshotWrite(user.id, 'tasks', snapshot, () => taskRepo.saveTasks(user.id, snapshot, { prune }));
  broadcastSync('tasks', appState.tasks);
}

export function appendHistoryItem(item) {
  appState.history.push(item);
  cacheData();
  const user = getRuntimeUser();
  if (user) {
    // History append is incremental; queue the item itself (replayed idempotently
    // via completion_key dedup) instead of a snapshot.
    trackWrite(enqueue(() => historyRepo.appendHistory(user.id, item))).then((ok) => {
      if (ok === false) addPendingHistoryAppend(user.id, item);
    });
  }
  broadcastSync('history-append', item);
}

export function updateHistoryReflection(historyId, reflection) {
  const item = appState.history.find(h => h.id === historyId);
  if (item) {
    item.reflection = reflection;
    const user = getRuntimeUser();
    if (user) {
      const waiting = (readPending(user.id).historyAppends || []).some(h => h.completionKey === item.completionKey);
      // 아직 못 보낸 기록이면 메모를 붙여 함께 보냄
      if (waiting) addPendingHistoryAppend(user.id, item);
      else trackWrite(enqueue(() => historyRepo.updateHistoryItem(user.id, item.completionKey, { reflection })));
    }
    broadcastSync('history-update', { id: historyId, reflection });
  }
}

export function saveHistory() {
  const user = getRuntimeUser();
  if (!user) return;
  // History is mostly append-only, but if we need to sync full array we can.
  // Actually, saveHistory here is just local cache update if needed.
  trackWrite(historyRepo.saveHistory(user.id, appState.history));
  broadcastSync('history', appState.history);
}

export function saveSession() {
  const user = getRuntimeUser();
  if (!user) return;
  const payload = {
    pomodoroCount: appState.session.pomodoroCount,
    pomodoroGoal: appState.session.pomodoroGoal,
    todayDate: appState.session.todayDate,
    calendarOffset: appState.session.calendarOffset,
    selectedDate: appState.session.selectedDate,
    activeTaskId: appState.session.activeTaskId,
    mode: appState.session.mode,
    remainingSeconds: appState.session.remainingSeconds,
    isRunning: appState.session.isRunning,
    endTime: appState.session.endTime,
    startedAt: appState.session.startedAt,
    pausedAt: appState.session.pausedAt,
    pauseCount: appState.session.pauseCount || 0,
    resumedCount: appState.session.resumedCount || 0,
    lastCompletedEnd: appState.session.lastCompletedEnd,
    lastBreakEndedAt: appState.session.lastBreakEndedAt || 0,
    completionKey: appState.session.completionKey || null,
    completedHistoryId: appState.session.completedHistoryId || null
  };
  persistedSnapshotWrite(user.id, 'session', payload, () => sessionRepo.saveSession(user.id, payload));
  broadcastSync('session', payload);
}

// --- Active Task Helper ---
export function getActiveTask() {
  return appState.tasks.find(tk => tk.id === appState.session.activeTaskId) || null;
}

// --- Cross-Client Sync ---
const CLIENT_ID = Math.random().toString(36).slice(2);

const syncChannel = (typeof BroadcastChannel !== 'undefined')
  ? new BroadcastChannel('tomato-sync')
  : null;

function broadcastSync(type, payload) {
  const user = getRuntimeUser();
  const msg = { type, payload, src: CLIENT_ID, userId: user ? user.id : null, user };
  if (syncChannel) syncChannel.postMessage(msg);
  if (import.meta.hot) import.meta.hot.send('tomato:sync', msg);
}

export function sendWidgetControl(action) {
  const user = getRuntimeUser();
  const msg = {
    type: 'widget-control',
    action,
    src: CLIENT_ID,
    userId: user ? user.id : null,
    user,
    snapshot: {
      tasks: appState.tasks,
      history: appState.history,
      session: appState.session
    }
  };
  if (syncChannel) syncChannel.postMessage(msg);
  if (import.meta.hot) import.meta.hot.send('tomato:sync', msg);
}

function applySync(data) {
  if (!data || !data.type || data.src === CLIENT_ID) return;
  const isTauriRuntime = typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__;
  if (data.type === 'widget-control') {
    if (isTauriRuntime && data.user) {
      syncedWidgetUser = data.user;
      appState.auth.user = data.user;
    }
    if (isTauriRuntime && data.snapshot) {
      if (Array.isArray(data.snapshot.tasks)) appState.tasks = data.snapshot.tasks;
      if (Array.isArray(data.snapshot.history)) appState.history = data.snapshot.history;
      if (data.snapshot.session) Object.assign(appState.session, data.snapshot.session);
      window.dispatchEvent(new CustomEvent('tomato-synced', { detail: { type: 'session', payload: appState.session } }));
    }
    window.dispatchEvent(new CustomEvent('tomato-widget-control', { detail: data.action }));
    return;
  }
  if (isTauriRuntime && !getRuntimeUser() && data.user) {
    syncedWidgetUser = data.user;
    appState.auth.user = data.user;
  }
  const currentUser = getRuntimeUser();
  if ((data.userId || null) !== (currentUser ? currentUser.id : null)) return;
  let changed = false;
  if (data.type === 'tasks') {
    appState.tasks = data.payload;
    changed = true;
  } else if (data.type === 'history') {
    appState.history = data.payload;
    changed = true;
  } else if (data.type === 'history-append') {
    if (!appState.history.some(h => h.completionKey === data.payload.completionKey)) {
      appState.history.push(data.payload);
      changed = true;
    }
  } else if (data.type === 'history-update') {
    const item = appState.history.find(h => h.id === data.payload.id);
    if (item) {
      item.reflection = data.payload.reflection;
      changed = true;
    }

  } else if (data.type === 'session') {
    Object.assign(appState.session, data.payload);
    changed = true;
  }
  if (changed) {
    window.dispatchEvent(new CustomEvent('tomato-synced', { detail: data }));
  }
}

if (syncChannel) syncChannel.onmessage = (ev) => applySync(ev.data);
if (import.meta.hot) import.meta.hot.on('tomato:sync', (data) => applySync(data));

// Legacy migration logic
const LEGACY_STORAGE_KEY = 'tomato_os_tasks';
const LEGACY_HISTORY_KEY = 'tomato_os_history';
const LEGACY_SESSION_KEY = 'tomato_os_session';
const LEGACY_CLAIM_KEY = 'tomato_legacy_claimed_by';

export function claimLegacyDataForCurrentUser() {
  const user = getRuntimeUser();
  if (!user || localStorage.getItem(LEGACY_CLAIM_KEY)) return false;
  let copied = false;
  
  const legacyTasks = localStorage.getItem(LEGACY_STORAGE_KEY);
  if (legacyTasks && appState.tasks.length === 0) {
    const parsedTasks = safeParse(legacyTasks, []);
    if (parsedTasks.length > 0) {
      appState.tasks = parsedTasks;
      saveTasks();
      copied = true;
    }
  }
  
  const legacyHistory = localStorage.getItem(LEGACY_HISTORY_KEY);
  if (legacyHistory && appState.history.length === 0) {
    const parsedHistory = safeParse(legacyHistory, []);
    if (parsedHistory.length > 0) {
      appState.history = parsedHistory;
      saveHistory();
      copied = true;
    }
  }
  
  const legacySession = localStorage.getItem(LEGACY_SESSION_KEY);
  if (legacySession) {
    const parsedSession = safeParse(legacySession, null);
    if (parsedSession) {
      appState.session = { ...appState.session, ...parsedSession };
      saveSession();
      copied = true;
    }
  }

  if (copied) localStorage.setItem(LEGACY_CLAIM_KEY, user.id);
  return copied;
}
