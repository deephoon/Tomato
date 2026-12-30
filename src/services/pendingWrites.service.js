// ==========================================
// 보낼 것을 적어 두는 대기열
//
// 바꾼 것은 서버로 보내기 전에 먼저 여기(localStorage)에 적음. 저장된 것이 확인된 것만 하나씩 지움
// 그래서 오프라인이거나, 보내는 도중 탭을 닫아도 다음에 열 때 마저 보냄
//
// 사용자마다 이런 모양
//   {
//     tasks?:          Task[]          // 이 기기에서 만들거나 고친 할 일. 전체 목록이 아님
//     deletedTasks?:   string[]        // 이 기기에서 지운 할 일의 id
//     session?:        SessionPayload  // 마지막 상태 하나. savedAt은 고친 시각
//     historyAppends?: HistoryItem[]   // 새 기록. completion_key가 같으면 서버가 한 번만 받음
//     memos?:          { [completionKey]: string } // 이미 보낸 기록에 고쳐 적은 메모
//   }
// 예전 버전은 tasks에 목록 전체를 담았음. 고친 할 일로만 보므로 서버의 다른 할 일은 지워지지 않음
// ==========================================

import { readJSON, writeJSON, removeKey } from '../utils/safeStorage.js';

const storageKey = (userId) => `tomato_pending_${userId}`;

// --- Pure transforms (unit-tested) ---------------------------------------

export function upsertSnapshot(pending, entity, payload) {
  return { ...pending, [entity]: payload };
}

export function pushHistoryAppend(pending, item) {
  const list = Array.isArray(pending?.historyAppends) ? pending.historyAppends : [];
  const idOf = (it) => it?.id ?? it?.completionKey;
  const key = idOf(item);
  // Latest-wins per id so re-enqueuing the same item doesn't grow unbounded.
  const deduped = list.filter((it) => idOf(it) !== key);
  return { ...(pending || {}), historyAppends: [...deduped, item] };
}

export function clearEntity(pending, entity) {
  const next = { ...(pending || {}) };
  delete next[entity];
  return next;
}

export function isEmpty(pending) {
  if (!pending) return true;
  return !pending.tasks && !pending.session && !pending.deletedTasks?.length
    && !pending.historyAppends?.length && !Object.keys(pending.memos || {}).length;
}

export function mergeTasks(pending, changed, removed) {
  const now = new Set(changed.map((t) => t.id));
  const gone = new Set([...(pending.deletedTasks || []).filter((id) => !now.has(id)), ...removed]);
  const tasks = (pending.tasks || []).filter((t) => !now.has(t.id) && !gone.has(t.id));
  return { ...pending, tasks: [...tasks, ...changed], deletedTasks: [...gone] };
}

// 아직 못 보낸 기록이면 그 기록에 메모를 붙이고, 이미 보낸 기록이면 메모만 따로 적어 둠
export function mergeMemo(pending, item) {
  const waiting = (pending.historyAppends || []).some((h) => h.completionKey === item.completionKey);
  if (!waiting) return { ...pending, memos: { ...pending.memos, [item.completionKey]: item.reflection } };
  return {
    ...pending,
    historyAppends: pending.historyAppends.map((h) => (h.completionKey === item.completionKey ? { ...h, reflection: item.reflection } : h))
  };
}

// 보낸 것과 지금 적힌 것이 같을 때만 뺌. 보내는 사이 다시 고쳤으면 남겨서 또 보냄
export function withoutSent(pending, sent) {
  const left = (now, done) => {
    const keys = new Set((done || []).map((x) => JSON.stringify(x)));
    return now?.filter((x) => !keys.has(JSON.stringify(x)));
  };
  const next = {
    ...pending,
    tasks: left(pending.tasks, sent.tasks),
    deletedTasks: left(pending.deletedTasks, sent.deletedTasks),
    historyAppends: left(pending.historyAppends, sent.historyAppends),
    memos: Object.fromEntries(Object.entries(pending.memos || {}).filter(([key, memo]) => sent.memos?.[key] !== memo))
  };
  if (sent.session && JSON.stringify(sent.session) === JSON.stringify(pending.session)) delete next.session;
  return next;
}

// --- Storage-backed API ---------------------------------------------------

// 기기 저장 공간이 꽉 차 적지 못했을 때만 쓰는 자리. 탭을 닫기 전까지 들고 있음
const held = new Map();

export function readPending(userId) {
  if (!userId) return {};
  return held.get(userId) || readJSON(storageKey(userId), {}) || {};
}

function persist(userId, pending) {
  // 빈 목록은 적지 않음. tasksPartial은 예전 버전이 남긴 표시
  const { tasksPartial, ...rest } = pending;
  const next = Object.fromEntries(Object.entries(rest).filter(([, v]) => v && (Array.isArray(v) ? v.length : Object.keys(v).length)));
  held.delete(userId);
  if (isEmpty(next)) removeKey(storageKey(userId));
  else if (!writeJSON(storageKey(userId), next)) held.set(userId, next);
}

export function queueTasks(userId, changed, removed) {
  if (changed.length || removed.length) persist(userId, mergeTasks(readPending(userId), changed, removed));
}

export function queueMemo(userId, item) {
  persist(userId, mergeMemo(readPending(userId), item));
}

export function settlePending(userId, sent) {
  persist(userId, withoutSent(readPending(userId), sent));
}

export function setPendingSnapshot(userId, entity, payload) {
  if (!userId) return;
  persist(userId, upsertSnapshot(readPending(userId), entity, payload));
}

export function addPendingHistoryAppend(userId, item) {
  if (!userId || !item) return;
  persist(userId, pushHistoryAppend(readPending(userId), item));
}

export function clearPendingEntity(userId, entity) {
  if (!userId) return;
  persist(userId, clearEntity(readPending(userId), entity));
}

export function hasPending(userId) {
  return !isEmpty(readPending(userId));
}
