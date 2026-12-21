import { chromium } from 'playwright';
import { root } from './storage.js';

const PROFILE_DIR = root + '/.browser-profile';

// Profil persistant = ta session LinkedIn reste enregistrée entre deux lancements.
// On essaie d'abord ton vrai Google Chrome (moins détectable), sinon le Chromium de Playwright.
async function launch({ headless = false } = {}) {
  const opts = {
    headless,
    viewport: { width: 1366, height: 860 },
    locale: 'fr-FR',
    args: ['--disable-blink-features=AutomationControlled'],
  };
  try {
    return await chromium.launchPersistentContext(PROFILE_DIR, { ...opts, channel: 'chrome' });
  } catch (e) {
    if (!await Bun.file(chromium.executablePath()).exists() &&
        await Bun.file('/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary').exists()) {
      return chromium.launchPersistentContext(PROFILE_DIR, { ...opts, channel: 'chrome-canary' });
    }
    return chromium.launchPersistentContext(PROFILE_DIR, opts);
  }
}

export { launch, PROFILE_DIR };
