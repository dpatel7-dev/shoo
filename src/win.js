'use strict';
// shoo on Windows: the same "in your browser" way as on a Mac, with Windows' own tools.
// Nothing here needs an administrator:
//   - Chrome, Edge or Brave is opened with one setting (shoo's PAC file), like on a Mac
//   - the YouTube-only certificate goes in YOUR certificate store (Windows shows its own "Yes/No" box)
//   - the background helper starts when you sign in, from your Startup folder (a tiny hidden launcher)
//   - "shoo" and "Chrome with shoo" go in your Start menu
// Like on a Mac, shoo checks first: if this computer already sends web traffic through a proxy or a
// filter (a school's or a parent's), or the browser's network settings are set by an organization,
// shoo doesn't go around it.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const home = () => process.env.SHOO_HOME || path.join(os.homedir(), '.shoo');
const appData = () => process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const startup = () => path.join(appData(), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const menu = () => path.join(appData(), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'shoo');
const LABEL = 'shoo';

function run(cmd, args, timeout = 15000) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout, windowsHide: true });
  return { ok: r.status === 0, out: String(r.stdout || ''), err: String(r.stderr || '') };
}
const ps = (script, timeout) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], timeout);
const regValues = (key) => {
  const r = run('reg', ['query', key]);
  const out = {};
  if (!r.ok) return out;
  for (const m of r.out.matchAll(/^\s+(\S[^\r\n]*?)\s{4}(REG_\w+)\s{4}(.*)$/gm)) out[m[1].trim()] = m[3].trim();
  return out;
};

// ── before turning on ───────────────────────────────────────────────────────────

/** Is web traffic already going through a proxy or filter? Is this computer run by an organization? */
function checkMac(ourPac) {
  const inet = regValues('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings');
  const where = [];
  if (/0x1$/.test(inet.ProxyEnable || '') && inet.ProxyServer) where.push('a proxy: ' + inet.ProxyServer);
  if (inet.AutoConfigURL && inet.AutoConfigURL !== ourPac) where.push('an automatic proxy: ' + inet.AutoConfigURL);
  const pol = regValues('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\CurrentVersion\\Internet Settings');
  if (Object.keys(pol).length) where.push('proxy settings set by an organization');
  let managed = false, why = '';
  if (process.env.USERDNSDOMAIN) { managed = true; why = 'it\'s joined to ' + process.env.USERDNSDOMAIN; }
  const enroll = run('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Enrollments', '/s', '/v', 'ProviderID']);
  if (/MS DM Server|ProviderID\s+REG_SZ\s+\S/i.test(enroll.out)) { managed = true; why = why || 'it\'s enrolled in device management'; }
  return { mac: true, managed, managedWhy: why, proxy: where.length > 0, proxyWhere: where };
}

const POLICY_KEYS = { 'com.google.Chrome': 'Google\\Chrome', 'com.microsoft.Edge': 'Microsoft\\Edge', 'com.brave.Browser': 'BraveSoftware\\Brave' };
/** Does an organization set this browser's network (proxy) settings? Then shoo stays out. */
function browserProxyPolicy(bundle) {
  const key = POLICY_KEYS[bundle];
  if (!key) return false;
  for (const hive of ['HKLM', 'HKCU']) {
    const v = regValues(`${hive}\\SOFTWARE\\Policies\\${key}`);
    if (Object.keys(v).some((k) => /^Proxy/i.test(k))) return true;
  }
  return false;
}

// ── the YouTube-only certificate, in your own certificate store ─────────────────

function sha1Of(pemFile) {
  const pem = fs.readFileSync(pemFile, 'utf8');
  const b64 = (/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/.exec(pem) || [])[1] || '';
  return crypto.createHash('sha1').update(Buffer.from(b64.replace(/\s+/g, ''), 'base64')).digest('hex');
}
/** Does Windows trust it (for you)? */
function trustWorks(leafFile, caFile) {
  return run('certutil', ['-user', '-store', 'Root', sha1Of(caFile)]).ok;
}
/** Trust it for you only. Windows shows its own box to say yes. */
function trustAsUser(caFile) {
  run('certutil', ['-user', '-addstore', 'Root', caFile], 120000);
  return trustWorks(null, caFile);
}
function untrustAsUser(caFile, sha1) {
  run('certutil', ['-user', '-delstore', 'Root', sha1 || sha1Of(caFile)], 120000);
}

// ── Start menu: "shoo" and "<browser> with shoo" ────────────────────────────────

const q = (s) => String(s).replace(/'/g, "''");
/** A hidden launcher (no black window) for node + shoo + its arguments. */
function launcher(name, node, script, args) {
  const dir = path.join(home(), 'launch');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, name.replace(/[^\w -]/g, '') + '.vbs');
  const cmd = [node, script, ...args].map((a) => '""' + String(a).replace(/"/g, '') + '""').join(' ');
  fs.writeFileSync(f, `' shoo: starts "${name}" without a window\r\nCreateObject("WScript.Shell").Run "${cmd}", 0, False\r\n`);
  return f;
}
function makeApp({ name, args, node, script }) {
  const vbs = launcher(name, node, script, args);
  fs.mkdirSync(menu(), { recursive: true });
  const lnk = path.join(menu(), name + '.lnk');
  const icon = /with shoo$/.test(name) ? browserIcon(name) : path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'shell32.dll') + ',43';
  ps(`$s = (New-Object -ComObject WScript.Shell).CreateShortcut('${q(lnk)}'); $s.TargetPath = "$env:SystemRoot\\System32\\wscript.exe"; $s.Arguments = '"${q(vbs)}"'; $s.IconLocation = '${q(icon)}'; $s.Description = '${q(name)}'; $s.Save()`);
  return lnk;
}
function browserIcon(name) {
  const B = require('./browsers');
  const b = B.LIST.find((x) => name.startsWith(x.short));
  const exe = b && B.appPath(b);
  return exe ? exe + ',0' : '';
}
function removeApp(name) {
  fs.rmSync(path.join(menu(), name + '.lnk'), { force: true });
  try { if (!fs.readdirSync(menu()).length) fs.rmdirSync(menu()); } catch { /* not there */ }
}
const appsDir = () => menu();

function dialog(message, buttons) {
  // a real Windows "Yes / No" box, for when shoo was opened from the Start menu (no terminal to ask in)
  const r = ps(`Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('${q(message)}', 'shoo', 'YesNo', 'Question')`, 600000);
  return /Yes/.test(r.out) ? buttons[buttons.length - 1] : buttons[0];
}

// ── the background helper, from the Startup folder ──────────────────────────────

const pidFile = () => path.join(home(), 'helper.pid');
function startAgent(node, script, logFile) {
  stop();
  fs.mkdirSync(startup(), { recursive: true });
  // signing in starts it from now on
  const vbs = launcher('shoo helper', node, script, ['serve']);
  fs.copyFileSync(vbs, path.join(startup(), 'shoo.vbs'));
  // and now
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const fd = fs.openSync(logFile, 'a');
  const child = spawn(node, [script, 'serve'], { detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
  child.on('error', () => {});
  fs.writeFileSync(pidFile(), String(child.pid));
  child.unref();
  fs.closeSync(fd);
  agent = { node, script, logFile };
}
let agent = null;
function stop() {
  let pid = 0;
  try { pid = Number(fs.readFileSync(pidFile(), 'utf8')); } catch { /* none */ }
  if (pid) { try { process.kill(pid); } catch { /* gone */ } }
  fs.rmSync(pidFile(), { force: true });
}
function restartAgent() {
  const APP = path.join(__dirname, '..');
  const a = agent || { node: process.execPath, script: path.join(APP, 'bin', 'shoo.js'), logFile: path.join(home(), 'shoo.log') };
  startAgent(a.node, a.script, a.logFile);
}
function stopAgent() {
  stop();
  fs.rmSync(path.join(startup(), 'shoo.vbs'), { force: true });
}

// The whole-computer way needs an administrator, which shoo doesn't ask for on Windows.
function adminScript() { throw new Error('On Windows, shoo works in your browser (no administrator needed).'); }
function asAdmin() { return { ok: false, message: 'On Windows, shoo works in your browser (no administrator needed).' }; }
function flushDns() { run('ipconfig', ['/flushdns']); }

module.exports = { checkMac, browserProxyPolicy, trustWorks, trustAsUser, untrustAsUser, makeApp, removeApp, appsDir, dialog, startAgent, restartAgent, stopAgent, adminScript, asAdmin, flushDns, sha1Of, launcher, LABEL };
