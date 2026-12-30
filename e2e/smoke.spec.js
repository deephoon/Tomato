import { expect, test } from '@playwright/test';

/**
 * 로그인 없이 돌릴 수 있는 시험.
 *
 * Tomato는 로그인하지 않아도 바로 집중을 시작할 수 있고 기록은 기기에 남는다.
 * 그래서 핵심 흐름(적기 → 집중 → 끝내기 → 기록)을 Supabase 시크릿 없이(=CI에서) 확인한다.
 */

const start = async (page, text) => {
  await page.locator('#quick-title').fill(text);
  await page.locator('#btn-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'focus');
};

test.describe('로그인 없이 쓰기', () => {
  test('오류 없이 열리고 바로 적을 수 있다', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.goto('/');
    await expect(page.locator('#quick-title')).toBeVisible();
    await expect(page.locator('#auth-dialog')).toBeHidden();
    // 3D(WebGL) 콘솔 경고는 헤드리스에서 정상이지만, uncaught JS 예외는 0이어야 한다.
    expect(pageErrors, `uncaught errors:\n${pageErrors.join('\n')}`).toEqual([]);
  });

  test('한 줄로 시작해 휴식까지 가고 기록과 메모가 남는다', async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    await start(page, '보고서 초안 45분');
    await expect(page.locator('#stage-title')).toHaveText('보고서 초안');
    await expect(page.locator('#time-left')).toHaveText(/^4[45]:/);

    await page.clock.fastForward('45:02');
    await expect(page.locator('body')).toHaveAttribute('data-view', 'break');
    await page.locator('#stage-memo-input').fill('목차까지 정리함');
    await page.locator('#stage-memo-input').press('Enter');
    await page.locator('#btn-finish').click();
    await expect(page.locator('body')).toHaveAttribute('data-view', 'home');

    await page.reload();
    await page.locator('#tab-archive').click();
    await expect(page.locator('.record')).toHaveCount(1);
    await expect(page.locator('.record')).toContainText('목차까지 정리함');
  });

  test('집중 중에 새로고침해도 시계가 이어서 간다', async ({ page }) => {
    await page.goto('/');
    await start(page, '코드 리뷰 25분');
    await page.reload();
    const clock = page.locator('#time-left');
    await expect(clock).toBeVisible();
    const before = await clock.textContent();
    await expect(clock).not.toHaveText(before, { timeout: 4000 });
  });

  test('멈추고 이어서 할 수 있고, 1분이 안 되면 기록하지 않는다', async ({ page }) => {
    await page.goto('/');
    await start(page, '잘못 누른 시작 25분');
    const pause = page.locator('#btn-pause');
    const running = await pause.textContent();
    await pause.click();
    await expect(pause).not.toHaveText(running);
    await pause.click();
    await expect(pause).toHaveText(running);
    await page.locator('#btn-finish').click();
    await expect(page.locator('body')).toHaveAttribute('data-view', 'home');
    await page.locator('#tab-archive').click();
    await expect(page.locator('.record')).toHaveCount(0);
  });

  test('할 일을 지우고 되돌릴 수 있다', async ({ page }) => {
    await page.goto('/');
    await page.locator('#quick-title').fill('면접 질문 정리 60분');
    await page.locator('#btn-second').click();
    const row = page.locator('#today-list .task');
    await expect(row).toHaveCount(1);
    await row.locator('.task-main').click();
    await page.locator('#btn-delete').click();
    await expect(row).toHaveCount(0);
    await page.locator('#toast-act').click();
    await expect(row).toHaveCount(1);
  });

  test('언어를 바꾸면 문구가 바뀐다', async ({ page }) => {
    await page.goto('/');
    const tab = page.locator('#tab-home');
    const before = await tab.textContent();
    await page.locator('#btn-lang-toggle').click();
    await expect(tab).not.toHaveText(before);
  });

  test('오프라인이 되면 저장 상태를 알린다', async ({ page, context }) => {
    await page.goto('/');
    const status = page.locator('#sync-status');
    await expect(status).toBeHidden();
    await context.setOffline(true);
    await expect(status).toBeVisible();
    await context.setOffline(false);
    await expect(status).toBeHidden();
  });
});

test.describe('로그인 창', () => {
  test('짧은 비밀번호는 서버에 보내지 않고 막는다', async ({ page }) => {
    await page.goto('/');
    await page.locator('#btn-account').click();
    await page.locator('#auth-email').fill('tester@example.com');
    await page.locator('#auth-password').fill('short');
    await page.locator('#btn-auth-submit').click();
    await expect(page.locator('#auth-message')).toHaveClass(/error/);
    await expect(page.locator('#auth-dialog')).toBeVisible();
  });

  test('가입으로 바꾸면 표시 이름 칸이 나타난다', async ({ page }) => {
    await page.goto('/');
    await page.locator('#btn-account').click();
    await expect(page.locator('#auth-display-field')).toBeHidden();
    await page.locator('#btn-auth-switch').click();
    await expect(page.locator('#auth-display-field')).toBeVisible();
  });
});

test.describe('휴대폰 크기', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('어느 화면도 가로로 넘치지 않는다', async ({ page }) => {
    await page.goto('/');
    for (const tab of ['home', 'calendar', 'archive']) {
      await page.locator(`#tab-${tab}`).click();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      // 1px 정도의 서브픽셀 오차는 허용.
      expect(overflow, tab).toBeLessThanOrEqual(1);
    }
  });
});
