import { expect, test } from '@playwright/test';

/**
 * 로그인이 필요한 플로우(=auth tier). 기록이 계정에 저장되고 다시 읽히는지 본다.
 *
 * **확인 완료된** Supabase 테스트 계정이 있어야 한다. 자격 증명이 없으면 전체를 skip한다(=CI 기본).
 *
 * 로컬 실행:
 *   E2E_EMAIL=you@example.com E2E_PASSWORD='...' npm run test:e2e
 *
 * 주의: 전용 테스트 계정을 쓸 것. 이 테스트는 실제 작업/세션을 계정에 만든다.
 */
const EMAIL = process.env.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;

test.describe('logged-in core flow', () => {
  test.skip(!EMAIL || !PASSWORD, 'E2E_EMAIL / E2E_PASSWORD 미설정 — auth tier 건너뜀');

  test('집중 기록이 계정에 저장되어 새로고침 뒤에도 남는다', async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    await page.locator('#btn-account').click();
    await page.locator('#auth-email').fill(EMAIL);
    await page.locator('#auth-password').fill(PASSWORD);
    await page.locator('#btn-auth-submit').click();
    await expect(page.locator('#auth-dialog')).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('#auth-user-badge')).toBeVisible();

    const title = `E2E ${Date.now()}`;
    await page.locator('#quick-title').fill(title);
    await page.locator('#btn-start').click();
    await expect(page.locator('body')).toHaveAttribute('data-view', 'focus');
    await page.clock.fastForward('25:02');
    await expect(page.locator('body')).toHaveAttribute('data-view', 'break');
    await page.locator('#btn-finish').click();

    await page.reload();
    await page.locator('#tab-archive').click();
    await expect(page.locator('.record', { hasText: title })).toBeVisible({ timeout: 15_000 });
  });
});
