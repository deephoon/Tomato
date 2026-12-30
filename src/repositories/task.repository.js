import { supabase } from '../supabase/client.js';
import { readJSON, writeJSON } from '../utils/safeStorage.js';
import { getTodayStr } from '../utils/dateTime.js';
import { isGuest, readGuest, writeGuest } from './guest.store.js';
import { dedupeTasksBySignature, normalizeTaskIds } from '../services/taskIdentity.service.js';

// 시작 시각은 서버 표에 칸이 없어 기기에만 둠
// ponytail: 다른 기기에서는 시각이 안 보임. focus_tasks에 time_label 칸을 더하면 해결됨
const timesKey = (userId) => `tomato_user_${userId}_times`;
function saveTimes(userId, tasks, removedIds) {
  const times = readJSON(timesKey(userId), {});
  tasks.forEach(t => { times[t.id] = t.timeLabel || undefined; });
  removedIds.forEach(id => { delete times[id]; });
  writeJSON(timesKey(userId), times);
}

export async function getTasks(userId, targetDate) {
  if (isGuest(userId)) return readGuest().tasks;
  if (!userId || !supabase) return [];
  let query = supabase.from('focus_tasks').select('*').eq('user_id', userId);
  if (targetDate) query = query.eq('target_date', targetDate);
  // 서버는 한 번에 1000줄까지만 돌려줌. 날짜가 늦은 것부터 받고 순서는 아래에서 맞춤
  query = query.order('target_date', { ascending: false });
  
  const { data, error } = await query;
  if (error) {
    // 빈 목록으로 돌려주면 할 일이 없는 것과 구별이 안 됨
    throw error;
  }
  const times = readJSON(timesKey(userId), {});
  const tasks = data.map(row => ({ ...dbToTask(row), timeLabel: times[row.id] || '' }));
  return dedupeTasksBySignature(tasks.sort((a, b) => a.order - b.order));
}

// 받은 할 일만 넣거나 고치고, removedIds만 지움
// 목록에 없다고 지우면 다른 기기에서 만든 할 일이 사라짐
export async function saveTasks(userId, tasks, removedIds = []) {
  // 손님 목록은 이 기기에만 있어 통째로 바꿔 씀
  if (isGuest(userId)) return writeGuest({ tasks });
  if (!userId || !supabase) return false;
  const changed = Array.isArray(tasks) ? tasks : [];
  normalizeTaskIds(changed);
  saveTimes(userId, changed, removedIds);

  if (changed.length > 0) {
    const { error } = await supabase.from('focus_tasks').upsert(changed.map(t => taskToDb(userId, t)), { onConflict: 'id' });
    if (error) {
      console.error('Error saving tasks:', error);
      return false;
    }
  }

  // 지울 id를 주소에 적어 보내므로 100개씩 나눔
  for (let i = 0; i < removedIds.length; i += 100) {
    const { error } = await supabase.from('focus_tasks').delete().eq('user_id', userId).in('id', removedIds.slice(i, i + 100));
    if (error) {
      console.error('Error deleting removed tasks:', error);
      return false;
    }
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
    title: task.title || '제목 없는 집중',
    focus_minutes: task.focusMinutes || 25,
    break_minutes: task.breakMinutes || 5,
    status: task.status || 'open',
    // 비면 서버가 함께 보낸 할 일까지 모두 거절함
    target_date: task.targetDate || getTodayStr(),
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
