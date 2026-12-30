# chrome-lockout-fix

When Chrome or Edge starts on a new profile, it signs in to Windows once with an empty password, and after too many of these wrong
passwords Windows locks your account. This affects you if Playwright, Puppeteer, Selenium or an AI agent starts Chrome or Edge 153 or
newer on a Windows PC that is not in a company domain, and your account has a password. To stop it, install this package with
`npm i -D chrome-lockout-fix` or `pip install chrome-lockout-fix`, and put its name in front of your test command.

```
npx chrome-lockout-fix playwright test
python -m chrome_lockout_fix pytest
```

Selenium, and code that names its own profile folder, need [one line in the code](#use-it) instead. While the account is locked, Windows
refuses the right password too.

**This package is temporary.** The fault is in Chromium: [541310282](https://issues.chromium.org/issues/541310282). A
[fix](https://chromium-review.googlesource.com/c/chromium/src/+/9021548) is in review (30 December 2026). When your browsers have it, remove
this package.

## Is this your problem?

Read the number of wrong passwords that Windows has counted for you. You need no admin rights. Run this in PowerShell before and after
your tests:

```powershell
([ADSI]"WinNT://./$env:USERNAME,user").BadPasswordAttempts.Value
```

The number goes up by one for each new profile. It goes back to 0 when you sign in, for example after Win+L. How many wrong passwords
lock an account, and for how long, is different on each PC. `net accounts` shows the numbers of yours.

An administrator can also look in the Security log. Event 4625 names `chrome.exe` or `msedge.exe` as the caller. Event 4740 is the lock.

## Use it

### In front of a command

`npx chrome-lockout-fix <command>` and `python -m chrome_lockout_fix <command>` do two things:

1. They prepare each new profile that Playwright's `launch()` makes in that command. The npm package does the same for Puppeteer. They do
   not prepare the profiles of Selenium or your own profile folders: see below.
2. They count wrong sign-ins each second, and end the command after three new ones. They also end it, or do not start it, when Windows is
   half way to the lock. The limit comes from your PC.

The second part protects you from a browser that something else starts on an unprepared profile. It cannot help when many of them start in
the same second.

### In your code: Playwright and Puppeteer

Import this once, before the browser starts. For Playwright Test, put it in `playwright.config.ts`:

```js
import 'chrome-lockout-fix/register';
```

In Python, call `register()` before Playwright starts, for example in `conftest.py`:

```python
import chrome_lockout_fix
chrome_lockout_fix.register()
```

Then use `launch()` as before.

An AI agent or another tool can start Playwright or Puppeteer in Node.js where you cannot change the code. Set this variable for the tool,
with your own path. It works in each Node.js process that the tool starts:

```
NODE_OPTIONS=--require C:/path/to/node_modules/chrome-lockout-fix/register.js
```

### In your code: your own profile folder

`prepareProfile` makes the folder if it is not there, prepares it, and returns it:

```js
import { prepareProfile } from 'chrome-lockout-fix';

await chromium.launchPersistentContext(prepareProfile(folder), { channel: 'chrome' });   // Playwright
await puppeteer.launch({ channel: 'chrome', userDataDir: prepareProfile(folder) });      // Puppeteer
spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [`--user-data-dir=${prepareProfile(folder)}`]);
```

```python
from chrome_lockout_fix import prepare_profile

p.chromium.launch_persistent_context(prepare_profile(folder), channel='chrome')
```

### In your code: Selenium for Python

```python
from chrome_lockout_fix import local_state

options = webdriver.ChromeOptions()
options.add_experimental_option('localState', local_state())
driver = webdriver.Chrome(options=options)
```

## How it works

Chrome wants to know whether the Windows password is empty. It tries to sign in with an empty one
([source](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/browser/password_manager/password_manager_util_win.cc)),
and writes the answer in the file `Local State` in the profile. A new profile has no answer, so each new profile tries again.

This package writes the answer first: "the password is not empty". That is the strict answer. The browser still asks for your Windows
password before it shows saved ones. The package changes no Windows setting, and it leaves a profile that already has an answer alone.

### Why not `--disable-features`?

There is a second way: `--disable-features=AutofillAiWalletPrivatePasses,AutofillAmbientAutofill`. It switches off the two features that
ask at the start. [Two people measured](https://github.com/microsoft/playwright/issues/43036) that it works in Chrome. The answer in the
profile is the only way that this package uses, for four reasons:

- A browser reads only the last `--disable-features`. Playwright puts your arguments after its own, so yours would replace its whole list.
- It works in Edge too. We found no measurement of the two features in Edge.
- It helps with every part of the browser that asks, not only with these two features.
- Your tests see the same features as before.

Use the two features when a tool takes browser arguments but gives you no way to its profile. If the tool has its own
`--disable-features`, add them to that list.

## Measurements

Without a fix, from public reports:

| Report | Browser | Wrong sign-ins for each new profile |
|---|---|---|
| [Playwright's bot](https://github.com/microsoft/playwright/issues/43036) | Chromium 153 and 156, with a window | 1 |
| [Windows Sandbox](https://github.com/microsoft/playwright/issues/43036) | Chrome 159, headless | 1 |
| [Claude Code 114083](https://github.com/anthropics/claude-code/issues/114083) | Chrome, headless | 1 |
| [Edge 5794](https://github.com/MicrosoftEdge/WebView2Feedback/issues/5794) | Edge 156, headless | 1 |

With this package, on Windows 11 on 30 December 2026. Each browser ran for at least 8 seconds:

| Started with | Browser | Wrong sign-ins |
|---|---|---|
| Playwright 1.66.1, `launch` and `launchPersistentContext` | Chrome 159, headless | 0 |
| Playwright 1.66.1, `launch` and `launchPersistentContext` | Edge 159, headless | 0 |
| Playwright Test 1.66.1, with the command and with the import | Chrome 159, headless | 0 |
| Playwright for Python 1.66.1, `launch` and `launch_persistent_context` | Chrome 159, headless | 0 |
| Puppeteer 26.3.0, `launch` | Chrome 159, headless | 0 |
| Selenium 4.55.0 for Python | Chrome 159, headless | 0 |
| `chrome.exe` with `--user-data-dir` | Chrome 159, headless | 0 |

We did not measure browsers with a window, or Selenium with Edge.

## Limits

- `register` knows the profile folders of Playwright and Puppeteer by their names. A new version of these tools can change the names. The
  unit tests show this without a browser.
- When you change your Windows password, each old profile asks once more. If you copy a template profile for each run, make a new template
  after the change.
- WebView2 is not covered. Microsoft [fixed it](https://github.com/MicrosoftEdge/WebView2Feedback/issues/5722) in version 156.
- Playwright's default headless browser, `chromium-headless-shell`, does not have the fault.
- Outside of Windows, the package does nothing.

## Tests

```
npm test                              # starts no browser
python -m unittest discover test      # starts no browser, needs playwright
npm run test:browsers                 # starts Chrome and Edge, and stops at the first wrong sign-in
python test/test_browsers.py          # the same for Python, needs playwright and selenium
```

Never start an unprepared browser to compare. Each one is a wrong password for your account.

## License

MIT
