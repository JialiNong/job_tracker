/** Every page loads styled, without uncaught JavaScript errors (checked by the page fixture). */
import { TIMEOUT_ID, UNMATCHED_ID } from "../support/env";
import { expectPageStyled, test } from "../support/fixtures";

const PAGES: [path: string, marker: string][] = [
  ["/", "#jobGrid .card"],
  ["/unmatched", `#card-${UNMATCHED_ID}`],
  ["/timeouts", `.card[data-id='${TIMEOUT_ID}']`],
  ["/manual-apply", "#urlBox"],
];

test.describe("Pages", () => {
  test("all pages load styled without JS errors", async ({ page }) => {
    for (const [path, marker] of PAGES) {
      await test.step(path, async () => {
        await page.goto(path);
        await page.locator(marker).first().waitFor({ state: "attached" });
        await page.waitForLoadState("networkidle");
        await expectPageStyled(page, path);
      });
    }
  });
});
