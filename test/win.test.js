'use strict';
const test = require('node:test');
const assert = require('node:assert');

test('Windows: the hidden launcher and the certificate fingerprint', () => {
  const os = require('os');
  const fs = require('fs');
  const path = require('path');
  const W = require('../src/win');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoo-win-'));
  const was = process.env.SHOO_HOME;
  process.env.SHOO_HOME = dir;
  try {
    const f = W.launcher('Chrome with shoo', 'C:\\Users\\me\\.shoo\\node\\node.exe', 'C:\\Users\\me\\.shoo\\app\\bin\\shoo.js', ['browser', 'chrome']);
    const vbs = fs.readFileSync(f, 'utf8');
    assert.match(vbs, /Run """C:\\Users\\me\\\.shoo\\node\\node\.exe"" ""C:\\Users\\me\\\.shoo\\app\\bin\\shoo\.js"" ""browser"" ""chrome""", 0, False/);
    const CA = require('../src/ca');
    const a = CA.loadAuthority(dir);
    assert.strictEqual(W.sha1Of(a.file), String(a.fingerprint).toLowerCase().replace(/[^0-9a-f]/g, ''));
  } finally { if (was === undefined) delete process.env.SHOO_HOME; else process.env.SHOO_HOME = was; }
});
