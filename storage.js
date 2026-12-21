'use strict';

const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(process.env.DATA_DIR || __dirname);
fs.mkdirSync(root, { recursive: true, mode: 0o700 });
const configPath = path.join(root, 'config.json');
const statePath = path.join(root, 'state.json');
const leadsPath = path.join(root, 'leads.csv');

function writeJson(file, data) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temp, file);
}

function loadConfig() {
  const file = fs.existsSync(configPath) ? configPath : path.join(__dirname, 'config.example.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function loadState() {
  const empty = { delivered: {}, invited: {}, checked: {}, replied: {}, daily: {}, messages: {} };
  if (!fs.existsSync(statePath)) return empty;
  // A damaged delivery ledger must never cause a fresh round of DMs.
  return { ...empty, ...JSON.parse(fs.readFileSync(statePath, 'utf8')) };
}

module.exports = { root, configPath, statePath, leadsPath, writeJson, loadConfig, loadState };
