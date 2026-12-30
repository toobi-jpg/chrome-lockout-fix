'use strict';
// Starts the installed Chrome and Edge, one at a time, and stops at the first wrong sign-in. "npm run test:browsers" runs the unit
// tests first: they show, without a browser, that each profile is prepared.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { setTimeout: wait } = require('timers/promises');
require('../register.js');
const { prepareProfile } = require('../index.js');
const { chromium } = require('@playwright/test');

const args = ['--disable-gpu'];
const edgeArgs = [...args, '--disable-features=msWindowTabManagerPublic']; // a page in headless Edge leaves GDI objects behind in Explorer
const WAIT = 10000; // the browser signs in within two seconds after its start

const wrong = () => {
  const { stdout } = spawnSync('powershell', ['-NoProfile', '-Command', '([ADSI]"WinNT://./$([Environment]::UserName),user").BadPasswordAttempts.Value'], { encoding: 'utf8' });
  if (!/^\d+\s*$/.test(stdout)) throw new Error('no count of the wrong sign-ins');
  return Number(stdout);
};
const known = folder => JSON.parse(fs.readFileSync(path.join(folder, 'Local State'), 'utf8')).password_manager.os_password_last_changed;

const use = async browser => {
  const page = await browser.newPage();
  await page.goto('about:blank');
  await wait(WAIT);
  await browser.close();
};

// The browser writes the date of the password over ours when it reads the answer: this shows that it came to the question at all.
const inFolder = async start => {
  const folder = prepareProfile(fs.mkdtempSync(path.join(os.tmpdir(), 'lockout-fix-test-')));
  const ours = known(folder);
  try {
    await start(folder);
    return known(folder) === ours ? 'it did not read the answer' : 'it read the answer';
  } finally {
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
};

(async () => {
  const { default: puppeteer } = await import('puppeteer-core');
  const cases = {
    'chrome.exe': () => inFolder(async folder => {
      const chrome = spawn(await puppeteer.executablePath('chrome'), [...args, '--headless', '--no-first-run', `--user-data-dir=${folder}`, 'about:blank'], { stdio: 'ignore' });
      await wait(WAIT + 5000); // it writes the file ten seconds after a change
      spawnSync('taskkill', ['/F', '/T', '/PID', chrome.pid]);
    }),
    'Playwright, Chrome, launchPersistentContext': () => inFolder(async folder => use(await chromium.launchPersistentContext(folder, { channel: 'chrome', args }))),
    'Playwright, Chrome, launch': async () => use(await chromium.launch({ channel: 'chrome', args })),
    'Playwright, Edge, launch': async () => use(await chromium.launch({ channel: 'msedge', args: edgeArgs })),
    'Playwright, Edge, launchPersistentContext': () => inFolder(async folder => use(await chromium.launchPersistentContext(folder, { channel: 'msedge', args: edgeArgs }))),
    'Puppeteer, Chrome, launch': async () => use(await puppeteer.launch({ channel: 'chrome', args })),
  };
  for (const [name, start] of Object.entries(cases)) {
    const before = wrong();
    const note = await start();
    const after = wrong();
    console.log(`${name}: ${before} -> ${after}${note ? `, ${note}` : ''}`);
    if (after > before) process.exit(1);
  }
})().catch(error => { console.error(error); process.exit(1); });
