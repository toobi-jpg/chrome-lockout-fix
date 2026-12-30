'use strict';
const fs = require('fs');
const path = require('path');

// In a profile that is new to it, Chrome or Edge signs in to Windows once with an empty password, to learn whether the user has a
// password. Windows counts a wrong password. Here the browser finds the answer in the profile and does not ask Windows.
function prepareProfile(folder) {
  if (process.platform !== 'win32') return folder;
  const file = path.join(folder, 'Local State');
  const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const known = (state.password_manager ??= {});
  if (known.os_password_last_changed) return folder; // a browser has asked already
  known.os_password_blank = false; // the strict answer: the browser still asks for the password before it shows a saved one
  known.os_password_last_changed = `${Date.now() + 11644473600000}000`; // now, in microseconds since 1601
  fs.mkdirSync(folder, { recursive: true });
  // The file can hold the key to the cookies of the profile, so no crash may leave half of it.
  fs.writeFileSync(`${file}.new`, JSON.stringify(state));
  fs.renameSync(`${file}.new`, file);
  return folder;
}

module.exports = { prepareProfile };
