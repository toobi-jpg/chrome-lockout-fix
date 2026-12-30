'use strict';
const fs = require('fs');
const { syncBuiltinESMExports } = require('module');
const { prepareProfile } = require('./index.js');

// Playwright's launch() and Puppeteer's launch() make the profile folder themselves and offer no hook. So the folder is prepared
// at the moment they make it.
const { mkdtemp } = fs.promises;
fs.promises.mkdtemp = async (prefix, ...rest) => {
  const folder = await mkdtemp(prefix, ...rest);
  return /(playwright_chromiumdev|puppeteer_dev_chrome)_profile-$/.test(prefix) ? prepareProfile(folder) : folder;
};
syncBuiltinESMExports(); // for Puppeteer, which imports mkdtemp by name
