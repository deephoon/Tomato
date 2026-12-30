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
      // 가리키는 할 일이 없거나 같은 기록이 이미 있으면 거절함
      const task = row.task_id || row.active_task_id;
      if (task && !db.focus_tasks.some((t) => t.id === task)) return { error: { code: '23503', message: 'foreign key' } };
      if (table === 'focus_history' && db.focus_history.some((h) => h.completion_key === row.completion_key)) return { error: { code: '23505', message: 'duplicate' } };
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
      in: (k, list) => { filters.push((r) => list.includes(r[k])); return q; },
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

  const PHONE = '44444444-4444-4444-8444-444444444444';
  const pendingKey = `tomato_pending_${USER}`;
  const titles = () => db.focus_tasks.map((t) => t.title).sort();

  it('예전 버전이 남긴 목록으로 서버의 할 일을 지우지 않음', async () => {
    db.focus_tasks.push(row());
    localStorage.setItem(pendingKey, JSON.stringify({ tasks: [{ id: PHONE, title: '오프라인에서 적은 일', targetDate: '2026-04-20', status: 'open' }] }));
    await boot();
    await settle();
    expect(titles()).toEqual(['보고서', '오프라인에서 적은 일'].sort());

    localStorage.setItem(pendingKey, JSON.stringify({ tasks: [] }));
    await boot();
    await settle();
    expect(db.focus_tasks).toHaveLength(2);
  });

  it('옛 목록을 보던 기기에서 고쳐도 다른 기기의 할 일과 완료 표시는 그대로임', async () => {
    db.focus_tasks.push(row(), row({ id: USER, title: '회의', task_order: 1 }));
    const app = await boot();
    db.focus_tasks.push(row({ id: PHONE, title: '휴대폰에서 더함', task_order: 2 }));
    db.focus_tasks[1].status = 'done';
    app.appState.tasks[0].title = '보고서 고침';
    app.saveTasks();
    await settle();
    expect(titles()).toEqual(['보고서 고침', '회의', '휴대폰에서 더함'].sort());
    expect(db.focus_tasks[1].status).toBe('done');
  });

  it('지운 할 일은 서버에서도 지워지고, 되돌리면 다시 생김', async () => {
    db.focus_tasks.push(row(), row({ id: USER, title: '회의', task_order: 1 }));
    const app = await boot();
    const [task] = app.appState.tasks.splice(0, 1);
    app.saveTasks();
    await settle();
    expect(titles()).toEqual(['회의']);
    app.appState.tasks.unshift(task);
    app.saveTasks();
    await settle();
    expect(titles()).toEqual(['보고서', '회의']);
  });

  it('보내기 전에 탭을 닫아도 다음에 열 때 저장됨', async () => {
    const app = await boot();
    db.down = true;
    app.appState.tasks.push({ id: PHONE, title: '적고 바로 닫음', targetDate: '2026-04-20', status: 'open' });
    app.saveTasks();
    expect(JSON.parse(localStorage.getItem(pendingKey)).tasks).toHaveLength(1);
    db.down = false;
    await boot();
    await settle();
    expect(titles()).toEqual(['적고 바로 닫음']);
    expect(localStorage.getItem(pendingKey)).toBeNull();
  });

  it('지워진 할 일의 기록도 저장되고, 함께 밀려 있던 기록의 메모도 남음', async () => {
    const old = (key, taskId, title) => ({ id: `h_${key}`, taskId, title, focusMinutes: 25, breakMinutes: 5, plannedSeconds: 1500, actualSeconds: 1500, completedAt: Date.now(), date: '2026-04-20', completionType: 'completed', completionKey: key });
    db.focus_tasks.push(row());
    localStorage.setItem(pendingKey, JSON.stringify({ historyAppends: [old('k1', PHONE, '지운 일'), old('k2', TASK, '보고서')] }));
    const app = await boot();
    app.updateHistoryReflection('k2', '절반 씀');
    await settle();
    await settle();
    expect(db.focus_history.map((h) => [h.title, h.task_id, h.reflection])).toEqual([['지운 일', null, null], ['보고서', TASK, '절반 씀']]);
    expect(localStorage.getItem(pendingKey)).toBeNull();
  });

  it('연결이 끊긴 동안 적은 메모는 다시 연결되면 저장됨', async () => {
    db.focus_history.push({ id: PHONE, user_id: USER, title: '보고서', target_date: '2026-04-20', completed_at: '2026-04-20T01:00:00Z', completion_key: 'k', reflection: null });
    const app = await boot();
    db.down = true;
    expect(app.updateHistoryReflection('k', '연결 없이 적음')).toBe(true);
    await settle();
    expect(db.focus_history[0].reflection).toBeNull();
    db.down = false;
    window.dispatchEvent(new Event('online'));
    await settle();
    await settle();
    expect(db.focus_history[0].reflection).toBe('연결 없이 적음');
  });

  it('쉬고 있던 기기에서 날짜를 넘겨 보아도 다른 기기의 집중을 끊지 않음', async () => {
    db.focus_tasks.push(row());
    const app = await boot();
    const remote = { user_id: USER, mode: 'focus', is_running: true, active_task_id: TASK, title: '보고서', completion_key: `${TASK}_1_5400`, end_time: new Date(Date.now() + 5400000).toISOString(), started_at: new Date().toISOString(), paused_at: null, remaining_seconds: 5400, pause_count: 0, resumed_count: 0, updated_at: new Date(Date.now() + 1000).toISOString() };
    db.current_sessions = [{ ...remote }];
    app.appState.session.selectedDate = '2026-04-25';
    app.saveSession();
    vi.setSystemTime(new Date(2026, 3, 21, 9, 0));
    app.checkDayRollover();
    await settle();
    expect(db.current_sessions[0]).toMatchObject({ mode: 'focus', is_running: true });
  });

  it('하던 할 일이 지워져도 시작할 때의 제목과 시간으로 기록됨', async () => {
    db.focus_tasks.push(row({ focus_minutes: 90 }));
    const app = await boot();
    app.startFocus(app.appState.tasks[0]);
    await settle();
    db.focus_tasks = [];
    await app.loadCloudState();
    vi.setSystemTime(new Date(2026, 3, 20, 11, 0));
    app.completeFocus({ completionType: 'manual_complete' });
    await settle();
    expect(db.focus_history[0]).toMatchObject({ title: '보고서', planned_seconds: 5400, actual_seconds: 3600, task_id: null });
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
