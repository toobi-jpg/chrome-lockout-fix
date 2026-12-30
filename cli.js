#!/usr/bin/env node
'use strict';
const { spawn, spawnSync } = require('child_process');
const readline = require('readline');

const MOST = 3; // new wrong sign-ins that a run may cause

// Prints the wrong sign-ins that Windows has counted and the number that locks the account, each second. Needs no admin rights.
const COUNT = `$ErrorActionPreference = 'Stop'
while ($true) {
  $user = [ADSI]"WinNT://./$([Environment]::UserName),user"
  [Console]::WriteLine("$($user.BadPasswordAttempts.Value) $($user.MaxBadPasswordsAllowed.Value)")
  Start-Sleep 1
}`;
const count = () => spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', COUNT], { stdio: ['ignore', 'pipe', 'ignore'] });

// npm's commands are .cmd files, which only start in a shell. The shell reads the line again, so an argument with a space or a
// special character needs its quotes back.
const inShell = args => args.map(a => (/^[\w@:./\\=,+-]+$/.test(a) ? a : `"${a.replaceAll('"', '\\"')}"`)).join(' ');

const say = text => console.error(`chrome-lockout-fix: ${text}`);

// Runs the command with register.js in every Node process, and ends it when wrong sign-ins come. Resolves to the exit code.
function run(args, counter = process.platform === 'win32' && count()) {
  return new Promise(resolve => {
    let job, last, made = 0, stopped = false;
    const start = () => {
      const NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --require ${JSON.stringify(require.resolve('./register.js'))}`;
      const options = { stdio: 'inherit', env: { ...process.env, NODE_OPTIONS } };
      job = process.platform === 'win32' ? spawn(inShell(args), { ...options, shell: true }) : spawn(args[0], args.slice(1), options);
      job.on('close', code => {
        if (counter) counter.kill();
        resolve(stopped ? 1 : code ?? 1);
      });
    };
    if (!counter) return start();

    readline.createInterface({ input: counter.stdout }).on('line', line => {
      if (stopped) return;
      const [now, limit] = line.split(' ').map(Number);
      if (now > last) made += now - last; // a good sign-in sets the count back to 0
      last = now;
      if (made < MOST && !(limit && now >= limit / 2)) return job || start();
      stopped = true;
      say(`${job ? 'STOPPED' : 'not started'}. Windows has counted ${now} wrong passwords for you${limit ? ` and locks your account at ${limit}` : ''}. ` +
        `${job ? `${made} came during this run, probably from a browser on a profile that is not prepared. ` : ''}Lock Windows and sign in again to set the count back to 0.`);
      if (job) return spawnSync('taskkill', ['/F', '/T', '/PID', job.pid], { stdio: 'ignore' });
      counter.kill();
      resolve(1);
    });
    // Windows gives no count for a domain account. Chrome asks the same way first, and makes no try either when it gets none.
    counter.on('close', () => {
      if (stopped || (job && job.exitCode !== null)) return;
      say('cannot count wrong sign-ins for this account, so nothing stops this run.');
      job || start();
    });
  });
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (!args.length) {
    say('name the command to run, for example: npx chrome-lockout-fix playwright test');
    process.exit(1);
  }
  run(args).then(code => process.exit(code));
}

module.exports = run;
