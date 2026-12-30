const { _electron: electron, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { WebSocketServer } = require('ws');

const root = path.resolve(__dirname, '..');
const id = char => char.repeat(26);
const me = { id: id('a'), username: 'alice', roles: 'system_user' };
const peer = { id: id('b'), username: 'bob', roles: 'system_user' };
const channel = { id: id('c'), name: 'home', display_name: '테스트 대화방', type: 'O' };
const post = (key, user, message) => ({ id: id(key), channel_id: channel.id, user_id: user.id, message, create_at: Date.now() });
const plain = post('d', me, '앞부분 복사할문구 뒷부분');
const linked = post('e', me, '[자료 링크 이름](https://example.invalid)');
const incoming = post('f', peer, '새로 도착한 글');

async function dragWord(page, bubble, word, duringDrag) {
  await bubble.scrollIntoViewIfNeeded();
  const rect = await bubble.evaluate((element, text) => {
    const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const node = nodes.currentNode;
      const start = node.data.indexOf(text);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + text.length);
      return range.getBoundingClientRect().toJSON();
    }
    throw new Error('Selection text not found');
  }, word);
  const y = rect.top + rect.height / 2;
  await page.mouse.move(rect.left + 0.5, y);
  await page.mouse.down();
  if (duringDrag) {
    await page.mouse.move((rect.left + rect.right) / 2, y, { steps: 4 });
    await duringDrag();
  }
  await page.mouse.move(rect.right - 0.5, y, { steps: 8 });
  await page.mouse.up();
}

async function expectHighlight(page, app, text, darkHighlight) {
  const shade = darkHighlight ? 0 : 255;
  const rgb = value => `rgb(${value}, ${value}, ${value})`;
  const highlight = await text.evaluate(element => {
    const style = getComputedStyle(element, '::selection');
    const rect = window.getSelection().getRangeAt(0).getBoundingClientRect();
    return {
      background: style.backgroundColor,
      color: style.color,
      clip: { x: Math.floor(rect.left), y: Math.floor(rect.top), width: Math.ceil(rect.width), height: Math.ceil(rect.height) },
    };
  });
  expect(highlight.background).toBe(rgb(shade));
  expect(highlight.color).toBe(rgb(255 - shade));
  const screenshot = await page.screenshot({ clip: highlight.clip, scale: 'css' });
  const coverage = await app.evaluate(({ nativeImage }, { png, shade }) => {
    const pixels = nativeImage.createFromBuffer(Buffer.from(png, 'base64')).toBitmap();
    let shaded = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === shade && pixels[i + 1] === shade && pixels[i + 2] === shade) shaded++;
    }
    return shaded * 4 / pixels.length;
  }, { png: screenshot.toString('base64'), shade });
  expect(coverage).toBeGreaterThan(0.25);
}

(async () => {
  const stage = path.join(root, 'test-results');
  await fs.mkdir(stage, { recursive: true });
  const profile = await fs.mkdtemp(path.join(stage, 'message-copy-'));
  const firstPosts = [plain, linked];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const route = new URL(req.url, 'http://fixture').pathname.replace('/api/v4', '');
    let data = {};
    if (route === '/users/login') { res.setHeader('Token', 'fixture'); data = me; }
    else if (route === '/users/me') data = me;
    else if (route === '/users/me/channels') data = [channel];
    else if (route === '/users/me/teams' || route === '/users/me/preferences' || route === '/emoji') data = [];
    else if (route === '/users/ids') data = JSON.parse(raw).map(key => key === me.id ? me : peer);
    else if (route === `/channels/${channel.id}/posts`) data = { order: firstPosts.map(item => item.id), posts: Object.fromEntries(firstPosts.map(item => [item.id, item])) };
    else if (route === `/channels/${channel.id}`) data = channel;
    else if (route.endsWith('/reactions')) data = [];
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(data));
  });
  const websocket = new WebSocketServer({ server });
  let socket, seq = 0, app;
  websocket.on('connection', connection => connection.on('message', bytes => {
    const event = JSON.parse(bytes);
    if (event.action === 'authentication_challenge') {
      socket = connection;
      socket.send(JSON.stringify({ event: 'hello', seq: seq++, data: {} }));
    } else if (event.action === 'ping') connection.send(JSON.stringify({ seq_reply: event.seq, status: 'OK' }));
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const executablePath = env.MOYEO_EXECUTABLE || undefined;
    app = await electron.launch({ executablePath, args: [...(executablePath ? [] : [root]), `--user-data-dir=${profile}`], env });
    await app.evaluate(({ shell, clipboard }) => {
      shell.openExternal = async url => { globalThis.messageCopyOpenedUrl = url; };
      clipboard.writeText = async text => { globalThis.messageCopyTestText = text; };
    });
    const page = await app.firstWindow();
    await page.locator('[name=server]').fill(`127.0.0.1:${server.address().port}`);
    await page.locator('[name=login]').fill(me.username);
    await page.locator('[name=password]').fill('fixture');
    await page.locator('#remember-login').uncheck();
    await page.getByRole('button', { name: '연결하기', exact: true }).click();
    await expect(page.getByRole('heading', { name: channel.display_name })).toBeVisible();
    await expect.poll(() => page.evaluate(() => realtime.isConnected())).toBe(true);
    const bubble = item => page.locator(`[data-message-id="${item.id}"].self .bubble`);
    const selection = () => page.evaluate(() => window.getSelection().toString());
    const sendEvent = (event, item) => socket.send(JSON.stringify({ event, seq: seq++, data: { post: JSON.stringify(item) }, broadcast: { channel_id: channel.id } }));
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await dragWord(page, bubble(plain), '복사할문구');
    await expect.poll(selection).toBe('복사할문구');
    await expectHighlight(page, app, bubble(plain), false);
    await page.evaluate(() => document.getElementById('chat-pane').style.setProperty('--accent', '#c9b7ff'));
    await expectHighlight(page, app, bubble(plain), true);
    await expect(page.locator('#message-copy-selection')).toHaveCount(0);
    await page.evaluate(() => document.addEventListener('copy', event => {
      document.body.dataset.copied = window.getSelection().toString();
      event.preventDefault();
    }, { once: true }));
    await page.keyboard.press('ControlOrMeta+c');
    await expect(page.locator('body')).toHaveAttribute('data-copied', '복사할문구');
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
      document.getElementById('chat-pane').style.setProperty('--accent', '#18284c');
    });
    await dragWord(page, bubble(linked), '링크');
    await expect.poll(selection).toBe('링크');
    await expectHighlight(page, app, bubble(linked).getByRole('button', { name: '자료 링크 이름' }), false);
    await expect.poll(() => app.evaluate(() => globalThis.messageCopyOpenedUrl)).toBeUndefined();
    await bubble(linked).getByRole('button', { name: '자료 링크 이름' }).click();
    await expect.poll(() => app.evaluate(() => globalThis.messageCopyOpenedUrl)).toBe('https://example.invalid/');

    await dragWord(page, bubble(plain), '복사할문구', async () => {
      sendEvent('posted', incoming);
      await expect(page.locator('#messages')).toContainText(incoming.message);
    });
    await expect.poll(selection).toBe('복사할문구');
    sendEvent('post_edited', { ...incoming, message: '수정된 새 글', edit_at: Date.now() });
    await expect(page.locator('#messages')).toContainText('수정된 새 글');
    await expect.poll(selection).toBe('복사할문구');
    const point = await page.evaluate(() => {
      const rect = window.getSelection().getRangeAt(0).getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await page.mouse.click(point.x, point.y, { button: 'right' });
    await page.getByRole('menuitem', { name: '선택한 텍스트 복사', exact: true }).click();
    await expect.poll(() => app.evaluate(() => globalThis.messageCopyTestText)).toBe('복사할문구');
    await expect(page.locator('#toast')).toContainText('선택한 텍스트를 복사했습니다.');
    console.log('PASS: plain and link selection without a floating copy button, shortcut and context menu copy, incoming post during drag and edit after selection');
  } finally {
    await app?.close().catch(() => {});
    for (const connection of websocket.clients) connection.terminate();
    websocket.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
