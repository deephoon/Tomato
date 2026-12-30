import { supabase } from '../supabase/client.js';
import { readJSON, writeJSON } from '../utils/safeStorage.js';
import { isGuest, readGuest, writeGuest } from './guest.store.js';
import { dedupeTasksBySignature, normalizeTaskIds } from '../services/taskIdentity.service.js';

// 시작 시각은 서버 표에 칸이 없어 기기에만 둠
// ponytail: 다른 기기에서는 시각이 안 보임. focus_tasks에 time_label 칸을 더하면 해결됨
const timesKey = (userId) => `tomato_user_${userId}_times`;
const saveTimes = (userId, tasks) =>
  writeJSON(timesKey(userId), Object.fromEntries(tasks.filter(t => t.timeLabel).map(t => [t.id, t.timeLabel])));

export async function getTasks(userId, targetDate) {
  if (isGuest(userId)) return readGuest().tasks;
  if (!userId || !supabase) return [];
  let query = supabase.from('focus_tasks').select('*').eq('user_id', userId);
  if (targetDate) query = query.eq('target_date', targetDate);
  query = query.order('task_order', { ascending: true });
  
  const { data, error } = await query;
  if (error) {
    // 빈 목록으로 돌려주면 다음 저장 때 서버의 할 일을 지우게 됨
    throw error;
  }
  const times = readJSON(timesKey(userId), {});
  return dedupeTasksBySignature(data.map(row => ({ ...dbToTask(row), timeLabel: times[row.id] || '' })));
}

// prune: 목록에 없는 할 일을 서버에서 지움. 전체를 불러오지 못한 목록이면 false로 불러야 남의 기기에서 만든 할 일이 남음
export async function saveTasks(userId, tasks, { prune = true } = {}) {
  if (isGuest(userId)) return writeGuest({ tasks });
  if (!userId || !supabase) return false;
  const currentTasks = Array.isArray(tasks) ? tasks : [];
  normalizeTaskIds(currentTasks);
  saveTimes(userId, currentTasks);
  const payload = currentTasks.map((t, idx) => taskToDb(userId, { ...t, order: idx }));
  
  if (payload.length > 0) {
    const { error } = await supabase.from('focus_tasks').upsert(payload, { onConflict: 'id' });
    if (error) {
      console.error('Error saving tasks:', error);
      return false;
    }
  }

  if (!prune) return true;

  const ids = payload.map(row => row.id).filter(Boolean);
  let deleteQuery = supabase.from('focus_tasks').delete().eq('user_id', userId);
  if (ids.length > 0) {
    deleteQuery = deleteQuery.not('id', 'in', `(${ids.join(',')})`);
  }
  const { error: deleteError } = await deleteQuery;
  if (deleteError) {
    console.error('Error deleting removed tasks:', deleteError);
    return false;
  }

  return true;
}

export async function updateTask(userId, taskId, patch) {
  if (!userId || !taskId || !supabase) return false;
  const { error } = await supabase.from('focus_tasks').update(patchToDb(patch)).eq('id', taskId).eq('user_id', userId);
  if (error) {
    console.error('Error updating task:', error);
    return false;
  }
  return true;
}

export async function deleteTask(userId, taskId) {
  if (!userId || !taskId || !supabase) return false;
  const { error } = await supabase.from('focus_tasks').delete().eq('id', taskId).eq('user_id', userId);
  if (error) {
    console.error('Error deleting task:', error);
    return false;
  }
  return true;
}

// Adapters
function dbToTask(row) {
  return {
    id: row.id,
    title: row.title,
    focusMinutes: row.focus_minutes,
    breakMinutes: row.break_minutes,
    status: row.status,
    targetDate: row.target_date,
    order: row.task_order,
    source: row.source
  };
}

function taskToDb(userId, task) {
  const row = {
    id: task.id,
    user_id: userId,
    title: task.title,
    focus_minutes: task.focusMinutes || 25,
    break_minutes: task.breakMinutes || 5,
    status: task.status || 'open',
    target_date: task.targetDate,
    task_order: task.order || 0,
    source: task.source || 'manual'
  };
  return row;
}

function patchToDb(patch) {
  const row = {};
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.focusMinutes !== undefined) row.focus_minutes = patch.focusMinutes;
  if (patch.breakMinutes !== undefined) row.break_minutes = patch.breakMinutes;
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.targetDate !== undefined) row.target_date = patch.targetDate;
  if (patch.order !== undefined) row.task_order = patch.order;
  if (patch.source !== undefined) row.source = patch.source;
  return row;
}
