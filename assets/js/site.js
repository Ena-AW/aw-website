// Shared behaviour for every page: the mobile menu.
(function () {
  'use strict';

  var header = document.querySelector('.site-header');
  var button = header && header.querySelector('.site-menu-btn');
  var nav = header && header.querySelector('.site-nav');
  if (!button || !nav) return;

  function setOpen(open) {
    header.classList.toggle('is-open', open);
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
    button.querySelector('.site-vh').textContent = open ? 'Close menu' : 'Menu';
  }

  // Respond on press, not on release: the menu answers as soon as the finger lands.
  button.addEventListener('click', function () {
    setOpen(button.getAttribute('aria-expanded') !== 'true');
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && header.classList.contains('is-open')) {
      setOpen(false);
      button.focus();
    }
  });
  document.addEventListener('click', function (e) {
    if (header.classList.contains('is-open') && !header.contains(e.target)) setOpen(false);
  });
  // Close when the layout goes back to desktop, so the menu never gets stuck open.
  var desktop = window.matchMedia('(min-width: 62rem)');
  var onChange = function () { if (desktop.matches) setOpen(false); };
  if (desktop.addEventListener) desktop.addEventListener('change', onChange);

  // The header sticks to the top; once the page moves under it, a soft line separates the two.
  var ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(function () {
      header.classList.toggle('is-scrolled', window.scrollY > 4);
      ticking = false;
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
})();

// Smooth scrolling for mouse wheels and trackpads (Lenis, in assets/vendor/lenis).
// Touch screens keep their native scrolling, and nothing changes for people who
// ask the system for less motion. Loaded after the page so it never delays it.
(function () {
  'use strict';

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  var coarse = window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)');
  if (!window.requestAnimationFrame || (reduce && reduce.matches) || (coarse && coarse.matches)) return;

  var root = document.documentElement.getAttribute('data-root') || './';
  var script = document.createElement('script');
  script.src = root + 'assets/vendor/lenis/lenis.min.js';
  script.async = true;
  script.onload = function () {
    if (!window.Lenis) return;
    var lenis = new window.Lenis({
      lerp: 0.12,              // how quickly the page catches up with the wheel (higher = snappier)
      wheelMultiplier: 1,
      autoRaf: true,
      anchors: false,          // in-page links are handled below, so they stop under the sticky header
      allowNestedScroll: true  // lists and panels with their own scroll keep it
    });
    window.awLenis = lenis;

    // In-page links (#contact, #who-we-are) glide too, and stop where the browser would:
    // below the sticky header (scroll-padding-top on <html>) plus the target's own scroll-margin-top.
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target.closest && e.target.closest('a[href*="#"]');
      if (!a || a.target || a.origin !== location.origin || a.pathname !== location.pathname || a.search !== location.search) return;
      var hash = a.hash;
      var target = (!hash || hash === '#' || hash === '#top') ? 0 : document.getElementById(decodeURIComponent(hash.slice(1)));
      if (target === null) return;
      e.preventDefault();
      var offset = 0;
      if (target !== 0) {
        offset = -((parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) +
                   (parseFloat(getComputedStyle(target).scrollMarginTop) || 0));
      }
      lenis.scrollTo(target, { offset: offset });
      if (hash && hash !== '#' && history.pushState) history.pushState(null, '', hash);
      if (target !== 0 && a.classList.contains('site-skip')) target.focus({ preventScroll: true });
    });
    if (reduce && reduce.addEventListener) {
      reduce.addEventListener('change', function () { if (reduce.matches) lenis.destroy(); });
    }
  };
  document.head.appendChild(script);
})();
