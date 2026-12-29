const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();

  const consoleErrors = [];
  const consoleWarnings = [];
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
    if (msg.type() === 'warning') consoleWarnings.push(msg.text());
  });

  const networkErrors = [];
  page.on('requestfailed', req => {
    networkErrors.push(`${req.method()} ${req.url()} - ${req.failure().errorText}`);
  });

  console.log('=== Loading app ===');
  await page.goto('http://localhost:3000', { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(2000);

  const title = await page.title();
  console.log('Page title:', title);

  // Check for sign-in screen
  const bodyText = await page.textContent('body');
  console.log('Body text preview:', bodyText.substring(0, 300));

  // Try to find sign-in form
  const emailInput = page.locator('input[type="email"], input[placeholder*="email" i], input[name*="email" i]').first();
  const nameInput = page.locator('input[placeholder*="name" i], input[name*="name" i]').first();
  const signInBtn = page.locator('button').filter({ hasText: /sign in|login|submit/i }).first();

  if (await emailInput.count() > 0) {
    console.log('Sign-in form found. Filling in...');
    await emailInput.fill('test@example.com');
    if (await nameInput.count() > 0) {
      await nameInput.fill('Test User');
    }
    if (await signInBtn.count() > 0) {
      await signInBtn.click();
      await page.waitForTimeout(2000);
      console.log('Signed in');
    }
  } else {
    console.log('No sign-in form found, proceeding...');
  }

  await page.screenshot({ path: '/workspace/chats/57000854cd5b1a2ca7152b11/screenshot-inbox.png', fullPage: true });
  console.log('Screenshot: inbox');

  // List all clickable elements
  const buttons = await page.$$eval('button', els => els.map(e => e.textContent.trim()).filter(t => t.length > 0));
  console.log('Buttons on page:', buttons);

  const navItems = await page.$$eval('button, a, [role="tab"], [role="button"]', els => els.map(e => e.textContent.trim()).filter(t => t.length > 0 && t.length < 30));
  console.log('Nav items:', navItems.slice(0, 20));

  // Try clicking tabs
  const tabs = ['Inbox', 'Register', 'Settings'];
  for (const tab of tabs) {
    const tabBtn = page.locator('button, a, div[role="tab"], [role="button"]').filter({ hasText: new RegExp(tab, 'i') }).first();
    if (await tabBtn.count() > 0) {
      console.log(`\n=== Clicking ${tab} tab ===`);
      await tabBtn.click();
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `/workspace/chats/57000854cd5b1a2ca7152b11/screenshot-${tab.toLowerCase()}.png`, fullPage: true });
      console.log(`Screenshot: ${tab.toLowerCase()}`);
      
      // Check for any new errors after click
      const newBody = await page.textContent('body');
      console.log(`${tab} body preview:`, newBody.substring(0, 200));
    } else {
      console.log(`${tab} tab not found`);
    }
  }

  console.log('\n=== Console Errors ===');
  if (consoleErrors.length === 0) console.log('None');
  else consoleErrors.forEach(e => console.log('ERROR:', e));

  console.log('\n=== Console Warnings ===');
  if (consoleWarnings.length === 0) console.log('None');
  else consoleWarnings.forEach(w => console.log('WARN:', w));

  console.log('\n=== Network Errors ===');
  if (networkErrors.length === 0) console.log('None');
  else networkErrors.forEach(e => console.log('NETERR:', e));

  await browser.close();
  console.log('\n=== Done ===');
})();