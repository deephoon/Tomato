import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 가짜 Supabase. 001_init_tomato.sql에서 비워 둘 수 없는 칸과 자료형만 검사함
const USER = '11111111-1111-4111-8111-111111111111';
const TASK = '22222222-2222-4222-8222-222222222222';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const settle = () => new Promise((r) => setTimeout(r, 5));

function fakeSupabase() {
  const db = { focus_tasks: [], focus_history: [], current_sessions: [], user_preferences: [], session_commands: [], down: false };
  const run = (table, op, body, filters) => {
    if (db.down) return { data: null, error: { message: 'Failed to fetch' } };
    const hit = (row) => filters.every((f) => f(row));
    if (op === 'select') return { data: db[table].filter(hit), error: null };
    if (op === 'delete') { db[table] = db[table].filter((r) => !hit(r)); return { error: null }; }
    if (op === 'update') { db[table].filter(hit).forEach((r) => Object.assign(r, body)); return { error: null }; }
    for (const row of [].concat(body)) {
      if (table === 'focus_history' && !row.target_date) return { error: { code: '23502', message: 'target_date' } };
      if (table === 'current_sessions' && !Number.isInteger(row.remaining_seconds)) return { error: { code: '22P02', message: 'integer' } };
      const old = db[table].find((r) => (row.id ? r.id === row.id : table !== 'focus_history' && r.user_id === row.user_id));
      if (old) Object.assign(old, row);
      else db[table].push({ id: crypto.randomUUID(), ...row });
    }
    return { error: null };
  };
  const query = (table, op, body) => {
    const filters = [];
    const q = {
      select: () => q,
      order: () => q,
      eq: (k, v) => {
        if (k === 'id' && !UUID.test(v)) filters.push(() => { throw new Error('uuid'); });
        filters.push((r) => r[k] === v);
        return q;
      },
      not: (k, _in, list) => { filters.push((r) => !list.includes(r[k])); return q; },
      maybeSingle: () => q.then((r) => ({ ...r, data: r.data?.[0] ?? null })),
      then: (ok, no) => Promise.resolve().then(() => run(table, op, body, filters)).then(ok, no)
    };
    return q;
  };
  db.client = {
    from: (table) => ({
      select: () => query(table, 'select'),
      insert: (body) => query(table, 'insert', body),
      upsert: (body) => query(table, 'insert', body),
      update: (body) => query(table, 'update', body),
      delete: () => query(table, 'delete')
    })
  };
  return db;
}

describe('저장과 불러오기', () => {
  let db;
  let user;
  const boot = async () => {
    vi.resetModules();
    const state = await import('../state.js');
    const timer = await import('../timer.js');
    await settle();
    return { ...state, ...timer };
  };
  const row = (patch) => ({ id: TASK, user_id: USER, title: '보고서', focus_minutes: 25, break_minutes: 5, status: 'open', target_date: '2026-04-20', task_order: 0, source: 'manual', ...patch });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 3, 20, 10, 0) });
    localStorage.clear();
    db = fakeSupabase();
    user = { id: USER, email: 'tester@example.com' };
    vi.doMock('../supabase/client.js', () => ({ supabase: db.client, getCurrentUser: async () => user }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('../supabase/client.js');
  });

  it('집중을 끝내면 서버에 기록이 남고 다시 열어도 같은 날짜로 보임', async () => {
    db.focus_tasks.push(row());
    let app = await boot();
    app.startFocus(app.appState.tasks[0]);
    vi.setSystemTime(new Date(2026, 3, 20, 10, 25));
    app.completeFocus();
    app.updateHistoryReflection(app.appState.history[0].id, '초안을 끝냄');
    await settle();

    expect(db.focus_history).toHaveLength(1);
    expect(db.focus_history[0]).toMatchObject({ target_date: '2026-04-20', actual_seconds: 1500, reflection: '초안을 끝냄' });

    localStorage.clear();
    app = await boot();
    expect(app.appState.history[0]).toMatchObject({ date: '2026-04-20', title: '보고서', reflection: '초안을 끝냄' });
  });

  it('멈춘 상태도 서버에 저장되고, 끝난 뒤에는 시각이 비워짐', async () => {
    db.focus_tasks.push(row());
    const app = await boot();
    app.startFocus(app.appState.tasks[0]);
    vi.setSystemTime(Date.now() + 1234);
    app.pauseSession();
    await settle();
    expect(db.current_sessions[0]).toMatchObject({ is_running: false, remaining_seconds: 1499 });
    expect(db.current_sessions[0].paused_at).toBeTruthy();

    app.resetSession();
    await settle();
    expect(db.current_sessions[0]).toMatchObject({ mode: 'idle', paused_at: null, end_time: null, started_at: null });
  });

  it('멈춘 동안은 집중한 시간에 넣지 않고, 일찍 끝낸 할 일은 열어 둠', async () => {
    db.focus_tasks.push(row());
    const app = await boot();
    app.startFocus(app.appState.tasks[0]);
    vi.setSystemTime(new Date(2026, 3, 20, 10, 10));
    app.pauseSession();
    vi.setSystemTime(new Date(2026, 3, 20, 11, 0));
    app.completeFocus({ completionType: 'manual_complete' });
    expect(app.appState.history[0].actualSeconds).toBe(600);
    expect(app.appState.tasks[0].status).toBe('open');
    expect(app.appState.session.pomodoroCount).toBe(0);
  });

  it('자정을 넘긴 집중은 끝난 날의 기록이 됨', async () => {
    db.focus_tasks.push(row());
    vi.setSystemTime(new Date(2026, 3, 20, 23, 50));
    const app = await boot();
    app.startFocus(app.appState.tasks[0]);
    vi.setSystemTime(new Date(2026, 3, 21, 0, 15));
    app.completeFocus();
    expect(app.appState.history[0].date).toBe('2026-04-21');
  });

  it('날이 바뀌어도 앞으로 할 일은 그대로 열려 있음', async () => {
    db.focus_tasks.push(row({ target_date: '2026-04-19' }), row({ id: USER, title: '모레 할 일', target_date: '2026-04-22', task_order: 1 }));
    localStorage.setItem(`tomato_user_${USER}_session`, JSON.stringify({ todayDate: '2026-04-19' }));
    const app = await boot();
    expect(app.appState.tasks.map((t) => t.status)).toEqual(['missed', 'open']);
  });

  it('불러오지 못한 채 할 일을 더해도 서버의 할 일을 지우지 않음', async () => {
    db.focus_tasks.push(row());
    db.down = true;
    const app = await boot();
    app.appState.tasks.push({ id: '33333333-3333-4333-8333-333333333333', title: '오프라인에서 더함', targetDate: '2026-04-20', status: 'open' });
    app.saveTasks();
    await settle();

    db.down = false;
    window.dispatchEvent(new Event('online'));
    await settle();
    await settle();
    expect(db.focus_tasks.map((t) => t.title).sort()).toEqual(['보고서', '오프라인에서 더함'].sort());
  });

  it('로그인하지 않아도 기기에 저장되고, 로그인하면 계정으로 한 번만 옮겨짐', async () => {
    user = null;
    let app = await boot();
    const task = { id: TASK, title: '손님이 만든 일', focusMinutes: 25, breakMinutes: 5, targetDate: '2026-04-20', status: 'open' };
    app.appState.tasks.push(task);
    app.saveTasks();
    app.startFocus(task);
    vi.setSystemTime(new Date(2026, 3, 20, 10, 25));
    app.completeFocus();
    app.resetSession();
    app = await boot();
    expect(app.appState.tasks).toHaveLength(1);
    expect(app.appState.history).toHaveLength(1);
    expect(db.focus_history).toHaveLength(0);

    user = { id: USER, email: 'tester@example.com' };
    db.focus_tasks.push(row({ id: '33333333-3333-4333-8333-333333333333', title: '계정에 있던 일' }));
    app = await boot();
    await settle();
    expect(db.focus_tasks.map((t) => t.title)).toEqual(['계정에 있던 일', '손님이 만든 일']);
    expect(db.focus_history).toHaveLength(1);

    app = await boot();
    await settle();
    expect(db.focus_history).toHaveLength(1);
    expect(app.appState.tasks).toHaveLength(2);
  });
});
