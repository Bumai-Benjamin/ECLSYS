// Minimal Chrome DevTools Protocol driver: launches Chrome, opens isolated
// browser contexts (separate cookie jars = separate sessions), injects an
// EIP-1193 provider that forwards to Ganache (stands in for MetaMask), and
// saves viewport screenshots at the size used by the thesis run (872x589).
var WS = require('C:/Users/user/Desktop/ECLSYS/node_modules/ws');
var http = require('http');
var fs = require('fs');
var cp = require('child_process');

var CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
var PORT = 9333;
var W = 1090, H = 736, S = 0.8;

function getJson(url) {
  return new Promise(function (res, rej) {
    http.get(url, function (r) { var d = ''; r.on('data', function (c) { d += c; }); r.on('end', function () { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function Conn(url) {
  var self = this;
  this.id = 0; this.cb = {}; this.handlers = [];
  this.ready = new Promise(function (res) {
    self.ws = new WS(url, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
    self.ws.on('open', res);
    self.ws.on('message', function (m) {
      var msg = JSON.parse(m);
      if (msg.id && self.cb[msg.id]) { var c = self.cb[msg.id]; delete self.cb[msg.id]; msg.error ? c.rej(new Error(JSON.stringify(msg.error))) : c.res(msg.result); }
      else if (msg.method) self.handlers.forEach(function (h) { h(msg); });
    });
  });
}
Conn.prototype.send = function (method, params, sessionId) {
  var self = this; var id = ++this.id;
  var o = { id: id, method: method, params: params || {} };
  if (sessionId) o.sessionId = sessionId;
  return new Promise(function (res, rej) { self.cb[id] = { res: res, rej: rej }; self.ws.send(JSON.stringify(o)); });
};

async function launch() {
  var dir = 'C:/Users/user/AppData/Local/Temp/claude/s/263889293535/scratchpad/chrome-profile';
  var proc = cp.spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + dir,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--window-size=' + W + ',' + H, 'about:blank'],
  { stdio: 'ignore', detached: false });
  var v;
  for (var i = 0; i < 40; i++) { try { v = await getJson('http://127.0.0.1:' + PORT + '/json/version'); break; } catch (e) { await sleep(500); } }
  var c = new Conn(v.webSocketDebuggerUrl);
  await c.ready;
  return { conn: c, proc: proc };
}

var SHIM = function (wallet) {
  return '(' + function (WALLET) {
    var RPC = 'http://127.0.0.1:7545';
    var n = 0;
    window.ethereum = {
      isShim: true,
      request: async function (a) {
        var m = a.method;
        if (m === 'eth_accounts' || m === 'eth_requestAccounts') return WALLET ? [WALLET] : [];
        if (m === 'eth_chainId') return '0x539';
        if (m === 'net_version') return '5777';
        if (m === 'wallet_switchEthereumChain' || m === 'wallet_addEthereumChain') return null;
        var r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: m, params: a.params || [] }) });
        var j = await r.json();
        if (j.error) { var e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; }
        return j.result;
      },
      on: function () {}, removeListener: function () {}
    };
    window.ethereum.sendAsync = function (payload, cb) {
      if (Array.isArray(payload)) {
        Promise.all(payload.map(function (q) { return window.ethereum.request(q).then(function (r) { return { id: q.id, jsonrpc: '2.0', result: r }; }); }))
          .then(function (rs) { cb(null, rs); }, function (e) { cb(e); });
        return;
      }
      window.ethereum.request(payload).then(function (r) { cb(null, { id: payload.id, jsonrpc: '2.0', result: r }); },
        function (e) { cb(null, { id: payload.id, jsonrpc: '2.0', error: { code: e.code || -32000, message: e.message, data: e.data } }); });
    };
    window.ethereum.send = window.ethereum.sendAsync;
  }.toString() + ')(' + JSON.stringify(wallet ? wallet.toLowerCase() : null) + ');';
};

// A page in its own browser context (own cookies + localStorage)
async function newPage(browser, wallet) {
  var c = browser.conn;
  var ctx = await c.send('Target.createBrowserContext', { disposeOnDetach: false });
  var t = await c.send('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId });
  var s = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  var sid = s.sessionId;
  var p = { c: c, sid: sid, ctx: ctx.browserContextId, targetId: t.targetId };
  p.send = function (m, a) { return c.send(m, a, sid); };
  await p.send('Page.enable');
  await p.send('Page.setBypassCSP', { enabled: true });
  await p.send('Runtime.enable');
  await p.send('Network.enable');
  await p.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: SHIM(wallet) });
  p.dialogs = [];
  c.handlers.push(function (msg) {
    if (msg.sessionId !== sid) return;
    if (msg.method === 'Page.javascriptDialogOpening') {
      p.dialogs.push(msg.params.message);
      p.send('Page.handleJavaScriptDialog', { accept: true });
    }
    if (msg.method === 'Runtime.consoleAPICalled' && process.env.CDP_DEBUG) console.log('[console]', msg.params.args.map(function (a) { return a.value; }).join(' '));
    if (msg.method === 'Runtime.exceptionThrown' && process.env.CDP_DEBUG) console.log('[exception]', JSON.stringify(msg.params.exceptionDetails).slice(0, 300));
  });
  p.loaded = function (timeout) {
    return new Promise(function (res) {
      var done = false;
      var h = function (msg) { if (msg.sessionId === sid && msg.method === 'Page.loadEventFired' && !done) { done = true; c.handlers.splice(c.handlers.indexOf(h), 1); res(true); } };
      c.handlers.push(h);
      setTimeout(function () { if (!done) { done = true; c.handlers.splice(c.handlers.indexOf(h), 1); res(false); } }, timeout || 20000);
    });
  };
  p.goto = async function (url) { var l = p.loaded(); await p.send('Page.navigate', { url: url }); await l; await sleep(800); };
  p.eval = async function (expr) {
    var r = await p.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };
  // submit something that navigates, then wait for the new page
  p.navAction = async function (expr) { var l = p.loaded(); await p.eval(expr); await l; await sleep(900); };
  p.waitFor = async function (expr, ms) {
    var end = Date.now() + (ms || 60000);
    while (Date.now() < end) { try { if (await p.eval(expr)) return true; } catch (e) {} await sleep(400); }
    throw new Error('timeout waiting for ' + expr);
  };
  p.shot = async function (file) {
    var r = await p.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: S } });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    return file;
  };
  p.fullShot = async function (file) {
    var r = await p.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    return file;
  };
  p.setFile = async function (selector, path) {
    var doc = await p.send('DOM.getDocument', {});
    var q = await p.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: selector });
    await p.send('DOM.setFileInputFiles', { nodeId: q.nodeId, files: [path] });
  };
  p.type = async function (selector, text) {
    await p.eval('(function(){var e=document.querySelector(' + JSON.stringify(selector) + ');e.focus();e.value="";return true})()');
    await p.send('Input.insertText', { text: text });
    await p.eval('(function(){var e=document.querySelector(' + JSON.stringify(selector) + ');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return true})()');
  };
  p.scrollTo = async function (selector, offset) {
    await p.eval('(function(){var e=document.querySelector(' + JSON.stringify(selector) + ');if(!e)return false;var y=e.getBoundingClientRect().top+window.scrollY-' + (offset || 120) + ';window.scrollTo(0,y);var m=document.querySelector("main,.main,.content");return true})()');
    await sleep(400);
  };
  return p;
}

module.exports = { launch: launch, newPage: newPage, sleep: sleep, W: W, H: H };
