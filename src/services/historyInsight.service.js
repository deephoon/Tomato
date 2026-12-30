import { getStreakDates } from './archiveQuery.service.js';

// ==========================================
// ARCHIVE INSIGHT SERVICE
// ==========================================

// 실제 집중한 초. 예전 기록에 값이 없으면 예정 시간을 씀
export const secondsOf = (h) => h.actualSeconds ?? (h.focusMinutes || 25) * 60;

export function getTotalFocusMinutes(history) {
  return Math.floor((history || []).reduce((sum, h) => sum + secondsOf(h), 0) / 60);
}

export function getTodaySessionCount(history, todayDate) {
  if (!history || history.length === 0) return 0;
  return history.filter(h => h.date === todayDate).length;
}

// 'YYYY-MM-DD'를 하루 단위 번호로 바꿈. 시간대와 서머타임의 영향을 받지 않음
const dayNumber = (date) => Math.round(Date.parse(date + 'T00:00:00Z') / 86400000);

// 오늘까지 n일 동안 날마다 몇 분 집중했는지. 오래된 날이 앞에 옴
export function getDailyMinutes(history, todayDate, days = 14) {
  const seconds = new Array(days).fill(0);
  (history || []).forEach(h => {
    const ago = dayNumber(todayDate) - dayNumber(h.date);
    if (ago >= 0 && ago < days) seconds[days - 1 - ago] += secondsOf(h);
  });
  return seconds.map(s => Math.floor(s / 60));
}

export function getLast7DaysFocusMinutes(history, todayDate) {
  return getTotalFocusMinutes((history || []).filter(h => {
    const ago = dayNumber(todayDate) - dayNumber(h.date);
    return ago >= 0 && ago < 7;
  }));
}

// 집중한 날의 수. 하루를 쉬어도 줄지 않음
export const getReturnCount = (history) => new Set((history || []).map(h => h.date)).size;

// 월요일부터 오늘까지의 기록
export function getThisWeek(history, todayDate) {
  const today = dayNumber(todayDate);
  // 1970-01-01은 목요일이라 3을 더하면 월요일이 0이 됨
  const monday = today - ((today + 3) % 7);
  return (history || []).filter(h => dayNumber(h.date) >= monday && dayNumber(h.date) <= today);
}

// 이번 주에 집중한 날의 수
export const getActiveDaysThisWeek = (history, todayDate) => getReturnCount(getThisWeek(history, todayDate));

export function getAverageSessionMinutes(history) {
  if (!history || history.length === 0) return 0;
  const totalMinutes = getTotalFocusMinutes(history);
  return Math.round(totalMinutes / history.length);
}

export function getBestFocusDay(history) {
  if (!history || history.length === 0) return null;
  
  const minutesByDate = history.reduce((acc, h) => {
    acc[h.date] = (acc[h.date] || 0) + (h.actualSeconds ? Math.floor(h.actualSeconds / 60) : h.focusMinutes);
    return acc;
  }, {});
  
  let bestDay = null;
  let maxMinutes = 0;
  
  Object.keys(minutesByDate).forEach(date => {
    if (minutesByDate[date] > maxMinutes) {
      maxMinutes = minutesByDate[date];
      bestDay = date;
    }
  });
  
  return { date: bestDay, minutes: maxMinutes };
}

export function getReflectionStats(history) {
  const stats = { easy: 0, normal: 0, hard: 0, null: 0, total: history ? history.length : 0 };
  if (!history || history.length === 0) return stats;
  
  history.forEach(h => {
    if (h.reflection === 'easy') stats.easy++;
    else if (h.reflection === 'normal') stats.normal++;
    else if (h.reflection === 'hard') stats.hard++;
    else stats.null++;
  });
  
  return stats;
}

export function getLeastInterruptedSession(history) {
  if (!history || history.length === 0) return null;
  
  let leastInterrupted = null;
  let minPauses = Infinity;
  
  history.forEach(h => {
    const pauses = h.pauseCount || 0;
    if (pauses < minPauses) {
      minPauses = pauses;
      leastInterrupted = h;
    }
  });
  
  return leastInterrupted;
}

export function getLongestFocusSession(history) {
  if (!history || history.length === 0) return null;
  
  let longest = null;
  let maxSeconds = 0;
  
  history.forEach(h => {
    const seconds = h.actualSeconds || (h.focusMinutes * 60);
    if (seconds > maxSeconds) {
      maxSeconds = seconds;
      longest = h;
    }
  });
  
  return longest;
}

// 이어진 날의 수. 날짜 계산은 archiveQuery 한 곳에서만 함
export const getCurrentStreak = (history, todayDate) => getStreakDates(history, todayDate).size;

export function getRecentSessions(history, limit = 5) {
  if (!history || history.length === 0) return [];
  // Sort by completedAt descending
  const sorted = [...history].sort((a, b) => b.completedAt - a.completedAt);
  return sorted.slice(0, limit);
}
