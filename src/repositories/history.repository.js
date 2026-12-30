import { supabase } from '../supabase/client.js';
import { isGuest, readGuest, writeGuest } from './guest.store.js';
import { getTodayStr } from '../utils/dateTime.js';

export async function getHistory(userId, targetDate) {
  if (isGuest(userId)) return readGuest().history;
  if (!userId || !supabase) return [];
  let query = supabase.from('focus_history').select('*').eq('user_id', userId);
  if (targetDate) query = query.eq('target_date', targetDate);
  query = query.order('completed_at', { ascending: false });
  
  // 서버는 한 번에 1000줄까지만 돌려줌. 최근 것부터 받아 오래된 순으로 뒤집음
  const { data, error } = await query;
  if (error) {
    // 빈 목록으로 돌려주면 기록이 없는 것과 구별이 안 됨
    throw error;
  }
  return data.map(dbToHistory).reverse();
}

export async function saveHistory(userId, history) {
  // Not used directly much in Supabase as we just append.
  // Kept for backward compatibility if replacing the whole array.
  return true; 
}

export async function appendHistory(userId, item) {
  if (isGuest(userId)) {
    const { history } = readGuest();
    if (history.some(h => h.completionKey === item.completionKey)) return true;
    return writeGuest({ history: [...history, item] });
  }
  if (!userId || !supabase) return false;
  
  const payload = historyToDb(userId, item);
  let { error } = await supabase.from('focus_history').insert(payload);
  // 23503: 가리키던 할 일이 지워짐. 기록은 제목을 따로 담고 있어 할 일 없이도 남길 수 있음
  if (error?.code === '23503') ({ error } = await supabase.from('focus_history').insert({ ...payload, task_id: null }));
  
  if (error) {
    // 23505: 이미 들어간 기록. 먼저 들어간 것에 없는 메모만 마저 저장함
    if (error.code === '23505') {
      return item.reflection == null || updateHistoryItem(userId, item.completionKey, { reflection: item.reflection });
    }
    console.error('Error appending history:', error);
    return false;
  }
  return true;
}

// 기기에서 만든 기록 id(h_…)는 서버의 uuid와 달라서 completion_key로 찾음
export async function updateHistoryItem(userId, completionKey, patch) {
  if (isGuest(userId)) {
    const history = readGuest().history.map(h => (h.completionKey === completionKey ? { ...h, reflection: patch.reflection } : h));
    return writeGuest({ history });
  }
  if (!userId || !completionKey || !supabase) return false;
  const { error } = await supabase.from('focus_history').update({ reflection: patch.reflection }).eq('completion_key', completionKey).eq('user_id', userId);
  if (error) {
    console.error('Error updating history:', error);
    return false;
  }
  return true;
}

// Adapters
// 앱 안에서는 날짜를 date로 부르고 서버 칸 이름은 target_date임
export function dbToHistory(row) {
  return {
    id: row.id,
    taskId: row.task_id,
    title: row.title,
    focusMinutes: row.focus_minutes,
    breakMinutes: row.break_minutes,
    plannedSeconds: row.planned_seconds,
    actualSeconds: row.actual_seconds,
    completedAt: new Date(row.completed_at).getTime(),
    date: row.target_date,
    pauseCount: row.pause_count,
    resumedCount: row.resumed_count,
    reflection: row.reflection,
    completionType: row.completion_type,
    completionKey: row.completion_key,
    source: row.source,
    systemNote: row.system_note
  };
}

export function historyToDb(userId, item) {
  return {
    user_id: userId,
    task_id: item.taskId || null,
    title: item.title || '제목 없는 집중',
    focus_minutes: item.focusMinutes || 25,
    break_minutes: item.breakMinutes || 5,
    planned_seconds: item.plannedSeconds || 0,
    actual_seconds: item.actualSeconds || 0,
    completed_at: item.completedAt ? new Date(item.completedAt).toISOString() : new Date().toISOString(),
    target_date: item.date || getTodayStr(new Date(item.completedAt || Date.now())),
    reflection: item.reflection || null,
    completion_type: item.completionType || 'normal',
    completion_key: item.completionKey,
    pause_count: item.pauseCount || 0,
    resumed_count: item.resumedCount || 0,
    source: item.source || 'web',
    system_note: item.systemNote || null
  };
}
