(function () {
  var bootNode = document.getElementById('stand-boot');
  var boot = {catalog: [], notice: null};
  try {
    boot = JSON.parse(bootNode.textContent);
  } catch (e) {
    boot = {catalog: [], notice: null};
  }
  var form = document.getElementById('buy');
  var qtyInput = document.getElementById('qty');
  var minus = document.getElementById('minus');
  var plus = document.getElementById('plus');
  var alertBox = document.getElementById('pay-alert');
  var barTotal = document.getElementById('bar-total');
  var summaryTotal = document.getElementById('summary-total');
  var emptySummary = document.getElementById('empty-summary');
  var filledSummary = document.getElementById('filled-summary');
  var pay = document.getElementById('pay');
  var payLabel = document.getElementById('pay-label');
  var payMark = document.getElementById('pay-mark');
  var steps = document.getElementById('steps');
  var idHelp = document.getElementById('id-help');
  var idInput = document.getElementById('id_number');
  var phoneInput = document.getElementById('phone');
  var prices = {};
  var names = {};
  boot.catalog.forEach(function (row) {
    prices[row.id] = row.price;
    names[row.id] = row.name;
  });

  function money(text) {
    return 'KES ' + String(text).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function feeOf(subtotal) {
    var pct = Number(boot.feePercent);
    if (!isFinite(pct) || pct < 0) pct = 0;
    if (pct > 100) pct = 100;
    return Math.floor((subtotal * pct + 50) / 100);
  }

  function standId() {
    var picked = form.querySelector('input[name="stand"]:checked');
    return picked ? picked.value : '';
  }

  function method() {
    var picked = form.querySelector('input[name="method"]:checked');
    return picked ? picked.value : 'mpesa';
  }

  function qty() {
    var n = parseInt(qtyInput.value, 10);
    if (isNaN(n) || n < 1) n = 1;
    if (n > 6) n = 6;
    qtyInput.value = String(n);
    return n;
  }

  function showAlert(text) {
    alertBox.hidden = !text;
    alertBox.textContent = text || '';
  }

  function copyField(input, btn) {
    var text = input ? input.value : '';
    function done() {
      btn.textContent = 'Copied';
      setTimeout(function () { btn.textContent = 'Copy'; }, 1500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () {
        input.focus();
        input.select();
        try { document.execCommand('copy'); } catch (err) {}
        done();
      });
      return;
    }
    input.focus();
    input.select();
    try { document.execCommand('copy'); } catch (err) {}
    done();
  }

  function showCrypto(data) {
    document.getElementById('crypto-amount').value = data.amount || '';
    document.getElementById('crypto-coin').textContent = data.coin || '';
    document.getElementById('crypto-network').textContent = data.network || '';
    document.getElementById('crypto-address').value = data.address || '';
    var memoRow = document.getElementById('crypto-memo-row');
    if (data.memo) {
      memoRow.hidden = false;
      document.getElementById('crypto-memo').value = data.memo;
    } else {
      memoRow.hidden = true;
      document.getElementById('crypto-memo').value = '';
    }
    document.getElementById('crypto-ref').textContent = data.reference || '';
    document.getElementById('crypto-modal').hidden = false;
    alertBox.hidden = false;
    alertBox.innerHTML = 'Send the exact amount in the payment window. <button type="button" class="crypto-reopen" id="crypto-reopen">Show payment details</button>';
    document.getElementById('crypto-reopen').addEventListener('click', function () {
      document.getElementById('crypto-modal').hidden = false;
    });
  }

  function paint() {
    if (document.activeElement !== phoneInput) {
      phoneInput.value = prettyPhone(phoneInput.value);
    }
    var id = standId();
    var count = qty();
    var total = 0;
    var subtotal = 0;
    var fee = 0;
    if (id && prices[id]) {
      subtotal = prices[id] * count;
      fee = feeOf(subtotal);
      total = subtotal + fee;
      emptySummary.hidden = true;
      filledSummary.hidden = false;
      filledSummary.innerHTML = '<p><span>' + names[id] + '</span><span>' + count + ' × ' + money(prices[id]) + '</span></p><p><span>Processing fee</span><span>' + money(fee) + '</span></p>';
    } else {
      emptySummary.hidden = false;
      filledSummary.hidden = true;
      filledSummary.innerHTML = '';
    }
    var label = money(total);
    barTotal.textContent = label;
    summaryTotal.textContent = label;
    payLabel.textContent = 'Pay ' + label;
    pay.classList.toggle('is-idle', total === 0);
    minus.disabled = count <= 1;
    plus.disabled = count >= 6;
    var crypto = method() === 'crypto';
    payMark.hidden = crypto;
    steps.innerHTML = crypto
      ? '<p><b>STEP 1</b> Tap Pay</p><p><b>STEP 2</b> Send the exact USDT amount on TRC20</p><p><b>STEP 3</b> Tickets open when the transfer arrives</p>'
      : '<p><b>STEP 1</b> Tap Pay</p><p><b>STEP 2</b> A prompt pops up on your phone</p><p><b>STEP 3</b> Enter your M-Pesa PIN</p>';
    document.querySelectorAll('.payopt').forEach(function (row) {
      var input = row.querySelector('input');
      row.classList.toggle('on', !!(input && input.checked));
    });
    document.querySelectorAll('.pill').forEach(function (row) {
      var input = row.querySelector('input');
      row.classList.toggle('on', !!(input && input.checked));
    });
    var passport = form.querySelector('input[name="id_type"]:checked');
    if (passport && passport.value === 'passport') {
      idInput.placeholder = 'e.g. A1234567';
      idInput.setAttribute('inputmode', 'text');
    } else {
      idInput.placeholder = 'e.g. 12345678';
      idInput.setAttribute('inputmode', 'numeric');
    }
  }

  function digits(value) {
    return String(value || '').replace(/\D+/g, '');
  }

  function kenyanMobile(phone) {
    phone = String(phone || '').replace(/\D/g, '');
    if (phone.indexOf('254') === 0 && phone.length === 12) phone = phone.slice(3);
    if (phone.indexOf('0') === 0 && phone.length === 10) phone = phone.slice(1);
    if (!/^[0-9]{9}$/.test(phone) || /^(\d)\1{8}$/.test(phone)) return false;
    if (/12345678|01234567|87654321|98765432/.test(phone)) return false;
    var two = phone.slice(0, 2);
    if (two === '70' || two === '71' || two === '72' || two === '79' || two === '11') return true;
    var three = phone.slice(0, 3);
    if (/^(740|741|742|743|745|746|748|757|758|759|768|769)$/.test(three)) return true;
    return three >= '140' && three <= '146';
  }

  function buyerEmail(email) {
    email = String(email || '').trim().toLowerCase();
    if (!/^[a-z0-9._%+\-]+@[a-z0-9][a-z0-9.\-]*\.[a-z]{2,24}$/.test(email) || email.indexOf('..') !== -1) return false;
    var tld = email.split('.').pop();
    var allowed = {com:1,net:1,org:1,co:1,ke:1,me:1,io:1,info:1,biz:1,edu:1,ac:1,go:1,or:1,sc:1,ne:1,app:1,dev:1,email:1,live:1,uk:1,de:1,fr:1,ca:1,au:1,in:1,za:1,ng:1,ug:1,tz:1,rw:1,et:1,so:1,cloud:1,online:1,site:1,shop:1,tech:1,africa:1};
    return !!allowed[tld];
  }

  function prettyPhone(value) {
    var raw = digits(value).slice(0, 9);
    if (raw.length > 6) return raw.slice(0, 3) + ' ' + raw.slice(3, 6) + ' ' + raw.slice(6);
    if (raw.length > 3) return raw.slice(0, 3) + ' ' + raw.slice(3);
    return raw;
  }

  function localError() {
    if (!standId()) return 'Choose a stand.';
    var count = qty();
    if (count < 1 || count > 6) return 'Choose 1 to 6 tickets.';
    var phone = digits(phoneInput.value);
    if (!kenyanMobile(phone)) return 'Invalid phone number.';
    var idType = form.querySelector('input[name="id_type"]:checked');
    var idValue = String(idInput.value || '').replace(/\s+/g, '').toUpperCase();
    if (!idType || idType.value !== 'passport') {
      if (!/^[0-9]{6,9}$/.test(idValue)) return 'Enter the national ID number, 6 to 9 digits.';
    } else if (!/^[A-Z0-9]{6,12}$/.test(idValue)) {
      return 'Enter the passport number.';
    }
    var email = String(document.getElementById('email').value || '').trim();
    if (!buyerEmail(email)) return 'Enter a real email address. The tickets are sent there.';
    return '';
  }

  function seatLine(order) {
    var seats = order.seats || [];
    var nums = seats.map(function (seat) { return seat.seat; }).sort(function (a, b) { return a - b; });
    var name = seats.length ? seats[0].name : 'Stand';
    var span = 'Seat ' + (nums[0] || '');
    if (nums.length > 1 && nums[nums.length - 1] - nums[0] === nums.length - 1) {
      span = 'Seats ' + nums[0] + '–' + nums[nums.length - 1];
    } else if (nums.length > 1) {
      span = 'Seats ' + nums.join(', ');
    }
    return name + ' · ' + span + ' · Gate ' + order.gate + ' · Entrance ' + order.entrance;
  }

  function showTicket(order) {
    var done = document.getElementById('done');
    var qr = document.getElementById('done-qr');
    var copy = document.getElementById('done-copy');
    done.hidden = false;
    qr.innerHTML = order.qr || '';
    var total = order.money && order.money.total ? money(order.money.total) : '';
    copy.textContent = order.id + ' · ' + seatLine(order) + (total ? ' · ' + total : '') + '. Saved for this email. Log in with it to open the tickets again. The QR is on this screen.';
    form.hidden = true;
    document.querySelector('.paybar').hidden = true;
    done.scrollIntoView({behavior: 'smooth', block: 'start'});
  }

  var pollTimer = null;
  var expireTimer = null;
  var activeReference = '';
  var waitBox = document.getElementById('wait');
  var failBox = document.getElementById('fail');
  var paybar = document.querySelector('.paybar');

  function maskFrom(value) {
    var digits = String(value || '').replace(/\D/g, '');
    if (digits.indexOf('254') === 0) digits = digits.slice(3);
    if (digits.charAt(0) === '0') digits = digits.slice(1);
    if (digits.length < 6) return '+254';
    return '+254 ' + digits.slice(0, 3) + ' ••• ' + digits.slice(-3);
  }
  function hideSale() {
    form.hidden = true;
    if (paybar) paybar.hidden = true;
  }
  function showSale() {
    waitBox.hidden = true;
    failBox.hidden = true;
    form.hidden = false;
    if (paybar) paybar.hidden = false;
    pay.disabled = false;
  }
  function showFail(message) {
    if (expireTimer) clearInterval(expireTimer);
    if (pollTimer) clearInterval(pollTimer);
    hideSale();
    waitBox.hidden = true;
    document.getElementById('fail-copy').textContent = message || 'The payment did not go through.';
    failBox.hidden = false;
    failBox.scrollIntoView({behavior: 'smooth', block: 'start'});
  }
  function paintExpire(expires) {
    var node = document.getElementById('wait-expire');
    var left = Math.max(0, expires - Math.floor(Date.now() / 1000));
    var min = Math.floor(left / 60);
    var sec = left % 60;
    node.textContent = left > 0
      ? 'Prompt expires in ' + min + ':' + (sec < 10 ? '0' : '') + sec
      : 'That prompt window has ended. Resend it if you did not enter a PIN.';
  }
  function showWait(info) {
    hideSale();
    failBox.hidden = true;
    activeReference = info.reference;
    var total = info.total ? money(info.total) : '';
    var who = info.phone_mask || maskFrom(phoneInput.value);
    document.getElementById('wait-copy').textContent = 'We sent an M-Pesa prompt to ' + who + (total ? ' for ' + total : '') + '. Ticket number ' + (info.reference || '') + '. Enter your M-Pesa PIN to pay.';
    document.getElementById('step-sent').className = 'done';
    document.getElementById('step-pin').className = 'now';
    document.getElementById('step-tickets').className = '';
    document.getElementById('wait-alert').hidden = true;
    document.getElementById('change-box').hidden = true;
    waitBox.hidden = false;
    var expires = info.expires || Math.floor(Date.now() / 1000) + 120;
    paintExpire(expires);
    if (expireTimer) clearInterval(expireTimer);
    expireTimer = setInterval(function () { paintExpire(expires); }, 1000);
    waitBox.scrollIntoView({behavior: 'smooth', block: 'start'});
  }
  function sendAgain(phone) {
    var alertNode = document.getElementById('wait-alert');
    alertNode.hidden = true;
    fetch('/api/stand/resend', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'Accept': 'application/json'},
      credentials: 'same-origin',
      body: JSON.stringify({
        csrf: form.querySelector('input[name="csrf"]').value,
        reference: activeReference,
        phone: phone || ''
      })
    }).then(function (response) {
      return response.json();
    }).then(function (data) {
      if (!data || !data.ok) {
        alertNode.hidden = false;
        alertNode.textContent = (data && data.error) || 'The prompt was not sent again.';
        return;
      }
      showWait(data);
    }).catch(function () {
      alertNode.hidden = false;
      alertNode.textContent = 'Could not reach the desk. Try again.';
    });
  }
  function poll(reference) {
    var tries = 0;
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(function () {
      tries += 1;
      fetch('/payments/status.php?reference=' + encodeURIComponent(reference), {headers: {Accept: 'application/json'}, credentials: 'same-origin'})
        .then(function (response) { return response.json(); })
        .then(function (data) {
          if (!data || !data.ok) return;
          if (data.status === 'completed' && data.order) {
            clearInterval(pollTimer);
            if (expireTimer) clearInterval(expireTimer);
            document.getElementById('step-pin').className = 'done';
            document.getElementById('step-tickets').className = 'now';
            showTicket(data.order);
            waitBox.hidden = true;
          } else if (data.status === 'failed') {
            showFail(data.error || 'The payment failed.');
          }
        })
        .catch(function () {});
      if (tries > 40) {
        clearInterval(pollTimer);
        var alertNode = document.getElementById('wait-alert');
        alertNode.hidden = false;
        alertNode.innerHTML = 'Still waiting. If you entered your PIN, <a href="/pay/return?reference=' + encodeURIComponent(reference) + '">keep this payment open</a>. You can also resend the prompt.';
      }
    }, 3000);
  }

  minus.addEventListener('click', function () {
    qtyInput.value = String(Math.max(1, qty() - 1));
    paint();
  });
  plus.addEventListener('click', function () {
    qtyInput.value = String(Math.min(6, qty() + 1));
    paint();
  });
  form.addEventListener('change', paint);
  qtyInput.addEventListener('input', paint);
  phoneInput.addEventListener('input', function () {
    phoneInput.value = prettyPhone(phoneInput.value);
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var problem = localError();
    if (problem) {
      showAlert(problem);
      return;
    }
    showAlert('');
    pay.disabled = true;
    var payload = {
      csrf: form.querySelector('input[name="csrf"]').value,
      stand: standId(),
      qty: qty(),
      phone: digits(phoneInput.value),
      id_type: form.querySelector('input[name="id_type"]:checked').value,
      id_number: String(idInput.value || '').replace(/\s+/g, ''),
      email: String(document.getElementById('email').value || '').trim(),
      method: method()
    };
    fetch('/api/stand/pay', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'Accept': 'application/json'},
      credentials: 'same-origin',
      body: JSON.stringify(payload)
    }).then(function (response) {
      return response.json().then(function (data) {
        return {ok: response.ok, data: data};
      });
    }).then(function (pack) {
      var data = pack.data || {};
      if (data.ok && data.crypto) {
        showCrypto(data);
        pay.disabled = false;
        if (data.reference) poll(data.reference);
        return;
      }
      if (data.ok && data.reference) {
        showWait(data);
        poll(data.reference);
        return;
      }
      pay.disabled = false;
      showFail(data.error || 'Could not start that payment.');
    }).catch(function () {
      pay.disabled = false;
      showAlert('Could not reach the desk. Try again.');
    });
  });

  document.getElementById('change-number').addEventListener('click', function () {
    document.getElementById('change-box').hidden = false;
  });
  document.getElementById('resend').addEventListener('click', function () { sendAgain(''); });
  document.getElementById('change-send').addEventListener('click', function () {
    sendAgain(String(document.getElementById('new-phone').value || '').replace(/\D/g, ''));
  });
  document.getElementById('try-again').addEventListener('click', showSale);
  document.getElementById('crypto-close').addEventListener('click', function () {
    document.getElementById('crypto-modal').hidden = true;
  });
  document.querySelectorAll('#crypto-modal .copybtn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      copyField(document.getElementById(btn.getAttribute('data-copy')), btn);
    });
  });

  paint();
  var preset = new URLSearchParams(window.location.search).get('stand');
  var standRadios = form.querySelectorAll('input[name="stand"]');
  for (var i = 0; i < standRadios.length; i++) {
    if (standRadios[i].value === preset) {
      standRadios[i].checked = true;
      paint();
    }
  }
  if (boot.notice && boot.notice.reference && boot.notice.ok && !boot.notice.crypto) {
    showWait(boot.notice);
    poll(boot.notice.reference);
  } else if (boot.notice && boot.notice.crypto && boot.notice.ok) {
    showCrypto(boot.notice);
    poll(boot.notice.reference);
  } else if (boot.notice && boot.notice.error) {
    showFail(boot.notice.error);
  }
})();
