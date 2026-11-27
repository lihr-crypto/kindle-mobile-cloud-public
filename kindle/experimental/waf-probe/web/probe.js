(function () {
  'use strict';
  var panel = document.getElementById('panel');
  var metrics = document.getElementById('metrics');
  var state = document.getElementById('image-state');
  var countdown = document.getElementById('countdown');
  var preview = document.getElementById('preview');
  var left = 45, shown = true, lastTap = 0;
  function report(event) {
    var message = 'V5 event=' + event + ' viewport=' + window.innerWidth + 'x' + window.innerHeight +
      ' image=' + preview.naturalWidth + 'x' + preview.naturalHeight + ' complete=' + preview.complete;
    // Only constant test identifiers and geometry; never URL, user, or account data.
    if (window.kindle && window.kindle.dev && typeof window.kindle.dev.log === 'function') {
      window.kindle.dev.log('papercal_probe', message, 'info');
    }
  }
  function put(node, value) { node.textContent = value; }
  function dimensions() {
    var w = window.innerWidth || document.documentElement.clientWidth;
    var h = window.innerHeight || document.documentElement.clientHeight;
    document.documentElement.style.width = w + 'px';
    document.documentElement.style.height = h + 'px';
    document.body.style.width = w + 'px';
    document.body.style.height = h + 'px';

    var scale = Math.min(w / 1072, h / 1448);
    preview.style.width = Math.floor(1072 * scale) + 'px';
    preview.style.height = Math.floor(1448 * scale) + 'px';
    preview.style.left = Math.floor((w - 1072 * scale) / 2) + 'px';
    preview.style.top = Math.floor((h - 1448 * scale) / 2) + 'px';
    put(metrics, 'V5 脚本已运行 · 窗口 ' + w + ' × ' + h + ' · 屏幕 ' + screen.width + ' × ' + screen.height);
    report('resize');
  }
  function tap() {
    var now = new Date().getTime();
    if (now - lastTap < 250) return;
    lastTap = now; shown = !shown;
    panel.style.display = shown ? 'block' : 'none';
  }
  document.body.onclick = tap;
  preview.onload = function () { put(state, '内嵌图片已解码：' + preview.naturalWidth + ' × ' + preview.naturalHeight); report('image-loaded'); };
  preview.onerror = function () { put(state, '内嵌图片解码失败'); report('image-error'); };
  if (preview.complete && preview.naturalWidth) preview.onload();
  if (window.kindle) {
    if (window.kindle.gestures) window.kindle.gestures.ontap = tap;
    if (window.kindle.appmgr) window.kindle.appmgr.ongo = dimensions;
  }
  window.addEventListener('resize', dimensions, false);
  dimensions();
  window.setInterval(function () {
    left = Math.max(0, left - 1);
    put(countdown, '倒计时 ' + left + ' 秒 · 外部脚本负责返回主页');
    if (left === 35) { shown = false; panel.style.display = 'none'; }
    if (left % 10 === 0) report('tick');
    // Home is controlled by the independent shell watchdog.
  }, 1000);
}());
