const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('console', m => { if (m.type()==='error') errors.push(m.text()); });
  await page.goto('http://localhost:3000', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  // Sign in locally
  await page.fill('input[type="email"]', 'test@test.com');
  await page.fill('input[placeholder="Your name"]', 'Test User');
  await page.click('button:has-text("Start local session")');
  await page.waitForTimeout(2000);
  await page.screenshot({ path: 'screenshot-inbox.png', fullPage: true });
  console.log('Title:', await page.title());
  // Register tab
  const reg = page.locator('button, a, div').filter({ hasText: /Expense Register/i }).first();
  if (await reg.count() > 0) { await reg.click(); await page.waitForTimeout(1000); await page.screenshot({ path: 'screenshot-register.png', fullPage: true }); console.log('Register tab loaded'); }
  else { console.log('Register button not found'); }
  // Settings tab
  const set = page.locator('button, a, div').filter({ hasText: /^Settings$/i }).first();
  if (await set.count() > 0) { await set.click(); await page.waitForTimeout(1000); await page.screenshot({ path: 'screenshot-settings.png', fullPage: true }); console.log('Settings tab loaded'); }
  else { console.log('Settings button not found'); }
  console.log('Console errors:', errors.length === 0 ? 'None' : errors);
  await browser.close();
})();