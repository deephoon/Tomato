import {
  appState, saveTasks, saveSession, getActiveTask, saveLang, updateHistoryReflection,
  claimLegacyDataForCurrentUser, reloadForCurrentUser, loadCloudState, settleWrites, forgetDeviceCopy
} from './state.js';
import { getTodayStr } from './utils/dateTime.js';
import { initSyncService } from './services/sync.service.js';
import { processQueue } from './services/offlineQueue.service.js';
import { queryArchive } from './services/archiveQuery.service.js';
import { recoverSession } from './services/sessionRecovery.service.js';
import {
  formatTime, startFocus, pauseSession, resumeSession, completeFocus, startBreak, resetSession, getModeDurationSeconds, plannedFocusSeconds
} from './timer.js';
import { dict } from './i18n.js';
import { signUpWithEmail, signInWithEmail, signOut, onAuthStateChange } from './supabase/auth.service.js';
import { getAuthRedirectTo, normalizeEmail, validateAuthInput } from './services/authValidation.service.js';
import { getNextFocusCandidate } from './services/focusFlow.service.js';
import { syncWidgetState } from './services/widgetSync.service.js';
import { applyTimerVisualState } from './services/timerVisualState.service.js';
import { parseQuickInput, clampFocus } from './services/quickInput.service.js';
import { isPipSupported } from './utils/runtime.js';
import { generateUuid } from './utils/id.js';
// NOTE: keep this a STATIC import. The widget uses documentPictureInPicture
// .requestWindow(), which needs transient user activation — awaiting a dynamic
// import() inside the click handler consumes the gesture and the window never opens.
import { openWidget, updateWidget, isWidgetOpen } from './widget/pip.js';
import { generateSubdivisionBlocks } from './services/subdivide.service.js';
import { getSyncStatus, clearSyncFailure } from './services/syncStatus.service.js';
import { hasPending } from './services/pendingWrites.service.js';
import {
  secondsOf, getTotalFocusMinutes, getDailyMinutes, getReturnCount, getActiveDaysThisWeek, getThisWeek
} from './services/historyInsight.service.js';

// ==========================================
// 3D 배경. 첫 화면이 그려진 뒤에 불러와 초기 묶음에 들어가지 않게 함
// ==========================================
let threeScene = null;
let threeRequested = false;
// 좁은 화면은 글 옆에 도형을 둘 자리가 없어 아예 받지 않음
const roomy = window.matchMedia('(min-width: 1100px)');
function load3DScene() {
  if (threeRequested || !roomy.matches) return;
  threeRequested = true;
  import('./three-scene.js').then((mod) => {
    threeScene = mod;
    try { mod.init3DScene(); mod.set3DMode(currentView); } catch (e) { console.error('3D scene failed:', e); }
  }).catch((e) => console.error('3D import failed:', e));
}
function set3DMode() { try { threeScene?.set3DMode(currentView); } catch (e) { console.error('3D mode failed:', e); } }

// ==========================================
// 말과 숫자
// ==========================================
const $ = (id) => document.getElementById(id);
const show = (el, visible) => { if (el) el.hidden = !visible; };
const isKo = () => appState.prefs.lang === 'ko';

// {이름} 자리를 채움. n이 1이면 영어의 단수 문구(키 + One)를 먼저 찾음
function t(key, vars) {
  const words = dict[isKo() ? 'ko' : 'en'];
  const text = (vars?.n === 1 && words[key + 'One']) || words[key] || dict.en[key] || key;
  return vars ? text.replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '') : text;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// 같은 내용이면 다시 그리지 않음. 누르고 있던 단추의 초점이 사라지지 않게 함
function setHTML(el, html) {
  if (!el || el.dataset.html === html) return;
  el.dataset.html = html;
  el.innerHTML = html;
}
const setText = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };

function minutes(m) {
  if (m < 60) return t('min', { n: m });
  const h = Math.floor(m / 60);
  return m % 60 ? t('hourMin', { h, m: m % 60 }) : t('hour', { n: h });
}

const parseDate = (str) => { const [y, m, d] = str.split('-').map(Number); return new Date(y, m - 1, d); };
const shiftDate = (str, days) => { const d = parseDate(str); d.setDate(d.getDate() + days); return getTodayStr(d); };
const fmt = (date, options) => new Intl.DateTimeFormat(isKo() ? 'ko-KR' : 'en-US', options).format(date);
const clockText = (date) => fmt(date, { hour: 'numeric', minute: '2-digit' });

function dayName(date) {
  if (date === getTodayStr()) return t('today');
  if (date === shiftDate(getTodayStr(), 1)) return t('tomorrow');
  // 해가 다르면 연도까지 보여 줌. 12월에 적은 「1월 3일」이 언제인지 알 수 있게 함
  const year = date.slice(0, 4) === getTodayStr().slice(0, 4) ? {} : { year: 'numeric' };
  return fmt(parseDate(date), { ...year, month: 'long', day: 'numeric' });
}
const longDay = (date) => fmt(parseDate(date), { month: 'long', day: 'numeric', weekday: 'long' });
function timeText(time) {
  const [h, m] = String(time || '').split(':').map(Number);
  return Number.isNaN(h) || Number.isNaN(m) || m === undefined ? '' : clockText(new Date(2000, 0, 1, h, m));
}

// 집중이 길수록 오래 쉼
const restFor = (focus) => (focus >= 90 ? 15 : focus >= 45 ? 10 : 5);

// ==========================================
// 상태
// ==========================================
const views = { home: $('view-home'), focus: $('view-focus'), calendar: $('view-calendar'), archive: $('view-archive') };
let currentView = 'home';
let logSearch = '';
let logSort = 'newest';
let authMode = 'signin';

// 집중이나 휴식이 진행 중인지. 끝난 뒤 다음을 고르는 동안은 아님
const busy = () => appState.session.mode !== 'idle' && appState.session.remainingSeconds > 0;
const byId = (id) => appState.tasks.find((task) => task.id === id);
const lastRecord = () => appState.history.find((h) => h.completionKey && h.completionKey === appState.session.completionKey);
const tasksOn = (date) => appState.tasks
  .filter((task) => task.targetDate === date)
  .sort((a, b) => (a.status === 'done') - (b.status === 'done')
    || (a.timeLabel || '99:99').localeCompare(b.timeLabel || '99:99')
    || (a.order || 0) - (b.order || 0));

function updateI18nDOM() {
  document.documentElement.lang = isKo() ? 'ko' : 'en';
  document.querySelectorAll('[data-i18n]').forEach((el) => setText(el, t(el.dataset.i18n)));
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  document.querySelectorAll('[data-i18n-label]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nLabel)));
  const sound = $('btn-sound');
  setText(sound, t(appState.prefs.sound ? 'soundOn' : 'soundOff'));
  sound.setAttribute('aria-pressed', String(!!appState.prefs.sound));
  renderSyncStatus();
}

// ==========================================
// 화면 바꾸기
// ==========================================
function showView(name) {
  if (name !== 'focus') saveStageMemo();
  currentView = name;
  Object.entries(views).forEach(([key, el]) => show(el, key === name));
  document.querySelectorAll('.tab[data-go]').forEach((tab) => {
    if (tab.dataset.go === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  document.body.dataset.view = name === 'focus' && appState.session.mode === 'break' ? 'break' : name;
  window.scrollTo(0, 0);
  if (viewDirty[name]) renderView(name);
  set3DMode();
  updateHUD();
  wake();
}

// 보고 있는 화면만 바로 그리고, 나머지는 들어갈 때 그림
const viewDirty = { home: true, calendar: true, archive: true };
function renderView(name) {
  if (name === 'home') renderHome();
  else if (name === 'calendar') renderPlanner();
  else if (name === 'archive') renderArchive();
  if (name in viewDirty) viewDirty[name] = false;
}
function renderAll() {
  for (const name in viewDirty) viewDirty[name] = true;
  updateI18nDOM();
  updateAuthUI();
  renderView(currentView);
}

// ==========================================
// 오늘: 한 줄 적고 시작
// ==========================================
// 단추로 고른 시간. 글에 적은 시간보다 나중에 고른 것이면 이 값을 씀
let pickedMinutes = null;

// 마지막에 하던 일. 비워 두고 시작하면 이어서 함
function lastTitle() {
  const title = appState.history.at(-1)?.title;
  return title && title !== dict.ko.untitled && title !== dict.en.untitled ? title : '';
}

function readQuick() {
  const read = parseQuickInput($('quick-title').value);
  const today = getTodayStr();
  const date = read.date || today;
  const now = new Date();
  const laterToday = read.time && read.time > `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return {
    ...read,
    date,
    focusMinutes: pickedMinutes ?? read.focusMinutes ?? clampFocus(appState.prefs.focusMinutes),
    // 날짜나 시각을 뒤로 적었거나 이미 집중하고 있으면 담아 두는 것이 먼저임
    keepFirst: date > today || !!laterToday || busy()
  };
}

// 입력칸은 여기서 지우거나 다시 만들지 않음. 적는 도중에 글이 사라지지 않게 함
function renderQuick() {
  const input = $('quick-title');
  const read = readQuick();
  const rest = restFor(read.focusMinutes);
  input.placeholder = lastTitle() || t('quickExample');

  const presets = [...document.querySelectorAll('.pick')];
  presets.forEach((btn) => btn.setAttribute('aria-pressed', String(+btn.dataset.min === read.focusMinutes)));
  const custom = $('quick-min');
  const isPreset = presets.some((btn) => +btn.dataset.min === read.focusMinutes);
  if (document.activeElement !== custom) custom.value = isPreset ? '' : read.focusMinutes;
  custom.classList.toggle('on', !isPreset);

  let line;
  if (busy()) line = t('quickBusy');
  else if (read.keepFirst) {
    const when = [dayName(read.date), timeText(read.time)].filter(Boolean).join(' ');
    line = t('quickLater', { when, title: read.title, min: minutes(read.focusMinutes) });
  } else {
    const end = new Date(Date.now() + read.focusMinutes * 60000);
    line = t('quickEnds', { min: minutes(read.focusMinutes), rest: minutes(rest), time: clockText(end) });
    if (!input.value.trim() && lastTitle()) line = `${t('quickAgain', { title: lastTitle() })} ${line}`;
    // 글에서 시간을 떼어 냈으면 남은 제목을 보여 줌. 잘못 읽었을 때 시작하기 전에 알 수 있음
    else if (read.title !== input.value.trim().replace(/\s+/g, ' ')) line = t('quickTitled', { title: read.title, line });
  }
  setText($('quick-read'), line);

  const keep = t('btnKeep', { day: dayName(read.date) });
  setText($('btn-start'), read.keepFirst ? keep : t('btnStart'));
  setText($('btn-second'), read.keepFirst ? t('btnStartNow') : keep);
  show($('btn-second'), !busy());
}

function newTask({ title, focusMinutes, breakMinutes, date, time }) {
  const task = {
    id: generateUuid(),
    title,
    focusMinutes,
    breakMinutes: breakMinutes || restFor(focusMinutes),
    status: 'open',
    timeLabel: time || '',
    targetDate: date,
    createdAt: Date.now(),
    order: 1 + Math.max(-1, ...appState.tasks.map((task) => task.order || 0))
  };
  appState.tasks.push(task);
  return task;
}

function submitQuick(keep) {
  const input = $('quick-title');
  const read = readQuick();
  const typed = read.title;
  if (keep && !typed) { input.focus(); return; }
  const title = typed || lastTitle() || t('untitled');

  if (pickedMinutes || read.focusMinutes !== appState.prefs.focusMinutes) {
    appState.prefs.focusMinutes = read.focusMinutes;
    saveLang();
  }
  // 오늘 목록에 같은 일이 열려 있으면 새로 만들지 않고 그 일을 이어서 함
  const same = !keep && tasksOn(getTodayStr()).find((task) => task.title === title && task.status !== 'done');
  if (same) Object.assign(same, { focusMinutes: read.focusMinutes, breakMinutes: restFor(read.focusMinutes) });
  const task = same || newTask({ ...read, title, date: keep ? read.date : getTodayStr() });

  input.value = '';
  pickedMinutes = null;
  if (keep) {
    saveTasks();
    renderAll();
    toast(t('kept', { title, day: dayName(task.targetDate) }));
    input.focus();
  } else startTask(task);
}

function startTask(task) {
  if (!task || busy()) return;
  // 앞서 띄운 알림이 집중 화면의 단추를 가리지 않게 함
  show($('toast'), false);
  if (task.targetDate !== getTodayStr()) task.targetDate = getTodayStr();
  task.status = 'active';
  saveTasks();
  primeSound();
  startFocus(task);
  showView('focus');
  syncWidgetState();
}

// 오늘과 계획이 함께 쓰는 할 일 한 줄
function taskRow(task) {
  const done = task.status === 'done';
  const running = busy() && appState.session.activeTaskId === task.id;
  const meta = [timeText(task.timeLabel), minutes(task.focusMinutes)].filter(Boolean).join(', ');
  const canStart = !done && !busy() && task.targetDate <= getTodayStr();
  return `
    <li class="task${done ? ' is-done' : ''}${running ? ' is-running' : ''}" data-id="${esc(task.id)}">
      <button class="tick" type="button" data-do="tick" aria-pressed="${done}" aria-label="${esc(`${task.title}, ${t(done ? 'markOpen' : 'markDone')}`)}"></button>
      <button class="task-main" type="button" data-do="edit" aria-label="${esc(`${task.title}, ${meta}, ${t('editTask')}`)}">
        <span class="task-title">${esc(task.title)}</span><span class="task-meta">${esc(meta)}</span>
      </button>
      ${canStart ? `<button class="link" type="button" data-do="start" aria-label="${esc(`${task.title}, ${t('btnStart')}`)}">${t('btnStart')}</button>` : ''}
    </li>`;
}

function onTaskListClick(e) {
  const btn = e.target.closest('[data-do]');
  const task = btn && byId(btn.closest('.task').dataset.id);
  if (!task) return;
  const action = btn.dataset.do;
  if (action === 'start') startTask(task);
  else if (action === 'edit') openEdit(task);
  else {
    task.status = task.status === 'done' ? 'open' : 'done';
    saveTasks();
    renderAll();
    document.querySelector(`.view:not([hidden]) .task[data-id="${CSS.escape(task.id)}"] .tick`)?.focus();
  }
}

// 지난 날짜에 남은, 끝내지 못한 할 일
const leftOver = () => appState.tasks.filter((task) => task.targetDate < getTodayStr() && task.status !== 'done'
  && !(busy() && task.id === appState.session.activeTaskId));

function renderHome() {
  const today = getTodayStr();
  const list = tasksOn(today);
  setHTML($('today-list'), !appState.isCloudLoaded
    ? `<li class="none">${t('loading')}</li>`
    : list.map(taskRow).join('') || `<li class="none">${t(appState.isListComplete ? 'todayNone' : 'todayUnknown')}</li>`);

  const todayMin = getTotalFocusMinutes(appState.history.filter((h) => h.date === today));
  const week = getActiveDaysThisWeek(appState.history, today);
  setText($('today-sum'), [todayMin && t('todaySum', { min: minutes(todayMin) }), week && t('weekDays', { n: week })].filter(Boolean).join(', '));

  const left = leftOver().length;
  show($('btn-carry'), left > 0);
  setText($('btn-carry'), t('btnCarry', { n: left }));
  renderQuick();
}

function bindHome() {
  const input = $('quick-title');
  $('quick-form').addEventListener('submit', (e) => {
    e.preventDefault();
    submitQuick(readQuick().keepFirst);
  });
  $('btn-second').onclick = () => submitQuick(!readQuick().keepFirst);
  let readBefore;
  input.addEventListener('input', () => {
    // 글에 적은 시간이 바뀌면 그 값을 따름
    const now = parseQuickInput(input.value).focusMinutes;
    if (now !== readBefore) pickedMinutes = null;
    readBefore = now;
    renderQuick();
  });
  document.querySelectorAll('.pick').forEach((btn) => {
    btn.onclick = () => { pickedMinutes = +btn.dataset.min; renderQuick(); };
  });
  $('quick-min').addEventListener('input', (e) => {
    pickedMinutes = e.target.value ? clampFocus(e.target.value) : null;
    renderQuick();
  });
  $('quick-min').addEventListener('blur', renderQuick);
  $('today-list').addEventListener('click', onTaskListClick);
  $('btn-carry').onclick = () => {
    leftOver().forEach((task) => { task.targetDate = getTodayStr(); task.status = 'open'; });
    saveTasks();
    renderAll();
  };
}

// ==========================================
// 집중 · 휴식
// ==========================================
// 시간과 도형만 남기고, 잠시 움직임이 없으면 나머지를 숨김
let quietTimer = null;
function wake() {
  document.body.classList.remove('is-quiet');
  clearTimeout(quietTimer);
  if (currentView !== 'focus' || appState.session.mode !== 'focus' || !appState.session.isRunning) return;
  quietTimer = setTimeout(() => document.body.classList.add('is-quiet'), 3000);
}

const totalSeconds = () => (appState.session.mode === 'focus' ? plannedFocusSeconds() : getModeDurationSeconds('break', getActiveTask()));
const spentSeconds = () => totalSeconds() - appState.session.remainingSeconds;
// 다른 기기에서 할 일을 지웠어도 시작할 때의 제목을 보여 줌
const activeTitle = () => getActiveTask()?.title || appState.session.title || '';

function updateHUD() {
  const { mode, isRunning, remainingSeconds: left } = appState.session;
  const isBreak = mode === 'break';
  const clock = formatTime(left);
  applyTimerVisualState({ focusScreen: views.focus, breakScreen: null }, appState.session);
  document.body.classList.toggle('is-paused', busy() && !isRunning);

  // 탭 제목만 봐도 남은 시간을 알 수 있음
  document.title = busy() ? `${clock} ${isBreak ? t('restTitle') : activeTitle()}`.trim() : t('docTitle');
  const live = $('btn-live');
  show(live, busy() && currentView !== 'focus');
  setText(live, clock);
  live.setAttribute('aria-label', `${t(isBreak ? 'restTitle' : 'timeLeft')} ${clock}`);

  if (currentView === 'focus') {
    document.body.dataset.view = isBreak ? 'break' : 'focus';
    setText($('time-left'), clock);
    const total = totalSeconds();
    $('shape-fill').style.strokeDashoffset = String(1 - Math.max(0, Math.min(1, (total - left) / total)));

    const record = isBreak ? lastRecord() : null;
    let note = '';
    if (isBreak) note = record ? t('focusedFor', { min: minutes(Math.floor(secondsOf(record) / 60)) }) : t('restTitle');
    else if (!isRunning && left > 0) note = t('paused');
    setText($('stage-note'), note);
    const isLong = isBreak && appState.session.pomodoroCount > 0 && appState.session.pomodoroCount % 4 === 0;
    setText($('stage-title'), isBreak ? (isLong ? t('restLong') : t('restTitle')) : activeTitle());
    show($('stage-memo'), !!record);
    if (record && memoFor !== record.completionKey) {
      // 다른 탭에서 새 휴식이 시작됨. 적던 글은 앞 기록에 저장하고 칸을 비움
      saveStageMemo();
      memoFor = record.completionKey;
      $('stage-memo-input').value = '';
    }

    setText($('btn-pause'), t(isRunning ? 'btnPause' : 'btnResume'));
    setText($('btn-finish'), t(isBreak ? 'btnSkipRest' : 'btnComplete'));
    show($('btn-widget'), isPipSupported());
    show($('btn-wide'), !!document.documentElement.requestFullscreen && !document.fullscreenElement);
    show($('btn-notify'), 'Notification' in window && Notification.permission === 'default');
  }
  keepScreenOn(mode === 'focus' && isRunning);
  if (isWidgetOpen()) updateWidget(widgetSnapshot());
}

function togglePause() {
  if (appState.session.isRunning) pauseSession();
  else resumeSession();
  wake();
}

function finishNow() {
  if (appState.session.mode === 'break') { leaveBreak(); return; }
  if (appState.session.mode !== 'focus') return;
  if (spentSeconds() < 60) {
    // 잘못 누른 시작이 기록으로 남지 않게 함
    reopenActive();
    resetSession();
    syncWidgetState();
    showView('home');
    renderAll();
    toast(t('tooShort'));
    return;
  }
  completeFocus({ completionType: 'manual_complete' });
}

function reopenActive() {
  const task = getActiveTask();
  if (task) task.status = 'open';
  saveTasks();
}

function enterBreak() {
  startBreak();
  showView('focus');
  viewDirty.home = viewDirty.archive = viewDirty.calendar = true;
  syncWidgetState();
}

function leaveBreak() {
  saveStageMemo();
  const doneId = appState.session.activeTaskId;
  resetSession();
  appState.session.lastBreakEndedAt = Date.now();
  saveSession();
  syncWidgetState();
  showView('home');
  renderAll();
  // 다음 할 일이 있으면 바로 시작할 수 있게 그 단추로 옮김
  const next = getNextFocusCandidate(appState.tasks, getTodayStr(), doneId);
  const target = next && document.querySelector(`#today-list .task[data-id="${CSS.escape(next.id)}"] [data-do="start"]`);
  (target || $('quick-title')).focus({ preventScroll: true });
}

// 입력칸이 어느 기록의 것인지, 그리고 아직 저장하지 않은 글이 어느 기록의 것인지
// 저장한 뒤에는 unsavedMemo를 비움. 기록 화면에서 고친 메모를 칸에 남은 옛 글로 되돌리지 않게 함
let memoFor = null;
let unsavedMemo = null;
function saveStageMemo() {
  const key = unsavedMemo;
  const text = $('stage-memo-input').value.trim();
  unsavedMemo = null;
  if (!key || !text) return;
  if (!updateHistoryReflection(key, text)) return;
  viewDirty.archive = true;
  toast(t('memoSaved'));
}

function onTimerEnd(e) {
  if (leaving) return;
  const { mode, completionType } = e.detail || {};
  if (mode === 'break') {
    chime([523, 659]);
    notify(t('notifRestDoneTitle'), t('notifRestDoneBody'));
    leaveBreak();
    toast(t('restDone'));
    return;
  }
  const record = lastRecord();
  if (completionType === 'completed' && record) {
    chime([659, 784, 1047]);
    notify(t('notifFocusDoneTitle', { min: minutes(Math.floor(secondsOf(record) / 60)) }), t('notifFocusDoneBody', { title: record.title }));
    enterBreak();
  } else openDone(record, completionType === 'recovered_complete');
}

// 일찍 끝냈거나, 자리를 비운 사이 끝났을 때. 쉴지 마칠지 사용자가 고름
function openDone(record, wasAway) {
  if (!record) { resetSession(); showView('home'); renderAll(); return; }
  const task = getActiveTask();
  const actual = Math.floor(secondsOf(record) / 60);
  $('done-title').textContent = t('focusedFor', { min: minutes(actual) });
  const line = t('donePlanned', { title: record.title, planned: minutes(Math.round(record.plannedSeconds / 60)), actual: minutes(actual) });
  $('done-sub').textContent = wasAway ? `${t('doneAway')}. ${record.title}` : line;
  $('done-memo').value = '';
  $('done-check').checked = task ? task.status === 'done' : true;
  $('done-break').textContent = t('btnStartBreak', { min: minutes(getModeDurationSeconds('break', task) / 60) });
  const dialog = $('done-dialog');
  dialog.returnValue = '';
  if (!dialog.open) dialog.showModal();
}

function onDoneClose() {
  const record = lastRecord();
  const memo = $('done-memo').value.trim();
  if (record && memo) updateHistoryReflection(record.completionKey, memo);
  const task = getActiveTask();
  if (task) {
    task.status = $('done-check').checked ? 'done' : 'open';
    saveTasks();
  }
  if ($('done-dialog').returnValue === 'break') enterBreak();
  else leaveBreak();
}

function bindStage() {
  $('btn-pause').onclick = togglePause;
  $('btn-finish').onclick = finishNow;
  $('btn-widget').onclick = requestWidget;
  $('btn-wide').onclick = () => document.documentElement.requestFullscreen().catch(() => {});
  document.addEventListener('fullscreenchange', updateHUD);
  $('btn-notify').onclick = () => Notification.requestPermission().then(updateHUD);
  $('btn-live').onclick = () => showView('focus');
  $('stage-memo-input').addEventListener('input', () => { unsavedMemo = memoFor; });
  $('stage-memo-input').addEventListener('change', saveStageMemo);
  $('stage-memo-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) e.target.blur(); });
  $('done-dialog').addEventListener('close', onDoneClose);

  ['pointermove', 'pointerdown', 'keydown', 'focusin'].forEach((type) => document.addEventListener(type, wake, { passive: true }));
  document.addEventListener('keydown', (e) => {
    if (e.key !== ' ' || currentView !== 'focus' || !busy() || document.querySelector('dialog[open]')) return;
    if (e.target.closest('button, input, textarea, select')) return;
    e.preventDefault();
    togglePause();
  });
  window.addEventListener('tomato:statechange', () => { updateHUD(); wakeOnChange(); });
  window.addEventListener('tomato:timerend', onTimerEnd);
}

// 멈추거나 다시 시작했을 때만 단추를 다시 보여 줌. 1초마다 부르면 숨을 틈이 없음
let wasRunning = null;
function wakeOnChange() {
  const now = `${appState.session.mode}${appState.session.isRunning}`;
  if (now !== wasRunning) { wasRunning = now; wake(); }
}

// 집중하는 동안 휴대폰 화면이 꺼지지 않게 함
let wakeLock = null;
async function keepScreenOn(on) {
  if (!('wakeLock' in navigator) || document.hidden) return;
  if (on && !wakeLock) {
    wakeLock = 'asking';
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { wakeLock = null; }
  } else if (!on && wakeLock?.release) wakeLock.release();
}

// ==========================================
// 소리 · 알림
// ==========================================
let audio = null;
// 브라우저는 사용자가 누른 뒤에만 소리를 냄. 시작할 때 미리 준비함
function primeSound() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!appState.prefs.sound || !Audio) return;
  audio ??= new Audio();
  audio.resume?.();
}
function chime(notes) {
  if (!audio || !appState.prefs.sound) return;
  notes.forEach((hz, i) => {
    const at = audio.currentTime + i * 0.22;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'triangle';
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.18, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 1);
  });
}
function notify(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
  // Android Chrome은 페이지에서 알림을 만들지 못하고 오류를 던짐
  try { new Notification(title, { body, tag: 'tomato' }).onclick = () => window.focus(); } catch (e) { console.warn('Notification failed:', e); }
}

// ==========================================
// 작은 창
// ==========================================
function widgetSnapshot() {
  const { mode, remainingSeconds, isRunning } = appState.session;
  return { mode, remaining: remainingSeconds, running: isRunning, title: activeTitle(), total: totalSeconds() };
}
function requestWidget() {
  openWidget({
    t,
    getSnapshot: widgetSnapshot,
    onPrimary: () => { if (busy()) togglePause(); else window.focus(); },
    onComplete: finishNow,
    onUnsupported: () => toast(t('pipNotSupported')),
    onClosed: updateHUD
  });
}

// ==========================================
// 계획
// ==========================================
const selectedDate = () => appState.session.selectedDate || getTodayStr();

function renderPlanner() {
  const today = getTodayStr();
  const base = new Date();
  const first = new Date(base.getFullYear(), base.getMonth() + (appState.session.calendarOffset || 0), 1);
  $('cal-title').textContent = fmt(first, { year: 'numeric', month: 'long' });
  // 2023-01-01은 일요일
  setHTML($('cal-week'), Array.from({ length: 7 }, (_, i) => `<span>${fmt(new Date(2023, 0, 1 + i), { weekday: 'short' })}</span>`).join(''));

  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells = [];
  for (let d = 1; d <= days; d++) {
    const date = getTodayStr(new Date(first.getFullYear(), first.getMonth(), d));
    const tasks = tasksOn(date);
    const label = [longDay(date), tasks.length && t('dayCount', { n: tasks.length })].filter(Boolean).join(', ');
    cells.push(`
      <button type="button" class="cell${date === today ? ' is-today' : ''}" data-date="${date}" aria-pressed="${date === selectedDate()}" aria-label="${esc(label)}"
        ${d === 1 ? `style="grid-column-start:${first.getDay() + 1}"` : ''}>
        <span class="cell-n">${d}</span>
        <span class="cell-dots">${tasks.slice(0, 5).map((task) => `<i class="${task.status === 'done' ? 'on' : ''}"></i>`).join('')}</span>
      </button>`);
  }
  setHTML($('cal-grid'), cells.join(''));
  renderDay();
}

function renderDay() {
  const date = selectedDate();
  const list = tasksOn(date);
  $('day-title').textContent = longDay(date);
  const focused = getTotalFocusMinutes(appState.history.filter((h) => h.date === date));
  setText($('day-sum'), focused ? t('dayFocused', { min: minutes(focused) }) : '');
  setHTML($('day-list'), list.map(taskRow).join('') || `<li class="none">${t('dayNone')}</li>`);
}

function goToDate(date) {
  const now = new Date();
  const to = parseDate(date);
  appState.session.calendarOffset = (to.getFullYear() - now.getFullYear()) * 12 + to.getMonth() - now.getMonth();
  appState.session.selectedDate = date;
  saveSession();
  viewDirty.calendar = true;
  if (currentView === 'calendar') renderPlanner();
  else showView('calendar');
}

function bindPlanner() {
  const move = (n) => {
    appState.session.calendarOffset = (appState.session.calendarOffset || 0) + n;
    saveSession();
    renderPlanner();
  };
  $('cal-prev').onclick = () => move(-1);
  $('cal-next').onclick = () => move(1);
  $('cal-today').onclick = () => goToDate(getTodayStr());
  $('cal-grid').addEventListener('click', (e) => {
    const cell = e.target.closest('[data-date]');
    if (!cell) return;
    goToDate(cell.dataset.date);
    $('cal-grid').querySelector(`[data-date="${cell.dataset.date}"]`)?.focus();
  });
  $('day-list').addEventListener('click', onTaskListClick);
  $('day-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const read = parseQuickInput($('day-input').value);
    if (!read.title) { $('day-input').focus(); return; }
    const task = newTask({ ...read, focusMinutes: read.focusMinutes || clampFocus(appState.prefs.focusMinutes), date: read.date || selectedDate() });
    $('day-input').value = '';
    saveTasks();
    renderAll();
    // 적은 날짜가 고른 날과 다르면 어디에 담겼는지 알려 줌
    if (task.targetDate !== selectedDate()) toast(t('kept', { title: task.title, day: dayName(task.targetDate) }));
  });
}

// ==========================================
// 할 일 고치기
// ==========================================
let editingId = null;

function openEdit(task) {
  editingId = task.id;
  $('edit-title').value = task.title;
  $('edit-date').value = task.targetDate;
  $('edit-time').value = /^\d\d:\d\d$/.test(task.timeLabel || '') ? task.timeLabel : '';
  $('edit-focus').value = task.focusMinutes;
  $('edit-break').value = task.breakMinutes || 5;
  toggleSplit(false);
  const running = busy() && appState.session.activeTaskId === task.id;
  // 집중하고 있는 할 일은 시간을 바꾸거나 지우지 못함
  ['edit-focus', 'btn-split', 'btn-delete'].forEach((id) => { $(id).disabled = running; });
  // 20분보다 짧으면 나눌 만한 길이가 아님
  show($('btn-split'), task.focusMinutes >= 20);
  const dialog = $('edit-dialog');
  dialog.returnValue = '';
  dialog.showModal();
}

function toggleSplit(open) {
  const box = $('split');
  $('btn-split').setAttribute('aria-expanded', String(open));
  show(box, open);
  if (!open) return;
  const title = $('edit-title').value.trim();
  if (!title) { setHTML(box, `<p class="dim">${t('aiNeedTitle')}</p>`); return; }
  const blocks = generateSubdivisionBlocks(title, clampFocus($('edit-focus').value), isKo() ? 'ko' : 'en');
  box.dataset.html = '';
  setHTML(box, `
    <p class="dim">${t('aiSubdivisionHint')}</p>
    ${blocks.map((b, i) => `
      <div class="split-row">
        <input type="text" maxlength="120" value="${esc(b.title)}" aria-label="${esc(t('partName', { n: i + 1 }))}" />
        <input type="number" inputmode="numeric" min="1" max="180" value="${b.dur}" aria-label="${esc(t('partMin', { n: i + 1 }))}" />
      </div>`).join('')}
    <button class="link" type="button" id="btn-split-apply">${t('aiApply')}</button>`);
  $('btn-split-apply').onclick = applySplit;
}

// 나눈 단계가 원래 할 일을 대신함. 원래 것을 남기면 시간이 두 배로 잡힘
function applySplit() {
  const task = byId(editingId);
  if (!task) return;
  const parts = [...$('split').querySelectorAll('.split-row')].map((row) => {
    const [title, min] = row.querySelectorAll('input');
    return { title: title.value.trim(), focusMinutes: clampFocus(min.value) };
  }).filter((p) => p.title);
  if (!parts.length) return;
  const date = $('edit-date').value || task.targetDate;
  const time = $('edit-time').value;
  const at = appState.tasks.indexOf(task);
  appState.tasks.splice(at, 1);
  parts.forEach((p, i) => newTask({ ...p, date, time: i === 0 ? time : '' }));
  saveTasks();
  $('edit-dialog').close();
  renderAll();
}

function onEditClose() {
  const task = byId(editingId);
  editingId = null;
  if (!task || $('edit-dialog').returnValue !== 'save') return;
  task.title = $('edit-title').value.trim() || task.title;
  if (!$('edit-focus').disabled) task.focusMinutes = clampFocus($('edit-focus').value, task.focusMinutes);
  task.breakMinutes = Math.max(1, Math.min(60, Math.round(+$('edit-break').value) || task.breakMinutes));
  task.timeLabel = $('edit-time').value;
  const date = $('edit-date').value;
  if (date && date !== task.targetDate) {
    task.targetDate = date;
    if (task.status === 'missed') task.status = 'open';
  }
  saveTasks();
  renderAll();
  updateHUD();
}

function deleteTask() {
  const at = appState.tasks.findIndex((task) => task.id === editingId);
  if (at < 0) return;
  const [task] = appState.tasks.splice(at, 1);
  $('edit-dialog').close();
  saveTasks();
  renderAll();
  toast(t('deleted', { title: task.title }), t('btnUndo'), () => {
    appState.tasks.splice(at, 0, task);
    saveTasks();
    renderAll();
  });
}

function bindEdit() {
  $('btn-split').onclick = () => toggleSplit($('btn-split').getAttribute('aria-expanded') !== 'true');
  // 나누던 칸에서 Enter를 누르면 고친 내용대로 나눔. 그냥 두면 창 전체가 저장되며 나눈 내용이 사라짐
  $('split').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    applySplit();
  });
  $('btn-delete').onclick = deleteTask;
  $('btn-edit-close').onclick = () => $('edit-dialog').close();
  $('edit-dialog').addEventListener('close', onEditClose);
}

// ==========================================
// 기록
// ==========================================
function renderArchive() {
  const today = getTodayStr();
  const { history } = appState;
  const has = history.length > 0;
  const week = getThisWeek(history, today);
  const weekMin = getTotalFocusMinutes(week);
  const day = (n) => t('days', { n });
  $('say').textContent = !has ? t('sayNone') : week.length ? t('sayWeek', { days: day(getActiveDaysThisWeek(history, today)), min: minutes(weekMin) }) : t('sayWeekNone');
  $('say-sub').textContent = has ? t('sayTotal', { days: day(getReturnCount(history)), min: minutes(getTotalFocusMinutes(history)) }) : t('sayNoneHint');
  show($('guest-note'), !!appState.auth.user?.isGuest);
  show($('find'), has);
  show($('bars'), has);
  renderBars(today);
  renderLog();
}

function renderBars(today) {
  const daily = getDailyMinutes(appState.history, today, 14);
  const max = Math.max(...daily, 1);
  const names = daily.map((_, i) => shiftDate(today, i - 13));
  setHTML($('bars'), daily.map((min, i) => `
    <span class="bar-day${i === 13 ? ' is-today' : ''}" title="${esc(`${longDay(names[i])} ${minutes(min)}`)}">
      <b>${min && min === max ? minutes(min) : ''}</b><i style="height:${Math.round((min / max) * 72)}px"></i><em>${+names[i].slice(8)}</em>
    </span>`).join(''));
  $('bars').setAttribute('aria-label', `${t('barsLabel')}. ${daily.map((min, i) => min && `${longDay(names[i])} ${minutes(min)}`).filter(Boolean).join(', ')}`);
}

function renderLog() {
  if (!appState.history.length) { setHTML($('log-list'), ''); return; }
  const groups = queryArchive(appState.history, { search: logSearch, sort: logSort, today: getTodayStr() });
  setHTML($('log-list'), groups.map(({ date, items }) => `
    <section class="log-day">
      <h2><span>${esc(longDay(date))}</span> <span class="dim">${minutes(getTotalFocusMinutes(items))}</span></h2>
      <ul>${items.map((h) => `
        <li><button class="record" type="button" data-key="${esc(h.completionKey || h.id)}">
          <span class="record-time">${clockText(new Date(h.completedAt))}</span>
          <span class="record-title">${esc(h.title)}</span>
          <span class="record-min">${minutes(Math.round(secondsOf(h) / 60))}</span>
          ${h.reflection ? `<span class="record-memo">${esc(h.reflection)}</span>` : ''}
        </button></li>`).join('')}</ul>
    </section>`).join('') || `<p class="none">${t('archiveNoMatch')}</p>`);
}

let openRecordItem = null;
function openRecord(record) {
  openRecordItem = record;
  $('record-title').textContent = record.title;
  const actual = Math.round(secondsOf(record) / 60);
  const planned = Math.round((record.plannedSeconds || record.focusMinutes * 60) / 60);
  const facts = [
    [t('ritualDate'), `${longDay(record.date)} ${clockText(new Date(record.completedAt))}`],
    [t('ritualDuration'), `${minutes(actual)}${planned === actual ? '' : `, ${t('ritualPlanned', { min: minutes(planned) })}`}`]
  ];
  if (record.pauseCount) facts.push([t('ritualPaused'), t('times', { n: record.pauseCount })]);
  setHTML($('record-facts'), facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join(''));
  $('record-memo').value = record.reflection || '';
  show($('record-again'), !busy());
  const dialog = $('record-dialog');
  dialog.returnValue = '';
  dialog.showModal();
}

function onRecordClose() {
  const record = openRecordItem;
  openRecordItem = null;
  if (!record) return;
  const memo = $('record-memo').value.trim();
  if (memo !== (record.reflection || '')) {
    const saved = updateHistoryReflection(record.completionKey || record.id, memo);
    renderLog();
    if (saved) toast(t('memoSaved'));
  }
  const { returnValue } = $('record-dialog');
  if (returnValue === 'plan') goToDate(record.date);
  else if (returnValue === 'again') startTask(newTask({ title: record.title, focusMinutes: record.focusMinutes, breakMinutes: record.breakMinutes, date: getTodayStr() }));
}

function bindArchive() {
  $('archive-search').addEventListener('input', (e) => { logSearch = e.target.value; renderLog(); });
  $('archive-sort').addEventListener('change', (e) => { logSort = e.target.value; renderLog(); });
  $('log-list').addEventListener('click', (e) => {
    const key = e.target.closest('.record')?.dataset.key;
    const record = key && appState.history.find((h) => (h.completionKey || h.id) === key);
    if (record) openRecord(record);
  });
  $('record-dialog').addEventListener('close', onRecordClose);
  $('btn-guest-sign-in').onclick = openAuth;
}

// ==========================================
// 로그인
// ==========================================
function updateAuthUI() {
  const { user } = appState.auth;
  const member = user && !user.isGuest ? user : null;
  const badge = $('auth-user-badge');
  show(badge, !!member);
  setText(badge, member ? member.user_metadata?.display_name || member.email?.split('@')[0] || '' : '');
  setText($('btn-account'), t(member ? 'btnSignOut' : 'btnSignIn'));

  const signUp = authMode === 'signup';
  $('auth-title').textContent = t(signUp ? 'authCreateTitle' : 'authSignInTitle');
  $('auth-subtitle').textContent = t(signUp ? 'authCreateSubtitle' : 'authSignInSubtitle');
  show($('auth-display-field'), signUp);
  if (!$('btn-auth-submit').disabled) $('btn-auth-submit').textContent = t(signUp ? 'authCreateButton' : 'authSignInButton');
  $('btn-auth-switch').textContent = t(signUp ? 'authSwitchToSignIn' : 'authSwitchToCreate');
  $('auth-password').autocomplete = signUp ? 'new-password' : 'current-password';
}

function openAuth() {
  authSay('');
  updateAuthUI();
  $('auth-dialog').showModal();
}

function authSay(key, tone = 'error') {
  const el = $('auth-message');
  el.textContent = key ? t(key) : '';
  el.className = `auth-message ${key ? tone : ''}`;
}

async function onAuthSubmit(e) {
  e.preventDefault();
  const submit = $('btn-auth-submit');
  const email = $('auth-email').value;
  const password = $('auth-password').value;
  const check = validateAuthInput(email, password);
  if (!check.ok) { authSay(check.messageKey); return; }

  authSay('');
  submit.disabled = true;
  switching = true;
  submit.textContent = t(authMode === 'signup' ? 'authCreating' : 'authChecking');
  try {
    if (authMode === 'signup') {
      await signUpWithEmail(normalizeEmail(email), password, $('auth-display').value.trim(), { redirectTo: getAuthRedirectTo() });
      authMode = 'signin';
      $('auth-password').value = '';
      authSay('authCheckEmail', 'ok');
    } else {
      await settleWrites();
      await signInWithEmail(normalizeEmail(email), password);
      await reloadForCurrentUser();
      claimLegacyDataForCurrentUser();
      $('auth-password').value = '';
      $('auth-dialog').close();
      renderAll();
    }
  } catch (err) {
    const key = err.code || err.message;
    authSay(dict.ko[key] ? key : 'authErrorGeneric');
  } finally {
    submit.disabled = false;
    switching = false;
    updateAuthUI();
  }
}

// 이 탭에서 로그인하거나 나가는 중인지, 나가려고 집중을 끝내는 중인지
let switching = false;
let leaving = false;
async function leaveAccount() {
  if (!navigator.onLine) { toast(t('signOutOffline')); return; }
  const { id } = appState.auth.user;
  switching = true;
  if (busy() && appState.session.mode === 'focus') {
    // 하던 집중은 여기까지를 기록으로 남김
    leaving = true;
    if (spentSeconds() < 60) reopenActive();
    else completeFocus({ completionType: 'manual_complete' });
    leaving = false;
  }
  saveStageMemo();
  resetSession();
  // 보내던 것을 마저 저장한 뒤 나감
  await settleWrites();
  try { await signOut(); } catch (err) { console.error('Sign out failed:', err); }
  await reloadForCurrentUser();
  switching = false;
  showView('home');
  renderAll();
  if (appState.auth.user.isGuest) forgetDeviceCopy(id);
  else toast(t('signOutOffline'));
}

// 다른 탭에서 로그인하거나 나갔으면 이 탭도 따라감
function followAuth(event, session) {
  if (event !== 'SIGNED_IN' && event !== 'SIGNED_OUT') return;
  // Supabase는 이 함수가 끝나야 다음 요청을 받으므로 뒤로 미룸
  setTimeout(() => {
    const { user } = appState.auth;
    if (!user || switching || (user.isGuest ? null : user.id) === (session?.user?.id ?? null)) return;
    reloadForCurrentUser();
  });
}

// 메일의 확인 링크가 잘못됐거나 기한이 지나면 Supabase가 주소 뒤에 #error=...를 붙여 돌려보냄
function handleAuthRedirectError() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const code = params.get('error_code') || params.get('error');
  if (!code) return;
  history.replaceState(null, '', window.location.pathname + window.location.search);
  openAuth();
  authSay(code === 'otp_expired' ? 'authErrorLinkExpired' : 'authErrorLinkInvalid');
}

function bindAuth() {
  $('btn-account').onclick = () => (appState.auth.user && !appState.auth.user.isGuest ? leaveAccount() : openAuth());
  $('auth-form').addEventListener('submit', onAuthSubmit);
  $('btn-auth-switch').onclick = () => { authMode = authMode === 'signin' ? 'signup' : 'signin'; authSay(''); updateAuthUI(); };
  $('btn-auth-close').onclick = () => $('auth-dialog').close();
}

// ==========================================
// 저장 상태 · 짧은 알림
// ==========================================
function renderSyncStatus(status = getSyncStatus()) {
  const el = $('sync-status');
  // 저장이 잘 되고 있을 때는 알리지 않음
  show(el, status.tone === 'offline' || status.tone === 'error');
  // 밀린 것이 없는데 실패했으면 불러오지 못한 것임
  const { user } = appState.auth;
  const loadOnly = status.key === 'syncFailed' && user && !user.isGuest && !hasPending(user.id);
  setText(el, t(loadOnly ? 'loadFailed' : status.key));
  el.disabled = !status.actionable;
}

let toastTimer = null;
function toast(text, action, onAction) {
  const el = $('toast');
  $('toast-text').textContent = text;
  const btn = $('toast-act');
  show(btn, !!action);
  btn.textContent = action || '';
  btn.onclick = () => { show(el, false); onAction?.(); };
  show(el, true);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => show(el, false), action ? 8000 : 4000);
}

// ==========================================
// 시작
// ==========================================
function refresh() {
  recoverSession();
  renderAll();
  updateHUD();
  const asking = document.querySelector('dialog[open]');
  if (firstLoad && busy()) showView('focus');
  // 일찍 끝내고 쉴지 고르던 중에 새로고침했으면 그 창을 다시 엶
  else if (firstLoad && !asking && appState.session.mode === 'focus' && lastRecord()) openDone(lastRecord());
  // 다른 기기에서 끝낸 집중 화면에 00:00으로 멈춰 있지 않게 함
  else if (!firstLoad && !asking && currentView === 'focus' && !busy()) showView('home');
  firstLoad = false;
}
let firstLoad = true;

function init() {
  bindHome();
  bindStage();
  bindPlanner();
  bindEdit();
  bindArchive();
  bindAuth();
  document.querySelectorAll('.tab[data-go]').forEach((tab) => { tab.onclick = () => showView(tab.dataset.go); });
  $('btn-lang-toggle').onclick = () => {
    appState.prefs.lang = isKo() ? 'en' : 'ko';
    saveLang();
    renderAll();
    updateHUD();
  };
  $('btn-sound').onclick = () => {
    appState.prefs.sound = !appState.prefs.sound;
    saveLang();
    updateI18nDOM();
    primeSound();
    chime([659]);
  };
  $('sync-status').onclick = () => {
    clearSyncFailure();
    loadCloudState();
    processQueue();
  };
  window.addEventListener('tomato:sync-status', (e) => renderSyncStatus(e.detail));
  window.addEventListener('tomato:cloud-loaded', refresh);
  window.addEventListener('tomato:userchange', refresh);
  // 다른 탭에서 시작하거나 끝낸 것을 따라감
  window.addEventListener('tomato-synced', (e) => {
    renderAll();
    updateHUD();
    // 집중이 끝나고 휴식이 시작되는 사이에 화면이 바뀌지 않게 잠시 기다림
    if (e.detail?.type === 'session' && currentView === 'focus' && !busy()) {
      setTimeout(() => { if (currentView === 'focus' && !busy() && !document.querySelector('dialog[open]')) showView('home'); }, 400);
    }
  });
  let settling = false;
  window.addEventListener('tomato:ended-elsewhere', async () => {
    // 다시 불러와도 끝난 집중이 그대로면 정리할 곳이 이 기기뿐임
    if (settling) { resetSession(); return; }
    settling = true;
    await loadCloudState();
    settling = false;
  });
  onAuthStateChange(followAuth);
  // 새로고침으로 되찾은 집중도 끝날 때 소리가 나게 함
  document.addEventListener('pointerdown', primeSound, { once: true });
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) return;
    // 보지 않는 사이 다른 기기에서 바뀐 것을 먼저 받음. 날이 바뀐 것도 그 안에서 확인함
    await loadCloudState();
    renderAll();
    updateHUD();
  });

  initSyncService();
  processQueue();
  renderAll();
  showView('home');
  handleAuthRedirectError();
  if ('requestIdleCallback' in window) requestIdleCallback(load3DScene, { timeout: 2500 });
  else setTimeout(load3DScene, 1500);
  roomy.addEventListener('change', load3DScene);
}

init();
