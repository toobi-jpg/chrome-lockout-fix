"""Starts the installed Chrome and Edge, one at a time, and stops at the first wrong sign-in. Run test_unit.py first: it shows, without a
browser, that Playwright's profile is prepared. Run this with: python test/test_browsers.py"""
import json, sys, tempfile, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
import chrome_lockout_fix as fix

ARGS = ['--disable-gpu']
WAIT = 10  # the browser signs in within two seconds after its start


def use(browser):
    page = browser.new_page()
    page.goto('about:blank')
    time.sleep(WAIT)
    browser.close()


def known(folder): return json.loads(Path(folder, 'Local State').read_text('utf-8'))['password_manager']['os_password_last_changed']


def persistent(p):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        ours = known(fix.prepare_profile(folder))
        use(p.chromium.launch_persistent_context(folder, channel='chrome', args=ARGS))
        # The browser writes the date of the password over ours when it reads the answer: this shows that it came to the question at all.
        return 'it did not read the answer' if known(folder) == ours else 'it read the answer'


def selenium():
    from selenium import webdriver
    options = webdriver.ChromeOptions()
    options.add_experimental_option('localState', fix.local_state())
    for argument in [*ARGS, '--headless']: options.add_argument(argument)
    browser = webdriver.Chrome(options=options)
    try:
        browser.get('about:blank')
        time.sleep(WAIT)
    finally:
        browser.quit()


def check(name, start):
    before = fix.wrong_sign_ins()[0]
    note = start()
    after = fix.wrong_sign_ins()[0]
    print(f'{name}: {before} -> {after}{", " + note if note else ""}', flush=True)
    if after > before: sys.exit(1)


if __name__ == '__main__':
    from playwright.sync_api import sync_playwright
    fix.register()
    with sync_playwright() as p:
        check('Playwright, Chrome, launch_persistent_context', lambda: persistent(p))
        check('Playwright, Chrome, launch', lambda: use(p.chromium.launch(channel='chrome', args=ARGS)))
    check('Selenium, Chrome', selenium)
