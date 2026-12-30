import { getCurrentUser } from './supabase/client.js';
import * as taskRepo from './repositories/task.repository.js';
import * as historyRepo from './repositories/history.repository.js';
import * as sessionRepo from './repositories/session.repository.js';
import * as prefRepo from './repositories/preference.repository.js';
import { GUEST_ID, guestUser, readGuest, clearGuest } from './repositories/guest.store.js';
import { getTodayStr } from './utils/dateTime.js';
import { safeParse, readJSON, writeJSON, removeKey } from './utils/safeStorage.js';
import { normalizeTaskIds, shouldSkipTaskPersist } from './services/taskIdentity.service.js';
import { trackWrite, clearSyncFailure } from './services/syncStatus.service.js';
import {
  readPending,
  setPendingSnapshot,
  clearPendingEntity,
  addPendingHistoryAppend,
  queueTasks,
  queueMemo,
  settlePending,
  hasPending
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
  // 서버의 자료를 한 번이라도 끝까지 불러왔는지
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
  const seen = changeCount;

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
    // 기다리는 사이 사용자가 고쳤거나 밀린 것이 저장됐으면 방금 받은 것은 옛것이라 다시 부름
    if (changeCount !== seen) return loadCloudState();
    appState.tasks = tasks;
    appState.history = history;
    appState.session = session;
    appState.isListComplete = true;
    loadOk = true;
  } catch (err) {
    console.error("Cloud sync failed, falling back to local cache:", err);
    if (appState.auth.user !== user) return;
    // 불러오지 못한 것을 「아직 없습니다」로 보이지 않게 저장 상태 자리에 알림
    trackWrite(false);
    if (isRefresh) { checkDayRollover(); return; }
    // 마지막으로 불러온 목록을 보여 줌
    ({ tasks: appState.tasks, history: appState.history } = readJSON(cacheKey(user.id), { tasks: [], history: [] }));
  }
  if (prefs) appState.prefs = prefs;
  if (loadOk) adoptGuestData(user);
  // 아직 못 보낸 것을 불러온 것 위에 얹음. 다시 열어도 방금 한 일이 그대로 보임
  applyPendingOverlay(user.id);
  appState.isCloudLoaded = true;
  cacheData();
  remember();
  checkDayRollover();
  window.dispatchEvent(new CustomEvent('tomato:cloud-loaded'));
  if (!loadOk) return;
  if (hasPending(user.id)) flushPendingWrites();
  else clearSyncFailure();
}

// 마지막으로 불러왔거나 대기열에 적은 할 일. id마다 그때의 내용
// 지금 목록과 견주어 이 기기에서 고친 것과 지운 것만 골라냄
let known = new Map();
let knownSession = '';
function remember() {
  known = new Map(appState.tasks.map(t => [t.id, JSON.stringify(t)]));
  knownSession = sessionKey(appState.session);
}

// 서버에 저장되는 칸만 견줌. 흐르는 동안의 남은 시간은 끝나는 시각에서 나오므로 뺌
function sessionKey(session) {
  const { updated_at, remaining_seconds, ...row } = sessionRepo.sessionToDb('', session);
  return JSON.stringify([row, session.isRunning ? 0 : remaining_seconds]);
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
  if (user.isGuest) return;
  const guest = readGuest();
  if (!guest.tasks.length && !guest.history.length) return;

  const have = new Set(appState.tasks.map(t => t.id));
  queueTasks(user.id, guest.tasks.filter(t => !have.has(t.id)), []);
  guest.history.forEach(h => addPendingHistoryAppend(user.id, h));
  const session = sessionRepo.getLocalCache(GUEST_ID);
  if (session.mode !== 'idle' && appState.session.mode === 'idle') setPendingSnapshot(user.id, 'session', { ...session, savedAt: Date.now() });
  clearGuest();
  sessionRepo.saveSession(GUEST_ID, {});
}

function applyPendingOverlay(userId) {
  const pending = readPending(userId);
  const mine = new Map((pending.tasks || []).map(t => [t.id, t]));
  const gone = new Set(pending.deletedTasks);
  appState.tasks = appState.tasks.filter(t => !gone.has(t.id)).map(t => mine.get(t.id) || t);
  const have = new Set(appState.tasks.map(t => t.id));
  mine.forEach((t, id) => { if (!have.has(id)) appState.tasks.push(t); });

  if (pending.session) {
    const { savedAt = 0, ...session } = pending.session;
    // 그 뒤에 다른 기기에서 시작하거나 멈췄으면 그쪽을 따름
    if (appState.session.updatedAt > savedAt) clearPendingEntity(userId, 'session');
    else appState.session = { ...appState.session, ...session };
  }

  const records = new Map(appState.history.map(h => [h.completionKey, h]));
  (pending.historyAppends || []).forEach((item) => {
    const saved = records.get(item.completionKey);
    if (!saved) appState.history.push(item);
    else if (item.reflection != null) saved.reflection = item.reflection;
  });
  Object.entries(pending.memos || {}).forEach(([key, memo]) => {
    if (records.has(key)) records.get(key).reflection = memo;
  });
}

// 대기열에 적힌 것을 하나씩 보내고, 저장된 것만 대기열에서 지움
// 고칠 때마다, 불러온 뒤, 다시 연결됐을 때, 「다시 시도」를 눌렀을 때 부름
let queued = null;
export function flushPendingWrites() {
  const user = getRuntimeUser();
  if (!user || user.isGuest || !hasPending(user.id)) return Promise.resolve();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve();
  // 아직 시작하지 않은 보내기가 있으면 거기에 함께 실림
  queued ??= trackWrite(enqueue(() => { queued = null; return sendPending(); }));
  return queued;
}

async function sendPending() {
  const user = getRuntimeUser();
  if (!user || user.isGuest) return true;
  const { tasks, deletedTasks, session, historyAppends = [], memos = {} } = readPending(user.id);
  let allSaved = true;
  const send = async (part, run) => {
    try {
      if ((await run()) === false) throw new Error('rejected');
      settlePending(user.id, part);
    } catch (err) {
      // 하나가 거절돼도 나머지는 마저 보냄
      console.error('Sync write failed:', err);
      allSaved = false;
    }
  };
  // 할 일이 먼저 들어가야 세션과 기록이 그 할 일을 가리킬 수 있음
  if (tasks || deletedTasks) await send({ tasks, deletedTasks }, () => taskRepo.saveTasks(user.id, tasks || [], deletedTasks || []));
  if (session) await send({ session }, () => sessionRepo.saveSession(user.id, session));
  for (const item of historyAppends) await send({ historyAppends: [item] }, () => historyRepo.appendHistory(user.id, item));
  for (const [key, reflection] of Object.entries(memos)) {
    await send({ memos: { [key]: reflection } }, () => historyRepo.updateHistoryItem(user.id, key, { reflection }));
  }
  return allSaved;
}

if (typeof window !== 'undefined') {
  // 끊긴 사이 다른 기기에서 바뀐 것을 먼저 받고, 그 위에 이 기기의 것을 얹어 보냄
  window.addEventListener('online', () => loadCloudState());
}

export function saveLang() {
  const user = getRuntimeUser();
  if (user) enqueue(() => prefRepo.savePreferences(user.id, { ...appState.prefs }));
}

export async function reloadForCurrentUser() {
  syncedWidgetUser = null;
  appState.auth.user = (await getCurrentUser()) || guestUser();
  appState.isListComplete = false;
  // 앞사람의 목록이 다음 사람의 자리에 저장되지 않게 비움
  appState.isCloudLoaded = false;
  appState.tasks = [];
  appState.history = [];
  remember();
  await loadCloudState();
  window.dispatchEvent(new CustomEvent('tomato:userchange'));
}

// 로그아웃할 때 이 기기에 남은 목록을 지움. 아직 못 보낸 것은 다음에 로그인하면 보내도록 남김
export function forgetDeviceCopy(userId) {
  removeKey(cacheKey(userId));
}

// 날짜가 지난 할 일을 missed로 표시하고, 날이 바뀌었으면 오늘 횟수를 처음부터 셈
// 표시는 날짜만 보면 언제든 다시 알 수 있어 서버에 보내지 않음. 보내면 다른 기기에서 끝낸 할 일을 덮어씀
export function checkDayRollover() {
  if (!appState.auth.user) return;
  const today = getTodayStr();
  appState.tasks.forEach(t => {
    if (t.id === appState.session.activeTaskId && appState.session.mode !== 'idle') return;
    if (t.targetDate < today && (t.status === 'active' || t.status === 'open')) {
      t.status = 'missed';
      if (known.has(t.id)) known.set(t.id, JSON.stringify(t));
    }
  });
  if (appState.session.todayDate !== today) {
    appState.session.pomodoroCount = 0;
    appState.session.todayDate = today;
    saveSession();
  }
}

// --- 저장 ---
// 부른 쪽은 기다리지 않음. 로그인한 사용자의 것은 먼저 대기열에 적고 보냄

// 쓰기를 부른 순서대로 하나씩 보냄
// 한꺼번에 보내면 먼저 멈추고 나중에 다시 시작한 것이 거꾸로 도착하거나, 할 일보다 그 할 일을 가리키는 세션이 먼저 도착해 거절됨
let lastWrite = Promise.resolve();
// 고치거나 저장이 끝날 때마다 늘어남. 불러오는 사이 바뀐 것이 있는지 알아내는 데 씀
let changeCount = 0;
function enqueue(run) {
  changeCount += 1;
  const done = lastWrite.then(run).finally(() => { changeCount += 1; });
  lastWrite = done.catch(() => {});
  return done;
}

// 보내던 것이 모두 끝날 때까지 기다림. 로그아웃하기 전에 씀
export const settleWrites = () => lastWrite;

export function saveTasks() {
  const user = getRuntimeUser();
  if (!user) return;
  // 불러오기 전의 빈 목록이 이 기기에 있던 손님 목록을 덮지 않게 함
  if (shouldSkipTaskPersist({ isCloudLoaded: appState.isCloudLoaded, taskCount: appState.tasks.length })) return;
  normalizeTaskIds(appState.tasks, { session: appState.session });
  cacheData();
  if (user.isGuest) trackWrite(taskRepo.saveTasks(user.id, appState.tasks.map(t => ({ ...t }))));
  else {
    const now = new Set(appState.tasks.map(t => t.id));
    const changed = appState.tasks.filter(t => known.get(t.id) !== JSON.stringify(t));
    queueTasks(user.id, changed, [...known.keys()].filter(id => !now.has(id)));
    changeCount += 1;
    flushPendingWrites();
  }
  known = new Map(appState.tasks.map(t => [t.id, JSON.stringify(t)]));
  broadcastSync('tasks', appState.tasks);
}

export function appendHistoryItem(item) {
  appState.history.push(item);
  cacheData();
  const user = getRuntimeUser();
  if (user?.isGuest) trackWrite(historyRepo.appendHistory(user.id, item));
  else if (user) {
    addPendingHistoryAppend(user.id, item);
    changeCount += 1;
    flushPendingWrites();
  }
  broadcastSync('history-append', item);
}

// 기록의 id는 서버에서 다시 불러오면 바뀜. completionKey를 받아 찾음
export function updateHistoryReflection(key, reflection) {
  const item = appState.history.find(h => h.completionKey === key || h.id === key);
  if (!item) return false;
  item.reflection = reflection;
  cacheData();
  const user = getRuntimeUser();
  if (user?.isGuest) trackWrite(historyRepo.updateHistoryItem(user.id, item.completionKey, { reflection }));
  else if (user) {
    queueMemo(user.id, item);
    changeCount += 1;
    flushPendingWrites();
  }
  broadcastSync('history-update', { completionKey: item.completionKey, reflection });
  return true;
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
    completedHistoryId: appState.session.completedHistoryId || null,
    title: appState.session.title || null
  };
  if (user.isGuest) trackWrite(sessionRepo.saveSession(user.id, payload));
  else {
    sessionRepo.saveLocalCache(user.id, payload);
    const key = sessionKey(payload);
    // 고른 날짜만 바뀌었으면 보내지 않음. 보내면 다른 기기에서 하던 집중을 옛 상태로 덮어씀
    if (key !== knownSession) {
      knownSession = key;
      setPendingSnapshot(user.id, 'session', { ...payload, savedAt: Date.now() });
      changeCount += 1;
      flushPendingWrites();
    }
  }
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
    remember();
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
    const item = appState.history.find(h => h.completionKey === data.payload.completionKey);
    if (item) {
      item.reflection = data.payload.reflection;
      changed = true;
    }

  } else if (data.type === 'session') {
    Object.assign(appState.session, data.payload);
    remember();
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
      parsedHistory.forEach((item, i) => appendHistoryItem({ ...item, completionKey: item.completionKey || `legacy_${item.id ?? i}` }));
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
