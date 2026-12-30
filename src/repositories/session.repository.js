import { supabase } from '../supabase/client.js';
import { getTodayStr } from '../utils/dateTime.js';
import { isGuest } from './guest.store.js';
import { readJSON, writeJSON } from '../utils/safeStorage.js';

const getSessionKey = (userId) => `tomato_user_${userId}_session`;

const DEFAULT_SESSION = {
  activeTaskId: null,
  mode: 'idle',           // idle | focus | break
  remainingSeconds: 0,
  isRunning: false,
  endTime: 0,
  startedAt: 0,
  pausedAt: 0,
  pauseCount: 0,
  resumedCount: 0,
  lastCompletedEnd: 0,    // dedupe key
  pomodoroCount: 0,
  pomodoroGoal: 4,
  todayDate: getTodayStr(),
  calendarOffset: 0,
  selectedDate: getTodayStr(),
  aiPlanningActive: false,
  completionKey: null,
  title: null
};

// Returns a promise
export async function getSession(userId) {
  if (!userId) return getLocalCache(null);
  if (!supabase || isGuest(userId)) return getLocalCache(userId);
  
  const { data, error } = await supabase
    .from('current_sessions')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    console.error('Error fetching session from Supabase:', error);
    return getLocalCache(userId);
  }

  if (!data) {
    return getLocalCache(userId);
  }

  const merged = {
    ...getLocalCache(userId),
    ...dbToSession(data)
  };
  saveLocalCache(userId, merged);
  return merged;
}

export async function saveSession(userId, session) {
  if (!userId) return false;
  saveLocalCache(userId, session); // Immediate local cache update
  if (isGuest(userId)) return true;
  if (!supabase) return false;
  
  const payload = sessionToDb(userId, session);
  const save = (row) => supabase.from('current_sessions').upsert(row, { onConflict: 'user_id' });
  let { error } = await save(payload);
  // 23503: 하던 할 일이 다른 기기에서 지워짐
  if (error?.code === '23503') ({ error } = await save({ ...payload, active_task_id: null }));
    
  if (error) {
    console.error('Error saving session to Supabase:', error);
    return false;
  }
  return true;
}

export function getLocalCache(userId) {
  const base = { ...DEFAULT_SESSION, todayDate: getTodayStr(), selectedDate: getTodayStr() };
  if (!userId) return base;
  return { ...base, ...readJSON(getSessionKey(userId), {}) };
}

// 화면에서 고른 날짜처럼 이 기기에만 필요한 값은 서버에 보내지 않고 여기까지만 적음
export function saveLocalCache(userId, session) {
  if (userId) writeJSON(getSessionKey(userId), session);
}

// Adapters
function dbToSession(row) {
  return {
    activeTaskId: row.active_task_id,
    title: row.title || null,
    mode: row.mode,
    remainingSeconds: row.remaining_seconds,
    isRunning: row.is_running,
    endTime: row.end_time ? new Date(row.end_time).getTime() : 0,
    startedAt: row.started_at ? new Date(row.started_at).getTime() : 0,
    pausedAt: row.paused_at ? new Date(row.paused_at).getTime() : 0,
    pauseCount: row.pause_count,
    resumedCount: row.resumed_count,
    completionKey: row.completion_key,
    updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : 0,
    // we keep the local state for UI only fields by merging them later
  };
}

export function sessionToDb(userId, session) {
  const row = {
    user_id: userId,
    active_task_id: session.activeTaskId || null,
    title: session.title || null,
    mode: session.mode || 'idle',
    is_running: !!session.isRunning,
    // 서버 칸이 정수라 소수를 보내면 거절됨
    remaining_seconds: Math.ceil(session.remainingSeconds || 0),
    pause_count: session.pauseCount || 0,
    resumed_count: session.resumedCount || 0,
    completion_key: session.completionKey || null,
    // 보낸 때가 아니라 고친 때. 두 기기에서 바꿨으면 나중에 고친 쪽을 씀
    updated_at: new Date(session.savedAt || Date.now()).toISOString()
  };
  // 0이면 비움. 빼고 보내면 지난 집중의 시각이 서버에 남음
  const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
  row.end_time = iso(session.endTime);
  row.started_at = iso(session.startedAt);
  row.paused_at = iso(session.pausedAt);
  return row;
}
