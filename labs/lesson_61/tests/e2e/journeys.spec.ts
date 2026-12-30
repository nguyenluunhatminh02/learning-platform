/**
 * Playwright E2E journeys (Lab 3) — app tĩnh do Express serve.
 *
 * Locator: ưu tiên getByRole / getByTestId (không XPath tĩnh).
 * Trace: retain-on-failure (xem playwright.config.ts).
 *
 * Chạy: npx playwright test   (cần app đang chạy — xem verify.sh)
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000';

test.describe('journey: login → dashboard', () => {
  test('đăng nhập hợp lệ vào dashboard', async ({ page }) => {
    await page.goto(`${BASE}/`);
    await expect(page.getByTestId('login-page')).toBeVisible();

    await page.getByTestId('username-input').fill('ada');
    await page.getByTestId('password-input').fill('test');
    await page.getByTestId('login-submit').click();

    // TODO(Learner): assert đúng trang dashboard + welcome chứa "ada"
    // Gợi ý:
    //   await expect(page).toHaveURL(/dashboard\.html/);
    //   await expect(page.getByTestId('welcome')).toContainText('ada');
    expect(true).toBe(true); // TODO: replace with real asserts
  });

  test('sai mật khẩu → thấy lỗi', async ({ page }) => {
    await page.goto(`${BASE}/`);
    await page.getByTestId('username-input').fill('ada');
    await page.getByTestId('password-input').fill('wrong');
    await page.getByTestId('login-submit').click();

    // TODO(Learner): assert login-error visible
    expect(true).toBe(true); // TODO: replace
  });
});

test.describe('journey: cart', () => {
  test('thêm item → "1 item in cart"', async ({ page }) => {
    await page.goto(`${BASE}/cart.html`);
    await expect(page.getByTestId('cart-summary')).toHaveText('0 items in cart');

    await page.getByTestId('add-item').click();

    // TODO(Learner): assert summary đổi đúng text (Lab acceptance: "1 item in cart")
    // Gợi ý: await expect(page.getByTestId('cart-summary')).toHaveText('1 item in cart');
    expect(true).toBe(true); // TODO: replace
  });
});

/**
 * TODO(Learner, Lab 3):
 * 1. Bật retries + trace (đã cấu hình sẵn trong playwright.config.ts).
 * 2. Chủ động gây fail 1 lần → mở trace viewer: npx playwright show-trace
 * 3. Chạy 3 lần liên tiếp, không flaky.
 */
