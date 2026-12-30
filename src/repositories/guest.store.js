import { readJSON, writeJSON, removeKey } from '../utils/safeStorage.js';

// 로그인하지 않은 사람의 할 일과 기록. 이 기기의 localStorage에만 둠
// 세션과 설정은 원래 있던 기기 저장(session · preference repository)을 그대로 씀
export const GUEST_ID = 'guest';
const KEY = 'tomato_guest';

export const isGuest = (userId) => userId === GUEST_ID;
export const guestUser = () => ({ id: GUEST_ID, isGuest: true });

export function readGuest() {
  const { tasks, history } = readJSON(KEY, {});
  return { tasks: Array.isArray(tasks) ? tasks : [], history: Array.isArray(history) ? history : [] };
}

export const writeGuest = (patch) => writeJSON(KEY, { ...readGuest(), ...patch });
export const clearGuest = () => removeKey(KEY);
