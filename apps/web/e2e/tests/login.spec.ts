/** Login / logout. */
import { PASSWORD, USERNAME } from "../support/env";
import { expect, expectPageStyled, test } from "../support/fixtures";

const LOGGED_OUT = { storageState: { cookies: [], origins: [] } };

test.describe("Login", () => {
  test("login is required and a wrong password is rejected", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ ...LOGGED_OUT, baseURL });
    const page = await ctx.newPage();
    await page.goto("/");
    expect(page.url()).toContain("/login");
    await page.fill("#username", USERNAME);
    await page.fill("#password", "wrong");
    await page.click(".btn-login");
    await expect(page.getByText("Invalid username or password")).toBeVisible();
    await page.fill("#username", USERNAME);
    await page.fill("#password", PASSWORD);
    await page.click(".btn-login");
    await page.waitForURL(`${baseURL}/`);
    await ctx.close();
  });

  test("login page is styled before login", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ ...LOGGED_OUT, baseURL });
    const page = await ctx.newPage();
    await page.goto("/login");
    await page.waitForLoadState("networkidle");
    await expectPageStyled(page, "/login");
    await ctx.close();
  });

  test("logout returns to login", async ({ page }) => {
    await page.goto("/");
    await page.locator(".side-logout").click();
    await page.waitForURL("**/login");
    await page.goto("/");
    expect(page.url()).toContain("/login");
  });
});
