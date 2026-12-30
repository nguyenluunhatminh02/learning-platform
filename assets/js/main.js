/* ==========================================================================
   AIBook Learning Platform — main.js
   Dark mode toggle, progress tracking, copy-code buttons, TOC smooth scroll,
   lesson navigation. All state persisted in localStorage.
   ========================================================================== */
(function () {
  "use strict";

  /* ------------------------------------------------------------------------
     Storage helpers (safe: localStorage may throw in private mode)
     ---------------------------------------------------------------------- */
  var STORAGE_KEYS = {
    theme: "aibook:theme",
    progress: "aibook:progress",
  };

  function storageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (e) {
      /* quota or privacy mode — fail silently */
    }
  }

  /* ------------------------------------------------------------------------
     1. Dark mode toggle (persisted to localStorage)
     ---------------------------------------------------------------------- */
  function getPreferredTheme() {
    var saved = storageGet(STORAGE_KEYS.theme);
    if (saved === "light" || saved === "dark") return saved;
    if (
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
    ) {
      return "dark";
    }
    return "light";
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    var buttons = document.querySelectorAll("[data-theme-toggle]");
    buttons.forEach(function (btn) {
      btn.setAttribute(
        "aria-label",
        theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
      );
      btn.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
    });
  }

  function initTheme() {
    applyTheme(getPreferredTheme());

    document.querySelectorAll("[data-theme-toggle]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var current = document.documentElement.getAttribute("data-theme");
        var next = current === "dark" ? "light" : "dark";
        storageSet(STORAGE_KEYS.theme, next);
        applyTheme(next);
      });
    });

    // React to OS theme changes when the user has not chosen manually
    if (window.matchMedia) {
      var mq = window.matchMedia("(prefers-color-scheme: dark)");
      var onChange = function (e) {
        if (!storageGet(STORAGE_KEYS.theme)) {
          applyTheme(e.matches ? "dark" : "light");
        }
      };
      if (mq.addEventListener) mq.addEventListener("change", onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  }

  /* ------------------------------------------------------------------------
     2. Progress tracking (persisted to localStorage)
        - Lesson completion: checkbox .lesson-check[data-lesson-id]
        - Overall stats rendered into [data-progress-*] elements
     ---------------------------------------------------------------------- */
  function loadProgress() {
    var raw = storageGet(STORAGE_KEYS.progress);
    if (!raw) return {};
    try {
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveProgress(progress) {
    storageSet(STORAGE_KEYS.progress, JSON.stringify(progress));
  }

  function isDone(progress, id) {
    return !!progress[id];
  }

  function setDone(progress, id, done) {
    if (done) progress[id] = 1;
    else delete progress[id];
    return progress;
  }

  function countDone(progress) {
    return Object.keys(progress).length;
  }

  /** Unique lesson ids present in the document (rows and checkboxes may
      share the same id — count each lesson once). */
  function lessonIds() {
    var seen = {};
    var ids = [];
    document.querySelectorAll("[data-lesson-id]").forEach(function (el) {
      var id = el.getAttribute("data-lesson-id");
      if (id && !seen[id]) {
        seen[id] = true;
        ids.push(id);
      }
    });
    return ids;
  }

  function renderProgress() {
    var progress = loadProgress();

    document.querySelectorAll("[data-lesson-id]").forEach(function (el) {
      var id = el.getAttribute("data-lesson-id");
      var completed = isDone(progress, id);

      if (el.classList.contains("lesson-item")) {
        el.classList.toggle("is-done", completed);
      }
      if (el.classList.contains("lesson-check")) {
        el.checked = completed;
      }
    });

    var ids = lessonIds();
    var total = ids.length;
    var done = ids.filter(function (id) {
      return isDone(progress, id);
    }).length;

    var pct = total > 0 ? Math.round((done / total) * 100) : 0;

    setText("[data-progress-done]", String(done));
    setText("[data-progress-total]", String(total));
    setText("[data-progress-percent]", pct + "%");

    document.querySelectorAll("[data-progress-bar]").forEach(function (bar) {
      bar.style.width = pct + "%";
    });

    // Per-stage progress rows: data-stage-id="stage-01"
    document.querySelectorAll("[data-stage-progress]").forEach(function (row) {
      var stageId = row.getAttribute("data-stage-progress");
      var stageSeen = {};
      document
        .querySelectorAll('[data-lesson-id^="' + stageId + ':"]')
        .forEach(function (item) {
          stageSeen[item.getAttribute("data-lesson-id")] = true;
        });
      var stageIds = Object.keys(stageSeen);
      var stageTotal = stageIds.length;
      var stageDone = stageIds.filter(function (id) {
        return isDone(progress, id);
      }).length;
      var stagePct =
        stageTotal > 0 ? Math.round((stageDone / stageTotal) * 100) : 0;

      var bar = row.querySelector("[data-progress-bar]");
      if (bar) bar.style.width = stagePct + "%";
      var label = row.querySelector("[data-progress-percent]");
      if (label) label.textContent = stagePct + "%";
      var count = row.querySelector("[data-progress-count]");
      if (count) count.textContent = stageDone + "/" + stageTotal;
    });

    return { done: done, total: total, pct: pct };
  }

  function setText(selector, value) {
    document.querySelectorAll(selector).forEach(function (el) {
      el.textContent = value;
    });
  }

  function initProgress() {
    // Toggle completion via checkbox
    document.querySelectorAll(".lesson-check").forEach(function (box) {
      box.addEventListener("change", function () {
        var id = box.getAttribute("data-lesson-id");
        if (!id) return;
        var progress = loadProgress();
        setDone(progress, id, box.checked);
        saveProgress(progress);
        renderProgress();
      });
    });

    // "Mark all / reset" controls
    document.querySelectorAll("[data-progress-reset]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        saveProgress({});
        renderProgress();
      });
    });

    renderProgress();
  }

  /* ------------------------------------------------------------------------
     3. Copy code button functionality
        - Auto-wraps every bare <pre><code> in a .code-block with header
        - Adds a copy button to existing .code-block containers too
     ---------------------------------------------------------------------- */
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    // Fallback for older browsers / non-secure contexts
    return new Promise(function (resolve, reject) {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        resolve();
      } catch (e) {
        reject(e);
      } finally {
        document.body.removeChild(ta);
      }
    });
  }

  function flashCopied(btn) {
    var original = btn.textContent;
    btn.classList.add("is-copied");
    btn.textContent = "Copied!";
    setTimeout(function () {
      btn.classList.remove("is-copied");
      btn.textContent = original;
    }, 1600);
  }

  function buildCodeBlock(pre) {
    if (pre.parentElement && pre.parentElement.classList.contains("code-block")) {
      return pre.parentElement;
    }

    var wrapper = document.createElement("div");
    wrapper.className = "code-block";
    pre.parentNode.insertBefore(wrapper, pre);
    wrapper.appendChild(pre);

    var header = document.createElement("div");
    header.className = "code-block-header";

    var code = pre.querySelector("code");
    var lang =
      (code && (code.getAttribute("data-language") || code.className.match(/language-([\w+-]+)/)?.[1])) ||
      pre.getAttribute("data-language") ||
      "text";

    var langEl = document.createElement("span");
    langEl.className = "code-lang";
    langEl.textContent = lang;
    header.appendChild(langEl);

    var copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "copy-btn";
    copyBtn.textContent = "Copy";
    copyBtn.setAttribute("aria-label", "Copy code to clipboard");
    header.appendChild(copyBtn);

    wrapper.insertBefore(header, pre);
    return wrapper;
  }

  function attachCopyHandler(wrapper) {
    if (wrapper.dataset.copyReady === "1") return;
    wrapper.dataset.copyReady = "1";
    var btn = wrapper.querySelector(".copy-btn");
    var pre = wrapper.querySelector("pre");
    if (!btn || !pre) return;
    btn.addEventListener("click", function () {
      copyText(pre.innerText).then(
        function () {
          flashCopied(btn);
        },
        function () {
          btn.textContent = "Failed";
          setTimeout(function () {
            btn.textContent = "Copy";
          }, 1600);
        }
      );
    });
  }

  function initCodeBlocks() {
    // Wrap bare <pre> elements (skip ones already inside .code-block)
    document.querySelectorAll("pre").forEach(function (pre) {
      var wrapper = buildCodeBlock(pre);
      attachCopyHandler(wrapper);
    });

    // Pre-existing .code-block containers (static markup)
    document.querySelectorAll(".code-block").forEach(attachCopyHandler);
  }

  /* ------------------------------------------------------------------------
     4. Smooth scroll for table of contents
        - Click: smooth-scroll to heading with sticky-header offset
        - Scroll spy: highlight the active TOC link
     ---------------------------------------------------------------------- */
  function headerOffset() {
    var header = document.querySelector(".site-header");
    return (header ? header.offsetHeight : 60) + 16;
  }

  function scrollToId(id) {
    var target = document.getElementById(id);
    if (!target) return;
    var top =
      window.pageYOffset +
      target.getBoundingClientRect().top -
      headerOffset();
    var reduce =
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: top, behavior: reduce ? "auto" : "smooth" });
    // Move focus for keyboard/AT users without re-scrolling
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }

  function initToc() {
    var toc = document.querySelector(".toc");
    if (!toc) return;

    toc.querySelectorAll('a[href^="#"]').forEach(function (link) {
      link.addEventListener("click", function (e) {
        var id = decodeURIComponent(link.getAttribute("href").slice(1));
        if (!id || !document.getElementById(id)) return;
        e.preventDefault();
        scrollToId(id);
        history.replaceState(null, "", "#" + id);
      });
    });

    // Scroll spy
    var links = Array.prototype.slice.call(
      toc.querySelectorAll('a[href^="#"]')
    );
    if (!links.length || !("IntersectionObserver" in window)) return;

    var map = {};
    var targets = [];
    links.forEach(function (link) {
      var id = decodeURIComponent(link.getAttribute("href").slice(1));
      var el = document.getElementById(id);
      if (el) {
        map[id] = link;
        targets.push(el);
      }
    });

    var visible = new Set();
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        });

        var activeId = null;
        for (var i = 0; i < targets.length; i++) {
          if (visible.has(targets[i].id)) {
            activeId = targets[i].id;
            break;
          }
        }
        links.forEach(function (l) {
          l.classList.remove("is-active");
        });
        if (activeId && map[activeId]) {
          map[activeId].classList.add("is-active");
        }
      },
      { rootMargin: "-20% 0px -70% 0px", threshold: 0 }
    );

    targets.forEach(function (t) {
      observer.observe(t);
    });
  }

  /* ------------------------------------------------------------------------
     5. Navigation between lessons
        - Keyboard: Alt+Left / Alt+Right (and [ / ]) to move prev/next
        - Mobile nav drawer toggle
     ---------------------------------------------------------------------- */
  function initLessonNav() {
    var prev = document.querySelector(".lesson-nav .prev");
    var next = document.querySelector(".lesson-nav .next");

    document.addEventListener("keydown", function (e) {
      if (e.altKey && (e.key === "ArrowLeft" || e.key === "[")) {
        if (prev) {
          e.preventDefault();
          window.location.href = prev.getAttribute("href");
        }
      } else if (e.altKey && (e.key === "ArrowRight" || e.key === "]")) {
        if (next) {
          e.preventDefault();
          window.location.href = next.getAttribute("href");
        }
      }
    });
  }

  function initMobileNav() {
    var toggle = document.querySelector("[data-nav-toggle]");
    var nav = document.querySelector("#main-nav");
    if (!toggle || !nav) return;

    toggle.addEventListener("click", function () {
      var open = nav.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });

    // Close when a link inside is chosen
    nav.querySelectorAll("a").forEach(function (a) {
      a.addEventListener("click", function () {
        nav.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      });
    });

    // Close on Escape
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && nav.classList.contains("is-open")) {
        nav.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
        toggle.focus();
      }
    });
  }

  /* ------------------------------------------------------------------------
     6. Mark-current-page in nav (best effort, path based)
     ---------------------------------------------------------------------- */
  function initCurrentPage() {
    var path = window.location.pathname.replace(/\/+$/, "") || "/";
    var file = path.split("/").pop() || "index.html";

    document.querySelectorAll(".main-nav .nav-link").forEach(function (link) {
      var href = link.getAttribute("href") || "";
      var target = href.split("/").pop();
      if (
        target === file ||
        (file === "" && target === "index.html") ||
        (file === "index.html" && target === "index.html")
      ) {
        link.setAttribute("aria-current", "page");
      }
    });
  }

  /* ------------------------------------------------------------------------
     Boot
     ---------------------------------------------------------------------- */
  function boot() {
    initTheme();
    initMobileNav();
    initCodeBlocks();
    initToc();
    initLessonNav();
    initProgress();
    initCurrentPage();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
