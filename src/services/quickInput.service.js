// ==========================================
// 한 줄 입력 읽기
// "내일 오후 3시 회의 준비 45분"에서 날짜 · 시각 · 집중 시간을 떼어 내고 나머지를 제목으로 씀
// 앞이나 끝에 붙은 말만 떼어 냄. "5분 발표 준비"처럼 제목에 든 숫자를 잘못 읽지 않기 위함
// ==========================================
import { getTodayStr } from '../utils/dateTime.js';

export const MIN_FOCUS = 1;
export const MAX_FOCUS = 180;
export const clampFocus = (n, fallback = 25) => Math.max(MIN_FOCUS, Math.min(MAX_FOCUS, Math.round(Number(n)) || fallback));

const pad = (n) => String(n).padStart(2, '0');
const WEEK = '일월화수목금토';
const WEEK_EN = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function addDays(now, n) {
  return getTodayStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
}

// 이미 지난 월일이면 내년으로 봄. 2월 30일처럼 없는 날짜는 읽지 않음
function monthDay(now, m, d) {
  const today = getTodayStr(now);
  let date = new Date(now.getFullYear(), m - 1, d);
  if (date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  if (getTodayStr(date) < today) date = new Date(now.getFullYear() + 1, m - 1, d);
  return getTodayStr(date);
}

function clock(half, h, m = 0) {
  // 밤 12시는 오늘 끝인지 내일 처음인지 알 수 없어 읽지 않음
  if (h > 24 || m > 59 || (half === '밤' && h === 12)) return null;
  if (/오후|저녁|밤|pm/i.test(half || '') && h < 12) h += 12;
  else if (/오전|아침|새벽|am/i.test(half || '') && h === 12) h = 0;
  // 오전 · 오후가 없는 1~6시는 낮으로 봄
  else if (!half && h >= 1 && h <= 6) h += 12;
  return h > 23 ? null : `${pad(h)}:${pad(m)}`;
}

// [어떤 값인지, 모양, 값을 만드는 방법, 끝에서만 읽는지]
const RULES = [
  ['date', /(오늘|내일|모레)/, (now, m) => addDays(now, { 오늘: 0, 내일: 1, 모레: 2 }[m[1]])],
  ['date', /(today|tomorrow)/, (now, m) => addDays(now, m[1].toLowerCase() === 'today' ? 0 : 1)],
  ['date', /(다음\s?주\s*)?([일월화수목금토])요일/, (now, m) => {
    const to = WEEK.indexOf(m[2]);
    // 다음 주는 월요일부터 셈
    if (m[1]) return addDays(now, 7 - ((now.getDay() + 6) % 7) + ((to + 6) % 7));
    return addDays(now, (to - now.getDay() + 7) % 7);
  }],
  ['date', /(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)day/, (now, m) => addDays(now, (WEEK_EN.indexOf(m[1].slice(0, 3).toLowerCase()) - now.getDay() + 7) % 7)],
  ['date', /(\d{1,2})월\s*(\d{1,2})일/, (now, m) => monthDay(now, +m[1], +m[2])],
  // 「3시 세끼」 「12시 방향」 「9시 뉴스」는 시각이 아니라 이름임
  ['time', /(오전|오후|아침|저녁|밤|새벽)?\s*(\d{1,2})시(?!간|\s*(?:세끼|방향|뉴스))(?:\s*(?:(\d{1,2})분|(반)))?/, (now, m) => clock(m[1], +m[2], m[4] ? 30 : +(m[3] || 0))],
  // 끝에 적은 1~6시는 「요한복음 3:16」이나 「2:10」 같은 길이일 수 있어 날짜와 함께 적었을 때만 읽음
  ['time', /([01]?\d|2[0-3]):([0-5]\d)/, (now, m, { out, tail }) => (tail && +m[1] < 7 && !out.date ? null : clock(null, +m[1], +m[2]))],
  ['time', /(?:at\s+)?(\d{1,2})(?::([0-5]\d))?\s*(am|pm)/, (now, m) => clock(m[3], +m[1], +(m[2] || 0))],
  ['focusMinutes', /(\d)시간(?:\s*(?:(\d{1,2})분|(반)))?(?:간|만|동안)?/, (now, m) => clampFocus(m[1] * 60 + (m[3] ? 30 : +(m[2] || 0))), true],
  ['focusMinutes', /(\d{1,3})\s*(?:분(?:간|만|동안)?|min(?:ute)?s?)/, (now, m) => (+m[1] ? clampFocus(m[1]) : null), true],
  // m은 거리일 수 있음. 한글과 함께 적은 「수영 100m」와 90이 넘는 값은 읽지 않음
  ['focusMinutes', /(\d{1,2})m/, (now, m, { raw }) => (+m[1] && +m[1] <= 90 && !/[가-힣]/.test(raw) ? +m[1] : null), true]
];

// 돌려주는 값: { title, focusMinutes?, date?, time? }. 읽지 못한 것은 담기지 않음
export function parseQuickInput(text, now = new Date()) {
  const raw = String(text || '').trim().replace(/\s+/g, ' ');
  const out = {};
  let rest = raw;
  for (let again = true; again;) {
    again = false;
    for (const [key, shape, read, endOnly] of RULES) {
      if (out[key] !== undefined) continue;
      const tail = rest.match(new RegExp(`(?:^|\\s)${shape.source}(?:에)?$`, 'i'));
      const head = !tail && !endOnly && rest.match(new RegExp(`^${shape.source}(?:에)?(?=\\s|$)`, 'i'));
      const hit = tail || head;
      const value = hit && read(now, hit, { out, tail, raw });
      if (!value) continue;
      out[key] = value;
      rest = (tail ? rest.slice(0, hit.index) : rest.slice(hit[0].length)).trim();
      again = true;
    }
  }
  // 날짜나 시각만 적었으면 그 말을 제목으로 둠
  return rest ? { ...out, title: rest } : { title: raw };
}
