'use strict';
// Starts no browser, so it can cause no wrong sign-in.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { syncBuiltinESMExports } = require('module');
const { prepareProfile } = require('../index.js');
require('../register.js');
const run = require('../cli.js');

const options = { skip: process.platform !== 'win32' && 'the fault is only in Windows' };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lockout-fix-test-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const read = folder => JSON.parse(fs.readFileSync(path.join(folder, 'Local State'), 'utf8'));
const isPrepared = state => {
  assert.strictEqual(state.password_manager.os_password_blank, false);
  assert.strictEqual(typeof state.password_manager.os_password_last_changed, 'string'); // the browser ignores a number here
  const age = Date.now() - (Number(state.password_manager.os_password_last_changed) / 1000 - 11644473600000);
  assert.ok(age >= -1 && age < 60000, `${age} ms old`);
};

test('a new profile gets the answer', options, () => {
  const folder = path.join(root, 'new', 'profile');
  assert.strictEqual(prepareProfile(folder), folder);
  isPrepared(read(folder));
  assert.deepStrictEqual(fs.readdirSync(folder), ['Local State']);
});

test('a used profile keeps what it has', options, () => {
  const folder = path.join(root, 'used');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'Local State'), '{"os_crypt":{"encrypted_key":"abc"},"password_manager":{"other":1}}');
  const state = read(prepareProfile(folder));
  isPrepared(state);
  assert.strictEqual(state.os_crypt.encrypted_key, 'abc');
  assert.strictEqual(state.password_manager.other, 1);

  const answered = '{"password_manager":{"os_password_blank":true,"os_password_last_changed":"5"}}';
  fs.writeFileSync(path.join(folder, 'Local State'), answered);
  prepareProfile(folder);
  assert.strictEqual(fs.readFileSync(path.join(folder, 'Local State'), 'utf8'), answered);
});

test('Playwright and Puppeteer find the answer in the profiles that they make', options, async () => {
  const made = [];
  const { mkdtemp } = fs.promises;
  fs.promises.mkdtemp = async (...args) => {
    const folder = await mkdtemp(...args);
    if (fs.existsSync(path.join(folder, 'Local State'))) made.push(read(folder));
    return folder;
  };
  syncBuiltinESMExports();
  try {
    // Node.js stands in for the browser. It does not know the browser's arguments and ends at once.
    const noBrowser = { executablePath: process.execPath, headless: true };
    await assert.rejects(require('@playwright/test').chromium.launch(noBrowser));
    assert.strictEqual(made.length, 1, 'Playwright');
    const { default: puppeteer } = await import('puppeteer-core');
    await assert.rejects(puppeteer.launch(noBrowser));
    assert.strictEqual(made.length, 2, 'Puppeteer');
    made.forEach(isPrepared);
  } finally {
    fs.promises.mkdtemp = mkdtemp;
    syncBuiltinESMExports();
  }
});

// Stands in for Windows: one count each 100 ms
const counts = list => spawn(process.execPath, ['-e',
  `const list = ${JSON.stringify(list)}; setInterval(() => list.length > 1 ? console.log(list.shift()) : console.log(list[0]), 100)`],
{ stdio: ['ignore', 'pipe', 'ignore'] });
const node = code => [process.execPath, '-e', code];

test('a run without wrong sign-ins ends with its own exit code, and its Node processes are prepared', options, async () => {
  const code = 'process.exit(process.env.NODE_OPTIONS.includes("register.js") && require("fs").promises.mkdtemp.length === 1 ? 7 : 8)';
  assert.strictEqual(await run(node(code), counts(['0 10'])), 7);
});

test('three new wrong sign-ins end the run, also after the count went back to 0', options, async () => {
  const begin = Date.now();
  assert.strictEqual(await run(node('setTimeout(() => {}, 60000)'), counts(['1 0', '2 0', '3 0', '0 0', '1 0'])), 1);
  assert.ok(Date.now() - begin < 30000);
});

test('no run starts when Windows is half way to the lock', options, async () => {
  const file = path.join(root, 'started');
  assert.strictEqual(await run(node(`require('fs').writeFileSync(${JSON.stringify(file)}, '')`), counts(['2 3'])), 1);
  assert.ok(!fs.existsSync(file));
});

test('the real count is there without admin rights, and the command line works', options, () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'cli.js'), 'node', '-e', 'console.log("a b" + 1)'], { encoding: 'utf8' });
  assert.strictEqual(result.stdout.trim(), 'a b1');
  assert.strictEqual(result.stderr, '');
});
