import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/kindle.js', import.meta.url), 'utf8');

function viewer({ hash = '', search = '', fullscreen = 'unsupported' } = {}) {
  const elements = {};
  const documentEvents = {};
  const windowEvents = {};
  const images = [];
  const requests = [];
  const timers = new Map();
  const intervals = [];
  const history = [];
  let nextTimer = 1;
  const element = (id) => ({
    id, style: {}, attributes: {}, textContent: '', hidden: false,
    clientWidth: 536, clientHeight: 724,
    setAttribute(name, value) { this.attributes[name] = value; },
  });
  const ids = ['frame-stage', 'frame-holder', 'dashboard-frame', 'empty-message', 'viewer-status',
    'pause-frame', 'page-weather', 'page-work', 'page-current', 'refresh-frame',
    'toolbar', 'viewer-footer', 'viewer-hint', 'fullscreen-view', 'close-controls'];
  for (const id of ids) elements[id] = element(id);
  elements['frame-holder'].child = elements['dashboard-frame'];
  elements['frame-holder'].replaceChild = function (next, previous) {
    assert.equal(this.child, previous);
    this.child = next;
  };
  class FakeImage {
    constructor() {
      this.style = {};
      this.naturalWidth = 1072;
      this.naturalHeight = 1448;
      this.inFlight = false;
      images.push(this);
    }
    set src(value) {
      this.url = value;
      this.inFlight = value.startsWith('/api/');
    }
    get src() { return this.url; }
    loaded() { this.inFlight = false; this.onload?.(); }
    failed() { this.inFlight = false; this.onerror?.(); }
  }
  class FakeXHR {
    open(method, path) { this.method = method; this.path = path; }
    setRequestHeader() {}
    send(body) { this.body = body; requests.push(this); }
    respond(status, body) {
      this.status = status;
      this.responseText = JSON.stringify(body);
      this.onload();
    }
  }
  const fullscreenCalls = [];
  const document = {
    hidden: false, documentElement: element('html'),
    getElementById(id) { return elements[id]; },
    addEventListener(name, callback) { documentEvents[name] = callback; },
  };
  if (fullscreen !== 'unsupported') {
    document.documentElement.requestFullscreen = function (options) {
      fullscreenCalls.push(options);
      if (fullscreen === 'reject') return { then(ok, fail) { fail(new Error('blocked')); } };
      document.fullscreenElement = this; documentEvents.fullscreenchange();
    };
    document.exitFullscreen = function () { document.fullscreenElement=null; documentEvents.fullscreenchange(); };
  }
  const location = { pathname: '/kindle.html', search: search, hash };
  const window = {
    navigator: { onLine: true }, location,
    history: { replaceState(state, title, url) { history.push(url); location.hash = ''; } },
    setTimeout(callback, delay) { const id = nextTimer++; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(callback, delay) { intervals.push({ callback, delay }); },
    addEventListener(name, callback) { windowEvents[name] = callback; },
  };
  vm.runInNewContext(source, { window, document, Image: FakeImage, XMLHttpRequest: FakeXHR, Date, JSON });
  return {
    elements, images, requests, history, timers, location, document, window, fullscreenCalls,
    frame: () => elements['frame-holder'].child,
    status: () => elements['viewer-status'].textContent,
    click: (id) => elements[id].onclick(),
    tick: () => intervals[0].callback(),
    documentEvent: (name) => documentEvents[name](),
    windowEvent: (name) => windowEvents[name](),
    activeCount: () => images.filter((image) => image.inFlight).length,
  };
}

test('one-time pairing removes the fragment, exchanges only by POST, and loads with the device cookie', () => {
  const code = 'a'.repeat(64);
  const app = viewer({ hash: '#pair=' + code });
  assert.deepEqual(app.history, ['/kindle.html']);
  assert.equal(app.location.hash, '');
  assert.equal(app.images.length, 0);
  assert.equal(app.requests[0].method, 'POST');
  assert.equal(app.requests[0].path, '/api/device/browser-pair');
  assert.equal(JSON.parse(app.requests[0].body).code, code);
  app.requests[0].respond(200, { ok: true });
  assert.equal(app.images.length, 1);
  assert.match(app.images[0].url, /^\/api\/device\/frame\/current\.png\?t=\d+$/);
  assert.equal(app.images[0].url.includes(code), false);
  assert.equal(source.includes('localStorage'), false);
});

test('a failed or invalid frame retains the last loaded image and marks stale/offline state', () => {
  const app = viewer();
  app.images[0].loaded();
  const goodFrame = app.frame();
  app.tick();
  app.window.navigator.onLine = false;
  app.images[1].failed();
  assert.equal(app.frame(), goodFrame);
  assert.match(app.status(), /已离线.*保留/);
  app.click('refresh-frame');
  app.images[2].naturalWidth = 1;
  app.images[2].naturalHeight = 1;
  app.images[2].loaded();
  assert.equal(app.frame(), goodFrame);
});

test('page selection is serialized; an older in-flight frame cannot overwrite the chosen page', () => {
  const app = viewer();
  const initialFrame = app.frame();
  app.click('page-weather');
  app.click('page-work');
  app.click('refresh-frame');
  app.tick();
  assert.equal(app.images.length, 1);
  assert.equal(app.activeCount(), 1);
  const lateLoad = app.images[0].onload;
  app.images[0].loaded();
  assert.equal(app.frame(), initialFrame);
  assert.equal(app.images.length, 2);
  assert.match(app.images[1].url, /\/work\.png\?/);
  assert.equal(app.activeCount(), 1);
  app.images[1].loaded();
  const workFrame = app.frame();
  lateLoad();
  assert.equal(app.frame(), workFrame);
  app.tick();
  assert.match(app.images[2].url, /\/work\.png\?/);
  app.images[2].loaded();
  app.click('page-current');
  assert.match(app.images[3].url, /\/current\.png\?/);
});

test('pause and hidden-page handling cancel active loads; resume and online refresh without overlap', () => {
  const app = viewer();
  app.images[0].loaded();
  const goodFrame = app.frame();
  app.tick();
  const lateLoad = app.images[1].onload;
  app.click('pause-frame');
  assert.equal(app.activeCount(), 0);
  app.tick();
  app.windowEvent('pageshow');
  app.windowEvent('online');
  assert.equal(app.images.length, 2);
  lateLoad();
  assert.equal(app.frame(), goodFrame);
  app.click('pause-frame');
  assert.equal(app.images.length, 3);
  app.document.hidden = true;
  app.documentEvent('visibilitychange');
  assert.equal(app.activeCount(), 0);
  app.tick();
  assert.equal(app.images.length, 3);
  app.document.hidden = false;
  app.documentEvent('visibilitychange');
  assert.equal(app.images.length, 4);
  app.windowEvent('online');
  assert.equal(app.activeCount(), 1);
  assert.equal(app.images.length, 4);
});

test('hung requests are aborted before retry and invalid or expired pairing never starts image polling', () => {
  const app = viewer();
  const timer = [...app.timers.values()].find((entry) => entry.delay === 45000);
  timer.callback();
  assert.equal(app.activeCount(), 0);
  app.tick();
  assert.equal(app.activeCount(), 1);
  const invalid = viewer({ hash: '#pair=wrong' });
  invalid.tick();
  assert.equal(invalid.requests.length, 0);
  assert.equal(invalid.images.length, 0);
  assert.equal(invalid.location.hash, '');
  const expired = viewer({ hash: '#pair=' + 'b'.repeat(64) });
  expired.requests[0].respond(401, { error: 'expired' });
  expired.tick();
  assert.equal(expired.images.length, 0);
  assert.match(expired.status(), /重新打开/);
});

test('loaded image fits inside both viewport dimensions without cropping', () => {
  const app = viewer();
  app.images[0].loaded();
  assert.ok(parseInt(app.frame().style.width, 10) <= 536);
  assert.ok(parseInt(app.frame().style.height, 10) <= 724);
  assert.equal(app.elements['empty-message'].hidden, true);
});

test('page-specific launch opens the requested readonly page',()=>{const app=viewer({search:'?page=work'});assert.match(app.images[0].url,/\/work\.png/);assert.equal(app.elements['page-work'].attributes['aria-pressed'],'true');});


test('focus view uses all available height, with controls overlaid only on demand', () => {
  const app=viewer();app.images[0].loaded();
  assert.equal(app.elements.toolbar.hidden,true);
  assert.equal(app.elements['viewer-footer'].hidden,true);
  assert.equal(parseInt(app.frame().style.width,10),536);
  assert.equal(parseInt(app.frame().style.height,10),724);
  const size=JSON.stringify(app.frame().style);
  app.click('frame-holder');
  assert.equal(app.elements.toolbar.hidden,false);
  assert.equal(app.elements['viewer-footer'].hidden,false);
  assert.equal(JSON.stringify(app.frame().style),size,'opening controls must not shrink the dashboard');
  app.click('close-controls');
  assert.equal(app.elements.toolbar.hidden,true);
  app.click('frame-holder');
  const hide=[...app.timers.values()].find(t=>t.delay===10000);hide.callback();
  assert.equal(app.elements.toolbar.hidden,true);
});

test('native fullscreen is requested only by a tap and can be exited from the same menu', () => {
  const app=viewer({fullscreen:'success'});app.images[0].loaded();
  assert.equal(app.fullscreenCalls.length,0);
  app.click('frame-holder');app.click('fullscreen-view');
  assert.equal(app.fullscreenCalls.length,1);
  assert.equal(app.fullscreenCalls[0].navigationUI,'hide');
  assert.ok(app.document.fullscreenElement);
  assert.equal(app.elements.toolbar.hidden,true);
  assert.equal(app.elements['fullscreen-view'].textContent,'退出全屏');
  app.click('frame-holder');app.click('fullscreen-view');
  assert.equal(app.document.fullscreenElement,null);
  assert.equal(app.elements['fullscreen-view'].textContent,'全屏');
});

test('unsupported or rejected native fullscreen keeps the frame and gives an honest fallback', () => {
  for(const fullscreen of ['unsupported','reject']) {
    const app=viewer({fullscreen});app.images[0].loaded();const frame=app.frame();
    app.click('frame-holder');app.click('fullscreen-view');
    assert.equal(app.frame(),frame);
    assert.equal(app.document.fullscreenElement,undefined);
    assert.match(app.elements['viewer-hint'].textContent,/浏览器.*全屏/);
    assert.equal(app.elements.toolbar.hidden,true);
    app.tick();assert.equal(app.activeCount(),1);
  }
});
