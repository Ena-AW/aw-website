// Cookie consent: the banner on a visitor's first visit, and the "Cookie settings" link in the footer.
//
// Essential storage (Turnstile on the forms, this choice itself) is always on.
// Optional groups stay off until the visitor allows them. To add a tool later, such as analytics,
// load it only through consent, either in HTML:
//   <script type="text/plain" data-consent="analytics" src="https://…"></script>
// or in JavaScript:
//   window.awConsent.onAllow('analytics', function () { … });
// and list what it sets in the Privacy Policy (#cookies).
(function () {
  'use strict';

  var KEY = 'aw-consent';
  var VERSION = 1;                         // raise when the optional groups change, so everyone is asked again
  var MAX_AGE = 365 * 24 * 60 * 60 * 1000; // ask again after 12 months
  var GROUPS = [
    { id: 'analytics', name: 'Analytics', text: 'Analytics tools from other companies, such as Google Analytics. Not used on the site today; if we add one, it only runs when this is on.' },
    { id: 'marketing', name: 'Marketing', text: 'Measures our job ads on social networks. Not used on the site today; if we add it, it only runs when this is on.' }
  ];

  var root = document.documentElement.getAttribute('data-root') || '/';
  var listeners = {};
  var state = read();
  var box, lastFocus;

  function read() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.v === VERSION && Date.now() - s.t < MAX_AGE) return s;
    } catch (e) { /* private mode or bad data: ask again */ }
    return null;
  }
  function save(choice) {
    var prev = state;
    state = { v: VERSION, t: Date.now(), g: choice };
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* the choice holds for this page only */ }
    var withdrawn = prev && GROUPS.some(function (g) { return prev.g[g.id] && !choice[g.id]; });
    if (withdrawn) { window.location.reload(); return; }   // a tool that already ran can only be stopped by a fresh page
    apply();
  }
  function has(id) { return !!(state && state.g && state.g[id]); }

  function apply() {
    GROUPS.forEach(function (g) {
      if (!has(g.id)) return;
      document.querySelectorAll('script[type="text/plain"][data-consent="' + g.id + '"]').forEach(function (old) {
        var s = document.createElement('script');
        for (var i = 0; i < old.attributes.length; i++) {
          var a = old.attributes[i];
          if (a.name !== 'type' && a.name !== 'data-consent') s.setAttribute(a.name, a.value);
        }
        s.text = old.text;
        old.parentNode.replaceChild(s, old);
      });
      (listeners[g.id] || []).splice(0).forEach(function (fn) { try { fn(); } catch (e) { /* one tool never stops another */ } });
    });
  }

  window.awConsent = {
    has: has,
    onAllow: function (id, fn) { if (has(id)) fn(); else (listeners[id] = listeners[id] || []).push(fn); },
    open: function () { show(true); }
  };

  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }

  function build() {
    box = el('section', 'aw-consent');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'false');
    box.setAttribute('aria-labelledby', 'aw-consent-title');
    box.setAttribute('aria-describedby', 'aw-consent-text');

    var rows = GROUPS.map(function (g) {
      return '<li class="aw-consent__row">' +
        '<label class="aw-consent__switch"><input type="checkbox" name="' + g.id + '"><span aria-hidden="true"></span>' +
        '<b>' + g.name + '</b></label><p>' + g.text + '</p></li>';
    }).join('');

    box.innerHTML =
      '<h2 class="aw-consent__title" id="aw-consent-title">Cookies on atleanworld.com</h2>' +
      '<p class="aw-consent__text" id="aw-consent-text">We use only what the site needs to work and to protect our forms from spam. ' +
        'Optional cookies stay off unless you allow them. <a href="' + root + 'privacy-policy/#cookies">Read more</a></p>' +
      '<form class="aw-consent__prefs" hidden>' +
        '<ul class="aw-consent__list" role="list">' +
          '<li class="aw-consent__row"><label class="aw-consent__switch"><input type="checkbox" checked disabled><span aria-hidden="true"></span>' +
          '<b>Essential</b><small>Always on</small></label><p>Keeps forms safe from bots (Cloudflare Turnstile) and remembers this choice.</p></li>' +
          rows +
        '</ul>' +
      '</form>' +
      '<div class="aw-consent__actions">' +
        '<button type="button" class="aw-consent__btn" data-act="reject">Reject optional</button>' +
        '<button type="button" class="aw-consent__btn" data-act="prefs" aria-expanded="false">Choose</button>' +
        '<button type="button" class="aw-consent__btn" data-act="save" hidden>Save choices</button>' +
        '<button type="button" class="aw-consent__btn aw-consent__btn--main" data-act="accept">Accept all</button>' +
      '</div>';

    box.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]');
      if (!b) return;
      var act = b.getAttribute('data-act');
      if (act === 'prefs') return showPrefs(true);
      var choice = {};
      GROUPS.forEach(function (g) {
        choice[g.id] = act === 'accept' ? true : act === 'save' ? box.querySelector('input[name="' + g.id + '"]').checked : false;
      });
      hide();
      save(choice);
    });
    box.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state) hide();   // before a first choice the banner stays until one is made
    });
    document.body.appendChild(box);
  }

  function showPrefs(open) {
    box.querySelector('.aw-consent__prefs').hidden = !open;
    box.querySelector('[data-act="prefs"]').hidden = open;
    box.querySelector('[data-act="prefs"]').setAttribute('aria-expanded', open ? 'true' : 'false');
    box.querySelector('[data-act="save"]').hidden = !open;
    box.classList.toggle('is-prefs', open);
    if (open) box.querySelector('.aw-consent__prefs input:not([disabled])').focus();
  }

  function show(withPrefs) {
    if (!box) build();
    GROUPS.forEach(function (g) { box.querySelector('input[name="' + g.id + '"]').checked = has(g.id); });
    showPrefs(!!withPrefs);
    lastFocus = document.activeElement;
    box.classList.add('is-open');
  }
  function hide() {
    if (!box) return;
    box.classList.remove('is-open');
    if (lastFocus && lastFocus !== document.body && lastFocus.focus) lastFocus.focus();
  }

  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-consent-open]');
    if (!a) return;
    e.preventDefault();
    show(true);
  });

  if (state) apply();
  else show(false);
})();
