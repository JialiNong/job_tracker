/**
 * Once per run: start the fake OpenAI server and log in, saving the session
 * cookie for every test (Playwright `storageState`).
 */
import { chromium, type FullConfig } from "@playwright/test";
import { authStatePath, baseUrl, browserChannel, PASSWORD, USERNAME } from "./env";
import { startFakeOpenAi } from "./fake-openai";
import { Store } from "./store";

export default async function globalSetup(_config: FullConfig) {
  const base = baseUrl();

  const port = Number(process.env.E2E_OPENAI_PORT || 0);
  const fakeAi = port ? await startFakeOpenAi(port) : null;

  // Login needs the e2e user only, but seed first so a half-reset DB from an
  // aborted run cannot make the first page load fail.
  const store = new Store();
  try {
    await store.seed();
  } finally {
    await store.close();
  }

  const browser = await chromium.launch({ channel: browserChannel(), headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`${base}/login`);
    await page.fill("#username", USERNAME);
    await page.fill("#password", PASSWORD);
    await page.click(".btn-login");
    await page.waitForURL(`${base}/`);
    await page.context().storageState({ path: authStatePath() });
  } finally {
    await browser.close();
  }

  return async () => {
    await new Promise<void>((done) => (fakeAi ? fakeAi.close(() => done()) : done()));
  };
}
