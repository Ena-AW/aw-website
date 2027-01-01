// Visit counter for the admin's Analytics tab.
// Sends one small, anonymous note per page view to the website-track Edge Function:
// the page, the site the visitor came from, and the screen width. No cookies, nothing
// stored in the browser, no IP address kept (see the function). Skipped for browsers
// that ask not to be tracked (Global Privacy Control), automated browsers and local previews.
(function () {
  'use strict';

  var me = document.currentScript;
  var endpoint = me && me.getAttribute('data-endpoint');
  if (!endpoint || !/^https:\/\//.test(endpoint)) return;   // no Supabase in this build
  if (navigator.globalPrivacyControl || navigator.webdriver) return;
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;

  var sent = false;
  function send() {
    if (sent || document.visibilityState === 'prerender') return;
    sent = true;
    var ref = '';
    try { ref = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) { /* no referrer */ }
    if (ref === location.hostname) ref = '';   // moving around the site is not a source
    var q = new URLSearchParams(location.search);
    var body = JSON.stringify({
      p: location.pathname,
      r: ref,
      s: (q.get('utm_source') || '').slice(0, 60),
      w: Math.round(window.innerWidth || 0)
    });
    // text/plain keeps this a "simple" request: no preflight, and it survives the page closing
    var blob = new Blob([body], { type: 'text/plain' });
    if (!(navigator.sendBeacon && navigator.sendBeacon(endpoint, blob))) {
      fetch(endpoint, { method: 'POST', body: body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(function () {});
    }
  }

  var run = function () {
    if (document.visibilityState === 'visible') send();
    else document.addEventListener('visibilitychange', function once() {
      if (document.visibilityState === 'visible') { document.removeEventListener('visibilitychange', once); send(); }
    });
  };
  // Counting follows the visitor's cookie choice only if the Analytics switch is made to gate it:
  // replace run() below with window.awConsent.onAllow('analytics', run).
  run();
})();
