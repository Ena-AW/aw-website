// International Recruitment Consultant page (src/templates/job-recruiter.html):
// the film (landscape on desktop, vertical on phones and tablets), the film
// growing into place as you scroll, the statement that lights up word by word,
// the topic picker and reveal-on-scroll. The apply form is job.js.
(function () {
  'use strict';
  var page = document.querySelector('.aw-rc');
  if (!page) return;
  page.classList.add('is-js');

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var wide = window.matchMedia('(min-width: 64rem)');   // desktop: the landscape film

  // ==========================================================================
  // The film
  // ==========================================================================
  var film = page.querySelector('[data-film]');
  var video = film && film.querySelector('video');
  var playBtn = film && film.querySelector('[data-film-play]');
  var soundBtn = film && film.querySelector('[data-film-sound]');
  var userPaused = false, inView = true;

  function pick() {
    if (!video) return;
    var kind = wide.matches ? 'wide' : 'tall';
    if (video.getAttribute('data-kind') === kind) return;
    var t = video.currentTime || 0, wasPlaying = !video.paused;
    video.setAttribute('data-kind', kind);
    video.poster = video.getAttribute('data-poster-' + kind);
    video.src = video.getAttribute('data-src-' + kind);
    if (t) video.currentTime = t;   // same 21-second film in both cuts: carry on where it was
    if (wasPlaying || (!userPaused && !reduce.matches && inView)) play();
  }
  function play() {
    var p = video.play();
    if (p && p.catch) p.catch(function () { showPaused(true); });
  }
  function showPaused(paused) {
    playBtn.classList.toggle('is-paused', paused);
    playBtn.setAttribute('aria-label', paused ? 'Play the film' : 'Pause the film');
  }
  if (video) {
    // With reduced motion the film waits for a tap on Play.
    userPaused = reduce.matches;
    video.addEventListener('play', function () { showPaused(false); });
    video.addEventListener('pause', function () { showPaused(true); });
    showPaused(true);
    pick();
    if (wide.addEventListener) wide.addEventListener('change', pick); else wide.addListener(pick);

    playBtn.addEventListener('click', function () {
      if (video.paused) { userPaused = false; play(); } else { userPaused = true; video.pause(); }
    });
    soundBtn.addEventListener('click', function () {
      video.muted = !video.muted;
      soundBtn.setAttribute('aria-pressed', String(!video.muted));
      soundBtn.setAttribute('aria-label', video.muted ? 'Turn the sound on' : 'Turn the sound off');
      if (!video.muted && video.paused) { userPaused = false; play(); }
    });
    // Only plays while you can see it (saves battery and data).
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        inView = entries[0].isIntersecting;
        if (!inView && !video.paused) video.pause();
        else if (inView && video.paused && !userPaused) play();
      }, { threshold: 0.25 }).observe(video);
    }
  }

  // Desktop: the film grows from 86% to full width as it scrolls into place.
  var frame = film && film.querySelector('[data-film-frame]');
  var growQueued = false;
  function grow() {
    growQueued = false;
    if (!frame || !wide.matches || reduce.matches) { if (frame) frame.style.setProperty('--grow', '1'); return; }
    var r = film.getBoundingClientRect(), vh = window.innerHeight;
    // 0 when the film's top is at the bottom of the screen, 1 when it reaches a third of the way down
    var g = (vh - r.top) / (vh * 0.67);
    frame.style.setProperty('--grow', Math.max(0, Math.min(1, g)).toFixed(4));
  }

  // ==========================================================================
  // The statement: each word lights up as the line reaches the middle of the screen
  // ==========================================================================
  var words = [];
  var statement = page.querySelector('[data-words]');
  if (statement) {
    var text = statement.textContent.trim().split(/\s+/);
    statement.setAttribute('aria-label', statement.textContent.trim());
    statement.textContent = '';
    text.forEach(function (w, i) {
      var s = document.createElement('span');
      s.className = 'aw-rc-w';
      s.setAttribute('aria-hidden', 'true');
      s.textContent = w;
      statement.appendChild(s);
      if (i < text.length - 1) statement.appendChild(document.createTextNode(' '));
      words.push(s);
    });
  }
  function light() {
    if (!words.length) return;
    var r = statement.getBoundingClientRect(), vh = window.innerHeight;
    // the whole statement is lit between its top reaching 80% and its bottom reaching 55% of the screen
    var start = vh * 0.8, end = vh * 0.55;
    var p = (start - r.top) / Math.max(1, (start - end) + r.height);
    var n = reduce.matches ? words.length : Math.round(Math.max(0, Math.min(1, p)) * words.length);
    for (var i = 0; i < words.length; i++) words[i].classList.toggle('is-lit', i < n);
  }

  function onScroll() {
    if (growQueued) return;
    growQueued = true;
    requestAnimationFrame(function () { grow(); light(); });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  grow(); light();

  // ==========================================================================
  // Topic picker (tabs: arrows, Home and End move between them)
  // ==========================================================================
  [].forEach.call(page.querySelectorAll('[data-picker]'), function (picker) {
    var tabs = [].slice.call(picker.querySelectorAll('[role="tab"]'));
    function select(tab, focus) {
      if (focus) tab.focus();
      if (tab.getAttribute('aria-selected') === 'true') return;
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        var panel = document.getElementById(t.getAttribute('aria-controls'));
        panel.hidden = !on;
        if (on) { panel.classList.remove('is-in'); void panel.offsetWidth; panel.classList.add('is-in'); }
      });
      // keep the chosen topic in view in the scrolling bar (phones)
      var bar = tab.parentNode;
      var left = tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
      bar.scrollTo({ left: left, behavior: reduce.matches ? 'auto' : 'smooth' });
    }
    tabs.forEach(function (tab, i) {
      // respond on press, not on release
      tab.addEventListener('pointerdown', function (e) { if (e.button === 0) select(tab, false); });
      tab.addEventListener('click', function () { select(tab, false); });
      tab.addEventListener('keydown', function (e) {
        var j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (j === undefined) return;
        e.preventDefault();
        select(tabs[(j + tabs.length) % tabs.length], true);
      });
    });
  });

  // ==========================================================================
  // Reveal on scroll (items in a row follow each other by 80 ms)
  // ==========================================================================
  var items = [].slice.call(page.querySelectorAll('.rv'));
  if (!('IntersectionObserver' in window) || reduce.matches) {
    items.forEach(function (el) { el.classList.add('is-in'); });
  } else {
    items.forEach(function (el) {
      var sibs = el.parentNode ? [].slice.call(el.parentNode.children).filter(function (c) { return c.classList.contains('rv'); }) : [];
      var k = sibs.indexOf(el);
      if (k > 0 && el.parentNode.matches('ul, ol')) el.style.setProperty('--d', Math.min(k, 6) * 0.08 + 's');
    });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    items.forEach(function (el) { io.observe(el); });
  }
})();
