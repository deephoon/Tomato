// ==========================================
// TIMER LOGIC — Date.now() Based Precision
// ==========================================
import { appState, saveTasks, saveSession, getActiveTask, appendHistoryItem } from './state.js';
import { generateId } from './utils/id.js';
import { getTodayStr } from './utils/dateTime.js';
import { executeCommand } from './services/command.service.js';

let timerInterval = null;
// Tracks the last whole-second we pushed to the UI, so the 100ms tick can keep
// sub-second timing precision while only repainting the HUD once per second.
let lastDispatchedSecond = -1;

// 숨은 탭에서는 브라우저가 setInterval을 1분에 한 번까지 늦춤
// 워커의 타이머는 늦춰지지 않아 끝나는 시각에 맞춰 알림을 보낼 수 있음
let alarm = null;
function setAlarm(ms) {
  alarm?.terminate();
  alarm = null;
  if (!ms || typeof Worker === 'undefined') return;
  const url = URL.createObjectURL(new Blob([`setTimeout(() => postMessage(0), ${Math.ceil(ms) + 20})`], { type: 'text/javascript' }));
  alarm = new Worker(url);
  URL.revokeObjectURL(url);
  alarm.onmessage = () => { if (appState.session.isRunning) tick(); };
}

// 시계를 다시 움직임. 새로고침이나 다른 탭의 변경 뒤에도 씀
export function startTicking() {
  if (timerInterval) clearInterval(timerInterval);
  lastDispatchedSecond = -1;
  timerInterval = setInterval(tick, 100);
  setAlarm(appState.session.endTime - Date.now());
}

export function stopTicking() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = null;
  setAlarm(0);
}

export function getModeDurationSeconds(mode, task) {
  if (mode === 'break') {
    const breakMins = task ? (task.breakMinutes || 5) : 5;
    const isLongBreak = appState.session.pomodoroCount > 0 && appState.session.pomodoroCount % 4 === 0;
    return (isLongBreak ? 15 : breakMins) * 60;
  }
  return (task ? (task.focusMinutes || 25) : 25) * 60;
}

// 이번 집중의 예정 시간. 시작할 때 만든 completionKey 끝에 적혀 있음
// 그사이 다른 기기에서 할 일을 지우거나 시간을 바꿔도 시작할 때의 값으로 셈함
export function plannedFocusSeconds() {
  const written = Number(String(appState.session.completionKey || '').split('_').at(-1));
  return written > 0 ? written : getModeDurationSeconds('focus', getActiveTask());
}

export function formatTime(totalSeconds) {
  if (totalSeconds <= 0) return '00:00';
  const s2 = Math.ceil(totalSeconds);
  const m = Math.floor(s2 / 60).toString().padStart(2, '0');
  const s = (s2 % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

// --- Essential Actions ---

export function startFocus(task) {
  const durationSeconds = getModeDurationSeconds('focus', task);
  const now = Date.now();
  
  appState.session.mode = 'focus';
  appState.session.activeTaskId = task ? task.id : null;
  appState.session.title = task?.title || null;
  appState.session.startedAt = now;
  appState.session.remainingSeconds = durationSeconds;
  appState.session.endTime = now + (durationSeconds * 1000);
  appState.session.isRunning = true;
  appState.session.pauseCount = 0;
  appState.session.resumedCount = 0;
  appState.session.pausedAt = 0;
  
  // Create completion key to prevent duplicate history records
  appState.session.completionKey = `${task ? task.id : 'notask'}_${now}_${durationSeconds}`;
  appState.session.completedHistoryId = null;

  startTicking();
  saveSession();
  executeCommand('startFocus', { taskId: task ? task.id : null, mode: 'focus' });
  window.dispatchEvent(new CustomEvent('tomato:statechange'));
}

export function pauseSession() {
  if (!appState.session.isRunning) return;
  
  const now = Date.now();
  const remainingMs = Math.max(0, appState.session.endTime - now);
  
  appState.session.remainingSeconds = remainingMs / 1000;
  appState.session.pauseCount = (appState.session.pauseCount || 0) + 1;
  appState.session.pausedAt = now;
  appState.session.isRunning = false;
  
  stopTicking();
  saveSession();
  executeCommand('pauseSession');
  window.dispatchEvent(new CustomEvent('tomato:statechange'));
}

export function resumeSession() {
  if (appState.session.isRunning) return;
  if (appState.session.remainingSeconds <= 0) return;
  
  if (appState.session.pausedAt) {
    appState.session.resumedCount = (appState.session.resumedCount || 0) + 1;
    appState.session.pausedAt = 0;
  }
  
  appState.session.isRunning = true;
  appState.session.endTime = Date.now() + (appState.session.remainingSeconds * 1000);
  
  startTicking();
  saveSession();
  executeCommand('resumeSession');
  window.dispatchEvent(new CustomEvent('tomato:statechange'));
}

export function completeFocus(options = {}) {
  if (appState.session.mode !== 'focus') return;

  const completionType = options.completionType || 'completed';
  const source = options.source || 'focus';

  const completionKey = appState.session.completionKey;
  // Deduplicate: check if this completionKey is already in history
  if (appState.history.some(h => h.completionKey === completionKey)) {
    // 다른 탭이나 기기에서 먼저 끝냄. 여기서 저장하면 그쪽에서 시작한 휴식을 덮어씀
    appState.session.isRunning = false;
    appState.session.remainingSeconds = 0;
    stopTicking();
    window.dispatchEvent(new CustomEvent('tomato:ended-elsewhere'));
    return;
  }

  const task = getActiveTask();
  const historyId = generateId('h');

  const plannedSeconds = plannedFocusSeconds();
  const { isRunning, endTime, remainingSeconds } = appState.session;
  // 앱을 닫아 둔 사이 끝났으면 지금이 아니라 끝난 시각으로 기록함
  const finishedAt = isRunning && endTime ? Math.min(Date.now(), endTime) : Date.now();
  // 예정 시간에서 남은 시간을 뺌. 시작 시각으로 재면 멈춘 동안도 집중한 시간이 됨
  const left = isRunning && endTime ? Math.max(0, (endTime - Date.now()) / 1000) : remainingSeconds;
  const actualSeconds = Math.max(0, Math.min(plannedSeconds, Math.floor(plannedSeconds - left)));
  const ratio = plannedSeconds > 0 ? actualSeconds / plannedSeconds : 1;
  // Honestly label an early manual stop as a partial run.
  const isPartial = completionType === 'manual_complete' && ratio < 0.95;
  const systemNote = isPartial
    ? 'Signal cut early — ritual logged as partial.'
    : 'Signal remained stable through completion.';

  const date = getTodayStr(new Date(finishedAt));

  // Create new history item
  const historyItem = {
    id: historyId,
    taskId: task ? task.id : null,
    title: task?.title || appState.session.title || '제목 없는 집중',
    focusMinutes: Math.round(plannedSeconds / 60),
    breakMinutes: task ? task.breakMinutes : 5,
    completedAt: finishedAt,
    // 끝난 시각의 날짜. 자정을 넘긴 집중이 어제 기록으로 들어가지 않게 함
    date,
    sequence: appState.history.filter(h => h.date === date).length + 1,
    systemNote,
    reflection: null, // to be updated later
    actualSeconds,
    plannedSeconds,
    completionType,
    source,
    pauseCount: appState.session.pauseCount || 0,
    resumedCount: appState.session.resumedCount || 0,
    completionKey: completionKey
  };

  appendHistoryItem(historyItem);

  // Update original task
  if (task) {
    // 일찍 끝낸 할 일은 열어 두어 다시 시작할 수 있게 함
    task.status = isPartial ? 'open' : 'done';
    saveTasks();
  }
  
  if (!isPartial) appState.session.pomodoroCount += 1;
  appState.session.completedHistoryId = historyId;
  saveSession();
  executeCommand('completeFocus', { historyItem });

  // Stop current ticking
  appState.session.isRunning = false;
  appState.session.remainingSeconds = 0;
  stopTicking();
  saveSession();
  
  // We don't automatically start break here. The UI decides (auto-break on a
  // natural finish, or a completion choice when the user finished manually).
  window.dispatchEvent(new CustomEvent('tomato:statechange'));
  window.dispatchEvent(new CustomEvent('tomato:timerend', { detail: { historyId, completionType, mode: 'focus' } }));
}

export function startBreak() {
  const task = getActiveTask();
  const durationSeconds = getModeDurationSeconds('break', task);
  const now = Date.now();
  
  appState.session.mode = 'break';
  appState.session.startedAt = now;
  appState.session.remainingSeconds = durationSeconds;
  appState.session.endTime = now + (durationSeconds * 1000);
  appState.session.isRunning = true;
  appState.session.pauseCount = 0;
  appState.session.resumedCount = 0;
  appState.session.pausedAt = 0;

  startTicking();
  saveSession();
  executeCommand('startBreak');
  window.dispatchEvent(new CustomEvent('tomato:statechange'));
}

export function skipBreak() {
  resetSession();
}

export function resetSession() {
  appState.session.mode = 'idle';
  appState.session.activeTaskId = null;
  appState.session.title = null;
  appState.session.remainingSeconds = 0;
  appState.session.isRunning = false;
  appState.session.endTime = 0;
  appState.session.startedAt = 0;
  appState.session.pausedAt = 0;
  appState.session.completionKey = null;
  appState.session.completedHistoryId = null;
  
  stopTicking();
  saveSession();
  window.dispatchEvent(new CustomEvent('tomato:statechange'));
}

export function setTask(id) {
  resetSession();
  appState.session.activeTaskId = id;
  saveSession();
}

// 여러 탭이 같은 집중을 함께 세고 있으면 한 탭만 끝냄. 모두 끝내면 소리와 휴식이 겹침
// 잠금을 1초 쥐고 있는 동안 나머지 탭은 끝났다는 소식을 받음
function finishOnce(finish) {
  const { mode, endTime } = appState.session;
  const still = () => appState.session.mode === mode && appState.session.endTime === endTime && appState.session.isRunning;
  if (!navigator.locks) { finish(); return; }
  navigator.locks.request(`tomato-end-${endTime}`, { ifAvailable: true }, (lock) => {
    if (!still()) return undefined;
    if (!lock) {
      // 끝내던 탭이 닫혔을 수 있어 조금 뒤 다시 봄
      setTimeout(() => { if (still()) tick(); }, 1500);
      return undefined;
    }
    finish();
    return new Promise((done) => setTimeout(done, 1000));
  });
}

// Tick logic
function tick() {
  const now = Date.now();
  const remainingMs = appState.session.endTime - now;
  
  if (remainingMs <= 0) {
    appState.session.remainingSeconds = 0;
    stopTicking();
    if (appState.session.mode === 'focus') {
      finishOnce(() => completeFocus());
    } else if (appState.session.mode === 'break') {
      finishOnce(() => {
        // Keep mode === 'break' until a listener transitions us,
        // so the UI layer can pick the next ritual and notify. main.js owns reset.
        appState.session.isRunning = false;
        saveSession();
        window.dispatchEvent(new CustomEvent('tomato:timerend', { detail: { mode: 'break' } }));
      });
    }
  } else {
    appState.session.remainingSeconds = remainingMs / 1000;
    // Only repaint when the displayed second (MM:SS, ceil) actually changes.
    // This cuts HUD/widget re-renders from ~10/s to ~1/s without losing precision.
    const shownSecond = Math.ceil(appState.session.remainingSeconds);
    if (shownSecond !== lastDispatchedSecond) {
      lastDispatchedSecond = shownSecond;
      window.dispatchEvent(new CustomEvent('tomato:statechange'));
    }
  }
}

// Sync interval with incoming session state
window.addEventListener('tomato-synced', (e) => {
  if (e.detail.type === 'session') {
    const s = e.detail.payload;
    if (s.isRunning) startTicking();
    else stopTicking();
  }
});
