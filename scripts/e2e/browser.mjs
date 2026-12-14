// The system's Google Chrome, driven over the DevTools protocol with Node.js built-ins.
// The protocol runs over a pipe (--remote-debugging-pipe), so no debugging port is
// opened. Chrome keeps its sandbox, uses a throwaway profile, has background services
// switched off, and can reach only 127.0.0.1: other host names do not resolve and
// every other connection goes to a local proxy that refuses it and records the host.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';

const CHROME_PATHS = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'];

export function findChrome(env = process.env) {
  const found = [env.CHROME_PATH, ...CHROME_PATHS].find((p) => p && fs.existsSync(p));
  if (!found) throw new Error(`Google Chrome not found (looked in ${CHROME_PATHS.join(', ')}; or set CHROME_PATH)`);
  return found;
}

export function chromeArgs({ profileDir, proxyPort }) {
  return [
    '--headless',
    '--remote-debugging-pipe',
    `--user-data-dir=${profileDir}`,
    // Loopback only.
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--proxy-server=http://127.0.0.1:${proxyPort}`,
    // No background traffic, reporting or first-run work.
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-domain-reliability',
    '--disable-breakpad',
    '--disable-crash-reporter',
    '--disable-client-side-phishing-detection',
    '--disable-default-apps',
    '--disable-extensions',
    '--metrics-recording-only',
    '--no-pings',
    '--disable-features=OptimizationHints,MediaRouter,Translate,AutofillServerCommunication,CertificateTransparencyComponentUpdater',
    '--password-store=basic',
    '--use-mock-keychain',
    '--mute-audio',
    'about:blank',
  ];
}

// Local HTTP proxy that refuses everything: whatever Chrome tries to reach beyond
// loopback ends here and is recorded (host only), never sent on.
async function startRefusingProxy() {
  const attempts = [];
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.once('data', (chunk) => {
      const [, target = '?'] = /^[A-Z]+ (\S+)/.exec(chunk.toString('latin1')) ?? [];
      attempts.push(target.replace(/^https?:\/\//, '').split('/')[0]);
      socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    });
    socket.on('error', () => {});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    attempts,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

// DevTools protocol over Chrome's pipe: NUL-separated JSON messages. Every command
// has a deadline; once the pipe is closed, pending and later commands fail at once.
export class Cdp {
  constructor(writer, reader, { timeoutMs = 30_000 } = {}) {
    this.writer = writer;
    this.timeoutMs = timeoutMs;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    this.closedError = null;
    let buffer = '';
    reader.setEncoding('utf8');
    reader.on('data', (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\0')) >= 0) {
        const raw = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        let message;
        try {
          message = JSON.parse(raw);
        } catch {
          this.close(new Error('DevTools pipe sent a message that is not JSON'));
          return;
        }
        this.dispatch(message);
      }
    });
    reader.on('end', () => this.close(new Error('DevTools pipe closed')));
    reader.on('error', (err) => this.close(err));
  }

  dispatch(message) {
    if (message.id !== undefined) {
      const call = this.pending.get(message.id);
      if (!call) return;
      this.pending.delete(message.id);
      clearTimeout(call.timer);
      if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`));
      else call.resolve(message.result);
      return;
    }
    for (const listener of this.listeners) listener(message);
  }

  send(method, params = {}, sessionId, timeoutMs = this.timeoutMs) {
    if (this.closedError) return Promise.reject(this.closedError);
    const id = this.nextId++;
    const message = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method}: no answer within ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, { method, resolve, reject, timer });
      this.writer.write(`${JSON.stringify(message)}\0`);
    });
  }

  close(error) {
    this.closedError ??= error;
    for (const call of this.pending.values()) {
      clearTimeout(call.timer);
      call.reject(this.closedError);
    }
    this.pending.clear();
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Page {
  constructor(cdp, sessionId, targetId) {
    this.cdp = cdp;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this.handlers = new Map();
    this.listener = (message) => {
      if (message.sessionId !== sessionId) return;
      for (const handler of this.handlers.get(message.method) ?? []) handler(message.params);
    };
    cdp.listeners.add(this.listener);
  }

  send(method, params) {
    return this.cdp.send(method, params, this.sessionId);
  }

  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }

  async navigate(url) {
    const loaded = new Promise((resolve) => this.on('Page.loadEventFired', () => resolve(true)));
    const { errorText } = await this.send('Page.navigate', { url });
    if (errorText) throw new Error(`navigation failed: ${errorText}`);
    if (!(await Promise.race([loaded, sleep(30_000).then(() => false)]))) throw new Error(`page did not load within 30 s: ${url}`);
  }

  async evaluate(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(`evaluate failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    return result.value;
  }

  // Polls a page expression until it returns a truthy value.
  async waitFor(expression, { timeoutMs = 15_000, what = expression } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await this.evaluate(expression);
      if (value) return value;
      await sleep(100);
    }
    throw new Error(`timed out waiting for ${what}`);
  }

  // Centre of the element the expression returns, after scrolling it into view.
  async centre(elementExpression) {
    const box = await this.evaluate(`(() => {
      const el = ${elementExpression};
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, width: r.width };
    })()`);
    if (!box) throw new Error(`element not found: ${elementExpression}`);
    await sleep(50);
    return box;
  }

  async mouseClick(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  async mouseMove(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  }

  async touchStart(x, y) {
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  }

  async touchEnd() {
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  async tap(x, y) {
    await this.touchStart(x, y);
    await this.touchEnd();
  }

  async screenshot(file) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  }

  async close() {
    this.cdp.listeners.delete(this.listener);
    await this.cdp.send('Target.closeTarget', { targetId: this.targetId });
  }
}

// Starts Chrome; on any start-up failure Chrome is stopped and the proxy closed
// before the error is thrown.
export async function launchBrowser({ chromePath, profileDir, env, timeoutMs = 30_000 }) {
  const proxy = await startRefusingProxy();
  const child = spawn(chromePath, chromeArgs({ profileDir, proxyPort: proxy.port }), {
    env,
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
  });
  let stderrTail = '';
  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk).slice(-3000);
  });
  let gone = false;
  const exited = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve(`exit ${code ?? signal}`));
    child.once('error', (err) => resolve(err.code ?? err.message)); // e.g. ENOENT: never started
  }).then((how) => {
    gone = true;
    return how;
  });
  child.stdio[3].on('error', () => {}); // EPIPE once Chrome has exited
  const cdp = new Cdp(child.stdio[3], child.stdio[4], { timeoutMs });
  exited.then((how) => cdp.close(new Error(`Chrome stopped (${how}): ${stderrTail.trim()}`)));

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    if (!gone) {
      await cdp.send('Browser.close', {}, undefined, 5000).catch(() => {}); // the pipe may close before the answer
      const stopped = await Promise.race([exited.then(() => true), sleep(10_000).then(() => false)]);
      if (!stopped) {
        child.kill('SIGKILL');
        await exited;
      }
    }
    await proxy.close();
  }

  let product;
  try {
    ({ product } = await cdp.send('Browser.getVersion'));
  } catch (err) {
    await close();
    throw new Error(`Chrome did not start: ${err.message}`);
  }

  return {
    product,
    blockedHosts: proxy.attempts,
    async newPage({ width, height, mobile }) {
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      const page = new Page(cdp, sessionId, targetId);
      for (const domain of ['Page', 'Runtime', 'Network', 'Log']) await page.send(`${domain}.enable`);
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
      return page;
    },
    close,
  };
}
