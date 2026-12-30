"""Stops automated Chrome and Edge from locking your Windows account. For Playwright, Selenium and any other tool that starts them.

In a profile that is new to it, Chrome or Edge signs in to Windows once with an empty password, to learn whether the user has a password.
Windows counts a wrong password. Here the browser finds the answer in the profile and does not ask Windows."""
import ctypes, json, os, shutil, subprocess, sys, time
from ctypes import wintypes
from pathlib import Path
from urllib.parse import quote

MOST = 3  # new wrong sign-ins that a run may cause


def _answer():
    since_1601 = time.time_ns() // 1000 + 11644473600 * 10**6
    # "Not blank" is the strict answer: the browser still asks for the password before it shows a saved one.
    return {'os_password_blank': False, 'os_password_last_changed': str(since_1601)}


def local_state():
    """The answer for Selenium: options.add_experimental_option('localState', local_state())"""
    return {f'password_manager.{name}': value for name, value in _answer().items()}


def prepare_profile(folder):
    """Prepares a profile folder, new or not, and returns it. Does nothing outside of Windows."""
    if sys.platform != 'win32': return folder
    file = Path(folder, 'Local State')
    state = json.loads(file.read_text('utf-8')) if file.exists() else {}
    known = state.setdefault('password_manager', {})
    if known.get('os_password_last_changed'): return folder  # a browser has asked already
    known.update(_answer())
    file.parent.mkdir(parents=True, exist_ok=True)
    # The file can hold the key to the cookies of the profile, so no crash may leave half of it.
    new = file.with_name('Local State.new')
    new.write_text(json.dumps(state), 'utf-8')
    new.replace(file)
    return folder


def register():
    """Prepares each profile that Playwright's launch() makes. Call it before Playwright starts."""
    # Playwright's launch() makes the profile folder itself, in a Node.js process, and offers no hook. So the folder is prepared there, at
    # the moment it is made. Node.js reads this code from the variable; it needs no file.
    if sys.platform != 'win32': return
    state = json.dumps({'password_manager': _answer()})
    code = f"""import fs from 'node:fs';
const {{ mkdtemp }} = fs.promises;
fs.promises.mkdtemp = async (prefix, ...rest) => {{
  const folder = await mkdtemp(prefix, ...rest);
  if (/playwright_chromiumdev_profile-$/.test(prefix)) fs.writeFileSync(folder + '/Local State', {json.dumps(state)});
  return folder;
}};"""
    os.environ['NODE_OPTIONS'] = f"{os.environ.get('NODE_OPTIONS', '')} --import=data:text/javascript,{quote(code)}"


class _User(ctypes.Structure):  # USER_INFO_3, up to the count
    _fields_ = [('name', wintypes.LPWSTR), ('password', wintypes.LPWSTR), ('age', wintypes.DWORD), ('priv', wintypes.DWORD),
                ('home', wintypes.LPWSTR), ('comment', wintypes.LPWSTR), ('flags', wintypes.DWORD), ('script', wintypes.LPWSTR),
                ('auth', wintypes.DWORD), ('full_name', wintypes.LPWSTR), ('usr_comment', wintypes.LPWSTR), ('parms', wintypes.LPWSTR),
                ('workstations', wintypes.LPWSTR), ('last_logon', wintypes.DWORD), ('last_logoff', wintypes.DWORD),
                ('expires', wintypes.DWORD), ('max_storage', wintypes.DWORD), ('units', wintypes.DWORD), ('hours', ctypes.c_void_p),
                ('wrong', wintypes.DWORD)]


def wrong_sign_ins():
    """The wrong sign-ins that Windows has counted and the number that locks the account (0: never). Needs no admin rights. None when
    Windows gives no count, as for a domain account. Chrome asks the same way first, and makes no try either when it gets none."""
    if sys.platform != 'win32': return None
    api, user, limits = ctypes.windll.netapi32, ctypes.POINTER(_User)(), ctypes.POINTER(wintypes.DWORD)()
    if api.NetUserGetInfo(None, os.getlogin(), 3, ctypes.byref(user)): return None
    if api.NetUserModalsGet(None, 3, ctypes.byref(limits)): return None
    count = user.contents.wrong, limits[2]
    api.NetApiBufferFree(user); api.NetApiBufferFree(limits)
    return count


def run(args, count=wrong_sign_ins):
    """Runs the command, and ends it when wrong sign-ins come. Returns its exit code."""
    job, last, made = None, None, 0
    while True:
        counted = count()
        if counted:
            now, limit = counted
            if last is not None and now > last: made += now - last  # a good sign-in sets the count back to 0
            last = now
            if made >= MOST or limit and now >= limit / 2:
                print(f"chrome-lockout-fix: {'STOPPED' if job else 'not started'}. Windows has counted {now} wrong passwords for you"
                      f"{f' and locks your account at {limit}' if limit else ''}. "
                      f"{f'{made} came during this run, probably from a browser on a profile that is not prepared. ' if job else ''}"
                      'Lock Windows and sign in again to set the count back to 0.', file=sys.stderr)
                if job: subprocess.run(['taskkill', '/F', '/T', '/PID', str(job.pid)], capture_output=True)
                return 1
        if not job:
            if not counted and sys.platform == 'win32':
                print('chrome-lockout-fix: cannot count wrong sign-ins for this account, so nothing stops this run.', file=sys.stderr)
            job = subprocess.Popen([shutil.which(args[0]) or args[0], *args[1:]])
        try: return job.wait(1)
        except subprocess.TimeoutExpired: pass


if __name__ == '__main__':
    if len(sys.argv) < 2: sys.exit('Name the command to run, for example: python -m chrome_lockout_fix pytest')
    register()
    sys.exit(run(sys.argv[1:]))
