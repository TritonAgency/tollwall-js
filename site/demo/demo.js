// The demo page. Everything here uses the public SDK API exactly as a customer site would.
(function () {
  'use strict';
  var T = window.Tollwall;
  var $ = function (id) { return document.getElementById(id); };

  var ARTICLES = [
    { title: 'What a placement is', meta: '2 min · the basics', body: [
      'A placement is a named spot in your site where a paywall might show: "read_article", "export", "add_teammate". You register it; TollWall decides what happens there.',
      'Because the decision lives in the dashboard, you can move the paywall, change who sees it, or turn it off without shipping your site again.' ] },
    { title: 'Rules, in plain words', meta: '3 min · targeting', body: [
      'Each placement has rules. A rule says who it is for ("article_index is 3 or more") and who skips it ("anyone with the pro entitlement").',
      'The first rule that matches wins. No rule matches? The visitor walks straight through.' ] },
    { title: 'Variants and holdouts', meta: '4 min · experiments', body: [
      'A rule can split visitors between paywalls by weight. The split is a hash of the user id and the rule id, so the same person always lands in the same variant.',
      'A variant with no paywall is a holdout: those visitors get the feature for free, and you learn what the paywall is really worth.' ] },
    { title: 'What happens when TollWall is down', meta: '2 min · reliability', body: [
      'The SDK fails open. If the configuration cannot be loaded, register() runs your feature and reports the outcome "error".',
      'Your site keeps working. A paywall that takes the whole site down with it is worse than no paywall.' ] },
    { title: 'Test mode and the fast clock', meta: '3 min · testing', body: [
      'With a test key nothing is charged. The SDK shows a clearly labeled test dialog instead of a checkout.',
      'Test subscriptions renew on a compressed clock: a month is 5 minutes. You can watch a renewal, and an expiration, before your coffee gets cold.' ] }
  ];

  var list = $('articles');
  var current = 0;
  var lines = [];

  function log(text) {
    var t = new Date().toTimeString().slice(0, 8);
    lines.unshift(t + '  ' + text);
    lines = lines.slice(0, 12);
    $('readout-log').textContent = lines.join('\n');
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }

  function openArticle(index) {
    var a = ARTICLES[index - 1];
    current = index;
    $('reader').setAttribute('data-open-index', String(index));
    $('reader-label').textContent = 'Reader · article ' + index + ' of ' + ARTICLES.length;
    var h = $('h-reader');
    h.textContent = a.title;
    h.hidden = false;
    var body = $('reader-body');
    body.textContent = '';
    a.body.forEach(function (p) { body.appendChild(el('p', '', p)); });
    Array.prototype.forEach.call(list.querySelectorAll('.article'), function (b) {
      if (Number(b.getAttribute('data-index')) === index) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
  }

  function closeArticle() {
    current = 0;
    $('reader').removeAttribute('data-open-index');
    $('reader-label').textContent = 'Reader';
    $('h-reader').hidden = true;
    var body = $('reader-body');
    body.textContent = '';
    body.appendChild(el('p', 'empty', 'Pick an article. The first two open for everyone; from the third on you need Plus.'));
    Array.prototype.forEach.call(list.querySelectorAll('.article'), function (b) { b.removeAttribute('aria-current'); });
  }

  ARTICLES.forEach(function (a, i) {
    var index = i + 1;
    var free = index < 3;
    var li = el('li');
    var b = el('button', 'article');
    b.type = 'button';
    b.setAttribute('data-index', String(index));
    b.appendChild(el('span', 'num', '0' + index));
    var text = el('span');
    text.appendChild(el('span', 'title', a.title));
    text.appendChild(el('span', 'meta', a.meta));
    b.appendChild(text);
    var chip = el('span', free ? 'chip mint' : 'chip tangerine', free ? 'Free' : 'Plus');
    if (!free) {
      // Paid articles read "Plus" until the customer owns it, then "Open".
      chip.setAttribute('data-tollwall-hide-if', 'pro');
      var open = el('span', 'chip mint', 'Open');
      open.setAttribute('data-tollwall-show-if', 'pro');
      open.hidden = true;
      b.appendChild(chip);
      b.appendChild(open);
    } else {
      b.appendChild(chip);
    }
    b.addEventListener('click', function () {
      if (!T) { openArticle(index); return; } // the SDK did not load: never block the page
      T.register('read_article', { article_index: index }, function () { openArticle(index); })
        .then(function (r) { log('register read_article #' + index + ' -> ' + r.outcome); });
    });
    li.appendChild(b);
    list.appendChild(li);
  });

  if (!T) {
    $('readout-json').textContent = 'The SDK did not load. The page still works: that is the point.';
    document.documentElement.classList.add('tollwall-ready');
    return;
  }

  function render(info) {
    $('readout-user').textContent = T.getAppUserId();
    $('readout-entitled').textContent = String(T.hasEntitlement('pro'));
    $('readout-entitled').className = T.hasEntitlement('pro') ? 'ok' : '';
    if (info) {
      $('readout-json').textContent = JSON.stringify(info, null, 2);
      $('readout-time').textContent = 'as of ' + new Date(info.as_of).toTimeString().slice(0, 8);
    }
    // Lost access (expired or reset) while a paid article is open: close it.
    if (current >= 3 && !T.hasEntitlement('pro')) closeArticle();
  }

  T.on('customerInfo', function (info) { log('customerInfo: [' + info.active_entitlements.join(', ') + ']'); render(info); });
  T.on('paywallOpen', function (e) { log('paywallOpen ' + e.placement); });
  T.on('paywallClose', function (e) { log('paywallClose ' + e.outcome); });
  T.on('purchase', function (e) { log('purchase ' + (e.productIdentifier || '(restored)')); });

  $('export').addEventListener('tollwall:result', function (e) {
    var o = e.detail.outcome;
    log('register export -> ' + o);
    $('export-toast').textContent = o === 'declined' ? 'Export needs Plus.' : 'Export allowed: the download started.';
  });
  $('restore').addEventListener('tollwall:restore', function (e) {
    var info = e.detail.customerInfo;
    $('action-toast').textContent = e.detail.error ? 'Restore failed. Try again.'
      : info.active_entitlements.length ? 'Restored: Plus is active.' : 'Nothing to restore for this user.';
    log('restore -> [' + (info ? info.active_entitlements.join(', ') : 'error') + ']');
  });
  $('manage').addEventListener('tollwall:manage', function (e) {
    $('action-toast').textContent = e.detail.error ? 'Could not open the subscription page. Try again.' : 'Subscription page opened in a new tab.';
    log('manage -> ' + (e.detail.error ? (e.detail.error.code || 'error') : 'opened'));
  });
  $('reset').addEventListener('click', function () {
    var b = $('reset');
    b.setAttribute('aria-busy', 'true');
    closeArticle();
    $('export-toast').textContent = '';
    T.reset().then(function (info) {
      $('action-toast').textContent = 'New anonymous user. The barrier is down again.';
      log('reset -> new user');
      render(info);
    }, function () {
      $('action-toast').textContent = 'Could not reach TollWall. Try again.';
    }).then(function () { b.removeAttribute('aria-busy'); });
  });

  render(null);
  T.getCustomerInfo().then(render, function () {
    $('readout-json').textContent = 'TollWall is unreachable right now. The SDK fails open: everything on this page still works.';
  });
})();
