(function () {
  var bootNode = document.getElementById('match-boot');
  var boot = {stands: [], feePercent: 0};
  try {
    boot = JSON.parse(bootNode.textContent) || boot;
  } catch (e) {
    boot = {stands: [], feePercent: 0};
  }
  var stands = boot.stands || [];
  var byId = {};
  stands.forEach(function (row) { byId[row.id] = row; });
  var chosen = '';
  var cats = document.getElementById('cats');
  var empty = document.getElementById('order-empty');
  var pick = document.getElementById('order-pick');
  var go = document.getElementById('continue');
  var colors = {vvip: '#e4b423', vip: '#e23d3d', cat1: '#3b78e8', regular: '#8e96a3'};
  function esc(value) {
    return String(value).replace(/[&<>"]/g, function (ch) {
      return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[ch];
    });
  }

  function money(n) {
    return 'KES ' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function fee(subtotal) {
    var pct = Number(boot.feePercent);
    if (!isFinite(pct) || pct < 0) pct = 0;
    if (pct > 100) pct = 100;
    return Math.floor((subtotal * pct + 50) / 100);
  }
  function paint() {
    var row = byId[chosen];
    document.querySelectorAll('[data-stand]').forEach(function (node) {
      node.classList.toggle('on', node.getAttribute('data-stand') === chosen);
    });
    if (!row) {
      empty.hidden = false;
      pick.hidden = true;
      go.classList.add('is-idle');
      go.setAttribute('aria-disabled', 'true');
      go.setAttribute('href', '/events/fc-bayern-munchen-vs-afc-ajax/tickets');
      return;
    }
    var cut = fee(row.price);
    var total = row.price + cut;
    empty.hidden = true;
    pick.hidden = false;
    pick.innerHTML = '<b>' + esc(row.name) + '</b><span>' + esc(row.note) + '</span><span>1 × ' + money(row.price) + '</span><span>Processing fee ' + money(cut) + '</span><strong>' + money(total) + '</strong>';
    go.classList.remove('is-idle');
    go.setAttribute('aria-disabled', 'false');
    go.setAttribute('href', '/events/fc-bayern-munchen-vs-afc-ajax/tickets?stand=' + encodeURIComponent(row.id));
  }
  stands.forEach(function (row) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'cat';
    button.setAttribute('data-stand', row.id);
    button.innerHTML = '<i style="background:' + (colors[row.id] || '#8e96a3') + '"></i><span><b>' + esc(row.name) + '</b><small>' + esc(row.note) + '</small></span><strong>' + money(row.price) + '</strong>';
    button.addEventListener('click', function () {
      chosen = chosen === row.id ? '' : row.id;
      paint();
    });
    cats.appendChild(button);
  });
  document.querySelectorAll('.zone').forEach(function (zone) {
    function chooseZone() {
      var id = zone.getAttribute('data-stand');
      chosen = chosen === id ? '' : id;
      paint();
    }
    zone.addEventListener('click', chooseZone);
    zone.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        chooseZone();
      }
    });
  });
  go.addEventListener('click', function (event) {
    if (go.getAttribute('aria-disabled') === 'true') event.preventDefault();
  });

  var menu = document.getElementById('menu');
  var panel = document.getElementById('menu-panel');
  if (menu && panel) {
    menu.addEventListener('click', function () {
      var open = panel.hidden;
      panel.hidden = !open;
      menu.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }
  var theme = document.getElementById('theme');
  if (theme) {
    theme.addEventListener('click', function () {
      var dark = document.documentElement.getAttribute('data-theme') === 'dark';
      if (dark) {
        document.documentElement.removeAttribute('data-theme');
        try { localStorage.removeItem('talanta-theme'); } catch (e) {}
      } else {
        document.documentElement.setAttribute('data-theme', 'dark');
        try { localStorage.setItem('talanta-theme', 'dark'); } catch (e2) {}
      }
    });
  }
  var share = document.getElementById('share');
  if (share) {
    share.addEventListener('click', function () {
      var url = location.href;
      var note = document.getElementById('share-note');
      if (navigator.share) {
        navigator.share({ title: document.title, url: url }).catch(function () {});
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () {
          if (note) note.hidden = false;
        });
      }
    });
  }

  var kick = new Date('2027-01-05T11:00:00+03:00').getTime();
  function pad(n) {
    n = String(n);
    return n.length < 2 ? '0' + n : n;
  }
  function tick() {
    var left = Math.max(0, kick - Date.now());
    var sec = Math.floor(left / 1000);
    document.getElementById('cd-d').textContent = pad(Math.floor(sec / 86400));
    document.getElementById('cd-h').textContent = pad(Math.floor((sec % 86400) / 3600));
    document.getElementById('cd-m').textContent = pad(Math.floor((sec % 3600) / 60));
    document.getElementById('cd-s').textContent = pad(sec % 60);
  }
  tick();
  setInterval(tick, 1000);
  paint();
})();
