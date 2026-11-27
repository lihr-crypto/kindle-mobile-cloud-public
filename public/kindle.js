(function () {
  'use strict';

  /* ES5 for the Kindle browser. Credentials stay in its HttpOnly cookie. */
  var stage = document.getElementById('frame-stage');
  var holder = document.getElementById('frame-holder');
  var frame = document.getElementById('dashboard-frame');
  var empty = document.getElementById('empty-message');
  var status = document.getElementById('viewer-status');
  var toolbar = document.getElementById('toolbar');
  var footer = document.getElementById('viewer-footer');
  var hint = document.getElementById('viewer-hint');
  var fullscreenButton = document.getElementById('fullscreen-view');
  var controlsOpen = false;
  var controlsTimer = null;
  var hintTimer = null;
  var pauseButton = document.getElementById('pause-frame');
  var pageButtons = {
    weather: document.getElementById('page-weather'),
    work: document.getElementById('page-work'),
    current: document.getElementById('page-current')
  };
  var page = 'current';
  var ready = false;
  var paused = false;
  var hasFrame = false;
  var lastUpdated = '';
  var revision = 0;
  var attemptId = 0;
  var active = null;
  var pending = false;
  var pendingManual = false;

  function isHidden() {
    return document.hidden === true || document.webkitHidden === true;
  }

  function say(message) {
    status.textContent = message;
    if (!hasFrame) empty.textContent = message;
  }

  function pageName() {
    return page === 'weather' ? '天气' : page === 'work' ? '事项' : '跟随手机';
  }

  function clock() {
    var now = new Date();
    return ('0' + now.getHours()).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2);
  }

  function fitFrame() {
    if (!hasFrame) return;
    var scale = Math.min(stage.clientWidth / 1072, stage.clientHeight / 1448);
    if (!(scale > 0)) return;
    frame.style.width = Math.floor(1072 * scale) + 'px';
    frame.style.height = Math.floor(1448 * scale) + 'px';
    frame.style.marginTop = Math.max(0, Math.floor((stage.clientHeight - 1448 * scale) / 2)) + 'px';
  }

  function showHint(message, delay) {
    window.clearTimeout(hintTimer);
    hint.textContent = message;
    hint.hidden = false;
    hintTimer = window.setTimeout(function () { hint.hidden = true; }, delay || 6000);
  }

  function setControls(open) {
    controlsOpen = open;
    toolbar.hidden = !open;
    footer.hidden = !open;
    holder.setAttribute('aria-expanded', open ? 'true' : 'false');
    window.clearTimeout(controlsTimer);
    if (open) {
      hint.hidden = true;
      controlsTimer = window.setTimeout(function () { setControls(false); }, 10000);
    }
  }

  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement ||
      document.webkitCurrentFullScreenElement || document.webkitIsFullScreen);
  }

  function fullscreenChanged() {
    var full = isFullscreen();
    fullscreenButton.textContent = full ? '退出全屏' : '全屏';
    fullscreenButton.setAttribute('data-fullscreen-state', full ? 'active' : 'inactive');
    fullscreenButton.setAttribute('aria-pressed', full ? 'true' : 'false');
    setControls(false);
    fitFrame();
    /* Some embedded browsers resize after dispatching fullscreenchange. */
    window.setTimeout(fitFrame, 100);
  }

  function fullscreenFailed(error) {
    fullscreenButton.setAttribute('data-fullscreen-state', 'denied');
    if (error && error.message) fullscreenButton.setAttribute('data-fullscreen-reason', error.message);
    setControls(false);
    showHint('浏览器未允许全屏 · 已使用最大可用画面', 10000);
  }

  function toggleFullscreen() {
    var root = document.documentElement;
    var exit = document.exitFullscreen || document.webkitExitFullscreen || document.webkitCancelFullScreen;
    var request = root.requestFullscreen || root.webkitRequestFullscreen || root.webkitRequestFullScreen;
    var result;
    try {
      if (isFullscreen()) {
        if (exit) result = exit.call(document);
        else { showHint('请使用浏览器菜单退出全屏', 10000); return; }
      } else {
        if (!request) {
          fullscreenButton.setAttribute('data-fullscreen-state', 'unavailable');
          setControls(false);
          showHint('此浏览器未提供全屏接口 · 系统地址栏仍由 Kindle 管理', 10000);
          return;
        }
        /* Requires a real tap; never request fullscreen during page load. */
        result = root.requestFullscreen ? request.call(root, { navigationUI: 'hide' }) : request.call(root);
      }
      if (result && typeof result.then === 'function') result.then(null, fullscreenFailed);
    } catch (error) { fullscreenFailed(); }
  }

  function detach(attempt) {
    window.clearTimeout(attempt.timer);
    attempt.image.onload = null;
    attempt.image.onerror = null;
  }

  function cancelActive() {
    if (!active) return;
    var attempt = active;
    active = null;
    detach(attempt);
    /* Cancels the old image request before another request may start. */
    attempt.image.src = '';
  }

  function flushPending(obsolete) {
    var shouldRefresh = pending || obsolete;
    var manual = pendingManual;
    pending = false;
    pendingManual = false;
    if (shouldRefresh) refresh(manual);
  }

  function failed(attempt) {
    if (active !== attempt) return;
    detach(attempt);
    active = null;
    var obsolete = attempt.revision !== revision;
    if (!obsolete) {
      var prefix = window.navigator.onLine === false ? '已离线' : '更新失败';
      say(prefix + (hasFrame ? ' · 保留 ' + lastUpdated + ' 的画面' : ' · 请检查网络或重新打开启动入口'));
    }
    flushPending(obsolete);
  }

  function loaded(attempt) {
    if (active !== attempt) return;
    if (attempt.image.naturalWidth !== 1072 || attempt.image.naturalHeight !== 1448) {
      failed(attempt);
      return;
    }
    detach(attempt);
    active = null;
    var obsolete = attempt.revision !== revision;
    if (!obsolete && !isHidden() && (!paused || attempt.manual)) {
      var image = attempt.image;
      image.id = 'dashboard-frame';
      image.alt = '天气、日历或待办与 AI 额度';
      image.hidden = false;
      /* Swap only a successfully loaded image; the last bitmap survives errors. */
      holder.replaceChild(image, frame);
      frame = image;
      hasFrame = true;
      empty.hidden = true;
      lastUpdated = clock();
      fitFrame();
      say('已更新 ' + lastUpdated + ' · ' + pageName() + (paused ? ' · 已暂停' : ''));
    }
    flushPending(obsolete);
  }

  function refresh(manual) {
    if (!ready || isHidden() || (paused && !manual)) return;
    if (active) {
      pending = true;
      pendingManual = pendingManual || !!manual;
      return;
    }
    var attempt = {
      id: ++attemptId,
      revision: revision,
      image: new Image(),
      manual: !!manual,
      timer: null
    };
    active = attempt;
    attempt.image.onload = function () { loaded(attempt); };
    attempt.image.onerror = function () { failed(attempt); };
    attempt.timer = window.setTimeout(function () {
      if (active !== attempt) return;
      /* Abort a hung transfer, retaining the already displayed frame. */
      attempt.image.onload = null;
      attempt.image.onerror = null;
      attempt.image.src = '';
      failed(attempt);
    }, 45000);
    say('正在更新 · ' + pageName() + (hasFrame ? ' · 保留当前画面' : ''));
    attempt.image.src = '/api/device/frame/' + page + '.png?t=' + new Date().getTime();
  }

  function selectPage(nextPage) {
    if (page !== nextPage) {
      page = nextPage;
      revision += 1;
    }
    var key;
    for (key in pageButtons) {
      if (Object.prototype.hasOwnProperty.call(pageButtons, key)) {
        pageButtons[key].setAttribute('aria-pressed', key === page ? 'true' : 'false');
      }
    }
    refresh(true);
  }

  function visibleAgain() {
    if (isHidden()) {
      cancelActive();
      pending = false;
      pendingManual = false;
      return;
    }
    if (!paused) refresh(false);
  }

  holder.onclick = function () { setControls(!controlsOpen); };
  empty.onclick = holder.onclick;
  holder.onkeydown = function (event) {
    if (event.key === 'Enter' || event.key === ' ' || event.keyCode === 13 || event.keyCode === 32) {
      event.preventDefault();
      setControls(!controlsOpen);
    }
  };
  document.getElementById('close-controls').onclick = function () { setControls(false); };
  fullscreenButton.onclick = toggleFullscreen;
  document.addEventListener('fullscreenchange', fullscreenChanged, false);
  document.addEventListener('webkitfullscreenchange', fullscreenChanged, false);
  document.addEventListener('fullscreenerror', fullscreenFailed, false);
  document.addEventListener('webkitfullscreenerror', fullscreenFailed, false);
  setControls(false);
  showHint('点画面打开菜单 · 选择“全屏”可尝试隐藏地址栏');

  pageButtons.weather.onclick = function () { selectPage('weather'); };
  pageButtons.work.onclick = function () { selectPage('work'); };
  pageButtons.current.onclick = function () { selectPage('current'); };
  document.getElementById('refresh-frame').onclick = function () { refresh(true); };
  pauseButton.onclick = function () {
    paused = !paused;
    pauseButton.textContent = paused ? '继续' : '暂停';
    pauseButton.setAttribute('aria-pressed', paused ? 'true' : 'false');
    if (paused) {
      cancelActive();
      pending = false;
      pendingManual = false;
      say('已暂停自动更新' + (hasFrame ? ' · 保留 ' + lastUpdated + ' 的画面' : ''));
    } else refresh(false);
  };
  document.addEventListener('visibilitychange', visibleAgain, false);
  document.addEventListener('webkitvisibilitychange', visibleAgain, false);
  window.addEventListener('pageshow', visibleAgain, false);
  window.addEventListener('online', visibleAgain, false);
  window.addEventListener('offline', function () {
    say('已离线' + (hasFrame ? ' · 保留 ' + lastUpdated + ' 的画面' : ' · 联网后自动重试'));
  }, false);
  window.addEventListener('resize', fitFrame, false);
  window.addEventListener('pagehide', function () {
    cancelActive();
    pending = false;
    pendingManual = false;
  }, false);
  window.setInterval(function () { refresh(false); }, 60000);

  function removeFragment() {
    /* Never keep a one-time code in browser history, storage or later URLs. */
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function start() {
    var fragment = window.location.hash;
    var match = /^#pair=([a-f0-9]{64})$/i.exec(fragment);
    if (!fragment) {
      ready = true;
      refresh(false);
      return;
    }
    removeFragment();
    if (!match) {
      say('连接入口无效 · 请重新打开 Kindle 启动入口');
      return;
    }
    var code = match[1].toLowerCase();
    match = null;
    fragment = null;
    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/device/browser-pair', true);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.timeout = 20000;
    function pairingFailed() {
      say('连接未完成 · 请检查网络并重新打开 Kindle 启动入口');
    }
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) {
        var response;
        try { response = JSON.parse(xhr.responseText); } catch (error) { response = null; }
        if (response && response.ok === true) {
          ready = true;
          refresh(false);
          return;
        }
      }
      pairingFailed();
    };
    xhr.onerror = pairingFailed;
    xhr.ontimeout = pairingFailed;
    xhr.send(JSON.stringify({ code: code }));
    code = null;
  }

  var initialPage = /[?&]page=(weather|work|current)(?:&|$)/.exec(window.location.search || '');
  if (initialPage) selectPage(initialPage[1]);
  start();
}());
