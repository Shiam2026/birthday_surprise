/*!
 * Surprise Editor v0.1
 * একটা জেনারেল ইন-পেজ এডিটর: টেক্সটে ক্লিক করে লিখুন, ছবিতে ক্লিক করে বদলান।
 * শুধু index.html-এ  <script src="editor.js"></script>  যোগ করলেই কাজ করে
 * (script.js এর ঠিক আগে)।
 *
 * কীভাবে কাজ করে:
 *  1. পেজ লোড হলে প্রতিটা টেক্সট/ছবিকে একটা স্থির আইডি (data-eid) দেওয়া হয়।
 *  2. এডিট মোডে টেক্সট contenteditable হয়, ছবিতে ক্লিক করলে নতুন ছবি নেওয়া যায়।
 *  3. শুধু বদলানো অংশগুলো "cfg" নামে ছোট JSON হিসেবে সেভ হয়।
 *  4. cfg লিংকের সাথে (?cfg=...) যুক্ত হয়ে যায়, প্রাপক খুললে বদলগুলো বসে যায়।
 *  5. ছবি এখন শুধু নিজের ব্রাউজারে সেভ থাকে। অনলাইনে শেয়ার করতে
 *     window.SurpriseEditor.publish (Firebase ইত্যাদি) বসাতে হবে।
 */
(function () {
  'use strict';

  var SETUP_IDS = ['creator-screen', 'setupPage', 'lockPage'];
  var EXCLUDE = '.floating-bg,[data-noedit],script,style,audio,.ed-ui,' +
    '#d-gf-name,#d-bf-name,.d-gf-name-text,#display-hint,#reason-display,.dynamic-name';
  var LS_KEY = 'surprise_cfg_v1:' + location.pathname;
  var MAX_TEXT = 1500;

  var params = new URLSearchParams(location.search);
  var isRecipient = params.has('data') || params.has('name');

  var pages = [];
  var originals = {};        // eid -> original text
  var origImgs = {};         // eid -> original src
  var editedImgs = {};       // eid -> dataURL
  var cur = 0, editing = false, snapshot = [];
  var ui = {};

  // ---------- CSS auto-load ----------
  (function loadCss() {
    var s = document.currentScript;
    var href = s && s.src ? s.src.replace(/editor\.js(\?.*)?$/, 'editor.css') : 'editor.css';
    var l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = href;
    document.head.appendChild(l);
  })();

  function skip(el) { return !el || (el.closest && el.closest(EXCLUDE)); }

  function getPages() {
    return Array.prototype.slice.call(document.querySelectorAll('.page, .screen'))
      .filter(function (el) { return SETUP_IDS.indexOf(el.id) === -1; });
  }

  // ---------- 1. প্রস্তুতি: টেক্সট র‍্যাপ + আইডি ----------
  function prepare() {
    pages = getPages();
    // (ক) মিশ্র এলিমেন্টে থাকা খালি টেক্সট নোডকে span-এ মোড়ানো
    pages.forEach(function (pg) {
      var w = document.createTreeWalker(pg, NodeFilter.SHOW_TEXT), nodes = [];
      while (w.nextNode()) nodes.push(w.currentNode);
      nodes.forEach(function (tn) {
        if (!tn.nodeValue.trim()) return;
        var p = tn.parentElement;
        if (!p || skip(p) || p.children.length === 0) return;
        var s = document.createElement('span');
        s.className = 'ed-wrap';
        s.textContent = tn.nodeValue;
        p.replaceChild(s, tn);
      });
    });
    // (খ) স্থির আইডি
    var n = 0;
    pages.forEach(function (pg) {
      pg.querySelectorAll('*').forEach(function (el) {
        if (skip(el)) return;
        if (el.tagName === 'IMG') {
          el.setAttribute('data-eid', 'i' + (n++));
          origImgs[el.getAttribute('data-eid')] = el.getAttribute('src');
        } else if (el.children.length === 0 && el.textContent.trim() && !/^(BR|HR)$/.test(el.tagName)) {
          el.setAttribute('data-eid', 't' + (n++));
          originals[el.getAttribute('data-eid')] = el.textContent;
        }
      });
    });
  }

  // ---------- 2. cfg প্রয়োগ ----------
  function applyCfg(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    var t = cfg.t || {}, i = cfg.i || {};
    Object.keys(t).forEach(function (id) {
      if (!/^t\d+$/.test(id) || typeof t[id] !== 'string') return;
      var el = document.querySelector('[data-eid="' + id + '"]');
      if (el && !skip(el)) el.textContent = t[id].slice(0, MAX_TEXT);
    });
    Object.keys(i).forEach(function (id) {
      if (!/^i\d+$/.test(id) || typeof i[id] !== 'string' || i[id].indexOf('data:image/') !== 0) return;
      var el = document.querySelector('img[data-eid="' + id + '"]');
      if (el) { el.removeAttribute('onerror'); el.src = i[id]; }
    });
  }

  function b64urlEncode(str) {
    return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64urlDecode(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    return decodeURIComponent(escape(atob(s)));
  }

  function loadCfg() {
    try {
      if (params.has('cfg')) return JSON.parse(b64urlDecode(params.get('cfg')));
      if (!isRecipient) { var raw = localStorage.getItem(LS_KEY); if (raw) return JSON.parse(raw); }
    } catch (e) { console.warn('[editor] cfg পড়া যায়নি', e); }
    return null;
  }

  // ---------- বর্তমান বদলগুলো সংগ্রহ ----------
  function collect() {
    var cfg = { v: 1, t: {}, i: {} };
    document.querySelectorAll('[data-eid^="t"]').forEach(function (el) {
      var id = el.getAttribute('data-eid');
      var now = el.textContent.trim();
      if (now !== originals[id].trim()) cfg.t[id] = now.slice(0, MAX_TEXT);
    });
    Object.keys(editedImgs).forEach(function (id) { cfg.i[id] = editedImgs[id]; });
    return cfg;
  }

  function saveLocal(cfg) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(cfg)); return true; }
    catch (e) {
      try { localStorage.setItem(LS_KEY, JSON.stringify({ v: 1, t: cfg.t, i: {} })); } catch (e2) {}
      return false;
    }
  }

  // শেয়ার লিংকের জন্য শুধু টেক্সট বদল
  function shareParam() {
    var cfg = loadCfg() || { t: {} };
    if (editing) cfg = collect();
    var t = cfg.t || {};
    if (!Object.keys(t).length) return '';
    return b64urlEncode(JSON.stringify({ v: 1, t: t }));
  }

  // ---------- UI ----------
  function el(tag, cls, html) {
    var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e;
  }

  function buildUi() {
    ui.launch = el('button', 'ed-ui ed-launch', '🎨 পেজ কাস্টমাইজ করুন');
    ui.launch.onclick = enter;
    if (!isRecipient) document.body.appendChild(ui.launch);

    ui.bar = el('div', 'ed-ui ed-bar');
    ui.bar.style.display = 'none';
    ui.prev = el('button', 'ed-btn', '◀');
    ui.label = el('span', 'ed-label', '');
    ui.next = el('button', 'ed-btn', '▶');
    ui.reset = el('button', 'ed-btn ed-ghost', '↩'); ui.reset.title = 'ডিফল্টে ফিরুন';
    ui.cancel = el('button', 'ed-btn ed-ghost', '✖'); ui.cancel.title = 'বাতিল';
    ui.save = el('button', 'ed-btn ed-main', '✅ সেভ');
    [ui.prev, ui.label, ui.next, ui.reset, ui.cancel, ui.save].forEach(function (x) { ui.bar.appendChild(x); });
    document.body.appendChild(ui.bar);

    ui.hint = el('div', 'ed-ui ed-hint',
      '✏️ <b>এডিট মোড</b> — লেখায় ক্লিক করে বদলান • ছবিতে ক্লিক করে নতুন ছবি দিন • বাটনে ক্লিক করে লেখা বদলান');
    ui.hint.style.display = 'none';
    document.body.appendChild(ui.hint);

    ui.toast = el('div', 'ed-ui ed-toast', '');
    document.body.appendChild(ui.toast);

    ui.file = document.createElement('input');
    ui.file.type = 'file'; ui.file.accept = 'image/*'; ui.file.style.display = 'none';
    ui.file.className = 'ed-ui';
    document.body.appendChild(ui.file);

    ui.prev.onclick = function () { show(cur - 1); };
    ui.next.onclick = function () { show(cur + 1); };
    ui.save.onclick = save;
    ui.cancel.onclick = function () { location.reload(); };
    ui.reset.onclick = function () {
      if (confirm('সব বদল মুছে ডিফল্টে ফিরে যাবেন?')) { try { localStorage.removeItem(LS_KEY); } catch (e) {} location.reload(); }
    };
  }

  function toast(msg, ms) {
    ui.toast.textContent = msg; ui.toast.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { ui.toast.classList.remove('show'); }, ms || 3500);
  }

  // ---------- এডিট মোড ----------
  function snap() {
    snapshot = [];
    var set = new Set();
    pages.forEach(function (p) { var n = p; while (n && n !== document.body) { set.add(n); n = n.parentElement; } });
    SETUP_IDS.forEach(function (id) { var e = document.getElementById(id); if (e) set.add(e); });
    set.forEach(function (e) { snapshot.push([e, e.className, e.getAttribute('style')]); });
  }
  function restore() {
    snapshot.forEach(function (r) {
      r[0].className = r[1];
      if (r[2] == null) r[0].removeAttribute('style'); else r[0].setAttribute('style', r[2]);
    });
  }

  function show(i) {
    if (!pages.length) return;
    cur = (i + pages.length) % pages.length;
    SETUP_IDS.forEach(function (id) { var e = document.getElementById(id); if (e) { e.classList.remove('active'); e.style.display = 'none'; } });
    pages.forEach(function (p, k) {
      p.classList.remove('active');
      if (k === cur) {
        var n = p;
        while (n && n !== document.body) { n.classList.remove('hidden'); if (n.style && n.style.display === 'none') n.style.display = ''; n = n.parentElement; }
        p.classList.add('active');
        p.style.display = 'block'; p.style.opacity = '1'; p.style.visibility = 'visible'; p.style.transform = 'none';
      } else { p.style.display = 'none'; }
    });
    ui.label.textContent = 'পেজ ' + (cur + 1) + ' / ' + pages.length;
    window.scrollTo(0, 0);
  }

  function enter() {
    if (editing) return;
    editing = true;
    snap();
    document.body.classList.add('ed-on');
    ui.launch.style.display = 'none'; ui.bar.style.display = 'flex'; ui.hint.style.display = 'block';
    document.querySelectorAll('[data-eid^="t"]').forEach(function (e) {
      if (e.tagName === 'BUTTON') return;
      e.setAttribute('contenteditable', 'true'); e.setAttribute('spellcheck', 'false');
    });
    show(0);
  }

  function leave() {
    editing = false;
    document.body.classList.remove('ed-on');
    document.querySelectorAll('[contenteditable]').forEach(function (e) { e.removeAttribute('contenteditable'); });
    restore();
    ui.bar.style.display = 'none'; ui.hint.style.display = 'none';
    ui.launch.style.display = isRecipient ? 'none' : '';
  }

  function save() {
    var cfg = collect();
    var nT = Object.keys(cfg.t).length, nI = Object.keys(cfg.i).length;
    var ok = saveLocal(cfg);
    leave();
    var msg = '✅ সেভ হয়েছে (' + nT + 'টি লেখা, ' + nI + 'টি ছবি বদল)। এবার নিচে "Generate Link" চাপুন।';
    if (nI) msg += ' ছবি শুধু এই ব্রাউজারে থাকবে।';
    if (!ok) msg = '⚠️ ছবি বড় হওয়ায় শুধু লেখা সেভ হয়েছে।';
    toast(msg, 6000);
  }

  // ---------- ক্লিক ইন্টারসেপ্ট ----------
  var modal;
  function askText(current, cb) {
    if (modal) modal.remove();
    modal = el('div', 'ed-ui ed-modal',
      '<div class="ed-modal-box"><div>বাটনের লেখা:</div><input type="text" maxlength="60"><div class="ed-row">' +
      '<button class="ed-btn ed-ghost" data-a="c">বাতিল</button><button class="ed-btn ed-main" data-a="o">ঠিক আছে</button></div></div>');
    var inp = modal.querySelector('input'); inp.value = current;
    modal.addEventListener('click', function (e) {
      var a = e.target.getAttribute && e.target.getAttribute('data-a');
      if (a === 'o') { cb(inp.value); modal.remove(); modal = null; }
      else if (a === 'c' || e.target === modal) { modal.remove(); modal = null; }
    });
    document.body.appendChild(modal); inp.focus(); inp.select();
  }

  function compress(file, max, q) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () {
        var img = new Image();
        img.onload = function () {
          var s = Math.min(1, max / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          res(c.toDataURL('image/jpeg', q));
        };
        img.onerror = rej; img.src = fr.result;
      };
      fr.onerror = rej; fr.readAsDataURL(file);
    });
  }

  function bindEvents() {
    document.addEventListener('click', function (e) {
      if (!editing) return;
      var t = e.target;
      if (t.closest && t.closest('.ed-ui')) return;
      var inPage = t.closest && pages.some(function (p) { return p.contains(t); });
      if (!inPage) return;
      var target = t.closest('[data-eid]');
      if (target && target.tagName === 'IMG') {
        e.preventDefault(); e.stopPropagation();
        ui.file.onchange = function () {
          var f = ui.file.files && ui.file.files[0]; if (!f) return;
          compress(f, 1000, 0.82).then(function (url) {
            var id = target.getAttribute('data-eid');
            target.removeAttribute('onerror'); target.src = url; editedImgs[id] = url;
          }).catch(function () { toast('ছবিটা পড়া যায়নি, অন্য ছবি দিন'); });
          ui.file.value = '';
        };
        ui.file.click(); return;
      }
      if (target && target.tagName === 'BUTTON') {
        e.preventDefault(); e.stopPropagation();
        askText(target.textContent, function (v) { if (v.trim()) target.textContent = v; });
        return;
      }
      // সাধারণ টেক্সট: ক্লিক অ্যাপের onclick-এ যেতে দেওয়া হবে না
      e.stopPropagation();
      if (!target) e.preventDefault();
    }, true);

    document.addEventListener('keydown', function (e) {
      if (editing && e.key === 'Enter' && e.target.isContentEditable) {
        e.preventDefault();
        var ws = getComputedStyle(e.target).whiteSpace;
        if (/pre|break-spaces/.test(ws)) document.execCommand('insertText', false, '\n');
      }
    }, true);
    document.addEventListener('paste', function (e) {
      if (editing && e.target.isContentEditable) {
        e.preventDefault();
        var txt = (e.clipboardData || window.clipboardData).getData('text');
        if (!/pre|break-spaces/.test(getComputedStyle(e.target).whiteSpace)) txt = txt.replace(/\s+/g, ' ');
        document.execCommand('insertText', false, txt);
      }
    }, true);
  }

  // ---------- জেনারেট করা লিংকে cfg যোগ ----------
  function hookGenerate() {
    var orig = window.generateLink;
    if (typeof orig !== 'function') return;
    window.generateLink = function () {
      var r = orig.apply(this, arguments);
      var box = document.getElementById('generated-url') || document.getElementById('share-link');
      if (box && box.value) {
        var s = shareParam();
        box.value = box.value.replace(/([?&])cfg=[^&]*/, '').replace(/[?&]$/, '');
        if (s) box.value += (box.value.indexOf('?') === -1 ? '?' : '&') + 'cfg=' + s;
      }
      return r;
    };
  }

  // ---------- init ----------
  function init() {
    prepare();
    applyCfg(loadCfg());
    buildUi();
    bindEvents();
    window.addEventListener('load', hookGenerate);
  }

  window.SurpriseEditor = {
    version: '0.1',
    collect: collect,
    // Firebase ইত্যাদি বসানোর জায়গা: cfg পেয়ে একটা শেয়ারযোগ্য URL ফেরত দিন
    publish: null
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
