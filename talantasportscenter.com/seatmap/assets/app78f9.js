(function () {
  var SVGNS = "http://www.w3.org/2000/svg";
  var sections = BOOT.sections;
  var byId = {};
  sections.forEach(function (s) { byId[s.id] = s; });

  var app = {
    human: !!BOOT.human,
    qty: BOOT.qty || 2,
    sort: "price",
    level: 0,
    phase: null,
    open: {},
    mode: BOOT.hold ? "pay" : "browse",
    user: BOOT.user,
    hold: BOOT.hold,
    proposal: null,
    pick: [],
    sectionId: null,
    grid: null,
    orders: BOOT.orders || [],
    skew: (BOOT.now * 1000) - Date.now(),
    booted: false,
    paying: false
  };

  var cam = { x: 0, y: 0, w: 1100, h: 820 };
  var toastTimer = null;
  var pollTimer = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function kes(n) {
    return "KES " + Number(n).toLocaleString("en-KE");
  }
  function nowMs() { return Date.now() + app.skew; }
  function toast(msg) {
    var el = $("toast");
    el.textContent = msg;
    el.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("on"); }, 3200);
  }
  function copyField(input, btn) {
    var text = input ? input.value : "";
    function done() {
      btn.textContent = "Copied";
      setTimeout(function () { btn.textContent = "Copy"; }, 1500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () {
        input.focus();
        input.select();
        try { document.execCommand("copy"); } catch (err) {}
        done();
      });
      return;
    }
    input.focus();
    input.select();
    try { document.execCommand("copy"); } catch (err) {}
    done();
  }
  function showCryptoPay(data) {
    app.cryptoPay = data;
    $("crypto-amount").value = data.amount || "";
    $("crypto-coin").textContent = data.coin || "";
    $("crypto-network").textContent = data.network || "";
    $("crypto-address").value = data.address || "";
    var memoRow = $("crypto-memo-row");
    if (data.memo) {
      memoRow.hidden = false;
      $("crypto-memo").value = data.memo;
    } else {
      memoRow.hidden = true;
      $("crypto-memo").value = "";
    }
    $("crypto-ref").textContent = data.reference || "";
    $("crypto-modal").hidden = false;
    paintPay();
  }
  function post(action, extra) {
    var body = { action: action, csrf: BOOT.csrf };
    if (extra) {
      Object.keys(extra).forEach(function (k) { body[k] = extra[k]; });
    }
    return fetch("/seatmap/api.php", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json();
    }).catch(function () {
      return { ok: false, error: "The page could not reach the server." };
    });
  }

  function statusLine(s) {
    if (s.status === "available") return s.left === 1 ? "1 seat left" : s.left + " seats left";
    if (s.status === "soldout") return "Sold out";
    if (s.status === "soon") return "Selling soon";
    if (s.status === "closed") return s.note || "Not for sale";
    return "Not yet on sale";
  }
  function visual(s) {
    var ids = selectedSectionIds();
    if (ids[s.id]) return "selected";
    if (s.mine) return "mine";
    return s.status;
  }
  function selectedSeats() {
    if (app.hold) return app.hold.seats;
    if (app.mode === "seats" && app.pick.length) return app.pick;
    if (app.proposal) return app.proposal.seats;
    return [];
  }
  function selectedSectionIds() {
    var ids = {};
    selectedSeats().forEach(function (s) { ids[s.section] = true; });
    return ids;
  }
  function labelKey(s) {
    var n = parseInt(s.label, 10);
    return isNaN(n) ? 10000 : n;
  }
  function rank(status) {
    if (status === "available") return 0;
    if (status === "soon") return 1;
    if (status === "soldout") return 2;
    return 3;
  }

  function drawSections() {
    var g = $("secs");
    sections.forEach(function (s) {
      var node = document.createElementNS(SVGNS, "g");
      node.setAttribute("class", "sec");
      node.setAttribute("data-id", s.id);
      node.setAttribute("role", "button");
      node.setAttribute("tabindex", "0");
      var path = document.createElementNS(SVGNS, "path");
      path.setAttribute("d", s.path);
      if (s.mark) node.setAttribute("data-mark", s.mark);
      var text = document.createElementNS(SVGNS, "text");
      text.setAttribute("x", s.lx);
      text.setAttribute("y", s.ly);
      var size = 11;
      if (s.kind === "skybox") size = 8;
      if (s.label.length > 6) size = 8;
      if (s.label.length > 9) size = 7;
      text.setAttribute("font-size", size);
      text.textContent = s.label;
      node.appendChild(path);
      node.appendChild(text);
      node.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          chooseSection(s.id);
        }
      });
      g.appendChild(node);
      s.node = node;
    });
  }

  function paint() {
    sections.forEach(function (s) {
      var dim = false;
      if (app.level && s.level !== app.level) dim = true;
      if (app.phase && s.phase !== app.phase) dim = true;
      s.node.setAttribute("data-status", visual(s));
      s.node.classList.toggle("is-dim", dim);
      var bits = [s.name, s.note, statusLine(s)];
      if (s.status === "available") bits.push(kes(s.price));
      s.node.setAttribute("aria-label", bits.filter(Boolean).join(", "));
    });
    var buttons = document.querySelectorAll("#tiers button");
    for (var i = 0; i < buttons.length; i++) {
      var level = parseInt(buttons[i].getAttribute("data-level"), 10);
      var pressed = app.level === 0 || app.level === level;
      buttons[i].setAttribute("aria-pressed", pressed ? "true" : "false");
    }
  }

  function applyCam() {
    $("bowl").setAttribute("viewBox", cam.x + " " + cam.y + " " + cam.w + " " + cam.h);
  }
  function frame(w) {
    var h = w * 820 / 1100;
    return { x: 550 - w / 2, y: 410 - h / 2, w: w, h: h };
  }
  function setFrame(next) {
    cam.x = next.x;
    cam.y = next.y;
    cam.w = next.w;
    cam.h = next.h;
    applyCam();
  }
  function zoomBy(factor, origin) {
    var w = Math.max(1100 / 4.2, Math.min(1100 * 1.25, cam.w * factor));
    var h = w * 820 / 1100;
    var ox = origin ? origin.x : cam.x + cam.w / 2;
    var oy = origin ? origin.y : cam.y + cam.h / 2;
    var rx = (ox - cam.x) / cam.w;
    var ry = (oy - cam.y) / cam.h;
    cam.w = w;
    cam.h = h;
    cam.x = ox - rx * w;
    cam.y = oy - ry * h;
    applyCam();
  }
  function clientToSvg(x, y) {
    var svg = $("bowl");
    var pt = svg.createSVGPoint();
    pt.x = x;
    pt.y = y;
    var ctm = svg.getScreenCTM();
    if (!ctm) return { x: 550, y: 410 };
    var p = pt.matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }

  function bindMap() {
    var canvas = $("canvas");
    var drag = null;
    canvas.addEventListener("pointerdown", function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, camx: cam.x, camy: cam.y, w: cam.w, moved: false };
      canvas.classList.add("is-drag");
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    });
    canvas.addEventListener("pointermove", function (e) {
      var sec = e.target.closest ? e.target.closest(".sec") : null;
      if (!drag && sec) showTip(sec.getAttribute("data-id"), e.clientX, e.clientY);
      else hideTip();
      if (!drag) return;
      var dx = e.clientX - drag.x;
      var dy = e.clientY - drag.y;
      if (dx * dx + dy * dy > 16) drag.moved = true;
      var scale = drag.w / canvas.clientWidth;
      cam.x = drag.camx - dx * scale;
      cam.y = drag.camy - dy * scale;
      applyCam();
    });
    function endDrag(e) {
      if (!drag) return;
      var moved = drag.moved;
      drag = null;
      canvas.classList.remove("is-drag");
      if (moved) return;
      var sec = e.target.closest ? e.target.closest(".sec") : null;
      if (sec) chooseSection(sec.getAttribute("data-id"));
    }
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", function () { drag = null; canvas.classList.remove("is-drag"); });
    canvas.addEventListener("wheel", function (e) {
      e.preventDefault();
      var origin = clientToSvg(e.clientX, e.clientY);
      zoomBy(e.deltaY < 0 ? 0.9 : 1.12, origin);
    }, { passive: false });
    canvas.addEventListener("pointerleave", hideTip);
    $("zoom-in").addEventListener("click", function () { zoomBy(0.82); });
    $("zoom-out").addEventListener("click", function () { zoomBy(1.22); });
    $("zoom-reset").addEventListener("click", function () { setFrame(frame(1100)); });
    var tiers = document.querySelectorAll("#tiers button");
    for (var i = 0; i < tiers.length; i++) {
      tiers[i].addEventListener("click", function () {
        var level = parseInt(this.getAttribute("data-level"), 10);
        app.level = app.level === level ? 0 : level;
        var widths = { 0: 1100, 1: 640, 2: 880, 3: 1080 };
        setFrame(frame(widths[app.level]));
        paint();
      });
    }
  }

  function tipStatus(s) {
    if (s.status === "available") return s.left + " seats left";
    if (s.status === "soldout") return "Sold out";
    if (s.status === "closed") return s.note || "Not for sale";
    return "Sale starting soon";
  }
  function setHot(id) {
    sections.forEach(function (s) {
      s.node.classList.toggle("is-hot", s.id === id);
    });
  }
  function showTip(id, x, y) {
    var s = byId[id];
    if (!s) return;
    setHot(id);
    var tip = $("tip");
    if (tip.getAttribute("data-for") !== String(id)) {
      tip.setAttribute("data-for", String(id));
      var photo = s.photo ? "<img src=\"" + esc(s.photo) + "\" alt=\"\">" : "";
      var status = tipStatus(s);
      var klass = status === "Sale starting soon" ? "soon" : "mut";
      var price = s.status === "available" ? "<span class=\"mut\">" + esc(kes(s.price)) + "</span>" : "";
      tip.innerHTML = photo + "<div class=\"tiptxt\"><b>" + esc(s.name) + "</b><span class=\"" + klass + "\">" + esc(status) + "</span>" + price + "</div>";
    }
    tip.hidden = false;
    var pad = 14;
    var w = tip.offsetWidth;
    var h = tip.offsetHeight;
    var left = Math.min(x + 16, window.innerWidth - w - pad);
    var top = Math.min(y + 16, window.innerHeight - h - pad);
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  }
  function hideTip() {
    var tip = $("tip");
    tip.hidden = true;
    tip.removeAttribute("data-for");
    setHot("");
  }

  function visibleSections() {
    return sections.filter(function (s) {
      if (s.kind === "closed") return false;
      if (app.phase && s.phase !== app.phase) return false;
      return true;
    });
  }
  function availableCount() {
    return visibleSections().filter(function (s) {
      return (s.kind === "section" || s.kind === "hospitality" || s.kind === "skybox") && s.status === "available" && s.left > 0;
    }).length;
  }
  function tierLine(s) {
    if (s.id.indexOf("gold-") === 0) return "Phase 2 - " + s.price + " · Level 2";
    if (s.id.indexOf("platinum") === 0) return "Phase 1 - " + s.price + " · Level 2";
    if (s.kind === "skybox") return "Skybox · Level 2";
    return s.note || "";
  }
  function syncZonesMore() {
    var rail = $("phases");
    var more = $("zones-more");
    if (!rail || !more) return;
    more.hidden = rail.scrollWidth <= rail.clientWidth + 8;
  }

  function renderPhases() {
    var host = $("phases");
    host.innerHTML = "";
    BOOT.phases.forEach(function (phase) {
      var members = sections.filter(function (s) { return s.phase === phase.id; });
      if (!members.length) return;
      var open = members.filter(function (s) { return s.status === "available" && s.left > 0; });
      var soon = members.some(function (s) { return s.status === "soon"; });
      var prices = open.map(function (s) { return s.price; });
      var line = open.length ? "" : "Sold out";
      var cls = "";
      if (open.length) {
        line = kes(Math.min.apply(null, prices));
        cls = " open";
      } else if (soon) {
        line = "Selling soon";
      }
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "phase" + cls;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", app.phase === phase.id ? "true" : "false");
      btn.disabled = open.length === 0;
      btn.innerHTML = "<b>" + esc(phase.title) + "</b>" + (phase.hint ? "<em>" + esc(phase.hint) + "</em>" : "") + "<strong>" + esc(line) + "</strong>";
      btn.addEventListener("click", function () {
        app.phase = app.phase === phase.id ? null : phase.id;
        renderPhases();
        renderGroups();
        paint();
      });
      host.appendChild(btn);
    });
    var findable = sections.filter(function (s) {
      return s.kind === "section" && s.status === "available" && s.left > 0 && (!app.phase || s.phase === app.phase);
    });
    $("find").disabled = findable.length === 0;
    syncZonesMore();
  }

  function groupMeta(list) {
    var nums = list.filter(function (s) { return s.kind === "section" || s.kind === "hospitality" || s.kind === "skybox"; });
    var labels = nums.map(function (s) { return s.label; }).sort();
    var avail = nums.filter(function (s) { return s.status === "available" && s.left > 0; }).length;
    var soon = nums.some(function (s) { return s.status === "soon"; });
    var sold = nums.length && nums.every(function (s) { return s.status === "soldout"; });
    var upcoming = nums.length && nums.every(function (s) { return s.status === "upcoming"; });
    var range = labels.length ? "Sections " + labels[0] + "–" + labels[labels.length - 1] + " · " + labels.length + " sections" : list.length + " areas";
    var state = "Not yet on sale";
    if (avail) state = avail + (avail === 1 ? " section available" : " sections available");
    else if (soon) state = "Selling soon";
    else if (sold) state = "Sold out";
    else if (!upcoming && !nums.length) state = "Not yet on sale";
    return { range: range, state: state };
  }

  function renderGroups() {
    var host = $("groups");
    var count = availableCount();
    $("avail-count").textContent = count === 1 ? "1 section available" : count + " sections available";
    var defs = [
      { id: "1", title: "Level 1", match: function (s) { return s.level === 1 && s.kind === "section"; } },
      { id: "2", title: "Level 2", match: function (s) { return s.level === 2 && s.kind === "section"; } },
      { id: "3", title: "Level 3", match: function (s) { return s.level === 3 && s.kind === "section"; } },
      { id: "gold", title: "Gold", range: "5 sections", match: function (s) { return s.id.indexOf("gold-") === 0; } },
      { id: "plat", title: "Platinum", range: "3 sections", match: function (s) { return s.id.indexOf("platinum") === 0; } },
      { id: "box", title: "Skyboxes", range: "Boxes 301–350 · 50 sections", match: function (s) { return s.kind === "skybox"; } },
      { id: "acc", title: "Accessible", range: "28 sections", match: function (s) { return !!s.access; } }
    ];
    host.innerHTML = "";
    defs.forEach(function (def) {
      var list = sections.filter(def.match).filter(function (s) {
        return !app.phase || s.phase === app.phase || def.id === "gold" || def.id === "plat" || def.id === "box" || def.id === "acc";
      });
      if (app.phase && def.id !== "gold" && def.id !== "plat" && def.id !== "box" && def.id !== "acc") {
        list = list.filter(function (s) { return s.phase === app.phase; });
      }
      if (!list.length) return;
      list = list.slice().sort(function (a, b) {
        if (app.sort === "section") return labelKey(a) - labelKey(b) || a.name.localeCompare(b.name);
        var d = rank(a.status) - rank(b.status);
        if (d) return d;
        if (a.price !== b.price) return a.price - b.price;
        return labelKey(a) - labelKey(b);
      });
      var meta = groupMeta(list);
      if (def.range) meta.range = def.range;
      var open = !!app.open[def.id];
      var wrap = document.createElement("div");
      wrap.className = "grp" + (open ? " open" : "");
      var head = document.createElement("button");
      head.type = "button";
      head.className = "ghead";
      head.setAttribute("aria-expanded", open ? "true" : "false");
      head.innerHTML = "<span><b>" + esc(def.title) + "</b><span>" + esc(meta.range) + "</span><em>" + esc(meta.state) + "</em></span><i class='chev'></i>";
      head.addEventListener("click", function () {
        app.open[def.id] = !app.open[def.id];
        renderGroups();
      });
      wrap.appendChild(head);
      if (open) {
        list.forEach(function (s) {
          var row = document.createElement("div");
          row.className = "srow" + (s.status === "available" ? "" : " dis");
          var view = document.createElement("button");
          view.type = "button";
          view.className = "view";
          view.setAttribute("aria-label", "View from " + s.name);
          view.innerHTML = s.photo ? "<img src=\"" + esc(s.photo) + "\" alt=\"\">" : "<span class=\"nophoto\"></span>";
          view.addEventListener("click", function () {
            sections.forEach(function (other) { other.node.classList.remove("is-hot"); });
            s.node.classList.add("is-hot");
          });
          var openBtn = document.createElement("button");
          openBtn.type = "button";
          openBtn.className = "open";
          openBtn.disabled = s.status !== "available";
          var price = "<span class='price'>" + (s.status === "upcoming" || s.status === "soon" ? "Soon" : esc(statusLine(s))) + "</span>";
          if (s.status === "available") {
            price = "<span class='price'><small>from</small>" + esc(kes(s.price)) + "</span>";
          }
          openBtn.innerHTML = "<span><b>" + esc(s.name) + "</b><span>" + esc(tierLine(s)) + "</span><span>" + esc(statusLine(s)) + "</span></span>" + price;
          openBtn.addEventListener("mouseenter", function () { s.node.classList.add("is-hot"); });
          openBtn.addEventListener("mouseleave", function () { s.node.classList.remove("is-hot"); });
          openBtn.addEventListener("click", function () { chooseSection(s.id); });
          row.appendChild(view);
          row.appendChild(openBtn);
          wrap.appendChild(row);
        });
      }
      host.appendChild(wrap);
    });
  }

  function renderProposal() {
    var box = $("proposal");
    if (!app.proposal || app.mode !== "browse") {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    var groups = describe(app.proposal.seats);
    box.hidden = false;
    box.innerHTML = "<b>" + esc(groups.map(groupLine).join(" · ")) + "</b>"
      + "<p>" + esc(moneyLine(app.proposal.money)) + "</p>"
      + "<div class='rowbtns'><button type='button' class='go' id='prop-go'>Continue</button><button type='button' class='ghost' id='prop-clear'>Clear</button></div>";
    $("prop-go").addEventListener("click", function () { startHold(app.proposal.seats); });
    $("prop-clear").addEventListener("click", function () {
      app.proposal = null;
      renderProposal();
      paint();
    });
  }

  function describe(seats) {
    var groups = [];
    seats.forEach(function (s) {
      var last = groups[groups.length - 1];
      if (!last || last.section !== s.section || last.row !== s.row) {
        groups.push({ section: s.section, name: s.name, row: s.row, seats: [s.seat], gate: s.gate, entrance: s.entrance, stand: s.stand, price: s.price });
      } else {
        last.seats.push(s.seat);
      }
    });
    return groups;
  }
  function seatSpan(nums) {
    var sorted = nums.slice().sort(function (a, b) { return a - b; });
    var runs = [];
    var start = sorted[0];
    var prev = sorted[0];
    for (var i = 1; i <= sorted.length; i++) {
      if (i < sorted.length && sorted[i] === prev + 1) {
        prev = sorted[i];
        continue;
      }
      runs.push(start === prev ? String(start) : start + "–" + prev);
      if (i < sorted.length) {
        start = prev = sorted[i];
      }
    }
    return runs.join(", ");
  }
  function groupLine(g) {
    return g.name + " · Row " + g.row + " · " + seatSpan(g.seats);
  }
  function moneyLine(m) {
    return m.count + (m.count === 1 ? " ticket · " : " tickets · ") + kes(m.total) + " including " + kes(m.fee) + " fee";
  }
  function localMoney(seats) {
    var sub = 0;
    var numbered = 0;
    var packageSub = 0;
    seats.forEach(function (s) {
      var price = Number(s.price) || 0;
      sub += price;
      if (s.kind === "hospitality" || s.kind === "skybox") packageSub += price;
      else numbered += 1;
    });
    var pct = Number(BOOT.event.feePercent);
    if (!isFinite(pct) || pct < 0) pct = 0;
    if (pct > 100) pct = 100;
    var fee = (Number(BOOT.event.fee) || 0) * numbered + Math.floor((packageSub * pct + 50) / 100);
    return { count: seats.length, subtotal: sub, fee: fee, total: sub + fee };
  }

  function needHuman() {
    if (app.human) return false;
    toast("Confirm you are human before choosing seats.");
    $("human").focus();
    return true;
  }

  function chooseSection(id) {
    if (app.mode === "pay" || app.mode === "done" || app.mode === "tickets") return;
    var s = byId[id];
    if (!s) return;
    if (s.status !== "available" || s.left < 1) {
      toast(s.name + " — " + statusLine(s) + ".");
      return;
    }
    if (needHuman()) return;
    if (s.kind === "skybox" && app.qty !== 1) {
      app.qty = 1;
      app.pick = [];
      $("qty-val").textContent = "1";
      post("qty", { qty: 1 });
    }
    app.sectionId = id;
    app.mode = "seats";
    if (app.proposal && app.proposal.seats[0] && app.proposal.seats[0].section === id) {
      app.pick = app.proposal.seats.slice();
    } else {
      app.pick = [];
    }
    showMode();
    post("seats", { section: id }).then(function (data) {
      if (!data.ok) {
        toast(data.error || "That section is not on sale.");
        app.mode = "browse";
        showMode();
        return;
      }
      app.grid = data;
      renderGrid();
    });
  }

  function renderGrid() {
    var data = app.grid;
    var s = byId[app.sectionId];
    if (!data || !s) return;
    var unit = s.kind === "skybox" ? " for the box" : " each";
    $("seat-head").innerHTML = "<h2>" + esc(s.name) + "</h2><p>" + esc(s.stand) + " · Gate " + esc(s.gate) + " · Entrance " + esc(s.entrance) + " · " + esc(kes(s.price)) + unit + "</p>";
    var stateOf = {};
    data.seats.forEach(function (seat) { stateOf[seat.row + ":" + seat.seat] = seat.state; });
    var rows = data.rows.slice().reverse();
    var html = "<div class='grid'><div class='nums'>";
    for (var n = 1; n <= data.per; n++) {
      if (n === data.aisle + 1) html += "<i class='aisle'></i>";
      html += "<span>" + n + "</span>";
    }
    html += "</div>";
    rows.forEach(function (row) {
      html += "<div class='grow'><span class='rlab'>" + esc(row) + "</span>";
      for (var i = 1; i <= data.per; i++) {
        if (i === data.aisle + 1) html += "<i class='aisle'></i>";
        var st = stateOf[row + ":" + i] || "free";
        var on = app.pick.some(function (p) { return p.row === row && p.seat === i && p.section === s.id; });
        var cls = "seat" + (on ? " is-on" : "") + (st === "mine" ? " is-mine" : "");
        var dis = (st === "taken" || st === "mine") ? " disabled" : "";
        var word = st === "mine" ? "Your seat" : (st === "taken" ? "Taken" : (on ? "Selected" : "Available"));
        html += "<button type='button' class='" + cls + "'" + dis + " data-row='" + row + "' data-seat='" + i + "' aria-label='Row " + row + " seat " + i + ", " + word + "'></button>";
      }
      html += "</div>";
    });
    html += "</div><div class='pitchward'>Pitch</div>";
    var grid = $("seat-grid");
    grid.innerHTML = html;
    var buttons = grid.querySelectorAll(".seat");
    for (var b = 0; b < buttons.length; b++) {
      buttons[b].addEventListener("click", onSeatClick);
    }
    renderSeatCount();
  }

  function onSeatClick(e) {
    var row = e.currentTarget.getAttribute("data-row");
    var num = parseInt(e.currentTarget.getAttribute("data-seat"), 10);
    var s = byId[app.sectionId];
    if (app.proposal && (!app.proposal.seats[0] || app.proposal.seats[0].section !== s.id)) {
      app.proposal = null;
    }
    var idx = -1;
    for (var i = 0; i < app.pick.length; i++) {
      if (app.pick[i].row === row && app.pick[i].seat === num) idx = i;
    }
    if (idx >= 0) {
      app.pick.splice(idx, 1);
    } else {
      if (app.pick.length >= app.qty) {
        toast(app.qty === 1 ? "That's the 1 ticket. Remove it, or add tickets." : "That's all " + app.qty + " tickets. Remove one, or add tickets.");
        return;
      }
      app.pick.push({
        section: s.id,
        name: s.name,
        row: row,
        seat: num,
        price: s.price,
        kind: s.kind,
        gate: s.gate,
        entrance: s.entrance,
        stand: s.stand
      });
    }
    if (app.proposal && app.proposal.seats[0] && app.proposal.seats[0].section === s.id) {
      app.proposal = { seats: app.pick.slice(), money: localMoney(app.pick) };
    }
    renderGrid();
    paint();
  }

  function renderSeatCount() {
    $("seat-count").textContent = app.pick.length + " of " + app.qty + " selected";
    $("seats-continue").disabled = app.pick.length !== app.qty;
  }

  function startHold(seats) {
    if (!seats || seats.length !== app.qty) {
      toast("Select " + app.qty + " seats to continue.");
      return;
    }
    $("find").disabled = true;
    post("hold", { seats: seats }).then(function (data) {
      $("find").disabled = false;
      if (!data.ok) {
        toast(data.error || "Those seats could not be held.");
        refresh();
        return;
      }
      app.hold = data.hold;
      app.proposal = null;
      app.mode = "pay";
      showMode();
      paint();
      tick();
    });
  }

  function showMode() {
    $("view-browse").hidden = app.mode !== "browse";
    $("view-seats").hidden = app.mode !== "seats";
    $("view-pay").hidden = app.mode !== "pay";
    $("view-done").hidden = app.mode !== "done";
    $("view-tickets").hidden = app.mode !== "tickets";
    if (app.mode === "browse") renderProposal();
    if (app.mode === "pay") renderPay();
    if (app.mode === "seats") renderSeatCount();
    $("panel").scrollTop = 0;
  }

  function renderPay() {
    if (!app.hold) return;
    if (app.user) {
      var nameInput = document.querySelector("#pay-form [name=name]");
      var phoneInput = document.querySelector("#pay-form [name=phone]");
      var emailInput = document.querySelector("#pay-form [name=email]");
      if (nameInput && !nameInput.value && app.user.name && app.user.name !== "Fan") nameInput.value = app.user.name;
      if (phoneInput && !phoneInput.value && app.user.phone) {
        var digits = String(app.user.phone).replace(/\D/g, "");
        if (digits.indexOf("254") === 0) digits = digits.slice(3);
        if (digits.charAt(0) === "0") digits = digits.slice(1);
        phoneInput.value = digits;
      }
      if (emailInput && !emailInput.value && app.user.email) emailInput.value = app.user.email;
      if (emailInput && !emailInput.value && app.user.identifier && String(app.user.identifier).indexOf("@") !== -1) {
        emailInput.value = app.user.identifier;
      }
    }
    var groups = describe(app.hold.seats);
    var m = app.hold.money;
    var html = groups.map(function (g) {
      return "<p>" + esc(groupLine(g)) + "</p><p>Gate " + esc(g.gate) + " · Entrance " + esc(g.entrance) + "</p>";
    }).join("");
    html += "<p>" + m.count + " × " + esc(kes(groups[0].price)) + " · " + esc(kes(m.subtotal)) + "</p>";
    html += "<p>Processing fee · " + esc(kes(m.fee)) + "</p><p><b>Total " + esc(kes(m.total)) + "</b></p>";
    $("pay-summary").innerHTML = html;
    paintPay();
  }

  function paintPay() {
    var picked = document.querySelector("#pay-form input[name=method]:checked");
    var crypto = !!(picked && picked.value === "crypto");
    document.querySelectorAll("#pay-form .payopt").forEach(function (row) {
      var input = row.querySelector("input");
      row.classList.toggle("on", !!(input && input.checked));
    });
    if ($("pay-mark")) $("pay-mark").hidden = crypto;
    var total = app.hold && app.hold.money ? app.hold.money.total : 0;
    if ($("pay-label")) $("pay-label").textContent = "Pay " + kes(total);
    if ($("pay-steps")) {
      $("pay-steps").innerHTML = crypto
        ? "<p><b>STEP 1</b> Tap Pay</p><p><b>STEP 2</b> Send the exact USDT amount on TRC20</p><p><b>STEP 3</b> Tickets open when the transfer arrives</p>"
        : "<p><b>STEP 1</b> Tap Pay</p><p><b>STEP 2</b> A prompt pops up on your phone</p><p><b>STEP 3</b> Enter your M-Pesa PIN</p>";
    }
    if ($("pay-note")) {
      if (app.cryptoPay) {
        $("pay-note").innerHTML = 'Send the exact amount in the payment window. <button type="button" class="textback crypto-reopen" id="crypto-reopen">Show payment details</button>';
        $("crypto-reopen").addEventListener("click", function () { $("crypto-modal").hidden = false; });
      } else if (!app.paying) {
        $("pay-note").textContent = crypto
          ? "Send the crypto amount shown. The tickets stay unpaid until it arrives."
          : "You'll get an M-Pesa prompt on your phone. Enter your PIN to confirm. Nothing is charged until you do.";
      }
    }
  }

  function tick() {
    if (!app.hold || app.mode !== "pay") return;
    var left = app.hold.expires * 1000 - nowMs();
    if (left <= 0) {
      $("timer").textContent = "Hold ended";
      app.hold = null;
      app.mode = "browse";
      showMode();
      paint();
      toast("The 10-minute hold ended. Choose the seats again.");
      post("release", {});
      return;
    }
    var sec = Math.ceil(left / 1000);
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    $("timer").textContent = "Held for " + m + ":" + (s < 10 ? "0" : "") + s;
  }

  function findSeats() {
    if (needHuman()) return;
    $("find").disabled = true;
    post("find", { qty: app.qty, phase: app.phase || "" }).then(function (data) {
      $("find").disabled = false;
      if (!data.ok) {
        toast(data.error || "No seats together.");
        return;
      }
      app.proposal = data;
      app.pick = [];
      app.mode = "browse";
      showMode();
      paint();
      var split = describe(data.seats).length > 1;
      if (split) toast("Seats are in blocks of up to 4, close together.");
    });
  }

  function applyLive(rows) {
    var map = {};
    rows.forEach(function (r) { map[r.id] = r; });
    sections.forEach(function (s) {
      var row = map[s.id];
      if (!row) return;
      s.status = row.status;
      s.left = row.left;
      s.total = row.total;
      s.mine = !!row.mine;
      s.price = row.price;
    });
  }

  function refresh() {
    return fetch("/seatmap/api.php?action=state", { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data.ok) return;
        app.skew = data.now * 1000 - Date.now();
        app.human = !!data.human;
        $("human").checked = app.human;
        app.user = data.user;
        app.orders = data.orders || [];
        if (app.mode !== "pay") app.hold = data.hold;
        else if (!data.hold && app.mode === "pay" && !app.paying) {
          app.hold = null;
          app.mode = "browse";
          toast("The hold ended. Choose the seats again.");
          showMode();
        } else if (data.hold) {
          app.hold = data.hold;
        }
        applyLive(data.sections || []);
        paint();
        var sig = sections.map(function (s) {
          return s.id + ":" + s.status + ":" + s.left + ":" + (s.mine ? 1 : 0);
        }).join("|");
        if (app.mode === "browse" && sig !== app.sig) {
          app.sig = sig;
          renderPhases();
          renderGroups();
        }
        renderLogin();
      })
      .catch(function () {});
  }

  function renderLogin() {
    var btn = $("login-open");
    if (!btn) return;
    var admin = document.getElementById("admin-open");
    if (app.user) {
      btn.textContent = "My tickets";
      btn.setAttribute("href", "#tickets");
      if (app.user.admin) {
        if (!admin) {
          admin = document.createElement("a");
          admin.id = "admin-open";
          admin.className = "login";
          admin.textContent = "Admin";
          admin.href = "/admin/";
          btn.parentNode.insertBefore(admin, btn);
        }
      } else if (admin) {
        admin.parentNode.removeChild(admin);
      }
    } else {
      btn.textContent = "Log in";
      btn.setAttribute("href", "/login?next=" + encodeURIComponent("/events/fc-bayern-munchen-vs-afc-ajax/seats"));
      if (admin) admin.parentNode.removeChild(admin);
    }
  }

  function showTickets() {
    app.mode = "tickets";
    showMode();
    var html = "<button type='button' class='textback' id='tickets-back'>Back to the map</button><div class='tickets'><h2>My tickets</h2>";
    if (!app.orders.length) {
      html += "<p>No tickets on this device yet.</p>";
    }
    app.orders.forEach(function (order) {
      html += ticketHtml(order);
    });
    html += "</div>";
    $("view-tickets").innerHTML = html;
    $("tickets-back").addEventListener("click", function () {
      app.mode = "browse";
      showMode();
      paint();
    });
  }

  function ticketHtml(order) {
    var groups = describe(order.seats);
    var lines = groups.map(function (g) { return "<p>" + esc(groupLine(g)) + "</p>"; }).join("");
    return "<article class='ticket'><b class='code'>" + esc(order.id) + "</b>"
      + "<p>" + esc(BOOT.event.title) + "</p><p>" + esc(BOOT.event.when) + "</p><p>" + esc(BOOT.event.where) + "</p>"
      + lines
      + "<p>Gate " + esc(order.gate) + " · Entrance " + esc(order.entrance) + "</p>"
      + "<p>" + esc(moneyLine(order.money)) + "</p>"
      + "<p>" + esc(payLine(order)) + "</p>"
      + "</article>";
  }

  function kenyanMobileOk(phone) {
    phone = String(phone || "").replace(/\D/g, "");
    if (phone.indexOf("254") === 0 && phone.length === 12) phone = phone.slice(3);
    if (phone.indexOf("0") === 0 && phone.length === 10) phone = phone.slice(1);
    if (!/^[0-9]{9}$/.test(phone) || /^(\d)\1{8}$/.test(phone)) return false;
    if (/12345678|01234567|87654321|98765432/.test(phone)) return false;
    var two = phone.slice(0, 2);
    if (two === "70" || two === "71" || two === "72" || two === "79" || two === "11") return true;
    var three = phone.slice(0, 3);
    if (/^(740|741|742|743|745|746|748|757|758|759|768|769)$/.test(three)) return true;
    return three >= "140" && three <= "146";
  }

  function buyerEmailOk(email) {
    if (!/^[a-z0-9._%+\-]+@[a-z0-9][a-z0-9.\-]*\.[a-z]{2,24}$/.test(email) || email.indexOf("..") !== -1) return false;
    var tld = email.split(".").pop();
    var allowed = {com:1,net:1,org:1,co:1,ke:1,me:1,io:1,info:1,biz:1,edu:1,ac:1,go:1,or:1,sc:1,ne:1,app:1,dev:1,email:1,live:1,uk:1,de:1,fr:1,ca:1,au:1,in:1,za:1,ng:1,ug:1,tz:1,rw:1,et:1,so:1,cloud:1,online:1,site:1,shop:1,tech:1,africa:1};
    return !!allowed[tld];
  }

  function payLine(order) {
    if (order.method === "card" && order.last4) return "Card ···· " + order.last4;
    return "M-Pesa · " + order.phone;
  }

  function showDone(order) {
    app.mode = "done";
    app.paying = false;
    app.orders = [order].concat(app.orders.filter(function (o) { return o.id !== order.id; }));
    showMode();
    var note = order.method === "card"
      ? "Saved to your account. The card number is not stored and was not sent to a bank. Open My tickets with the same phone or e-mail."
      : "Paid by M-Pesa and saved to your account. Open My tickets with the same phone or e-mail.";
    $("view-done").innerHTML = "<div class='done'><h2>You're in</h2>"
      + ticketHtml(order)
      + "<p class='fine'>" + esc(note) + "</p>"
      + "<button type='button' class='go' id='done-back'>Back to the map</button></div>";
    $("done-back").addEventListener("click", function () {
      app.mode = "browse";
      showMode();
      paint();
      renderPhases();
      renderGroups();
    });
  }

  function bindChrome() {
    $("human").checked = app.human;
    $("human").addEventListener("change", function () {
      app.human = $("human").checked;
      post("verify", { on: app.human });
    });
    $("qty-val").textContent = String(app.qty);
    function setQty(n) {
      app.qty = Math.max(1, Math.min(BOOT.event.maxQty, n));
      $("qty-val").textContent = String(app.qty);
      if (app.pick.length > app.qty) app.pick = app.pick.slice(0, app.qty);
      post("qty", { qty: app.qty });
      if (app.mode === "seats") renderGrid();
    }
    $("zones-more").addEventListener("click", function () {
      $("phases").scrollBy({ left: 160, behavior: "smooth" });
    });
    window.addEventListener("resize", syncZonesMore);
    $("qty-dec").addEventListener("click", function () { setQty(app.qty - 1); });
    $("qty-inc").addEventListener("click", function () { setQty(app.qty + 1); });
    $("find").addEventListener("click", findSeats);
    $("sort-price").addEventListener("click", function () {
      app.sort = "price";
      $("sort-price").classList.add("on");
      $("sort-section").classList.remove("on");
      $("sort-price").setAttribute("aria-pressed", "true");
      $("sort-section").setAttribute("aria-pressed", "false");
      renderGroups();
    });
    $("sort-section").addEventListener("click", function () {
      app.sort = "section";
      $("sort-section").classList.add("on");
      $("sort-price").classList.remove("on");
      $("sort-section").setAttribute("aria-pressed", "true");
      $("sort-price").setAttribute("aria-pressed", "false");
      renderGroups();
    });
    $("seats-back").addEventListener("click", function () {
      app.mode = "browse";
      showMode();
      paint();
    });
    $("seats-continue").addEventListener("click", function () { startHold(app.pick); });
    $("pay-back").addEventListener("click", function () {
      var seats = app.hold ? app.hold.seats : [];
      post("release", {}).then(function () {
        app.hold = null;
        if (seats.length) {
          app.sectionId = seats[0].section;
          app.pick = seats.slice();
          app.mode = "seats";
          showMode();
          post("seats", { section: app.sectionId }).then(function (data) {
            if (data.ok) {
              app.grid = data;
              renderGrid();
            }
          });
        } else {
          app.mode = "browse";
          showMode();
        }
        paint();
      });
    });
    document.querySelectorAll("#pay-form input[name=method]").forEach(function (input) {
      input.addEventListener("change", paintPay);
    });
    paintPay();
    $("pay-form").addEventListener("submit", function (e) {
      e.preventDefault();
      if (!app.hold) {
        toast("Those seats are no longer held.");
        return;
      }
      var fd = new FormData(e.target);
      var method = fd.get("method");
      if (!method) {
        toast("Choose M-Pesa or crypto.");
        return;
      }
      var phone = String(fd.get("phone") || "").replace(/\D/g, "");
      if (phone.indexOf("254") === 0) phone = phone.slice(3);
      if (phone.indexOf("0") === 0) phone = phone.slice(1);
      var email = String(fd.get("email") || "").trim().toLowerCase();
      var name = String(fd.get("name") || "").trim();
      if (!/^[A-Za-z][A-Za-z .'\-]{1,79}$/.test(name)) {
        toast("Enter the name as it should appear on the ticket. Use letters only.");
        return;
      }
      if (!buyerEmailOk(email)) {
        toast("Enter a real email address. The tickets are sent there.");
        return;
      }
      if (!kenyanMobileOk(phone)) {
        toast("Invalid phone number.");
        return;
      }
      var payload = {
        name: fd.get("name"),
        phone: fd.get("phone"),
        email: fd.get("email"),
        method: method,
        asset: "usdt"
      };
      var btn = $("pay-go");
      var crypto = method === "crypto";
      btn.disabled = true;
      post("checkout", payload).then(function (data) {
        if (!data.ok) {
          btn.disabled = false;
          toast(data.error || "The tickets were not confirmed.");
          if (data.error && data.error.indexOf("held") !== -1) {
            app.hold = null;
            app.mode = "browse";
            showMode();
            refresh();
          }
          return;
        }
        if (data.crypto) {
          app.paying = true;
          if (app.hold) app.hold.expires = Math.floor(nowMs() / 1000) + 7200;
          btn.disabled = false;
          showCryptoPay(data);
          if (data.reference) waitForPayment(data.reference, btn, true);
          return;
        }
        if (data.pending && data.reference) {
          app.paying = true;
          if (app.hold) app.hold.expires = Math.floor(nowMs() / 1000) + 600;
          if ($("pay-label")) $("pay-label").textContent = "Waiting for PIN…";
          toast(data.message || "Enter your M-Pesa PIN.");
          waitForPayment(data.reference, btn, false);
          return;
        }
        btn.disabled = false;
        app.paying = false;
        app.hold = null;
        app.pick = [];
        app.proposal = null;
        if (data.warning) toast(data.warning);
        showDone(data.order);
        refresh();
      });
    });
    function waitForPayment(reference, btn, crypto) {
      var tries = 0;
      function restore() {
        app.paying = false;
        btn.disabled = false;
        paintPay();
      }
      function once() {
        fetch("/payments/status.php?reference=" + encodeURIComponent(reference), { credentials: "same-origin", cache: "no-store" })
          .then(function (r) { return r.json(); })
          .then(function (data) {
            if (data.status === "completed" && data.order) {
              app.cryptoPay = null;
              if ($("crypto-modal")) $("crypto-modal").hidden = true;
              restore();
              app.hold = null;
              app.pick = [];
              app.proposal = null;
              showDone(data.order);
              refresh();
              return;
            }
            if (data.status === "failed" || data.ok === false) {
              restore();
              toast(data.error || (crypto ? "The crypto transfer was not confirmed." : "M-Pesa did not complete."));
              return;
            }
            tries += 1;
            if (tries > 40) {
              restore();
              var note = $("pay-note");
              var keep = '<a href="/pay/return?reference=' + encodeURIComponent(reference) + '">Keep this payment open</a>.';
              if (note) {
                note.innerHTML = (crypto ? "Still waiting for the transfer. " : "Still waiting for the PIN. ") + keep;
                if (crypto && app.cryptoPay) {
                  note.insertAdjacentHTML("beforeend", ' <button type="button" class="textback crypto-reopen" id="crypto-reopen">Show payment details</button>');
                  $("crypto-reopen").addEventListener("click", function () { $("crypto-modal").hidden = false; });
                }
              }
              toast("Still waiting. The payment page stays open.");
              return;
            }
            setTimeout(once, 3000);
          })
          .catch(function () {
            tries += 1;
            if (tries > 40) {
              restore();
              toast("Could not check the payment. If you paid, open My tickets in a moment.");
              return;
            }
            setTimeout(once, 3000);
          });
      }
      setTimeout(once, 3000);
    }
    $("crypto-close").addEventListener("click", function () { $("crypto-modal").hidden = true; });
    document.querySelectorAll("#crypto-modal .copybtn").forEach(function (btn) {
      btn.addEventListener("click", function () { copyField($(btn.getAttribute("data-copy")), btn); });
    });
    $("share").addEventListener("click", function () {
      var url = location.href;
      if (navigator.share) {
        navigator.share({ title: document.title, url: url }).catch(function () {});
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () { toast("Link copied."); }, function () { toast(url); });
      } else {
        toast(url);
      }
    });
    var themeBtn = $("theme");
    function syncTheme() {
      var dark = document.documentElement.getAttribute("data-theme") === "dark";
      themeBtn.setAttribute("aria-pressed", dark ? "true" : "false");
    }
    syncTheme();
    themeBtn.addEventListener("click", function () {
      var dark = document.documentElement.getAttribute("data-theme") === "dark";
      if (dark) document.documentElement.removeAttribute("data-theme");
      else document.documentElement.setAttribute("data-theme", "dark");
      try { localStorage.setItem("talanta-theme", dark ? "light" : "dark"); } catch (err) {}
      syncTheme();
    });
    $("login-open").addEventListener("click", function (e) {
      if (app.user) {
        e.preventDefault();
        showTickets();
      }
    });
  }

  drawSections();
  paint();
  applyCam();
  bindMap();
  bindChrome();
  renderPhases();
  renderGroups();
  renderLogin();
  showMode();
  if (app.hold) tick();
  setInterval(tick, 250);
  pollTimer = setInterval(refresh, 5000);
})();
