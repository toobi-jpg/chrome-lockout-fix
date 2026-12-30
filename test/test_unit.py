"""Starts no browser, so it can cause no wrong sign-in. Run it with: python -m unittest discover test"""
import json, os, subprocess, sys, tempfile, time, unittest
from pathlib import Path
from unittest import mock
from urllib.parse import quote

import chrome_lockout_fix as fix

# Runs in Playwright's Node.js process, after the code of register(): writes down what each new profile holds
SPY = """import fs from 'node:fs';
const { mkdtemp } = fs.promises;
fs.promises.mkdtemp = async (...args) => {
  const folder = await mkdtemp(...args);
  if (fs.existsSync(folder + '/Local State')) fs.copyFileSync(folder + '/Local State', process.env.SPY_FILE);
  return folder;
};"""


@unittest.skipUnless(sys.platform == 'win32', 'the fault is only in Windows')
class Unit(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def is_prepared(self, file):
        known = json.loads(file.read_text('utf-8'))['password_manager']
        self.assertIs(known['os_password_blank'], False)
        self.assertIsInstance(known['os_password_last_changed'], str)  # the browser ignores a number here
        self.assertAlmostEqual(int(known['os_password_last_changed']) / 1e6 - 11644473600, time.time(), delta=60)

    def test_new_profile(self):
        folder = self.root / 'new' / 'profile'
        self.assertEqual(fix.prepare_profile(folder), folder)
        self.is_prepared(folder / 'Local State')
        self.assertEqual(os.listdir(folder), ['Local State'])

    def test_used_profile_keeps_what_it_has(self):
        file = self.root / 'Local State'
        file.write_text('{"os_crypt":{"encrypted_key":"abc"},"password_manager":{"other":1}}')
        fix.prepare_profile(str(self.root))
        self.is_prepared(file)
        state = json.loads(file.read_text('utf-8'))
        self.assertEqual((state['os_crypt'], state['password_manager']['other']), ({'encrypted_key': 'abc'}, 1))

        answered = '{"password_manager":{"os_password_blank":true,"os_password_last_changed":"5"}}'
        file.write_text(answered)
        fix.prepare_profile(self.root)
        self.assertEqual(file.read_text(), answered)

    def test_playwright_finds_the_answer_in_the_profile_that_it_makes(self):
        from playwright.sync_api import Error, sync_playwright
        file = self.root / 'seen'
        with mock.patch.dict(os.environ, SPY_FILE=str(file)):
            fix.register()
            os.environ['NODE_OPTIONS'] += f' --import=data:text/javascript,{quote(SPY)}'
            # Python stands in for the browser. It does not know the browser's arguments and ends at once.
            with sync_playwright() as p, self.assertRaises(Error):
                p.chromium.launch(executable_path=sys.executable)
        self.is_prepared(file)

    def test_run(self):
        self.assertEqual(fix.run([sys.executable, '-c', 'exit(7)'], lambda: (0, 10)), 7)
        counts = iter([(1, 0), (2, 0), (3, 0), (0, 0), (1, 0)])  # a good sign-in sets the count back to 0
        begin = time.time()
        self.assertEqual(fix.run([sys.executable, '-c', 'import time; time.sleep(60)'], lambda: next(counts)), 1)
        self.assertLess(time.time() - begin, 30)

    def test_no_run_starts_half_way_to_the_lock(self):
        file = self.root / 'started'
        self.assertEqual(fix.run([sys.executable, '-c', f'open({str(file)!r}, "w")'], lambda: (2, 3)), 1)
        self.assertFalse(file.exists())

    def test_the_real_count_is_there_without_admin_rights(self):
        wrong, limit = fix.wrong_sign_ins()
        self.assertGreaterEqual(wrong, 0)
        self.assertIn(f' {limit}' if limit else 'Never', subprocess.run(['net', 'accounts'], capture_output=True, text=True).stdout)
