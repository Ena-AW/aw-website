// Admin panel · Analytics.
// Visits to the public site, counted anonymously by assets/js/track.js and the
// website-track Edge Function into website.page_views. This tab reads the totals
// through website.analytics_summary() (staff only).
(function () {
  'use strict';

  var A = window.AWAdmin;
  if (!A) return;
  var sb = A.sb, esc = A.esc;

  var TZ = 'Europe/Lisbon';
  var RANGES = [['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['365', '12 months']];
  var range = '30';
  var DEVICE = { phone: 'Phone', tablet: 'Tablet', desktop: 'Computer', unknown: 'Unknown' };
  var countryName = (function () {
    try { var dn = new Intl.DisplayNames(['en'], { type: 'region' }); return function (c) { return dn.of(c) || c; }; }
    catch (e) { return function (c) { return c; }; }
  })();

  function today() { return new Date().toLocaleDateString('en-CA', { timeZone: TZ }); }   // YYYY-MM-DD
  function addDays(iso, n) {
    var d = new Date(iso + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function num(n) { return Number(n || 0).toLocaleString('en-GB'); }
  function dayLabel(iso, long) {
    return new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', long ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' });
  }
  function pageName(path) {
    if (path === '/' || path === '') return 'Home';
    var p = path.replace(/^\/|\/$/g, '');
    var fixed = { 'open-jobs': 'Open jobs', 'atleantalks': 'Atlean Talks', 'employer-solutions': 'Employer Solutions',
                  'about-us': 'About us', 'faq': 'FAQ', 'privacy-policy': 'Privacy Policy', 'terms-and-conditions': 'Terms and Conditions' };
    if (fixed[p]) return fixed[p];
    var words = p.split('/').pop().replace(/-/g, ' ');
    return (p.indexOf('jobs/') === 0 ? 'Job: ' : '') + words.charAt(0).toUpperCase() + words.slice(1);
  }

  function analyticsView(view) {
    view.innerHTML =
      '<div class="adm-head"><h1>Analytics</h1>' +
        '<div class="adm-seg" role="group" aria-label="Period">' +
          RANGES.map(function (r) { return '<button type="button" data-range="' + r[0] + '" aria-pressed="' + (r[0] === range) + '">' + r[1] + '</button>'; }).join('') +
        '</div>' +
      '</div>' +
      '<div class="ana" aria-live="polite"><p class="adm-loading">Loading…</p></div>' +
      '<p class="ana__foot">Counted without cookies and without storing IP addresses. A visitor is counted once per day. ' +
        'Bots, previews and browsers that ask not to be tracked are left out. Times are Lisbon time.</p>';

    view.querySelector('.adm-seg').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-range]');
      if (!b || b.getAttribute('aria-pressed') === 'true') return;
      range = b.dataset.range;
      view.querySelectorAll('.adm-seg button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      load();
    });

    function load() {
      var box = view.querySelector('.ana');
      box.classList.add('is-busy');
      var to = today(), days = Number(range), from = addDays(to, -(days - 1));
      var prevTo = addDays(from, -1), prevFrom = addDays(prevTo, -(days - 1));
      Promise.all([
        sb.rpc('analytics_summary', { p_from: from, p_to: to }),
        sb.rpc('analytics_summary', { p_from: prevFrom, p_to: prevTo })
      ]).then(function (res) {
        box.classList.remove('is-busy');
        var err = res[0].error || res[1].error;
        if (err) {
          box.innerHTML = '<p class="adm-note">' + esc(/analytics_summary|function/.test(err.message || '')
            ? 'Analytics is not set up in the database yet. Run the SQL file supabase/migrations/20270101190000_website_analytics.sql in Supabase, then deploy the website-track function.'
            : A.friendly(err)) + '</p>';
          return;
        }
        draw(box, res[0].data || {}, res[1].data || {}, days);
      });
    }
    load();
  }

  function change(now, before) {
    if (!before) return now ? '<span class="ana__chg ana__chg--up">New</span>' : '';
    var pct = Math.round((now - before) / before * 100);
    if (pct === 0) return '<span class="ana__chg">Same as before</span>';
    return '<span class="ana__chg ana__chg--' + (pct > 0 ? 'up' : 'down') + '">' + (pct > 0 ? '\u25B2 ' : '\u25BC ') + Math.abs(pct) + '%</span>';
  }

  function chart(days) {
    var max = Math.max.apply(null, days.map(function (d) { return d.visitors; }).concat([1]));
    var step = max <= 5 ? 1 : Math.pow(10, Math.floor(Math.log10(max))) * (max / Math.pow(10, Math.floor(Math.log10(max))) > 5 ? 2 : 1);
    var top = Math.ceil(max / step) * step;
    // 12 months: bars by week, so they stay readable
    var groups = days;
    if (days.length > 120) {
      groups = [];
      for (var i = 0; i < days.length; i += 7) {
        var w = days.slice(i, i + 7);
        groups.push({ day: w[0].day, end: w[w.length - 1].day,
          visitors: w.reduce(function (s, d) { return s + d.visitors; }, 0), views: w.reduce(function (s, d) { return s + d.views; }, 0) });
      }
      max = Math.max.apply(null, groups.map(function (d) { return d.visitors; }).concat([1]));
      step = Math.pow(10, Math.floor(Math.log10(max))) * (max / Math.pow(10, Math.floor(Math.log10(max))) > 5 ? 2 : 1);
      top = Math.ceil(max / step) * step;
    }
    var ticks = [];
    for (var t = 0; t <= top; t += step) ticks.push(t);
    var labelEvery = Math.ceil(groups.length / 8);
    return '<div class="ana__chart" role="img" aria-label="Visitors per ' + (groups === days ? 'day' : 'week') + '">' +
      '<div class="ana__axis" aria-hidden="true">' + ticks.slice().reverse().map(function (t) { return '<span>' + num(t) + '</span>'; }).join('') + '</div>' +
      '<div class="ana__plot">' +
        ticks.map(function (t) { return '<i class="ana__grid" style="bottom:' + (t / top * 100) + '%"></i>'; }).join('') +
        '<div class="ana__bars">' + groups.map(function (d, i) {
          var tip = (d.end ? dayLabel(d.day) + ' – ' + dayLabel(d.end) : dayLabel(d.day, true)) + ': ' + num(d.visitors) + ' visitors, ' + num(d.views) + ' page views';
          return '<div class="ana__bar" tabindex="0" title="' + esc(tip) + '" aria-label="' + esc(tip) + '">' +
            '<b style="height:' + (d.visitors / top * 100) + '%"></b>' +
            (i % labelEvery === 0 ? '<small>' + dayLabel(d.day) + '</small>' : '') + '</div>';
        }).join('') + '</div>' +
      '</div>' +
    '</div>';
  }

  function table(title, rows, label, total) {
    var max = Math.max.apply(null, rows.map(function (r) { return r.n; }).concat([1]));
    return '<section class="adm-card ana__card"><div class="adm-card__head"><h2>' + title + '</h2><span class="ana__col">' + label + '</span></div>' +
      (rows.length ? '<ol class="ana__rows">' + rows.map(function (r) {
        return '<li><span class="ana__fill" style="width:' + (r.n / max * 100) + '%"></span>' +
          '<span class="ana__name">' + (r.href ? '<a href="' + esc(r.href) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a>' : esc(r.name)) +
          (r.sub ? '<small>' + esc(r.sub) + '</small>' : '') + '</span>' +
          '<span class="ana__n">' + num(r.n) + (total ? ' <small>' + Math.round(r.n / total * 100) + '%</small>' : '') + '</span></li>';
      }).join('') + '</ol>' : '<p class="ana__none">Nothing yet for this period.</p>') +
    '</section>';
  }

  function draw(box, d, prev, days) {
    var visitors = d.visitors || 0;
    box.innerHTML =
      '<div class="ana__stats">' +
        stat('Visitors', d.visitors, prev.visitors) +
        stat('Page views', d.views, prev.views) +
        stat('Job page views', d.job_views, prev.job_views) +
        stat('Pages per visitor', visitors ? (d.views / visitors).toFixed(1) : '0', null, true) +
      '</div>' +
      '<section class="adm-card"><div class="adm-card__head"><h2>Visitors</h2><span class="ana__col">per ' + (days > 120 ? 'week' : 'day') + ' · changes above compare with the ' + days + ' days before</span></div>' +
        chart(d.days || []) + '</section>' +
      '<div class="ana__two">' +
        table('Top pages', (d.pages || []).map(function (p) {
          return { name: pageName(p.path), sub: p.path, n: p.views, href: A.SITE.replace(/\/$/, '') + p.path };
        }), 'Views') +
        table('Where visitors came from', (d.sources || []).map(function (s) { return { name: s.name, n: s.visitors }; }), 'Visitors', visitors) +
        table('Devices', (d.devices || []).map(function (s) { return { name: DEVICE[s.name] || s.name, n: s.visitors }; }), 'Visitors', visitors) +
        table('Countries', (d.countries || []).map(function (s) { return { name: countryName(s.name), n: s.visitors }; }), 'Visitors', visitors) +
      '</div>';
  }
  function stat(label, value, before, raw) {
    return '<div class="adm-card ana__stat"><span>' + label + '</span><b>' + (raw ? esc(String(value)) : num(value)) + '</b>' +
      (before == null ? '' : change(value || 0, before || 0)) + '</div>';
  }

  A.views.analytics = function () { return analyticsView; };
})();
