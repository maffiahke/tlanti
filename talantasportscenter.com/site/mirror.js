(function () {
    var root = (function () {
        try {
            var s = document.currentScript ? document.currentScript.src : "";
            var i = s.indexOf("/site/mirror.js");
            if (i >= 0) {
                return s.slice(0, i) + "/talantasportscity.com/brand/stadium/";
            }
        } catch (err) {}
        return "/talantasportscity.com/brand/stadium/";
    })();
    var photos = [
        { test: /upper tier|around the pitch/i, file: "bowl" },
        { test: /stands|two tiers/i, file: "stands" }
    ];

    function themeClick() {
        var btn = document.querySelector("[data-testid='theme-toggle']");
        if (!btn) {
            return;
        }
        if (document.documentElement.getAttribute("data-theme") === "dark") {
            btn.setAttribute("aria-label", "Switch to light theme");
        }
        btn.addEventListener("click", function () {
            var dark = document.documentElement.getAttribute("data-theme") === "dark";
            if (dark) {
                document.documentElement.setAttribute("data-theme", "light");
                try { localStorage.setItem("tsc-theme", "light"); } catch (err) {}
                btn.setAttribute("aria-label", "Switch to dark theme");
            } else {
                document.documentElement.setAttribute("data-theme", "dark");
                try { localStorage.setItem("tsc-theme", "dark"); } catch (err) {}
                btn.setAttribute("aria-label", "Switch to light theme");
            }
        });
    }

    function fillSlide(slide) {
        if (slide.querySelector("img")) {
            return;
        }
        var label = slide.getAttribute("aria-label") || "";
        var span = slide.querySelector("[role='img']");
        var alt = span ? (span.getAttribute("aria-label") || "") : "";
        var i;
        for (i = 0; i < photos.length; i++) {
            if (photos[i].test.test(alt) || photos[i].test.test(label)) {
                var img = document.createElement("img");
                img.src = root + photos[i].file + "-1200.webp";
                img.srcset = root + photos[i].file + "-640.webp 640w, " + root + photos[i].file + "-1200.webp 1200w";
                img.sizes = "(min-width: 900px) 480px, 100vw";
                img.alt = alt;
                img.width = 1200;
                img.height = 800;
                img.draggable = false;
                img.className = "h-full w-full select-none object-cover";
                if (span) {
                    span.parentNode.replaceChild(img, span);
                } else {
                    slide.appendChild(img);
                }
                return;
            }
        }
    }

    function carousel() {
        var shots = document.querySelectorAll("[aria-label^='Show photo']");
        var track = document.querySelector("[data-testid='stadium-carousel-track']");
        if (!shots.length || !track) {
            return;
        }
        var slides = document.querySelectorAll("[data-testid='stadium-slide']");
        var i;
        for (i = 0; i < slides.length; i++) {
            fillSlide(slides[i]);
        }
        function show(index) {
            track.style.transform = "translateX(calc(" + (-index * 100) + "% + 0px))";
            var n;
            for (n = 0; n < shots.length; n++) {
                if (n === index) {
                    shots[n].setAttribute("aria-current", "true");
                } else {
                    shots[n].removeAttribute("aria-current");
                }
            }
            for (n = 0; n < slides.length; n++) {
                if (n === index) {
                    slides[n].removeAttribute("aria-hidden");
                    slides[n].removeAttribute("inert");
                } else {
                    slides[n].setAttribute("aria-hidden", "true");
                    slides[n].setAttribute("inert", "");
                }
            }
        }
        for (i = 0; i < shots.length; i++) {
            (function (index) {
                shots[index].addEventListener("click", function () {
                    show(index);
                });
            })(i);
        }
    }

    function helpSearch() {
        var input = document.getElementById("help-q");
        if (!input) {
            return;
        }
        input.addEventListener("input", function () {
            var q = input.value.replace(/^\s+|\s+$/g, "").toLowerCase();
            var items = document.querySelectorAll("details");
            var shown = 0;
            var i;
            for (i = 0; i < items.length; i++) {
                var hit = q === "" || items[i].textContent.toLowerCase().indexOf(q) !== -1;
                items[i].style.display = hit ? "" : "none";
                if (hit) {
                    shown++;
                }
            }
        });
    }

    function menu() {
        var btn = document.querySelector("[data-testid='menu-button']");
        if (!btn) {
            return;
        }
        var panel = document.getElementById("site-menu");
        if (!panel) {
            panel = document.createElement("div");
            panel.id = "site-menu";
            panel.setAttribute("hidden", "");
            panel.style.cssText = "background:#F6F4F0;color:#14121A;padding:12px 16px;display:flex;flex-direction:column;gap:8px";
            var links = document.querySelectorAll("header a, nav a");
            var seen = {};
            var i;
            for (i = 0; i < links.length; i++) {
                var href = links[i].getAttribute("href");
                var text = links[i].textContent.replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
                if (!href || !text || seen[href] || text.length > 40) {
                    continue;
                }
                seen[href] = true;
                var a = document.createElement("a");
                a.href = href;
                a.textContent = text;
                a.style.cssText = "font-weight:700;text-decoration:none;color:inherit;padding:8px 0";
                panel.appendChild(a);
            }
            btn.parentNode.insertBefore(panel, btn.nextSibling);
        }
        btn.addEventListener("click", function () {
            var open = btn.getAttribute("aria-expanded") === "true";
            btn.setAttribute("aria-expanded", open ? "false" : "true");
            if (open) {
                panel.setAttribute("hidden", "");
            } else {
                panel.removeAttribute("hidden");
            }
        });
    }

    themeClick();
    carousel();
    helpSearch();
    menu();
})();
