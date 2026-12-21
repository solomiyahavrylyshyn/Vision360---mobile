/* =========================================================
   Vision 360 Mobile — clickable prototype
   Router + wiring over the accepted design screens.
   ========================================================= */
(function () {
  'use strict';

  var META = window.__SCREENS__ || [];
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var byId = function (id) { return document.getElementById(id); };

  var phone = byId('phone');
  var viewport = byId('viewport');
  var MISS = [];

  /* =========================================================
     Local store. This is a field app: what the tech enters has to survive
     a dead battery, a closed tab and a day with no signal. Static hosting
     has no server of ours, so the device is the store — the same
     offline-first shape the technicians asked for. One versioned key;
     every write is small and immediate.
     ========================================================= */
  var DB_KEY = 'v360.data.v1';
  var db = (function () {
    try { return JSON.parse(localStorage.getItem(DB_KEY) || '{}') || {}; } catch (e) { return {}; }
  })();
  function saveDb() { try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (e) { } }
  function remember(key, val) { db[key] = val; saveDb(); }
  function recall(key, dflt) { return Object.prototype.hasOwnProperty.call(db, key) ? db[key] : dflt; }
  function forgetAll() { db = {}; try { localStorage.removeItem(DB_KEY); localStorage.removeItem('v360.overview'); } catch (e) { } }

  /* App data that boot-time code reads. It sits up here, above every block
     that could touch it, because `var` hoists the name and not the value —
     declared any later, a restore that runs at boot would find `undefined`.
     Two bugs in this file came from exactly that. */
  /* The customer's signature on the option sheet. Declared up here with the
     rest of the boot-time state, because the action that reads it is defined
     far above the pad that sets it. */
  var estSigned = false;
  var estSignedAt = '';          // the moment the customer actually signed
  var estPresented = false;      // the customer sheet was actually opened
  var payMethod = '';            // which way the money came in, if it did
  var photosThisVisit = 0;       // proof for the install crew, reset per job
  var goBacks = [];              // return visits raised at close-out, for dispatch

  /* =========================================================
     Plan selection: the monthly figure the customer is shown.

     It was four read-only tiles, a dropdown that did not drop and an
     "Add down payment" that did nothing — sitting under a heading that
     never said what any of it was for. Meanwhile every "/month" on the
     option cards was a number typed into the mock-up.

     A plan is a rate and a term; the monthly payment follows from those
     and the amount financed, by the ordinary amortisation formula. Pick
     a different plan or put money down and every monthly figure in the
     estimate moves, because they are all the same calculation.

     The board's own default reconciles at 24 months, not the 12 its tile
     claimed: $1,109 at 7.99% over 24 gives $50.15, which is the $50.20
     it drew. The term was the typo, so the term is what changed.
     ========================================================= */
  /* Marek, Oct 12: a finance plan is a name and a percentage kept in
     settings, applied to the option's full price — not a lender's card. */
  /* Marek, Oct 21 + R-007.1: the plan is chosen on each option, not once
     for the estimate — the full amount, or one of the company's finance
     plans, a name and a monthly percentage. APR, terms and a monthly
     factor tile are the lender's business and are not shown. */
  var PLANS = [
    { name: 'Full amount', rate: 0 },
    { name: 'Low monthly', rate: 1.25 },
    { name: 'Ally', rate: 1.29 },
    { name: 'Easy pay', rate: 1.79 }
  ];
  var DEFAULT_PLAN = 1;               // the company's default for a new option
  var optionPlans = recall('optionPlans', {});   // option name -> plan index
  var formPlanIdx = DEFAULT_PLAN;     // the plan on the option being built
  /* The warranty line on an option, as the web app keeps it — up here
     because the option form that fills it is built long before the block
     that reads it. A new option starts as the web's does: the label
     "Warranty", the title and detail empty. */
  var WARRANTY_FIELDS = [
    { key: 'label', label: 'Label', max: 20 },
    { key: 'title', label: 'Title', max: 24 },
    { key: 'detail', label: 'Detail', max: 36 }
  ];
  var NEW_WARRANTY = { label: 'Warranty', title: '', detail: '' };
  var deposit = 0;                    // what the customer hands over on the day
  /* Marek, Oct 8 + 12: the deposit applies to every option and is part of
     its full price — 10% as a rule; a fixed sum is the other way to say it.
     A percentage works out differently on each option, so it is asked for
     against the option's total. */
  var depositPct = recall('depositPct', 10);
  function effectiveDeposit(total) {
    return depositPct > 0 ? Math.round(total * depositPct) / 100 : deposit;
  }
  // the invoice: what was done beyond the estimate, and when it was raised,
  // sent and paid. Up here with the other boot-time data because the blocks
  // that render them run long before the block that used to declare them.
  var extraItems = recall('extraItems', []);
  var invCreatedAt = recall('invCreatedAt', '');
  var invSentAt = recall('invSentAt', '');
  var invPaidAt = recall('invPaidAt', '');
  var invNum = recall('invNum', '');          // the current invoice's number
  if (/^INV-/.test(invNum)) invNum = '';       // the old INV-26-10-123 numbers give way to the web's
  var invTemp = recall('invTemp', false);      // M2-9: made offline, numbered at sync
  /* M2-9 (call 11.11): made offline, the number is the customer's with XX
     in place of the count — 10512-IXX, 10512-EXX — and the technician's
     screens add "number after sync"; the server gives the real one. */
  function nextTempNo(j, letter) { return ((j && j.cust) || '10512') + '-' + (letter || 'I') + 'XX'; }
  if (/^TMP-/.test(invNum)) invNum = nextTempNo(null, 'I');
  // the next number of the customer's own sequence: 10512-I01, 10512-E03
  function nextDocNo(j, letter) {
    var key = letter === 'E' ? 'estSeqs' : 'invSeqs';
    var seqs = recall(key, {}), c = (j && j.cust) || '10512';
    seqs[c] = (seqs[c] || (letter === 'E' && c === '10512' ? 2 : 0)) + 1; remember(key, seqs);
    return c + '-' + letter + String(seqs[c]).padStart(2, '0');
  }
  // the technician's own screens say a temporary number is one
  function invDisplay() { var n = invNo(); return invTemp ? n + ' · number after sync' : n; }
  var invSeq = recall('invSeq', 122);         // the board's INV-26-03-123 was the 123rd
  var invPaidSoFar = recall('invPaidSoFar', 0);   // partial payments taken against the invoice
  var invBase = null;                             // retired: an issued invoice is frozen (invFrozen)
  var invFrozen = recall('invFrozen', null);      // M7-2: the invoice's own lines and total, as made
  /* M7-6: every job has its own invoice — number, lines, payments, dates.
     The fields below hold the open job's; another job's wait in invByJob. */
  var invByJob = recall('invByJob', {});
  var invMailQ = recall('invMailQ', false);       // QA 16.11 (R-011): emailed offline — goes after sync
  var invOwner = recall('invOwner', null);
  function invSnap() {
    return { invNum: invNum, invTemp: invTemp, invPaidSoFar: invPaidSoFar, invCreatedAt: invCreatedAt, invSentAt: invSentAt,
      invPaidAt: invPaidAt, invFrozen: invFrozen, invFinancing: invFinancing, payMethod: payMethod,
      receipt: receipt, cardSig: cardSig, invMailQ: invMailQ, invCheckPend: invCheckPend };
  }
  function invRestore(o) {
    o = o || {};
    invNum = o.invNum || ''; invTemp = !!o.invTemp; invPaidSoFar = o.invPaidSoFar || 0;
    invCreatedAt = o.invCreatedAt || ''; invSentAt = o.invSentAt || ''; invPaidAt = o.invPaidAt || '';
    invFrozen = o.invFrozen || null; invFinancing = !!o.invFinancing; payMethod = o.payMethod || '';
    remember('invNum', invNum); remember('invTemp', invTemp); remember('invPaidSoFar', invPaidSoFar);
    remember('invCreatedAt', invCreatedAt); remember('invSentAt', invSentAt); remember('invPaidAt', invPaidAt);
    remember('invFrozen', invFrozen); remember('invFinancing', invFinancing);
    // the payment card and the customer's signature on it are this job's too
    receipt = o.receipt || null; cardSig = o.cardSig || ''; invMailQ = !!o.invMailQ; remember('invMailQ', invMailQ);
    remember('receipt', receipt); remember('cardSig', cardSig);
    invCheckPend = o.invCheckPend || 0; remember('invCheckPend', invCheckPend);
    setTimeout(function () { paintReceipt(); paintCardSig(); paintFinChip(); }, 0);
  }
  function syncInvOwner() {
    if (typeof JOBS === 'undefined' || !JOBS[jobIdx]) return;
    var k = String(jobIdx);
    if (invOwner === null) { invOwner = k; remember('invOwner', k); return; }
    if (invOwner === k) return;
    invByJob[invOwner] = invSnap();
    invRestore(invByJob[k]);
    invOwner = k; remember('invOwner', k); remember('invByJob', invByJob);
  }
  /* The lines go on the invoice as they are now and stay so: the job's
     lines are marked with the invoice's number, and a line marked so is
     locked (M7-3). */
  function freezeInvoice(j, no) {
    var rows = invoiceRows(j).map(function (r) { return { name: r.name, price: r.price, disc: !!r.disc, est: !!r.est, tax: r.tax || 0 }; });
    var total = Math.round(rows.reduce(function (a, r) { return a + r.price; }, 0) * 100) / 100;
    if (j) {
      if (j.sold && !j.sold.invoiced) {
        j.sold.invoiced = no;
        (j.items || []).forEach(function (it) { if (it.from === 'estimate' && !it.inv) it.inv = no; });
      }
      siteItems(j).forEach(function (it) { if (!it.inv) it.inv = no; });
      saveJobs();
    }
    invFrozen = { no: no, rows: rows, total: total };
    remember('invFrozen', invFrozen);
    if (typeof renderJobItems === 'function') renderJobItems();
    return invFrozen;
  }
  var quickClose = false;                         // completing the job without the closeout form
  var COMPANY_NAME = 'AND Services';             // the company's name from its settings (M5-7)
  var SIGNOFF_REQUIRED = true;                    // company setting: AND Services asks for a completion sign-off
  var START_RADIUS_FT = 100;                      // Marek, Oct 21: "50 to 100 feet"
  var GPS_SLACK_FT = 50;                          // the phone's own accuracy, allowed on top of the radius
  var locationOn = recall('locationOn', true);    // the phone's location services, switched in More
  function setLocation(on) {
    locationOn = !!on; remember('locationOn', locationOn);
    paintLocation();
  }
  function paintLocation() {
    var sw = document.getElementById('locSw'), note = document.getElementById('locNote');
    if (sw) {
      sw.style.background = locationOn ? '#4A6FA5' : '#DDE3EE';
      var knob = sw.firstElementChild;
      if (knob) { knob.style.right = locationOn ? '3px' : ''; knob.style.left = locationOn ? '' : '3px'; }
    }
    if (note) note.textContent = 'On · set by your company';    // the company's rule; the phone's own location is in Permissions
  }
  var changesPrevTotal = null;                    // what the estimate was worth before changes were requested

  // an option's own plan; one saved before plans were per option gets the default
  function planIdxOf(name) {
    var i = optionPlans[name];
    return typeof i === 'number' && PLANS[i] ? i : DEFAULT_PLAN;
  }
  function planOf(name) { return PLANS[planIdxOf(name)]; }
  // a plan's monthly percentage of the amount financed
  function planFactor(p) {
    return p.rate / 100;
  }
  // with no plan given, the option being built
  function monthlyFor(total, p) {
    p = p || PLANS[formPlanIdx];
    if (!p.rate) return 0;
    return Math.round(total * planFactor(p) * 100 + 1e-9) / 100;   // M6-5: the deposit is not taken off the monthly
  }
  var MONTHLY_FACTOR = 0.0129;        // kept for anything still reading it directly

  // filled by the job-header pass, read by the paint that swaps Start for
  // Complete — both run long before this file's midpoint
  var jobHeaderBtns = [];

  var RATING = ['Good', 'Attention', 'Immediate'];   // the Report Card's three-state control

  /* Lift overlays out of the scrolling viewport into the phone itself, so a
     bottom sheet dims and covers the status bar and tab bar too. */
  var ovLayer = document.createElement('div');
  ovLayer.id = 'overlays';
  phone.appendChild(ovLayer);
  $$('.overlay', viewport).forEach(function (el) { ovLayer.appendChild(el); });
  phone.appendChild(byId('toast'));   // toasts sit above sheets

  /* The running clock said "On site" on one screen only. Open Job Details
     and the last thing telling you a job was still going disappeared —
     which is exactly when you want to know you haven't already closed it
     out. It isn't a screen's banner, it's the phone's: it sits under the
     status bar with the connection line, and shows for as long as the
     clock runs, wherever you are. */
  var onsiteBar = (function () {
    var active = byId('home-active');
    var bar = active && active.children[0];
    if (!bar || !/background:#16A34A/.test(bar.getAttribute('style') || '')) {
      MISS.push('home-active :: on-site bar');
      return null;
    }
    bar.dataset.tap = '1';
    bar.dataset.go = 'job-general';        // it was tappable where it used to live
    phone.insertBefore(bar, viewport);
    return bar;
  })();

  /* ---------- screen registry ---------- */
  var INFO = {};                                   // id -> {tabs, sb, title, section, overlay}
  META.forEach(function (m) { INFO[m.id] = m; });
  $$('.screen, .overlay', phone).forEach(function (el) {
    if (!INFO[el.id]) {
      INFO[el.id] = {
        id: el.id, title: el.id, section: 'app',
        tabs: el.dataset.tabs === 'on', overlay: el.classList.contains('overlay')
      };
    }
    INFO[el.id].overlay = el.classList.contains('overlay');
  });
  var isOv = function (id) { return !!(INFO[id] && INFO[id].overlay); };

  /* ---------- flow state ---------- */
  var state = {
    onsite: false,
    paused: false,      // on the job, off the clock — lunch, a parts run
    enroute: false,     // driving to the job — a status the button holds
    est: 'none',        // none draft review ready approved
    inv: 'none',        // none sent paid
    extra: false        // additional items added
  };
  /* Marek, Oct 12: the mobile estimate uses the web app's statuses — no
     manager review step and no separate "ready to present". A draft is
     presented to the customer; it comes back approved or declined; an
     approved one can have changes requested, be revised, and be resent for
     the customer's approval. Review and ready, if a phone saved them, read
     as a draft. */
  var EST = { none: 'est-empty', draft: 'est-draft', review: 'est-draft', ready: 'est-draft', changes: 'est-draft', approved: 'est-approved', declined: 'est-draft' };
  function estScreen() { return EST[state.est]; }
  function finScreen() {
    if (state.inv === 'paid') return 'inv-paid';
    if (state.inv === 'sent' || state.inv === 'created') return 'inv-sent';
    return 'fin-empty';
  }
  function homeScreen() { return state.onsite ? 'home-active' : 'home'; }
  var SHEET_PAGES = { photos: 1, files: 1, 'image-desc': 1, 'cust-jobs': 1, 'est-catalog': 1, 'est-custom-item': 1, 'hist-filters': 1, 'est-new-option': 1 };

  /* ---------- router ---------- */
  var stack = [];
  var scrollMem = {};

  function curPage() {
    for (var i = stack.length - 1; i >= 0; i--) if (!isOv(stack[i].id)) return stack[i].id;
    return null;
  }
  function topId() { return stack.length ? stack[stack.length - 1].id : null; }

  var ANIM = {
    push: ['inR', 'outL'], pop: ['inL', 'outR'],
    up: ['inU', 'outF'], down: ['inF', 'outU'], fade: ['inF', 'outF']
  };

  function animate(fromEl, toEl, kind) {
    var a = ANIM[kind][0], b = ANIM[kind][1];
    if (fromEl && fromEl !== toEl) {
      var s = $('.sc', fromEl); if (s) scrollMem[fromEl.id] = s.scrollTop;
      fromEl.classList.remove('on');
      fromEl.classList.add('leaving', 'anim-' + b);
      (function (el, cls) {
        setTimeout(function () { el.classList.remove('leaving', 'anim-' + cls); }, 330);
      })(fromEl, b);
    }
    toEl.classList.add('on', 'anim-' + a);
    setTimeout(function () { toEl.classList.remove('anim-' + a); }, 350);
    $$('.sc', toEl).forEach(function (s) {
      s.scrollTop = (kind === 'pop' || kind === 'down') ? (scrollMem[toEl.id] || 0) : 0;
    });
  }

  function closeOverlays(instant) {
    for (var i = stack.length - 1; i >= 0; i--) {
      if (isOv(stack[i].id)) { hideOverlay(stack[i].id, instant); stack.splice(i, 1); }
    }
  }
  function hideOverlay(id, instant) {
    var el = byId(id); if (!el) return;
    if (instant) { el.classList.remove('on'); return; }
    el.classList.remove('on');
    el.classList.add('leaving', 'anim-outF');
    setTimeout(function () { el.classList.remove('leaving', 'anim-outF'); }, 220);
  }

  function go(id, mode) {
    if (!id) return;
    if (id === 'BACK') return back();
    var el = byId(id);
    if (!el) { console.warn('[proto] no screen', id); return; }

    if (isOv(id)) {
      if (topId() === id) return;
      if (id === 'ov-job-actions' && typeof paintJobActions === 'function') paintJobActions();
      if (id === 'ov-period' && typeof paintPeriodRadios === 'function') paintPeriodRadios();
      stack.push({ id: id, mode: 'overlay' });
      el.classList.add('on', 'anim-inF');
      setTimeout(function () { el.classList.remove('anim-inF'); }, 250);
      chrome();
      return;
    }

    closeOverlays(true);
    var fromId = curPage();
    if (fromId === id) { chrome(); return; }
    var fromEl = fromId ? byId(fromId) : null;

    mode = mode || 'push';
    // Figma 12.12: Photos, Files and Add photo are full-height sheets — they come up from the bottom
    if (SHEET_PAGES[id] && mode === 'push') mode = 'modal';
    if (mode === 'tab' || mode === 'root') { stack = [{ id: id, mode: 'root' }]; animate(fromEl, el, 'fade'); }
    else if (mode === 'replace') {
      if (stack.length) stack[stack.length - 1] = { id: id, mode: stack[stack.length - 1].mode };
      else stack = [{ id: id, mode: 'root' }];
      animate(fromEl, el, 'fade');
    }
    else if (mode === 'modal') { stack.push({ id: id, mode: 'modal' }); animate(fromEl, el, 'up'); }
    else { stack.push({ id: id, mode: 'push' }); animate(fromEl, el, 'push'); }
    if (id === 'image-desc') { paintSlotBanner(); paintMediaForm(); var dvx = $('#image-desc [data-descval]'); if (dvx && !mediaEditing) { dvx.textContent = ''; dvx.dispatchEvent(new Event('input')); } }
    if (id === 'closeout') paintCloseout();
    // the invoice screens are painted from the same sum as the payment ones
    if (PAY_SCREENS.indexOf(id) > -1 ||
      ['fin-empty', 'inv-sent', 'inv-paid', 'add-empty', 'add-items'].indexOf(id) > -1) {
      paintPayScreens();
    }
    // a notes sheet opens at the top of its list, not where it was left
    if (id.indexOf('ov-note-') === 0) { var nl = $('.sc', el); if (nl) nl.scrollTop = 0; }
    chrome();
  }

  /* pop consecutive top pages while `test(id)` holds — used by the pickers */
  function popWhile(test) {
    if (stack.length < 2) return;
    var fromId = curPage(), popped = false;
    while (stack.length > 1 && test(topId())) { stack.pop(); popped = true; }
    if (!popped) return;
    var toId = curPage();
    if (toId !== fromId) animate(byId(fromId), byId(toId), 'pop');
    chrome();
  }

  function back() {
    if (stack.length < 2) return;
    var top = stack.pop();
    if (isOv(top.id)) { hideOverlay(top.id); chrome(); return; }
    var toId = curPage();
    animate(byId(top.id), byId(toId), top.mode === 'modal' ? 'down' : 'pop');
    chrome();
  }

  /* The tab a screen belongs to. A job and everything under it (photos,
     files, the customer's history) has no tab of its own: it stays in the
     tab it was opened from — a job opened from History keeps History lit,
     not Home (M1-1). */
  var TABOF = {
    home: 'home', 'home-active': 'home',
    'more-profile': 'more', 'more-settings': 'more', 'more-terms': 'more', 'more-privacy': 'more', 'more-delete': 'more', 'more-equipment': 'more', 'more-assets': 'more',
    'more-notifications': 'more', 'more-offline': 'more', 'more-help': 'more',
    'more-language': 'more', 'more-lock': 'more', 'more-devices': 'more', 'more-perm': 'more', 'more-legal': 'more', 'more-schedule': 'more', 'demo-tz': 'more', 'demo-tmp': 'more', 'more-safety': 'more', 'more-tutorials': 'more', 'more-storage': 'more', 'more-appearance': 'more', 'more-security': 'more', 'more-permissions': 'more', 'more-password': 'more',
    history: 'history', 'hist-filters': 'history', 'hist-search': 'history',
    'period-quarter': 'home', 'period-week': 'home',
    chat: 'chat', 'chat-thread': 'chat', timesheet: 'timesheet', more: 'more'
  };

  var tabOrigin = 'home', tabStacks = {};
  function chrome() {
    var pid = curPage(); if (!pid) return;
    if (typeof paintForceUpdate === 'function') paintForceUpdate();
    if (pid === 'est-draft' && typeof paintDraftAction === 'function') paintDraftAction();
    if (pid === 'est-draft' && typeof orderOptionsByPrice === 'function') orderOptionsByPrice('est-draft');
    if (pid === 'est-draft' && typeof paintAllCards === 'function') paintAllCards();
    if (pid === 'est-draft' && typeof tidyEstFooter === 'function') tidyEstFooter();   // notes and warranties after a reload too
    if (/^est-(draft|customer|approved|preview)$/.test(pid) && typeof paintEstPhotos === 'function') paintEstPhotos(pid);
    if (pid === 'est-customer' && typeof paintCustomerOptions === 'function') paintCustomerOptions();
    if (pid === 'est-customer' && typeof paintSigWhen === 'function') paintSigWhen();
    if (pid === 'home' && typeof paintUpcoming === 'function') paintUpcoming();
    if (pid === 'est-customer' && typeof paintCustomerEstNo === 'function') paintCustomerEstNo();
    if (pid === 'est-customer' && typeof paintBillTo === 'function') paintBillTo();
    if (pid === 'photos' && typeof rebuildPhotoGrid === 'function') rebuildPhotoGrid();
    // QA 16.11 (W-16): back from a template, the Forms list says what it is now
    if (pid === 'rc-overview' && typeof formsBox !== 'undefined' && formsBox) formsList(true);
    if (pid === 'rc-card' && typeof rcPaint === 'function') rcPaint();
    if (pid === 'est-catalog' && typeof paintCatalogAdded === 'function') setTimeout(paintCatalogAdded, 0);
    if ((pid === 'home' || pid === 'home-active' || pid === 'job-general') && typeof syncPhotoCounts === 'function' && typeof mediaBlk !== 'undefined' && mediaBlk) syncPhotoCounts();
    if (pid === 'cust-jobs' && typeof paintCustHead === 'function' && typeof JOBS !== 'undefined') paintCustHead(JOBS[jobIdx]);
    if (pid === 'history') { paintHistory(); if (typeof paintHistTags === 'function') paintHistTags(); }
    // while a job is In Progress, Home shows it, whichever job was opened from the list
    if ((pid === 'home' || pid === 'home-active') && state.onsite && typeof runIdx !== 'undefined' && runIdx > -1 && jobIdx !== runIdx) {
      jobIdx = runIdx; loadJob(); paintJob(); paintEnroute(); paintStartButtons();
    }
    if (typeof paintCustomerRotation === 'function') paintCustomerRotation();
    if (viewPast && (!isJobScreen(pid) || (viewPast.visit && pid === 'cust-jobs'))) leaveView();
    // the stage the tech moved this job to belongs to the job, not the session
    if (typeof JOBS !== 'undefined' && JOBS[jobIdx] && pid !== 'login') {
      JOBS[jobIdx].est = state.est;
      JOBS[jobIdx].inv = state.inv;
      // every navigation is a checkpoint
      remember('state', state);
      remember('jobIdx', viewPast ? viewPast.idx : jobIdx);   // a job being looked at is not the job
      remember('jobs', JOBS.map(function (j) {
        return { est: j.est, inv: j.inv, items: j.items, sold: j.sold, done: !!j.done, expenses: j.expenses,
          sentAt: j.sentAt || '', estType: j.estType || '', signoff: j.signoff || null, estNo: j.estNo || '', estTmp: !!j.estTmp, reopened: !!j.reopened, reopenReason: j.reopenReason || '', paused: !!j.paused, cancelled: !!j.cancelled, completedAt: j.completedAt || '', rcFilled: !!j.rcFilled, reopenReq: j.reopenReq || null, estDeclined: j.estDeclined || null, invNeeded: typeof j.invNeeded === 'boolean' ? j.invNeeded : null, paperApproved: j.paperApproved || null, pausedAt: j.pausedAt || 0, pausedFrom: j.pausedFrom || '', pauseReason: j.pauseReason || '', startReq: j.startReq || null, officeStartAt: j.officeStartAt || '', invList: j.invList || null, estSig: j.estSig || '', estBelow: j.estBelow || null, estMismatch: j.estMismatch || null, installTpls: j.installTpls || null };
      }));
    }
    paintDash();
    paintCard();
    paintStartButtons();
    var m = INFO[pid] || {};
    // Figma 12.12: a job's screens have no bottom navigation — the way out is the back arrow
    phone.setAttribute('data-tabs', m.tabs && !isJobScreen(pid) ? 'on' : 'off');
    phone.setAttribute('data-sb', m.sb ? 'dark' : 'light');
    if (SHEET_PAGES[pid]) phone.setAttribute('data-sheetpage', '1'); else phone.removeAttribute('data-sheetpage');
    var t = TABOF[pid];
    if (t) tabOrigin = t; else t = tabOrigin;
    $$('.tab', byId('tabbar')).forEach(function (el) {
      var on = el.dataset.tab === t;
      el.classList.toggle('on', on);
      var ic = $('.ic', el);
      ic.className = (on ? 'mif' : 'mi') + ' ic';
    });
  }

  /* ---------- toast ---------- */
  var toastT;
  function toast(msg, icon) {
    var t = byId('toast');
    byId('toastMsg').textContent = msg;
    $('.mi', t).textContent = icon || 'check_circle';
    t.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.classList.remove('on'); }, 2100);
  }

  /* ---------- element pickers ---------- */
  function norm(s) { return (s || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim(); }

  function byText(root, txt) {
    var t = norm(txt).toLowerCase();
    var all = $$('div,span', root).filter(function (e) { return norm(e.textContent).toLowerCase() === t; });
    return all.filter(function (e) {
      return !all.some(function (o) { return o !== e && e.contains(o); });
    });
  }
  function byIcon(root, name) {
    return $$('.mi,.mif', root).filter(function (e) { return norm(e.textContent) === name; });
  }
  // own text nodes only — for rows like `<div>This week<span class=mi>…</span></div>`
  function byOwnText(root, txt) {
    var t = norm(txt).toLowerCase();
    return $$('div,span', root).filter(function (e) {
      var own = '';
      for (var i = 0; i < e.childNodes.length; i++) {
        if (e.childNodes[i].nodeType === 3) own += e.childNodes[i].nodeValue;
      }
      return norm(own).toLowerCase() === t;
    });
  }
  // spec: "Text" | "~OwnText" | "@icon" | trailing "#n" (nth match) then "^n" (climb n ancestors)
  function sel(root, q) {
    var up = 0, nth = null;
    q = q.replace(/\^(\d+)$/, function (_, d) { up = +d; return ''; });
    q = q.replace(/#(\d+)$/, function (_, d) { nth = +d; return ''; });
    var list = q.charAt(0) === '@' ? byIcon(root, q.slice(1))
      : q.charAt(0) === '~' ? byOwnText(root, q.slice(1))
        : byText(root, q);
    if (nth !== null) list = list[nth] ? [list[nth]] : [];
    return list.map(function (e) {
      var x = e;
      for (var i = 0; i < up && x.parentElement && x.parentElement !== root; i++) x = x.parentElement;
      return x;
    });
  }

  /* Hiding by writing style.display='none' and restoring with '' deletes the
     element's own display, so a flex row comes back as a block and the layout
     falls apart. Remember what it was. */
  function toggleDisplay(el, show) {
    if (!el) return;
    if (el.dataset.disp === undefined) el.dataset.disp = el.style.display || '';
    el.style.display = show ? el.dataset.disp : 'none';
  }

  function mark(el, target, mode, act) {
    el.dataset.tap = '1';
    if (act) el.dataset.act = act; else el.dataset.go = target;
    if (mode) el.dataset.mode = mode;
  }

  /* specs: [query, target, mode]  — target 'BACK' pops, '@act:name' runs an action */
  function link(id, specs) {
    var root = byId(id);
    if (!root) { MISS.push(id + ' :: MISSING SCREEN'); return; }
    specs.forEach(function (sp) {
      var q = sp[0], target = sp[1], mode = sp[2];
      var els = sel(root, q);
      if (!els.length) { MISS.push(id + ' :: ' + q); return; }
      els.forEach(function (e) {
        if (e.dataset.go || e.dataset.act) return;
        if (target && target.indexOf('act:') === 0) mark(e, null, mode, target.slice(4));
        else mark(e, target, mode);
      });
    });
  }

  /* ---------- segmented controls ---------- */
  function seg(id, labels, active, onPick) {
    var root = byId(id); if (!root) return;
    var els = labels.map(function (l) { return sel(root, l)[0]; });
    if (els.some(function (e) { return !e; })) { MISS.push(id + ' :: seg ' + labels.join('/')); return; }
    var styles = els.map(function (e) { return e.getAttribute('style') || ''; });
    var ai = active, ii = active === 0 ? 1 : 0;
    var ACT = styles[ai], INA = styles[ii];
    var actIcon = $('.mi,.mif', els[ai]), inaIcon = $('.mi,.mif', els[ii]);
    var marker = null, markerFirst = false, iconPair = null;
    if (actIcon && !inaIcon) { marker = actIcon; markerFirst = els[ai].firstElementChild === actIcon; }
    else if (actIcon && inaIcon && norm(actIcon.textContent) !== norm(inaIcon.textContent)) {
      iconPair = {
        a: [norm(actIcon.textContent), actIcon.className, actIcon.getAttribute('style') || ''],
        i: [norm(inaIcon.textContent), inaIcon.className, inaIcon.getAttribute('style') || '']
      };
    }
    var cur = active;
    function paint(i, silent) {
      if (i === cur) return;
      var prev = cur; cur = i;
      els[prev].setAttribute('style', INA);
      els[i].setAttribute('style', ACT);
      if (iconPair) {
        setIcon($('.mi,.mif', els[prev]), iconPair.i);
        setIcon($('.mi,.mif', els[i]), iconPair.a);
      } else if (marker) {
        if (markerFirst && els[i].firstElementChild) els[i].insertBefore(marker, els[i].firstElementChild);
        else els[i].appendChild(marker);
      }
      if (onPick && !silent) onPick(i, labels[i], els[i]);
    }
    function setIcon(el, spec) { if (!el) return; el.textContent = spec[0]; el.className = spec[1]; el.setAttribute('style', spec[2]); }
    els.forEach(function (e, i) {
      e.dataset.tap = '1';
      e.dataset.seg = '1';
      e.addEventListener('click', function (ev) { ev.stopPropagation(); paint(i); }, true);
    });
    /* A caller that keeps the control in step with something else needs to
       be able to move it without being called back about it: fn(i) selects
       silently, fn() puts it back where it started. The dashboard's period
       has been asking for this and quietly getting undefined. */
    return function (i) { paint(typeof i === 'number' ? i : active, true); };
  }

  /* ---------- icon toggle (checkbox / switch) ---------- */
  function iconToggle(id, q, a, b, colorA, colorB) {
    var root = byId(id); if (!root) return;
    var els = sel(root, q);
    if (!els.length) { MISS.push(id + ' :: tgl ' + q); return; }
    els.forEach(function (e) {
      e.dataset.tap = '1';
      e.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var on = norm(e.textContent) === a;
        e.textContent = on ? b : a;
        e.className = on ? 'mif' : 'mi';
        if (colorA) e.style.color = on ? colorB : colorA;
      }, true);
    });
  }

  /* ---------- multi-select chips (on/off, independent) ---------- */
  function chips(id, onLabels, offLabels) {
    var root = byId(id); if (!root) return null;
    var on = onLabels.map(function (l) { return sel(root, l)[0]; }).filter(Boolean);
    var off = offLabels.map(function (l) { return sel(root, l)[0]; }).filter(Boolean);
    if (!on.length || !off.length) { MISS.push(id + ' :: chips'); return null; }
    var ON = { style: on[0].getAttribute('style'), icon: $('.mi,.mif', on[0]) };
    var OFF = { style: off[0].getAttribute('style') };
    var iconHTML = ON.icon ? ON.icon.outerHTML : '';
    var all = on.concat(off);
    function paint(c, isOn) {
      c.dataset.on = isOn ? '1' : '0';
      c.setAttribute('style', isOn ? ON.style : OFF.style);
      c.innerHTML = (isOn ? iconHTML : '') + c.dataset.label;
    }
    all.forEach(function (c) {
      c.dataset.label = norm(c.textContent).replace(/^check/, '');
      c.dataset.start = on.indexOf(c) > -1 ? '1' : '0';
      c.dataset.on = c.dataset.start;
      c.dataset.tap = '1';
      c.addEventListener('click', function (ev) {
        ev.stopPropagation();
        paint(c, c.dataset.on !== '1');
      }, true);
    });
    return function reset() {
      all.forEach(function (c) { paint(c, c.dataset.start === '1'); });
    };
  }

  /* ---------- iOS-style switches baked into the design ---------- */
  function switches(id, onToggle) {
    var root = byId(id); if (!root) return null;
    var found = [];
    $$('div', root).forEach(function (e) {
      var st = e.getAttribute('style') || '';
      if (!/width:52px;height:31px;border-radius:16px/.test(st)) return;
      var knob = e.firstElementChild; if (!knob) return;
      var startOn = /background:#4A6FA5/.test(st);
      e.dataset.tap = '1';
      e.style.transition = 'background .18s';
      knob.style.transition = 'left .18s,right .18s';
      function paint(on) {
        e.style.background = on ? '#4A6FA5' : '#DDE3EE';
        if (on) { knob.style.left = 'auto'; knob.style.right = '3px'; }
        else { knob.style.right = 'auto'; knob.style.left = '3px'; }
        e.dataset.on = on ? '1' : '0';
      }
      paint(startOn);
      e.addEventListener('click', function (ev) {
        ev.stopPropagation();
        paint(e.dataset.on !== '1');
        if (onToggle) onToggle(e, e.dataset.on === '1');
      }, true);
      found.push(function () { paint(startOn); });
    });
    // no argument resets to the design's own choice; an index selects one
    // without calling back, so a painter can mirror state into the control
    return function (i) {
      if (i === undefined || i < 0) { found.forEach(function (fn) { fn(); }); return; }
      paint(i, true);
    };
  }

  /* ---------- catalog Add / Added pills ---------- */
  function money(s) { var t = String(s); var m = t.replace(/[^0-9.]/g, ''); var v = parseFloat(m) || 0; return /^\s*[−-]/.test(t) ? -v : v; }
  function fmt(n) { return (n < 0 ? '−' : '') + '$' + Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  function catalog(id) {
    var root = byId(id); if (!root) return null;
    var addPills = sel(root, '@add^1'), donePills = sel(root, '@check^1');
    if (!addPills.length || !donePills.length) { MISS.push(id + ' :: catalog pills'); return null; }
    var ADD = { html: addPills[0].innerHTML, style: addPills[0].getAttribute('style') };
    var DONE = { html: donePills[0].innerHTML, style: donePills[0].getAttribute('style') };
    var pills = donePills.concat(addPills);
    var counter = root.querySelector('*');
    var cEl = null, sEl = null;
    $$('div', root).forEach(function (e) {
      var t = norm(e.textContent);
      if (/^\d+ items? added$/.test(t) && !cEl) cEl = e;
      if (/^Subtotal \$/.test(t) && !sEl) sEl = e;
    });
    function priceOf(p) {
      var box = p.parentElement, d = $$('div,span', box).filter(function (x) { return /^[−-]?\$[\d,]+\.\d\d$/.test(norm(x.textContent)); })[0];
      return d ? money(d.textContent) : 0;
    }
    // start from the numbers in the accepted design and move by deltas,
    // so the copy stays true until the user actually taps something
    var base = {
      n: cEl ? parseInt(norm(cEl.textContent), 10) || 0 : 0,
      sum: sEl ? money(sEl.textContent) : 0
    };
    function render() {
      if (cEl) cEl.textContent = base.n + (base.n === 1 ? ' item added' : ' items added');
      if (sEl) sEl.textContent = 'Subtotal ' + fmt(base.sum);
    }
    /* Add / Added answered the wrong question. Four filters is a quantity,
       and the only place to say four was the option screen, two taps back —
       so the technician added the filter, left, changed the number, and came
       back for the next item. Adding gives you the number to change, where
       you are; taking it to zero puts the item back on the shelf. */
    var STEP = 'display:inline-flex;align-items:center;gap:1px;background:#E7F6EC;' +
      'border:1px solid #16A34A;border-radius:9px;padding:2px';
    var STEPBTN = 'width:30px;height:30px;display:flex;align-items:center;justify-content:center;' +
      'color:#15803D;font-size:19px';
    var QTYSTYLE = 'min-width:24px;text-align:center;font:700 14px/1 Geist;color:#15803D;' +
      'font-variant-numeric:tabular-nums';

    function rowOf(p) {
      return p.closest('div[style*="border-radius:12px"]');
    }
    function qtyOf(p) { return parseInt(p.dataset.qty || '0', 10) || 0; }
    function recount() {
      var n = 0, sum = 0;
      pills.forEach(function (p) { var q = qtyOf(p); n += q; sum += q * priceOf(p); });
      base.n = n; base.sum = sum;
      render();
    }
    function setQty(p, q) {
      q = Math.max(0, q);
      p.dataset.qty = String(q);
      p.dataset.on = q > 0 ? '1' : '0';
      if (q > 0) {
        p.setAttribute('style', STEP);
        p.innerHTML = '<span class="mi" data-qminus style="' + STEPBTN + '">remove</span>' +
          '<span data-qty style="' + QTYSTYLE + '">' + q + '</span>' +
          '<span class="mi" data-qplus style="' + STEPBTN + '">add</span>';
      } else {
        p.setAttribute('style', ADD.style);
        p.innerHTML = ADD.html;
      }
      var row = rowOf(p);
      // the board left a green border on rows whose pill had gone back to Add
      if (row) row.style.border = q > 0 ? '1.5px solid #16A34A' : '1px solid #DDE3EE';
      recount();
    }

    pills.forEach(function (p) {
      p.dataset.tap = '1';
      // nothing is in the option until the technician puts it there
      setQty(p, 0);
      p.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var q = qtyOf(p);
        if (q === 0) q = 1;
        else if (ev.target.closest('[data-qplus]')) q += 1;
        else if (ev.target.closest('[data-qminus]')) q -= 1;
        else return;                       // the number itself is not a button
        p.classList.add('press');
        setTimeout(function () { p.classList.remove('press'); }, 200);
        setQty(p, q);
      }, true);
    });

    /* What the tech actually ticked, so it can be carried into the option. */
    return {
      selection: function () {
        return pills.filter(function (p) { return qtyOf(p) > 0; }).map(function (p) {
          var row = p.parentElement.parentElement;      // right column → the flex row
          var left = row.firstElementChild;
          var texts = $$('div', left).map(function (d) { return norm(d.textContent); });
          var known = BY_NAME[texts[0]];
          return {
            sku: known ? known.sku : '',
            name: texts[0] || 'Item',
            desc: texts[1] || '',
            warranty: '',
            price: priceOf(p),
            // every item carries its own type and category — Marek, Sep 10
            type: known ? known.type : 'service',
            cat: known ? known.cat : '',
            labor: known ? known.labor : 0,
            qty: qtyOf(p)
          };
        });
      },
      clear: function () { pills.forEach(function (p) { setQty(p, 0); }); }
    };
  }

  /* ---------- qty steppers ---------- */
  function steppers(id, totalLabels) {
    var root = byId(id); if (!root) return;
    var boxes = $$('div', root).filter(function (e) {
      if (e.children.length !== 3) return false;
      var a = $('.mi,.mif', e.children[0]), c = $('.mi,.mif', e.children[2]);
      return a && c && norm(a.textContent) === 'remove' && norm(c.textContent) === 'add';
    });
    if (!boxes.length) return;
    var lines = boxes.map(function (b) {
      var row = b.parentElement;
      var pEl = $$('div,span', row).filter(function (x) { return x !== b && !b.contains(x) && /^\$[\d,]+\.\d\d$/.test(norm(x.textContent)); })[0];
      var q = parseInt(norm(b.children[1].textContent), 10) || 1;
      var total = pEl ? money(pEl.textContent) : 0;
      return { box: b, qEl: b.children[1], pEl: pEl, unit: q ? total / q : total, q: q };
    });
    // totals keep the value from the design and move by the delta the tap causes
    var totEls = [];
    (totalLabels || []).forEach(function (lab) {
      var l = sel(root, lab)[0];
      if (!l) return;
      var row = l.parentElement;
      var v = $$('div,span', row).filter(function (x) { return x !== l && /^\$[\d,]+\.\d\d$/.test(norm(x.textContent)); })[0];
      if (v) totEls.push({ el: v, val: money(v.textContent) });
    });
    function shift(delta) {
      totEls.forEach(function (t) { t.val = Math.max(0, t.val + delta); t.el.textContent = fmt(t.val); });
    }
    lines.forEach(function (l) {
      [[0, -1], [2, 1]].forEach(function (p) {
        var btn = l.box.children[p[0]], d = p[1];
        btn.dataset.tap = '1';
        btn.addEventListener('click', function (ev) {
          ev.stopPropagation();
          var q = Math.max(1, l.q + d);
          if (q === l.q) return;
          l.q = q;
          l.qEl.textContent = String(l.q);
          if (l.pEl) l.pEl.textContent = fmt(l.unit * l.q);
          shift(d * l.unit);
        }, true);
      });
    });
  }

  /* =========================================================
     Wiring — the navigation graph
     ========================================================= */

  /* --- generic job tab strip (appears on 13 screens) --- */
  var JOBTABS = ['General', 'Notes', 'Report Card', 'Estimate', 'Finance'];
  function wireJobTabs(id) {
    var root = byId(id); if (!root) return;
    var strip = $$('div', root).filter(function (e) {
      if (e.children.length !== 5) return false;
      return JOBTABS.every(function (l, i) { return norm(e.children[i].textContent) === l; });
    })[0];
    if (!strip) { MISS.push(id + ' :: jobtabs'); return; }
    var acts = ['jobGeneral', 'jobNotes', 'jobRC', 'jobEst', 'jobFin'];
    strip.classList.add('fj-tabs');           // Figma 12.12: the job tabs are a segmented pill (app.css)
    JOBTABS.forEach(function (l, i) {
      var e = strip.children[i];
      e.dataset.tap = '1';
      e.dataset.act = acts[i];
    });
  }

  // close-out without the form; says whether the job actually closed
  function finishJob() {
    var j = JOBS[jobIdx];
    quickClose = true; ACT.closeoutComplete(); quickClose = false;
    return !!(j && j.done);
  }

  // the job goes live: on the tech's own Start, or when the office starts it
  /* QA 16.11 (R-003.3): "Yes, start" on a second job paused the first before
     the address check, and when the check refused the second, nothing ran.
     The first job is paused only once the second one really starts. */
  var switchTo = -1;
  function beginJob() {
    if (switchTo === jobIdx && runIdx > -1 && runIdx !== jobIdx) pauseRunning();
    switchTo = -1;
    var bj = JOBS[jobIdx];
    var resumed = !!(bj && bj.paused);
    if (bj) { bj.reopened = false; bj.reopenReason = ''; bj.paused = false; bj.startReq = null; }
    setRun(jobIdx);
    state.onsite = true;
    state.paused = false;
    state.enroute = false;          // you've arrived — the en route state is spent
    paintEnroute();
    paintJob();
    setClock('work');
    go('home-active', 'root');
    queued('Job status');
    toast(resumed ? 'Resumed · the clock goes on' : 'Job started · timer running', 'play_circle');
  }

  /* --- named actions --- */
  var ACT = {
    jobGeneral: function () { go('job-general', 'replace'); },
    jobNotes: function () { go('job-notes', 'replace'); },
    jobRC: function () { formsList(true); go('rc-overview', 'replace'); },
    jobEst: function () { go(estScreen(), 'replace'); },
    jobFin: function () { go(finScreen(), 'replace'); },

    /* Stopping the clock is not finishing the job. A tech breaks for lunch,
       drives for a part, waits on the customer — and the old button went
       straight to the close-out, which is a twelve-field form and the end of
       the visit. Pause holds the job open with the clock stopped; the way
       out is Complete, next to it. */
    /* M3-3: the timer is the Stop button — Stop makes the job Paused. It
       leaves "Current job" for Next jobs with "Paused · 1:12:05", and
       Start (or En route) carries on from there. */
    pauseJob: function () {
      if (!state.onsite || !mineRunning()) return;
      markPaused(JOBS[jobIdx]);
      state.onsite = false; state.paused = false;
      setRun(-1);
      setClock('off');
      queued('Job status', 'Status: Paused');
      paintEnroute(); paintStartButtons(); paintJob(); paintCard();
      if (curPage() === 'home-active') go('home', 'root');
      toast('Paused — the clock has stopped', 'pause_circle');
    },
    start: function () {
      if (pausePrompt('start')) return;
      // A9: Start again after a pause is not checked against the address
      if ((JOBS[jobIdx] || {}).paused && (JOBS[jobIdx] || {}).pausedFrom !== 'drive') { beginJob(); return; }
      /* Marek, Oct 12: the phone's distance from the job address can gate
         Start — payroll checks timesheets against GPS by hand today. */
      /* Marek, Oct 21: no location, no start — "You need to trigger turning
         your location on." And the warning starts at 50–100 feet from the
         address, not a quarter of a mile. */
      if (!locationOn) {
        confirmSheet({
          title: 'Turn on location to start',
          text: 'Starting a job checks where you are against the service address. Location services are off on this phone.',
          ok: 'Turn on location', alt: null,
          onOk: function () { setLocation(true); toast('Location on', 'my_location'); ACT.start(); }
        });
        return;
      }
      // M3-5: one request is enough — the card already says it was asked
      if ((JOBS[jobIdx] || {}).startReq) { toast('Start requested — the office starts the job', 'support_agent'); return; }
      locateThenStart();
    },
    /* M3-5: the office starts the job when the phone can't check the
       address — no GPS fix, or no map location. The card says so, and the
       time counts from the request. */
    askOfficeStart: function (reason) {
      var j = JOBS[jobIdx] || {};
      j.startReq = { at: clockNow(), reason: typeof reason === 'string' ? reason : 'No GPS fix' };
      saveJobs();
      queued('Start request', 'Start request — ' + j.startReq.reason);
      paintJob();
      if (!net.online) { toast('Request to start saved — it goes to the office when there is signal', 'cloud_off'); return; }
      toast('Start requested — the office will start ' + (j.name ? j.name + '’s' : 'the') + ' job', 'support_agent');
      // the demo plays the office's part: a dispatcher starts it from the web
      setTimeout(function () {
        if (state.onsite || !j.startReq) return;
        var at = jobIdx; for (var i = 0; i < JOBS.length; i++) if (JOBS[i] === j) at = i;
        jobIdx = at; loadJob();
        j.officeStartAt = clockNow(); j.startReq = null; saveJobs();
        beginJob();
        toast('Started by the office · ' + j.officeStartAt, 'play_circle');
      }, 4000);
    },
    enroute: function () {
      if (!state.enroute && curStatus() === 'inprogress') { closeOverlays(true); toast('The job is in progress — En route is not available', 'block'); return; }
      if (pausePrompt('enroute')) return;
      /* M3-3, A20: Stop while en route closes the drive and opens a pause,
         so a lunch on the way is not paid as drive time. */
      if (state.enroute && mineRunning()) {
        state.enroute = false;
        markPaused(JOBS[jobIdx]);
        JOBS[jobIdx].pausedFrom = 'drive';
        setRun(-1);
        setClock('off');
        queued('Job status', 'Status: Paused');
        paintEnroute(); paintJob();
        toast('Paused — the drive is closed, so a break is not paid as drive time', 'pause_circle');
        return;
      }
      /* M9-4 (#93): the drive out starts the day for a technician who
         clocks the day */
      if (!state.enroute && salaried && !(day.start && !day.end)) {
        confirmSheet({
          title: 'Start your day now?',
          text: 'Your day has not started. Going en route starts it at ' + clockNow() + '.',
          ok: 'Start day and go',
          onOk: function () { ACT.dayToggle(); ACT.enroute(); }
        });
        return;
      }
      state.enroute = !state.enroute;
      setRun(state.enroute ? jobIdx : (state.onsite ? runIdx : -1));
      if (state.enroute && JOBS[jobIdx]) JOBS[jobIdx].paused = false;
      paintEnroute();
      paintJob();
      setClock(state.enroute ? 'drive' : (state.onsite ? 'work' : 'off'));
      closeOverlays(false);
      queued('Job status');
      queuedFix(state.enroute ? 'Status: En route' : 'Status: Not en route');
      toast(state.enroute ? (net.online ? 'Marked en route' : 'Marked en route · sends when you’re back online') : 'No longer en route',
        state.enroute ? 'navigation' : 'undo');
    },
    dismissBanner: function (el) {
      var b = el.closest('div[style*="background:#1C2B3A"]') || el.parentElement;
      b.style.transition = 'opacity .2s,margin-top .22s,height .22s';
      b.style.overflow = 'hidden'; b.style.height = b.offsetHeight + 'px';
      requestAnimationFrame(function () { b.style.opacity = '0'; b.style.height = '0'; b.style.padding = '0 16px'; });
    },

    newOption: function () {
      if (optCount >= MAX_OPTIONS) {
        toast('Maximum ' + MAX_OPTIONS + ' options per job', 'block');
        return;
      }
      /* R-007.1 / FR-5.19: the web app does not create an estimate without
         a type, so the first option asks for it before anything else. */
      var jt = JOBS[jobIdx];
      if (state.est === 'none' && jt && !jt.estType) { askEstType(); return; }
      optionItems = [];              // a new option starts empty
      optAdjust = 0;
      optRevised = null; optDisc = 0; optDiscKept = false; adjMsg = null;
      editingOption = null;
      paintFormTitle();
      optionNoteText = '';
      renderOptionItems();
      paintOptionName();
      paintOptionNote();
      fillWarranty(NEW_WARRANTY);   // as in the web: the label "Warranty", title and detail empty
      setFormPlan(DEFAULT_PLAN);
      paintAdjust();
      go('est-new-option', 'modal');
    },
    estSaveOption: function () {
      if (!optionItems.length) {
        toast('Add at least one item before saving the option', 'info');
        return;
      }
      /* An option opened to be changed is saved over itself: its items and
         its price, the revised one included, under the same name. */
      if (editingOption) {
        var en = editingOption;
        editingOption = null;
        addOption(optionAdjusted(), optionItems, false, en);
        keepOptionExtras(en, typedWarranty());
        markEstUpdated();
        optionItems = []; optAdjust = 0; optRevised = null; optDisc = 0; optDiscKept = false; adjMsg = null;
        renderOptionItems();
        paintFormTitle();
        go('est-draft', 'root');
        queued('Estimate');
        toast(en + ' saved', 'check_circle');
        return;
      }
      var first = state.est === 'none';
      var wasChanges = state.est === 'changes';
      state.est = wasChanges ? 'changes' : 'draft';
      var total = optionAdjusted();
      var wanted = typedOptionName();
      /* The first option on an empty estimate used to take over the demo's
         Option A — its name, but the demo's items and price, so what the
         technician built was thrown away and B and C came along with it.
         The demo options go; the estimate holds what was built. */
      if (first) { clearSeedOptions(); estSeedCleared = true; remember('seedCleared', true); }
      // M2-9: the estimate gets its number when it is first saved — a
      // temporary one when there is no signal
      var ej = JOBS[jobIdx];
      if (ej && !ej.estNo) { ej.estTmp = !net.online; ej.estNo = ej.estTmp ? nextTempNo(ej, 'E') : nextDocNo(ej, 'E'); saveJobs(); }
      var warranty = typedWarranty();
      var added = addOption(total, optionItems, false, wanted);
      if (added && first) pickedOption = Object.keys(OPTION_TOTALS)[0] || pickedOption;
      if (added) {
        var wname = (Object.keys(OPTION_TOTALS).filter(function (k) { return OPTION_TOTALS[k] === total; }).slice(-1)[0] || wanted);
        keepOptionExtras(wname, warranty);
        markEstUpdated();
      }
      optionItems = [];
      optAdjust = 0;
      optRevised = null; optDisc = 0; optDiscKept = false; adjMsg = null;
      renderOptionItems();
      paintOptionName();
      go('est-draft', 'root');
      queued('Estimate');
      toast(added ? 'Option saved to draft estimate' : 'Maximum ' + MAX_OPTIONS + ' options per job');
    },
    estSendReview: function () {
      // however many options were built, they go up — four is the ceiling,
      // not a quota, and an estimate with two is still an estimate
      if (!optCount) {
        toast('Add an option before presenting it', 'info');
        return;
      }
      markPresented();
      go('est-customer', 'modal');
    },
    estApprove: function () { go('est-draft', 'replace'); },
    /* An approved estimate is not edited in place: it is marked as changes
       requested, revised, and resent for the customer's approval — the web
       app's workflow. What was signed stays signed until the new one is. */
    /* The customer asked for something different — the draft reopens and
       is presented again; nothing was signed, so nothing stands. */
    custChanges: function () {
      var j = JOBS[jobIdx] || {};
      changesPrevTotal = j.sold ? j.sold.total : null;
      state.est = 'changes';
      j.sentAt = '';                 // Changes requested, until it is resent
      delete estUpdated[String(jobIdx)]; remember('estUpdated', estUpdated);
      estPresented = false;
      resetCustomerSignature();
      closeOverlays(true);
      go('est-draft', 'root');
      paintDraftAction();
      queued('Estimate');
      toast('Customer asked for changes — revise the options and present again', 'edit_note');
    },
    /* Marek, Oct 12: the presentation is landscape, with portrait as the
       option. The screen turns in place. */
    rotateCustomer: function () {
      customerLandscape = !customerLandscape;
      paintCustomerRotation();
    },
    estChanges: function () {
      var j = JOBS[jobIdx] || {};
      changesPrevTotal = j.sold ? j.sold.total : null;
      state.est = 'changes';
      j.sentAt = '';
      /* Marek, Oct 21: the old signature stands for the old version only —
         the revised one is signed again before it becomes the order. */
      resetCustomerSignature();
      closeOverlays(true);
      go('est-draft', 'root');
      paintDraftAction();
      queued('Estimate');
      toast('Changes requested — revise the options and resend for approval', 'edit_note');
    },
    estOrder: function () {
      if (!custPicked && !((JOBS[jobIdx] || {}).paperApproved)) { toast('The customer picks an option first', 'touch_app'); return; }
      if (!estSigned) {
        // the button already says this; the toast says why

        toast('The customer signs first — that signature is the order', 'draw');
        return;
      }
      var pick = pickedOption;
      var total = OPTION_TOTALS[pick] || 0;
      var j = JOBS[jobIdx];
      if (j && !j.paperApproved) j.estSig = signatureImage($('#est-customer canvas')) || j.estSig || '';
      state.est = 'approved';
      paintApproved();
      // M6-14: what the customer signed earlier is on an invoice — the job
      // and the invoice change only by the technician's answer below
      var was = j && j.sold && j.sold.invoiced ? j.sold : null;
      if (j && !was) {
        /* Marek, Oct 21: a revised price is not a lower price on the items.
           The items keep their list prices and the difference is a discount
           line of its own — reports can then say who discounted how much. */
        var list = optionList(pick);
        j.sold = { option: pick, total: total, list: list || total, discount: optionDiscount(pick) };
        /* Marek: the items on the approved option are the job's items. Nobody
           retypes them — an approval that doesn't carry its own items leaves
           the crew working from a number. */
        /* A revised estimate replaces what the earlier version put on the
           job; what was added on the job itself stays. */
        j.items = mergeItems((j.items || []).filter(function (it) { return it.from !== 'estimate'; }),
          (OPTION_ITEMS[pick] || []).map(function (it) {
            var c = {}; for (var k in it) c[k] = it[k];
            c.from = 'estimate';
            return c;
          }));
      }
      renderJobItems();
      kpiSale(total);                              // the dashboard on Home moves
      closeOverlays(true);
      go('est-approved', 'root');
      queued('Estimate');
      toast('Order confirmed · ' + pick + ' signed — ' + fmt(total), 'check_circle');
      if (was && (was.option !== pick || Math.abs(was.total - total) > 0.004)) resignedOnInvoice(j, was, pick, total);
      changesPrevTotal = null;
    },
    /* M6-12 (#79): "Decline all options" — confirmed, with an optional
       reason. Declined is final, as on the web: read-only, no presenting;
       a new estimate is made on the job. No follow-up (Pro). */
    estDecline: function () {
      var el = sheetEl('ov-decline'), b = $('[data-sheetbody]', el);
      b.innerHTML = '<div style="display:flex;justify-content:center;padding:0 0 10px"><div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div></div>' +
        '<div style="font:600 18px/1.25 Geist">Decline all options?</div>' +
        '<div style="font:400 13.5px/1.45 Geist;color:#546478;margin:5px 0 12px">The estimate becomes Declined and cannot be approved later — the office makes a new one.</div>' +
        '<textarea data-dreason class="inp" rows="3" placeholder="Reason (optional) — e.g. Going with another company" style="width:100%;height:auto;padding:11px 12px;font:400 15px/1.5 Geist;resize:none"></textarea>' +
        '<div data-tap="1" data-dgo style="height:52px;display:flex;align-items:center;justify-content:center;margin-top:12px;border-radius:11px;background:#DC2626;color:#fff;font:600 16px/1 Geist">Decline all options</div>' +
        '<div data-back data-tap="1" style="height:44px;display:flex;align-items:center;justify-content:center;font:500 14.5px/1 Geist;color:#546478;margin-top:4px">Cancel</div>';
      b.onclick = function (ev) {
        if (!ev.target.closest('[data-dgo]')) return;
        var why = norm($('[data-dreason]', b).value);
        var j = JOBS[jobIdx];
        if (j) { j.estDeclined = { at: stamp(), reason: why }; saveJobs(); }
        state.est = 'declined';
        closeOverlays(true);
        go('est-draft', 'root');
        paintDraftAction();
        queued('Estimate', 'Estimate declined');
        toast('Declined by the customer on the device' + (why ? ' — ' + why : ''), 'block');
      };
      go('ov-decline', 'overlay');
    },
    estPaper: function () {
      var j = JOBS[jobIdx]; if (!j) return;
      var names = Object.keys(OPTION_TOTALS), pick = names[0], photo = false;
      var el = sheetEl('ov-paper'), b = $('[data-sheetbody]', el);
      function draw() {
        b.innerHTML = '<div style="display:flex;justify-content:center;padding:0 0 10px"><div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div></div>' +
          '<div style="font:600 18px/1.25 Geist">Mark approved — signed on paper</div>' +
          '<div style="font:400 13.5px/1.45 Geist;color:#546478;margin:5px 0 10px">Which option did the customer sign?</div>' +
          names.map(function (n) {
            var on = n === pick;
            return '<div data-tap="1" data-ppick="' + n + '" style="display:flex;align-items:center;gap:10px;padding:12px 0;border-top:1px solid #EDF0F5">' +
              '<span class="mi" style="font-size:21px;color:' + (on ? '#4A6FA5' : '#A9B4C2') + '">' + (on ? 'radio_button_checked' : 'radio_button_unchecked') + '</span>' +
              '<span style="flex:1;font:500 15px/1.3 Geist">' + n + '</span><span style="font:600 14.5px/1 Geist">' + fmt(OPTION_TOTALS[n] || 0) + '</span></div>';
          }).join('') +
          '<div data-tap="1" data-pphoto style="display:flex;align-items:center;gap:10px;padding:12px;margin-top:8px;border:1px dashed #C8D5E8;border-radius:11px;font:500 14px/1.3 Geist;color:' + (photo ? '#16A34A' : '#4A6FA5') + '">' +
          '<span class="mi" style="font-size:20px">' + (photo ? 'check_circle' : 'photo_camera') + '</span>' + (photo ? 'Photo of the paper copy attached' : 'Add a photo of the paper copy (optional)') + '</div>' +
          '<div data-tap="1" data-pgo style="height:52px;display:flex;align-items:center;justify-content:center;margin-top:12px;border-radius:11px;background:#16A34A;color:#fff;font:600 16px/1 Geist">Mark approved</div>' +
          '<div data-back data-tap="1" style="height:44px;display:flex;align-items:center;justify-content:center;font:500 14.5px/1 Geist;color:#546478;margin-top:4px">Cancel</div>';
      }
      b.onclick = function (ev) {
        var p = ev.target.closest('[data-ppick]');
        if (p) { pick = p.dataset.ppick; draw(); return; }
        if (ev.target.closest('[data-pphoto]')) { photo = !photo; draw(); return; }
        if (!ev.target.closest('[data-pgo]')) return;
        j.paperApproved = { at: stamp(), photo: photo, by: 'Marek Stroz' }; saveJobs();
        pickedOption = pick; estSigned = true; custPicked = true;
        ACT.estOrder();
        paintPaperNote();
        toast('Approved by hand — ' + pick + (photo ? ', paper copy attached' : ''), 'history_edu');
      };
      draw();
      go('ov-paper', 'overlay');
    },
    estDeclineOld: function () {
      state.est = 'draft';                 // still presentable — that's the fix
      markDeclined();
      closeOverlays(true);
      go('est-draft', 'root');
      queued('Estimate');
      // a decline with a date on it is a visit; without one it is a shrug
      toast('Declined — the estimate stays open', 'history_toggle_off');
    },
    openExtras: function () { go(extraItems.length ? 'add-items' : 'add-empty', 'replace'); },
    reinvoice: function (el) {
      /* Marek, Oct 21: a job can have several invoices — the next one bills
         only what the earlier ones did not, e.g. an upsell sold after. */
      var j = JOBS[jobIdx];
      if (j && !notInvoiced(j).length) { toast('Everything on this job is on ' + invNo() + ' — add the extra work to the job first', 'info'); return; }
      if (j) {
        j.invList = (j.invList || []).concat([{ no: invNo(), total: invoiceTotal(), paid: state.inv === 'paid' ? invoiceTotal() : invPaidSoFar, status: invStatus() }]);
        saveJobs();
      }
      invFrozen = null; remember('invFrozen', null);
      invFinancing = false; remember('invFinancing', false);
      invCheckPend = 0; remember('invCheckPend', 0);
      invPaidSoFar = 0; remember('invPaidSoFar', 0);
      state.inv = 'none';                  // a second invoice on the same job
      invCreatedAt = invSentAt = invPaidAt = '';
      remember('invCreatedAt', ''); remember('invSentAt', ''); remember('invPaidAt', '');
      // the new invoice has no payment of its own yet
      receipt = null; cardSig = ''; remember('receipt', null); remember('cardSig', '');
      renderJobItems();
      paintPayScreens();
      go('fin-empty', 'root');
      ACT.createInvoice(el);
    },
    optAddItem: function () { catalogTarget = 'option'; go('est-catalog', 'push'); },
    jobAddItem: function () {
      catalogTarget = 'job';
      // the design draws two items already ticked. On the estimate that is a
      // state worth keeping; on a job it would quietly bill the customer for
      // two things the technician never chose, so this opens empty.
      if (estCatalog) estCatalog.clear();
      go('est-catalog', 'modal');
    },
    estCatalogDone: function () {
      var picked = estCatalog ? estCatalog.selection() : [];
      if (estCatalog) estCatalog.clear();
      if (!canAdjust && picked.some(function (it) { return it.price < 0; })) {
        picked = picked.filter(function (it) { return it.price >= 0; });
        setTimeout(function () { toast('Discounts and coupons need Adjust price — left off', 'block'); }, 1200);
      }
      if (catalogTarget === 'job') { jobAddPicked(picked); return; }
      picked.forEach(function (it) {
        var n = it.qty || 1;
        var seen = optionItems.filter(function (o) { return o.name === it.name; })[0];
        if (seen) seen.qty += n;                    // the same item again is a quantity, not a row
        else optionItems.push({
          sku: it.sku, name: it.name, desc: it.desc, warranty: it.warranty,
          price: it.price, type: it.type, cat: it.cat, labor: it.labor,
          qty: n
        });
      });
      if (picked.length && optDisc > 0.004) { optDiscKept = true; adjMsg = null; }
      renderOptionItems();
      back();
      toast(picked.length ? picked.length + (picked.length === 1 ? ' item added' : ' items added') + ' to the option'
        : 'Nothing selected', picked.length ? 'check_circle' : 'info');
    },

    createInvoice: function (el) {
      var jn = JOBS[jobIdx];
      if (el && jn && invoiceRows(jn).length) { invPreview(jn); return; }
      if (jn && !invoiceRows(jn).length && (jn.sold && jn.sold.invoiced || (jn.items || []).some(function (it) { return it.inv; }))) {
        toast('Everything on this job is already invoiced — add the extra work to the job first', 'info');
        return;
      }
      invPaidSoFar = 0; remember('invPaidSoFar', 0);
      invBase = null; remember('invBase', null);
      /* Creating an invoice sent it in the same tap — the technician had no
         moment to look at it, and the spec keeps five minutes between
         Created and Sent. It is created; Send invoice sends it. */
      invCreatedAt = stamp(); remember('invCreatedAt', invCreatedAt);
      invSentAt = ''; remember('invSentAt', '');
      invPaidAt = ''; remember('invPaidAt', '');
      /* The web's format (FR-2.8 / FR-7.23): the customer's number, I, and
         that customer's invoice count — 10512-I01, then 10512-I02. M2-9:
         made offline, it carries a temporary number until the server gives
         the real one at sync. */
      var cj = JOBS[jobIdx] || {};
      invTemp = !net.online;
      if (invTemp) setTimeout(function () { queued('Invoice', 'Invoice created · ' + invNo()); }, 0);
      invNum = invTemp ? nextTempNo(cj, 'I') : nextDocNo(cj, 'I');
      remember('invNum', invNum); remember('invTemp', invTemp);
      freezeInvoice(cj, invNum);
      invFinancing = false; remember('invFinancing', false);
      state.inv = 'created';
      paintPayScreens();
      go('inv-sent', 'replace');
      toast('Invoice ' + invDisplay() + ' created — send it when it is ready', 'receipt_long');
    },
    payDone: function () {
      invPaidAt = stamp(); remember('invPaidAt', invPaidAt);
      if (curPage() === 'pay-card' && !net.online) {
        toast('No signal — the card can’t be charged yet', 'cloud_off');
        return;
      }
      state.inv = 'paid';
      payMethod = curPage() === 'pay-apps' ? (appsMethod || appsPick) : (PAY_LABEL[curPage()] || 'Card');
      var wasCheck = curPage() === 'pay-check';
      if (wasCheck) { invCheckPend += payAmount; remember('invCheckPend', invCheckPend); }
      paintReceipt(curPage());
      if (!wasCheck) kpiPaid(payAmount);            // what was actually collected lands in Revenue; a check once it clears
      resetPayForms();
      closeOverlays(true);
      go('inv-paid', 'root');
      queued('Payment');
      toast(net.online ? 'Payment received · ' + fmt(payAmount)
        : 'Payment recorded offline · will post when you have signal');
    },
    addItemsDone: function () {
      var picked = addCatalog ? addCatalog.selection() : [];
      if (addCatalog) addCatalog.clear();
      /* Marek, Oct 21: what is added on site goes on the job, and the
         invoice is made from the job — not straight onto the invoice,
         where the job would no longer match it. */
      var j = JOBS[jobIdx];
      if (j) {
        j.items = mergeItems(j.items || [], picked.map(function (it) {
          return {
            sku: it.sku, name: it.name, desc: it.desc, price: it.price,
            type: it.type, cat: it.cat, labor: it.labor, qty: it.qty || 1, from: 'site'
          };
        }));
        saveJobs();
      }
      renderJobItems();
      paintPayScreens();
      go(finScreen(), 'replace');
      if (picked.length) toast(picked.length + (picked.length === 1 ? ' item' : ' items') + ' added to the job and the invoice', 'add_task');
      var n = picked.reduce(function (a, it) { return a + (it.qty || 1); }, 0);
      toast(n ? n + ' ' + (n === 1 ? 'item' : 'items') + ' added to the invoice'
        : 'Nothing added', 'playlist_add');
    },

    // Figma 12.12: one Save under the card; with nothing changed it is off
    rcSave: function () {
      if (!rcSt().dirty) { toast('Nothing to save — no changes yet', 'info'); return; }
      rcDoSave();
    },
    rcBack: function () { rcLeave(); },
    present: function () {
      custPicked = false;
      // QA 16.11 (R-007.5, p.748): several options open in landscape, one option in portrait
      var cnt = optList ? $$(':scope > div', optList).map(optionName).filter(Boolean).length : Object.keys(OPTION_TOTALS).length;
      customerLandscape = cnt > 1;
      markPresented(); go('est-customer', 'modal');
    },
    /* A finished job opens to be read, not changed: Set back to active is
       the one way to change it, and it says so at the top. */
    histDetails: function (el) {
      // the card's own link, or the sheet opened from that card's ⋮
      function histCard(el, who) {
        var src = el.dataset && el.dataset.when ? el
          : $$('#history [data-act="histDetails"]').filter(function (l) { return l.dataset.job === who; })[0];
        return src && src.dataset.when ? { when: src.dataset.when, brief: src.dataset.brief, type: src.dataset.type } : null;
      }
      var who = el.dataset.job || histJob;
      var at = -1;
      var di = el.dataset.doneidx !== undefined ? el.dataset.doneidx : (el.dataset.job ? '' : histDoneIdx);
      if (di !== '' && JOBS[+di]) at = +di;
      else for (var i = 0; i < JOBS.length; i++) if (JOBS[i].name === who) at = i;
      histDoneIdx = di; histWhen = el.dataset.when || histWhen;
      closeOverlays(true);
      if (at < 0) { toast(who + ' is not on this device', 'info'); return; }
      histJob = who;
      // History is the past: whatever is opened from it is read, not worked.
      // A finished job can be set back to active; a visit cannot.
      /* M4-15: History lists only his own completed jobs — a card opens as
         his completed job ("Completed … · read-only", Ask manager to
         reopen), never as another technician's visit. */
      viewPast = { idx: jobIdx, visit: false,
        // the card it was opened from says which visit this is: its date,
        // what it was for and its type are what the job shows (M1-1b, M4-15)
        card: histCard(el, who) };
      jobIdx = at;
      loadJob();
      paintJob();
      paintPayScreens();
      paintView();
      go('job-general', 'push');
    },
    /* A past visit in the customer's service history is read the same way;
       it is not a job on the list, so there is nothing to set back. */
    histVisit: function () {
      viewPast = { idx: jobIdx, visit: true };
      paintView();
      go('job-general', 'push');
    },
    histMenu: function (el) {
      histJob = el.dataset.job || '';
      histDoneIdx = el.dataset.doneidx || ''; histWhen = el.dataset.when || '';
      var nm = byId('histJobName');
      if (nm) nm.textContent = histJob;
      go('ov-histjob', 'overlay');
    },
    /* Closed out, and then the customer catches you at the fence. The work
       that follows belongs to the visit that just ended, not to a new one,
       so the job goes back on the list rather than being raised again. The
       clock is not started for them — they may only be fetching a part. */
    histReopen: function () {
      var at = -1;
      for (var i = 0; i < JOBS.length; i++) if (JOBS[i].name === histJob) at = i;
      closeOverlays(true);
      if (at < 0) { toast(histJob + ' is not on this device', 'info'); return; }
      if (!JOBS[at].done) { toast(histJob + ' is already on your list', 'info'); return; }
      JOBS[at].done = false;
      viewPast = null;
      jobIdx = at;
      loadJob();
      paintJob();
      paintCard();
      paintView();
      go('home', 'root');
      queued('Job status');
      toast(histJob + ' is back on your list — press Start when you are back inside',
        'restart_alt');
    },
    pickGallery: function () {
      // the estimate's own Add keeps its destination through the gallery
      galClear();
      closeOverlays(false);
      go('gallery', 'modal');
    },
    useCamera: function () {
      if (estPhotoMode) {
        closeOverlays(true);
        estPhotoMode = false;
        addEstPhotos([{ t: 'Before', k: newPhotoKey() }], true);
        toast('Photo added to the estimate · also in the job’s Before photos', 'add_a_photo');
        return;
      }
      // Figma 12.12: with the Add photo form open, the shot joins the photos already on it
      if (curPage() === 'image-desc' && !mediaEditing) {
        closeOverlays(true);
        mediaBatch = Math.max(0, mediaBatch) + 1;
        paintMediaForm();
        toast('Photo taken', 'photo_camera');
        return;
      }
      mediaBatch = 1;
      mediaEditing = false;
      closeOverlays(true);
      // M4-6 (#44): one type for the batch before anything is filed
      batchTypeStep('camera', function () { go('image-desc', 'modal'); }, function () { });
    },
    /* Figma 12.12 ("add photo (0-1)"): Add photo on the Photos sheet opens
       the form empty — the photo is chosen from inside it. */
    addPhoto: function () {
      mediaEditing = false;
      mediaBatch = 0;
      batchTypeStep('form', function () { go('image-desc', 'modal'); }, function () { });
    },
    mediaDescribe: function () { mediaEditing = true; go('image-desc', 'modal'); },
    mediaMarkup: function () { toast('Draw opens the phone\'s photo editor · the drawing is saved as a new photo next to the original', 'gesture'); },
    // M4-8b (#60): Download hands the photo to the system share sheet as a
    // JPEG (the drawn copy if any), with no location inside the file
    mediaDownload: function () {
      toast('Share sheet · JPEG without location — save it or send it with the phone’s apps', 'ios_share');
    },
    galDone: function () {
      if (!galPicked.length) return;
      if (estPhotoMode) {
        var gg = byId('galGrid');
        var vids = galPicked.filter(function (k) { var t = gg && $('[data-gal="' + k + '"]', gg); return t && t.dataset.galvideo; }).length;
        var np = galPicked.length - vids;
        estPhotoMode = false;
        galClear(); back();
        if (!np) { toast('Videos stay in the job’s Photos — an estimate shows photos only', 'videocam_off'); return; }
        var list = []; for (var gi = 0; gi < np; gi++) list.push({ t: 'Before', k: newPhotoKey() });
        addEstPhotos(list, true);
        toast(np + (np === 1 ? ' photo' : ' photos') + ' added to the estimate' + (vids ? ' · videos stay in the job’s Photos' : ''), 'add_a_photo');
        return;
      }
      // Figma 12.12: picked from inside the Add photo form — back to it, with the pick added
      if (!mediaEditing && stack.some(function (e) { return e.id === 'image-desc'; })) {
        mediaBatch = Math.max(0, mediaBatch) + galPicked.length;
        galClear(); back();
        paintMediaForm();
        return;
      }
      mediaBatch = galPicked.length;
      mediaEditing = false;
      // M4-6 (#44): one type for the whole pick; Cancel adds none of it
      batchTypeStep('gallery', function () { go('image-desc', 'replace'); },
        function () { galClear(); mediaBatch = 1; back(); toast('Nothing added', 'photo_library'); });
    },
    mediaSaved: function () {
      var bound = pendingSlot;
      // the form can be open with no photo on it yet: Save waits for one
      if (!mediaEditing && mediaBatch < 1) { toast('Add a photo first', 'add_a_photo'); return; }
      var n = Math.max(1, mediaBatch);
      var wasEditing = mediaEditing;
      mediaEditing = false;
      if (wasEditing && !bound) {
        var vp = viewedPhoto, to = photoType in mediaBlk ? photoType : 'Other';
        if (vp && vp.type !== to) {
          movePhoto(vp.type, to);
          var bdg = vp.tile && $$('span', vp.tile).filter(function (e) { return /position:absolute/.test(e.getAttribute('style') || '') && /^(BEFORE|AFTER|OTHER)$/.test(norm(e.textContent)); })[0];
          if (bdg) bdg.textContent = to.toUpperCase();
          vp.type = to;
        }
        mediaBatch = 1;
        queued('Photo', 'Photo details changed');
        back();
        toast(vp && vp.type === to ? 'Saved · the photo is in ' + to : 'Saved', 'check_circle');
        return;
      }
      if (bound) {
        var slotWas = !!filledSlots[bound.slot];
        markSlotFilled(bound);
        pendingSlot = null;
        if (typeof rcLogChange === 'function') { rcLogChange(bound.cam, '', bound.slot + (slotWas ? ' photo replaced' : ' photo added')); showSaveBar(); }
      }
      addMediaThumbs(n);
      // the batch was typed in its own step, so every photo of it carries it
      var typed = photoType;
      addPhotoTiles(n, typed);
      // Other is a real answer and has no chip of its own, so it moves only
      // the total — the three chips never claim a photo they do not have
      if (typed && photoTypeCount[typed] !== undefined) {
        photoTypeCount[typed] += n;
        remember('photoTypeCount', photoTypeCount);
        paintTypeCounts();
      }
      photosThisVisit += n;
      mediaBatch = 1;
      /* Saving used to drop the tech back wherever they happened to have
         come from, which after a camera shot is a screen with no sign of
         the photo on it. Land where the photo now lives: on the slot it was
         shot for, on the photo being described, or on the list it just
         joined — where it is the first tile. */
      // opened from the Photos sheet, the form closes back onto it
      var pgs = stack.filter(function (e) { return !isOv(e.id); });
      if (bound || wasEditing || (pgs.length > 1 && pgs[pgs.length - 2].id === 'photos')) back(); else go('photos', 'replace');
      // the install card is counting these photos, and neither back() nor a
      // replace runs its paint
      paintInstall();
      startUpload(n, bound);
      toast(bound
        ? 'Photo filed against slot ' + bound.slot
        : n + ' ' + plural(n) + ' saved',
        'photo_camera');
    },
    // "Set to Completed" runs the SOP closeout first — the job isn't done
    // until the twelve fields are in (US-M05-2)
    /* Marek, Oct 12: the closeout form repeated the notes, the photos and
       the invoice. A job is completed directly — with one look at what is
       still open on it, and a warning when money is still owed. A job with
       nothing owed (warranty, free maintenance) closes without payment. */
    complete: function () {
      closeOverlays(true);
      var cj0 = JOBS[jobIdx];
      if (isHelper(cj0)) { toast('Only ' + crewOf(cj0).lead + ', the lead technician, completes this job', 'groups'); return; }
      var st0 = curStatus();
      if (st0 !== 'inprogress' && st0 !== 'paused') { toast('Start the job first', 'play_circle'); return; }
      /* M8-1 (#52, #75): hints that never block — "Before you complete"
         lists what is usually missing, each with Go to; Complete anyway or
         Back. With no hint, one tap completes. */
      var hj = JOBS[jobIdx] || {}, hints = [];
      var jp0 = hj.plan;
      if (state.inv === 'none') {
        if (invNeeded(hj) && !(jp0 && jp0.prepaid)) hints.push(['This job needs an invoice', function () { go(finScreen(), 'push'); }]);
        else if (!invNeeded(hj) && hj.type !== 'Install' && invoiceTotal() > 0) hints.push(['Items for ' + fmt(invoiceTotal()) + ' are not invoiced', function () { go(finScreen(), 'push'); }]);
      }
      if (!hj.rcFilled) hints.push(['AC Report Card not filled in', function () { rcOpen(); }]);
      if (itNeedsHint(hj)) hints.push(['Sold install — the install template is not submitted', function () { itOpen(itOffered(hj)[0]); }]);
      function completeNow() {
        var no = jobNo(hj);
        /* 05.11: the completion sign-off goes only by the emailed link
           (Marek, Jul 17); no signing on the device and no separate
           "Awaiting sign-off" status — the job is Completed at once. */
        if (SIGNOFF_REQUIRED) {
          hj.signoff = { state: 'sent', at: stamp(), via: 'link' };
          if (finishJob()) toast(no + ' completed · sign-off link emailed to ' + (hj.name || 'the customer'), 'mark_email_read');
          return;
        }
        if (finishJob()) toast(no + ' completed · Undo', 'task_alt');
      }
      if (!hints.length) { completeNow(); return; }
      beforeComplete(hints, completeNow);
    },
    completeOld: function () {
      var due = payAmount || 0;
      var lines = [];
      var jp = (JOBS[jobIdx] || {}).plan;
      if (jp && jp.prepaid && state.inv === 'none') lines.push('Prepaid maintenance plan — visit ' + jp.visit + ' of ' + jp.of + ' is covered, nothing owed.');
      else if (state.inv === 'none' && invoiceTotal() > 0) lines.push('No invoice yet — ' + fmt(invoiceTotal()) + ' of work on this job.');
      else if (state.inv === 'paid') lines.push('Invoice ' + invNo() + ' paid.');
      else if (state.inv !== 'none') lines.push('Invoice ' + invNo() + (due > 0 ? ' — ' + fmt(due) + ' still due.' : ' — nothing due.'));
      if (upPending > 0) lines.push(upPending + ' ' + plural(upPending) + ' still uploading — Completed sends after them.');
      /* OD-17 / R-009.6: the install template is the seller's, and Core. An
         empty one is said here, once — it does not stop the job closing. */
      if (itNeedsHint(JOBS[jobIdx])) lines.push('Sold install — the install template is not submitted. You can still complete; the office sees it.');
      var jt = $('[data-jobtime]');
      lines.push('Photos this visit: ' + photosThisVisit + '. Time on site: ' + (jt ? norm(jt.textContent) : '0:00') + '.');
      confirmSheet({
        title: 'Complete the job?',
        text: lines.join(' '),
        ok: 'Complete job', alt: (state.inv === 'none' || due > 0) ? 'Go to Finance' : null,
        danger: due > 0,
        onOk: function () {
          var fj = JOBS[jobIdx];
          if (SIGNOFF_REQUIRED && fj) fj.signoff = { state: 'sent', at: stamp(), via: 'link' };
          if (finishJob() && SIGNOFF_REQUIRED && fj) toast('Completed · sign-off link emailed to ' + fj.name, 'mark_email_read');
        },
        onAlt: function () { go(finScreen(), 'push'); }
      });
    },
    /* OD-12: when the company asks for a completion sign-off, the customer
       who is there signs on this device; one who isn't gets the emailed
       link, and the job waits on it as "Awaiting sign-off". */
    signoffDone: function () {
      if (!signoffPad || !signoffPad.isSigned()) { toast('Please sign in the box', 'draw'); return; }
      var j = JOBS[jobIdx];
      var who = norm((byId('soSigner') || {}).value || '') || (j && j.name) || 'the customer';
      var at = stamp();
      if (j) j.signoff = { state: 'signed', at: at, via: 'device', signer: who };
      if (finishJob() && j) toast('Signed off by ' + who + ' · ' + at + ' · on the technician’s device', 'task_alt');
    },
    signoffLink: function () {
      var j = JOBS[jobIdx];
      if (j) j.signoff = { state: 'sent', at: stamp(), via: 'link' };
      if (finishJob() && j) toast(jobNo(j) + ' completed · sign-off link emailed to ' + j.name, 'mark_email_read');
    },
    closeoutSave: function () {
      queued('Closeout');
      back();
      toast(net.online ? 'Closeout saved' : 'Closeout saved — will sync', 'save');
    },
    closeoutComplete: function () {
      /* M2-10 / M8-1: completing never waits for uploads. Completed goes
         in the queue behind the job's photos, so the server gets it after
         them — with signal or without. */
      if (!quickClose && ntgbOn() && !ntgbWho) {
        toast('Say which department goes back', 'groups');
        return;
      }
      var gaps = quickClose ? [] : installMissing();
      if (gaps.length) {
        paintInstall();
        toast('An install was sold — still missing ' + gaps.join(', '), 'handyman');
        return;
      }
      if (ntgbOn()) {
        // dispatch picks this up as a job of its own, against this customer
        goBacks.push({
          dept: ntgbWho, customer: (JOBS[jobIdx] || {}).name || '',
          addr: (JOBS[jobIdx] || {}).addr || '', when: noteStamp()
        });
        remember('goBacks', goBacks);
        queued('Go-back');
      }
      setClock('off');
      clock.visits++;
      var done = JOBS[jobIdx];
      if (state.est === 'approved' && done && done.sold) clock.sold += done.sold.total;
      // compensation splits: labour is earned on the items, commission on the sale
      clock.labor += jobLabor(done);
      paintClock();
      remember('clock', clock);
      // the closeout form belongs to the visit that just ended
      $$('#closeout .co-f').forEach(function (f) { f.value = f.tagName === 'TEXTAREA' ? '' : f.defaultValue; });
      remember('closeout', []);
      var sentBack = ntgbOn() ? ntgbWho : '';
      resetNtgb();
      estPresented = false;
      payMethod = '';
      receipt = null;
      photosThisVisit = 0;
      state.onsite = false;
      state.paused = false;
      state.enroute = false;
      state.extra = false;
      setRun(-1);
      paintEnroute();
      // the queue can be browsed now, so a finished job is struck off it
      // rather than left behind a cursor
      if (JOBS[jobIdx]) { JOBS[jobIdx].done = true; JOBS[jobIdx].completedAt = stamp(); }
      var left = openJobs();
      jobIdx = left.length ? left[0] : JOBS.length;
      loadJob();
      paintJob();
      closeOverlays(true);
      go('home', 'root');
      queued('Job status');
      toast(sentBack
        ? 'Job closed — go-back for ' + sentBack + ' sent to dispatch'
        : upPending
          ? (net.online ? 'Completed — sends after ' + upPending + ' ' + plural(upPending)
            : 'Job closed — ' + upPending + ' ' + plural(upPending) + ' will upload on signal')
          : (JOBS[jobIdx] ? 'Job closed — next one unlocked' : 'Job closed — nothing left today'),
        sentBack ? 'assignment_return' : 'task_alt');
    },
    resetDemo: function () {
      forgetAll();
      toast('Demo reset — starting clean', 'restart_alt');
      setTimeout(function () { location.reload(); }, 600);
    },
    logout: function () {
      state = { onsite: false, enroute: false, est: 'none', inv: 'none', extra: false };
      remember('signedIn', false);
      var lp = $('#login input[type="password"]'); if (lp) { lp.value = ''; lp.placeholder = 'Password (demo: vision360)'; }
      go('login', 'root'); toast('Logged out', 'logout');
    }
  };

  /* --- per-screen link tables --- */
  var LINKS = {
    'home': [
      ['@play_arrow^1', 'act:start'],
      ['@navigation^1', 'act:enroute'],
      ['@more_horiz^1', 'ov-job-actions'],
      ['Randy Johnson^2', 'job-general'],
      ['@description^1', 'ov-note-detailed'],
      ['@lock^1', 'ov-note-private'],
      ['@build^1', 'ov-note-tech'],
      ['@photo_library^1', 'photos'],
      ['@attach_file^1', 'files'],
      ['@history^1', 'cust-jobs'],
      ['~Demand Service', 'ov-worktype']
    ],
    // the card here is the one from Home, moved in while a job runs, so it
    // arrives already wired — only Quick add belongs to this screen
    'home-active': [
      ['@photo_camera^1', 'ov-media-source'],
      ['@edit_note^1', 'ov-note-tech'],
      ['@fact_check^1', 'rc-overview'],
      ['@request_quote^1', 'act:jobEst']
    ],
    'job-notes': [
      ['@play_arrow^1', 'act:start']
    ],
    'photos': [
      ['@add^1', 'ov-media-source'],
      ['@image^1', 'photo-detail', 'modal']
    ],
    'photo-detail': [
      ['@edit^1', 'image-desc', 'modal'],
      ['@delete_outline', 'act:photoDelete'],
      ['@ios_share', null]
    ],
    'cust-jobs': [
      ['@search', 'hist-search'],
      ['See details', 'act:histVisit']
    ],
    'job-general': [
      ['@play_arrow^1', 'act:start'],
      ['12 Jobs', 'cust-jobs'],
      ['@photo_camera^1', 'ov-media-source'],
      ['@image^1', 'photo-detail', 'modal'],
      ['@add^1', 'act:jobAddItem'],
      ['@upload_file^1', 'files']
    ],
    'ov-job-actions': [
      ['@navigation^1', 'act:enroute'],
      ['@hvac^1', 'BACK'],
      ['@inventory_2^1', 'BACK'],
      ['@task_alt^1', 'act:complete']
    ],
    'rc-overview': [
      ['@play_arrow^1', 'act:start'],
      ['@history', 'rc-changes'],
      ['Household Analysis^2', 'rc-section'],
      ['Comfort Analysis^2', 'rc-section'],
      ['System Analysis^2', 'rc-furnace'],
      ['Customer Section^1', 'rc-customer'],
      ['Technician Section^1', 'rc-tech']
    ],
    'rc-section': [
      ['@history', 'rc-changes'],
      ['Save', 'act:rcSave'],
      ['@photo_camera', 'ov-media-source']
    ],
    'rc-changes': [],
    'est-empty': [
      ['@play_arrow^1', 'act:start'],
      ['@add^1', 'act:newOption']
    ],
    'est-new-option': [
      ['Save', 'act:estSaveOption'],
      ['@add^1', 'act:optAddItem'],
      ['@note_add^1', 'act:optionNote']
    ],
    'est-catalog': [
      ['Add custom item^1', 'est-custom-item', 'modal'],
      ['@add_circle_outline^1', 'est-custom-item', 'modal'],
      ['Done', 'act:estCatalogDone']
    ],
    'est-custom-item': [
      ['Save', 'act:customItemSave']
    ],
    'est-option': [
      ['Save', 'act:estSaveOption'],
      ['@add^1', 'act:optAddItem']
    ],
    'est-draft': [
      ['@play_arrow^1', 'act:start'],
      ['@visibility^1', 'est-preview', 'modal'],
      ['@more_vert', 'ov-option-menu'],
      ['@send^1', 'act:estSendReview'],
      ['Option A^1', 'est-option', 'modal'],
      ['~Add new option', 'act:newOption'],
      ['~Add down payment', 'act:deposit']
    ],
    'ov-option-menu': [
      ['@edit^1', 'est-option', 'modal'],
      ['@content_copy^1', 'BACK'],
      ['@sticky_note_2^1', 'BACK'],
      ['@subject^1', 'BACK'],
      ['@mail^1', 'BACK'],
      ['@sms^1', 'BACK'],
      ['@print^1', 'BACK'],
      ['@delete_outline^1', 'BACK'],
      ['Cancel', 'BACK']
    ],
    'est-preview': [],
    'est-review': [
      ['@play_arrow^1', 'act:start'],
      ['@visibility^1', 'est-preview', 'modal'],
      ['@hourglass_top^1', 'act:estApprove']
    ],
    'est-ready': [
      ['@play_arrow^1', 'act:start'],
      ['@visibility^1', 'est-preview', 'modal'],
      ['@present_to_all^1', 'act:present']
    ],
    'est-customer': [
      ['@check_circle^1', 'act:estOrder']
    ],
    'est-approved': [
      ['@play_arrow^1', 'act:start'],
      ['@visibility^1', 'est-preview', 'modal'],
      ['Rejected options^1', null]
    ],
    'fin-empty': [
      ['@play_arrow^1', 'act:start'],
      ['@add^1', 'act:createInvoice'],
      ['Additional items^1', 'act:openExtras']
    ],
    'ov-pay-method': [
      ['Credit Card^1', 'pay-card'],
      ['Cash^1', 'pay-cash'],
      ['Check^1', 'pay-check'],
      ['@smartphone^1', 'pay-apps']
    ],
    'pay-card': [
      ['@expand_more^1', 'ov-pay-method'],   // the whole method box, not just the chevron
      ['@lock^1', 'act:payDone']
    ],
    'pay-cash': [
      ['@expand_more^1', 'ov-pay-method'],   // the whole method box, not just the chevron
      ['@check_circle^1', 'act:payDone']
    ],
    'pay-check': [
      ['@expand_more^1', 'ov-pay-method'],   // the whole method box, not just the chevron
      ['@check_circle^1', 'act:payDone'],
      ['@photo_camera^1', 'ov-media-source']
    ],
    'pay-apps': [
      ['@expand_more^1', 'ov-pay-method'],   // the whole method box, not just the chevron
      ['@check_circle^1', 'act:payDone']
    ],
    'inv-paid': [
      ['@more_vert', 'ov-inv-share'],
      ['Change', 'inv-details', 'modal'],
      ['@mail^1', 'act:invMail'], ['@sms^1', 'act:invSms'], ['@print^1', 'act:invPrint']
    ],
    'inv-sent': [
      ['@more_vert', 'ov-inv-share'],
      ['@send^1', 'ov-inv-share'],
      ['Additional items^1', 'add-items', 'replace']
    ],
    'ov-inv-share': [
      ['@edit^1', 'inv-details', 'modal'],
      ['@mail^1', 'act:invMail'], ['@sms^1', 'act:invSms'], ['@print^1', 'act:invPrint']
    ],
    'history': [
      ['@search', 'hist-search'],
      ['@tune', 'hist-filters', 'modal']
    ],
    'hist-filters': [
      ['Show 14 jobs', 'BACK'],
      ['Reset', 'act:filtersReset']
    ],
    'hist-search': [
      ['@north_west^1', 'cust-jobs'],
      ['@history^1', 'cust-jobs']
    ],
    'rc-furnace': [
      ['@history', 'rc-changes'],
      ['Save', 'act:rcSave'],
      ['@photo_camera', 'ov-media-source']
    ],
    'rc-condenser': [
      ['@history', 'rc-changes'],
      ['Save', 'act:rcSave'],
      ['@photo_camera', 'ov-media-source']
    ],
    'rc-refrigerant': [
      ['@history', 'rc-changes'],
      ['Save', 'act:rcSave'],
      ['@photo_camera', 'ov-media-source']
    ],
    'rc-customer': [
      ['Save waiver', 'act:rcSave']
    ],
    'rc-tech': [
      ['Save', 'act:rcSave'],
      ['@add^1', 'ov-note-tech']
    ],
    'add-empty': [
      ['@play_arrow^1', 'act:start'],
      ['@add^1', 'add-catalog']
    ],
    'add-catalog': [
      ['Add custom item^1', 'est-custom-item', 'modal'],
      ['@add_circle_outline^1', 'est-custom-item', 'modal'],
      ['Done', 'act:addItemsDone']
    ],
    'add-items': [
      ['@play_arrow^1', 'act:start'],
      ['@add^1', 'add-catalog']
    ],
    'inv-details': [
      ['Save', 'BACK']
    ],
    'ov-period': [
      ['~Last week', 'act:pickPeriod'],
      ['~Last month', 'act:pickPeriod'],
      ['~Last quarter', 'act:pickPeriod'],
      ['~Last year', 'act:pickPeriod'],
      ['~Last week', 'BACK'], ['~Last month', 'BACK'],
      ['~Last quarter', 'BACK'], ['~Last year', 'BACK'],
      ['~Custom week', 'act:pickWeek'],
      ['~Custom month', 'act:pickMonth'],
      ['~Custom quarter', 'act:pickQuarter'],
      ['~Custom year', 'act:pickYear'],
      ['~This week', 'act:pickPeriod'],
      ['~This month', 'act:pickPeriod'],
      ['~This quarter', 'act:pickPeriod'],
      ['~This year', 'act:pickPeriod']
    ],
    'ov-period-month': [],
    'period-quarter': [],
    'period-week': [],
    'ov-note-detailed': [],
    'ov-note-tech': [],
    'ov-note-private': [],
    'files': [
      ['@download', null]
    ],
    'ov-media-source': [
      ['@photo_library^1', 'act:pickGallery'],
      ['@photo_camera^1', 'act:useCamera'],
      ['Cancel', 'BACK']
    ],
    'image-desc': [
      ['Save', 'act:mediaSaved']
    ]
  };

  /* apply link tables */
  /* The item catalog hid "add a custom item" behind the kebab in its
     header. Three dots are not an invitation — nobody opens them on the
     off chance, so a technician holding a part that isn't on the shelf
     had no way of knowing the app could take it.

     The other catalog already solves this: the design draws a dashed
     "Add custom item" card at the top of its list. The same card, in the
     same place, so both catalogs behave alike. */
  (function () {
    var src = byId('add-catalog'), dst = byId('est-catalog');
    if (!src || !dst) return;
    var card = $$('div', src).filter(function (e) {
      return /border:1px dashed/.test(e.getAttribute('style') || '') &&
        norm(e.textContent).indexOf('Add custom item') > -1;
    })[0];
    var pill = sel(dst, '@add^1')[0];
    var list = pill && pill.parentElement.parentElement.parentElement.parentElement;
    if (!card || !list) { MISS.push('est-catalog :: custom item'); return; }
    list.insertBefore(card.cloneNode(true), list.firstElementChild);

    // the kebab was this screen's only way to a custom item, and the reason
    // nobody found one. The card says it now, so the dots have nothing left
    // to offer — the other catalog never had them.
    var kebab = sel(dst, '@more_vert')[0];
    if (kebab) kebab.remove();
  })();

  /* =========================================================
     Notes is a tab, so it gets a tab's screen.

     It used to be a bottom sheet hung off the Notes tab, which made it
     behave unlike the other four: it covered the screen you came from,
     the strip underneath still showed that screen as current, and
     dismissing it dropped you back somewhere you had not chosen. The
     sheet's own parts are fine — a segment, a list, an Add note. They
     move onto a screen that carries the job's header and strip, the
     same ones every other tab draws.
     ========================================================= */
  (function () {
    var sheet = byId('ov-notes'), tpl = byId('job-general');
    if (!sheet || !tpl || !tpl.children[1]) { MISS.push('job-notes :: source'); return; }
    var panel = sheet.lastElementChild;            // the sheet body, under the scrim
    var parts = $$(':scope > div', panel);
    // grabber, title row, then the three pieces worth keeping
    var keep = parts.slice(2);
    if (keep.length < 3) { MISS.push('job-notes :: sheet parts'); return; }

    var scr = document.createElement('div');
    scr.className = 'screen';
    scr.id = 'job-notes';
    scr.setAttribute('data-tabs', 'on');
    scr.appendChild(tpl.children[0].cloneNode(true));       // Job header + Start
    var strip = tpl.children[1].cloneNode(true);            // the five tabs
    scr.appendChild(strip);
    keep.forEach(function (el) { scr.appendChild(el); });

    // the strip is cloned from General, so the underline has to move
    var on = $$(':scope > div', strip).filter(function (e) {
      return /border-bottom/.test(e.getAttribute('style') || '');
    })[0];
    var off = $$(':scope > div', strip).filter(function (e) { return e !== on; })[0];
    if (on && off) {
      var ACTIVE = on.getAttribute('style'), IDLE = off.getAttribute('style');
      on.setAttribute('style', IDLE);
      strip.children[1].setAttribute('style', ACTIVE);
    }

    // that 26px was the sheet clearing the home indicator; the tab bar is
    // below this screen instead
    var foot = scr.lastElementChild;
    foot.setAttribute('style', (foot.getAttribute('style') || '').replace('26px', '16px'));

    viewport.appendChild(scr);
    INFO['job-notes'] = {
      id: 'job-notes', title: 'Notes', section: 'job',
      desc: 'Every note on the job, in the tab that says Notes.',
      tabs: true, sb: false, overlay: false
    };
    sheet.remove();                                 // nothing routes to the sheet any more
  })();

  /* =========================================================
     One card for the job, not two.

     The board drew the job twice — once on Home, once on the in-progress
     screen — and the second copy was not the same card. Four chips instead
     of six, with the technician's notes and the job history missing, which
     are the two a tech reaches for once they are through the door. Address
     and phone in rows of their own. Different buttons. So pressing Start
     rearranged the thing you were reading.

     There is one card now, and it is the one from Home. It moves to the
     in-progress screen while a job runs and comes back afterwards, the way
     the dashboard already does. Being the same nodes, it cannot drift out
     of step with itself again.

     The second copy goes here, before the links are wired, so nothing is
     ever bound to it.
     ========================================================= */
  var activeCardSlot = null;
  (function () {
    var dst = byId('home-active'); if (!dst) return;
    var b = sel(dst, 'Randy Johnson')[0];
    var old = b && b.closest('div[style*="border-radius:14px"]');
    if (!old) { MISS.push('home-active :: job card'); return; }
    activeCardSlot = document.createComment('job card');
    old.parentElement.replaceChild(activeCardSlot, old);
  })();

  Object.keys(LINKS).forEach(function (id) {
    link(id, LINKS[id].filter(function (s) { return s[1] !== null && s[1] !== undefined; }));
    // explicit "inert" entries: mark as tappable but do nothing
    LINKS[id].filter(function (s) { return s[1] === null; }).forEach(function (s) {
      sel(byId(id) || document.createElement('div'), s[0]).forEach(function (e) { e.dataset.tap = '1'; });
    });
  });


  /* =========================================================
     Job actions belonged to the job, not to the customer.

     En route, Equipment, Assets and Set to "Completed" were hung off the
     "Additional information" row inside the Customer card — a disclosure
     that names what it does and then did something else. Nothing on that
     row suggests it ends a job.

     They move to a kebab in the job's own header, reachable from every
     tab and sitting next to Start, where an app's actions live. And the
     row goes back to disclosing what it says it discloses.
     ========================================================= */
  (function () {
    var done = [];
    $$('.screen [data-act="start"]').forEach(function (btn) {
      var scr = btn.closest('.screen');
      var hdr = btn.parentElement;
      // only a job header — on Home the same button sits inside a card
      if (!scr || !hdr || hdr !== scr.children[0]) return;
      jobHeaderBtns.push(btn);
      if (done.indexOf(hdr) > -1) return;
      done.push(hdr);
      var kebab = document.createElement('span');
      kebab.className = 'mi';
      kebab.setAttribute('style', 'font-size:23px;color:#4A6FA5');
      kebab.textContent = 'more_vert';
      kebab.dataset.tap = '1';
      kebab.dataset.go = 'ov-job-actions';
      hdr.appendChild(kebab);
    });
    if (!done.length) MISS.push('job :: actions kebab');
  })();

  /* The only way into a customer's past jobs was a grey chip reading
     "12 Jobs" beside their name. It looks like a statistic, because that
     is what a chip is for, and a technician standing at the door wanting
     to know what we did here last time has nothing that says so. It gets
     a row that says it, with the count and an arrow. */
  (function () {
    var root = byId('job-general'); if (!root) return;
    var chip = sel(root, '12 Jobs')[0];
    var nameRow = chip && chip.parentElement;
    var card = nameRow && nameRow.parentElement;
    if (!chip || !card) { MISS.push('job-general :: job history'); return; }
    var n = parseInt(norm(chip.textContent), 10) || 0;

    var row = document.createElement('div');
    row.dataset.tap = '1';
    row.dataset.go = 'cust-jobs';
    row.setAttribute('style', 'display:flex;align-items:center;gap:11px;margin-top:12px;' +
      'padding-top:11px;border-top:1px solid #EDF0F5');
    row.innerHTML =
      '<span class="mi" style="font-size:20px;color:#4A6FA5;flex:none">history</span>' +
      '<span style="flex:1;font:500 14px/1.35 Geist;color:#4A6FA5">Job history' +
      '<span style="display:block;font:400 12.5px/1.35 Geist;color:#8A97A8;margin-top:3px"></span></span>' +
      '<span class="mi" style="font-size:20px;color:#A9B4C2;flex:none">chevron_right</span>';
    $('span span', row).textContent = n
      ? 'What we have done at this address before · ' + n + ' jobs'
      : 'What we have done at this address before';

    // above the disclosure, so the card reads: who they are, what we did, the rest
    card.insertBefore(row, nameRow.nextElementSibling);
  })();

  /* Every past job carried a blue chip reading "7 items" in its corner.
     "Items" means something exact in this app now — the lines that make up
     what a job is worth — and these are not those: they are the photos and
     files left on the visit. A paperclip and a number, which is what the
     number has always been. */
  (function () {
    var root = byId('cust-jobs'); if (!root) return;
    var chips = $$('span', root).filter(function (e) {
      return /^[0-9]+ items$/.test(norm(e.textContent));
    });
    if (!chips.length) { MISS.push('cust-jobs :: attachment counts'); return; }
    chips.forEach(function (chip) {
      var n = norm(chip.textContent).split(' ')[0];
      chip.setAttribute('style', 'display:flex;align-items:center;gap:5px;' +
        'font:600 12.5px/1 Geist;color:#546478;white-space:nowrap');
      chip.innerHTML = '<span class="mi" style="font-size:16px;color:#8A97A8">attach_file</span><span></span>';
      chip.lastElementChild.textContent = n;
      chip.title = n + ' photos and files on this job';
    });
  })();

  /* Every job in the customer's history wore the same chip — "Estimate",
     or "No estimate" on the one that billed nothing. That is not what the
     chip says. It is the type of visit, and the types are Estimate,
     Install, Maintenance and Demand Service. Whether an estimate exists is
     a different question, and the money at the foot of the row answers it
     already.

     Four visits to one address, each a different kind of call, which is
     what a history is for: the tune-up in June explains the install in
     December. The June row was also dimmed for billing nothing — a
     maintenance visit under agreement bills nothing and still happened. */
  var PAST_VISITS = [
    ['Install', 'System replacement'],
    ['Demand Service', 'AC not cooling'],
    ['Maintenance', 'Seasonal tune-up'],
    ['Estimate', 'Ductwork and air handler']
  ];
  (function () {
    var root = byId('cust-jobs'); if (!root) return;
    var list = $('.sc', root);
    var rows = list ? $$(':scope > div', list) : [];
    if (rows.length !== PAST_VISITS.length) { MISS.push('cust-jobs :: visit rows'); return; }
    var CHIP = 'font:600 11.5px/1 Geist;color:#4A6FA5;background:#EBF0F8;' +
      'border:1px solid #C8D5E8;border-radius:5px;padding:3px 6px;white-space:nowrap';
    rows.forEach(function (row, i) {
      var line = row.children[1];
      var brief = line && line.children[0], chip = line && line.children[1];
      if (!brief || !chip) { MISS.push('cust-jobs :: visit ' + i); return; }
      brief.textContent = PAST_VISITS[i][1];
      chip.textContent = PAST_VISITS[i][0];
      chip.setAttribute('style', CHIP);
      row.style.opacity = '';
    });
  })();

  /* The row said "Additional information · 2" and opened a menu. It now
     discloses the two the customer actually has — the address for sending
     paperwork, and what the technician needs to get through the gate. */
  (function () {
    var root = byId('job-general'); if (!root) return;
    var label = sel(root, 'Additional information')[0];
    var head = label && label.parentElement;
    var card = head && head.parentElement;
    var chev = head && $('.mi', head);
    if (!label || !card || !chev) { MISS.push('job-general :: additional information'); return; }

    var box = document.createElement('div');
    box.dataset.addbox = '1';
    chev.textContent = 'expand_less';             // Figma 12.12 draws the block open
    box.setAttribute('style', 'margin-top:11px;padding-top:11px;border-top:1px solid #EDF0F5;' +
      'display:flex;flex-direction:column;gap:12px');
    /* QA 16.11 (R-009.1, p.903): the design's Move In Date and House Age, and
       each customer's own — it read Randy's email and gate on every job */
    [
      // 11.12 review, item 2: Move In Date and House Age are not shown (Figma 12.12 has Email and Access notes)
      ['Email', '', 'email'], ['Access notes', '', 'access']
    ].forEach(function (r) {
      var row = document.createElement('div');
      row.dataset.addinfo = r[2];
      row.innerHTML = '<div style="font:400 12px/1 Geist;color:#8A97A8"></div>' +
        '<div style="font:500 14px/1.4 Geist;margin-top:5px;text-wrap:pretty"></div>';
      row.children[0].textContent = r[0];
      row.children[1].textContent = r[1];
      box.appendChild(row);
    });
    card.appendChild(box);

    head.dataset.tap = '1';
    head.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var open = box.hidden;
      box.hidden = !open;
      chev.textContent = open ? 'expand_less' : 'expand_more';
    }, true);
  })();

  /* The service agreement tier is a billing fact, not something the
     technician acts on at the door. It was the card's last row, so the
     one above it has to give up its divider or the card ends on a line
     with nothing under it. */
  (function () {
    var root = byId('job-general'); if (!root) return;
    var label = sel(root, 'Service agreement')[0];
    var row = label && label.parentElement;
    if (!row) { MISS.push('job-general :: service agreement'); return; }
    var prev = row.previousElementSibling;
    if (prev) {
      prev.setAttribute('style',
        (prev.getAttribute('style') || '').replace(/;?border-bottom:[^;]*/, ''));
    }
    row.remove();
  })();

  /* =========================================================
     The photo viewer, the way the board draws it: Media.

     It came out of the export half-dark — the frame carried the black
     background, which is the one thing the export does not bring across,
     so a white-on-dark header landed on the app's light ground and went
     invisible. Painting the screen black fixed the header and left a
     lightbox in the middle of a light app.

     It is light now, and laid out the way the board lays it out: a title,
     a row of tools, the photo, what the photo is and says, and the page
     it is on. The tools were two dead icons in the header — share did
     nothing at all; they are four that work, and the one that opens the
     description is among them, so the button that used to say so is gone.
     ========================================================= */
  var photoType = recall('photoType', 'After');
  var paintPhotoType = function () { };
  (function () {
    var v = byId('photo-detail'); if (!v) { MISS.push('photo-detail :: screen'); return; }
    var head = v.children[0], img = v.children[1], pager = v.children[2], sheet = v.children[3];
    if (!head || !img || !pager || !sheet) { MISS.push('photo-detail :: parts'); return; }

    v.style.background = '#F2F5F9';
    v.dataset.tabs = 'on';
    if (INFO['photo-detail']) INFO['photo-detail'].tabs = true;

    head.setAttribute('style', 'display:flex;align-items:center;gap:12px;padding:13px 16px;' +
      'flex:none;background:#fff;border-bottom:1px solid #DDE3EE;color:#1A2332');
    head.children[0].textContent = 'arrow_back';
    head.children[1].textContent = 'Media';

    var del = byIcon(head, 'delete_outline')[0];
    var share = byIcon(head, 'ios_share')[0];
    if (share) share.remove();

    var bar = document.createElement('div');
    bar.setAttribute('style', 'display:flex;align-items:center;gap:32px;padding:13px 20px;' +
      'flex:none;background:#fff;border-bottom:1px solid #EDF0F5');
    function tool(icon, act) {
      var e = document.createElement('span');
      e.className = 'mi';
      e.dataset.tap = '1';
      e.dataset.act = act;
      e.setAttribute('style', 'font-size:23px;color:#1A2332');
      e.textContent = icon;
      return e;
    }
    bar.appendChild(tool('chat', 'mediaDescribe'));
    bar.appendChild(tool('edit', 'mediaMarkup'));          // Jean: a pencil, not a squiggle
    bar.appendChild(tool('download', 'mediaDownload'));
    if (del) {
      del.setAttribute('style', 'font-size:23px;color:#1A2332');
      bar.appendChild(del);
    }
    v.insertBefore(bar, img);

    img.setAttribute('style', 'flex:1;display:flex;align-items:center;justify-content:center;' +
      'background:#E4E9F1');
    var ph = $('.mi,.mif', img);
    if (ph) ph.setAttribute('style', 'font-size:64px;color:#A9B4C2');

    var row = sheet.children[0];
    var desc = sheet.children[1];
    var btn = sheet.children[2];
    var badge = row && row.children[0];
    var meta = row && row.children[1];
    if (!badge || !meta || !desc) { MISS.push('photo-detail :: caption'); return; }

    sheet.setAttribute('style', 'flex:none;background:#F2F5F9;padding:12px 16px 2px');
    row.setAttribute('style', 'display:flex;align-items:center;gap:9px;flex-wrap:wrap');
    desc.setAttribute('style', 'font:400 14.5px/1.45 Geist;color:#1A2332');
    sheet.appendChild(meta);                 // out of the badge row, onto its own line
    row.appendChild(desc);                   // beside the badge, as the board has it
    meta.setAttribute('style', 'font:500 12px/1 Geist;color:#8A97A8;margin-top:7px');
    if (btn) btn.remove();                   // the first tool opens the description now

    var TYPE_COLOUR = { After: '#16A34A', Before: '#4A6FA5', Other: '#546478' };
    paintPhotoType = function () {
      badge.setAttribute('style', 'font:600 11.5px/1 Geist;color:#fff;border-radius:5px;' +
        'padding:5px 8px;flex:none;background:' + (TYPE_COLOUR[photoType] || '#546478'));
      badge.textContent = photoType;
      $$('[data-typeval]').forEach(function (e) { e.textContent = photoType; });
      $$('[data-imgtype]').forEach(function (r) {
        var on = r.dataset.imgtype === photoType;
        r.style.background = on ? '#F2F5F9' : '';
        $('.mi,.mif', r).style.visibility = on ? 'visible' : 'hidden';
      });
    };

    // the pager's chevrons were never wired to anything; the board shows the
    // page as a pill under the caption, and that is all it ever said
    var pill = document.createElement('div');
    pill.setAttribute('style', 'display:flex;justify-content:center;padding:12px 0 16px;flex:none');
    pill.innerHTML = '<span data-mediapage style="background:#fff;border:1px solid #DDE3EE;' +
      'border-radius:14px;padding:7px 15px;font:600 12.5px/1 Geist;color:#1A2332;' +
      'font-variant-numeric:tabular-nums"></span>';
    pager.remove();
    v.appendChild(pill);
    /* QA 16.11 (R-003.5, p.505): "1/24" never moved and there was no way to
       the next photo — arrows beside the counter, and a swipe on the photo */
    var pg = $('[data-mediapage]', pill);
    ['chevron_left', 'chevron_right'].forEach(function (ic, k) {
      var a = document.createElement('span');
      a.className = 'mi'; a.dataset.tap = '1'; a.dataset.mediastep = k ? '1' : '-1';
      a.setAttribute('style', 'font-size:26px;color:#4A6FA5;padding:2px 14px;align-self:center');
      a.textContent = ic;
      if (k) pill.appendChild(a); else pill.insertBefore(a, pill.firstChild);
    });
    desc.textContent = ''; desc.hidden = true;     // no caption until one is written
    function viewList(tile) {
      if (!tile || !tile.parentElement) return [];
      return $$(':scope > div', tile.parentElement).filter(function (t) {
        // the list sits under the viewer, so it is hidden: a tile counts unless the filter hid it
        return t.style.display !== 'none' && !t.hidden && !t.dataset.act && norm(t.textContent).toLowerCase() !== 'add add' &&
          !(t.parentElement.dataset.estgrid !== undefined && !t.dataset.estphoto);
      });
    }
    function photoFromTile(tile) {
      if (tile.dataset.ptype) return { tile: tile, type: tile.dataset.ptype, mine: tile.dataset.photomine === '1' };
      var b = $$('span,div', tile).filter(function (e) { return !e.children.length && /^(BEFORE|AFTER|OTHER|B|A|O)$/.test(norm(e.textContent)); })[0];
      var key = b ? norm(b.textContent).charAt(0) : 'O';
      return { tile: tile, type: b ? ({ B: 'Before', A: 'After', O: 'Other' }[key] || 'Other') : 'Other', mine: tile.dataset.photomine === '1' };
    }
    function step(d) {
      if (!viewedPhoto || !viewedPhoto.tile) return;
      var L = viewList(viewedPhoto.tile), i = L.indexOf(viewedPhoto.tile) + d;
      if (i < 0 || i >= L.length) { toast(d > 0 ? 'That was the last photo' : 'This is the first photo', 'photo_library'); return; }
      viewedPhoto = photoFromTile(L[i]);
      paintViewed(viewedPhoto);
    }
    pill.addEventListener('click', function (ev) { var a = ev.target.closest('[data-mediastep]'); if (a) step(+a.dataset.mediastep); });
    var sx = null;
    img.addEventListener('touchstart', function (ev) { sx = ev.touches[0].clientX; }, { passive: true });
    img.addEventListener('touchend', function (ev) {
      if (sx === null) return; var dx = ev.changedTouches[0].clientX - sx; sx = null;
      if (Math.abs(dx) > 40) step(dx < 0 ? 1 : -1);
    });
    // photoCount is declared further down the file; var hoists the name
    // and not the value, so read the store rather than the variable
    $('[data-mediapage]', pill).textContent = '1/' + recall('photoCount', 24);
    paintPhotoType();

    /* M4-8 (#45, #46): the page shows the photo that was tapped — its type
       as its tile shows it, and who uploaded it. His own photos (taken on
       this phone) offer description, draw, download and delete; a photo
       from someone else, or any photo of a completed job, offers download
       only. */
    function paintViewed(p) {
      var tools = $$('.mi,.mif', bar);
      photoType = p.type;
      paintPhotoType();
      meta.textContent = p.mine ? 'Today · Marek Stroz' : 'Nov 12, 2026 · Peter Johnson';
      var L = viewList(p.tile), at = L.indexOf(p.tile);
      if (pg) pg.textContent = (at > -1 ? at + 1 : 1) + '/' + (L.length || 1);
      var mayEdit = p.mine && !viewPast;
      tools.forEach(function (t) {
        // M4-14: another technician's past visit is viewed only — no download either
        var keep = norm(t.textContent) === 'download' && !(viewPast && viewPast.visit);
        toggleDisplay(t, keep || mayEdit);
      });
    }
    var TYPE_OF = { B: 'Before', A: 'After', O: 'Other' };
    document.addEventListener('click', function (ev) {
      var scr = ev.target.closest('#photos, #job-general, #est-draft'); if (!scr) return;
      var bt = ev.target.closest('[data-ptype]');
      if (bt) { viewedPhoto = { tile: bt, type: bt.dataset.ptype, mine: bt.dataset.photomine === '1' }; paintViewed(viewedPhoto); return; }
      var tile = ev.target.closest('[data-photomine], #photos .sc > div[style*="grid-template-columns"] > div, #job-general [data-go="photo-detail"]');
      if (!tile) return;
      if (!tile.matches('[data-photomine]') && !tile.parentElement.matches('[style*="grid-template-columns"]')) {
        tile = tile.closest('div[style*="border-radius"]') || tile;
      }
      var badge = $$('span,div', tile).filter(function (e) { return !e.children.length && /^(BEFORE|AFTER|OTHER|B|A|O)$/.test(norm(e.textContent)); })[0];
      var key = badge ? norm(badge.textContent).charAt(0) : 'A';
      viewedPhoto = { tile: tile, type: badge ? (TYPE_OF[key] || 'After') : 'Other', mine: tile.dataset.photomine === '1' };
      paintViewed(viewedPhoto);
    }, true);
  })();

  /* =========================================================
     A dropdown drops down.

     Both of these were sheets that slid up over the numbers they change —
     the plan over the four tiles showing its factor and APR, the deposit
     over the options whose monthly it moves. A list under the row you
     tapped keeps the consequence on screen while you choose.
     ========================================================= */
  function dropdown(anchor) {
    if (!anchor) return null;
    anchor.style.position = 'relative';
    var panel = document.createElement('div');
    panel.hidden = true;
    panel.setAttribute('style', 'position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:40;' +
      'background:#fff;border:1px solid #C8D5E8;border-radius:11px;overflow:hidden;' +
      'box-shadow:0 12px 28px rgba(26,35,50,.18)');
    anchor.appendChild(panel);
    /* The panel sits inside the row, and the row is what opens it. A tap on
       the panel's own padding — or on the amount field — therefore reached
       the row and shut the list again, which from the other side of the
       screen looks like nothing can be chosen. What happens in the list
       stays in the list. */
    panel.addEventListener('click', function (ev) { ev.stopPropagation(); }, true);
    var chev = $$('.mi,.mif', anchor).filter(function (e) {
      return /^(expand_more|expand_less|chevron_right)$/.test(norm(e.textContent));
    })[0];
    /* Pressing a row makes the anchor :active too, and the press style's
       opacity gives it a stacking context of its own — inside which the
       list's z-index means nothing against a positioned field below. While
       the list is open the anchor itself is lifted above its neighbours. */
    function close() { panel.hidden = true; anchor.style.zIndex = ''; if (chev) chev.textContent = 'expand_more'; }
    /* A row near the bottom of the form would drop its list under the
       footer. If it does not fit below, it opens above. */
    function place() {
      panel.style.top = 'calc(100% + 6px)';
      panel.style.bottom = 'auto';
      panel.style.maxHeight = panel.dataset.maxh || '';
      panel.style.overflowY = panel.dataset.maxh ? 'auto' : '';
      var box = anchor.closest('.sc'); if (!box) return;
      var a = anchor.getBoundingClientRect(), b = box.getBoundingClientRect();
      var below = (b.bottom - 8) - (a.bottom + 6), above = (a.top - 6) - (b.top + 8);
      var h = panel.getBoundingClientRect().height;
      if (h <= below) return;
      // it does not fit below: open above if it fits there, otherwise take
      // whichever side has more room and scroll inside it
      var up = h <= above || above > below;
      if (up) { panel.style.top = 'auto'; panel.style.bottom = 'calc(100% + 6px)'; }
      var room = up ? above : below;
      if (h > room) { panel.style.maxHeight = Math.max(120, room) + 'px'; panel.style.overflowY = 'auto'; }
    }
    function toggle() {
      panel.hidden = !panel.hidden;
      anchor.style.zIndex = panel.hidden ? '' : '41';
      if (chev) chev.textContent = panel.hidden ? 'expand_more' : 'expand_less';
      if (!panel.hidden) place();
    }
    document.addEventListener('click', function (ev) {
      if (!panel.hidden && !anchor.contains(ev.target)) close();
    }, true);
    return { panel: panel, close: close, toggle: toggle };
  }

  function pickRow(value, first, title, sub, attr) {
    var row = document.createElement('div');
    row.dataset.tap = '1';
    row.dataset[attr] = String(value);
    row.setAttribute('style', 'display:flex;align-items:center;gap:11px;padding:13px 14px;' +
      'font:500 15px/1.3 Geist' + (first ? '' : ';border-top:1px solid #EDF0F5'));
    row.innerHTML = '<div style="flex:1"><div data-nm></div>' +
      '<div data-sub style="font:400 12.5px/1.35 Geist;color:#8A97A8;margin-top:3px"></div></div>' +
      '<span class="mi" data-tick style="font-size:20px;color:#C8D5E8">radio_button_unchecked</span>';
    $('[data-nm]', row).textContent = title;
    var sb = $('[data-sub]', row);
    if (sub) sb.textContent = sub; else sb.remove();
    return row;
  }
  function paintTicks(scope, attr, value) {
    $$('[data-' + attr + ']', scope).forEach(function (r) {
      var on = +r.dataset[attr] === value;
      var t = $('[data-tick]', r);
      t.textContent = on ? 'radio_button_checked' : 'radio_button_unchecked';
      t.className = on ? 'mif' : 'mi';
      t.style.color = on ? '#4A6FA5' : '#C8D5E8';
      r.style.background = on ? '#F5F8FC' : '';
    });
  }

  /* The deposit was a row that opened an editor with an input and four
     chips under it, no tick on the one in force and nothing to close. Two
     ways to say the same number, and no answer to "what is it now".

     It is the same list as the plan: the common amounts, the one in force
     ticked, and a last row for a figure that is none of them. */
  var DEPOSIT_QUICK = [0, 250, 500, 1000];
  var depDrop = null;

  function depositHint() {
    // OPTION_TOTALS is declared further down the file; var hoists the name
    // and not the value
    var lowest = Math.min.apply(null, Object.keys(OPTION_TOTALS || {})
      .slice(0, optCount).map(function (k) { return OPTION_TOTALS[k]; }).concat([Infinity]));
    if (depositPct > 0) return depositPct + '% of each option, part of its price. The monthly is worked out on the whole total.';
    return !deposit ? 'No deposit — the whole price is financed or paid on the day.'
      : deposit >= lowest ? 'Covers the cheaper options outright — nothing left to finance on those.'
        : fmt(deposit) + ' down, the rest financed.';
  }
  function paintDeposit() {
    if (!depDrop) return;
    $$('[data-deppct]', depDrop.panel).forEach(function (c) {
      c.removeAttribute('style');
      c.className = 'fe-chip' + (+c.dataset.deppct === depositPct ? ' on' : '');
    });
    $$('[data-dep]', depDrop.panel).forEach(function (c) {
      c.removeAttribute('style');
      c.className = 'fe-chip' + (depositPct === 0 && +c.dataset.dep === deposit ? ' on' : '');
    });
    var hint = $('[data-dephint]', depDrop.panel);
    if (hint) hint.textContent = depositHint();
    var inp = $('[data-depinput]', depDrop.panel);
    if (inp && document.activeElement !== inp) {
      inp.value = deposit ? deposit.toFixed(2) : '';
    }
    // the read-only estimate shows the deposit as a value beside the title
    var val = $('#est-draft [data-depval]');
    if (val) val.textContent = depositPct > 0 ? depositPct + '%' : deposit ? fmt(deposit) : 'None';
  }

  // the row keeps its data-act; it opens the list
  ACT.deposit = function () {
    if (!depDrop) return;
    depDrop.panel.hidden = false;
    paintDeposit();
    var inp = $('[data-depinput]', depDrop.panel);
    if (inp) setTimeout(function () { inp.focus(); }, 30);
  };

  /* =========================================================
     Additional items — what was done on site beyond the estimate.

     The section listed two rows called "Item name goes here", its steppers
     did nothing, and the plus beside them opened the catalog rather than
     adding one. Picking items in the catalog and pressing Done set a flag
     and carried nothing.
     ========================================================= */
  var extraRefs = null;
  (function () {
    var root = byId('add-items'); if (!root) return;
    var head = sel(root, 'Additional items')[0];
    var card = head && head.parentElement && head.parentElement.parentElement;
    if (!card) { MISS.push('add-items :: section'); return; }
    var rows = $$('div', card).filter(function (e) {
      return /^Item name goes here/.test(norm(e.textContent)) &&
        /border-radius:1[12]px/.test(e.getAttribute('style') || '');
    });
    if (!rows.length) { MISS.push('add-items :: rows'); return; }
    var box = rows[0].parentElement;
    var tpl = rows[0].cloneNode(true);
    var totalEl = valueFor(root, 'Section total');
    var addBtn = sel(root, '~Add new items')[0] || sel(root, 'Add new items')[0];
    // the rows sit above the section total and the add button, so new ones
    // go in where the mock-up's were, not at the end of the card
    var after = rows[rows.length - 1].nextElementSibling;
    rows.forEach(function (r) { r.remove(); });
    extraRefs = { box: box, tpl: tpl, total: totalEl, add: addBtn, after: after, empty: null };
    renderExtras();
  })();

  function renderExtras() {
    var R = extraRefs; if (!R) return;
    $$('[data-extra]', R.box).forEach(function (e) { e.remove(); });

    if (!R.empty) {
      R.empty = document.createElement('div');
      R.empty.setAttribute('style', 'padding:18px 2px;text-align:center;' +
        'font:400 13.5px/1.5 Geist;color:#8A97A8');
      R.empty.textContent = 'Nothing yet — anything done beyond the estimate goes here.';
      R.box.insertBefore(R.empty, R.after || null);
    }
    R.empty.hidden = extraItems.length > 0;
    R.empty.style.display = extraItems.length ? 'none' : '';

    extraItems.forEach(function (it, i) {
      var row = R.tpl.cloneNode(true);
      row.dataset.extra = String(i);
      // the mock-up's own words are the two slots to fill
      $$('div,span', row).forEach(function (e) {
        if (e.children.length) return;
        var t = norm(e.textContent);
        if (t === 'Item name goes here') e.textContent = it.name;
        else if (t === 'Optional description goes here') { e.textContent = it.desc || ''; e.hidden = !it.desc; }
      });
      var qty = $$('div,span', row).filter(function (e) {
        return !e.children.length && /^[0-9]+$/.test(norm(e.textContent));
      })[0];
      if (qty) { qty.textContent = String(it.qty); qty.dataset.exqty = '1'; }
      var money = $$('div,span', row).filter(function (e) {
        return /^\$[\d,]+\.\d\d$/.test(norm(e.textContent));
      })[0];
      if (money) money.textContent = fmt(it.price * it.qty);
      byIcon(row, 'remove').forEach(function (e) { e.dataset.exminus = '1'; e.dataset.tap = '1'; });
      byIcon(row, 'add').forEach(function (e) { e.dataset.explus = '1'; e.dataset.tap = '1'; e.removeAttribute('data-go'); });
      R.box.insertBefore(row, R.after || null);
    });

    if (R.total) R.total.textContent = fmt(extrasTotal());
    paintExtraCounts();
    paintPayScreens();
  }

  (function () {
    var R = extraRefs; if (!R) return;
    R.box.addEventListener('click', function (ev) {
      var row = ev.target.closest('[data-extra]'); if (!row) return;
      var plus = ev.target.closest('[data-explus]'), minus = ev.target.closest('[data-exminus]');
      if (!plus && !minus) return;
      ev.stopPropagation();
      var i = +row.dataset.extra, it = extraItems[i]; if (!it) return;
      it.qty += plus ? 1 : -1;
      if (it.qty < 1) extraItems.splice(i, 1);
      remember('extraItems', extraItems);
      renderExtras();
    }, true);
  })();

  /* every badge that counts them says the same number */
  function paintExtraCounts() {
    var n = extrasCount();
    ['fin-empty', 'inv-sent', 'add-empty', 'add-items'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var head = sel(root, 'Additional items')[0];
      var badge = head && head.nextElementSibling;
      if (badge && /^[0-9]+$/.test(norm(badge.textContent))) {
        badge.textContent = String(n);
        toggleDisplay(badge, n > 0);
      }
    });
  }

  /* Financing is a payment taken somewhere else and recorded here with
     its lender's reference. It leads to the same form the apps use, under
     its own name and without the row of apps. */
  var appsMethod = '';        // '' = one of the apps; otherwise an offline method's name
  var appsPick = 'Zelle';     // the app chip in force on the apps form
  var appsHead = null;        // { text, icon, chips } on the pay-apps form
  function appsHeader() {
    if (appsHead) return appsHead;
    var apps = byId('pay-apps'); if (!apps) return null;
    var icon = byIcon(apps, 'smartphone')[0];
    var text = null;
    if (icon) {
      for (var n = icon.parentElement.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3 && norm(n.nodeValue)) { text = n; break; }
      }
    }
    var zelle = sel(apps, 'Zelle')[0];
    appsHead = { text: text, icon: icon, chips: zelle && zelle.parentElement };
    return appsHead;
  }
  function paintAppsForm(name, icon, withApps) {
    var H = appsHeader(); if (!H) return;
    if (H.text) H.text.nodeValue = name;
    if (H.icon) H.icon.textContent = icon;
    if (H.chips) toggleDisplay(H.chips, withApps);
  }
  (function () {
    var menu = byId('ov-pay-method'); if (!menu) return;
    [['Financing', 'account_balance']].forEach(function (p) {
      var icon = byIcon(menu, p[1])[0];
      var row = icon && icon.parentElement;
      if (!row) { MISS.push('ov-pay-method :: ' + p[0]); return; }
      row.dataset.tap = '1';
      row.dataset.act = 'payOffline';
      row.dataset.method = p[0];
      row.dataset.icon = p[1];
      row.removeAttribute('data-go');
    });
    // the apps row itself puts the form back the way the board drew it
    var appsRow = byIcon(menu, 'smartphone')[0];
    appsRow = appsRow && appsRow.parentElement;
    if (appsRow) {
      appsRow.dataset.tap = '1';
      appsRow.dataset.act = 'payApps';
      appsRow.removeAttribute('data-go');
    }
    ACT.payApps = function () {
      appsMethod = '';
      paintAppsForm('Apps & transfers', 'smartphone', true);
      closeOverlays(false);
      go('pay-apps', 'replace');
    };
    ACT.payOffline = function (el) {
      appsMethod = el.dataset.method || 'Offline';
      paintAppsForm(appsMethod, el.dataset.icon || 'more_horiz', false);
      closeOverlays(false);
      go('pay-apps', 'replace');
    };
  })();

  /* =========================================================
     The forms money is taken on.

     Every box on them was a drawing of a box: the card number, the name on
     the cheque, the reference for a transfer, and the customer's own
     address on the invoice were all text a technician could read and not
     change. On the screens where a payment is actually taken.

     A box the height of a field becomes a field, keeping whatever the
     board put in it as its value and the label above it as its
     placeholder. A box with a date or a chevron in it is a picker and is
     left alone.
     ========================================================= */
  function fieldify(id) {
    var root = byId(id); if (!root) return;
    $$('div', root).forEach(function (box) {
      var st = box.getAttribute('style') || '';
      if (!/height:52px/.test(st)) return;
      if ($('input,textarea', box)) return;
      // a box that is itself a control, or that carries a picker glyph among
      // its icons, is not a field — the method header is one icon, a label
      // and a chevron, and the first icon is not the chevron
      if (box.dataset.go || box.dataset.act) return;
      var icons = $$('.mi,.mif', box);
      if (icons.some(function (i) {
        return /^(event|expand_more|expand_less|chevron_right|calendar_today)$/.test(norm(i.textContent));
      })) return;
      var icon = icons[0] || null;
      var glyph = icon ? norm(icon.textContent) : '';

      var was = norm(box.textContent);
      if (glyph) was = norm(was.replace(glyph, ''));
      var label = box.previousElementSibling;
      var hint = label && !label.children.length ? norm(label.textContent) : '';
      // text drawn in the board's ghost grey is a hint of what goes there
      var ghost = /color:#A9B4C2/.test(st);

      var inp = document.createElement('input');
      inp.className = 'inp';
      inp.value = ghost ? '' : was;
      inp.placeholder = ghost ? was : (hint || '');
      inp.setAttribute('style', 'flex:1;min-width:0;height:auto;border:0;padding:0;' +
        'background:transparent;font:500 15px/1 Geist;color:#1A2332');
      box.innerHTML = '';
      if (!/display:flex/.test(st)) box.style.display = 'flex';
      box.style.alignItems = 'center';
      if (!/padding:/.test(st)) box.style.padding = '0 14px';
      box.appendChild(inp);
      if (icon) box.appendChild(icon);
    });
  }
  ['pay-card', 'pay-check', 'pay-apps', 'inv-details'].forEach(fieldify);

  /* A half-filled cheque form was blank again after a reload; a technician
     who steps out to the truck comes back to type the bank name twice.
     What is typed is kept until the payment is taken, then the form goes
     back to the board's values for the next one. */
  var payForms = [];
  ['pay-card', 'pay-check', 'pay-apps'].forEach(function (id) {
    var inputs = $$('input', byId(id) || document.createElement('div'));
    if (!inputs.length) return;
    var F = { id: id, inputs: inputs, defaults: inputs.map(function (i) { return i.value; }) };
    payForms.push(F);
    var saved = recall('payForm.' + id, null);
    if (saved) inputs.forEach(function (i, k) { if (typeof saved[k] === 'string') i.value = saved[k]; });
    inputs.forEach(function (i) {
      i.addEventListener('input', function () {
        remember('payForm.' + id, inputs.map(function (x) { return x.value; }));
      });
    });
  });
  function resetPayForms() {
    payForms.forEach(function (F) {
      F.inputs.forEach(function (i, k) { i.value = F.defaults[k]; });
      remember('payForm.' + F.id, null);
    });
    payDateDays = 0;
    paintPayDate();
  }

  /* The cash the customer actually hands over is a number the technician
     types; the change due follows it. */
  (function () {
    var root = byId('pay-cash'); if (!root) return;
    var head = sel(root, 'Cash received')[0];
    var box = head && head.nextElementSibling;
    if (!box) { MISS.push('pay-cash :: received'); return; }
    var inp = document.createElement('input');
    inp.className = 'inp';
    inp.inputMode = 'decimal';
    inp.setAttribute('style', 'flex:1;min-width:0;height:auto;border:0;padding:0;' +
      'background:transparent;font:700 20px/1 Geist;color:#1A2332');
    var wrap = document.createElement('div');
    wrap.setAttribute('style', 'display:flex;align-items:center;gap:7px');
    wrap.innerHTML = '<span style="font:700 20px/1 Geist;color:#8A97A8">$</span>';
    wrap.appendChild(inp);
    box.innerHTML = '';
    box.appendChild(wrap);
    cashInput = inp;
    inp.addEventListener('input', function () {
      var v = parseFloat(String(inp.value).replace(/[^0-9.]/g, '')) || 0;
      var change = valueFor(root, 'Change due');
      if (change) change.textContent = fmt(Math.max(0, v - payAmount));
    });
  })();

  /* The customer's details are theirs to correct, and Save saved nothing. */
  var billTo = recall('billTo', null);
  (function () {
    var root = byId('inv-details'); if (!root) return;
    var inputs = $$('input', root);
    if (!inputs.length) { MISS.push('inv-details :: fields'); return; }
    if (billTo) inputs.forEach(function (i, k) { if (billTo[k] !== undefined) i.value = billTo[k]; });
    var save = sel(root, 'Save')[0];
    if (!save) { MISS.push('inv-details :: save'); return; }
    save.dataset.act = 'saveBillTo';
    save.removeAttribute('data-go');
    ACT.saveBillTo = function () {
      billTo = inputs.map(function (i) { return i.value; });
      remember('billTo', billTo);
      billToJob = jobIdx; remember('billToJob', billToJob);
      paintBillTo();
      paintDetailPanels();
      back();
      toast('Invoice details saved', 'save');
    };
  })();

  /* =========================================================
     The receipt's PAYMENT card said "Credit Card · 4561 · Randy Johnson"
     however the money came in — cash, a cheque, Zelle, financing. It
     says what was actually used, and the one detail worth keeping.
     ========================================================= */
  var receipt = recall('receipt', null);
  function receiptRefs() {
    var root = byId('inv-paid'); if (!root) return null;
    var head = $$('div,span', root).filter(function (e) {
      return !e.children.length && /^payment$/i.test(norm(e.textContent));
    })[0];
    var row = head && head.nextElementSibling; if (!row) return null;
    var icon = $('.mi,.mif', row);
    var title = icon && icon.nextElementSibling && icon.nextElementSibling.firstElementChild;
    return title ? { icon: icon, title: title, sub: title.nextElementSibling } : null;
  }
  function inputsOf(id) {
    return $$('input', byId(id) || document.createElement('div')).map(function (i) { return norm(i.value); });
  }
  /* Marek, Nov 2: financing — the lender pays weeks later; the invoice says
     "Financing pending", shows the customer no Pay button and never goes overdue */
  var invFinancing = recall('invFinancing', false);
  /* M7-8c (call 17.11): cash is Completed at once; a check is Pending until
     the office sees the money in the bank and marks it cleared — or failed,
     and the invoice is open again. Revenue and KPIs count it only once it
     has cleared. The amount still pending, on this job's invoice: */
  var invCheckPend = invCheckPend || recall('invCheckPend', 0);
  function paintFinChip() {
    var root = byId('inv-paid'); if (!root) return;
    var chip = $$('span', root).filter(function (e) { return !e.children.length && /^(PAID|FINANCING PENDING|CHECK PENDING)$/.test(norm(e.textContent)); })[0];
    if (!chip) return;
    var chk = !invFinancing && invCheckPend > 0;
    chip.textContent = invFinancing ? 'FINANCING PENDING' : chk ? 'CHECK PENDING' : 'PAID';
    chip.style.background = invFinancing || chk ? '#D97706' : '#16A34A';
    var cn = byId('chkPendNote');
    if (chk) {
      if (!cn) {
        cn = document.createElement('div'); cn.id = 'chkPendNote';
        cn.setAttribute('style', 'display:flex;gap:9px;align-items:flex-start;background:#FEF3E2;border:1px solid #F3D9AE;border-radius:11px;padding:11px 13px;margin-bottom:12px;font:400 12.5px/1.45 Geist;color:#7A5B12');
        var sc0 = $$('.sc', root).pop(); if (sc0) sc0.insertBefore(cn, sc0.firstElementChild);
      }
      cn.innerHTML = '<span class="mi" style="font-size:18px;color:#D97706">schedule</span><span>Check ' + fmt(invCheckPend) + ' · Pending until the office sees it in the bank. It counts in your revenue once it clears.</span>';
      cn.style.display = 'flex';
    } else if (cn) cn.style.display = 'none';
    // the rest of the card says the same thing: not paid yet, the lender pays later
    var FIN_AMT = 'Financed — the lender pays later';
    // text nodes: the timeline line is an icon plus a bare text node
    $$('span,div', root).forEach(function (e) {
      [].forEach.call(e.childNodes, function (n) {
        if (n.nodeType !== 3) return;
        var t = norm(n.nodeValue); if (!t) return;
        if (invFinancing) {
          if (/^Paid [A-Z][a-z]{2} \d/.test(t)) n.nodeValue = t.replace(/^Paid/, 'Financing recorded');
          else if (t === 'Amount paid') n.nodeValue = FIN_AMT;
        } else {
          if (/^Financing recorded /.test(t)) n.nodeValue = t.replace(/^Financing recorded/, 'Paid');
          else if (t === FIN_AMT) n.nodeValue = 'Amount paid';
        }
      });
    });
  }
  setTimeout(paintFinChip, 0);
  ACT.demoCheck = function () {
    if (!(invCheckPend > 0)) { toast('No check is waiting — take a payment by check first', 'receipt'); return; }
    var amt = invCheckPend;
    confirmSheet({ title: 'Office: check ' + fmt(amt), text: 'Helen sees the bank statement. Did the check clear?', ok: 'Mark cleared', alt: 'Mark failed', neutral: true,
      onOk: function () {
        invCheckPend = 0; remember('invCheckPend', 0);
        kpiPaid(amt);
        paintFinChip(); paintReceipt();
        toast('Check ' + fmt(amt) + ' cleared · Completed · now in your revenue', 'check_circle');
      },
      onAlt: function () {
        invCheckPend = 0; remember('invCheckPend', 0);
        if (state.inv === 'paid') {
          invPaidSoFar = Math.max(0, Math.round((invoiceTotal() - amt) * 100) / 100);
          state.inv = invSentAt ? 'sent' : 'created'; invPaidAt = '';
          remember('invPaidAt', ''); remember('state', state);
        } else {
          invPaidSoFar = Math.max(0, Math.round((invPaidSoFar - amt) * 100) / 100);
        }
        remember('invPaidSoFar', invPaidSoFar);
        receipt = null; remember('receipt', null);
        paintFinChip(); paintPayScreens();
        go(finScreen(), 'root');
        toast('Check ' + fmt(amt) + ' failed · the invoice is open again for it', 'error');
      } });
  };
  function paintReceipt(page) {
    if (page) {
      var r = page === 'inline' ? inlineReceipt() : { icon: 'credit_card', title: payMethod, sub: '' };
      if (page === 'pay-card') {
        var c = inputsOf('pay-card');
        var digits = (c[1] || '').replace(/\D/g, '');
        r.sub = (digits ? '•••• ' + digits.slice(-4) : 'Card') + (c[0] ? ' · ' + c[0] : '');
      } else if (page === 'pay-cash') {
        r.icon = 'payments';
        var got = cashInput ? parseFloat(String(cashInput.value).replace(/[^0-9.]/g, '')) || 0 : 0;
        var change = Math.max(0, got - payAmount);
        r.sub = got > payAmount ? fmt(got) + ' received · ' + fmt(change) + ' change' : 'Paid in full';
      } else if (page === 'pay-check') {
        r.icon = 'receipt';
        var k = inputsOf('pay-check');
        r.sub = (k[2] ? 'Check #' + k[2] : 'Paper check') + (k[1] ? ' · ' + k[1] : '');
      } else if (page === 'pay-apps') {
        var ref = inputsOf('pay-apps')[0];
        r.icon = appsMethod ? (appsMethod === 'Financing' ? 'account_balance' : 'credit_card') : 'smartphone';
        r.sub = (ref ? 'Ref ' + ref : 'No reference') + ' · recorded, not processed here';
      }
      receipt = r;
      remember('receipt', receipt);
    }
    var R = receiptRefs(); if (!R) return;
    if (!receipt) {
      if (R.icon) R.icon.textContent = 'payments';
      R.title.textContent = payMethod || 'Payment';
      if (R.sub) R.sub.textContent = '';
      return;
    }
    if (R.icon) R.icon.textContent = receipt.icon;
    R.title.textContent = receipt.title;
    var chkSub = invCheckPend > 0 && /^(Check|Paper check)/.test(receipt.sub || '') ? ' · Pending until the bank clears it' : '';
    if (R.sub) R.sub.textContent = receipt.sub + chkSub;
  }
  paintReceipt();

  /* The State box had a chevron and nothing behind it. */
  var billState = recall('billState', 'FL');
  var US_STATES = [['FL', 'Florida'], ['GA', 'Georgia'], ['AL', 'Alabama'], ['SC', 'South Carolina'],
    ['NC', 'North Carolina'], ['TN', 'Tennessee'], ['MS', 'Mississippi'], ['LA', 'Louisiana'],
    ['TX', 'Texas'], ['VA', 'Virginia'], ['NY', 'New York'], ['CA', 'California']];
  (function () {
    var root = byId('inv-details'); if (!root) return;
    var code = $$('span', root).filter(function (e) { return !e.children.length && norm(e.textContent) === 'FL'; })[0];
    var box = code && code.parentElement; if (!box) { MISS.push('inv-details :: state'); return; }
    var drop = dropdown(box); if (!drop) return;
    drop.panel.dataset.maxh = '260px';
    US_STATES.forEach(function (p, i) { drop.panel.appendChild(pickRow(i, i === 0, p[0] + ' — ' + p[1], '', 'ust')); });
    function paint() {
      code.textContent = billState;
      var at = US_STATES.map(function (p) { return p[0]; }).indexOf(billState);
      paintTicks(drop.panel, 'ust', at);
    }
    box.dataset.tap = '1';
    box.addEventListener('click', function (ev) {
      if (ev.target.closest('[data-ust]')) return;
      ev.stopPropagation();
      drop.toggle();
    }, true);
    drop.panel.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-ust]'); if (!r) return;
      ev.stopPropagation();
      billState = US_STATES[+r.dataset.ust][0];
      remember('billState', billState);
      paint();
      drop.close();
    }, true);
    paint();
  })();

  // the name and address the invoice is made out to
  /* The invoice is made out to the job's customer — the board's Randy
     Johnson on every job was a mock-up. Details saved on one job are that
     job's. */
  var billToJob = recall('billToJob', -1);
  function paintBillTo() {
    var j = (typeof JOBS !== 'undefined' && JOBS[jobIdx]) || {};
    var saved = billTo && billToJob === jobIdx ? billTo : null;
    var parts = String(j.name || '').trim().split(/\s+/);
    var name = saved ? saved[0] : (parts.length > 1 ? parts.slice(-1)[0] + ', ' + parts.slice(0, -1).join(' ') : (j.name || ''));
    var addr = String(j.addr || '');
    var street = saved ? saved[3] : addr.split(',')[0];
    var rest = saved ? [saved[4], [billState, saved[5]].filter(Boolean).join(' ')].filter(Boolean).join(', ')
      : addr.split(',').slice(1).join(',').trim();
    if (!name && !street) return;
    // the customer's own screen is made out to them too, not to the board's Randy
    ['inv-paid', 'inv-sent', 'fin-empty', 'est-customer'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var who = valueFor(root, 'Customer');
      var where = valueFor(root, 'Address');
      if (who && name) who.textContent = name;
      if (where && street) {
        where.innerHTML = '';
        where.appendChild(document.createTextNode(street + ','));
        where.appendChild(document.createElement('br'));
        where.appendChild(document.createTextNode(rest));
      }
    });
  }

  /* The Finance tab showed an approved estimate — Option C, signed in 2025
     — on a job where nothing had been approved. */
  function paintEstSection() {
    ['fin-empty', 'add-empty', 'add-items', 'inv-sent'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var head = sel(root, 'Approved estimate')[0];
      // the card is the nearest rounded box — on the extras screens the row
      // itself is the card, and its parent is the whole scrolling column
      var card = head && head.parentElement;
      while (card && !card.classList.contains('sc') &&
        !/border-radius:12px/.test(card.getAttribute('style') || '')) card = card.parentElement;
      if (card && !card.classList.contains('sc') && !(id === 'fin-empty' || id === 'inv-sent')) toggleDisplay(card, state.est === 'approved');
    });
  }

  /* =========================================================
     Once anything was added on site, the Finance tab opened on the
     Additional items screen, where "Invoices" was a collapsed row with no
     button under it. Tapping the row created and sent an invoice on the
     spot, and nothing said so. A technician looking for "Create invoice"
     found no way to make one.

     The row is a section like the others: open, it holds the same empty
     state and the same button the Finance tab shows; once an invoice
     exists it carries its status and leads to it.
     ========================================================= */
  var invRows = [];
  (function () {
    var fin = byId('fin-empty');
    var finHead = fin && sel(fin, 'Invoices')[0];
    var block = finHead && finHead.nextElementSibling;
    if (!block || !$('[data-act="createInvoice"]', block)) { MISS.push('fin-empty :: invoice block'); return; }

    ['add-empty', 'add-items'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var head = sel(root, 'Invoices')[0];
      var row = head && head.parentElement;
      if (!row) { MISS.push(id + ' :: Invoices row'); return; }
      var chev = byIcon(row, 'expand_more')[0] || byIcon(row, 'expand_less')[0];
      var badge = $$('span', row).filter(function (e) {
        return e !== head && !e.classList.contains('mi') && !e.classList.contains('mif');
      })[0];
      if (!badge) {
        badge = document.createElement('span');
        badge.setAttribute('style', 'font:600 12px/1 Geist;color:#546478;background:#EDF0F5;border-radius:5px;padding:5px 8px');
        row.insertBefore(badge, chev || null);
      }

      // the card becomes a wrapper; the row keeps only its layout
      var card = document.createElement('div');
      card.setAttribute('style', 'background:#fff;border:1px solid #DDE3EE;border-radius:12px');
      row.parentElement.insertBefore(card, row);
      card.appendChild(row);
      row.setAttribute('style', 'display:flex;align-items:center;gap:9px;padding:15px 14px');
      row.removeAttribute('data-go'); row.removeAttribute('data-act');
      row.dataset.tap = '1';

      var panel = document.createElement('div');
      panel.setAttribute('style', 'padding:0 14px 15px');
      panel.appendChild(block.cloneNode(true));
      card.appendChild(panel);

      var R = { row: row, chev: chev, badge: badge, panel: panel, open: true };
      invRows.push(R);
      row.addEventListener('click', function (ev) {
        if (state.inv !== 'none') {
          ev.stopPropagation();
          go(finScreen(), 'replace');
          return;
        }
        ev.stopPropagation();
        R.open = !R.open;
        paintInvRows();
      }, true);
    });
    paintInvRows();
  })();

  /* M7-6 (#85): an invoice's status is about the money, as on the web —
     Unpaid, Partially paid, Paid, Overdue, Void. Sent is delivery, not a status. */
  // a function, not a var: the rows are painted before this line runs
  function invStatusStyle(st) {
    return {
      'Unpaid': 'color:#546478;background:#EDF0F5', 'Partially paid': 'color:#8A6114;background:#FEF3E2',
      'Paid': 'color:#15803D;background:#E7F6EC', 'Overdue': 'color:#DC2626;background:#FDECEC',
      'Void': 'color:#8A97A8;background:#EDF0F5'
    }[st] || 'color:#546478;background:#EDF0F5';
  }
  function invStatus() {
    if (state.inv === 'paid') return 'Paid';
    if (state.inv === 'void') return 'Void';
    if (invPaidSoFar > 0) return 'Partially paid';
    return 'Unpaid';
  }
  function paintInvRows() {
    var has = state.inv !== 'none';
    invRows.forEach(function (R) {
      var open = !has && R.open;
      R.panel.hidden = !open;
      if (R.chev) R.chev.textContent = has ? 'chevron_right' : (open ? 'expand_less' : 'expand_more');
      var st = invStatus();
      R.badge.textContent = has ? st : 'None';
      R.badge.setAttribute('style', 'font:600 12px/1 Geist;border-radius:5px;padding:5px 8px;' + invStatusStyle(has ? st : 'None'));
    });
  }

  /* =========================================================
     Email, SMS and Print on the receipt did nothing; the share sheet's
     rows closed it. The receipt goes where the button says, through the
     same queue everything else leaves by. "Print preview" opened no
     preview and is put away rather than left to disappoint.
     ========================================================= */
  (function () {
    var menu = byId('ov-inv-share'); if (!menu) return;
    var pv = byIcon(menu, 'preview')[0];
    if (pv && pv.parentElement) toggleDisplay(pv.parentElement, false);
  })();
  function invNo() { return invNum || ((JOBS && JOBS[jobIdx] && JOBS[jobIdx].cust) || '10512') + '-I01'; }
  // the web's job number: 10512-J13
  function jobNo(j) { return j && j.cust ? j.cust + '-J' + String(j.no).padStart(2, '0') : ''; }

  /* A sent invoice could only be paid. A wrong one — sent before the extra
     work was added, or to the wrong address — could not be taken back, and
     the Finance tab led to it for the rest of the job. The ⋮ menu voids an
     unpaid invoice: its number is spent, the tab goes back to "Create
     invoice", and the next one gets the next number. */
  var voidRow = null;
  (function () {
    var menu = byId('ov-inv-share'); if (!menu) return;
    var printRow = byIcon(menu, 'print')[0];
    printRow = printRow && printRow.parentElement; if (!printRow) return;
    voidRow = printRow.cloneNode(true);
    voidRow.removeAttribute('data-go');
    voidRow.dataset.act = 'voidInvoice';
    voidRow.dataset.tap = '1';
    var ic = $('.mi,.mif', voidRow);
    if (ic) { ic.textContent = 'block'; ic.style.color = '#DC2626'; }
    [].slice.call(voidRow.childNodes).forEach(function (n) {
      if (n.nodeType === 3 && norm(n.nodeValue)) n.nodeValue = 'Void invoice';
    });
    voidRow.style.color = '#DC2626';
    printRow.parentElement.appendChild(voidRow);
  })();
  function paintVoidRow() {
    // M7-14 (#84): only the office voids an invoice — not offered on the phone
    if (voidRow) toggleDisplay(voidRow, false);
    // what went out is what went out; what is paid is paid
    var edit = $('#ov-inv-share [data-go="inv-details"]');
    if (edit) toggleDisplay(edit, false);        // OD-15: bill-to is the office's
  }
  ACT.voidInvoice = function () {
    var n = invNo();
    closeOverlays(true);
    state.inv = 'none';
    invSentAt = ''; remember('invSentAt', '');
    invCreatedAt = ''; remember('invCreatedAt', '');
    invPaidAt = ''; remember('invPaidAt', '');
    invPaidSoFar = 0; remember('invPaidSoFar', 0);
    invBase = null; remember('invBase', null);
    paintPayScreens();
    go('fin-empty', 'root');
    queued('Invoice');
    toast('Invoice ' + n + ' voided — the job has no invoice now', 'block');
  };
  function sendReceipt(how, icon, verb) {
    closeOverlays(true);
    queued('Invoice');
    if (state.inv === 'created') {
      state.inv = 'sent';
      invSentAt = stamp(); remember('invSentAt', invSentAt);
      remember('state', state);
      paintPayScreens();
    }
    var what = state.inv === 'paid' ? 'Receipt ' + invNo() : 'Invoice ' + invNo();
    toast(net.online ? what + ' ' + verb : what + ' will be ' + how + ' when there is signal', icon);
  }
  ACT.invMail = function () {
    /* QA 16.11 (R-011, p.1122, 1146–1150): offline the email waits — after
       sync the server gives the number and emails the PDF with it */
    if (!net.online) {
      closeOverlays(true);
      if (invMailQ) { toast('Already waiting — it is emailed after sync', 'schedule_send'); return; }
      invMailQ = true; remember('invMailQ', true);
      queued('Invoice', 'Email invoice ' + invNo() + ' to the customer');
      paintPayScreens();
      toast('Invoice ' + invNo() + ' is emailed after sync, with its final number', 'schedule_send');
      return;
    }
    sendReceipt('emailed', 'mail', 'emailed to the customer');
  };
  ACT.invSms = function () { sendReceipt('sent by SMS', 'sms', 'sent by SMS'); };
  ACT.invPrint = function () {
    // M7-6b (call 11.11): with no signal the PDF is made on the phone from the company template
    if (!net.online) { closeOverlays(true); toast('Printing the PDF made on this phone from the company template', 'print'); return; }
    sendReceipt('printed', 'print', 'sent to the printer');
  };

  /* The approved estimate on the Finance screens opens, when there is one. */
  (function () {
    ['fin-empty', 'add-empty', 'add-items', 'inv-sent'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var head = sel(root, 'Approved estimate')[0];
      var row = head && head.parentElement; if (!row) return;
      row.removeAttribute('data-go');
      row.dataset.act = 'openApproved';
      row.dataset.tap = '1';
    });
    ACT.openApproved = function () { if (state.est === 'approved') go('est-approved', 'push'); };
  })();

  /* =========================================================
     The payment date on the cheque and transfer forms was "Apr 02, 2026"
     with a calendar icon that opened nothing. It is today, and the
     calendar offers the week around it — a cheque is sometimes dated
     yesterday, a transfer sometimes lands tomorrow.
     ========================================================= */
  var payDateDays = 0;
  var payDateBoxes = [];
  // followDate() reads a negative as 'not set'; a cheque can be dated yesterday
  function dayLabel(days) {
    var d = new Date(); d.setDate(d.getDate() + days);
    var M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return M[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
  }
  (function () {
    var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    ['pay-check', 'pay-apps'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var icon = byIcon(root, 'event')[0];
      var box = icon && icon.parentElement; if (!box) { MISS.push(id + ' :: date'); return; }
      var text = $('span', box);
      var drop = dropdown(box); if (!drop) return;
      for (var i = -1; i <= 5; i++) {
        var d = new Date(); d.setDate(d.getDate() + i);
        var name = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : i === -1 ? 'Yesterday' : DAYS[d.getDay()];
        drop.panel.appendChild(pickRow(i, i === -1, name, dayLabel(i), 'pdate'));
      }
      payDateBoxes.push({ text: text, drop: drop });
      box.dataset.tap = '1';
      box.addEventListener('click', function (ev) {
        if (ev.target.closest('[data-pdate]')) return;
        ev.stopPropagation();
        drop.toggle();
      }, true);
      drop.panel.addEventListener('click', function (ev) {
        var r = ev.target.closest('[data-pdate]'); if (!r) return;
        ev.stopPropagation();
        payDateDays = +r.dataset.pdate;
        paintPayDate();
        drop.close();
      }, true);
    });
    paintPayDate();
  })();
  function paintPayDate() {
    payDateBoxes.forEach(function (B) {
      if (B.text) B.text.textContent = dayLabel(payDateDays);
      paintTicks(B.drop.panel, 'pdate', payDateDays);
    });
  }

  /* =========================================================
     Payments, where the board draws them.

     The board's Finance screen has Payments as a section of its own: a
     method picked from a list, the fields that method needs right under
     it, the sums, one green button. The app had a bottom sheet of six
     methods leading to four separate screens. Back to the drawing: the
     section opens in place, the method is a dropdown of the eleven ways a
     customer pays, and the form changes with it.
     ========================================================= */
  /* Marek, Oct 21 + OD-3: a card is never typed into this app. It is taken
     on Stripe's own card sheet, or the customer pays from the emailed link;
     no Tap to Pay. Credit and debit "(offline)" went with that, and the two
     financing rows were one thing: a lender and an application number.
     The rest are the ways the web app records money that came in. */
  var PAY_METHODS = [
    { id: 'card', name: 'Card', icon: 'credit_card', btn: 'Pay by card', fields: [] },
    { id: 'cash', name: 'Cash', icon: 'payments', btn: 'Confirm payment',
      fields: [[{ l: 'Cash received', k: 'amount' }]] },
    { id: 'check', name: 'Check', icon: 'receipt', btn: 'Confirm payment',
      // M7-8 (#83): the web records a check by its number — no bank, no date
      fields: [[{ l: 'Check number', k: 'num', req: true }]] },
    { id: 'financing', name: 'Financing', icon: 'account_balance', btn: 'Confirm payment',
      fields: [[{ l: 'Lender' }], [{ l: 'Application number' }]] },
    { id: 'bank', name: 'Bank transfer', icon: 'account_balance', btn: 'Confirm payment',
      fields: [[{ l: 'Reference number' }], [{ l: 'Payment date', k: 'date' }]] },
    { id: 'zelle', name: 'Zelle', icon: 'smartphone', btn: 'Confirm payment',
      fields: [[{ l: 'Phone or email used' }], [{ l: 'Confirmation number' }], [{ l: 'Payment date', k: 'date' }]] },
    { id: 'venmo', name: 'Venmo', icon: 'smartphone', btn: 'Confirm payment',
      fields: [[{ l: 'Venmo username' }], [{ l: 'Reference number' }], [{ l: 'Payment date', k: 'date' }]] },
    { id: 'cashapp', name: 'Cash App', icon: 'smartphone', btn: 'Confirm payment',
      fields: [[{ l: '$Cashtag' }], [{ l: 'Reference number' }], [{ l: 'Payment date', k: 'date' }]] }
  ];
  var pay = recall('payInline', null) || { method: 'card', values: {}, dates: {}, open: true };
  function payMethodDef() {
    return PAY_METHODS.filter(function (m) { return m.id === pay.method; })[0] || PAY_METHODS[0];
  }
  function savePay() { remember('payInline', pay); }

  var FBOX = 'height:48px;padding:0 14px;background:#F4F6F9;border:1px solid #E3E8EF;border-radius:8px;';
  var FLAB = 'font:400 11.5px/1 Geist;color:#8A97A8;margin-bottom:5px';
  var FVAL = 'font:500 15px/1 Geist;color:#1A2332';

  /* Figma 12.12 ("take payment"): every field under its own label. */
  function fieldHtml(fd) {
    var key = pay.method + '|' + fd.l;
    var lab = '<div class="fj-lb">' + fd.l + (fd.req ? ' <b>*</b>' : '') + '</div>';
    if (fd.k === 'date') {
      var days = pay.dates[key] || 0;
      return '<div style="flex:1;min-width:0">' + lab + '<div data-pdatebox="' + key + '" data-tap="1" class="fj-select">' +
        '<span data-pdateval data-selval>' + dayLabel(days) + '</span><span class="mi">event</span></div></div>';
    }
    var mode = fd.k === 'num' ? 'numeric' : fd.k === 'amount' ? 'decimal' : 'text';
    var v = pay.values[key] || '';
    return '<div style="flex:1;min-width:0">' + lab + '<div' + (fd.k === 'amount' ? ' class="fe-money"><span>$</span>' : '>') +
      '<input data-pkey="' + key + '" class="fj-inp" inputmode="' + mode + '" placeholder="' + (fd.k === 'amount' ? '0.00' : '') + '" value="' + v.replace(/"/g, '&quot;') + '"></div></div>';
  }

  /* The invoice flow walks like the estimate's: one screen per state, one
     main action each. Payments is a step reached from the invoice — not a
     section on every Finance screen — and Invoice details live on the
     invoice itself. The rows the board drew for them are put away. */
  var payPanels = [];
  (function () {
    ['fin-empty', 'add-empty', 'add-items', 'inv-sent'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      ['Payments', 'Invoice details'].forEach(function (name) {
        var head = sel(root, name)[0];
        var row = head && head.parentElement;
        // the row may already sit in a card wrapper of its own
        if (row && row.parentElement && !row.parentElement.classList.contains('sc')) row = row.parentElement;
        if (row) toggleDisplay(row, false);
      });
    });

    // the step: a screen of its own, built like the payment screens the board drew
    var screen = document.createElement('div');
    screen.className = 'screen';
    screen.id = 'pay-step';
    screen.dataset.tabs = 'off';
    /* Figma 12.12 ("take payment"): a thin back chevron and the title; one
       card with the invoice, its balance and the fields, each under its own
       label; the sums in a second card; one blue button held at the bottom. */
    screen.innerHTML =
      '<div class="hdr fm-hdr"><span class="back mi" data-tap="1" data-back="1">chevron_left</span><span class="ttl">Take payment</span></div>' +
      '<div class="sc fe-paysc"><div data-paypanel></div></div>' +
      '<div class="fg-sheetfoot fe-payfoot"><div data-act="payInline" data-tap="1" class="fg-primary"><span data-paybtn></span></div></div>';
    viewport.appendChild(screen);
    INFO['pay-step'] = { id: 'pay-step', title: 'Take payment', section: 'app', tabs: false, overlay: false };

    var panel = $('[data-paypanel]', screen);
    panel.innerHTML =
      '<div class="fe-card fe-paycard">' +
      '<div class="fe-payhead"><div><div class="fe-cap">Invoice</div><div data-payinv class="fe-payno"></div></div>' +
      '<div style="text-align:right"><div class="fe-caplite">Balance</div><div data-payinvdue class="fe-payno"></div></div></div>' +
      '<div class="fj-lb">Amount</div>' +
      '<div class="fe-money"><span>$</span><input data-payamt class="fj-inp" inputmode="decimal"></div>' +
      '<div class="fj-lb">Payment method</div>' +
      '<div data-paymethod data-tap="1" class="fj-select"><span data-paymname data-selval></span><span class="mi">expand_more</span></div>' +
      '<div data-payfields></div></div>' +
      '<div class="fe-card fe-sum">' +
      '<div><span>Total</span><b data-paytotal></b></div>' +
      '<div data-paychange style="display:none"><span>Change due</span><b data-paychangeval>$0.00</b></div>' +
      '<div><span>Paid</span><b data-paydown></b></div>' +
      '<div class="fe-sumtotal"><span>Balance</span><b data-paydue></b></div></div>';

    var P = { id: 'pay-step', root: screen, panel: panel, rendered: '' };
    payPanels.push(P);

    // the method is a list under its field
    var box = $('[data-paymethod]', panel);
    var drop = dropdown(box);
    drop.panel.classList.add('fj-selpanel');
    drop.panel.dataset.maxh = '320px';
    PAY_METHODS.forEach(function (m, i) { drop.panel.appendChild(pickRow(i, i === 0, m.name, '', 'paym')); });
    P.drop = drop;
    box.addEventListener('click', function (ev) {
      if (ev.target.closest('[data-paym]')) return;
      ev.stopPropagation();
      drop.toggle();
    }, true);
    drop.panel.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-paym]'); if (!r) return;
      ev.stopPropagation();
      pay.method = PAY_METHODS[+r.dataset.paym].id; savePay();
      drop.close();
      paintPayPanels();
    }, true);

    // what is typed is kept; the cash field moves the change due
    panel.addEventListener('input', function (ev) {
      var inp = ev.target.closest('[data-pkey]'); if (!inp) return;
      pay.values[inp.dataset.pkey] = inp.value; savePay();
      paintPayChange();
    });
    paintPayPanels();
  })();

  // M7-7b (#82): who paid — the customer by default, someone else when not
  function payerDefault() { var j = (typeof JOBS === 'undefined' ? null : JOBS[jobIdx]) || {}; return j.name || ''; }
  function renderPayFields(P) {
    var m = payMethodDef();
    var area = $('[data-payfields]', P.panel);
    var pk = m.id + '|Payer';
    if (pay.values[pk] === undefined && payerDefault()) pay.values[pk] = payerDefault();
    area.innerHTML = [[{ l: 'Payer' }]].concat(m.fields).map(function (row) {
      return '<div style="display:flex;gap:12px">' + row.map(fieldHtml).join('') + '</div>';
    }).join('') + (m.id === 'card' ? cardPanelHtml() : '') + dlSlotHtml(m);
    // a date field is a list of the days around today
    $$('[data-pdatebox]', area).forEach(function (box) {
      var key = box.dataset.pdatebox;
      var drop = dropdown(box);
      for (var i = -1; i <= 5; i++) {
        var d = new Date(); d.setDate(d.getDate() + i);
        var name = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : i === -1 ? 'Yesterday'
          : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()];
        drop.panel.appendChild(pickRow(i, i === -1, name, dayLabel(i), 'pday'));
      }
      paintTicks(drop.panel, 'pday', pay.dates[key] || 0);
      box.addEventListener('click', function (ev) {
        if (ev.target.closest('[data-pday]')) return;
        ev.stopPropagation();
        drop.toggle();
      }, true);
      drop.panel.addEventListener('click', function (ev) {
        var r = ev.target.closest('[data-pday]'); if (!r) return;
        ev.stopPropagation();
        pay.dates[key] = +r.dataset.pday; savePay();
        drop.close();
        payPanels.forEach(function (Q) {
          $$('[data-pdatebox="' + key + '"] [data-pdateval]', Q.panel).forEach(function (v) { v.textContent = dayLabel(pay.dates[key]); });
          $$('[data-pdatebox="' + key + '"] [data-pday]', Q.panel).length && paintTicks($('[data-pdatebox="' + key + '"]', Q.panel), 'pday', pay.dates[key]);
        });
      }, true);
    });
    P.rendered = m.id;
  }

  function cashReceived() {
    return parseFloat(String(pay.values['cash|Cash received'] || '').replace(/[^0-9.]/g, '')) || 0;
  }
  function paintPayChange() {
    payPanels.forEach(function (P) {
      var line = $('[data-paychange]', P.panel); if (!line) return;
      // Figma 12.12: a row of the sums, there for cash whether or not anything is typed yet
      var show = pay.method === 'cash';
      line.style.display = show ? '' : 'none';
      $('[data-paychangeval]', P.panel).textContent = fmt(Math.max(0, cashReceived() - (payAmount || 0)));
    });
  }

  function paintPayPanels() {
    if (!payPanels || !payPanels.length) return;
    var m = payMethodDef();
    // payAmount is assigned further down the file; at build time it is not yet
    var due = payAmount || 0;
    var total = invoiceTotal();
    var down = Math.max(0, total - due);
    payPanels.forEach(function (P) {
      $('[data-paymname]', P.panel).textContent = m.name;
      var inv = $('[data-payinv]', P.root); if (inv) inv.textContent = invDisplay();
      var invDue = $('[data-payinvdue]', P.root); if (invDue) invDue.textContent = fmt(due);
      var amt = $('[data-payamt]', P.root);
      if (amt && document.activeElement !== amt) amt.value = due ? due.toFixed(2) : '';
      if (P.drop) paintTicks(P.drop.panel, 'paym', PAY_METHODS.indexOf(m));
      // the form is first drawn before the job is known: the payer is filled once it is
      if (pay.values[m.id + '|Payer'] === undefined && payerDefault()) P.rendered = '';
      if (P.rendered !== m.id) renderPayFields(P);
      $('[data-paydown]', P.panel).textContent = fmt(down);
      $('[data-paytotal]', P.panel).textContent = fmt(total);
      $('[data-paydue]', P.panel).textContent = fmt(due);
      $('[data-paybtn]', P.root || P.panel).textContent = m.btn;
    });
    paintPayChange();
  }

  // what the receipt says about a payment taken on the form
  function inlineReceipt() {
    var m = payMethodDef();
    var v = function (l) { return norm(pay.values[m.id + '|' + l] || ''); };
    var r = { icon: m.icon, title: m.name, sub: '' };
    if (m.id === 'card') {
      r.sub = 'Visa •••• 4242 · charged on Stripe’s card form';
    } else if (m.id === 'cash') {
      var got = cashReceived();
      r.sub = got > payAmount ? fmt(got) + ' received · ' + fmt(got - payAmount) + ' change' : 'Paid in full';
    } else if (m.id === 'check') {
      r.sub = 'Check #' + v('Check number');
    } else {
      var bits = [];
      m.fields.forEach(function (row) { row.forEach(function (fd) { if (fd.k !== 'date' && v(fd.l)) bits.push(v(fd.l)); }); });
      r.sub = (bits.length ? bits.join(' · ') : 'No reference') + ' · recorded, not processed here';
    }
    return r;
  }

  /* Marek, Oct 21: a photo of the customer's driver's licence with the
     payment is a company setting — off out of the box ("eight out of nine
     companies… will say the software is too difficult"), and when it is on
     the company picks the payment methods it applies to. AND Services has
     it on for card, check and financing; not for cash or app transfers. */
  // a function, not a var: the pay panel is built before this line runs
  // Marek, Nov 2: the licence photo on payment is Pro — not in the first release
  function dlRequired(m) { return false; }
  function dlSlotHtml(m) {
    if (!dlRequired(m)) return '';
    var got = !!(pay.dl && pay.dl[m.id]);
    return '<div data-act="dlPhoto" data-tap="1" style="display:flex;align-items:center;gap:12px;margin-top:12px;padding:12px 13px;' +
      'background:' + (got ? '#F0FAF3' : '#fff') + ';border:1.5px ' + (got ? 'solid #16A34A' : 'dashed #C8D5E8') + ';border-radius:10px">' +
      '<span class="mi" style="font-size:24px;color:' + (got ? '#16A34A' : '#4A6FA5') + '">' + (got ? 'badge' : 'add_a_photo') + '</span>' +
      '<div style="flex:1;min-width:0"><div style="font:600 14px/1.25 Geist">' + (got ? 'Driver’s license photo added' : 'Photo of the driver’s license') + '</div>' +
      '<div style="font:400 12px/1.4 Geist;color:#8A97A8;margin-top:3px">' + (got ? 'Attached to this payment · tap to retake'
        : 'Required by your company for ' + m.name.toLowerCase() + ' payments') + '</div></div>' +
      (got ? '<span class="mif" style="font-size:20px;color:#16A34A">check_circle</span>' : '<span style="font:600 11px/1 Geist;color:#DC2626">REQUIRED</span>') +
      '</div>';
  }
  ACT.dlPhoto = function () {
    var m = payMethodDef();
    pay.dl = pay.dl || {};
    pay.dl[m.id] = true; savePay();
    payPanels.forEach(function (P) { P.rendered = ''; });
    paintPayPanels();
    toast('Driver’s license photo attached to the payment', 'badge');
  };

  /* =========================================================
     The card, as Stripe takes it (OD-3).

     The app never sees a card number: "Pay by card" opens Stripe's own
     card sheet, the customer types the card there, and what comes back is
     Stripe's yes or no. The other way is the emailed payment link — the
     web app's pay page, for the whole balance, paid whenever the customer
     likes. Both need signal; with none, cash or a check is taken instead.
     ========================================================= */
  var stripeApproved = false;       // Stripe's sheet said yes; the payment can be recorded
  function cardPanelHtml() {
    // the panel is first drawn at build time, before the network state exists
    var online = typeof net === 'undefined' ? navigator.onLine !== false : net.online;
    return '<div class="fe-paynote"><span class="mi">lock</span>' +
      '<div>The customer enters the card on Stripe’s secure form. ' +
      'Card details never go into Vision 360.</div></div>' +
      (online ? '' :
        '<div class="fe-paynote warn"><span class="mi">cloud_off</span>' +
        '<div>No connection — card payments and the payment link are unavailable. ' +
        'Take cash or a check now, or wait for signal.</div></div>') +
      '<div data-act="payLink" data-tap="1" class="fe-outbtn' + (online ? '' : ' off') + '" style="margin-top:12px">Send payment link</div>' +
      '<div class="fe-payhint">Emails the customer the pay page for the whole balance</div>';
  }
  function openStripeSheet() {
    var sh = byId('ov-stripe'); if (!sh) return;
    var amtEl = $$('[data-payamt]').filter(function (e) { return e.offsetParent; })[0];
    var taking = amtEl && /^\$?\d+(\.\d{1,2})?$/.test(String(amtEl.value).trim()) ? parseFloat(String(amtEl.value).trim().replace(/^\$/, '')) : NaN;
    if (!isFinite(taking) || taking <= 0) taking = payAmount;
    $('[data-stripeamt]', sh).textContent = fmt(Math.min(taking, payAmount));
    $('[data-stripebtn]', sh).textContent = 'Pay ' + fmt(Math.min(taking, payAmount));
    go('ov-stripe', 'overlay');
  }
  ACT.stripePay = function () {
    var btn = $('#ov-stripe [data-stripebtn]');
    if (btn) btn.textContent = 'Processing…';
    setTimeout(function () {
      closeOverlays(true);
      stripeApproved = true;
      ACT.payInline();
    }, 900);
  };
  ACT.payLink = function () {
    if (!net.online) { toast('No signal — the payment link can’t be sent yet', 'cloud_off'); return; }
    if (state.inv === 'none') ACT.createInvoice();
    if (state.inv === 'created') { state.inv = 'sent'; invSentAt = stamp(); remember('invSentAt', invSentAt); remember('state', state); }
    paintPayScreens();
    var j = JOBS[jobIdx] || {};
    toast('Payment link for ' + fmt(payAmount) + ' emailed to ' + (j.name || 'the customer') + ' — the invoice stays open until it is paid', 'mark_email_read');
  };

  /* M7-7b: "609,00" or "1.109,00" is refused, not read as $60,900 or $1.11;
     card, financing and payment apps take no more than the balance; cash
     above it is kept and marked Overpaid. */
  function readPayAmount(m) {
    var amtEl = $$('[data-payamt]').filter(function (e) { return e.offsetParent; })[0];
    var raw = amtEl ? String(amtEl.value).trim().replace(/^\$/, '') : '';
    if (!raw) return payAmount;
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) { toast('Enter the amount in dollars and cents, for example 1109.00', 'edit'); return null; }
    var v = parseFloat(raw);
    if (v <= 0 || (v > payAmount + 0.005 && m.id !== 'cash')) { toast('Amount must be more than $0.00 and not more than the balance, ' + fmt(payAmount), 'edit'); return null; }
    if (m.id === 'card' && v < 0.5) { toast('A card payment is at least $0.50', 'edit'); return null; }
    return v;
  }
  ACT.payInline = function () {
    var m = payMethodDef();
    if (readPayAmount(m) === null) return;
    if (m.id === 'card' && !stripeApproved) { cardSig = ''; }
    if (m.id !== 'card' && !paySigned) { cardSig = ''; }
    var miss = [];
    m.fields.forEach(function (row) { row.forEach(function (fd) { if (fd.req && !norm(pay.values[m.id + '|' + fd.l] || '')) miss.push(fd.l); }); });
    if (miss.length) { toast('Enter the ' + miss[0].toLowerCase() + ' first', 'edit'); return; }
    if (dlRequired(m) && !(pay.dl && pay.dl[m.id])) {
      toast('Take a photo of the customer’s driver’s license first', 'badge');
      return;
    }
    if (m.id === 'card' && !net.online) {
      toast('No signal — the card can’t be charged yet', 'cloud_off');
      return;
    }
    // the card is typed on Stripe's sheet; it comes back here once Stripe says yes
    if (m.id === 'card' && !stripeApproved) { openStripeSheet(); return; }
    stripeApproved = false;
    /* Marek, Nov 5: cash and check too — the customer signs the receipt
       with a finger, and the signature goes on the invoice PDF */
    if (m.id !== 'card' && !paySigned) { openPaySign(m); return; }
    paySigned = false;
    // money against nothing is an invoice made on the spot
    if (state.inv === 'none') ACT.createInvoice();
    /* Marek, Oct 12: partial payments are supported. Less than the balance
       is taken, recorded, and the invoice stays open for the rest. */
    var taking = readPayAmount(m); if (taking === null) return;
    var overpaid = taking > payAmount + 0.005 ? taking - payAmount : 0;
    if (taking < payAmount - 0.005) {
      invPaidSoFar += taking; remember('invPaidSoFar', invPaidSoFar);
      // QA 16.11 (R-008.1): a payment is not a send — the invoice says Sent only once it was
      if (m.id === 'check') { invCheckPend += taking; remember('invCheckPend', invCheckPend); }
      else if (m.id !== 'financing') kpiPaid(taking);
      pay.values = {}; pay.dates = {}; pay.dl = {}; savePay();
      payPanels.forEach(function (P) { P.rendered = ''; });
      paintPayScreens();
      closeOverlays(true);
      go(finScreen(), 'root');
      queued('Payment', 'Payment ' + fmt(taking) + ' ' + m.name.toLowerCase());
      toast(m.id === 'financing' ? 'Financing ' + fmt(taking) + ' recorded · pending with the lender · ' + fmt(payAmount) + ' balance'
        : m.id === 'check' ? 'Check ' + fmt(taking) + ' recorded · Pending until the bank clears it · ' + fmt(payAmount) + ' still due' : 'Partial payment · ' + fmt(taking) + ' received · ' + fmt(payAmount) + ' still due', 'payments');
      return;
    }
    invPaidAt = stamp(); remember('invPaidAt', invPaidAt);
    state.inv = 'paid';
    payMethod = m.name;
    if (m.id === 'check') { invCheckPend += payAmount; remember('invCheckPend', invCheckPend); }
    paintReceipt('inline');
    if (m.id !== 'financing' && m.id !== 'check') kpiPaid(payAmount);
    var paidNow = payAmount;                       // the sum is recomputed to $0 below
    pay.values = {}; pay.dates = {}; pay.dl = {}; savePay();
    payPanels.forEach(function (P) { P.rendered = ''; });
    paintPayScreens();
    closeOverlays(true);
    invFinancing = m.id === 'financing'; remember('invFinancing', invFinancing);
    paintFinChip();
    go('inv-paid', 'root');
    queued('Payment', 'Payment ' + fmt(paidNow) + ' ' + m.name.toLowerCase());
    setTimeout(paintFinChip, 60);   // after the paid card has painted its own lines
    if (invFinancing) { toast('Financing pending · no Pay button for the customer, and the invoice won’t go overdue', 'account_balance'); return; }
    if (overpaid) { toast('Paid · Overpaid ' + fmt(overpaid) + ' — change due ' + fmt(overpaid), 'payments'); return; }
    if (m.id === 'check') { toast('Check ' + fmt(paidNow) + ' recorded · Pending until the office sees it in the bank', 'receipt'); return; }
    toast(net.online ? 'Payment received · ' + fmt(paidNow)
      : 'Payment recorded offline · will post when you have signal');
  };

  /* =========================================================
     Invoice details, where the board draws them: a section that opens on
     the Finance screen to show who the invoice is made out to and where,
     with one button to change it. The row had jumped straight into the
     editor, so the technician could not simply look.
     ========================================================= */
  var detailPanels = [];
  function paintDetailPanels() {
    if (!detailPanels || !detailPanels.length) return;
    var ins = $$('input', byId('inv-details') || document.createElement('div'));
    var src = billTo || ins.map(function (i) { return i.value; });
    var name = src[0] || '';
    var addr = [src[3], [src[4], [billState, src[5]].filter(Boolean).join(' ')].filter(Boolean).join(', ')]
      .filter(Boolean).join(', ');
    detailPanels.forEach(function (P) {
      P.panel.hidden = !detailsOpen;
      if (P.chev) P.chev.textContent = detailsOpen ? 'expand_less' : 'expand_more';
      $('[data-dtname]', P.panel).textContent = name;
      $('[data-dtaddr]', P.panel).textContent = addr;
    });
  }

  /* =========================================================
     Step one — nothing invoiced yet. The additional items are not behind a
     row that leads to another screen; the list the board drew for that
     screen is the list here, with its Add button, so what the invoice will
     carry is in view before it is created.
     ========================================================= */
  (function () {
    var fin = byId('fin-empty'); if (!fin) return;
    /* Drawn like the estimate's empty state, so the two tabs start the same
       way: an icon in a disc, a title, a line of help, and one button in the
       footer. Items, the approved estimate, the customer's details and
       payment all belong to the invoice, and appear once there is one. */
    var sc = $$('.sc', fin)[1]; if (!sc) return;
    toggleDisplay(sc, false);
    /* Figma 12.12 ("finance"): a small disc with a document, the title, the
       line of help, the "Invoice needed" row as a card across the page, and
       the button held at the bottom with no icon. */
    var empty = document.createElement('div');
    empty.className = 'fe-empty';
    empty.innerHTML =
      '<div class="fe-emptyic"><span class="mi">description</span></div>' +
      '<div class="fe-emptyt">No invoice yet</div>' +
      '<div data-finhelp class="fe-emptys">Create the invoice for this job. Items, the approved estimate and payment are added to it.</div>' +
      // M7-1 / M7-1b / M7-4 (#87): not every job is invoiced
      '<div data-invneed data-tap="1" class="fe-card fe-swrow">' +
      '<div style="flex:1;min-width:0"><div data-invneedt class="fe-swt">Invoice needed</div><div data-invneeds class="fe-sws"></div></div><span data-invneedsw style="flex:none"></span></div>';
    var foot = document.createElement('div');
    foot.className = 'fg-sheetfoot fe-foot';
    foot.dataset.finfoot = '1';
    foot.innerHTML = '<div data-act="createInvoice" data-tap="1" class="fg-primary"><span data-createlbl>Create invoice</span></div>';
    $('[data-invneed]', empty).addEventListener('click', function (ev) {
      ev.stopPropagation();
      var j = JOBS[jobIdx]; if (!j) return;
      j.invNeeded = !invNeeded(j); saveJobs();
      paintPayScreens();
      toast(j.invNeeded ? 'Invoice needed for this job' : 'No invoice needed for this job', 'receipt_long');
    }, true);
    sc.parentElement.insertBefore(empty, sc.nextSibling);
    sc.parentElement.insertBefore(foot, empty.nextSibling);
  })();

  /* =========================================================
     The invoice itself — created or sent — shows what it is for and who it
     is for, the way the estimate shows its option and its signer, and
     offers the two things that can happen to it next.
     ========================================================= */
  /* The board's first Finance screen has a switch, "Show approved estimate".
     An invoice for work that was sold off an estimate carries that estimate
     — the signed option, its items, its total — so the customer sees what
     they are paying against. The switch is on by default once something was
     approved, and the invoice says what it carries. */
  var invAttachEst = recall('invAttachEst', true);
  var attachRows = [];
  function switchHtml(on) {
    return '<span data-swtrack class="fe-sw" style="background:' + (on ? '#4A6FA5' : '#DDE3EE') + '"><span data-swknob style="left:' + (on ? '15px' : '3px') + '"></span></span>';
  }
  (function () {
    ['inv-sent'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var head = sel(root, 'Approved estimate')[0];
      var card = head && head.parentElement;
      while (card && !/border-radius:12px/.test(card.getAttribute('style') || '')) card = card.parentElement;
      if (!card) { MISS.push(id + ' :: approved card'); return; }
      var row = document.createElement('div');
      row.dataset.tap = '1'; row.dataset.act = 'attachEst';
      // Figma 12.12 ("invoice"): one row, the title and the switch; the line under it shows only when it has something to say
      row.className = 'fe-card fe-swrow fe-attach';
      row.innerHTML = '<div style="flex:1;min-width:0"><div class="fe-h">Attach approved estimate</div>' +
        '<div data-attachsub class="fe-sws"></div></div>' + switchHtml(true);
      card.parentElement.insertBefore(row, card);
      attachRows.push({ id: id, row: row, card: card });
    });
    paintAttach();
  })();
  function paintAttach() {
    var j = (typeof JOBS !== 'undefined' && JOBS[jobIdx]) || {};
    // QA 16.11: the option billed on an earlier invoice is not offered again on the next one
    var elsewhere = !!(j.sold && j.sold.invoiced && !(invFrozen && invFrozen.no === j.sold.invoiced));
    var has = state.est === 'approved' && j.sold && !elsewhere;
    attachRows.forEach(function (A) {
      toggleDisplay(A.row, !elsewhere);
      var track = $('[data-swtrack]', A.row), knob = $('[data-swknob]', A.row);
      var on = has && invAttachEst;
      A.row.style.opacity = (has && state.inv !== 'sent') ? '' : '.55';
      track.style.background = on ? '#4A6FA5' : '#DDE3EE';
      knob.style.left = on ? '15px' : '3px';
      var other = has && frozenOption() && frozenOption() !== j.sold.option;
      $('[data-attachsub]', A.row).textContent = has
        ? (other ? frozenOption() + ' is on this invoice · ' + j.sold.option + ' signed since' : j.sold.option + ' · ' + fmt(j.sold.total) + (estSignedAt ? ' · signed ' + estSignedAt : ''))
        : 'No approved estimate on this job yet';
      // which option and when is on the "Approved estimate" row right under it
      $('[data-attachsub]', A.row).hidden = !!(has && !other);
      toggleDisplay(A.card, !!on);
    });
    paintApprovedCard();
  }
  ACT.attachEst = function () {
    var j = JOBS[jobIdx] || {};
    if (state.inv === 'sent') { toast('The invoice has been sent — void it to change what it carries', 'lock'); return; }
    if (!(state.est === 'approved' && j.sold)) { toast('Nothing approved on this job yet', 'info'); return; }
    invAttachEst = !invAttachEst; remember('invAttachEst', invAttachEst);
    paintAttach();
    paintInvLines();
    toast(invAttachEst ? 'Approved estimate attached to the invoice' : 'Estimate left off the invoice', 'attach_file');
  };
  /* the card the board drew says Option C, Oct 7 2025; it says what was signed */
  function paintApprovedCard() {
    var root = byId('fin-empty'); if (!root) return;
    var j = (typeof JOBS !== 'undefined' && JOBS[jobIdx]) || {};
    if (!j.sold) return;
    var head = sel(root, 'Approved estimate')[0];
    var card = head && head.parentElement && head.parentElement.parentElement; if (!card) return;
    var inner = $$('div', card).filter(function (e) { return /border:1.5px solid #16A34A/.test(e.getAttribute('style') || ''); })[0];
    if (!inner || inner.children.length < 3) return;
    var hdr = inner.children[0], list = inner.children[1], total = inner.children[2];
    var spans = $$('span', hdr);
    if (spans[1]) spans[1].textContent = j.sold.option;
    if (spans[2]) spans[2].textContent = estSignedAt ? estSignedAt.split(',').slice(0, 2).join(',') : '';
    var tpl = list.children[0];
    if (tpl) {
      var items = (j.items || []).filter(function (it) { return it.from === 'estimate'; });
      list.innerHTML = '';
      items.forEach(function (it) {
        var r = tpl.cloneNode(true);
        var q = $('span', r); if (q) q.textContent = String(it.qty || 1);
        [].slice.call(r.childNodes).forEach(function (n) { if (n.nodeType === 3 && norm(n.nodeValue)) n.nodeValue = it.name; });
        list.appendChild(r);
      });
    }
    total.textContent = fmt(j.sold.total) + (j.sold.discount ? ' · incl. −' + fmt(j.sold.discount) + ' discount' : '');
  }

  var invLines = null;
  (function () {
    var root = byId('inv-sent'); if (!root) return;
    var sendBtn = $('[data-sendbtn]', root) || $$('[data-go="ov-inv-share"]', root).filter(function (e) { return byIcon(e, 'send').length; })[0];
    if (!sendBtn) { MISS.push('inv-sent :: send button'); return; }
    var sc = sendBtn.parentElement;

    // the rows that led elsewhere are put away — the invoice is made now
    ['Additional items'].forEach(function (name) {
      var h = sel(root, name)[0]; var r = h && h.parentElement;
      if (r) toggleDisplay(r, false);
    });

    var items = document.createElement('div');
    // Figma 12.12 ("invoice"): "Items", a line per item with the quantity as a pill, Subtotal and Tax, Total
    items.className = 'fe-card fe-items';
    items.innerHTML =
      '<div class="fe-h">Items</div>' +
      '<div data-invlines></div>' +
      '<div class="fe-linetotal"><span>Total</span><span data-invtotal></span></div>' +
      '<div data-go="add-catalog" data-tap="1" style="height:44px;display:flex;align-items:center;justify-content:center;gap:7px;' +
      'margin-top:12px;background:#fff;border:1px solid #C8D5E8;color:#4A6FA5;border-radius:10px;font:600 14px/1 Geist">' +
      '<span class="mi" style="font-size:19px">add</span>Add items</div>';
    sc.insertBefore(items, sendBtn);
    // the estimate switch and its card read before the items they explain
    attachRows.filter(function (A) { return A.id === 'inv-sent'; }).forEach(function (A) {
      sc.insertBefore(A.row, items);
      sc.insertBefore(A.card, items);
    });

    // who it is for: the same card the receipt carries
    var paid = byId('inv-paid');
    var ph = paid && $$('span', paid).filter(function (e) { return !e.children.length && /^invoice details$/i.test(norm(e.textContent)); })[0];
    var pcard = ph;
    while (pcard && !/border-radius:12px/.test(pcard.getAttribute('style') || '')) pcard = pcard.parentElement;
    var details = pcard ? pcard.cloneNode(true) : null;
    if (details) sc.insertBefore(details, sendBtn);

    // and the step after it
    /* Figma 12.12 ("invoice"): the two actions are held at the bottom —
       Take payment as a text button on the left, Send invoice filled on the
       right. Once it is sent, Take payment is the one filled button. */
    var take = document.createElement('div');
    take.dataset.go = 'pay-step'; take.dataset.tap = '1'; take.dataset.takebtn = '1';
    take.textContent = 'Take payment';
    var ifoot = document.createElement('div');
    ifoot.className = 'fg-sheetfoot fj-foot2 fe-foot fe-invfoot';
    sc.parentElement.insertBefore(ifoot, sc.nextSibling);
    ifoot.appendChild(take);
    sendBtn.removeAttribute('style'); sendBtn.className = 'fg-primary';
    ifoot.appendChild(sendBtn);
    invLines = { lines: $('[data-invlines]', items), total: $('[data-invtotal]', items), take: take, send: sendBtn,
      add: $('[data-go="add-catalog"]', items), change: details && $('[data-go="inv-details"]', details) };
  })();

  /* M7-1b / M7-3: "Not invoiced · 1 item · $215.00" under the invoice,
     with Create invoice for those lines only */
  var niBoxes = {};
  function paintNotInvoiced() {
    if (typeof JOBS === 'undefined') return;
    var j = JOBS[jobIdx] || {}, rows = notInvoiced(j);
    var tot = Math.round(rows.reduce(function (a, r) { return a + r.price; }, 0) * 100) / 100;
    ['inv-sent', 'inv-paid'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var box = niBoxes[id];
      if (!box) {
        // on the paid invoice the button is in the footer now: the box closes the page above it
        var anchor = id === 'inv-sent' ? (invLines && invLines.lines.parentElement)
          : $$('.sc', root).filter(function (e) { return /overflow-y/.test(e.getAttribute('style') || ''); })[0];
        if (!anchor || !anchor.parentElement) return;
        box = document.createElement('div');
        box.dataset.notinv = '1';
        box.setAttribute('style', 'background:#FEF8EC;border:1px solid #F3D9A4;border-radius:10px;padding:13px 12px');
        if (id === 'inv-sent') anchor.parentElement.insertBefore(box, anchor.nextSibling);
        else anchor.appendChild(box);
        niBoxes[id] = box;
      }
      toggleDisplay(box, rows.length > 0);
      var main = $('[data-reinvmain]', root);
      if (main) main.classList.toggle('fg-off', !rows.length);
      if (!rows.length) return;
      box.innerHTML = '<div style="display:flex;justify-content:space-between;gap:10px;font:600 14.5px/1.3 Geist;color:#8A6114">' +
        '<span>Not invoiced · ' + rows.length + (rows.length === 1 ? ' item' : ' items') + '</span><span>' + fmt(tot) + '</span></div>' +
        '<div data-nilines style="font:400 12.5px/1.45 Geist;color:#8A6114;margin-top:5px"></div>' +
        '<div data-act="reinvoice" data-tap="1" style="height:44px;display:flex;align-items:center;justify-content:center;gap:7px;margin-top:10px;background:#fff;border:1px solid #E8C77E;border-radius:10px;color:#8A6114;font:600 14px/1 Geist">' +
        '<span class="mi" style="font-size:18px">note_add</span>Create invoice for these</div>';
      $('[data-nilines]', box).textContent = rows.map(function (r) { return r.name; }).join(' · ') + ' — not on ' + invNo() + ', which stays as it is.';
    });
    var list = (j.invList || []);
    ['inv-sent', 'inv-paid'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var el = $('[data-earlier]', root);
      if (!el) {
        // the number is a div on the invoice card (QA 16.11: the span-only lookup never found it)
        var head = $$('span,div', root).filter(function (e) { return !e.children.length && /^\d{4,6}-I(\d{2}|XX)/.test(norm(e.textContent)); })[0];
        var card = head; while (card && !/border-radius:12px/.test(card.getAttribute('style') || '')) card = card.parentElement;
        if (!card || !card.parentElement) return;
        el = document.createElement('div'); el.dataset.earlier = '1';
        el.setAttribute('style', 'font:400 12.5px/1.45 Geist;color:#546478;background:#F3F6FA;border-radius:10px;padding:9px 12px;margin:0 0 10px');
        card.parentElement.insertBefore(el, card);
      }
      toggleDisplay(el, list.length > 0);
      el.textContent = list.length ? 'Other invoices on this job: ' + list.map(function (x) {
        var due = Math.max(0, x.total - (x.paid || 0));
        return x.no + ' · ' + fmt(x.total) + ' · ' + (x.status === 'Paid' ? 'Paid' : due < x.total ? 'Partially paid, ' + fmt(due) + ' due' : 'Unpaid');
      }).join(' · ') : '';
    });
  }
  function frozenOption() {
    var r = invFrozen && state.inv !== 'none' ? invFrozen.rows.filter(function (x) { return x.est && !x.disc; })[0] : null;
    if (!r) return null;
    var m = r.name.match(/\((Option [^)]+)\)/);       // a line of the option: "AC Tune-Up (Option A)"
    return m ? m[1] : r.name.split(' — ')[0];
  }
  /* QA 16.11 (R-008.1): the totals the customer is billed — Subtotal before
     tax, the discount, the tax, the total — not a tax hidden in a line */
  /* Figma 12.12 ("invoice", "paid", "invoice preview"): a line is the
     quantity as a small pill, the name, and the sum on the right. */
  function feLine(name, price, lead) {
    var d = document.createElement('div');
    d.className = 'fe-line';
    var m = /^(\d+) × (.*)$/.exec(name);
    d.innerHTML = (lead || '') + '<span class="fe-ln">' + (m ? '<i class="fe-qty"></i>' : '') + '<span></span></span><b></b>';
    if (m) $('.fe-qty', d).textContent = m[1] + 'x';
    $('.fe-ln > span', d).textContent = m ? m[2] : name;
    $('b', d).textContent = price;
    return d;
  }
  function feRowLine(r, lead) {
    var d = feLine(r.name, r.price < 0 ? '−' + fmt(-r.price) : fmt(r.price), lead);
    if (r.disc) $('b', d).style.color = '#16A34A';
    return d;
  }
  function invSummary(box, rows) {
    var sub = 0, disc = 0, tax = 0;
    rows.forEach(function (r) { if (r.disc) disc += r.price; else { sub += r.price - (r.tax || 0); tax += r.tax || 0; } });
    var d = document.createElement('div');
    d.dataset.invsum = '1';
    d.className = 'fe-sub';
    [['Subtotal', sub], disc ? ['Discount', disc] : null, ['Tax', tax]].filter(Boolean).forEach(function (x) {
      var r = document.createElement('div');
      r.innerHTML = '<span></span><span style="white-space:nowrap"></span>';
      r.children[0].textContent = x[0];
      r.children[1].textContent = x[1] < 0 ? '−' + fmt(-x[1]) : fmt(x[1]);
      if (x[1] < 0) r.children[1].style.color = '#16A34A';
      d.appendChild(r);
    });
    box.appendChild(d);
  }
  // a paid invoice still shows what it billed
  function paintPaidLines(rows) {
    var root = byId('inv-paid'); if (!root) return;
    var sc = $$('.sc', root).filter(function (e) { return /overflow-y/.test(e.getAttribute('style') || ''); })[0]; if (!sc) return;
    var box = $('[data-paidlines]', sc);
    if (!box) {
      box = document.createElement('div'); box.dataset.paidlines = '1';
      box.className = 'fe-card fe-items';
      sc.insertBefore(box, sc.children[1] || null);
    }
    box.innerHTML = '<div class="fe-h">Items</div>';
    rows.forEach(function (r) { box.appendChild(feRowLine(r)); });
    invSummary(box, rows);
    var t = document.createElement('div');
    t.className = 'fe-linetotal';
    t.innerHTML = '<span>Total</span><span></span>';
    t.children[1].textContent = fmt(rows.reduce(function (a, r) { return a + r.price; }, 0));
    box.appendChild(t);
    toggleDisplay(box, rows.length > 0);
  }
  function paintInvLines() {
    if (!invLines) return;
    var j = JOBS[jobIdx] || {};
    // the signed option at list price, its discount as a line of its own,
    // then whatever was added on site — the same lines the job adds up
    var issued = state.inv !== 'none' && invFrozen;
    var rows = issued ? invFrozen.rows : invoiceRows(j);
    invLines.lines.innerHTML = '';
    if (state.est === 'approved' && j.sold && (issued ? invFrozen.rows.some(function (r) { return r.est; }) : !j.sold.invoiced) && invAttachEst) {
      var a = document.createElement('div');
      a.className = 'fe-attached';
      a.innerHTML = '<span class="mi">attach_file</span><span></span>';
      a.children[1].textContent = 'Approved estimate attached — ' + (frozenOption() || j.sold.option);
      invLines.lines.appendChild(a);
    }
    rows.forEach(function (r) { invLines.lines.appendChild(feRowLine(r)); });
    invLines.total.textContent = fmt(invoiceTotal());
    invSummary(invLines.lines, rows);
    paintPaidLines(rows);
    paintNotInvoiced();

    // created: send first, payment offered; sent: payment is the step —
    // and what went out is what went out: nothing is added or changed on a
    // sent invoice, it is voided and made again
    var sent = state.inv === 'sent';
    toggleDisplay(invLines.send, !sent);
    // M7-2: nothing is added to an issued invoice — new work goes on the job
    if (invLines.add) toggleDisplay(invLines.add, false);
    // OD-15: the technician never changes who the invoice is made out to
    if (invLines.change) toggleDisplay(invLines.change, false);
    invLines.take.className = sent ? 'fg-primary' : 'fg-textbtn2';
  }

  /* =========================================================
     Comfort Analysis — items 8 to 19.

     The overview promised them ("8–19", two needing attention) and the
     row led to Household instead. Two of them — Wi-Fi Capability and
     Filter size 1 — had been drawn at the bottom of the Household screen;
     the rest were not drawn at all. They are built here in the Household
     screen's own idiom — numbered card, a Good / Attention / Immediate
     row, a slot camera where the item has a photo, a picker where it has a
     value — and the two drawn ones move in among them.

     Every picker on the Report Card is a real list. Household's five were
     boxes with a chevron and nothing behind them.
     ========================================================= */
  var rcValues = recall('rcValues', {});
  var CARD_ST = 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:13px 14px';
  var RATE_OFF_ST = 'flex:1;height:44px;display:flex;align-items:center;justify-content:center;border-radius:8px;background:#fff;border:1px solid #DDE3EE;color:#546478;font:500 13px/1 Geist';
  var PICK_ST = 'display:flex;align-items:center;justify-content:space-between;height:48px;padding:0 13px;background:#F8FAFD;border:1px solid #DDE3EE;border-radius:9px';

  function rcTitle(n, name, chips) {
    return '<div style="display:flex;gap:9px;align-items:center"><span style="font:600 12px/1 Geist;color:#8A97A8;min-width:16px">' + n +
      '</span><span style="flex:1;font:500 15px/1.3 Geist">' + name + '</span>' +
      (chips || []).map(function (c) {
        return '<span style="font:600 11px/1 Geist;color:#4A6FA5;background:#EBF0F8;border-radius:4px;padding:4px 6px">' + c + '</span>';
      }).join('') + '</div>';
  }
  function rcRating(withCam) {
    return '<div style="display:flex;gap:6px;margin-top:11px">' +
      // M5-3 (#69): named as the legend names them, for TalkBack too
      RATING.map(function (l) { return '<div aria-label="' + ({ Attention: 'Needs Attention', Immediate: 'Needs Immediate Action' }[l] || l) +
        '" style="' + RATE_OFF_ST + '">' + l + '</div>'; }).join('') +
      (withCam ? '<div style="width:44px;height:44px;display:flex;align-items:center;justify-content:center;background:#fff;border:1px dashed #C8D5E8;color:#4A6FA5;border-radius:8px">' +
        '<span class="mi" data-tap="1" data-go="ov-media-source" style="font-size:19px">photo_camera</span></div>' : '') + '</div>';
  }
  function rcPickBox(key, placeholder, extra) {
    return '<div data-rcpick="' + key + '" data-tap="1" style="' + PICK_ST + ';margin-top:10px' + (extra || '') + '">' +
      '<span data-rcval style="font:400 15px/1 Geist;color:#A9B4C2">' + placeholder + '</span>' +
      '<span class="mi" style="font-size:20px;color:#546478">expand_more</span></div>';
  }
  function rcSizeRow(n) {
    // Figma 12.12 (6352:102256): three selects in a row, the name of each inside it
    return '<div style="display:flex;gap:7px;margin-top:11px">' + ['W', 'H', 'Qty'].map(function (p) {
      return '<div style="flex:1;min-width:0" data-dim="' + p + '">' +
        rcPickBox('size' + n + ':' + p, { W: 'width', H: 'height', Qty: 'q-ty' }[p], ';height:46px;margin-top:0;padding:0 10px') + '</div>';
    }).join('') + '</div>';
  }
  var RC_OPTIONS = {
    'The thermostat setting': ['68F', '70F', '72F', '74F', '76F', '78F'],
    'The average electric bill': ['$150', '$200', '$250', '$325', '$400', '$500+'],
    'The house sq ft.': ['1200', '1500', '1800', '2100', '2400', '2800', '3200+'],
    'A room difficult to cool?': ['None', 'Bedroom 1', 'Bedroom 2', 'Living room', 'Kitchen', 'Office'],
    'Health Concerns': ['None', 'Allergies', 'Asthma', 'Dust sensitivity', 'Humidity / mould', 'Odours'],
    'filterType': ['Pleated 1"', 'Pleated 4" media', 'Fiberglass', 'Washable', 'HEPA', 'Electrostatic'],
    'filterLoc': ['Return grille', 'Air handler', 'Both', 'Not found'],
    'uvLoc': ['None installed', 'At the coil', 'In the return', 'In the supply'],
    'W': ['14', '16', '18', '20', '24', '25'], 'H': ['14', '20', '24', '25', '30'], 'Qty': ['1', '2', '3', '4']
  };

  /* a box becomes a picker: the list drops under it, the pick is kept */
  function rcPicker(box, key, options) {
    var val = $('[data-rcval]', box);
    var drop = dropdown(box); if (!drop) return;
    drop.panel.dataset.maxh = '280px';
    options.forEach(function (o, i) { drop.panel.appendChild(pickRow(i, i === 0, o, '', 'rco')); });
    function paint() {
      var v = rcValues[key];
      box.dataset.has = v !== undefined ? '1' : '0';
      if (val) {
        if (v !== undefined) { val.textContent = options[v]; val.style.color = '#1A2332'; val.style.fontWeight = '600'; }
        paintTicks(drop.panel, 'rco', v === undefined ? -1 : v);
      }
    }
    box.addEventListener('click', function (ev) {
      if (ev.target.closest('[data-rco]')) return;
      ev.stopPropagation();
      drop.toggle();
    }, true);
    drop.panel.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-rco]'); if (!r) return;
      ev.stopPropagation();
      var was = rcValues[key];
      if (was === +r.dataset.rco) { drop.close(); return; }
      rcValues[key] = +r.dataset.rco; remember('rcValues', rcValues);
      paint();
      drop.close();
      rcLogChange(box, was === undefined ? '' : options[was], options[rcValues[key]]);
      paintRcBadges();
      showSaveBar('rc-section');
    }, true);
    paint();
  }

  (function () {
    var household = byId('rc-section'), hsc = household && $('.sc', household);
    if (!hsc) return;

    // Household's five value boxes were drawings; the Comfort items come out
    $$('div[style*="border-radius:12px"]', hsc).forEach(function (card) {
      var num = $('span', card), name = card.querySelector('span[style*="flex:1"]');
      var box = byIcon(card, 'expand_more')[0]; box = box && box.parentElement;
      if (!box || !name) return;
      var opts = RC_OPTIONS[norm(name.textContent)]; if (!opts) return;
      var v = $('span', box); if (v) v.dataset.rcval = '1';
      var was = v ? norm(v.textContent) : '';
      var key = 'hh:' + (num ? norm(num.textContent) : norm(name.textContent));
      if (rcValues[key] === undefined && opts.indexOf(was) > -1) rcValues[key] = opts.indexOf(was);
      box.dataset.tap = '1';
      rcPicker(box, key, opts);
    });

    var holder = document.createElement('div');
    holder.id = 'rc-comfort';
    holder.hidden = true;
    var sc = document.createElement('div');
    sc.className = 'sc';
    sc.setAttribute('style', 'flex:1;overflow-y:auto;padding:14px 16px 16px;display:flex;flex-direction:column;gap:10px');
    holder.appendChild(sc);
    viewport.appendChild(holder);

    function card(html) { var d = document.createElement('div'); d.setAttribute('style', CARD_ST); d.innerHTML = html; return d; }
    function label(text) {
      var d = document.createElement('div');
      d.setAttribute('style', 'font:600 12px/1 Geist;letter-spacing:.07em;color:#8A97A8;text-transform:uppercase;margin:4px 0 0');
      d.textContent = text; return d;
    }
    // the two cards the board drew at the bottom of Household
    function drawn(n) {
      return $$('div[style*="border-radius:12px"]', hsc).filter(function (c) {
        var s0 = $('span', c); return s0 && norm(s0.textContent) === String(n);
      })[0];
    }
    var lbl = $$('div', hsc).filter(function (e) { return !e.children.length && /^Comfort Analysis/.test(norm(e.textContent)); })[0];
    if (lbl) lbl.remove();
    var c8 = drawn(8), c12 = drawn(12);
    if (c12) { c12.remove(); c12 = null; }   // built below, the same as 13

    sc.appendChild(label('Thermostat'));
    sc.appendChild(c8 || card(rcTitle(8, 'Wi-Fi Capability', ['P1']) + rcRating(true)));
    sc.appendChild(card(rcTitle(9, 'Overall Condition') + rcRating(false)));
    sc.appendChild(label('Indoor Air Quality'));
    sc.appendChild(card(rcTitle(10, 'Filter Type') + rcPickBox('filterType', 'Pick filter type')));
    sc.appendChild(card(rcTitle(11, 'Filter Location', ['P2']) +
      '<div style="display:flex;gap:7px;align-items:flex-end"><div style="flex:1;min-width:0">' + rcPickBox('filterLoc', 'Pick location') + '</div>' +
      '<div style="width:48px;height:48px;display:flex;align-items:center;justify-content:center;background:#fff;border:1px dashed #C8D5E8;color:#4A6FA5;border-radius:9px">' +
      '<span class="mi" data-tap="1" data-go="ov-media-source" style="font-size:19px">photo_camera</span></div></div>'));
    sc.appendChild(c12 || card(rcTitle(12, 'Filter Size 1') + rcSizeRow(1)));
    sc.appendChild(card(rcTitle(13, 'Filter Size 2') + rcSizeRow(2)));
    sc.appendChild(card(rcTitle(14, 'Filter Condition') + rcRating(false)));
    sc.appendChild(card(rcTitle(15, 'Ductwork Condition', ['P3']) + rcRating(true)));
    sc.appendChild(card(rcTitle(16, 'Ductwork Cleanliness') + rcRating(false)));
    // M5-12 (#70): "Attic Insulation [P4]" with an R-value input; "[R38?]" leaves the label
    sc.appendChild(card(rcTitle(17, 'Attic Insulation', ['P4']) +
      '<input class="fj-inp" data-rcnum="17:R-value" inputmode="decimal" placeholder="R-value">' +
      '<div class="fr-help">R-38 recommended</div>' + rcRating(true)));
    sc.appendChild(card(rcTitle(18, 'UV Location') + rcPickBox('uvLoc', 'Pick location') + rcRating(false)));
    sc.appendChild(card(rcTitle(19, 'UV Bulb') + rcRating(false)));

    // the pickers
    $$('[data-rcpick]', sc).forEach(function (box) {
      var key = box.dataset.rcpick;
      var opts = RC_OPTIONS[key] || RC_OPTIONS[key.split(':')[1]];
      if (opts) rcPicker(box, 'cf:' + key, opts);
    });
    // the ratings — wired now, while the rows are still under this root
    ratingRows('rc-comfort');
    paintRcBadges();
  })();

  /* =========================================================
     A job from History is finished. Its screens open to be read — the
     notes, the Report Card, the estimate, the invoice — and nothing on them
     takes an edit; a bar at the top says so and offers the one way to
     change it, Set back to active. Leaving its screens puts the technician's
     real current job back where it was.
     ========================================================= */
  var viewPast = null;        // { idx } — the real current job while a finished one is open
  function isJobScreen(id) {
    return /^(job-|rc-|est-|fin-|inv-|add-|pay-|closeout|photos$|photo-detail|image-desc|cust-jobs|files)/.test(id || '');
  }
  var viewBar = document.createElement('div');
  viewBar.setAttribute('style', 'display:flex;align-items:center;gap:10px;padding:9px 14px;background:#546478;color:#fff;flex:none');
  viewBar.innerHTML = '<span class="mi" style="font-size:18px">lock</span>' +
    '<span style="flex:1;font:500 13px/1.25 Geist">Completed job · read only</span>' +
    '<span data-act="reopenRequest" data-tap="1" style="font:600 12.5px/1 Geist;padding:7px 10px;border-radius:7px;background:rgba(255,255,255,.16)">Ask manager to reopen</span>';
  phone.insertBefore(viewBar, viewport);
  toggleDisplay(viewBar, false);
  function paintView() {
    toggleDisplay(viewBar, !!viewPast);
    // the controls that would change the job look locked, not just refuse
    if (viewPast) phone.dataset.readonly = '1'; else delete phone.dataset.readonly;
    if (typeof paintStartButtons === 'function') paintStartButtons();
    var so0 = viewPast && !viewPast.visit && (JOBS[jobIdx] || {}).signoff;
    var back = $('[data-act="reopenRequest"]', viewBar);
    // asked once is asked: no second request while one waits (M8-7); none on Awaiting sign-off (M8-4)
    var pastVisit = !!(viewPast && !viewPast.visit && JOBS[jobIdx] && !JOBS[jobIdx].done);
    var cj = JOBS[jobIdx] || {};
    if (pastVisit) cj = { reopenReq: histReqs[histReqKey()] || null, completedAt: '' };
    if (back) toggleDisplay(back, !!viewPast && !viewPast.visit && !cj.reopenReq && !(so0 && so0.state === 'awaiting' && !pastVisit));
    var label = viewBar.children[1];
    var so = viewPast && !viewPast.visit && !pastVisit && (JOBS[jobIdx] || {}).signoff;
    // M4-16 (#56): his own completed job says when — "Completed Oct 29, 2026, 4:32 PM · read-only"
    // Figma 12.12 ("job details", past visit): a light strip with an info icon, and a header with only the way back
    viewBar.classList.toggle('fj-pastbar', !!(viewPast && viewPast.visit));
    viewBar.children[0].textContent = viewPast && viewPast.visit ? 'info' : 'lock';
    if (label) label.textContent = viewPast && viewPast.visit ? 'Past visit - read only'
      : cj.reopenReq ? 'Reopen requested · ' + cj.reopenReq.at + ' · waiting'
      : so && so.state === 'signed' ? 'Completed · signed off on the device'
      : so && so.state === 'sent' ? 'Completed ' + (cj.completedAt || so.at) + ' · sign-off link sent to ' + custEmail(cj)
      : cj.reopenReq ? 'Reopen requested · ' + cj.reopenReq.at + ' · waiting'
      : 'Completed ' + (cj.completedAt || (viewPast && viewPast.card && viewPast.card.when) || 'Oct 29, 2026, 4:32 PM') + ' · read-only';
    /* M4-14 (#57): another technician's past visit shows General, its Job
       and Field notes, photos and files — no Report Card, Estimate,
       Finance, Internal notes or expenses */
    var other = !!(viewPast && viewPast.visit);
    $$('[data-act="jobRC"],[data-act="jobEst"],[data-act="jobFin"]').forEach(function (t) { toggleDisplay(t, !other); });
    $$('#job-notes div').forEach(function (d) {
      if (!d.children.length && /^Internal \d/.test(norm(d.textContent)) && d.dataset.tap) toggleDisplay(d, !other);
    });
    // a past visit has no Internal notes: if that was the open kind, it opens on Job
    if (other && typeof tabNoteKind !== 'undefined' && tabNoteKind === 'private') {
      tabNoteKind = 'detailed';
      if (typeof noteSegPick === 'function') noteSegPick(0);
      if (typeof paintNotes === 'function') paintNotes();
    }
    if (typeof expRefs !== 'undefined' && expRefs) toggleDisplay(expRefs.card, !other);
    jobHeaderBtns.forEach(function (b) { toggleDisplay(b, !viewPast); });
    $$('.fj-head [data-act="callDispatch"],.fj-head [data-go="ov-job-actions"]').forEach(function (b) { toggleDisplay(b, !other); });
  }
  function leaveView() {
    if (!viewPast) return;
    jobIdx = viewPast.idx;
    viewPast = null;
    loadJob();
    paintJob();
    paintCard();
    paintPayScreens();
    paintView();
  }
  // the sheet's Job details row opens the job it names
  (function () {
    var row = $('#ov-histjob [data-go="job-general"]');
    if (row) { row.removeAttribute('data-go'); row.dataset.act = 'histDetails'; }
    /* Marek, Oct 12: a completed job is reopened only by an authorised
       manager or team leader, who puts it back to in progress; the
       technician asks. */
    var re = $('#ov-histjob [data-act="histReopen"]');
    if (re) {
      re.dataset.act = 'reopenRequest';
      var t = $$('span', re).filter(function (e) { return /Set back to active/.test(e.textContent); })[0];
      if (t) {
        [].slice.call(t.childNodes).forEach(function (n) { if (n.nodeType === 3) n.nodeValue = 'Ask manager to reopen'; });
        var sub2 = $('span', t); if (sub2) sub2.textContent = 'Only a manager, team leader or admin can put a completed job back to in progress';
      }
    }
  })();
  ACT.reopenRequest = function () {
    var who0 = histJob || (JOBS[jobIdx] || {}).name || 'this job';
    closeOverlays(true);
    // M8-7 (#55): the manager is told why first
    reasonSheet(who0, function (why) { ACT.reopenRequestSend(who0, why); });
  };
  function histReqKey() { return histJob + '|' + histWhen; }
  ACT.reopenRequestSend = function (who, why) {
    var rj = null;
    if (histDoneIdx !== '' && JOBS[+histDoneIdx] && JOBS[+histDoneIdx].done) rj = JOBS[+histDoneIdx];
    else if (viewPast && !viewPast.visit && JOBS[jobIdx] && JOBS[jobIdx].done) rj = JOBS[jobIdx];
    if (rj) { rj.reopenReq = { at: stamp(), why: why }; saveJobs(); }
    else { histReqs[histReqKey()] = { at: stamp(), why: why }; remember('histReqs', histReqs); }
    paintView();
    queued('Reopen request');
    toast(net.online ? 'Reopen request for ' + who + ' sent to your manager' : 'Reopen request will go to your manager with signal', 'outgoing_mail');
    if (!net.online) return;
    /* The demo plays the manager: the job comes back to Home as
       "Reopened · Start", In Progress with no clock running (M3-1, M8-8). */
    if (!rj) return;                     // a past visit: the office answers on the board
    setTimeout(function () {
      var j = rj;
      if (!j || !j.done) return;
      j.done = false; j.reopened = true; j.reopenReq = null;
      j.reopenReason = 'Callback';
      saveJobs();
      paintJob();
      toast(jobNo(j) + ' was reopened by Helen Smith · ' + j.reopenReason, 'lock_open');
    }, 4000);
  };

  /* M8-8b (call 17.11): the manager reopens with a reason — Incorrect entry,
     Scope changed, Callback, Payment issue, or Other with a note — and the
     job's card says which, so the technician knows why it is back. */
  var REOPEN_REASONS = ['Incorrect entry', 'Scope changed', 'Callback', 'Payment issue'];
  function reopenTag(j) {
    if (!j || !j.reopened) return '';
    return 'Reopened' + (j.reopenReason ? ' · ' + j.reopenReason : '') + ' · Start';
  }
  // demo: the office reopens the last completed job with each reason in turn
  var demoReopenAt = 0;
  ACT.demoReopen = function () {
    var j = null;
    for (var i = JOBS.length - 1; i >= 0; i--) if (JOBS[i].done) { j = JOBS[i]; break; }
    if (!j) { toast('No completed job to reopen — complete one first', 'info'); return; }
    var list = REOPEN_REASONS.concat(['Other: price agreed by phone']);
    j.done = false; j.reopened = true; j.reopenReq = null;
    j.reopenReason = list[demoReopenAt++ % list.length];
    saveJobs(); paintJob();
    if (typeof paintCard === 'function') paintCard();
    toast(jobNo(j) + ' was reopened by Helen Smith · ' + j.reopenReason, 'lock_open');
  };
  var VIEW_ACTS = { rcBack: 1, jobGeneral: 1, jobNotes: 1, jobRC: 1, jobEst: 1, jobFin: 1, histReopen: 1, reopenRequest: 1, histDetails: 1, openApproved: 1 };
  var VIEW_GO = { BACK: 1, 'ov-note-detailed': 1, 'ov-note-tech': 1, 'ov-note-private': 1, photos: 1, 'photo-detail': 1,
    'est-preview': 1, 'est-approved': 1, 'job-general': 1, 'job-notes': 1, 'rc-overview': 1, 'rc-card': 1, 'rc-changes': 1, 'cust-jobs': 1, files: 1 };
  function viewGuard(ev) {
    if (!viewPast) return;
    var scr = ev.target.closest('.screen,.overlay');
    if (!scr || !isJobScreen(scr.id)) return;
    // calling the contact and opening the address change nothing on the job (#31, #38)
    if (ev.target.closest('a[data-tel],[data-maps]')) return;
    // opening a file is reading it (M4-14); deleting is not
    if (ev.target.closest('[data-fileopen]') && !ev.target.closest('[data-fdel]')) return;
    var hit = ev.target.closest('[data-act],[data-go],[data-back],[data-tap],input,textarea');
    if (!hit) return;
    if (hit.dataset.back !== undefined) return;
    if (hit.dataset.seg && scr.id === 'job-notes') return;      // Job / Field on a past visit: switching is reading
    if (hit.dataset.mfilter) return;                            // so is the Media filter
    if (hit.dataset.act && VIEW_ACTS[hit.dataset.act]) return;
    if (!viewPast.visit && (/^(payApps|payDone|payInline|payLink|payOffline|stripePay|openPaySign)$/.test(hit.dataset.act || '') ||
      /^(pay-|ov-pay)/.test(hit.dataset.go || '') || /^(pay-|ov-pay)/.test(scr.id))) return;
    if (hit.dataset.go && VIEW_GO[hit.dataset.go]) return;
    // a section head that only folds open is reading, not editing
    if (!hit.dataset.act && !hit.dataset.go && hit.tagName !== 'INPUT' && hit.tagName !== 'TEXTAREA' &&
      byIcon(hit, 'expand_more').concat(byIcon(hit, 'expand_less'), byIcon(hit, 'chevron_right')).length) return;
    ev.stopPropagation();
    ev.preventDefault();
    if (ev.type === 'click') toast(viewPast.visit ? 'Past visit — read only' : 'Completed job — read only. Ask your manager to reopen it', 'lock');
  }
  document.addEventListener('click', viewGuard, true);
  document.addEventListener('mousedown', viewGuard, true);
  document.addEventListener('touchstart', function (ev) {
    if (!viewPast) return;
    var scr = ev.target.closest('.screen,.overlay');
    if (scr && isJobScreen(scr.id) && ev.target.closest('input,textarea')) ev.preventDefault();
  }, { capture: true, passive: false });

  /* =========================================================
     One sheet for the questions the app has to ask before it acts: a
     title, a line of why, one green or red button, sometimes a second way.
     ========================================================= */
  var confirmCb = { ok: null, alt: null };
  var confirmEl = document.createElement('div');
  confirmEl.className = 'overlay';
  confirmEl.id = 'ov-confirm';
  confirmEl.innerHTML =
    '<div style="position:absolute;inset:0;background:rgba(28,43,58,.40)" data-back></div>' +
    '<div style="position:absolute;left:0;right:0;bottom:0;background:#fff;border-radius:22px 22px 0 0;box-shadow:0 -8px 30px rgba(26,35,50,.22);padding:0 16px 18px">' +
    '<div style="display:flex;justify-content:center;padding:10px 0 4px"><div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div></div>' +
    '<div data-cficon class="fg-picon" style="display:none"><span class="mi"></span></div>' +
    '<div data-cftitle style="font:600 18px/1.25 Geist;padding:8px 0 8px"></div>' +
    '<div data-cftext style="font:400 14.5px/1.5 Geist;color:#546478;text-wrap:pretty;padding-bottom:16px"></div>' +
    '<div data-cfextra></div>' +
    '<div data-act="confirmOk" data-tap="1" style="height:52px;display:flex;align-items:center;justify-content:center;border-radius:11px;font:600 16px/1 Geist;color:#fff;background:#16A34A"></div>' +
    '<div data-act="confirmAlt" data-tap="1" style="height:48px;display:flex;align-items:center;justify-content:center;border-radius:11px;font:600 15px/1 Geist;color:#4A6FA5;background:#fff;border:1px solid #C8D5E8;margin-top:10px"></div>' +
    '<div data-back data-tap="1" style="height:44px;display:flex;align-items:center;justify-content:center;font:500 14.5px/1 Geist;color:#546478;margin-top:4px">Cancel</div></div>';
  ovLayer.appendChild(confirmEl);
  INFO['ov-confirm'] = { id: 'ov-confirm', title: 'Confirm', section: 'app', tabs: false, overlay: true };
  function confirmSheet(o) {
    $('[data-cftitle]', confirmEl).textContent = o.title || '';
    $('[data-cftext]', confirmEl).textContent = o.text || '';
    var ok = $('[data-act="confirmOk"]', confirmEl), alt = $('[data-act="confirmAlt"]', confirmEl);
    ok.textContent = o.ok || 'OK';
    // a sheet that only waits (Getting your location…) has just its Cancel
    toggleDisplay(ok, o.ok !== null);
    ok.style.background = o.danger ? '#DC2626' : o.primary ? '#4A6FA5' : o.neutral ? '#546478' : '#16A34A';
    toggleDisplay(alt, !!o.alt);
    alt.textContent = o.alt || '';
    // the design's sheets for permissions and location (Figma 12.12): an icon
    // square on top, everything centred, a blue button and a text button
    var ic = $('[data-cficon]', confirmEl);
    ic.style.display = o.icon ? 'flex' : 'none';
    $('.mi', ic).textContent = o.icon || '';
    confirmEl.classList.toggle('fg-centred', !!o.icon);
    alt.classList.toggle('fg-textbtn', !!o.altText);
    // Figma 12.12, the log-out sheets: Cancel and the action side by side, a
    // red-tinted icon for the refusal, a progress block under the text
    confirmEl.classList.toggle('fm-cf', !!o.fm);
    confirmEl.classList.toggle('fm-row', !!o.row);
    ic.classList.toggle('fm-bad', o.iconTone === 'bad');
    $('[data-cfextra]', confirmEl).innerHTML = o.extra || '';
    toggleDisplay($$('[data-back]', confirmEl)[1], o.cancel !== null);
    confirmCb = { ok: o.onOk || null, alt: o.onAlt || null, cancel: o.onCancel || null };
    go('ov-confirm', 'overlay');
  }
  // Cancel (or the dimmed backdrop) may have something to undo
  confirmEl.addEventListener('click', function (ev) {
    if (!ev.target.closest('[data-back]') || !confirmCb.cancel) return;
    var c = confirmCb.cancel; confirmCb.cancel = null; c();
  }, true);
  ACT.confirmOk = function () { var cb = confirmCb.ok; closeOverlays(true); confirmCb = {}; if (cb) cb(); };
  ACT.confirmAlt = function () { var cb = confirmCb.alt; closeOverlays(true); confirmCb = {}; if (cb) cb(); };

  /* M3-7: the driving distance reads with two decimals ("3.92 miles away",
     "11.40 miles away"), and without decimals from 100 miles. */
  function awayText(away) {
    var m = String(away || '').match(/([\d.]+)\s*miles?/);
    if (!m) return away || '';
    var n = parseFloat(m[1]);
    return (n >= 100 ? String(Math.round(n)) : n.toFixed(2)) + ' miles away';
  }
  /* M3-7: the address opens Google Maps with directions to it — the
     Google Maps app on the phone, maps.google.com without it; the app
     stays on the same screen. */
  function openMaps(addr) {
    if (!addr) return;
    window.open('https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(addr), '_blank', 'noopener');
  }
  function jobAwayMiles() {
    var m = String((JOBS[jobIdx] || {}).away || '').match(/([\d.]+)\s*miles?/);
    return m ? parseFloat(m[1]) : 0;
  }

  /* The draft's one button: Present to customer — or, with changes
     requested on an approved estimate, Resend for approval — and a strip
     saying why the draft is open again. */
  /* Marek, Oct 21: the presentation opens in landscape, with a button for
     portrait. A screen that is already wider than tall needs no turning. */
  var customerLandscape = true;
  function paintCustomerRotation() {
    var root = byId('est-customer'); if (!root) return;
    joinCustomerLinks();
    var vw = viewport.clientWidth, vh = viewport.clientHeight;
    var on = customerLandscape && curPage() === 'est-customer' && vh > vw;
    if (on) {
      root.style.width = vh + 'px'; root.style.height = vw + 'px';
      root.style.left = ((vw - vh) / 2) + 'px'; root.style.top = ((vh - vw) / 2) + 'px';
      root.style.transform = 'rotate(90deg)';
    } else {
      root.style.width = ''; root.style.height = ''; root.style.left = ''; root.style.top = ''; root.style.transform = '';
    }
    var ic = $('[data-act="rotateCustomer"]', root);
    if (ic) ic.textContent = on ? 'stay_current_portrait' : 'screen_rotation';
  }
  /* QA 16.11: turned sideways the phone is 390px tall, and three footer rows
     left the options almost no room — the two text links share one row */
  function joinCustomerLinks() {
    var root = byId('est-customer'); if (!root || $('[data-custlinks]', root)) return;
    var rq = sel(root, 'Request changes')[0], dc = sel(root, 'Decline all options')[0];
    rq = rq && rq.closest('#est-customer > div'); dc = dc && dc.closest('#est-customer > div');
    if (!rq || !dc || rq === dc) return;
    var row = document.createElement('div');
    row.dataset.custlinks = '1';
    row.setAttribute('style', 'display:flex;justify-content:center;gap:26px;padding:10px 16px 0;background:#fff;flex:none');
    rq.parentElement.insertBefore(row, rq);
    [rq, dc].forEach(function (e) { e.style.padding = '0'; e.style.background = 'none'; row.appendChild(e); });
  }
  (function () {
    var root = byId('est-customer'); if (!root) return;
    var head = root.children[0]; if (!head) return;
    var ic = document.createElement('span');
    ic.className = 'mi'; ic.dataset.act = 'rotateCustomer'; ic.dataset.tap = '1';
    ic.setAttribute('style', 'font-size:22px;color:#546478;padding:6px;margin:-6px');
    ic.textContent = 'screen_rotation';
    head.appendChild(ic);
  })();

  var changesStrip = null;
  /* OD-11 / R-007.5: presenting on the device is sending — the estimate
     goes to Sent with the device as its channel, and its validity runs
     from that moment. The draft's badge and the line beside it say so. */
  function markPresented() {
    estPresented = true;
    var j = JOBS[jobIdx];
    if (j) { j.sentAt = stamp(); j.sentVia = 'device'; saveJobs(); }
    queued('Estimate');
    paintEstStatus();
  }
  var estBadge = null, estBadgeLine = null, estBadgeStyle = '';
  var estUpdated = recall('estUpdated', {});      // QA 16.11 (R-007.4): by job, edited after Changes requested
  function markEstUpdated() {
    if (state.est !== 'changes') return;
    estUpdated[String(jobIdx)] = stamp(); remember('estUpdated', estUpdated);
    paintEstStatus();
  }
  function paintEstStatus() {
    var root = byId('est-draft'); if (!root) return;
    if (!estBadge) {
      estBadge = sel(root, 'DRAFT')[0];
      estBadgeLine = sel(root, 'Autosaved 2 min ago')[0];
      if (!estBadge || !estBadgeLine) { MISS.push('est-draft :: status badge'); return; }
      estBadgeStyle = estBadge.getAttribute('style') || '';
    }
    var j = JOBS[jobIdx] || {};
    // a resend after changes is a send of its own, so Sent wins
    var sent = !!j.sentAt;
    var changes = !sent && state.est === 'changes';
    var updated = changes && !!estUpdated[String(jobIdx)];
    var declined = state.est === 'declined';
    estBadge.textContent = declined ? 'DECLINED' : updated ? 'UPDATED' : changes ? 'CHANGES REQUESTED' : sent ? 'SENT' : 'DRAFT';
    estBadge.setAttribute('style', estBadgeStyle + (declined ? ';color:#DC2626;background:#FDECEC;border-color:#F5C2C2' : changes ? ';color:#8A6114;background:#FEF3E2;border-color:#F5D7A8'
      : sent ? ';color:#4A6FA5;background:#EBF0F8;border-color:#C8D5E8' : ''));
    var no = estNoOf(j);
    estBadgeLine.textContent = (no ? (j.estTmp ? no + ' · number after sync' : no) + ' · ' : '') +
      (declined ? 'Declined by the customer' + (j.estDeclined && j.estDeclined.reason ? ' — ' + j.estDeclined.reason : '') + ' · read-only'
      : sent ? 'Presented on this phone by Marek Stroz · ' + j.sentAt.split(', ').slice(-1)[0]
      : changes ? 'Revise and resend for approval' : 'Autosaved 2 min ago');
    // Figma 12.12 ("estimate"): the link is "Preview draft" while it is one (11.12 review, item 10)
    var pv = $('[data-estpv]', root);
    if (pv) pv.textContent = declined || sent ? 'Preview' : 'Preview draft';
    estBadge.dataset.st = declined ? 'bad' : changes ? 'warn' : sent ? 'sent' : 'draft';
  }

  function paintDraftAction() {
    var root = byId('est-draft'); if (!root) return;
    paintEstStatus();
    if (!optSendBtn) return;
    var changes = state.est === 'changes';
    var ic = $('.mi,.mif', optSendBtn);
    if (ic) ic.textContent = changes ? 'send' : 'present_to_all';
    [].slice.call(optSendBtn.childNodes).forEach(function (n) {
      if (n.nodeType === 3 && norm(n.nodeValue)) n.nodeValue = changes ? 'Resend for approval' : 'Present to customer';
    });
    if (!changesStrip) {
      var sc = $$('.sc', root)[1]; if (!sc) return;
      changesStrip = document.createElement('div');
      changesStrip.setAttribute('style', 'display:flex;align-items:center;gap:9px;padding:11px 13px;margin-bottom:11px;' +
        'background:#FEF3E2;border:1px solid #F5D7A8;border-radius:11px;font:500 13px/1.35 Geist;color:#8A6114');
      changesStrip.innerHTML = '<span class="mi" style="font-size:19px;color:#D97706">edit_note</span>' +
        '<span>Changes requested — the signed estimate stands until the customer approves the revised one.</span>';
      sc.insertBefore(changesStrip, sc.firstChild);
    }
    if (changes) {
      var j = JOBS[jobIdx] || {};
      changesStrip.children[1].textContent = j.sold
        ? 'Changes requested — the signed estimate stands until the customer approves the revised one.'
        : 'The customer asked for changes — revise the options and present again.';
    }
    toggleDisplay(changesStrip, changes);
    // M6-12 (#79): declined is read-only — nothing to present, nothing to edit
    var declined = state.est === 'declined';
    root.classList.toggle('est-declined', declined);
    toggleDisplay(optSendBtn, !declined);
    paintPaperBtn();
  }
  /* M6-16 (#81): a customer who signed the paper copy — shown once the
     estimate was sent or presented */
  var paperBtn = null;
  /* QA 16.11 (R-007.1): the draft footer had two "Add option" buttons, and once
     Sent "Present to customer" ran off the button — one Add option, one line each */
  function tidyEstFooter() {
    if (!optSendBtn) return;
    var frow = optSendBtn.parentElement; if (!frow) return;
    var adds = $$('[data-act="newOption"]', frow.parentElement).filter(function (e) { return !e.closest('.sc'); });
    adds.slice(1).forEach(function (e) { e.remove(); });
    optSendBtn.style.whiteSpace = 'nowrap'; optSendBtn.style.fontSize = '15px'; optSendBtn.style.minWidth = '0';
    if (adds[0]) { adds[0].style.whiteSpace = 'nowrap'; adds[0].style.minWidth = '0'; adds[0].style.flex = '1'; }
    optSendBtn.style.flex = '1.6';
  }
  /* 17.11: photos on the estimate. The technician shows the customer what he
     saw — the rusted coil, the cracked pan — next to the price. One set for
     the whole estimate, under the options: taken now, picked from the phone,
     or chosen from the photos already on the job. A new one is filed in the
     job's Photos too — under Before (M6-18: the office sees them there);
     taking one off the estimate leaves it there. No types and no "visible
     to the customer" on the estimate (Marek 17.11). Taken off only before
     the estimate goes out — or again once the customer asks for changes.
     The customer sees them on the presentation, the preview and the signed
     estimate; a changed set after Changes requested counts as an update. */
  var estPhotos = estPhotos || recall('estPhotos', []);
  var estPhotoMode = false;
  var estPicks = [];
  function newPhotoKey() { return 'n' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36); }
  function jobPhotoKeys() {
    var out = [];
    ['Before', 'After', 'Other'].forEach(function (k) { for (var i = 0; i < (mediaBlk[k] || 0); i++) out.push({ t: k, k: k + ':' + i }); });
    return out;
  }
  function estPhotoTile(ph, opts) {
    var t = document.createElement('div');
    t.dataset.estphoto = ph.k;
    t.setAttribute('style', 'position:relative;aspect-ratio:1;border-radius:10px;background:' + (/[02468]$/.test(ph.k.length + '') ? '#E4E9F1' : '#D8DFEA') +
      ';display:flex;align-items:center;justify-content:center;overflow:hidden');
    t.innerHTML = '<span class="mi" style="font-size:' + (opts.small ? 24 : 28) + 'px;color:#A9B4C2">image</span>' +
      (opts.badge ? '<span style="position:absolute;left:5px;bottom:5px;font:600 9.5px/1 Geist;letter-spacing:.04em;color:#fff;background:rgba(28,43,58,.72);border-radius:5px;padding:3px 5px">' + ph.t.toUpperCase() + '</span>' : '') +
      (opts.remove ? '<span class="mi" data-tap="1" data-act="estPhotoRemove" data-key="' + ph.k + '" style="position:absolute;top:4px;right:4px;font-size:16px;color:#fff;background:rgba(28,43,58,.62);border-radius:10px;padding:2px">close</span>' : '');
    return t;
  }
  function addEstPhotos(list, fileInJob) {
    var have = estPhotos.map(function (p) { return p.k; });
    list.forEach(function (p) { if (have.indexOf(p.k) < 0) estPhotos.push(p); });
    remember('estPhotos', estPhotos);
    if (fileInJob) {
      var n = list.length;
      mediaBlk.Before = (mediaBlk.Before || 0) + n; mineBlk.Before = (mineBlk.Before || 0) + n;
      // the new ones point at the job's Before tiles they became
      list.forEach(function (p, i) { p.t = 'Before'; p.k = 'Before:' + (mediaBlk.Before - n + i); });
      remember('estPhotos', estPhotos); remember('mediaBlk', mediaBlk); remember('mineBlk', mineBlk);
      if (typeof rebuildPhotoGrid === 'function') rebuildPhotoGrid();
      if (typeof paintMediaBlocks === 'function') paintMediaBlocks();
      queued('Photo', 'Estimate photos');
    } else queued('Estimate', 'Estimate photos');
    markEstUpdated();
    paintEstPhotos('est-draft');
  }
  function estSection(root, id, after, title, hint) {
    var sec = $('[data-estpics]', root);
    if (!sec) {
      sec = document.createElement('div'); sec.dataset.estpics = id;
      sec.innerHTML = '<div style="font:600 16px/1 Geist;margin:20px 0 10px">' + title + '</div>' +
        (hint ? '<div style="font:400 12.5px/1.45 Geist;color:#8A97A8;margin:-6px 0 10px">' + hint + '</div>' : '') +
        '<div data-estgrid style="background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:12px;display:grid;grid-template-columns:repeat(4,1fr);gap:8px"></div>';
      if (after && after.parentElement) after.parentElement.insertBefore(sec, after.nextSibling);
    }
    return sec;
  }
  function paintEstPhotos(pid) {
    var j = JOBS[jobIdx] || {};
    // a photo taken off the job is off the estimate too
    var live = jobPhotoKeys().map(function (p) { return p.k; });
    var kept = estPhotos.filter(function (p) { return !/^(Before|After|Other):/.test(p.k) || live.indexOf(p.k) > -1; });
    if (kept.length !== estPhotos.length) { estPhotos = kept; remember('estPhotos', estPhotos); }
    var root;
    if (pid === 'est-draft') {
      root = byId('est-draft'); if (!root) return;
      /* Figma 12.12 ("estimate", "read only"): a card — the title, the
         line of help, and the upload area until there is a photo; then the
         thumbnails with "Add more". Read-only, the thumbnails alone. */
      var dep = sel(root, 'Deposit').filter(function (e) { return e.closest('.sc'); })[0];
      var depCard = $('[data-depcard]', root) || (dep && dep.nextElementSibling && dep.nextElementSibling.nextElementSibling);
      var sec = $('[data-estpics]', root);
      if (!sec) {
        if (!depCard) return;
        sec = document.createElement('div'); sec.dataset.estpics = 'draft';
        sec.className = 'fe-card fe-photos';
        sec.innerHTML = '<div class="fe-h">Photos</div>' +
          '<div class="fe-help">The customer sees them after the options. New ones are saved in the job’s Before photos too.</div>' +
          '<div data-estgrid></div>';
        depCard.parentElement.insertBefore(sec, depCard.nextSibling);
      }
      var g = $('[data-estgrid]', sec); g.innerHTML = '';
      var canEdit = estPhotosEditable(), ro = state.est === 'declined' || !!viewPast;
      if (!estPhotos.length) {
        g.className = '';
        g.innerHTML = ro ? '<div class="fj-empty">No photos on the estimate</div>'
          : '<div class="fg-dropzone" data-tap="1" data-act="estAddPhoto" role="button" aria-label="Add photos"><span class="fg-dropic"><span class="mi">file_upload</span></span></div>';
        return;
      }
      g.className = 'fg-thumbs';
      estPhotos.forEach(function (ph) {
        var t = estPhotoTile(ph, { remove: canEdit });
        t.removeAttribute('style'); t.className = 'fg-thumb';
        var rm = $('[data-act="estPhotoRemove"]', t);
        if (rm) { rm.removeAttribute('style'); rm.className = 'mi fg-thumbx'; }
        t.dataset.ptype = ph.t || 'Before'; t.dataset.tap = '1'; t.dataset.go = 'photo-detail'; t.dataset.mode = 'modal';
        g.appendChild(t);
      });
      if (!ro) {
        var add = document.createElement('div');
        add.dataset.tap = '1'; add.dataset.act = 'estAddPhoto';
        add.className = 'fg-thumb fg-addmore';
        add.innerHTML = '<span class="mi">add_circle_outline</span>Add more';
        g.appendChild(add);
      }
      return;
    }
    var at = null;
    if (pid === 'est-customer') {
      root = byId('est-customer'); if (!root) return;
      var sn = sel(root, 'Special notes')[0]; at = sn && sn.previousElementSibling;
    } else if (pid === 'est-approved') {
      root = byId('est-approved'); if (!root) return;
      var ao = sel(root, 'Approved option')[0]; at = ao && ao.nextElementSibling;
    } else if (pid === 'est-preview') {
      /* M6-18b: the preview is the PDF (made on the phone with no signal) —
         every photo on the estimate, once, right after the options and
         before the terms */
      root = byId('est-preview'); if (!root) return;
      var scs = $$('.sc', root), sc = scs[scs.length - 1];
      var opts = sc ? $$(':scope > div', sc).filter(function (c) { return c.firstElementChild && /^Option [A-Z]$/.test(norm(c.firstElementChild.textContent)); }) : [];
      at = $('[data-pvbody]', root) || opts[opts.length - 1] || (sc && sc.lastElementChild);
    }
    if (!root || !at) return;
    var sec2 = estSection(root, pid, at, 'Photos', '');
    var g2 = $('[data-estgrid]', sec2); g2.innerHTML = '';
    // thumbnails of one size, however wide the presentation is turned
    g2.style.gridTemplateColumns = 'repeat(auto-fill,minmax(96px,1fr))';
    estPhotos.forEach(function (ph) { g2.appendChild(estPhotoTile(ph, { small: true })); });
    var cnt = $('div', sec2); if (cnt) cnt.textContent = 'Photos · ' + estPhotos.length;
    toggleDisplay(sec2, estPhotos.length > 0);
    if (pid === 'est-preview') sec2.style.marginBottom = '12px';   // air before the terms
  }
  // before it goes out, or once the customer asked for changes (M6-18)
  function estPhotosEditable() {
    var j = JOBS[jobIdx] || {};
    if (state.est === 'approved' || state.est === 'declined') return false;
    return !j.sentAt || state.est === 'changes';
  }
  ACT.estAddPhoto = function (el) {
    if (state.est !== 'approved' && state.est !== 'declined' && !estPhotosEditable()) { toast('Sent to the customer — photos change once they ask for changes', 'lock'); return; }
    if (state.est === 'approved' || state.est === 'declined') { toast('A signed or declined estimate keeps its photos', 'lock'); return; }
    estPhotoMode = true;
    paintEstSourceRow();
    go('ov-media-source', 'overlay');
  };
  // any other way into the sheet files photos on the job, as before
  document.addEventListener('click', function (ev) {
    if (ev.target.closest('[data-go="ov-media-source"]')) { estPhotoMode = false; paintEstSourceRow(); }
  }, true);
  function paintEstSourceRow() {
    var ov = byId('ov-media-source'); if (!ov) return;
    var cam = $('[data-act="useCamera"]', ov); if (!cam) return;
    var row = $('[data-act="estFromJob"]', ov);
    if (!row) {
      row = document.createElement('div');
      row.dataset.tap = '1'; row.dataset.act = 'estFromJob';
      row.setAttribute('style', 'display:flex;align-items:center;gap:14px;padding:19px 16px;font:500 16.5px/1 Geist;border-top:1px solid #EDF0F5');
      cam.parentElement.insertBefore(row, cam.nextSibling);
    }
    var n = jobPhotoKeys().length;
    row.innerHTML = '<span class="mi" style="font-size:24px;color:#4A6FA5">collections</span><span style="flex:1">From this job’s photos</span><span style="font:500 14px/1 Geist;color:#8A97A8">' + n + '</span>';
    toggleDisplay(row, estPhotoMode);
    var head = $('[style*="text-transform:uppercase"]', ov);
    if (head && /^(Add media|Add to the estimate)$/.test(norm(head.textContent))) head.textContent = estPhotoMode ? 'Add to the estimate' : 'Add media';
  }
  // the job's photos, to tick the ones the customer should see
  function estPickSheet() {
    var ov = byId('ov-estpics');
    if (!ov) {
      var src = byId('ov-media-source'); if (!src) return null;
      ov = document.createElement('div'); ov.className = 'overlay'; ov.id = 'ov-estpics';
      ov.innerHTML = '<div style="position:absolute;inset:0;background:rgba(28,43,58,.42)" data-tap="1" data-go="BACK"></div>' +
        '<div style="position:absolute;left:0;right:0;bottom:0;background:#fff;border-radius:18px 18px 0 0;padding:16px 16px 22px;max-height:78%;display:flex;flex-direction:column">' +
        '<div style="display:flex;align-items:center;margin-bottom:4px"><span style="flex:1;font:600 17px/1.2 Geist">This job’s photos</span><span class="mi" data-tap="1" data-go="BACK" style="font-size:24px;color:#546478">close</span></div>' +
        '<div style="font:400 13px/1.4 Geist;color:#8A97A8;margin-bottom:12px">Tick the ones the customer should see.</div>' +
        '<div data-estpickgrid style="overflow:auto;display:grid;grid-template-columns:repeat(4,1fr);gap:8px;padding-bottom:4px"></div>' +
        '<div data-tap="1" data-act="estPickDone" data-estpickdone style="margin-top:14px;height:50px;border-radius:10px;display:flex;align-items:center;justify-content:center;font:600 15px/1 Geist"></div>' +
        '</div>';
      src.parentElement.appendChild(ov);
      // made after the screens were counted: without this the router took it for a page, and "Add N" left it open over nothing
      INFO['ov-estpics'] = { id: 'ov-estpics', title: 'ov-estpics', section: 'app', tabs: false, overlay: true };
      $('[data-estpickgrid]', ov).addEventListener('click', function (ev) {
        var t = ev.target.closest('[data-estphoto]'); if (!t) return;
        ev.stopPropagation();
        if (t.dataset.onest) { toast('Already on the estimate', 'check_circle'); return; }
        var k = t.dataset.estphoto, i = estPicks.indexOf(k);
        if (i > -1) estPicks.splice(i, 1); else estPicks.push(k);
        paintEstPicks();
      }, true);
    }
    return ov;
  }
  function paintEstPicks() {
    var ov = byId('ov-estpics'); if (!ov) return;
    var g = $('[data-estpickgrid]', ov); g.innerHTML = '';
    var on = estPhotos.map(function (p) { return p.k; });
    var all = jobPhotoKeys();
    all.forEach(function (ph) {
      var t = estPhotoTile(ph, { badge: true, small: true });
      t.dataset.tap = '1';
      var isOn = on.indexOf(ph.k) > -1, picked = estPicks.indexOf(ph.k) > -1;
      if (isOn) {
        t.dataset.onest = '1'; t.style.opacity = '.5';
        var lab = $$('span', t).filter(function (e) { return /^(BEFORE|AFTER|OTHER)$/.test(e.textContent); })[0];
        if (lab) lab.textContent = 'ON ESTIMATE';
      }
      var tick = document.createElement('span');
      tick.className = picked || isOn ? 'mif' : 'mi';
      tick.textContent = picked || isOn ? 'check_circle' : 'radio_button_unchecked';
      tick.setAttribute('style', picked || isOn ? GAL_ON : GAL_OFF);
      t.appendChild(tick);
      if (picked) { t.style.outline = '2.5px solid #4A6FA5'; t.style.outlineOffset = '-2.5px'; }
      g.appendChild(t);
    });
    if (!all.length) g.innerHTML = '<div style="grid-column:1 / -1;font:400 14px/1.4 Geist;color:#8A97A8;padding:18px 0;text-align:center">No photos on this job yet — take one or choose from the phone</div>';
    var d = $('[data-estpickdone]', ov), n = estPicks.length;
    d.setAttribute('style', d.getAttribute('style').replace(/;?background:[^;]*;color:[^;]*$/, '') + (n ? ';background:#4A6FA5;color:#fff' : ';background:#EDF0F5;color:#A9B4C2'));
    d.textContent = n ? 'Add ' + n + ' to the estimate' : 'Add to the estimate';
  }
  ACT.estFromJob = function () {
    closeOverlays(true);
    estPhotoMode = false;
    estPicks = [];
    if (!estPickSheet()) return;
    paintEstPicks();
    go('ov-estpics', 'overlay');
  };
  ACT.estPickDone = function () {
    if (!estPicks.length) return;
    var by = {}; jobPhotoKeys().forEach(function (p) { by[p.k] = p; });
    var list = estPicks.map(function (k) { return { t: by[k] ? by[k].t : 'Other', k: k }; });
    var n = list.length;
    estPicks = [];
    closeOverlays(false);
    addEstPhotos(list, false);
    toast(n + (n === 1 ? ' photo' : ' photos') + ' added to the estimate', 'add_a_photo');
  };
  ACT.estPhotoRemove = function (el) {
    var k = el && el.dataset ? el.dataset.key : null;
    if (!k && el && el.target) k = el.target.closest('[data-key]') && el.target.closest('[data-key]').dataset.key;
    estPhotos = estPhotos.filter(function (p) { return p.k !== k; });
    remember('estPhotos', estPhotos);
    queued('Estimate', 'Estimate photos');
    markEstUpdated();
    paintEstPhotos('est-draft');
    toast('Taken off the estimate · it stays in the job’s Photos', 'hide_image');
  };

  function paintPaperBtn() {
    var root = byId('est-draft'); if (!root || !optSendBtn) return;
    if (!paperBtn) {
      paperBtn = document.createElement('div');
      paperBtn.dataset.act = 'estPaper'; paperBtn.dataset.tap = '1';
      paperBtn.setAttribute('style', 'height:44px;display:flex;align-items:center;justify-content:center;gap:7px;margin-top:6px;font:600 14px/1 Geist;color:#4A6FA5');
      paperBtn.innerHTML = '<span class="mi" style="font-size:18px">history_edu</span>Mark approved — signed on paper';
      // QA 16.11: a line of its own under the buttons, not a fourth squeezed into the row
      var frow = optSendBtn.parentElement;
      frow.parentElement.insertBefore(paperBtn, frow.nextSibling);
    }
    tidyEstFooter();
    var j = JOBS[jobIdx] || {};
    toggleDisplay(paperBtn, !!j.sentAt && state.est !== 'declined' && state.est !== 'approved');
  }
  document.addEventListener('click', function (ev) {
    if (state.est !== 'declined' || curPage() !== 'est-draft') return;
    var t = ev.target.closest('#est-draft .sc [data-tap], #est-draft .sc [data-act]');
    if (!t) return;
    ev.stopPropagation(); ev.preventDefault();
    toast('Declined estimates are read-only — make a new estimate on the job', 'lock');
  }, true);

  /* M6-10 / M6-12 (#80): the customer view is the customer's. Leaving it
     takes the phone's own unlock, then a choice — no decision keeps it Sent. */
  document.addEventListener('click', function (ev) {
    if (curPage() !== 'est-customer') return;
    var x = ev.target.closest('#est-customer .mi');
    if (!x || norm(x.textContent) !== 'close') return;
    ev.stopPropagation(); ev.preventDefault();
    var el = sheetEl('ov-unlock'), b = $('[data-sheetbody]', el);
    b.innerHTML = '<div style="text-align:center;padding:18px 6px 6px"><span class="mi" style="font-size:44px;color:#4A6FA5">fingerprint</span>' +
      '<div style="font:600 18px/1.25 Geist;margin-top:8px">Hand the phone back?</div>' +
      '<div style="font:400 13.5px/1.45 Geist;color:#546478;margin-top:5px">Unlock with your phone\'s PIN or fingerprint</div></div>' +
      '<div data-tap="1" data-unlock style="height:52px;display:flex;align-items:center;justify-content:center;margin-top:14px;border-radius:11px;background:#4A6FA5;color:#fff;font:600 16px/1 Geist">Unlock</div>' +
      '<div data-back data-tap="1" style="height:44px;display:flex;align-items:center;justify-content:center;font:500 14.5px/1 Geist;color:#546478;margin-top:4px">Cancel</div>';
    b.onclick = function (e) {
      if (!e.target.closest('[data-unlock]')) return;
      b.innerHTML = '<div style="display:flex;justify-content:center;padding:0 0 10px"><div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div></div>' +
        '<div style="font:600 18px/1.25 Geist">Leave the customer view?</div>' +
        '<div style="font:400 13.5px/1.45 Geist;color:#546478;margin:5px 0 12px">The customer has not approved or declined.</div>' +
        '<div data-tap="1" data-bk style="height:52px;display:flex;align-items:center;justify-content:center;border-radius:11px;background:#4A6FA5;color:#fff;font:600 16px/1 Geist">Back to the customer</div>' +
        '<div data-tap="1" data-end style="height:48px;display:flex;align-items:center;justify-content:center;margin-top:8px;border-radius:11px;border:1px solid #C8D5E8;color:#1C2B3A;font:600 15px/1 Geist">End presentation — no decision</div>';
      b.onclick = function (e2) {
        if (e2.target.closest('[data-bk]')) { back(); return; }
        if (!e2.target.closest('[data-end]')) return;
        closeOverlays(true);
        go('est-draft', 'root');
        paintDraftAction();
        toast('Presented on the device — no decision', 'present_to_all');
      };
    };
    go('ov-unlock', 'overlay');
  }, true);

  /* On the approved estimate, the one thing that can happen to it next. */
  (function () {
    var root = byId('est-approved'); if (!root) return;
    var head = sel(root, 'Approved option')[0];
    var card = head && head.nextElementSibling;
    if (!card) { MISS.push('est-approved :: option card'); return; }
    var btn = document.createElement('div');
    btn.dataset.act = 'estChanges'; btn.dataset.tap = '1';
    btn.setAttribute('style', 'height:48px;display:flex;align-items:center;justify-content:center;gap:8px;margin:12px 0 4px;' +
      'background:#fff;border:1px solid #C8D5E8;color:#4A6FA5;border-radius:11px;font:600 15px/1 Geist');
    btn.innerHTML = '<span class="mi" style="font-size:19px">edit_note</span>Request changes';
    card.parentElement.insertBefore(btn, card.nextSibling);
  })();

  /* The open option's price card was the old slider too. Same as the form:
     the list price, the price the technician types, and the saving. */
  (function () {
    var root = byId('est-option'); if (!root) return;
    var head = sel(root, 'Price adjustment')[0];
    var card = head && head.nextElementSibling;
    if (!card) { MISS.push('est-option :: price card'); return; }
    head.textContent = 'Adjust the price';
    var MONEY = /^\$[\d,]+\.\d\d$/;
    var adjLabel = sel(root, 'Adjusted total')[0];
    var adjVal = adjLabel && $$('span', adjLabel.parentElement).filter(function (x) { return MONEY.test(norm(x.textContent)); })[0];
    var totLabel = sel(root, 'Total')[0];
    var totVal = totLabel && $$('span', totLabel.parentElement).filter(function (x) { return x !== totLabel && MONEY.test(norm(x.textContent)); })[0];
    var base = adjVal ? money(adjVal.textContent) : 0;
    card.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;font:400 13.5px/1 Geist;color:#546478">' +
      '<span>List price</span><span data-olist style="font:600 14.5px/1 Geist;color:#1A2332"></span></div>' +
      '<div style="font:500 12.5px/1 Geist;color:#546478;margin:14px 0 7px">Revised price</div>' +
      '<div style="display:flex;align-items:center;gap:8px;height:50px;padding:0 13px;background:#fff;border:1.5px solid #4A6FA5;border-radius:10px">' +
      '<span style="font:600 17px/1 Geist;color:#8A97A8">$</span>' +
      '<input data-oprice class="inp" inputmode="decimal" style="flex:1;height:auto;border:0;padding:0;background:transparent;font:600 17px/1 Geist"></div>' +
      '<div data-osave style="font:500 13px/1.3 Geist;color:#8A97A8;margin-top:9px"></div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:16px;padding-top:13px;border-top:1px solid #EDF0F5">' +
      '<span style="font:400 14px/1 Geist;color:#546478">Adjusted total</span><span data-oadj style="font:700 18px/1 Geist"></span></div>';
    var list = $('[data-olist]', card), inp = $('[data-oprice]', card), save = $('[data-osave]', card), adj = $('[data-oadj]', card);
    function paint(revised) {
      list.textContent = fmt(base);
      inp.placeholder = base.toFixed(2);
      var now = revised > 0 ? revised : base;
      adj.textContent = fmt(now);
      if (totVal) totVal.textContent = fmt(now);
      var diff = base - now;
      if (!(revised > 0) || Math.abs(diff) < 0.005) { save.textContent = 'List price — no change'; save.style.color = '#8A97A8'; }
      else if (diff > 0) { save.textContent = 'Saving ' + Math.round(diff / base * 100) + '% · ' + fmt(diff) + ' off'; save.style.color = '#16A34A'; }
      else { save.textContent = '+' + Math.round(-diff / base * 100) + '% · ' + fmt(-diff) + ' above list'; save.style.color = '#D97706'; }
    }
    inp.addEventListener('input', function () {
      var v = parseFloat(String(inp.value).replace(/[^0-9.]/g, ''));
      paint(isFinite(v) ? v : 0);
    });
    paint(0);
  })();

  /* job tab strips */
  ['job-general', 'job-notes', 'rc-overview', 'est-empty', 'est-draft', 'est-review',
    'est-ready', 'est-approved', 'fin-empty', 'add-empty', 'add-items', 'inv-paid', 'inv-sent']
    .forEach(wireJobTabs);

  /* the "Apply ·" buttons on the period pickers */
  ['ov-period-month', 'period-quarter', 'period-week'].forEach(function (id) {
    var root = byId(id); if (!root) return;
    $$('div', root).forEach(function (e) {
      if (/^Apply · /.test(norm(e.textContent)) && e.children.length === 0) {
        e.dataset.tap = '1'; e.dataset.act = 'applyPeriod';
      }
    });
  });
  ACT.applyPeriod = function (el) {
    period = norm(el.textContent).replace(/^Apply · /, '');
    closeOverlays(false);
    popWhile(function (id) { return /^(period-quarter|period-week)$/.test(id); });
    paintPeriod();
    toast('Showing ' + period, 'event');
  };

  /* ‹ 2024 › was drawn on three pickers and wired on none, and the Apply
     button underneath kept whatever the mock-up had typed into it — so a
     technician could step to 2025, tap September, and apply May 2024.
     The year moves, and the button says what will actually be applied. */
  var pickState = {};
  function paintApply(id) {
    var p = pickState[id]; if (!p || !p.apply) return;
    p.apply.textContent = 'Apply · ' + p.label();
  }
  ['ov-period-month', 'period-quarter', 'period-week'].forEach(function (id) {
    var root = byId(id); if (!root) return;
    var apply = $$('div', root).filter(function (e) {
      return /^Apply · /.test(norm(e.textContent)) && !e.children.length;
    })[0];
    var yearEl = $$('span', root).filter(function (e) {
      return /^(19|20)[0-9][0-9]$/.test(norm(e.textContent)) &&
        /font:700 17px/.test(e.getAttribute('style') || '');
    })[0];
    pickState[id] = {
      apply: apply,
      year: function () { return yearEl ? norm(yearEl.textContent) : ''; },
      pick: null
    };
    if (!yearEl) return;
    var prev = byIcon(root, 'chevron_left')[0], next = byIcon(root, 'chevron_right')[0];
    if (!prev || !next) return;
    function step(by) {
      return function (ev) {
        ev.stopPropagation();
        yearEl.textContent = String((parseInt(norm(yearEl.textContent), 10) || 2024) + by);
        paintApply(id);
      };
    }
    prev.dataset.tap = '1'; next.dataset.tap = '1';
    prev.addEventListener('click', step(-1), true);
    next.addEventListener('click', step(1), true);
  });

  /* =========================================================
     The period the dashboard is showing.

     The sheet listed twelve ways to pick one and only four of them did
     anything: This week through This year moved a radio, Custom opened a
     picker that could not be applied, and Last anything did nothing at
     all. Nothing told you afterwards what you were looking at either —
     the heading said "Overview" whichever period was chosen.

     One period, named once, shown in the heading and reflected by the
     Week/Month/Quarter/Year control when it maps to one of them.
     ========================================================= */
  var period = 'This month';
  var periodRefs = null;
  var setHomeSeg = null;

  (function () {
    var root = byId('home'); if (!root) return;
    var title = sel(root, '~Overview')[0];
    if (!title) { MISS.push('home :: overview title'); return; }
    var qualifier = document.createElement('span');
    qualifier.setAttribute('style', 'font:400 15px/1.2 Geist;color:#8A97A8;margin-left:6px');
    // before the collapse chevron the other block appended
    title.insertBefore(qualifier, $('.mi', title));
    periodRefs = { qualifier: qualifier };
  })();

  /* Nov 5: with Call dispatch in the Overview row, "(This month)" and
     "All work types" broke onto two lines each. The period now sits on its
     own line under "Overview", and the work-type chip never wraps. */
  function tidyOverviewRow() {
    $$('[data-go="ov-worktype"]').forEach(function (chip) {
      chip.style.whiteSpace = 'nowrap'; chip.style.flex = 'none';
      var row = chip.parentElement; if (!row) return;
      var title = row.firstElementChild; if (!title || title === chip) return;
      title.style.flexWrap = 'wrap'; title.style.minWidth = '0'; title.style.rowGap = '2px';
      $$('span', title).forEach(function (s) {
        if (s.children.length || !/^\(.*\)$/.test(norm(s.textContent))) return;
        s.style.order = '3'; s.style.flexBasis = '100%'; s.style.marginLeft = '0';
        s.style.fontSize = '13px'; s.style.whiteSpace = 'nowrap';
      });
    });
  }
  setTimeout(tidyOverviewRow, 0);
  /* Dec 1: the Overview heading names the period by its dates, never by
     "This week" / "This quarter" — the technician sees exactly which days the
     tiles count. Weeks follow the custom-week rule (Marek, Nov 5): week 1 is
     Jan 1 – 7, week 2 Jan 8 – 14, so "This week" is the same row the custom
     week list shows. The year is added only when it is not this year. */
  function periodDates(label) {
    var M3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var now = new Date(), Y = now.getFullYear();
    function wk(year, i) { return [new Date(year, 0, 1 + 7 * (i - 1)), new Date(year, 0, 7 + 7 * (i - 1))]; }
    function weekOf(d) { var doy = Math.floor((d - new Date(d.getFullYear(), 0, 1)) / 864e5); return Math.min(52, Math.floor(doy / 7) + 1); }
    function mon(year, m, n) { return [new Date(year, m, 1), new Date(year, m + (n || 1), 0)]; }
    var r = null, m, l = String(label || '');
    var rel = /^(This|Last) (week|month|quarter|year)$/.exec(l);
    if (rel) {
      var back = rel[1] === 'Last' ? 1 : 0, k = rel[2];
      if (k === 'week') { var w = weekOf(now) - back, y = Y; if (w < 1) { y--; w = 52; } r = wk(y, w); }
      else if (k === 'month') r = mon(Y, now.getMonth() - back);
      else if (k === 'quarter') r = mon(Y, (Math.floor(now.getMonth() / 3) - back) * 3, 3);
      else r = mon(Y - back, 0, 12);
    } else if ((m = /^(\d{4})$/.exec(l))) r = mon(+m[1], 0, 12);
    else if ((m = /^Q([1-4]) (\d{4})$/.exec(l))) r = mon(+m[2], (+m[1] - 1) * 3, 3);
    else if ((m = /^([A-Z][a-z]+) – ([A-Z][a-z]+) (\d{4})$/.exec(l)) && MONTHS.indexOf(m[1]) > -1) r = mon(+m[3], MONTHS.indexOf(m[1]), 3);
    else if ((m = /^([A-Z][a-z]+) (\d{4})$/.exec(l)) && MONTHS.indexOf(m[1]) > -1) r = mon(+m[2], MONTHS.indexOf(m[1]));
    else if ((m = /^([A-Z][a-z]{2}) (\d+) – (?:([A-Z][a-z]{2}) )?(\d+)(?: · (\d{4}))?$/.exec(l))) {
      var yy = +(m[5] || Y), ma = M3.indexOf(m[1]), mb = m[3] ? M3.indexOf(m[3]) : ma;
      if (ma > -1 && mb > -1) r = [new Date(yy, ma, +m[2]), new Date(yy, mb, +m[4])];
    }
    if (!r) return l;
    var a = r[0], b = r[1];
    var txt = M3[a.getMonth()] + ' ' + a.getDate() + ' – ' + (b.getMonth() === a.getMonth() && b.getFullYear() === a.getFullYear() ? '' : M3[b.getMonth()] + ' ') + b.getDate();
    if (a.getFullYear() !== b.getFullYear()) txt = M3[a.getMonth()] + ' ' + a.getDate() + ', ' + a.getFullYear() + ' – ' + M3[b.getMonth()] + ' ' + b.getDate() + ', ' + b.getFullYear();
    else if (b.getFullYear() !== Y) txt += ', ' + b.getFullYear();
    return txt;
  }
  /* Figma 12.12 ("pick date"): the ready-made periods are radios, Previous
     too — the one in force is the one checked. A custom range checks none. */
  function paintPeriodRadios() {
    var root = byId('ov-period'); if (!root) return;
    ['This', 'Last'].forEach(function (w) {
      ['week', 'month', 'quarter', 'year'].forEach(function (k) {
        var label = w + ' ' + k, row = sel(root, '~' + label)[0], ic = row && $('.mi,.mif', row);
        if (!ic) return;
        var on = period === label;
        ic.textContent = on ? 'radio_button_checked' : 'radio_button_unchecked';
        ic.className = on ? 'mif' : 'mi';
        ic.style.color = on ? '#4A6FA5' : '#C8D5E8';
      });
    });
  }
  function paintPeriod() {
    paintPeriodRadios();
    if (periodRefs && periodRefs.qualifier) periodRefs.qualifier.textContent = '(' + periodDates(period) + ')';
    if (typeof paintKPI === 'function') paintKPI();
    tidyOverviewRow();
    // the segment only speaks in four words; a custom range is none of them
    var m = /^This (week|month|quarter|year)$/.exec(period);
    if (m && setHomeSeg) setHomeSeg(['week', 'month', 'quarter', 'year'].indexOf(m[1]));
  }

  /* =========================================================
     Custom week, month, quarter and year are one screen.

     Each is a title, a year to step through where that means anything,
     and a list to pick from. Picking is the whole interaction — there is
     no Apply, because there is nothing left to confirm once a row has
     been tapped.
     ========================================================= */
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  var QUARTERS = ['January – March', 'April – June', 'July – September', 'October – December'];
  var dpKind = 'month';
  var dpYear = new Date().getFullYear();

  function dpRows() {
    if (dpKind === 'month') return MONTHS;
    if (dpKind === 'quarter') return QUARTERS;
    if (dpKind === 'week') {
      // Nov 5 (Marek): dates, not week numbers — technicians don't know week numbers; week 1 is Jan 1 – 7
      var w = []; for (var i = 1; i <= 52; i++) w.push(weekSpan(i, dpYear)); return w;
    }
    var y = [], now = new Date().getFullYear();
    for (var k = 0; k < 8; k++) y.push(String(now - k));
    return y;
  }
  function weekSpan(i, year) {
    var M3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var a = new Date(year, 0, 1 + 7 * (i - 1)), b = new Date(year, 0, 7 + 7 * (i - 1));
    return M3[a.getMonth()] + ' ' + a.getDate() + ' – ' + (b.getMonth() === a.getMonth() ? '' : M3[b.getMonth()] + ' ') + b.getDate();
  }
  function dpLabel(row) {
    if (dpKind === 'year') return row;
    if (dpKind === 'week') return row + ' · ' + dpYear;
    return row + ' ' + dpYear;
  }

  function paintPicker() {
    var list = byId('dpList'); if (!list) return;
    byId('dpTitle').textContent = 'Pick custom ' + dpKind;
    toggleDisplay(byId('dpYear'), dpKind !== 'year');
    byId('dpYearVal').textContent = String(dpYear);
    list.innerHTML = '';
    dpRows().forEach(function (row) {
      var on = period === dpLabel(row);
      var r = document.createElement('div');
      r.dataset.tap = '1';
      r.dataset.dprow = row;
      r.setAttribute('style', 'display:flex;align-items:center;gap:12px;padding:16px 18px;' +
        'font:' + (on ? '600' : '500') + ' 15.5px/1 Geist;border-bottom:1px solid #EDF0F5' +
        (on ? ';background:#F2F5F9' : ''));
      r.innerHTML = '<span class="mif" style="font-size:20px;color:#4A6FA5;width:22px' +
        (on ? '' : ';visibility:hidden') + '">check</span><span></span>';
      r.children[1].textContent = row;
      list.appendChild(r);
    });
  }

  function openPicker(kind) {
    dpKind = kind;
    paintPicker();
    // the sheet it came from is another overlay, and overlays stack in DOM
    // order rather than by when they opened — so it takes the menu's place
    closeOverlays(true);
    go('ov-datepick', 'overlay');
    var list = byId('dpList'); if (list) list.scrollTop = 0;
  }

  ACT.pickMonth = function () { openPicker('month'); };
  ACT.pickQuarter = function () { openPicker('quarter'); };
  ACT.pickYear = function () { openPicker('year'); };
  ACT.pickWeek = function () { openPicker('week'); };

  (function () {
    var list = byId('dpList'); if (!list) return;
    list.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-dprow]'); if (!r) return;
      ev.stopPropagation();
      period = dpLabel(r.dataset.dprow);
      closeOverlays(false);
      paintPeriod();
      toast('Showing ' + period, 'event');
    }, true);
    [['dpPrev', -1], ['dpNext', 1]].forEach(function (p) {
      var b = byId(p[0]); if (!b) return;
      b.dataset.tap = '1';
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        dpYear += p[1];
        paintPicker();
      }, true);
    });
  })();

  ACT.pickPeriod = function (el) {
    // the row's own words — the radio glyph beside them is text too
    var own = '';
    for (var i = 0; i < el.childNodes.length; i++) if (el.childNodes[i].nodeType === 3) own += el.childNodes[i].nodeValue;
    period = norm(own) || norm(el.textContent);
    closeOverlays(false);
    paintPeriod();
    toast('Showing ' + period.toLowerCase(), 'event');
  };

  /* segmented controls */
  setHomeSeg = seg('home', ['Week', 'Month', 'Quarter', 'Year'], 1, function (i) {
    period = 'This ' + ['week', 'month', 'quarter', 'year'][i];
    paintPeriod();
  });
  /* Nov 5 (Marek, "as we agreed"): the chips filter the grid — All, Before,
     After, Other. The third type had no chip; it is cloned from After. */
  (function () {
    var ph = byId('photos'); if (!ph) return;
    var after = sel(ph, 'After 20')[0]; if (!after) return;
    var other = after.cloneNode(true); other.textContent = 'Other 0';
    after.insertAdjacentElement('afterend', other);
    function grid() { return $$('.sc > div', ph).filter(function (e) { return /grid-template-columns/.test(e.getAttribute('style') || ''); })[0]; }
    function typeOf(tile) {
      var b = $$('span', tile).filter(function (e) { return /position:absolute/.test(e.getAttribute('style') || '') && /^(BEFORE|AFTER|OTHER)$/.test(norm(e.textContent)); })[0];
      return b ? norm(b.textContent) : '';
    }
    var want = 'ALL';
    function apply() {
      var g = grid(); if (!g) return;
      $$(':scope > div', g).forEach(function (t) {
        var addTile = !typeOf(t) && norm(t.textContent).toLowerCase() === 'add add';
        toggleDisplay(t, want === 'ALL' || addTile || typeOf(t) === want);
      });
    }
    seg('photos', ['All 24', 'Before 4', 'After 20', 'Other 0'], 0, function (i, label) {
      want = label.split(' ')[0].toUpperCase(); apply();
    });
    document.addEventListener('click', function (ev) { if (ev.target.closest('#photos')) setTimeout(apply, 0); }, true);
  })();
  var noteSegPick = seg('job-notes', ['Detailed 2', "Technician's 2", 'Private 1'], 0, function (i) {
    tabNoteKind = NOTE_ORDER[i];
    paintNotes();
  });
  /* =========================================================
     The item catalog.

     Five category tabs that all showed the same six items, and a search
     box that was a drawing of a search box. Six items is also most of the
     reason: the board names sixteen, and the export brought the first
     screenful.

     The other ten are added from the board's own list, at the board's own
     prices and wording, each tab is given something to hold, and both the
     tabs and the search decide what the list shows.
     ========================================================= */
  /* R-006.1: the price book's categories are the company's own, kept in
     the web app's settings and synced down — not a list this app owns.
     These are AND Services' five. */
  /* Marek, Nov 5: Admin items are a category of the web app's price book
     too, and they can carry a minus — a discount, a coupon. Whether every
     technician sees them or only those allowed to adjust the price is his
     open question; here every technician does. */
  /* Nov 10: the tabs are the web app's item types, in its order — All items,
     Price book, Services, Materials, Equipment, Asset, Admin (Items page of
     the web). Admin items can carry a minus — a discount, a coupon. */
  var CATALOG_CATEGORIES = ['All items', 'Price book', 'Services', 'Materials', 'Equipment', 'Asset', 'Admin'];
  var CATALOG_ROWS = [
    ['AC Tune-Up (flat rate)', 'Flat-rate seasonal tune-up of the AC system', 89, 'Price book'],
    ['Diagnostic Fee', 'Diagnose the problem and quote the repair', 79, 'Price book'],
    ['Capacitor Replacement', 'Replace faulty run/start capacitor in AC system', 289, 'Price book'],
    ['Refrigerant Recharge', 'Refill refrigerant and check for leaks', 350, 'Price book'],
    ['Condenser Coil Cleaning', 'Deep clean outdoor condenser coils for optimal performance', 250, 'Price book'],
    ['Diagnostic Visit', 'Visit to find the cause of the problem', 99, 'Services'],
    ['AC Tune-Up', 'Routine inspection and cleaning of air conditioning system', 129, 'Services'],
    ['Blower Motor Repair', 'Diagnose and repair blower motor malfunction', 350, 'Services'],
    ['Drain Pan Replacement', 'Replace rusted or leaking condensate drain pan', 260, 'Services'],
    ['Duct Cleaning', 'Clean air ducts to improve air quality and efficiency', 450, 'Services'],
    ['Emergency HVAC Call', '24/7 emergency service visit fee', 150, 'Services'],
    ['R-410A Refrigerant (lb)', 'Refrigerant, per pound', 18, 'Materials'],
    ['Capacitor 45/5 MFD', 'Dual run capacitor', 25, 'Materials'],
    ['Capacitor 45/5 µF', 'Dual run capacitor, installed', 200, 'Materials'],
    ['Condenser Fan Motor', 'Outdoor condenser fan motor, installed', 1000, 'Equipment'],
    ['HVAC Filter Replacement', 'Replace standard air filter', 40, 'Materials'],
    ['Blower Motor 1/2 HP', 'Replacement blower motor', 225, 'Equipment'],
    ['Thermostat Replacement', 'Replace existing thermostat with programmable or smart unit', 220, 'Equipment'],
    ['Air Handler Replacement', 'Replace indoor air handler unit including labor', 2800, 'Equipment'],
    ['Mini-Split System Install', 'Install ductless mini-split system for room or zone', 4200, 'Equipment'],
    ['HVAC System Installation', 'Install complete HVAC system in residential property', 8900, 'Equipment'],
    ['UV Air Purifier', 'In-duct UV light air purifier, installed', 650, 'Asset'],
    ['Permit Fee', 'County permit, passed through at cost', 75, 'Admin'],
    ['Manager discount', 'Price reduction approved by the office — shows as a minus line', -50, 'Admin'],
    ['Coupon — $25 off', 'Marketing coupon redeemed on the visit', -25, 'Admin']
  ];

  /* The additional-items catalog is the same shelf as the estimate's, so it
     carries the same items rather than the board's "Item name goes here". */
  (function () {
    var root = byId('add-catalog'); if (!root) return;
    var sc = $$('.sc', root).pop();
    var rows = sc ? $$(':scope > div', sc) : [];
    var tpl = rows.filter(function (r) { return /Item name goes here/.test(norm(r.textContent)); })[0];
    if (!tpl) { MISS.push('add-catalog :: rows'); return; }
    function parts(row) {
      var left = row.firstElementChild.children[0], right = row.firstElementChild.children[1];
      return { name: left.children[0], desc: left.children[1], price: right.children[0] };
    }
    var mocks = rows.filter(function (r) { return /Item name goes here/.test(norm(r.textContent)); });
    CATALOG_ROWS.forEach(function (spec, i) {
      var row = mocks[i] || tpl.cloneNode(true);
      if (!mocks[i]) sc.appendChild(row);
      row.setAttribute('style', 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:13px 14px');
      var p = parts(row);
      p.name.textContent = spec[0];
      p.desc.textContent = spec[1] + (taxPct({ name: spec[0] }) ? ' · taxable ' + taxPct({ name: spec[0] }) + '%' : '');
      p.price.textContent = fmt(spec[2]);
    });
    mocks.slice(CATALOG_ROWS.length).forEach(function (r) { r.remove(); });
  })();

  var catalogFilter = function () { };
  var catalogAddRow = function () { };
  var paintCatalogAdded = function () { };
  (function () {
    var root = byId('est-catalog'); if (!root) return;
    var sc = $$('.sc', root).pop();
    var rows = sc ? $$(':scope > div', sc) : [];
    // the first row is "Add custom item"; the rest are the board's six
    var tpl = rows[1];
    if (!sc || !tpl) { MISS.push('est-catalog :: rows'); return; }

    function parts(row) {
      var left = row.firstElementChild.children[0];
      var right = row.firstElementChild.children[1];
      return {
        name: left.children[0], desc: left.children[1],
        price: right.children[0], row: row
      };
    }
    var byName = {};
    rows.slice(1).forEach(function (r) { byName[norm(parts(r).name.textContent)] = r; });

    CATALOG_ROWS.forEach(function (spec) {
      var row = byName[spec[0]];
      if (!row) {
        row = tpl.cloneNode(true);
        // a clone of an added row would arrive already ticked
        row.setAttribute('style', 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:13px 14px');
        sc.appendChild(row);
        var p0 = parts(row);
        p0.name.textContent = spec[0];
        p0.desc.textContent = spec[1];
        p0.price.textContent = fmt(spec[2]);
      }
      row.dataset.cat = spec[3];
      row.dataset.name = spec[0];
    });
    // QA 16.11 (R-006.2, p.607): a saved custom item is on the shelf at once, and search finds it
    catalogAddRow = function (spec) {
      var row = tpl.cloneNode(true);
      row.setAttribute('style', 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:13px 14px');
      var p1 = parts(row);
      p1.name.textContent = spec[0]; p1.desc.textContent = spec[1] || 'Custom item'; p1.price.textContent = fmt(spec[2]);
      row.dataset.cat = spec[3]; row.dataset.name = spec[0];
      sc.insertBefore(row, empty);
      catalogFilter();
    };
    /* QA 16.11 (R-006.1, p.579): what is already on the job — or on the option
       being built — reads "Added" */
    paintCatalogAdded = function () {
      var have = {};
      var src = catalogTarget === 'job' ? ((JOBS[jobIdx] || {}).items || []).filter(function (it) { return !it.inv; }) : optionItems;
      (src || []).forEach(function (it) { have[it.name] = (have[it.name] || 0) + (it.qty || 1); });
      $$(':scope > div[data-cat]', sc).forEach(function (r) {
        var m = $('[data-addedmark]', r);
        var n = have[r.dataset.name];
        if (!n) { if (m) m.remove(); return; }
        if (!m) {
          m = document.createElement('div'); m.dataset.addedmark = '1';
          m.setAttribute('style', 'display:flex;align-items:center;gap:4px;margin-top:6px;font:600 12px/1 Geist;color:#16A34A');
          r.appendChild(m);
        }
        m.innerHTML = '<span class="mif" style="font-size:15px">check_circle</span>Added' + (n > 1 ? ' · ' + n : '');
      });
    };
    // the board's rows that are not in the list leave, or they show on every tab
    var keep = {}; CATALOG_ROWS.forEach(function (spec) { keep[spec[0]] = 1; });
    rows.slice(1).forEach(function (r) { if (!keep[norm(parts(r).name.textContent)]) r.remove(); });

    var search = null;
    (function () {
      var label = $$('span', root).filter(function (e) {
        return norm(e.textContent) === 'Search for item';
      })[0];
      var box = label && label.parentElement;
      if (!box) { MISS.push('est-catalog :: search'); return; }
      var inp = document.createElement('input');
      inp.className = 'inp';
      inp.placeholder = 'Search for item';
      inp.setAttribute('style', 'flex:1;height:auto;padding:0;border:0;background:transparent;' +
        'font:500 15px/1 Geist');
      box.replaceChild(inp, label);
      inp.addEventListener('input', function () { catalogFilter(); });
      search = inp;
    })();

    var cat = 'All items';
    var empty = document.createElement('div');
    empty.setAttribute('style', 'padding:30px 16px;text-align:center;font:400 14px/1.5 Geist;color:#8A97A8');
    sc.appendChild(empty);

    catalogFilter = function () {
      var q = search ? norm(search.value).toLowerCase() : '';
      var shown = 0;
      $$(':scope > div[data-cat]', sc).forEach(function (r) {
        // a search looks through the whole catalog, not just the open tab
        // QA 16.11 (R-006.1, p.589): by name or by price — "350" finds the $350.00 items
        var pr = norm(parts(r).price.textContent).replace(/[$,−-]/g, '');
        var on = q ? (r.dataset.name.toLowerCase().indexOf(q) > -1 || (/^[\d.]+$/.test(q) && pr.indexOf(q) === 0)) : (cat === 'All items' || r.dataset.cat === cat);
        r.hidden = !on;
        if (on) shown++;
      });
      empty.hidden = shown > 0;
      empty.textContent = q ? 'Nothing matches “' + norm(search.value) + '”.' : 'Nothing in this category yet.';
    };

    (function () {
      // the board's five chips take the web's type names; two more are cloned
      var chips = ['Repairs', 'Equipment', 'Ductwork', 'IAQ', 'Others'].map(function (l) { return sel(root, l)[0]; });
      if (chips.some(function (c) { return !c; })) { MISS.push('est-catalog :: chips'); return; }
      chips.forEach(function (c, i) { c.textContent = CATALOG_CATEGORIES[i]; });
      var last = chips[4];
      CATALOG_CATEGORIES.slice(5).forEach(function (l) {
        var chip = last.cloneNode(true); chip.textContent = l;
        last.insertAdjacentElement('afterend', chip); last = chip;
      });
    })();
    seg('est-catalog', CATALOG_CATEGORIES, 0, function (i, label) {
      cat = label;
      if (search) search.value = '';
      catalogFilter();
      var note = $('[data-catnote]', root);
      if (note) note.toggleAttribute('data-show', label === 'Admin');
      if (note) note.textContent = label === 'Admin'
        ? 'Admin items can carry a minus — a discount or a coupon shows as its own line on the estimate and the invoice'
        : 'Item types as in the web app’s Items';
    });
    catalogFilter();
  })();
  seg('est-new-option', ['Monthly payment + Total', 'Total only', 'Monthly payment only'], 0);
  /* The radio the customer actually taps. Everything downstream used to
     assume Option C no matter what was ticked, so the KPI, the day's sold
     figure and the confirmation all recorded an option nobody chose. */
  var pickedOption = 'Option A';        // the design's own checked radio
  seg('est-customer', ['Option A^1', 'Option B^1', 'Option C^1'], 0, function (i, label) {
    if (pickedOption !== label.split('^')[0] && estSigned) resetCustomerSignature();
    pickedOption = label.split('^')[0];
  });
  /* The customer's screen drew the board's three cards — A, B and C, with
     the board's items — whatever the draft held. An option added on the
     draft never reached the customer, and one built on an empty estimate
     showed the demo's items under its name. The cards are the draft's
     options now, built from what each holds, every time it is presented. */
  function paintCustomerOptions() {
    var root = byId('est-customer'); if (!root) return;
    var head = sel(root, 'Choose your option')[0];
    var box = head && head.nextElementSibling; if (!box) return;
    var names = optList ? $$(':scope > div', optList).map(optionName).filter(Boolean) : Object.keys(OPTION_TOTALS);
    names = names.filter(function (n, i) { return names.indexOf(n) === i && OPTION_TOTALS[n] !== undefined; });
    if (!names.length) return;
    if (names.indexOf(pickedOption) < 0) pickedOption = names[0];
    // QA 16.11 (R-007.5, p.719): the customer picks — nothing is chosen for him, unless there is one option
    if (names.length === 1) custPicked = true;
    box.innerHTML = '';
    names.forEach(function (n) {
      var on = custPicked && n === pickedOption;
      var card = document.createElement('div');
      card.dataset.custopt = n;
      card.setAttribute('style', on
        ? 'background:#fff;border:1.5px solid #4A6FA5;border-radius:12px;overflow:hidden;box-shadow:0 2px 10px rgba(74,111,165,.14)'
        : 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;overflow:hidden');
      var top = '<div data-tap="1" style="display:flex;align-items:center;gap:9px;padding:12px 14px' + (on ? ';border-bottom:1px solid #EDF0F5' : '') + '">' +
        '<span class="' + (on ? 'mif' : 'mi') + '" style="font-size:21px;color:' + (on ? '#4A6FA5' : '#A9B4C2') + '">' +
        (on ? 'radio_button_checked' : 'radio_button_unchecked') + '</span>' +
        '<span data-optitle="1" style="flex:1;font:600 16px/1.2 Geist"></span>' +
        (on ? '' : '<span style="font:700 15px/1 Geist">' + fmt(OPTION_TOTALS[n]) + '</span>') + '</div>';
      var body = '';
      if (on) {
        body = '<div data-items style="padding:10px 14px;display:flex;flex-direction:column;gap:7px"></div>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;padding:11px 14px;background:#EBF0F8;border-top:1px solid #C8D5E8">' +
          '<span style="font:700 20px/1 Geist">' + fmt(OPTION_TOTALS[n]) + '</span>' +
          '<span style="font:500 12.5px/1 Geist;color:#4A6FA5">Show total</span></div>' +
          (optTaxOf(n) ? '<div data-custtax style="padding:0 14px 10px;background:#EBF0F8;font:500 12px/1.3 Geist;color:#546478">The price includes ' + fmt(optTaxOf(n)) + ' sales tax</div>' : '');
      }
      card.innerHTML = top + body;
      $('[data-optitle]', card).textContent = n;
      var list = $('[data-items]', card);
      // only the chosen option opens to its items; the rest are one line
      (list ? OPTION_ITEMS[n] || [] : []).forEach(function (it) {
        var r = document.createElement('div');
        r.setAttribute('style', 'display:flex;gap:10px;font:400 14px/1.3 Geist');
        r.innerHTML = '<span style="font-weight:600;color:#8A97A8;min-width:16px"></span>';
        r.firstChild.textContent = String(it.qty || 1);
        r.appendChild(document.createTextNode(it.name));
        list.appendChild(r);
      });
      var wl = list && warrantyEl(n); if (wl) list.appendChild(wl);
      if (list && optionNotes[n] && showNote[n] !== false) {
        var nl = document.createElement('div');
        nl.setAttribute('style', 'margin-top:6px;font:400 13px/1.45 Geist;color:#546478;font-style:italic');
        nl.textContent = optionNotes[n];
        list.appendChild(nl);
      }
      card.firstElementChild.addEventListener('click', function () {
        if (custPicked && pickedOption === n) return;
        custPicked = true;
        pickedOption = n;
        if (estSigned) resetCustomerSignature();   // M6-11: the signature was for the other option
        paintCustomerOptions();
      });
      box.appendChild(card);
    });
    paintOptionPrices('est-customer');
    paintCustomerPlan();             // the plan shown is the picked option's own
    // the summary above the cards counts and spans the same options
    var count = valueFor(root, 'Options'), range = valueFor(root, 'Price range');
    var totals = names.map(function (n) { return OPTION_TOTALS[n]; });
    if (count) count.textContent = String(names.length);
    if (range) {
      var lo = Math.min.apply(null, totals), hi = Math.max.apply(null, totals);
      range.textContent = lo === hi ? fmt(lo) : fmt(lo) + ' – ' + fmt(hi);
    }
  }
  /* =========================================================
     Jobs history.

     The board draws it as pills over cards, and almost none of it did
     anything: the period moved a highlight over a list that never changed,
     the dates were three days in a December that has since gone by, and
     "Job Details" was blue text that read like a link and was not one.

     The dates are the technician's own recent days now, so the periods have
     something true to say, and each card carries the one thing a closed job
     still needs — the customer who catches you at the fence.
     ========================================================= */
  var HIST_DAYS = { Today: 0, Week: 7, Month: 31, Quarter: 92, Year: 366, 'All time': 36500 };
  /* QA 16.11: Randy's past visit was dated today, so History said "Completed
     today" over the job still open on Home. The past visits are earlier days;
     what he completes today is added on top from his own jobs (below). */
  var HIST_AGO = [1, 4, 20];                    // yesterday, this week, this month
  var histPeriod = recall('histPeriod', 'Today');     // M4-15 (#64): Today, as the design and the story
  var paintHistory = function () { };
  var histJob = '';
  var histDoneIdx = '', histWhen = '';          // which card the sheet / details were opened from
  var histName = '';                             // QA 16.11 (R-005): History narrowed to one customer from search
  var histReqs = recall('histReqs', {});         // reopen requests on past visits, by customer + date

  (function () {
    var root = byId('history'); if (!root) return;
    var first = sel(root, 'Today')[0];
    var strip = first && first.parentElement;
    var list = $('.sc', root);
    if (!strip || !list) { MISS.push('history :: strip'); return; }

    var cards = $$(':scope > div', list);
    if (cards.length !== HIST_AGO.length) { MISS.push('history :: cards'); return; }

    var MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    function dayLabel(ago) {
      var d = new Date();
      d.setDate(d.getDate() - ago);
      return MONTH[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
    }

    // the board tints the type chips; the screen fills them
    var TYPE_FILL = {
      'Estimate': '#16A34A', 'Maintenance': '#D97706',
      'Demand Service': '#4A6FA5', 'Install': '#6D28D9'
    };
    var rows = [];

    cards.forEach(function (card, i) {
      var head = card.children[0];
      var name = head && head.children[0];
      var date = head && head.children[1];
      var typeRow = card.children[1];
      var badge = typeRow && typeRow.children[1];
      var foot = card.lastElementChild;
      var link = foot && foot.children[0];
      var price = foot && foot.children[1];
      if (!name || !date || !badge || !link || !price) { MISS.push('history :: card ' + i); return; }

      date.textContent = dayLabel(HIST_AGO[i]);

      var t = norm(badge.textContent);
      /* Figma 12.12 (6365:109179): the date over the name, the problem with a
         pale type tag at the right, the address and the phone as plain lines
         between rules, a neutral "Job Details". The ⋮ stays where the design
         has "Ask to reopen" (PM, 11.12: not on the cards). */
      card.className = 'fm-hcard'; card.removeAttribute('style');
      head.className = 'fm-hhead'; head.removeAttribute('style');
      name.removeAttribute('style'); date.removeAttribute('style');
      typeRow.className = 'fm-hrow'; typeRow.removeAttribute('style');
      if (typeRow.children[0]) typeRow.children[0].removeAttribute('style');
      badge.className = 'fm-tag blue'; badge.removeAttribute('style');
      [card.children[2], card.children[3]].forEach(function (r, k) { if (r) { r.className = 'fm-hline' + (k ? ' tel' : ''); r.removeAttribute('style'); } });

      link.className = 'fm-hbtn'; link.removeAttribute('style');
      link.dataset.tap = '1';
      link.dataset.act = 'histDetails';

      var money = norm(price.textContent);
      // QA 16.11 (R-005, p.557): only an undecided estimate shows a range; the others billed one amount
      var DECIDED = { 'Brent Kenzie': '$1,109.00', 'Joseph Lane': '$428.00' };
      if (t !== 'Estimate' && /\u2013|–/.test(money)) money = DECIDED[norm(name.textContent)] || money.split(/\s*[\u2013–]\s*/)[0];
      // on a narrow phone the range used to break mid-number; the label gives
      // way first and the figure stays in one piece
      foot.className = 'fm-hfoot'; foot.removeAttribute('style');
      price.setAttribute('style', 'text-align:right;font:400 14px/1.35 Geist;color:#546478');
      // M4-15 (#63): "Price range" only for an undecided estimate's span;
      // a job with one sum reads "Amount"
      price.innerHTML = '<span>' + (/\u2013|–/.test(money) ? 'Price range: ' : 'Amount: ') + '</span>' +
        '<span data-money style="font:600 14.5px/1.35 Geist;color:#1A2332;white-space:nowrap"></span>';
      $('[data-money]', price).textContent = money;

      var who = norm(name.textContent);
      link.dataset.job = who;
      // M4-15: the job opened from a card is the visit the card shows
      link.dataset.when = dayLabel(HIST_AGO[i]);
      link.dataset.brief = norm(typeRow.children[0] ? typeRow.children[0].textContent : '');
      link.dataset.type = t;
      var kebab = document.createElement('span');
      kebab.className = 'mi';
      kebab.dataset.tap = '1';
      kebab.dataset.act = 'histMenu';
      kebab.dataset.job = who;
      kebab.setAttribute('style', 'font-size:21px;color:#1A2332');
      kebab.textContent = 'more_vert';
      head.appendChild(kebab);

      kebab.dataset.when = dayLabel(HIST_AGO[i]);
      rows.push({ el: card, ago: HIST_AGO[i], name: who });
    });

    /* QA 16.11 (W-19): a job completed on this phone never reached History,
       so it could not be opened or asked to be reopened. Each completed job
       gets its own card, today, on top. */
    var proto = cards[0];
    var PROTO_ADDR = proto ? norm((byIcon(proto, 'place')[0] || {}).nextElementSibling ? byIcon(proto, 'place')[0].nextElementSibling.textContent : '') : '';
    var PROTO_TEL = proto ? norm((byIcon(proto, 'call')[0] || {}).nextElementSibling ? byIcon(proto, 'call')[0].nextElementSibling.textContent : '') : '';
    function doneCards() {
      rows = rows.filter(function (r) { if (r.dyn) r.el.remove(); return !r.dyn; });
      if (!proto || typeof JOBS === 'undefined') return;
      var at = list.firstChild;
      JOBS.forEach(function (j, idx) {
        if (!j.done) return;
        var c = proto.cloneNode(true);
        c.hidden = false;
        $$('[data-awaittag]', c).forEach(function (t) { t.remove(); });
        var head = c.children[0], typeRow = c.children[1];
        head.children[0].textContent = j.name;
        var when = String(j.completedAt || dayLabel(0)).replace(/, \d{1,2}:\d{2}.*$/, '');
        head.children[1].textContent = when;
        if (typeRow.children[0]) typeRow.children[0].textContent = j.brief || '';
        var badge = typeRow.children[1];
        badge.textContent = j.type || 'Demand Service';
        $$('span,div', c).forEach(function (e) {
          if (e.children.length) return;
          var t = norm(e.textContent);
          if (PROTO_ADDR && t === PROTO_ADDR) e.textContent = j.addr || '';
          else if (PROTO_TEL && t === PROTO_TEL) e.textContent = j.phone || '';
        });
        var m = $('[data-money]', c); if (m) { m.textContent = fmt(jobAmount(j)); m.previousElementSibling.textContent = 'Amount: '; }
        $$('[data-act="histDetails"],[data-act="histMenu"]', c).forEach(function (l) {
          l.dataset.job = j.name; l.dataset.doneidx = String(idx); l.dataset.when = when;
          l.dataset.brief = j.brief || ''; l.dataset.type = j.type || '';
        });
        list.insertBefore(c, at);
        rows.push({ el: c, ago: 0, name: j.name, dyn: true });
      });
    }

    /* The period was a segmented control over a list it could not change.
       Pills, the way the board draws them, and they pick what is shown. */
    /* Figma 12.12 (6365:108678): one grey bar — Today, Week, Month, Quarter
       and the ⋮ inside it; the picked one is a blue block. */
    var pills = $$(':scope > div', strip);
    strip.className = 'fm-hseg'; strip.removeAttribute('style');
    pills.forEach(function (p) { p.removeAttribute('style'); });

    var more = document.createElement('div');
    more.dataset.tap = '1';
    more.dataset.go = 'ov-histperiod';
    more.dataset.mode = 'overlay';
    more.className = 'fm-hmore';
    more.innerHTML = '<span class="mi" style="font-size:20px">more_vert</span>';
    strip.appendChild(more);

    // the empty period: a round icon and one bold line, in the middle
    var empty = document.createElement('div');
    empty.className = 'fj-noteempty';
    empty.innerHTML = '<div class="fj-noteic"><span class="mi">work_outline</span></div><span style="text-align:center;padding:0 12px"></span>';
    list.appendChild(empty);

    paintHistory = function () {
      var named = false;
      pills.forEach(function (p) {
        var on = norm(p.textContent) === histPeriod;
        if (on) named = true;
        p.classList.toggle('on', on);
      });
      doneCards();
      var cut = HIST_DAYS[histPeriod];
      if (cut === undefined) cut = 31;
      var shown = 0;
      rows.forEach(function (c) {
        c.el.hidden = c.ago > cut || (!!histName && c.name !== histName);
        if (!c.el.hidden) shown++;
      });
      empty.style.display = shown > 0 ? 'none' : 'flex';
      empty.lastElementChild.textContent = histName ? 'No completed jobs for ' + histName + ' in this period' : 'No completed jobs in this period';
      var nb = $('[data-histname]', root);
      if (!nb) {
        nb = document.createElement('div'); nb.dataset.histname = '1'; nb.dataset.tap = '1';
        nb.setAttribute('style', 'display:flex;align-items:center;gap:8px;margin:0 12px 10px;padding:9px 12px;border-radius:8px;background:#E1E9F4;border:1px solid #9DB4D6;color:#3D5F94;font:500 13.5px/1.2 Geist;flex:none');
        strip.parentElement.insertBefore(nb, strip.nextSibling);
        nb.addEventListener('click', function () { histName = ''; paintHistory(); });
      }
      nb.innerHTML = '<span class="mi" style="font-size:18px">person</span><span style="flex:1"></span><span class="mi" style="font-size:18px">close</span>';
      nb.children[1].textContent = histName;
      toggleDisplay(nb, !!histName);
      // a period the pills cannot name still has to look chosen
      more.classList.toggle('on', !named);
      $$('[data-histperiod]').forEach(function (r) {
        var on = r.dataset.histperiod === histPeriod, ic = $('.mi,.mif', r);
        ic.className = on ? 'mif' : 'mi';
        ic.textContent = on ? 'radio_button_checked' : 'radio_button_unchecked';
      });
    };

    /* Figma 12.12: the title, the icons, the period bar and the list sit in one white card */
    (function () {
      var shell = document.createElement('div'); shell.className = 'fm-hshell';
      var hd = root.firstElementChild;
      while (root.firstChild) shell.appendChild(root.firstChild);
      root.appendChild(shell);
      list.className = 'sc fm-hlist'; list.removeAttribute('style');
      if (!hd || hd === strip) return;
      hd.className = 'fm-hhd'; hd.removeAttribute('style');
      if (hd.firstElementChild) hd.firstElementChild.removeAttribute('style');
      $$('.mi', hd).forEach(function (ic) { ic.removeAttribute('style'); if (norm(ic.textContent) === 'tune') ic.textContent = 'filter_alt'; });
    })();

    strip.addEventListener('click', function (ev) {
      var p = ev.target.closest('div');
      if (!p || pills.indexOf(p) < 0) return;
      ev.stopPropagation();
      histPeriod = norm(p.textContent);
      remember('histPeriod', histPeriod);
      paintHistory();
    }, true);
  })();

  /* QA 16.11 (R-005, p.554): the search was a picture of "Jul" — the field
     took no typing and Julia Robinson opened Randy. It searches the
     customers on his History by name, as he types. */
  (function () {
    var root = byId('hist-search'); if (!root) return;
    var fake = $$('span', root).filter(function (e) { return !e.children.length && norm(e.textContent) === 'Jul'; })[0];
    var box = fake && fake.parentElement; if (!box) { MISS.push('hist-search :: field'); return; }
    $$(':scope > span', box).forEach(function (e) { if (!byIcon(box, 'search').some(function (i) { return i === e; })) e.remove(); });
    var inp = document.createElement('input');
    inp.className = 'inp'; inp.placeholder = 'Customer name';
    inp.setAttribute('style', 'flex:1;border:none;background:none;outline:none;font:500 15.5px/1 Geist;padding:0;height:40px');
    box.appendChild(inp);
    var sc = $('.sc', root);
    var list = sc && sc.children[1];
    function names() {
      var seen = {};
      $$('#history [data-act="histDetails"]').forEach(function (l) { if (l.dataset.job) seen[l.dataset.job] = 1; });
      return Object.keys(seen);
    }
    function paint() {
      if (!list) return;
      $$('[data-go]', sc).forEach(function (e) { e.removeAttribute('data-go'); });   // the board's links to Randy's history
      var q = norm(inp.value).toLowerCase();
      var hits = names().filter(function (n) { return !q || n.toLowerCase().indexOf(q) > -1; });
      list.innerHTML = hits.length ? hits.map(function (n, i) {
        var ini = n.split(' ').map(function (w) { return w.charAt(0); }).join('').slice(0, 2);
        return '<div data-tap="1" data-hsname="' + n + '" style="display:flex;align-items:center;gap:12px;padding:14px' + (i < hits.length - 1 ? ';border-bottom:1px solid #EDF0F5' : '') + '">' +
          '<span style="width:38px;height:38px;border-radius:19px;background:#EBF0F8;color:#4A6FA5;font:600 14px/38px Geist;text-align:center">' + ini + '</span>' +
          '<div style="flex:1;font:500 15.5px/1.2 Geist">' + n + '</div><span class="mi" style="font-size:20px;color:#A9B4C2">north_west</span></div>';
      }).join('') : '<div style="padding:16px;text-align:center;font:400 14px/1.4 Geist;color:#8A97A8">No customer on your History matches</div>';
    }
    inp.addEventListener('input', paint);
    root.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-hsname]');
      var chip = !r && ev.target.closest('.sc span[style*="border-radius:18px"]');
      if (chip) { ev.stopPropagation(); ev.preventDefault(); inp.value = norm(chip.textContent).replace(/^history/, ''); paint(); return; }
      if (!r) return;
      ev.stopPropagation(); ev.preventDefault();
      histName = r.dataset.hsname; inp.value = '';
      go('history', 'replace');
      paintHistory();
    }, true);
    var plainGo = go;
    paint();
    document.addEventListener('click', function (ev) { if (ev.target.closest('#history') && byIcon(byId('history'), 'search').some(function (i) { return i.contains(ev.target); })) setTimeout(function () { paint(); inp.focus(); }, 60); }, true);
  })();

  /* the periods that do not fit on the strip */
  (function () {
    var list = byId('histPeriodList'); if (!list) return;
    ['Today', 'Week', 'Month', 'Quarter', 'Year', 'All time'].forEach(function (p) {
      var r = document.createElement('div');
      r.dataset.tap = '1';
      r.dataset.histperiod = p;
      r.className = 'fg-radio';     // Figma 12.12 (6373:109712): a radio card per period
      r.innerHTML = '<span class="mi">radio_button_unchecked</span><span></span>';
      r.children[1].textContent = p;
      list.appendChild(r);
    });
    list.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-histperiod]'); if (!r) return;
      ev.stopPropagation();
      histPeriod = r.dataset.histperiod;
      remember('histPeriod', histPeriod);
      closeOverlays(false);
      paintHistory();
    }, true);
  })();
  paintHistory();
  seg('pay-apps', ['Zelle', 'Venmo', 'Cash App', 'Bank'], 0, function (i) {
    appsPick = ['Zelle', 'Venmo', 'Cash App', 'Bank transfer'][i] || 'Zelle';
  });
  /* =========================================================
     The money on the payment screens is the job's money.

     They carried the board's own little story — total $3,000, a $1,000
     down payment, $2,000 to collect — while the job in front of the
     technician was worth something else entirely. Two different amounts
     for the same visit, one screen apart, and the one the technician
     reads out to the customer was the wrong one.
     ========================================================= */
  var PAY_SCREENS = ['pay-card', 'pay-cash', 'pay-check', 'pay-apps'];
  var cashInput;             // assigned by the form block above; an initialiser here would reset it
  var payAmount = 0;
  var cashTenders = [];
  var paintTenders = function () { };

  function valueFor(root, label) {
    var l = sel(root, label)[0];
    return l && l.nextElementSibling;
  }
  // the technician is handed notes, not coins — round up to something real
  function tendersFor(due) {
    var up = function (step) { return Math.ceil(due / step) * step; };
    var list = [due, up(50), up(100), up(500)];
    var seen = [], out = [];
    list.forEach(function (v) { if (v > 0 && seen.indexOf(v) < 0) { seen.push(v); out.push(v); } });
    return out.slice(0, 3);
  }

  /* =========================================================
     The invoice.

     Everything on it was the mock-up's: $2,000 due on a $169 job, two
     items called "Item name goes here", and a creation time in 2025 for an
     invoice made a moment ago. The payment screens had already been wired
     to the job, so the technician could watch the amount change between
     one screen and the next.

     One sum, made the way an invoice is made: what the job is worth, plus
     anything done on site beyond it, less whatever was put down.
     ========================================================= */

  function extrasTotal() {
    return extraItems.reduce(function (a, it) { return a + it.price * it.qty; }, 0);
  }
  function extrasCount() {
    return extraItems.reduce(function (a, it) { return a + it.qty; }, 0);
  }
  function invoiceTotal() {
    // M7-2: an issued invoice keeps the total it was made with
    if (typeof state !== 'undefined' && state.inv && state.inv !== 'none' && invFrozen) return invFrozen.total;
    // the extras render before the job list exists, so this is asked early
    var j = (typeof JOBS === 'undefined' ? null : JOBS[jobIdx]) || {};
    var sum = invoiceRows(j).reduce(function (a, r) { return a + r.price; }, 0);
    return Math.round(sum * 100) / 100;
  }

  // an install sold on an earlier job was billed with the sale
  var SALE_JOB = '10301-J01';
  function invNeeded(j) {
    if (typeof j.invNeeded === 'boolean') return j.invNeeded;
    // QA 16.11 (R-008.1, p.793): a prepaid plan visit with nothing beyond the plan gets no invoice, not even $0
    if (planCovered(j)) return false;
    return j.type !== 'Install';
  }
  function planCovered(j) {
    return !!(j && j.plan && j.plan.prepaid && j.plan.visit > 1 && j === JOBS[jobIdx] && invoiceTotal() === 0);
  }
  function paintInvNeeded(j) {
    var fin = byId('fin-empty'); if (!fin) return;
    var row = $('[data-invneed]', fin); if (!row) return;
    var need = invNeeded(j), zero = invoiceTotal() === 0;
    $('[data-invneedsw]', row).innerHTML = switchHtml(need);
    $('[data-invneedt]', row).textContent = need ? 'Invoice needed' : 'No invoice needed for this job';
    $('[data-invneeds]', row).textContent = need
      ? (zero ? 'Nothing billable yet — a $0 invoice closes the call' : 'The invoice bills what is on the job')
      : j.type === 'Install' ? 'Billed on the sale (' + SALE_JOB + ')'
      : planCovered(j) ? 'Prepaid plan visit ' + j.plan.visit + ' of ' + j.plan.of + ' — nothing beyond the plan, so no invoice' : 'The job closes without an invoice';
    var foot = $('[data-finfoot]', fin);
    if (foot) toggleDisplay(foot, need);
    var lbl = $('[data-createlbl]', fin);
    if (lbl) lbl.textContent = zero ? 'Create $0 invoice' : 'Create invoice';
  }
  /* M7-1b / M7-3: what is on the job and on no invoice yet */
  function notInvoiced(j) {
    if (state.inv === 'none') return [];
    return invoiceRows(j).filter(function (r) { return r.price !== 0 || !r.disc; });
  }
  function paintPayScreens() {
    if (typeof JOBS === 'undefined') return;
    syncInvOwner();
    var j = JOBS[jobIdx] || {};
    // an invoice already on the job from before has its lines frozen now
    if (state.inv !== 'none' && state.inv !== 'void' && !invFrozen && JOBS[jobIdx]) freezeInvoice(j, invNo());
    var jobTotal = invoiceTotal();
    // A deposit only counts once the customer has signed for the option it
    // was quoted against. On an estimate nobody bought, no money changed
    // hands, so there is nothing to take off the invoice.
    var paid = 0;   // M7-7b: no deposit is taken off until it is recorded as a payment
    payAmount = Math.max(0, jobTotal - paid - invPaidSoFar);
    PAY_SCREENS.forEach(function (id) {
      var root = byId(id); if (!root) return;
      var total = valueFor(root, 'Total');
      var down = valueFor(root, 'Down payment') || valueFor(root, 'Deposit');
      var downLabel = sel(root, 'Down payment')[0];
      if (downLabel) downLabel.textContent = 'Deposit';
      var due = valueFor(root, 'To be paid');
      if (total) total.textContent = fmt(jobTotal);
      if (down) down.textContent = fmt(paid);
      if (due) due.textContent = fmt(payAmount);
    });
    paintTenders();
    paintCash(payAmount);
    paintInvoice(jobTotal, paid);
    paintEstSection();
    paintBillTo();
    paintInvRows();
    paintVoidRow();
    paintPayPanels();
    paintDetailPanels();
    paintInvNeeded(j);
    var jp = j.plan, fh = $('[data-finhelp]');
    if (fh) fh.textContent = jp && jp.prepaid
      ? 'Prepaid maintenance plan (' + fmt(jp.total) + ', invoiced on visit 1). Visit ' + jp.visit + ' of ' + jp.of + ' is covered — create an invoice only for work beyond the plan.'
      : 'Create the invoice for this job. Items, the approved estimate and payment are added to it.';
  }

  /* The sent screen, before it is sent: a grey CREATED badge, a Sent row
     still open, and a button that says Send rather than Resend. */
  function paintSentState() {
    var root = byId('inv-sent'); if (!root) return;
    var sent = !!invSentAt && state.inv !== 'created';
    var badge = $('[data-invbadge]', root) || $$('span', root).filter(function (e) {
      return !e.children.length && /^(SENT|CREATED)$/.test(norm(e.textContent));
    })[0];
    if (badge) {
      badge.dataset.invbadge = '1';
      var st = invStatus();
      badge.textContent = st.toUpperCase();
      var bs = invStatusStyle(st).match(/color:([^;]+);background:(.+)/);
      badge.style.background = bs[2];
      badge.style.color = bs[1];
    }
    var row = $('[data-sentrow]', root);
    if (!row) {
      $$('div', root).forEach(function (e) {
        if (row || e.children.length !== 1) return;
        var t = [].slice.call(e.childNodes).filter(function (n) { return n.nodeType === 3 && norm(n.nodeValue); })[0];
        if (t && /^(Sent |Not sent yet)/.test(norm(t.nodeValue))) row = e;
      });
      if (row) row.dataset.sentrow = '1';
    }
    if (row) {
      var ic = $('.mi,.mif', row);
      var t = [].slice.call(row.childNodes).filter(function (n) { return n.nodeType === 3 && norm(n.nodeValue); })[0];
      if (ic) {
        ic.className = sent ? 'mif' : 'mi';
        ic.textContent = sent ? 'check_circle' : 'radio_button_unchecked';
        ic.style.color = sent ? '#4A6FA5' : '';
      }
      if (t) t.nodeValue = sent ? 'Sent ' + invSentAt : invMailQ ? 'Emailed after sync · with its final number' : 'Not sent yet';
      row.style.color = sent ? '#546478' : '#A9B4C2';
    }
    var wait = $('[data-waitrow]', root);
    if (!wait) {
      $$('div', root).forEach(function (e) {
        if (wait || e.children.length !== 1) return;
        var tn = [].slice.call(e.childNodes).filter(function (n) { return n.nodeType === 3 && norm(n.nodeValue); })[0];
        if (tn && /^(Awaiting payment|Partly paid)/.test(norm(tn.nodeValue))) wait = e;
      });
      if (wait) wait.dataset.waitrow = '1';
    }
    if (wait) {
      var tw = [].slice.call(wait.childNodes).filter(function (n) { return n.nodeType === 3 && norm(n.nodeValue); })[0];
      var iw = $('.mi,.mif', wait);
      var part = invPaidSoFar > 0;
      if (tw) tw.nodeValue = part ? 'Partly paid · ' + fmt(invPaidSoFar) + ' received, ' + fmt(payAmount) + ' due' : 'Awaiting payment';
      if (iw) { iw.className = part ? 'mif' : 'mi'; iw.textContent = part ? 'incomplete_circle' : 'radio_button_unchecked'; iw.style.color = part ? '#D97706' : ''; }
      wait.style.color = part ? '#546478' : '#A9B4C2';
    }
    var btn = $('[data-sendbtn]', root) || $$('[data-go="ov-inv-share"]', root).filter(function (e) { return byIcon(e, 'send').length; })[0];
    if (btn) {
      btn.dataset.sendbtn = '1';
      [].slice.call(btn.childNodes).forEach(function (n) {
        if (n.nodeType === 3 && norm(n.nodeValue)) n.nodeValue = sent ? 'Resend invoice' : 'Send invoice';
      });
    }
  }

  /* The invoice screens carried the board's numbers and the board's clock. */
  function paintInvoice(total, down) {
    var due = Math.max(0, total - down - invPaidSoFar);
    ['inv-sent', 'inv-paid', 'fin-empty', 'add-empty', 'add-items'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var amount = valueFor(root, 'Amount due') || valueFor(root, 'Amount paid');
      if (amount) amount.textContent = fmt(id === 'inv-paid' ? total - due + due : due);
      if (invNum && (id === 'inv-sent' || id === 'inv-paid')) {
        $$('div,span', root).forEach(function (e) {
          [].slice.call(e.childNodes).forEach(function (n) {
            if (n.nodeType === 3 && /^(INV-\d\d-\d\d-\d+|\d{4,6}-I\d{2,}|\d{4,6}-IXX( · number after sync)?)$/.test(norm(n.nodeValue))) n.nodeValue = invDisplay();
          });
        });
      }
      /* The timeline rows are an icon and one run of text — "Created Oct 7,
         2025, 9:09 AM" is a single text node, label and date together. */
      [['Created', invCreatedAt], ['Sent', invSentAt], ['Paid', invPaidAt]].forEach(function (p) {
        // a paid invoice that was never sent says so, not the board's old date
        if (!p[1] && !(p[0] === 'Sent' && id === 'inv-paid')) return;
        $$('div', root).forEach(function (row) {
          if (row.children.length !== 1) return;
          var t = [].slice.call(row.childNodes).filter(function (n) {
            return n.nodeType === 3 && norm(n.nodeValue);
          })[0];
          if (!t) return;
          var v = norm(t.nodeValue);
          var mine = v.indexOf(p[0] + ' ') === 0 || (p[0] === 'Sent' && /^Not sent/.test(v));
          if (!mine) return;
          t.nodeValue = p[1] ? p[0] + ' ' + p[1] : 'Not sent · paid on the spot — Email sends it';
          row.style.color = p[1] ? '' : '#A9B4C2';
          var ic0 = $('.mi,.mif', row);
          if (ic0 && p[0] === 'Sent') { ic0.className = p[1] ? 'mif' : 'mi'; ic0.textContent = p[1] ? 'check_circle' : 'radio_button_unchecked'; ic0.style.color = p[1] ? '' : '#A9B4C2'; }
        });
      });
    });
    paintExtraCounts();
    paintSentState();
    paintInvLines();
    paintAttach();
  }

  function paintCash(received) {
    var root = byId('pay-cash'); if (!root) return;
    if (cashInput) cashInput.value = received.toFixed(2);
    var change = valueFor(root, 'Change due');
    if (change) change.textContent = fmt(Math.max(0, received - payAmount));
  }

  (function () {
    var root = byId('pay-cash'); if (!root) return;
    cashTenders = tendersFor(2000);               // relabelled properly on every entry
    var chips = ['$2,000', '$2,500', '$3,000'];
    seg('pay-cash', chips, 0, function (i) { paintCash(cashTenders[i] || payAmount); });
    // keep the elements so the labels can follow the job's total
    var els = chips.map(function (c) { return sel(root, c)[0]; });
    paintTenders = function () {
      cashTenders = tendersFor(payAmount);
      els.forEach(function (e, i) {
        if (!e) return;
        var v = cashTenders[i];
        e.hidden = v === undefined;
        if (v !== undefined) e.textContent = '$' + v.toLocaleString('en-US');
      });
    };
  })();

  // Figma 12.12: all eight ready-made periods are radios painted from the period in force
  // (paintPeriodRadios); each row picks through ACT.pickPeriod
  (function () {
    var p = pickState['ov-period-month']; if (!p) return;
    p.pick = 'May';
    p.label = function () { return p.pick + ' ' + p.year(); };
    seg('ov-period-month', ['January', 'February', 'March', 'April', 'May', 'June', 'July',
      'August', 'September', 'October', 'November', 'December'], 4, function (i, label) {
        p.pick = label;
        paintApply('ov-period-month');
      });
    paintApply('ov-period-month');
  })();
  (function () {
    var p = pickState['period-quarter']; if (!p) return;
    p.pick = 'Q2'; p.yearPick = '2024';
    p.label = function () { return p.pick + ' ' + p.yearPick; };
    seg('period-quarter', ['Q1^1', 'Q2^1', 'Q3^1', 'Q4^1'], 1, function (i, label) {
      p.pick = label.split('^')[0];
      paintApply('period-quarter');
    });
    // this screen carries its own list of years rather than a stepper
    seg('period-quarter', ['2025', '2024', '2023', '2022', '2021', '2020', '2019', '2018'], 1,
      function (i, label) { p.yearPick = label; paintApply('period-quarter'); });
    paintApply('period-quarter');
  })();
  (function () {
    var p = pickState['period-week']; if (!p) return;
    p.pick = 'Week 13';
    p.label = function () { var y = p.year(); return p.pick + (y ? ' · ' + y : ''); };
    var wkLabels = ['Week 11^1', 'Week 12^1', 'Week 13^1', 'Week 14^1', 'Week 15^1', 'Week 16^1',
      'Week 17^1', 'Week 18^1', 'Week 19^1', 'Week 20^1', 'Week 21^1', 'Week 22^1'];
    var wkRoot = byId('period-week');
    var wkEls = wkLabels.map(function (l) { return wkRoot && sel(wkRoot, l)[0]; });
    /* Nov 5 (Marek): show the dates, not week numbers — "Mar 25 – 31", not
       "Week 13". Each entry is the whole row (the ^1); its first span is the
       week number, the second the dates. */
    function datesOf(row) { return row && row.children[1] ? norm(row.children[1].textContent) : ''; }
    seg('period-week', wkLabels, 2, function (i) {
      p.pick = datesOf(wkEls[i]) || p.pick;
      // the design set the picked row's dates in bold; the bold follows the pick
      wkEls.forEach(function (row, k) {
        if (row && row.children[1]) { row.children[1].style.fontWeight = k === i ? '600' : '500'; row.children[1].style.color = k === i ? '#1A2332' : '#546478'; }
      });
      paintApply('period-week');
    });
    wkEls.forEach(function (row) { if (row && row.firstElementChild) row.firstElementChild.style.display = 'none'; });
    p.pick = datesOf(wkEls[2]) || p.pick;
    paintApply('period-week');
  })();
  // every Good / Attention / Immediate row on every Report Card screen — the
  // System Analysis rows had never been wired; only their sub-tabs were
  ['rc-section', 'rc-furnace', 'rc-condenser', 'rc-refrigerant'].forEach(ratingRows);
  paintRcBadges();
  // Furnace / Condenser / Refrigerant were three screens carrying a copy of
  // the control each. One control now, swapping bodies inside the open section.
  var rcSysPick = function () { };
  seg('rc-furnace', ['Furnace', 'Condenser', 'Refrigerant'], 0, function (i) { rcSysPick(i); });

  /* checkbox / switch toggles */
  iconToggle('rc-customer', '@check_box_outline_blank', 'check_box_outline_blank', 'check_box', '#A9B4C2', '#4A6FA5');
  iconToggle('rc-refrigerant', '@check_box', 'check_box', 'check_box_outline_blank', '#16A34A', '#A9B4C2');
  /* =========================================================
     The history filter.

     A two-handled slider is a poor way to ask for money on a phone: the
     thumbs are 24px apart at the bottom of the range, where most jobs are,
     and a technician who knows they are looking for something over two
     thousand has to drag for it. Two fields take the answer directly, and
     the range above them says what was understood.

     The statuses were pills that looked like buttons; three of them, any
     number selectable, which is a checkbox.
     ========================================================= */
  var resetPrice = function () { };
  /* Marek, Oct 21 + OD-14: follow-ups are Pro, so the filter has no
     switch for them; the estimate statuses are the web app's; and the job
     type is a filter of its own in Core. Each group is a set of
     checkboxes, any number ticked. */
  var resetChips = (function () {
    var root = byId('hist-filters'); if (!root) return function () { };
    var GROUPS = [
      // the web's five statuses, as the design lists them ("Updated" was asked for here and is not one — the group fell through)
      { labels: ['Draft', 'Sent', 'Approved', 'Declined', 'Changes requested'], on: { Sent: true, Approved: true } },
      { labels: ['Demand Service', 'Maintenance', 'Estimate', 'Install'], on: {} }
    ];
    var all = [];
    function paint(b, on) {
      b.dataset.on = on ? '1' : '0';
      // Figma 12.12 (6373:110185): each option is a bordered row with a square checkbox
      b.className = 'fg-radio fm-check'; b.removeAttribute('style');
      b.innerHTML = '<span class="' + (on ? 'mif' : 'mi') + '">' +
        (on ? 'check_box' : 'check_box_outline_blank') + '</span><span></span>';
      b.lastElementChild.textContent = b.dataset.label;
    }
    GROUPS.forEach(function (g) {
      var boxes = g.labels.map(function (l) { return sel(root, '~' + l)[0] || sel(root, l)[0]; });
      if (boxes.some(function (b) { return !b; })) { MISS.push('hist-filters :: ' + g.labels[0]); return; }
      boxes[0].parentElement.setAttribute('style', 'display:flex;flex-direction:column');
      boxes.forEach(function (b, i) {
        b.dataset.label = g.labels[i];
        b.dataset.tap = '1';
        b.dataset.start = g.on[g.labels[i]] ? '1' : '';
        paint(b, !!b.dataset.start);
        b.addEventListener('click', function (ev) {
          ev.stopPropagation();
          paint(b, b.dataset.on !== '1');
        }, true);
        all.push(b);
      });
    });
    return function () { all.forEach(function (b) { paint(b, !!b.dataset.start); }); };
  })();

  (function () {
    var root = byId('hist-filters'); if (!root) return;
    var title = sel(root, 'Price range')[0];
    var head = title && title.parentElement;
    var card = head && head.parentElement;
    var value = head && head.children[1];
    if (!card || !value || card.children.length < 3) { MISS.push('hist-filters :: price'); return; }

    // the slider and the two numbers printed under it both go
    card.removeChild(card.children[2]);
    card.removeChild(card.children[1]);

    /* M4-15b (#66): a two-handle slider, as in Figma, from $0 to the
       largest amount of the period rounded up to the next $1,000 */
    function periodMax() {
      var top = 0;
      $$('#history [data-money]').forEach(function (e) {
        if (e.closest('[hidden]')) return;
        (norm(e.textContent).match(/\$[\d,]+(\.\d\d)?/g) || []).forEach(function (m) { top = Math.max(top, parseFloat(m.replace(/[$,]/g, ''))); });
      });
      return Math.max(1000, Math.ceil(top / 1000) * 1000);
    }
    var MIN = 0, MAX = periodMax();
    var row = document.createElement('div');
    row.setAttribute('style', 'position:relative;height:36px;margin:6px 4px 2px');
    var RANGE = 'position:absolute;left:0;right:0;top:8px;width:100%;margin:0;background:none;pointer-events:none;-webkit-appearance:none;appearance:none;accent-color:#4A6FA5';
    row.innerHTML = '<div style="position:absolute;left:0;right:0;top:17px;height:2px;border-radius:1px;background:#DDE3EE"></div>' +
      '<div data-pfill style="position:absolute;top:17px;height:2px;border-radius:1px;background:#4A6FA5"></div>' +
      '<input data-pmin type="range" step="100" style="' + RANGE + '">' +
      '<input data-pmax type="range" step="100" style="' + RANGE + '">' +
      '<style>#hist-filters input[type=range]::-webkit-slider-thumb{pointer-events:auto;-webkit-appearance:none;width:18px;height:18px;border-radius:9px;background:#4A6FA5;border:2px solid #4A6FA5;box-shadow:0 1px 3px rgba(0,0,0,.2)}' +
      '#hist-filters input[type=range]::-moz-range-thumb{pointer-events:auto;width:14px;height:14px;border-radius:9px;background:#4A6FA5;border:2px solid #4A6FA5}</style>';
    card.appendChild(row);
    var ends = document.createElement('div');
    ends.setAttribute('style', 'display:flex;justify-content:space-between;font:500 12px/1 Geist;color:#8A97A8;margin:2px 4px 0');
    card.appendChild(ends);

    var lo = $('[data-pmin]', row), hi = $('[data-pmax]', row), fill = $('[data-pfill]', row);
    function money(n) { return '$' + Number(n).toLocaleString('en-US'); }
    function setMax() {
      MAX = periodMax();
      [lo, hi].forEach(function (e) { e.min = MIN; e.max = MAX; });
      ends.innerHTML = '<span>' + money(MIN) + '</span><span>' + money(MAX) + '</span>';
    }
    function paint(ev) {
      var a = +lo.value, b = +hi.value;
      // the handles never cross: the one being dragged stops at the other
      if (a > b) { if (ev && ev.target === lo) lo.value = a = b; else hi.value = b = a; }
      value.textContent = money(a) + ' – ' + money(b);
      value.style.color = '#1A2332';
      fill.style.left = (a / MAX * 100) + '%'; fill.style.right = (100 - b / MAX * 100) + '%';
    }
    [lo, hi].forEach(function (e) { e.addEventListener('input', paint); });
    resetPrice = function () { setMax(); lo.value = MIN; hi.value = MAX; paint(); };
    resetPrice();
    // the period on History sets the top, so it is read again on the way in
    var hf = byId('hist-filters');
    new MutationObserver(function () {
      if (!hf.classList.contains('on')) return;
      var was = MAX, keepLo = +lo.value, atTop = +hi.value >= was;
      setMax();
      lo.value = Math.min(keepLo, MAX);
      hi.value = atTop ? MAX : Math.min(+hi.value, MAX);   // a handle left at the top stays at the top
      paint();
    })
      .observe(hf, { attributes: true, attributeFilter: ['class'] });
  })();

  /* Figma 12.12 (6373:110185): Filter is a sheet over History — the title
     and an X, the groups as cards, "Reset filters" and "Apply" at the foot. */
  (function () {
    var root = byId('hist-filters'); if (!root) return;
    var kids = $$(':scope > div', root), head = kids[0], body = kids[1], foot = kids[2];
    var x = head && byIcon(head, 'close')[0];
    var reset = head && sel(head, 'Reset')[0];
    var apply = foot && foot.firstElementChild;
    if (!x || !reset || !apply || !body) { MISS.push('hist-filters :: reset'); return; }
    var sheet = document.createElement('div'); sheet.className = 'fg-sheet';
    sheet.innerHTML = '<div class="fg-grip"><div></div></div>';
    while (root.firstChild) sheet.appendChild(root.firstChild);
    root.appendChild(sheet);
    head.className = 'fg-sheethead fg-inset'; head.removeAttribute('style');
    var ttl = $$('span', head).filter(function (e) { return e !== x && e !== reset; })[0];
    if (ttl) { ttl.className = 'fg-sheettitle'; ttl.removeAttribute('style'); }
    x.className = 'mi fg-x'; x.removeAttribute('style'); x.dataset.back = ''; x.dataset.tap = '1';
    x.setAttribute('role', 'button'); x.setAttribute('aria-label', 'Close');
    head.appendChild(x);
    body.className = 'sc fm-fbody'; body.removeAttribute('style');
    foot.className = 'fg-sheetfoot fj-foot2 fm-ffoot'; foot.removeAttribute('style');
    reset.className = 'fg-textbtn2'; reset.removeAttribute('style'); reset.textContent = 'Reset filters';
    foot.insertBefore(reset, apply);
    apply.className = 'fg-primary'; apply.removeAttribute('style'); apply.textContent = 'Apply';
  })();
  switches('rc-tech');
  var resetSwitches = switches('hist-filters');

  /* US-M03-5 — work-type filter; picking one relabels the chip on Home */
  (function () {
    var chip = sel(byId('home'), '~Demand Service')[0];
    // runs before the KPI block below, so the list is spelled out here too
    var TYPES = ['All work types', 'Demand Service', 'Maintenance', 'Estimate', 'Install'];
    kpiType = recall('kpiType', 'All work types');
    var pickType = seg('ov-worktype', TYPES.map(function (t) { return '~' + t; }), 1, function (i, label) {
      kpiType = TYPES[i]; remember('kpiType', kpiType);
      if (chip) chip.childNodes[0].nodeValue = TYPES[i];
      paintKPI();
      setTimeout(back, 240);
      toast(i === 0 ? 'Showing every work type' : 'Filtered to ' + TYPES[i], 'filter_alt');
    });
    if (pickType) pickType(Math.max(0, TYPES.indexOf(kpiType)));
    if (chip) chip.childNodes[0].nodeValue = kpiType;
  })();

  /* US-M05-2 — the closeout's "need to go back" reveals which department */
  switches('closeout', function (el, isOn) {
    if (el.id !== 'ntgbSwitch') return;
    var who = byId('ntgbWho');
    if (who) who.hidden = !isOn;
    if (!isOn) ntgbWho = '';
  });
  (function () {
    var chips = $$('[data-ntgb]', byId('closeout'));
    if (chips.length < 2) return;
    var ON = chips[0].getAttribute('style'), OFF = chips[1].getAttribute('style');
    var ON_STYLE = 'font:600 13px/1 Geist;color:#fff;background:#4A6FA5;border-radius:18px;padding:10px 14px';
    clearNtgbChips = function () {
      chips.forEach(function (o) { o.setAttribute('style', OFF); });
    };
    chips.forEach(function (c) {
      c.dataset.tap = '1';
      c.addEventListener('click', function () {
        ntgbWho = norm(c.textContent);
        chips.forEach(function (o) { o.setAttribute('style', o === c ? ON_STYLE : OFF); });
      });
    });
  })();

  /* =========================================================
     The closeout, filled in from what the app already knows.

     It shipped with the mock-up's answers baked in: two thousand dollars
     in the amount box, "collected on site" already on, "presentation
     given" already on, and a department already chosen for the go-back.
     Every one of those is a claim about the visit, pre-answered, on a
     form whose whole point is that dispatch stops getting empty notes.
     A pre-answered form is worse than an empty one — nobody reads a
     field that is already filled.

     So the app fills in only what it can actually know: the amount from
     the job, the method from the payment that was taken, the two
     switches from whether those things happened, and "chose" from the
     option the customer signed. Anything it cannot know is left blank.
     ========================================================= */
  var PAY_LABEL = {
    'pay-card': 'Credit Card', 'pay-cash': 'Cash',
    'pay-check': 'Check', 'pay-apps': 'Zelle / Venmo / Cash App'
  };

  function forceSwitch(el, on) {
    if (!el) return;
    if (el.dataset.on === (on ? '1' : '0')) return;
    el.click();                 // through the wired handler, so state stays true
  }

  function soldSummary(j) {
    if (!j || !j.sold) return '';
    var names = (j.items || []).filter(function (it) { return it.from === 'estimate'; })
      .map(function (it) { return (it.qty > 1 ? it.qty + ' × ' : '') + it.name; });
    return j.sold.option + ' — ' + fmt(j.sold.total) +
      (names.length ? ' (' + names.join(', ') + ')' : '');
  }

  /* An install is sold when the signed option carries installation work —
     that is the crew's job, and they arrive with nothing but these notes. */
  function installSold(j) {
    if (!j) return false;
    if (j.type === 'Install' && j.sold) return true;
    return (j.items || []).some(function (it) {
      return it.from === 'estimate' && it.cat === 'Installation';
    });
  }

  function paintCloseout() {
    var root = byId('closeout'); if (!root) return;
    var j = JOBS[jobIdx] || {};

    var amount = byId('coAmount');
    var total = j.sold ? j.sold.total : jobItemsTotal(j);
    if (amount && !amount.dataset.touched) amount.value = total ? fmt(total) : '';

    var method = byId('coMethod');
    if (method && method.firstChild) {
      method.firstChild.nodeValue = payMethod || 'Not collected';
    }
    forceSwitch(byId('coCollected'), state.inv === 'paid');
    forceSwitch(byId('coPresented'), estPresented);

    // 3 · Chose — the option the customer put their name to
    var chose = $$('#closeout .co-f')[2];
    if (chose && !chose.value) chose.value = soldSummary(j);

    paintInstall();
  }

  function paintInstall() {
    var card = byId('coInstall'); if (!card) return;
    var need = installSold(JOBS[jobIdx]);
    card.hidden = !need;
    if (!need) return;
    var photos = byId('coPhotoState');
    if (photos) {
      photos.textContent = photosThisVisit
        ? photosThisVisit + ' ' + plural(photosThisVisit) + ' on this visit'
        : 'None taken on this visit';
    }
    var state_ = byId('coInstallState');
    var missing = installMissing();
    if (state_) {
      var ok = !missing.length;
      state_.textContent = ok ? 'Ready for the crew' : 'Incomplete';
      state_.setAttribute('style', 'font:600 11.5px/1 Geist;border-radius:5px;padding:5px 8px;' +
        (ok ? 'color:#15803D;background:#E8F6ED;border:1px solid #B6E3C6'
            : 'color:#B45309;background:#FEF3E2;border:1px solid #F3D9AE'));
    }
  }

  function installMissing() {
    return [];   // 16.11: the old close-out fields no longer count — the install template is the seller's (itNeedsHint)
    if (!installSold(JOBS[jobIdx])) return [];
    var gaps = [];
    [['coScope', 'the scope'], ['coSite', 'site conditions'], ['coParts', 'the parts list']]
      .forEach(function (p) {
        var el = byId(p[0]);
        if (el && !el.value.trim()) gaps.push(p[1]);
      });
    if (!photosThisVisit) gaps.push('a photo');
    return gaps;
  }

  /* The department has to be named, or the go-back lands on nobody's desk. */
  var ntgbWho = '';
  var clearNtgbChips = function () { };

  /* The form's text is wiped when a job closes, but its switches were not,
     so the next job opened with the last one's answers still set — "need to
     go back" on, against a customer it was never about. */
  function resetNtgb() {
    ntgbWho = '';
    clearNtgbChips();
    forceSwitch(byId('ntgbSwitch'), false);
    var who = byId('ntgbWho');
    if (who) who.hidden = true;
  }

  function ntgbOn() {
    var sw = byId('ntgbSwitch');
    return !!sw && sw.dataset.on === '1';
  }

  /* The closeout is typed on site, often with the app going in and out of the
     pocket — every keystroke is kept. */
  (function () {
    var fields = $$('#closeout .co-f');
    var saved = recall('closeout', []);
    fields.forEach(function (f, i) {
      if (saved[i] !== undefined && saved[i] !== null) f.value = saved[i];
      f.addEventListener('input', function () {
        remember('closeout', fields.map(function (x) { return x.value; }));
      });
    });
  })();

  /* US-M13-2 — Reset puts the filter sheet back to its defaults */
  ACT.filtersReset = function () {
    if (resetChips) resetChips();
    if (resetSwitches) resetSwitches();
    resetPrice();
    toast('Filters reset', 'restart_alt');
  };

  /* =========================================================
     Items, and groups of items.

     Marek, Sep 10: a small item carries basic information and nothing
     more — what it is (type), where it belongs (category), what the
     customer pays, and what it costs us. The cost has to stay readable in
     parts, because compensation splits into labour and commission and
     workers' comp is priced off labour alone. A packaged item that says
     "cost $200" and stops there can never be taken apart again.

     There are no item groups: a job that needs labour, several materials,
     equipment and a permit fee gets them as separate lines, entered one
     by one. That keeps every cost readable on its own, which was the
     point of the split in the first place.
     ========================================================= */
  var ITEM_TYPE = {
    service: ['Service', '#4A6FA5', '#EBF0F8'],
    material: ['Material', '#B45309', '#FEF3E2'],
    equipment: ['Equipment', '#6D28D9', '#F0EAFB'],
    admin: ['Admin fee', '#546478', '#F1F4F9'],
    asset: ['Asset use', '#0E7490', '#E4F3F7']
  };

  /* price is what the customer pays. `labor` is what the technician earns
     on it — theirs to see. `supply` is what we pay someone else, and it
     never appears on this device. */
  var ITEMS = {};
  var BY_NAME = {};
  [
    // the catalog's own singles, at the design's prices
    ['SV-2001', 'AC Tune-Up', 'service', 'Maintenance', 129, 45, 0],
    ['SV-2002', 'Blower Motor Repair', 'service', 'Repair', 350, 90, 60],
    ['SV-2003', 'Duct Cleaning', 'service', 'Maintenance', 450, 150, 0],
    ['SV-2004', 'Condenser Coil Cleaning', 'service', 'Maintenance', 250, 70, 0],
    ['SV-2005', 'Capacitor Replacement', 'service', 'Repair', 180, 40, 35],
    ['SV-2006', 'Thermostat Calibration', 'service', 'Diagnostic', 90, 35, 0],
    ['SV-2007', 'Diagnostic Call', 'service', 'Diagnostic', 89, 30, 0],
    ['EQ-2001', 'Air Handler Replacement', 'equipment', 'Installation', 2800, 260, 1680],
    ['MT-2001', 'Attic Insulation Top-Up', 'material', 'Installation', 1800, 180, 900],
    ['MT-2002', 'HVAC Filter Replacement', 'material', 'Maintenance', 40, 8, 14],
    // the parts a package is built from
    ['SV-3001', 'System installation labour', 'service', 'Installation', 1200, 300, 0],
    ['SV-3002', 'Compressor replacement labour', 'service', 'Repair', 500, 100, 0],
    ['SV-3003', 'Duct cleaning labour, 2 techs', 'service', 'Maintenance', 380, 160, 0],
    ['MT-3101', 'Condensing unit, 3-ton 16 SEER', 'material', 'Installation', 2100, 0, 1450],
    ['MT-3102', 'Line set, 3/8" × 25 ft', 'material', 'Installation', 180, 0, 96],
    ['MT-3103', 'Refrigerant R-410A, 8 lb', 'material', 'Installation', 240, 0, 120],
    ['MT-3104', 'Compressor, scroll 3-ton', 'material', 'Repair', 380, 0, 210],
    ['MT-3105', 'Refrigerant R-410A, 4 lb', 'material', 'Repair', 120, 0, 60],
    ['MT-3106', 'Register & vent sanitiser', 'material', 'Maintenance', 45, 0, 22],
    ['EQ-3201', 'Air handler, variable speed', 'equipment', 'Installation', 1450, 0, 980],
    ['AD-3301', 'County permit fee', 'admin', 'Installation', 175, 0, 175],
    ['AD-3302', 'Manager discount', 'admin', 'Repair', -50, 0, 0],
    ['AD-3303', 'Coupon — $25 off', 'admin', 'Repair', -25, 0, 0],
    ['AD-3304', 'Permit fee', 'admin', 'Installation', 175, 0, 175],
    ['AS-3401', 'Crane, 1 hour', 'asset', 'Installation', 320, 0, 210],
    ['AS-3402', 'Negative-air machine, 3 hours', 'asset', 'Maintenance', 135, 0, 60]
  ].forEach(function (r) {
    ITEMS[r[0]] = { sku: r[0], name: r[1], type: r[2], cat: r[3], price: r[4], labor: r[5], supply: r[6] };
    BY_NAME[r[1]] = ITEMS[r[0]];
  });

  /* A line on a job. Every item carries its own type and category, and its
     own two numbers — what the customer pays and what the technician earns
     on it. There are no groups: multiple items are entered one by one, which
     is what the product does. */
  function jobLine(sku, qty, from) {
    var it = ITEMS[sku];
    if (!it) return { sku: sku, name: sku, type: 'material', cat: '', price: 0, labor: 0, qty: qty || 1, from: from || 'job' };
    return {
      sku: it.sku, name: it.name, type: it.type, cat: it.cat,
      price: it.price, labor: it.labor, qty: qty || 1, from: from || 'job'
    };
  }

  function typeChip(type, small) {
    var t = ITEM_TYPE[type] || ITEM_TYPE.material;
    return '<span style="font:600 ' + (small ? '10' : '10.5') + 'px/1 Geist;color:' + t[1] +
      ';background:' + t[2] + ';border-radius:4px;padding:4px 6px;white-space:nowrap">' + t[0] + '</span>';
  }

  /* The one catalog serves two destinations: the option a technician is
     building, and the job itself. Which one is set by the button that
     opened it, not guessed from the screen underneath. */
  var catalogTarget = 'option';

  /* catalogs + steppers */
  var estCatalog = catalog('est-catalog');
  var addCatalog = catalog('add-catalog');

  /* =========================================================
     Items ticked in the catalog land in the option being built, with a
     working qty and a summary that adds up. Done used to just navigate
     back and the option stayed empty.
     ========================================================= */
  var optionItems = recall('optionItems', []);       // a half-built option survives a reload
  var addedOptions = recall('addedOptions', []);     // options the tech added beyond A/B/C
  var optItemsBox = null, optEmptyState = null, optSummary = null, optSaveBtn = null;

  /* The design draws this Save greyed out — that's the empty-option state,
     not decoration. It stays off until the option has something in it. */
  var SAVE_OFF = 'height:42px;padding:0 20px;display:flex;align-items:center;' +
    'background:#EDF0F5;color:#A9B4C2;border-radius:9px;font:600 14.5px/1 Geist';
  var SAVE_ON = 'height:42px;padding:0 20px;display:flex;align-items:center;' +
    'background:#4A6FA5;color:#fff;border-radius:9px;font:600 14.5px/1 Geist';
  function paintOptionSave() {
    if (!optSaveBtn) return;
    var ready = optionItems.length > 0;
    // Figma 12.12 ("add option"): Save is in the sheet's footer, pale until there is an item
    optSaveBtn.removeAttribute('style');
    optSaveBtn.className = 'fg-primary' + (ready ? '' : ' fg-off');
    optSaveBtn.dataset.ready = ready ? '1' : '';
  }
  (function () {
    var root = byId('est-new-option'); if (!root) return;
    var heading = sel(root, 'Option items')[0];
    optItemsBox = heading && heading.parentElement;
    optEmptyState = heading && heading.nextElementSibling;
    /* "Add new items" was drawn inside the empty state, so the moment the
       first item landed the empty state was hidden and the way to add a
       second went with it. The button is not part of the empty state — it
       is how the list grows — so it sits outside it. */
    var addItems = optEmptyState && sel(optEmptyState, '@add^1')[0];
    if (addItems) optItemsBox.insertBefore(addItems, optEmptyState.nextSibling);
    else MISS.push('est-new-option :: add new items');
    optSummary = {
      count: valueNextTo(root, '# of items'),
      monthly: valueNextTo(root, 'Monthly payment'),
      total: valueNextTo(root, 'Total')
    };
    optSaveBtn = sel(root, 'Save')[0];
    if (!optItemsBox || !optEmptyState || !optSummary.count || !optSaveBtn) MISS.push('est-new-option :: items');
    renderOptionItems();          // shows whatever was in progress before the reload
  })();

  function valueNextTo(root, label) {
    var l = sel(root, label)[0];
    return l && l.nextElementSibling;
  }

  /* The technician discounts a job at the kitchen table, with the customer
     watching. "Adjust the price" opened a screen of its own that had to be
     come back from; it is one slider, so it is a slider, under the thumb
     that tapped it. */
  var optAdjust = 0;                       // kept for anything still reading it
  var optRevised = null;                   // the price the technician typed, if any
  var optDisc = 0;                          // M6-7: the Discount line's amount — it is what is kept
  var optDiscKept = false;                  // lines changed since the price was typed
  var adjMsg = null;                        // a refusal of what was typed
  function optionBase() {
    return Math.round(optionItems.reduce(function (a, it) { return a + lineGross(it); }, 0) * 100) / 100;
  }
  function optionTax() { return optionItems.reduce(function (a, it) { return a + lineTax(it); }, 0); }
  // the app already has an optionTotal() that reads a card; this one is the
  // option being built, after whatever the slider did to it
  function optionAdjusted() {
    // a revised price only ever comes down from the list — up is not a discount
    var b = optionBase();
    if (optDisc > 0.004 && b - optDisc > 0.004) return Math.round((b - optDisc) * 100) / 100;
    return b;
  }

  function paintOptionSummary() {
    paintAdjustVisible();
    paintAdjust();
    var total = optionAdjusted();
    var n = optionItems.reduce(function (a, it) { return a + it.qty; }, 0);
    if (optSummary.count) optSummary.count.textContent = String(n);
    if (optSummary.monthly) optSummary.monthly.textContent = fmt(monthlyFor(total));
    if (optSummary.total) optSummary.total.textContent = fmt(total);
  }

  /* Marek, Oct 12: at the table he types the price he is giving, not a
     percentage — the app shows the list price, the revised price, and the
     saving it works out to. */
  /* QA 16.11 (R-007.3, p.691–697): Adjust price is a permission of the role,
     off for Employee by default; the company turned it on for Marek. Without
     it there is no new price, and no discount or coupon line either. */
  var canAdjust = recall('canAdjust', true);
  var NO_ADJUST = 'Your role can’t change prices — the office turns on Adjust price in the web app';
  function paintAdjust() {
    var list = byId('adjList'), inp = byId('adjPrice'), sav = byId('adjSave');
    if (!list || !inp || !sav) return;
    inp.disabled = !canAdjust; inp.style.opacity = canAdjust ? '' : '.5';
    if (!canAdjust) { list.textContent = fmt(optionBase()); inp.value = ''; sav.textContent = NO_ADJUST; sav.style.color = '#8A97A8'; return; }
    var base = optionBase(), now = optionAdjusted();
    var tx = optionTax();
    list.textContent = fmt(base) + (tx ? ' · incl. ' + fmt(tx) + ' tax' : '');
    if (document.activeElement !== inp) inp.value = optDisc > 0.004 ? now.toFixed(2) : '';
    inp.placeholder = '0.00';
    if (adjMsg) { sav.textContent = adjMsg[0]; sav.style.color = adjMsg[1]; }
    else if (optDisc > 0.004 && optDiscKept) { sav.textContent = 'Discount kept at −' + fmt(optDisc) + ' · new total ' + fmt(now) + ' (list ' + fmt(base) + ')'; sav.style.color = '#B45309'; }
    else if (optDisc > 0.004) { sav.textContent = 'List ' + fmt(base) + ' · Discount −' + fmt(optDisc) + ' (' + Math.round(optDisc / base * 100) + '%) · New total ' + fmt(now) + ' · item prices stay as listed'; sav.style.color = '#16A34A'; }
    else { sav.textContent = ''; sav.style.color = '#8A97A8'; }
  }

  /* It was a button, then a sheet over the numbers it changes, then a link
     that had to be tapped before the slider existed. It is a section of the
     form, like Option items and Summary are: the same heading, and it
     appears when there is an item to price. */
  var adjustBox = null, adjustHead = null;
  (function () {
    var root = byId('est-new-option'); if (!root) return;
    var btn = sel(root, '~Adjust the price')[0] || sel(root, 'Adjust the price')[0];
    var sum = sel(root, 'Summary')[0];
    if (!btn) { MISS.push('est-new-option :: adjust'); return; }
    btn.setAttribute('style', (sum && sum.getAttribute('style')) ||
      'font:600 16px/1 Geist;margin-bottom:10px');
    btn.style.marginTop = '20px';
    btn.innerHTML = '';
    btn.textContent = 'Adjust the price';
    btn.removeAttribute('data-act');
    btn.removeAttribute('data-tap');
    btn.removeAttribute('data-go');
    btn.removeAttribute('data-mode');
    adjustHead = btn;

    adjustBox = document.createElement('div');
    /* Figma 12.12 ("add option"): the list price, then "Revised price" over
       a plain field. What the typed price does — the discount, or why it
       is refused — is the line under the field; there is no line while the
       price is the list price. */
    adjustBox.className = 'fe-card fe-adjust';
    adjustBox.innerHTML =
      '<div class="fe-adjrow"><span>List price</span><b id="adjList">$0.00</b></div>' +
      '<div class="fj-lb">Revised price</div>' +
      '<div class="fe-money"><span>$</span><input id="adjPrice" class="fj-inp" inputmode="decimal" placeholder="0.00"></div>' +
      '<div id="adjSave" class="fe-adjmsg"></div>';
    btn.parentElement.insertBefore(adjustBox, btn.nextElementSibling);

    var inp = $('#adjPrice', adjustBox);
    inp.addEventListener('input', function () {
      var raw = String(inp.value).trim().replace(/^\$/, '');
      if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(raw)) raw = raw.replace(/,/g, '');
      var base = optionBase(), RED = '#DC2626';
      optDiscKept = false; adjMsg = null;
      if (!raw) { optRevised = null; optDisc = 0; }
      else if (!/^-?\d+(\.\d{1,2})?$/.test(raw)) adjMsg = ['Enter the price in dollars and cents, for example 900.00', RED];
      else {
        var v = parseFloat(raw);
        if (v <= 0) adjMsg = ['The new price must be above $0.00', RED];
        else if (v > base + 0.005) adjMsg = ['New price must be lower than the list price; to charge more, add an item to the option', RED];
        else if (Math.abs(v - base) < 0.005) { optRevised = null; optDisc = 0; adjMsg = ['Back to list price', '#8A97A8']; }
        else { optRevised = v; optDisc = Math.round((base - v) * 100) / 100; }
      }
      paintAdjust();
      paintOptionSummary();
    });
    paintAdjustVisible();
  })();

  /* The warranty line sits under the price, in the option's own form.
     As the web draws it: three short, optional fields — a label, a title
     and a detail, 20 / 24 / 36 characters — typed on this option; with
     no title and no detail nothing is printed. */
  (function () {
    var root = byId('est-new-option'); if (!root || !adjustBox) return;
    var box = document.createElement('div');
    // Figma 12.12 ("add option"): three plain fields named by their placeholders
    var WPH = { label: 'Label', title: 'Title', detail: 'Details' };
    box.innerHTML = '<div class="fj-lb" style="margin-bottom:4px">Warranty</div>' +
      '<div class="fj-hint">Optional · printed at the bottom of this option</div>' +
      WARRANTY_FIELDS.map(function (f) {
        return '<input data-warranty-field="' + f.key + '" class="fj-inp fe-winp" maxlength="' + f.max + '" placeholder="' + WPH[f.key] + '">';
      }).join('');
    adjustBox.insertAdjacentElement('afterend', box);
    warrantyField = {};
    WARRANTY_FIELDS.forEach(function (f) {
      var inp = $('[data-warranty-field="' + f.key + '"]', box);
      warrantyField[f.key] = inp;
      inp.addEventListener('input', paintWarrantyCounts);
    });
    fillWarranty(NEW_WARRANTY);
  })();

  // nothing to discount until something has a price
  function paintAdjustVisible() {
    var on = optionItems.length > 0;
    toggleDisplay(adjustHead, on);
    toggleDisplay(adjustBox, on);
  }

  function renderOptionItems() {
    if (!optItemsBox) return;
    $$('[data-optitem]', optItemsBox).forEach(function (e) { e.remove(); });
    toggleDisplay(optEmptyState, !optionItems.length);
    /* Figma 12.12 ("add option"): the items in one card, a divider between
       them — the name and the line's price, the SKU, category and the type
       as a coloured dot-word, then − 2 + in three boxes and a red bin: the
       same row the job's Items card has. */
    var list = $('[data-optlist]', optItemsBox);
    if (!list) {
      list = document.createElement('div');
      list.dataset.optlist = '1'; list.className = 'fe-card fe-optlist';
      optItemsBox.insertBefore(list, optEmptyState);
    }
    toggleDisplay(list, optionItems.length > 0);

    optionItems.forEach(function (it, i) {
      var card = document.createElement('div');
      card.setAttribute('data-optitem', '1');
      card.className = 'fj-item';
      var meta = [it.sku, it.cat].filter(Boolean).join(' \u00b7 ') || it.desc || '';
      var tdef = (typeof ITEM_TYPE !== 'undefined' && (ITEM_TYPE[it.type] || ITEM_TYPE.material)) || null;
      card.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">' +
        '<div data-nm style="flex:1;min-width:0;font:600 15px/1.3 Geist"></div>' +
        '<div data-line style="font:600 15px/1.3 Geist;flex:none;text-align:right"></div></div>' +
        '<div style="font:400 13.5px/1.4 Geist;color:#546478;margin-top:3px"><span data-meta></span>' +
        (tdef ? '<span class="fj-dot" style="color:' + (it.type === 'material' ? '#16A34A' : tdef[1]) + (meta ? '' : ';margin-left:0') + '">\u2022 ' + tdef[0] + '</span>' : '') + '</div>' +
        (it.warranty ? '<div data-wr style="font:400 12.5px/1.4 Geist;color:#8A97A8;margin-top:2px"></div>' : '') +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:10px">' +
        '<div class="fj-step"><div data-minus><span class="mi">remove_circle_outline</span></div>' +
        '<div data-qty></div><div data-plus><span class="mi">add_circle_outline</span></div></div>' +
        '<div data-odrop class="fj-bin"><span class="mi">delete_outline</span></div></div>';

      $('[data-nm]', card).textContent = it.name;
      $('[data-meta]', card).textContent = meta;
      if (it.warranty) $('[data-wr]', card).textContent = it.warranty;
      var qtyEl = $('[data-qty]', card), lineEl = $('[data-line]', card);
      function paintRow() { qtyEl.textContent = String(it.qty); lineEl.textContent = fmt(it.price * it.qty) + taxNote(it); }
      paintRow();
      [['[data-minus]', -1], ['[data-plus]', 1]].forEach(function (p) {
        var b = $(p[0], card);
        b.dataset.tap = '1';
        b.addEventListener('click', function (ev) {
          ev.stopPropagation();
          var nq = Math.max(1, it.qty + p[1]);
          if (nq === it.qty) return;
          var after = optionBase() - lineGross(it) + lineGross({ price: it.price, qty: nq, name: it.name, taxPct: it.taxPct });
          if (optDisc > 0.004 && after - optDisc <= 0.004) { toast('Lower the price adjustment first', 'block'); return; }
          it.qty = nq;
          if (optDisc > 0.004) { optDiscKept = true; adjMsg = null; }
          paintRow();
          paintOptionSummary();
        }, true);
      });
      var drop = $('[data-odrop]', card);
      drop.dataset.tap = '1';
      drop.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var after = optionBase() - lineGross(it);
        if (optDisc > 0.004 && (optionItems.length < 2 || after - optDisc <= 0.004)) { toast('Lower the price adjustment first', 'block'); return; }
        optionItems.splice(i, 1);
        if (optDisc > 0.004) { optDiscKept = true; adjMsg = null; }
        renderOptionItems();
      }, true);
      list.appendChild(card);
    });
    paintOptionSummary();
    paintOptionSave();
    remember('optionItems', optionItems);
  }

  steppers('est-option', ['Adjusted total', 'Total']);
  steppers('add-items', ['Section total']);

  /* =========================================================
     One line about the connection — US-M02-3 / US-M06-4 / US-M14-2.
     Offline, uploading, sent. Never two bars stacked saying the same thing.
     ========================================================= */
  var net = { online: navigator.onLine !== false, queue: 0, syncing: false, sentFlash: false };
  var up = { phase: 'idle', text: '', pct: 0 };        // idle | uploading | done
  var netbar = byId('netbar'), netmsg = byId('netmsg'), netIcon = byId('netIcon'), netFill = byId('netFill');
  var netHide = null;

  function plural(n) { return n === 1 ? 'photo' : 'photos'; }

  function paintNet() {
    if (typeof paintForceUpdate === 'function' && typeof forceUpd !== 'undefined' && forceUpd) { try { paintForceUpdate(); } catch (e) { } }
    if (typeof paintKpiState === 'function' && typeof kpiRefsGet === 'function') { try { paintKpiState(kpiRefsGet()); } catch (e) { } }
    var cls = '', icon = '', text = '', show = true;
    if (!net.online) {
      var pend = [];
      // M2-2: "3 changes and 2 photos will send when you're back"
      if (net.queue) pend.push(net.queue + (net.queue === 1 ? ' change' : ' changes'));
      if (upPending) pend.push(upPending + ' ' + plural(upPending));
      icon = 'cloud_off';
      // the strip says how old the saved data is: the last time it synced
      // M2-8: one wording with More — "Offline · 5 waiting"
      text = waitingTotal() ? 'Offline · ' + waitingTotal() + ' waiting'
        : 'Offline · last sync ' + (lastSyncAt || '9:42 AM') + ' · working from saved data';
    } else if (net.syncing) { cls = 'sync'; icon = 'cloud_sync'; text = 'Sending ' + net.sent + ' of ' + net.total; }
    else if (up.phase === 'uploading') { cls = 'up'; icon = 'cloud_upload'; text = up.text; }
    else if (up.phase === 'done') { cls = 'ok'; icon = 'cloud_done'; text = up.text; }
    // M2-8 + Jean (PRD review part 2): what the office overruled stays on the
    // same blue strip with a red "!" — not a second banner
    else if (waitingTotal()) { cls = 'sync'; icon = 'cloud_upload'; text = waitingTotal() + ' waiting'; }
    // QA 16.11: "All sent" next to "1 not sent" contradicted itself — it says when it last synced
    else if (openIssues()) { cls = 'sync'; icon = 'cloud_done'; text = 'Last sync ' + lastSyncAt; }
    else if (net.sentFlash) { cls = 'ok'; icon = 'cloud_done'; text = 'All sent · ' + lastSyncAt; }
    else show = false;
    netbar.className = 'netbar' + (show ? ' on' : '') + (cls ? ' ' + cls : '');
    netIcon.textContent = icon;
    netmsg.textContent = text;
    var nb = byId('netNA');
    if (!nb) {
      nb = document.createElement('span'); nb.id = 'netNA';
      nb.setAttribute('style', 'margin-left:auto;flex:none;display:inline-flex;align-items:center;gap:5px;background:#fff;color:#DC2626;' +
        'border-radius:999px;padding:3px 9px 3px 3px;font:600 12px/1 Geist;position:relative;z-index:1');
      netbar.insertBefore(nb, netFill);
    }
    var nsOpen = notSent.filter(function (x) { return !x.handled; }).length;
    var naShow = show && net.online && !net.syncing && (notApplied.length + nsOpen) > 0;
    nb.style.display = naShow ? 'inline-flex' : 'none';
    if (naShow) nb.innerHTML = '<span style="width:17px;height:17px;border-radius:50%;background:#DC2626;color:#fff;display:inline-flex;align-items:center;justify-content:center;font:700 12px/1 Geist">!</span>' +
      [notApplied.length ? notApplied.length + ' not applied' : '', nsOpen ? nsOpen + ' not sent' : ''].filter(Boolean).join(' · ');
    netFill.style.width = up.phase === 'uploading' ? up.pct + '%' : '0';
    paintCloseoutBlocker();
    paintLastSync();
    paintPhotoStates();
    if (typeof paintWaiting === 'function') paintWaiting();
    if (typeof paintSync === 'function') paintSync();
  }
  function flashThenHide(ms) {
    clearTimeout(netHide);
    netHide = setTimeout(function () { up.phase = 'idle'; net.sentFlash = false; paintNet(); }, ms);
  }

  function paintPhotoStates() {
    $$('#photos [data-upstate]').forEach(function (t) {
      var chip = $('[data-upchip]', t); if (!chip) return;
      var stt = t.dataset.upstate;
      if (stt !== 'uploaded') {
        if (!net.online) stt = 'waiting';
        else if (up.phase === 'uploading') stt = 'uploading';
        else if (up.phase === 'done' || !upPending) stt = 'uploaded';
        t.dataset.upstate = stt;
      }
      chip.textContent = stt === 'waiting' ? 'Waiting' : stt === 'uploading' ? 'Uploading ' + Math.round(up.pct || 0) + '%' : 'Uploaded';
      chip.style.background = stt === 'uploaded' ? 'rgba(22,163,74,.9)' : 'rgba(28,43,58,.78)';
    });
  }

  /* Anything the tech saves while offline joins the queue instead of failing.
     M2-8: the queue remembers which job each item belongs to and what it
     is, so the Sync screen can list it by job and the job can say it has
     something waiting. */
  var syncQ = [];
  var notApplied = [];   // M2-8: changes the office overruled while he was offline
  var notSent = [];      // M2-8: what the server refused — the office sorts it out
  function openIssues() { return notApplied.length + notSent.filter(function (x) { return !x.handled; }).length; }
  var syncDemo = false;  // the M2-8 case from More's demo rows: Tom in the basement
  var QLABEL = { 'Job status': 'Status', Note: 'Note' };
  function queued(what, detail) {
    if (net.online) return;
    syncQ.push({ job: jobIdx, what: detail || QLABEL[what] || what, at: Date.now() });
    net.queue = syncQ.length;
    paintNet();
    return what;
  }
  var upJob = -1;                              // the job the waiting photos belong to
  function waitingFor(idx) {
    return syncQ.filter(function (q) { return q.job === idx; }).length + (upJob === idx ? upPending : 0);
  }
  /* M11-5: below the minimum version the app updates — but only after what
     it holds is sent. With a queue, new work is off (job buttons, camera,
     new documents) and a strip counts it out; with no signal it says to
     connect first. Queue empty → a full-screen "This version no longer
     works", on Home only — never over an estimate the customer is reading,
     a payment or a signature. Nothing is ever wiped. No "new version
     available" banner: only the forced one. Demo row in More. */
  var forceUpd = recall('forceUpd', false);
  function updQueue() {
    var photos = upPending || 0, acts = (syncQ || []).length;
    return { acts: acts, photos: photos, total: acts + photos };
  }
  function updWords(q) {
    return [q.acts ? q.acts + (q.acts === 1 ? ' change' : ' changes') : '', q.photos ? q.photos + (q.photos === 1 ? ' photo' : ' photos') : ''].filter(Boolean).join(' and ');
  }
  function paintForceUpdate() {
    var home = byId('home'), strip = byId('updStrip');
    var q = updQueue(), pid = curPage();
    if (!strip && home) {
      strip = document.createElement('div'); strip.id = 'updStrip';
      strip.setAttribute('style', 'display:none;align-items:flex-start;gap:10px;padding:11px 16px;background:#FEF3E2;border-bottom:1px solid #F3D9AE;font:500 13px/1.4 Geist;color:#7A5B12;flex:none');
      strip.dataset.disp = 'flex';
      var sc = $('.sc', home); if (sc) home.insertBefore(strip, sc);
    }
    if (strip) {
      var showStrip = forceUpd && q.total > 0;
      toggleDisplay(strip, showStrip);
      if (showStrip) strip.innerHTML = '<span class="mi" style="font-size:19px;color:#D97706">system_update</span><span>' +
        (net.online ? 'Update required — sending ' + updWords(q) + ' first' : 'Connect to send ' + updWords(q) + ', then update') + '. New work is off until then.</span>';
    }
    var ov = byId('ov-update');
    var full = forceUpd && q.total === 0 && (pid === 'home' || pid === 'home-active');
    if (full && !ov) {
      ov = document.createElement('div'); ov.id = 'ov-update';
      ov.setAttribute('style', 'position:absolute;inset:0;z-index:80;background:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px 26px;text-align:center');
      ov.innerHTML = '<div style="width:68px;height:68px;border-radius:18px;background:#EBF0F8;display:flex;align-items:center;justify-content:center;margin-bottom:20px"><span class="mi" style="font-size:36px;color:#4A6FA5">system_update</span></div>' +
        '<div style="font:600 21px/1.25 Geist;margin-bottom:10px">This version no longer works</div>' +
        '<div style="font:400 14.5px/1.5 Geist;color:#546478;margin-bottom:26px">Update to keep working. Everything on this phone was sent — you stay signed in after the update.</div>' +
        '<div data-tap="1" data-act="doUpdate" style="width:100%;height:52px;display:flex;align-items:center;justify-content:center;border-radius:11px;background:#4A6FA5;color:#fff;font:600 16px/1 Geist">Update</div>';
      phone.appendChild(ov);
    }
    if (ov) ov.style.display = full ? 'flex' : 'none';
  }
  // new work waits while the old version still holds a queue
  document.addEventListener('click', function (ev) {
    if (!forceUpd || !updQueue().total) return;
    var t = ev.target.closest('[data-act="enroute"],[data-act="start"],[data-act="useCamera"],[data-act="pickGallery"],[data-act="estAddPhoto"],[data-act="newOption"],[data-act="createInvoice"],[data-go="ov-media-source"]');
    if (!t) return;
    ev.stopPropagation(); ev.preventDefault();
    toast(net.online ? 'Update required — sending what is waiting first' : 'Connect to send what is waiting, then update', 'system_update');
  }, true);
  ACT.demoForceUpdate = function () {
    forceUpd = !forceUpd; remember('forceUpd', forceUpd);
    var l = byId('updDemoLbl'); if (l) l.textContent = forceUpd ? 'Demo: version below the minimum · on' : 'Demo: version below the minimum';
    paintForceUpdate();
    toast(forceUpd ? (updQueue().total ? 'Below the minimum version — sending the queue first' : 'Below the minimum version — Home asks to update') : 'Version is fine again', 'system_update');
  };
  ACT.doUpdate = function () {
    toast('Opening Google Play…', 'shop');
    setTimeout(function () {
      forceUpd = false; remember('forceUpd', false);
      var l = byId('updDemoLbl'); if (l) l.textContent = 'Demo: version below the minimum';
      paintForceUpdate();
      toast('Updated to 2.5.0 · still signed in, nothing lost', 'check_circle');
    }, 1200);
  };
  function waitingTotal() { return syncQ.length + upPending + (typeof dpWaiting === 'function' ? dpWaiting() : 0); }
  /* When the phone last synced: the offline strip and More both say it.
     It moves when a sync finishes after the phone is back online. */
  var lastSyncAt = recall('lastSyncAt', '9:42 AM');
  function flushMailQ() {
    var sent = [];
    Object.keys(invByJob).forEach(function (k) {
      var o = invByJob[k]; if (!o || !o.invMailQ) return;
      o.invMailQ = false; o.invSentAt = stamp(); sent.push(o.invNum);
    });
    if (invMailQ) {
      invMailQ = false; remember('invMailQ', false);
      invSentAt = stamp(); remember('invSentAt', invSentAt);
      if (state.inv === 'created') { state.inv = 'sent'; remember('state', state); }
      sent.push(invNo());
    }
    if (!sent.length) return;
    remember('invByJob', invByJob);
    if (typeof paintPayScreens === 'function') paintPayScreens();
    setTimeout(function () { toast('Emailed after sync: ' + sent.join(', '), 'mark_email_read'); }, 2200);
  }
  function markSynced() {
    if (typeof clearNotesWaiting === 'function') clearNotesWaiting();
    if (typeof itFlushWaiting === 'function') itFlushWaiting();
    if (typeof finalizeNumbers === 'function') finalizeNumbers();
    flushMailQ();
    lastSyncAt = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    remember('lastSyncAt', lastSyncAt);
    paintLastSync();
  }
  /* M2-8: one indicator wording everywhere — the More card says what the
     strip says. */
  function syncState() {
    var n = waitingTotal();
    if (!net.online) return n ? { icon: 'cloud_off', text: 'Offline · ' + n + ' waiting', tone: 'warn' }
      : { icon: 'cloud_off', text: 'Offline · last sync Today ' + lastSyncAt, tone: 'warn' };
    if (net.syncing) return { icon: 'cloud_sync', text: 'Sending ' + net.sent + ' of ' + net.total, tone: 'brand' };
    if (n) return { icon: 'cloud_upload', text: n + ' waiting', tone: 'brand' };
    if (openIssues()) {
      var ns = notSent.filter(function (x) { return !x.handled; }).length;
      return { icon: 'error', text: [notApplied.length ? notApplied.length + ' not applied' : '', ns ? ns + ' not sent' : ''].filter(Boolean).join(' · '), tone: 'bad' };
    }
    return { icon: 'cloud_done', text: 'All sent · ' + lastSyncAt, tone: 'ok' };
  }
  function paintLastSync() {
    var st = syncState();
    var t = byId('moreSyncTitle'); if (t) t.textContent = st.text;
    var ic = byId('moreSyncIcon'); if (ic) { ic.textContent = st.icon; ic.style.background = ic.style.borderColor = st.tone === 'warn' ? '#D97706' : st.tone === 'bad' ? '#DC2626' : '#4A6FA5'; }
    var e = byId('moreLastSync'); if (e && lastSyncAt) e.textContent = 'Last synced today ' + lastSyncAt;
    var w = byId('offWaiting'); if (w) w.textContent = net.queue ? net.queue + (net.queue === 1 ? ' change' : ' changes') : 'Nothing';
  }
  function goOffline() { net.online = false; net.syncing = false; paintNet(); }
  function goOnline() {
    net.online = true;
    if (!net.queue && !upPending) { markSynced(); paintNet(); return; }
    // US-M14-2: queued work goes up by itself — no manual "Generate Report".
    // M2-8: the indicator counts it out — "Sending 2 of 5"
    net.syncing = true; net.total = syncQ.length || 1; net.sent = 1; paintNet();
    var dur = syncDemo ? 750 * net.total : 1100;
    var step = setInterval(function () { if (net.sent < net.total) { net.sent++; paintNet(); } }, Math.max(150, dur / net.total));
    setTimeout(function () {
      clearInterval(step);
      net.queue = 0; net.syncing = false; syncQ = [];
      markSynced();
      if (syncDemo) {
        syncDemo = false; notApplied = demoConflicts(); notSent = demoNotSent();   // QA 16.11: the sync just happened — its time stays
      }
      if (tmpD && tmpD.stage === 'offline') tmpSynced();
      if (openIssues() && !upPending) { paintNet(); return; }
      if (upPending) startUpload(upPending, upLastBound);
      else { net.sentFlash = true; paintNet(); flashThenHide(2200); }
    }, 1100);
  }
  /* Cash, check and app transfers are just recorded, so they work with no
     signal. A card has to reach the processor — letting it "succeed" offline
     tells the tech money was taken when it wasn't. */
  var cardBtn = null, cardNote = null, cardRow = null;
  (function () {
    cardBtn = sel(byId('pay-card'), '@lock^1')[0];
    cardRow = sel(byId('ov-pay-method'), 'Credit Card^1')[0];
    if (!cardBtn) { MISS.push('pay-card :: pay button'); return; }
    cardNote = document.createElement('div');
    cardNote.setAttribute('style',
      'display:flex;align-items:flex-start;gap:9px;background:#FEF3E2;border:1px solid #F3D9AE;' +
      'border-radius:11px;padding:12px 13px;margin-bottom:10px');
    cardNote.innerHTML = '<span class="mi" style="font-size:18px;color:#D97706;margin-top:1px">cloud_off</span>' +
      '<div style="font:400 12.5px/1.45 Geist;color:#7A5B12">No connection, so the card can&rsquo;t be charged. ' +
      'Take cash or a check now, or run the card once you have signal.</div>';
    cardNote.hidden = true;
    cardBtn.parentElement.insertBefore(cardNote, cardBtn);
  })();

  function paintCardAvailability() {
    var blocked = !net.online;
    // the card panel on Take payment says whether Stripe can be reached
    if (payPanels && pay.method === 'card') { payPanels.forEach(function (P) { P.rendered = ''; }); paintPayPanels(); }
    if (cardNote) cardNote.hidden = !blocked;
    if (cardBtn) {
      cardBtn.style.opacity = blocked ? '.45' : '';
      cardBtn.dataset.blocked = blocked ? '1' : '';
    }
    if (cardRow) cardRow.style.opacity = blocked ? '.45' : '';
  }

  window.addEventListener('offline', function () { goOffline(); paintCardAvailability(); });
  window.addEventListener('online', function () { goOnline(); paintCardAvailability(); });
  if (!net.online) goOffline();
  paintCardAvailability();

  /* =========================================================
     US-M15-1 — drive and work are clocked apart. The timesheet already
     had a Drive bucket with nothing feeding it; the job statuses feed it
     now. What the app records here is what payroll pays on, so the tech
     has to be able to see it.
     ========================================================= */
  var jobTimerEl = sel(phone, '43:45')[0] || null;   // the bar left home-active
  // Marek 21.10 (#94): no $15 per visit and no commission — those are Pro pay plans
  var WEEK = { regular: 32.5, overtime: 4.0, drive: 6.2 };   // Mon–Thu, already banked
  // set in the web app: the rate on the employee's invite form, drive time
  // compensable as a company setting (on out of the box)
  var PAY = { type: 'hourly', rate: 20, drivePaid: true, salary: 1200, daily: 240 };
  // M9-8 (#92): the pay type is the office's — the demo row in More cycles it
  var tsPayType = recall('payType', recall('salaried', false) ? 'salary' : 'hourly');
  /* M9-8 (#90): Day · Week · Date range. What is already banked in each,
     before the clock running today is added. */
  var TS_PERIODS = {
    'Day': { regular: 6.5, overtime: 0, drive: 0, first: 30 * 60, sold: 1450, days: 1, weeks: 0.2,
      label: 'Today', head: 'today', daysHead: 'Today · Fri, Dec 12' },
    'Week': { regular: 32.5, overtime: 4.0, drive: 6.2, first: 125 * 60, sold: 6240, days: 4, weeks: 1,
      label: 'This week', head: 'this week', daysHead: 'Week of Dec 8' },
    'Date range': { regular: 70.5, overtime: 6.0, drive: 13.1, first: 250 * 60, sold: 12880, days: 9, weeks: 2,
      label: 'Dec 1 – Dec 12', head: 'Dec 1 – Dec 12', daysHead: 'Dec 1 – Dec 12' }
  };
  var tsPeriod = recall('tsPeriod', 'Week');
  // M9-8 (#91): the jobs under each day
  var TS_DAY_JOBS = [
    ['10512-J88 · Carla Diaz · Drive 25m · Work 2h 10m · Sold $0', '10512-J90 · Tom Reyes · Drive 40m · Work 2h 30m · Sold $640', '10512-J91 · Ana Brooks · Drive 20m · Work 1h 55m · Sold $0'],
    ['10512-J93 · Mike Olsen · Drive 30m · Work 2h 05m · Sold $1,150', '10512-J94 · Lisa Park · Drive 15m · Work 1h 40m · Sold $0', '10512-J95 · Dan Ruiz · Drive 35m · Work 2h 20m · Sold $2,400', '10512-J96 · Joy Kim · Drive 20m · Work 1h 15m · Sold $0'],
    ['10512-J97 · Sam Hill · Drive 45m · Work 3h 30m · Sold $600', '10512-J98 · Eva Long · Drive 30m · Work 2h 35m · Sold $0'],
    ['10512-J99 · Raj Patel · Drive 25m · Work 2h 40m · Sold $0', '10512-J100 · Kim Wu · Drive 30m · Work 2h 10m · Sold $0', '10512-J102 · Bo Grant · Drive 20m · Work 2h 15m · Sold $0'],
    ['10512-J101 · Randy Johnson · Drive 30m · Work 6h 30m · Sold $1,450']
  ];
  var clock = { drive: 0, work: 0, mode: 'off', since: 0, visits: 0, sold: 0, labor: 0, commission: 0 };
  // a running clock keeps running through a reload — `since` is a timestamp
  Object.assign(clock, recall('clock', {}));

  function clockFlush() {
    if (clock.mode === 'off' || !clock.since) return;
    var secs = (Date.now() - clock.since) / 1000;
    clock[clock.mode] += secs;
    clock.since = Date.now();
  }
  function setClock(mode) {
    clockFlush();
    clock.mode = mode;
    clock.since = mode === 'off' ? 0 : Date.now();
    paintClock();
    remember('clock', clock);
  }
  function hm(secs) {
    var h = Math.floor(secs / 3600), m = Math.floor(secs % 3600 / 60);
    return h + 'h ' + String(m).padStart(2, '0') + 'm';
  }
  // m:ss until the hour, then h:mm:ss — the shape the design's own 43:45 reads
  function shortClock(secs) {
    var t = Math.floor(Math.max(0, secs));
    var m = String(Math.floor(t % 3600 / 60));
    var ss = String(t % 60).padStart(2, '0');
    return t >= 3600 ? Math.floor(t / 3600) + ':' + m.padStart(2, '0') + ':' + ss
      : Math.floor(t / 60) + ':' + ss;
  }

  function hhmmss(secs) {
    var h = Math.floor(secs / 3600), m = Math.floor(secs % 3600 / 60), s = Math.floor(secs % 60);
    return [h, m, s].map(function (n) { return String(n).padStart(2, '0'); }).join(':');
  }

  // the job statuses as the web app names them
  var MODE_LABEL = { drive: ['En Route', '#F59E0B'], work: ['In Progress', '#16A34A'], off: ['Not on a job', '#7E93B2'] };
  function paintClock() {
    var running = clock.mode === 'off' ? 0 : (Date.now() - clock.since) / 1000;
    var lbl = clock.mode === 'off' && state.paused ? ['Paused', '#7E93B2'] : MODE_LABEL[clock.mode];
    var set = function (id, v) { var e = byId(id); if (e) e.textContent = v; };

    set('tsMode', lbl[0]);
    var dot = byId('tsDot'); if (dot) dot.style.background = lbl[1];
    set('tsClock', hhmmss(clock.mode === 'off' ? clock.drive + clock.work : running));
    set('tsSince', clock.mode === 'off'
      ? (clock.drive + clock.work ? 'Total on the clock today' : 'Not started')
      : 'Since ' + new Date(clock.since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) +
      // JOBS is declared further down; a restored running clock paints before it exists
      (typeof JOBS !== 'undefined' && JOBS[jobIdx] ? ' · ' + JOBS[jobIdx].name : ''));

    var drive = clock.drive + (clock.mode === 'drive' ? running : 0);
    var work = clock.work + (clock.mode === 'work' ? running : 0);
    var TP = TS_PERIODS[tsPeriod] || TS_PERIODS.Week;
    set('tsDrive', (TP.drive + drive / 3600).toFixed(1) + 'h');
    set('tsRegular', (TP.regular + work / 3600).toFixed(1) + 'h');
    set('tsOvertime', TP.overtime.toFixed(1) + 'h');
    set('tsToday', hm(drive + work));
    paintDriveTime(drive);
    set('tsVisits', String(clock.visits));
    set('tsSold', fmt(TP.sold + clock.sold));
    set('tsFirstDrive', hm(TP.first));
    set('tsPeriodLbl', TP.label);
    set('tsRecHead', 'Recorded ' + TP.head);
    set('tsPayHead', 'Pay ' + TP.head);
    set('tsDaysHead', TP.daysHead);
    var tr = byId('tsTodayRow'); if (tr) toggleDisplay(tr, tsPeriod === 'Day');
    paintTsDays();
    /* Marek, Oct 21: "My hourly rate is 20 bucks an hour" — regular hours,
       plus drive hours when the company pays for driving, times the rate;
       overtime on top. Commission and pay plans are Pro. */
    var reg = TP.regular + work / 3600, drv = TP.drive + drive / 3600;
    var paidHrs = reg + (PAY.drivePaid ? drv : 0);
    var otPay = TP.overtime * PAY.rate * 1.5;
    var otRow = byId('tsOtRow'); if (otRow) toggleDisplay(otRow, tsPayType === 'hourly');
    if (tsPayType === 'salary') {
      set('tsRate', 'Salary · ' + fmt(PAY.salary) + ' a week');
      set('tsPaidLbl', 'Hours recorded');
      set('tsPaidHours', (reg + drv).toFixed(1) + 'h');
      set('tsPaidNote', 'Kept for payroll — salary is not by the hour');
      set('tsPay', fmt(PAY.salary * TP.weeks));
    } else if (tsPayType === 'daily') {
      set('tsRate', 'Daily · ' + fmt(PAY.daily) + ' a day');
      set('tsPaidLbl', 'Days worked');
      set('tsPaidHours', TP.days + (TP.days === 1 ? ' day' : ' days') + ' × ' + fmt(PAY.daily) + ' = ' + fmt(TP.days * PAY.daily));
      set('tsPaidNote', 'A day counts once it is started');
      set('tsPay', fmt(TP.days * PAY.daily));
    } else {
      set('tsRate', 'Hourly · ' + fmt(PAY.rate) + '/h');
      set('tsPaidLbl', 'Paid hours');
      set('tsPaidHours', paidHrs.toFixed(1) + 'h');
      set('tsPaidNote', PAY.drivePaid ? 'Regular + drive (not the drive to the first job)' : 'Regular only — drive time isn’t paid');
      set('tsOtPay', fmt(otPay));
      set('tsPay', fmt(paidHrs * PAY.rate + otPay));
    }
    set('tsPayInfo', 'Your office sets your rate on your employee profile. Drive time is ' +
      (PAY.drivePaid ? 'paid' : 'not paid') + ' at your company — a company setting.');

    // the header timer on the in-progress screen is the same work clock
    if (jobTimerEl) {
      // minutes only, so an hour on site read 61:20 and a long one 37255:53
      jobTimerEl.textContent = shortClock(work);
    }
    // and so is the one on the card's own button
    $$('[data-jobtime]').forEach(function (e) { e.textContent = shortClock(work); });

  }

  /* The card used to carry its own Driving / On site / Stop control, and it
     moved the clock and nothing else — pressing Stop there left the job card
     still counting and the green bar still saying "On site".

     Syncing the two was the wrong fix. Every minute in this app belongs to a
     job: the drive out is En route, the break is the job's own pause. There
     was nothing a second set of buttons could say that the job card was not
     already saying, so they are gone and this reads the clock the job keeps. */
  setInterval(function () { if (clock.mode !== 'off') paintClock(); }, 1000);
  function paintTsDays() {
    var box = byId('tsDays'); if (!box) return;
    var rows = $$(':scope > .rowi', box);
    rows.forEach(function (r, i) {
      var sub = r.nextElementSibling;
      if (!sub || !sub.dataset.tsjobs) {
        sub = document.createElement('div'); sub.dataset.tsjobs = '1';
        sub.setAttribute('style', 'padding:0 15px 11px 69px;border-bottom:1px solid #EDF0F5;margin-top:-4px');
        sub.innerHTML = (TS_DAY_JOBS[i] || []).map(function (t) {
          return '<div style="font:400 12px/1.45 Geist;color:#546478;padding:2px 0">' + t + '</div>';
        }).join('');
        r.parentElement.insertBefore(sub, r.nextSibling);
      }
      // Day shows today only; Week and a range show the week's days
      var show = tsPeriod !== 'Day' || i === rows.length - 1;
      toggleDisplay(r, show); toggleDisplay(sub, show);
    });
  }
  ACT.tsPeriod = function () {
    var el = sheetEl('ov-tsperiod'), b = $('[data-sheetbody]', el);
    b.innerHTML = '<div style="display:flex;justify-content:center;padding:0 0 10px"><div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div></div>' +
      '<div style="font:600 18px/1.25 Geist;margin-bottom:6px">Period</div>' +
      ['Day', 'Week', 'Date range'].map(function (k) {
        var on = k === tsPeriod;
        return '<div data-tap="1" data-tsp="' + k + '" style="display:flex;align-items:center;gap:10px;padding:14px 0;border-top:1px solid #EDF0F5">' +
          '<span style="flex:1;font:' + (on ? 600 : 500) + ' 15.5px/1.2 Geist">' + k + (k === 'Date range' ? ' <span style="font-weight:400;color:#8A97A8">· Dec 1 – Dec 12</span>' : '') + '</span>' +
          '<span class="' + (on ? 'mif' : 'mi') + '" style="font-size:20px;color:' + (on ? '#4A6FA5' : '#C8D5E8') + '">' + (on ? 'radio_button_checked' : 'radio_button_unchecked') + '</span></div>';
      }).join('');
    b.onclick = function (ev) {
      var r = ev.target.closest('[data-tsp]'); if (!r) return;
      tsPeriod = r.dataset.tsp; remember('tsPeriod', tsPeriod);
      paintClock();
      back();
    };
    go('ov-tsperiod', 'overlay');
  };
  paintClock();

  /* =========================================================
     US-M06-4 — a photo upload is visible while it happens, says whether
     it landed, and offers a retry for the ones that didn't. The counts
     around the app move only once the upload actually succeeds, so a
     failure can't quietly inflate them.
     ========================================================= */
  var photoCount = recall('photoCount', 24);
  var photoTypeCount = recall('photoTypeCount', { Before: 4, After: 20 });
  var paintTypeCounts = function () { };
  var countRefs = [];
  (function () {
    ['home', 'home-active'].forEach(function (id) {
      var pill = sel(byId(id), '@photo_library^1')[0];
      if (!pill) return;
      var t = pill.childNodes[pill.childNodes.length - 1];
      if (t && t.nodeType === 3) countRefs.push(function (n) { t.nodeValue = n + ' Photos'; });
    });
    var ph = byId('photos');
    if (ph) {
      /* The header reads "Photos 24" as one span wrapping another, so there
         was no element whose text was exactly "Photos" to find and no
         sibling after it — the count was never wired, and the screen showed
         "Photos 24" over a chip reading "All 25". The number is the span
         inside the header that is only a number. */
      var head = $$('span', ph).filter(function (e) {
        return /flex:1/.test(e.getAttribute('style') || '') && /^Photos\b/.test(norm(e.textContent));
      })[0];
      var badge = head && $$('span', head).filter(function (e) {
        return /^[0-9]+$/.test(norm(e.textContent));
      })[0];
      if (badge) countRefs.push(function (n) { badge.textContent = String(n); });
      else MISS.push('photos :: header count');

      var all = sel(ph, 'All 24')[0];
      if (all) countRefs.push(function (n) { all.textContent = 'All ' + n; });

      /* Before and After were fixed numbers on a screen where the type is
         now the technician's to set, so filing a before shot left the chip
         saying four. Each chip counts its own. */
      var typeChips = {
        Before: sel(ph, 'Before 4')[0],
        After: sel(ph, 'After 20')[0],
        Other: sel(ph, 'Other 0')[0]
      };
      if (!typeChips.Before || !typeChips.After) MISS.push('photos :: type chips');
      paintTypeCounts = function () {
        Object.keys(typeChips).forEach(function (k) {
          if (typeChips[k]) typeChips[k].textContent = k + ' ' + (photoTypeCount[k] || 0);
        });
      };
      paintTypeCounts();
    }
  })();
  function paintPhotoCount() {
    countRefs.forEach(function (f) { f(photoCount); });
    remember('photoCount', photoCount);
  }
  paintPhotoCount();

  var upTimer = null, upPending = 0, upToken = 0, upLastBound = null;

  function startUpload(n, bound) {
    // Each run owns a token; a leftover interval from an earlier upload sees a
    // stale token and stops itself instead of finishing this one with its own
    // long-expired start time.
    var my = ++upToken;
    var what = bound ? 'slot ' + bound.slot : n + ' ' + plural(n);
    upLastBound = bound || null;
    clearInterval(upTimer); clearTimeout(netHide);
    upPending = n; upJob = jobIdx;
    // no signal: the offline line already counts it, and it resumes on reconnect
    if (!net.online) { up.phase = 'idle'; paintNet(); return; }

    // progress is driven off elapsed time, not tick count — a backgrounded tab
    // throttles timers, and a bar that crawls because of that is a lie
    var t0 = Date.now(), DUR = 2000;
    up.phase = 'uploading'; up.pct = 0; up.text = 'Uploading ' + what + '…';
    paintNet();
    var iv = setInterval(function () {
      if (my !== upToken) { clearInterval(iv); return; }
      if (!net.online) { clearInterval(iv); up.phase = 'idle'; paintNet(); return; }
      up.pct = Math.min(100, (Date.now() - t0) / DUR * 100);
      if (up.pct >= 100) {
        clearInterval(iv);
        photoCount += upPending;
        upPending = 0;
        paintPhotoCount();
        up.phase = 'done';
        up.text = bound ? 'Slot ' + bound.slot + ' uploaded · ' + slotCount() + ' of ' + TOTAL_SLOTS + ' slots'
          : n + ' ' + plural(n) + ' uploaded';
        paintNet();
        flashThenHide(2400);
        return;
      }
      paintNet();
    }, 120);
    upTimer = iv;
  }

  /* What's still outstanding, said on the closeout screen itself rather than
     in a toast that's gone in two seconds. */
  var closeoutBlocker = null;
  function paintCloseoutBlocker() {
    var root = byId('closeout'); if (!root) return;
    var sc = $('.sc', root); if (!sc) return;
    if (!closeoutBlocker) {
      closeoutBlocker = document.createElement('div');
      closeoutBlocker.setAttribute('style',
        'display:flex;align-items:flex-start;gap:9px;background:#FDECEC;border:1px solid #F5C2C2;' +
        'border-radius:11px;padding:12px 13px;margin-bottom:12px');
      sc.insertBefore(closeoutBlocker, sc.firstElementChild);
    }
    closeoutBlocker.hidden = upPending === 0;
    if (upPending === 0) return;

    var offline = !net.online;
    // nothing blocks the close any more, so neither state is red
    closeoutBlocker.style.background = offline ? '#FEF3E2' : '#EBF0F8';
    closeoutBlocker.style.borderColor = offline ? '#F3D9AE' : '#C8D5E8';
    closeoutBlocker.innerHTML =
      '<span class="mi" style="font-size:18px;color:' + (offline ? '#D97706' : '#4A6FA5') + ';margin-top:1px">' +
      (offline ? 'cloud_off' : 'sync') + '</span>' +
      '<div style="font:400 12.5px/1.45 Geist;color:' + (offline ? '#7A5B12' : '#1A2332') + '">' +
      (offline
        ? upPending + ' ' + plural(upPending) + ' still on the phone — they send when you have signal. You can close.'
        : upPending + ' ' + plural(upPending) + ' still uploading — you can close; Completed sends after them.') +
      '</div>';
  }

  /* =========================================================
     US-M12-5 / W-13 — a Report Card photo is bound to its slot at the
     moment it's taken. Unlabelled photos are why dispatch opens and tags
     every single one before the tech can get their next call.
     ========================================================= */
  var RC_PHOTO_SCREENS = ['rc-section', 'rc-comfort', 'rc-furnace', 'rc-condenser', 'rc-refrigerant', 'rc-tech'];
  var TOTAL_SLOTS = 17;                 // the paper checklist's 17 photos (P15–P17 included, QA 16.11)
  var filledSlots = recall('slots', {});
  var pendingSlot = null;

  function readSlot(cam) {
    var card = cam.closest('div[style*="border-radius:12px"]');
    if (!card) return null;
    var chip = $$('span', card).filter(function (e) {
      return /^P\d+(\s*,\s*\d+)*$/.test(norm(e.textContent));
    })[0];
    if (!chip) return null;
    var num = $$('span', card).filter(function (e) { return /^\d+$/.test(norm(e.textContent)); })[0];
    var name = $$('span', card).filter(function (e) {
      return /flex:1/.test(e.getAttribute('style') || '') && norm(e.textContent);
    })[0];
    return {
      slot: norm(chip.textContent),
      item: (num ? norm(num.textContent) + ' · ' : '') + (name ? norm(name.textContent) : 'Report Card'),
      chip: chip, cam: cam
    };
  }

  function markSlotFilled(binding) {
    filledSlots[binding.slot] = true;
    binding.chip.style.background = '#E8F6ED';
    binding.chip.style.color = '#15803D';
    binding.chip.textContent = binding.slot + ' ✓';
    binding.cam.className = 'mif';
    binding.cam.style.color = '#16A34A';
    var camBtn = binding.cam.closest('.fr-cam'); if (camBtn) camBtn.classList.add('on');
    remember('slots', filledSlots);
  }

  function slotCount() { return Object.keys(filledSlots).length; }

  RC_PHOTO_SCREENS.forEach(function (id) {
    var root = byId(id); if (!root) return;
    byIcon(root, 'photo_camera').forEach(function (cam) {
      var binding = readSlot(cam);
      if (!binding) return;                     // no slot chip — an unbound photo
      if (filledSlots[binding.slot]) markSlotFilled(binding);   // taken before the reload
      cam.addEventListener('click', function () { pendingSlot = binding; }, true);
    });
  });

  /* Anything reached from outside the Report Card is an unbound photo. */
  ['home-active', 'photos', 'job-general', 'chat-thread', 'pay-check'].forEach(function (id) {
    var root = byId(id); if (!root) return;
    $$('[data-go="ov-media-source"]', root).forEach(function (e) {
      e.addEventListener('click', function () { pendingSlot = null; }, true);
    });
  });

  /* =========================================================
     Labelling at capture, and more than one at a time.

     The Before / After control on the description screen was drawn but
     inert, so whatever the technician picked, nothing carried it. And
     every photo cost a full trip through the sheet, the picker and the
     form — four taps each, standing in a plant room, for a job that
     wants a dozen.

     The label now travels with the save, the gallery hands over as many
     as were ticked under one label and one description, and the photos
     appear in the job's media strip wearing it.
     ========================================================= */
  var GAL_TILES = 12;
  var galPicked = [];
  var mediaBatch = 1;                // how many the next save is filing

  var GAL_ON = 'position:absolute;top:5px;right:5px;font-size:21px;color:#4A6FA5;' +
    'background:#fff;border-radius:11px';
  var GAL_OFF = 'position:absolute;top:5px;right:5px;font-size:21px;color:#fff;' +
    'background:rgba(28,43,58,.32);border-radius:11px';
  var GAL_DONE_ON = 'height:50px;padding:0 22px;display:flex;align-items:center;' +
    'background:#4A6FA5;color:#fff;border-radius:10px;font:600 15px/1 Geist';
  var GAL_DONE_OFF = 'height:50px;padding:0 22px;display:flex;align-items:center;' +
    'background:#EDF0F5;color:#A9B4C2;border-radius:10px;font:600 15px/1 Geist';

  function galClear() {
    galPicked = [];
    paintGallery();
  }
  function paintGallery() {
    var grid = byId('galGrid'); if (!grid) return;
    $$('[data-gal]', grid).forEach(function (t) {
      var on = galPicked.indexOf(t.dataset.gal) > -1;
      var tick = $('[data-galtick]', t);
      tick.textContent = on ? 'check_circle' : 'radio_button_unchecked';
      tick.className = (on ? 'mif' : 'mi');
      tick.setAttribute('style', on ? GAL_ON : GAL_OFF);
      t.style.outline = on ? '2.5px solid #4A6FA5' : '';
      t.style.outlineOffset = on ? '-2.5px' : '';
    });
    var n = galPicked.length;
    var nv = galPicked.filter(function (k) { var t = $('[data-gal="' + k + '"]', grid); return t && t.dataset.galvideo; }).length, np = n - nv;
    var c = byId('galCount');
    if (c) c.textContent = n ? [np ? np + (np === 1 ? ' photo' : ' photos') : '', nv ? nv + (nv === 1 ? ' video' : ' videos') : ''].filter(Boolean).join(' · ') + ' picked' : 'Nothing picked yet';
    var d = byId('galDone');
    if (d) {
      d.setAttribute('style', n ? GAL_DONE_ON : GAL_DONE_OFF);
      d.textContent = n ? 'Add ' + n : 'Add';
    }
    var all = byId('galAll');
    if (all) all.textContent = n === GAL_TILES ? 'Clear' : 'Select all';
  }

  (function () {
    var grid = byId('galGrid'); if (!grid) { MISS.push('gallery :: grid'); return; }
    for (var i = 0; i < GAL_TILES; i++) {
      var t = document.createElement('div');
      t.dataset.tap = '1';
      t.dataset.gal = String(i);
      t.setAttribute('style', 'position:relative;aspect-ratio:1;border-radius:10px;' +
        'background:' + (i % 3 ? '#E4E9F1' : '#D8DFEA') + ';display:flex;' +
        'align-items:center;justify-content:center;overflow:hidden');
      var vid = i % 5 === 3;
      if (vid) t.dataset.galvideo = '1';
      t.innerHTML = '<span class="mi" style="font-size:30px;color:#A9B4C2">' + (vid ? 'videocam' : 'image') + '</span>' +
        (vid ? '<span style="position:absolute;left:6px;bottom:6px;font:600 11px/1 Geist;color:#fff;background:rgba(28,43,58,.78);border-radius:5px;padding:3px 6px">0:' + (18 + i) + '</span>' : '') +
        '<span data-galtick class="mi"></span>';
      grid.appendChild(t);
    }
    grid.addEventListener('click', function (ev) {
      var t = ev.target.closest('[data-gal]'); if (!t) return;
      ev.stopPropagation();
      var k = t.dataset.gal, at = galPicked.indexOf(k);
      if (at > -1) galPicked.splice(at, 1); else galPicked.push(k);
      paintGallery();
    }, true);

    var all = byId('galAll');
    if (all) all.addEventListener('click', function (ev) {
      ev.stopPropagation();
      galPicked = galPicked.length === GAL_TILES
        ? []
        : $$('[data-gal]', grid).map(function (t) { return t.dataset.gal; });
      paintGallery();
    }, true);

    var done = byId('galDone');
    if (done) { done.dataset.tap = '1'; done.dataset.act = 'galDone'; }
    paintGallery();
  })();

  /* A saved photo shows up in the job's media strip wearing its label —
     otherwise the only proof anything happened is a toast that's gone in
     two seconds. */
  /* Call 11.11 (M4-1 / M4-6): Media on General is three blocks — Before,
     After, Other — each with its own +, which files the photos under it. */
  var mediaBlk = recall('mediaBlk', { Before: 1, After: 1, Other: 0 });
  var mineBlk = recall('mineBlk', { Before: 0, After: 0, Other: 0 });   // how many of each block he took (newest first)
  var viewedPhoto = null;
  /* Figma 12.12 ("job details"): one Media card — the count in a round
     badge, "+" in the header, a filter All / Before / After / Other and one
     grid of thumbnails, each wearing its type. The numbers are the same
     mediaBlk the Photos sheet draws from. */
  var mediaFilter = 'All';
  function paintMediaBlocks() {
    var root = byId('job-general'); if (!root) return;
    var box = byId('mediaBlocks');
    if (!box) {
      var head = sel(root, 'Media')[0];
      var strip = head && head.parentElement && head.parentElement.nextElementSibling;
      if (!strip) { MISS.push('job-general :: media blocks'); return; }
      box = document.createElement('div'); box.id = 'mediaBlocks';
      strip.parentElement.replaceChild(box, strip);
      var count = head.parentElement.lastElementChild;
      if (count && count !== head) count.dataset.mediacount = '1';
      box.addEventListener('click', function (ev) {
        var f = ev.target.closest('[data-mfilter]'); if (!f) return;
        ev.stopPropagation();
        mediaFilter = f.dataset.mfilter; paintMediaBlocks();
      }, true);
    }
    var BG = { Before: '#DDE3EE', After: '#D4DBE6', Other: '#E4E9F1' };
    var total = (mediaBlk.Before || 0) + (mediaBlk.After || 0) + (mediaBlk.Other || 0);
    var list = [];
    // newest first, as on the Photos sheet: After, then Before, then Other
    ['After', 'Before', 'Other'].forEach(function (t) {
      if (mediaFilter !== 'All' && mediaFilter !== t) return;
      for (var i = 0; i < (mediaBlk[t] || 0); i++) list.push([t, i < (mineBlk[t] || 0)]);
    });
    var html = '<div class="fj-seg">' + ['All', 'Before', 'After', 'Other'].map(function (t) {
      return '<span data-tap="1" data-mfilter="' + t + '"' + (t === mediaFilter ? ' class="on"' : '') + '>' + t + '</span>';
    }).join('') + '</div>';
    if (!list.length) {
      html += '<div class="fj-empty">' + (total ? 'No ' + mediaFilter.toLowerCase() + ' photos on this job.' : 'No photos have been added to this job.') + '</div>';
    } else {
      var MAX = 6, more = list.length > MAX ? list.length - (MAX - 1) : 0;
      html += '<div class="fj-thumbs">' + list.slice(0, more ? MAX - 1 : MAX).map(function (ph) {
        return '<div class="fj-thumb" data-tap="1" data-go="photo-detail" data-mode="modal" data-ptype="' + ph[0] + '" data-photomine="' + (ph[1] ? '1' : '0') +
          '" style="background:' + BG[ph[0]] + '"><span class="mi">image</span><span class="fj-tag">' + ph[0] + '</span></div>';
      }).join('') + (more ? '<div class="fj-thumb fj-more" data-tap="1" data-go="photos" data-mode="push">+' + more + '</div>' : '') + '</div>';
    }
    box.innerHTML = html;
    var c = $('[data-mediacount]', root);
    if (c) c.textContent = String(total);
  }
  function movePhoto(from, to) {
    if (from in mediaBlk && mediaBlk[from] > 0) { mediaBlk[from]--; if (mineBlk[from] > 0) mineBlk[from]--; }
    if (to) { mediaBlk[to] = (mediaBlk[to] || 0) + 1; mineBlk[to] = (mineBlk[to] || 0) + 1; }
    remember('mediaBlk', mediaBlk); remember('mineBlk', mineBlk);
    [from, to].forEach(function (k) {
      if (k && photoTypeCount[k] !== undefined) photoTypeCount[k] = Math.max(0, photoTypeCount[k] + (k === to ? 1 : -1));
    });
    remember('photoTypeCount', photoTypeCount);
    if (typeof paintTypeCounts === 'function') paintTypeCounts();
    paintMediaBlocks();
  }
  /* M4-8: delete asks first; the office no longer sees it */
  ACT.photoDelete = function () {
    var vp = viewedPhoto;
    if (!vp || !vp.mine || viewPast) { toast('Only your own photos on an open job can be deleted', 'lock'); return; }
    confirmSheet({
      title: 'Delete this photo?', text: 'The office will no longer see it.', ok: 'Delete', danger: true,
      onOk: function () {
        movePhoto(vp.type, null);
        if (vp.tile && vp.tile.closest('#photos')) vp.tile.remove();
        var pc = recall('photoCount', 24); remember('photoCount', Math.max(0, pc - 1));
        viewedPhoto = null;
        queued('Photo', 'Photo deleted');
        back();
        toast('Photo deleted', 'delete');
      }
    });
  };
  ACT.mediaAddTyped = function (el) {
    photoType = el.dataset.type; remember('photoType', photoType);
    typedByBlock = true;
    go('ov-media-source', 'overlay');
  };
  function addMediaThumbs(n) {
    var t = photoType in mediaBlk ? photoType : 'Other';
    mediaBlk[t] = (mediaBlk[t] || 0) + n; remember('mediaBlk', mediaBlk);
    mineBlk[t] = (mineBlk[t] || 0) + n; remember('mineBlk', mineBlk);
    paintMediaBlocks();
  }

  /* The job's media strip got the new thumbs and the gallery did not, so
     saving a photo and opening Photos showed the same twenty-four tiles the
     board drew. Newest first, wearing its type when one was chosen. */
  /* QA 16.11 (R-009.2, R-003.5): the Photos screen was the board's picture —
     "After 20" over two After tiles, 18 photos with no type, the same 24 on
     every job. It is drawn from this job's media now: one tile per photo,
     each with its type, and every count read from the same numbers. */
  var photoTileTpl = null;
  function mediaTotal() { return (mediaBlk.Before || 0) + (mediaBlk.After || 0) + (mediaBlk.Other || 0); }
  function syncPhotoCounts() {
    photoTypeCount = { Before: mediaBlk.Before || 0, After: mediaBlk.After || 0, Other: mediaBlk.Other || 0 };
    remember('photoTypeCount', photoTypeCount);
    paintTypeCounts();
    photoCount = mediaTotal();
    paintPhotoCount();
  }
  function rebuildPhotoGrid() {
    var root = byId('photos'); if (!root) return;
    var grid = $$('.sc > div', root).filter(function (e) { return /grid-template-columns/.test(e.getAttribute('style') || ''); })[0];
    if (!grid) return;
    var tiles = $$(':scope > div', grid);
    var isAdd = function (t) { return norm(t.textContent).toLowerCase() === 'add add'; };
    if (!photoTileTpl) {
      var src = tiles.filter(function (t) { return !isAdd(t) && $$('span', t).some(function (e) { return /position:absolute/.test(e.getAttribute('style') || ''); }); })[0];
      if (!src) return;
      photoTileTpl = src.cloneNode(true);
    }
    tiles.forEach(function (t) { if (!isAdd(t)) t.remove(); });
    var add = $$(':scope > div', grid)[0] || null;
    ['Before', 'After', 'Other'].forEach(function (k) {
      for (var i = 0; i < (mediaBlk[k] || 0); i++) {
        var t = photoTileTpl.cloneNode(true);
        $$('[data-upchip]', t).forEach(function (e) { e.remove(); });
        var badge = $$('span', t).filter(function (e) { return /position:absolute/.test(e.getAttribute('style') || ''); })[0];
        if (badge) badge.textContent = k.toUpperCase();
        if (i < (mineBlk[k] || 0)) t.dataset.photomine = '1'; else delete t.dataset.photomine;
        delete t.dataset.upstate;
        grid.insertBefore(t, add && add.nextSibling ? null : null);
      }
    });
    if (add) grid.insertBefore(add, grid.firstChild);
    syncPhotoCounts();
  }
  function addPhotoTiles(n, type) {
    var root = byId('photos'); if (!root) return;
    var grid = $$('.sc > div', root).filter(function (e) {
      return /grid-template-columns/.test(e.getAttribute('style') || '');
    })[0];
    var tpl = grid && grid.firstElementChild;
    if (!tpl) { MISS.push('photos :: grid'); return; }
    for (var i = 0; i < n; i++) {
      var t = tpl.cloneNode(true);
      var badge = $$('span', t).filter(function (e) {
        return /position:absolute/.test(e.getAttribute('style') || '');
      })[0];
      if (badge) {
        // no type was asked for on a batch, so the tile does not claim one
        if (type) badge.textContent = type.toUpperCase(); else badge.remove();
      }
      t.dataset.photomine = '1';                  // taken on this phone — his own
      // M4-7 (#20): each photo says where it is — Waiting, Uploading 40%, Uploaded
      t.dataset.upstate = net.online ? 'uploading' : 'waiting';
      t.style.position = t.style.position || 'relative';
      var st = document.createElement('span');
      st.dataset.upchip = '1';
      st.setAttribute('style', 'position:absolute;left:5px;bottom:5px;font:600 10.5px/1 Geist;color:#fff;background:rgba(28,43,58,.78);border-radius:5px;padding:4px 6px;white-space:nowrap');
      t.appendChild(st);
      grid.insertBefore(t, grid.firstElementChild);
    }
  }

  /* How many this save is filing, and — when a Report Card slot owns the
     photo — that Before / After is not the technician's call here. */
  var mediaCaption = null;
  var mediaEditing = false;      // one photo being described, not a batch saved
  var mediaHeading = null, mediaTypeField = null;

  (function () {
    /* One Before / After for a whole batch is a trap: you tick four photos,
       hit Save, and only then remember two of them were the before shots.
       So capture no longer claims to know — the control is gone from the
       save, and the type is set on the photo itself, which is where the
       board puts it: a field reading "Image type · After" on the screen you
       reach from the photo. A Report Card photo is never typed this way
       anyway; its slot names it. */
    var root = byId('image-desc'); if (!root) return;
    var sc = $('.sc', root);
    // scoped to the body: the screen's own title reads 'Image description'
    // too, and matching that turned the Save button into a form field
    if (!sc) { MISS.push('image-desc :: form'); return; }
    var typeLabel = sel(sc, 'Image type')[0];
    var typeRow = typeLabel && typeLabel.nextElementSibling;
    var descLabel = sel(sc, 'Image description')[0];
    var descBox = descLabel && descLabel.nextElementSibling;
    if (!typeLabel || !typeRow || !descLabel || !descBox) { MISS.push('image-desc :: form'); return; }

    mediaHeading = document.createElement('div');
    mediaHeading.setAttribute('style', 'font:600 17px/1.3 Geist;color:#1A2332;margin-bottom:14px');
    mediaHeading.textContent = 'Change image description';
    sc.insertBefore(mediaHeading, sc.firstElementChild);

    // a filled field carries its own label, so the one above it goes
    var FIELD = 'display:block;background:#EDF0F5;border-radius:10px 10px 0 0;' +
      'border-bottom:1.5px solid #8A97A8;padding:11px 14px 10px';
    typeLabel.remove();
    typeRow.dataset.tap = '1';
    typeRow.dataset.go = 'ov-imagetype';
    typeRow.dataset.mode = 'overlay';
    typeRow.setAttribute('style', FIELD + ';margin-bottom:18px');
    typeRow.innerHTML = '<div style="display:flex;align-items:center;gap:10px">' +
      '<div style="flex:1"><div style="font:400 12px/1 Geist;color:#546478">Image type</div>' +
      '<div data-typeval style="font:400 16px/1.25 Geist;color:#1A2332;margin-top:5px"></div></div>' +
      '<span class="mi" style="font-size:22px;color:#546478">expand_more</span></div>';
    mediaTypeField = typeRow;

    // Figma 12.12: the label above a white box. Its words are the 11.12 review's
    // ("Image description (optional)"), the frames say "Description" / "Image description"
    descLabel.className = 'fg-flabel';
    descLabel.removeAttribute('style');
    descLabel.textContent = 'Image description (optional)';
    descBox.setAttribute('style', 'display:block;background:#fff;border:1px solid #DDE3EE;border-radius:8px;padding:10px 12px;min-height:112px');
    var dv = descBox.textContent;
    descBox.innerHTML = '<div data-descval style="font:400 15px/1.45 Geist;color:#1A2332;min-height:88px"></div>';
    /* QA 16.11 (R-009.2, p.949): the description is optional — the field starts
       empty with a hint, and the board's "Image description goes here" is
       never saved as one */
    $('[data-descval]', descBox).textContent = '';
    $('[data-descval]', descBox).dataset.ph = 'Describe what you shot';
    if (!byId('descPhCss')) {
      var css = document.createElement('style'); css.id = 'descPhCss';
      css.textContent = '[data-descval]:empty::before{content:attr(data-ph);color:#A9B4C2}';
      document.head.appendChild(css);
    }
    /* M4-8 (#47): the description is typed here, up to 500 characters, and
       the counter under it reads what is there — "27 / 500", "500 / 500" */
    var dvEl = $('[data-descval]', descBox);
    dvEl.contentEditable = 'plaintext-only';
    dvEl.style.outline = 'none';
    var counter = $$('div', sc).filter(function (e) { return !e.children.length && /^\d+ \/ \d+$/.test(norm(e.textContent)); })[0];
    function paintCount() {
      var t = dvEl.textContent;
      if (t.length > 500) { dvEl.textContent = t.slice(0, 500); t = dvEl.textContent; }
      if (counter) counter.textContent = t.length + ' / 500';
    }
    dvEl.addEventListener('input', paintCount);
    dvEl.addEventListener('beforeinput', function (ev) {
      if (/^insert/.test(ev.inputType) && dvEl.textContent.length >= 500) ev.preventDefault();
    });
    paintCount();
  })();

  /* the three rows of the type sheet */
  (function () {
    var list = byId('imgTypeList'); if (!list) return;
    // not every shot is a before or an after — a nameplate, a meter
    // reading, the parking space the van has to fit in
    ['Before', 'After', 'Other'].forEach(function (t) {
      var r = document.createElement('div');
      r.dataset.tap = '1';
      r.dataset.imgtype = t;
      r.setAttribute('style', 'display:flex;align-items:center;gap:12px;padding:16px 18px;' +
        'font:500 15.5px/1 Geist;border-bottom:1px solid #EDF0F5');
      r.innerHTML = '<span class="mif" style="font-size:20px;color:#4A6FA5;width:22px">check</span>' +
        '<span></span>';
      r.children[1].textContent = t;
      list.appendChild(r);
    });
    list.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-imgtype]'); if (!r) return;
      ev.stopPropagation();
      photoType = r.dataset.imgtype;
      remember('photoType', photoType);
      paintPhotoType();
      closeOverlays(false);
      toast('Filed as ' + photoType.toLowerCase(), 'photo_library');
    }, true);
  })();

  function paintMediaForm() {
    var root = byId('image-desc'); if (!root) return;
    var sc = $('.sc', root); if (!sc) return;

    if (!mediaCaption) {
      mediaCaption = document.createElement('div');
      mediaCaption.setAttribute('style',
        'font:500 13.5px/1.4 Geist;color:#546478;margin:-12px 0 18px;text-align:center');
      var preview = $$(':scope > div', sc).filter(function (e) {
        return /height:200px/.test(e.getAttribute('style') || '');
      })[0];
      if (preview) preview.parentElement.insertBefore(mediaCaption, preview.nextElementSibling);
    }
    if (mediaCaption) {
      var n = Math.max(1, mediaBatch);
      mediaCaption.hidden = n < 2;
      mediaCaption.textContent = n + ' ' + plural(n) + ' · ' + photoType +
        ' — one description for all of them; one photo can be changed later';
    }
    /* The type belongs to a photo. What could not be asked was one type
       for a batch of four — but a single shot is one photo, so it is asked
       the moment there is only one to ask about: straight off the camera,
       a gallery pick of one, or a photo being described later. A batch of
       several is typed per photo afterwards, in the viewer. */
    /* Figma 12.12 ("add photo"): the type is the form's Category — three
       radios, one answer for every photo on the form. The photos are tiles
       with an X each and "Add more"; none yet, a dashed zone to add the
       first. Save carries the count and waits for a photo. The "Apply
       details to: All / Each" switch of the frames is not built (PM, 11.12). */
    if (mediaTypeField) toggleDisplay(mediaTypeField, false);
    if (mediaHeading) mediaHeading.hidden = true;
    if (mediaCaption) mediaCaption.hidden = true;
    var adding = !mediaEditing, cnt = adding ? Math.max(0, mediaBatch) : 1;
    var ttl = $('[data-mediattl]', root); if (ttl) ttl.textContent = adding ? 'Add photo' : 'Image description';
    var ph = $('[data-mediaphotos]', root);
    if (ph) {
      ph.hidden = !adding;
      var hh = '<div class="fg-flabel">Photo</div>';
      if (!cnt) {
        hh += '<div class="fg-dropzone" data-tap="1" data-mediapick="1"><span class="fg-dropic"><span class="mi">file_upload</span></span>' +
          '<div style="font:500 14.5px/1.3 Geist;color:#1A2332;margin-top:12px">Add your photo</div>' +
          '<div style="font:400 12.5px/1.3 Geist;color:#546478;margin-top:4px">Choose from gallery or use camera</div></div>';
      } else {
        hh += '<div class="fg-thumbs">';
        for (var ti = 0; ti < cnt; ti++) hh += '<div class="fg-thumb"><span class="mi">image</span>' + (pendingSlot ? '' : '<span class="mi fg-thumbx" data-tap="1" data-mediarm="1" role="button" aria-label="Remove photo">close</span>') + '</div>';
        if (!pendingSlot) hh += '<div class="fg-thumb fg-addmore" data-tap="1" data-mediapick="1"><span class="mi">add_circle_outline</span>Add more</div>';
        hh += '</div>';
        if (cnt > 1) hh += '<div style="font:400 12.5px/1.4 Geist;color:#546478;margin:-8px 0 16px">One category and one description for all ' + cnt + ' photos. One photo can be changed later.</div>';
      }
      ph.innerHTML = hh;
    }
    var cat = $('[data-mediacat]', root);
    if (cat) {
      cat.hidden = !!pendingSlot;                 // a Report Card slot names the photo itself
      cat.innerHTML = '<div class="fg-flabel">Category</div>' + ['Before', 'After', 'Other'].map(function (t) {
        var on = photoType === t;
        return '<div class="fg-radio" data-tap="1" data-mediacatpick="' + t + '"><span class="' + (on ? 'mif' : 'mi') + '" style="font-size:20px;color:' + (on ? '#4A6FA5' : '#C8D5E8') + '">' +
          (on ? 'radio_button_checked' : 'radio_button_unchecked') + '</span>' + t + '</div>';
      }).join('');
    }
    var sv = $('[data-mediasave]', root);
    if (sv) { sv.textContent = adding && cnt > 1 ? 'Save (' + cnt + ')' : 'Save'; sv.classList.toggle('fg-off', adding && cnt < 1); }
    paintPhotoType();
  }
  (function () {
    var root = byId('image-desc'); if (!root) return;
    root.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t.closest('[data-mediapick]')) { ev.stopPropagation(); go('ov-media-source', 'overlay'); return; }
      if (t.closest('[data-mediarm]')) { ev.stopPropagation(); mediaBatch = Math.max(0, mediaBatch - 1); paintMediaForm(); return; }
      var c = t.closest('[data-mediacatpick]');
      if (c) { ev.stopPropagation(); photoType = c.dataset.mediacatpick; remember('photoType', photoType); paintMediaForm(); }
    }, true);
  })();

  /* The binding is stated on the description screen, so the tech sees what
     the photo will be filed against before saving it. */
  var slotBanner = null;
  function paintSlotBanner() {
    var root = byId('image-desc'); if (!root) return;
    var sc = $('.sc', root) || root;
    if (!slotBanner) {
      slotBanner = document.createElement('div');
      slotBanner.setAttribute('style',
        'display:flex;align-items:flex-start;gap:9px;background:#EBF0F8;border:1px solid #C8D5E8;' +
        'border-radius:11px;padding:12px 13px;margin-bottom:12px');
      sc.insertBefore(slotBanner, sc.firstElementChild);
    }
    slotBanner.hidden = !pendingSlot;
    if (!pendingSlot) return;
    slotBanner.innerHTML =
      '<span class="mi" style="font-size:18px;color:#4A6FA5;margin-top:1px">link</span>' +
      '<div style="font:400 13px/1.4 Geist;color:#546478">Report Card · <b style="font-weight:600;color:#1A2332">' +
      pendingSlot.item + '</b> · slot <b style="font-weight:600;color:#1A2332">' + pendingSlot.slot + '</b></div>';
  }

  /* =========================================================
     A dashboard that moves. Sign an estimate and Conversions and Closing
     tick up; take a payment and Revenue does. The seeds are the design's
     own figures (22.5% of 14), kept as fractions so the first paint shows
     what the mockup shows — except Closing, which is now said as a count:
     6 of 14 estimates closed. There is no rank among colleagues.
     ========================================================= */
  var kpi = Object.assign({
    revenue: 65200, target: 300000,
    estValue: 420000, estimates: 14, conv: 0.225 * 14,
    closed: 6, closeTarget: 45,          // 6 of the 14 estimates closed
    avgTicket: 1200, avgTarget: 2000
  }, recall('kpi', {}));

  function kfmt(n) {                      // M10-5b (#76): "$65.2k", a decimal point, not the board's comma
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';   // a year runs into millions
    return '$' + (n / 1000).toFixed(1) + 'k';
  }
  var kpiRefs = null;

  /* =========================================================
     The corner of a KPI card.

     It held an n/14 chip that nothing in the app explained — a technician
     reading "7/14" cannot tell whether it is a rank, a countdown or a
     quota. What belongs in that corner is the one thing a single figure
     can never say: which way it is going.

     The design says this with one arrow, and it is right to: a polyline
     46 pixels wide drawn through six points is a shape nobody can read at
     arm's length — it only looks crooked. The arrow reads at a glance.

     Six periods behind it, the last of them live, so taking a payment can
     turn Revenue's arrow under your thumb. Green while a metric improves,
     red while it slides, because up is the good direction on all four.
     ========================================================= */
  var TREND = {
    rev: [38, 44, 41, 52, 58, 65.2],            // $k
    est: [18.5, 20.1, 19.4, 21.8, 22.0, 22.5],  // conversion %
    avg: [1.45, 1.38, 1.30, 1.26, 1.22, 1.20],  // $k per ticket
    close: [31, 29, 33, 36, 40, 43]             // closing %
  };
  var sparks = {};

  function trendNow(k) {
    if (k === 'rev') return kpi.revenue / 1000;
    if (k === 'est') return kpi.conv / kpi.estimates * 100;
    if (k === 'avg') return kpi.avgTicket / 1000;
    return kpi.closed / kpi.estimates * 100;
  }

  function paintSparks() {
    Object.keys(sparks).forEach(function (k) {
      var series = TREND[k].slice();
      // M10-5 (#78): against the whole previous period, not the first of six
      var now = trendNow(k), was = series[series.length - 2];
      var up = now >= was;
      var el = sparks[k];
      el.textContent = up ? 'trending_up' : 'trending_down';
      el.style.color = up ? '#16A34A' : '#DC2626';
      el.title = (up ? 'Up' : 'Down') + ' on the previous period';
      // M10-5: the same as before, or nothing to compare with — no arrow
      el.style.visibility = Math.abs(now - was) < 1e-9 ? 'hidden' : '';
      /* M10-5: in a period still running, Revenue compares its pace (so far ÷
         days gone × days in the period) — and says so, so it is not read as the web's full sums */
      if (k === 'rev') {
        var pace = el.parentElement && $('[data-pace]', el.parentElement);
        if (!pace && el.parentElement) {
          pace = document.createElement('span'); pace.dataset.pace = '1';
          pace.setAttribute('style', 'font:500 10.5px/1 Geist;margin-left:auto;margin-right:4px;align-self:center;white-space:nowrap');
          el.parentElement.insertBefore(pace, el);
        }
        if (pace) { pace.textContent = /^This /.test(period) ? 'at this pace' : ''; pace.style.color = el.style.color; }
      }
    });
  }

  (function () {
    var root = byId('home'); if (!root) return;
    // the card is named by its own label, not by the order it was drawn in
    var KEYS = [['Revenue', 'rev'], ['Conversions', 'est'],
      ['per ticket', 'avg'], ['percentage', 'close']];
    $$('span', root).forEach(function (e) {
      if (!/^[0-9]{1,2}[/]14$/.test(norm(e.textContent)) || e.children.length) return;
      var head = e.parentElement;
      var label = head.firstElementChild ? norm(head.firstElementChild.textContent) : '';
      var key = null;
      KEYS.forEach(function (k) { if (!key && label.indexOf(k[0]) > -1) key = k[1]; });
      if (!key) { e.remove(); return; }
      var holder = document.createElement('span');
      holder.className = 'mi';
      holder.setAttribute('style', 'flex:none;font-size:19px;line-height:1');
      head.replaceChild(holder, e);
      sparks[key] = holder;
    });
    if (Object.keys(sparks).length < 4) MISS.push('home :: kpi trends');
  })();

  function kpiRefsGet() {
    if (kpiRefs) return kpiRefs;
    var home = byId('home'); if (!home) return null;
    function card(text) {
      var v = sel(home, text)[0]; if (!v) return null;
      var c = v.closest('div[style*="border-radius:12px"]');
      return { value: v, bar: c ? $('div[style*="height:5px"] > div', c) : null, card: c };
    }
    kpiRefs = {
      rev: card('$65,2k / $300k'),
      est: card('$420k'),
      avg: card('$1,2k / $2,0k'),
      avgNote: sel(byId('home'), 'Below target')[0],
      close: card('27% / 45%'),
      convPct: sel(home, '22.5%')[0],
      estCount: sel(home, 'Of 14 estimates')[0]
    };
    return kpiRefs;
  }
  function setLead(el, lead) {            // "$65,2k <span>/ $300k</span>" — only the lead changes
    if (!el) return;
    var t = el.firstChild;
    if (t && t.nodeType === 3) t.nodeValue = lead + ' '; else el.textContent = lead;
  }
  /* M10-5c (#51): the work-type filter lists the company's job types, in
     the web's Settings order, and the tiles count only that type */
  var COMPANY_JOB_TYPES = ['Demand Service', 'Maintenance', 'Estimate', 'Install'];
  var TYPE_SHARE = { 'Demand Service': 0.34, 'Maintenance': 0.18, 'Estimate': 0.12, 'Install': 0.36 };
  var kpiType = recall('kpiType', 'All work types');
  /* QA 16.11 (R-003.1, p.359): Week, Month, Quarter, Year and a picked date
     only renamed the heading — the four tiles read the same for any period.
     The demo's month is scaled to the period picked (the web's KPI APIs give
     the real figures, W-20). */
  function periodShare() {
    var p = String(typeof period === 'string' ? period : 'This month');
    if (/week/i.test(p) || /\u2013|–/.test(p)) return 0.24;
    if (/quarter|^Q\d/i.test(p)) return 2.9;
    if (/year/i.test(p) || /^\d{4}$/.test(p)) return 11.2;
    return 1;
  }
  function kpiView() {
    var f = TYPE_SHARE[kpiType] || 1, ps = periodShare();
    if (f === 1 && ps === 1) return kpi;
    var v = {}; for (var k in kpi) v[k] = kpi[k];
    v.target = kpi.target * ps;
    f = f * ps;
    v.revenue = kpi.revenue * f; v.target = kpi.target * f; v.estValue = kpi.estValue * f;
    v.estimates = Math.max(1, Math.round(kpi.estimates * f)); v.conv = Math.round(kpi.conv * f * 10) / 10;
    v.closed = Math.round(kpi.closed * f);
    if (ps < 1) { v.conv = Math.max(0, Math.round(kpi.conv * f)); }
    return v;
  }
  // M10-6b (#77): every tile with a target says On track or Behind
  function trackWord(tile, on) {
    if (!tile) return;
    var w = $('[data-track]', tile);
    if (!w) {
      w = document.createElement('div'); w.dataset.track = '1';
      w.setAttribute('style', 'font:600 11.5px/1 Geist;margin-top:6px');
      tile.appendChild(w);
    }
    w.textContent = on ? 'On track' : 'Behind';
    w.style.color = on ? '#16A34A' : '#DC2626';
  }
  var CONV_TARGET = 25;                           // the company's conversion target for the role (W-20)
  /* M10-1b: a role with no tiles has no Overview at all — no heading, no
     filter, no period chips, no tiles: the announcement line, then the jobs
     right under it. (It had a note saying the role has no targets.) */
  var kpiOff = recall('kpiOff', false);
  function paintKpiOff(r) {
    var tile = r && r.rev && r.rev.value.closest('div[style*="border-radius"]');
    var grid = tile && tile.parentElement; if (!grid) return;
    toggleDisplay(grid, !kpiOff);
    var note = byId('kpiOffNote'); if (note) note.remove();
    // the heading row with the filter, and the chips under it
    for (var e = grid.previousElementSibling; e; e = e.previousElementSibling) {
      var txt = norm(e.textContent);
      if (/^Overview/.test(txt) || /^Week Month Quarter Year/.test(txt)) toggleDisplay(e, !kpiOff);
      if (/^Overview/.test(txt)) break;
    }
  }
  /* M10-1 / M10-4c / M10-4d, reworked after the call of 03.12: Home has
     4 fixed places, 2×2 — place 1 top-left, 2 top-right, 3 bottom-left,
     4 bottom-right — and every tile is the same size ("four tiles on a
     wall: take one down, put another up"). The tiles come from one catalog
     of prebuilt types; the office picks a tile for each place when it sets
     up a role in the web (Settings → Manage team → Roles), and can swap a
     place for one person only. A place can stay empty (a manager may have
     two tiles). New tiles (#21, #43…) are added to the catalog by Vision360
     and any company can pick them in its settings, with no app release.
     Tiles 7–10 are placeholders until their names are agreed.
     A role or a person has 1, 2, 3 or 4 tiles, never more (no room). The
     tiles area keeps one height whatever the count, so the jobs under it
     always start in the same place: 4 tiles 2×2, 3 as two plus one wide,
     2 side by side in one row, 1 tile alone and larger. Money earned is a
     Pro tile, shown as a placeholder. */
  var TILE_CATALOG = {
    1: 'Revenue', 2: 'Estimates / Conversions', 3: 'Avg price per ticket', 4: 'Closing %',
    5: 'Jobs completed', 6: 'Callback ratio',
    7: 'Tile #7', 8: 'Tile #8 · department', 9: 'Tile #9 · department / installer', 10: 'Tile #10 · installer',
    11: 'Money earned · Pro'
  };
  var ROLE_TILES = {                       // place 1..4, null = empty place
    'Salesperson': [1, 2, 3, 4],
    'Service technician': [1, 2, 5, 6],
    'Field installer': [5, 11, null, null],     // installs done and money earned (Marek, 03.12)
    'Manager': [8, 9, null, null],
    'Helper': [5, null, null, null]
  };
  var TILE_PEOPLE = [                      // the demo's people; over = {place index: tile} for this person only
    { name: 'Salesperson', role: 'Salesperson' },
    { name: 'Service technician', role: 'Service technician' },
    { name: 'Field installer', role: 'Field installer' },
    { name: 'Mike Ross, Field installer', role: 'Field installer', over: { 2: 2 } },
    { name: 'Manager', role: 'Manager' },
    { name: 'Helper', role: 'Helper' }
  ];
  var tilePerson = recall('tilePerson', 0);
  if (!TILE_PEOPLE[tilePerson]) tilePerson = 0;
  function tilePlaces(person) {
    var p = TILE_PEOPLE[person] || TILE_PEOPLE[0];
    var places = (ROLE_TILES[p.role] || ROLE_TILES.Salesperson).slice();
    if (p.over) Object.keys(p.over).forEach(function (i) { places[+i] = p.over[i]; });
    return places;
  }
  function xTile(kind) {
    var t = document.createElement('div'); t.dataset.xtile = String(kind);
    var ph = kind >= 7;
    t.setAttribute('style', ph
      ? 'background:#FAFBFD;border:1px dashed #C8D5E8;border-radius:12px;padding:13px 14px'
      : 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:13px 14px');
    t.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;margin-bottom:8px"><span style="font:500 13px/1.3 Geist;color:#546478">' +
      TILE_CATALOG[kind] + '</span>' +
      (ph ? '<span style="font:600 10px/1 Geist;color:#8A6114;background:#FEF3E2;border-radius:5px;padding:4px 5px;white-space:nowrap">Placeholder</span>' : '') +
      '</div>' +
      '<div data-xval style="font:600 18px/1.1 Geist;letter-spacing:-.01em;color:' + (ph ? '#A9B4C2' : '#1A2332') + '">' + (ph ? '—' : '') + '</div>' +
      '<div data-xsub style="font:400 12px/1.4 Geist;color:#546478;margin-top:8px">' + (ph ? 'Name and formula to be agreed' : '') + '</div>';
    return t;
  }
  function paintRoleTiles(r) {
    var tile = r && r.rev && r.rev.card;
    var grid = tile && tile.parentElement; if (!grid) return;
    if (!r.est || !r.avg || !r.close) return;
    var els = { 1: r.rev.card, 2: r.est.card, 3: r.avg.card, 4: r.close.card };
    for (var k = 5; k <= 11; k++) {
      els[k] = $('[data-xtile="' + k + '"]', grid);
      if (!els[k]) { els[k] = xTile(k); grid.appendChild(els[k]); }
    }
    var places = tilePlaces(tilePerson), shown = {};
    var order = [];
    places.forEach(function (id) { if (id && els[id] && !shown[id]) { grid.appendChild(els[id]); shown[id] = 1; order.push(els[id]); } });
    var few = order.length <= 2;           // tall tiles: the content sits in the middle
    Object.keys(els).forEach(function (id) {
      var e = els[id];
      e.dataset.disp = few ? 'flex' : '';
      e.style.flexDirection = few ? 'column' : ''; e.style.justifyContent = few ? 'center' : '';
      toggleDisplay(e, !!shown[id]);
    });
    // one height for the tiles area, whatever the count
    var n = order.length;
    // the tiles area has one height for any count
    grid.style.minHeight = '290px';            // the tallest 2×2 (Salesperson, with On track lines)
    grid.style.gridTemplateRows = n >= 3 ? '1fr 1fr' : '1fr';
    grid.style.gridTemplateColumns = n === 1 ? '1fr' : '1fr 1fr';
    Object.keys(els).forEach(function (id) {
      var e = els[id]; e.style.gridColumn = '';
      var v = e.children[1]; if (v) v.style.fontSize = '18px';   // every tile's figure is 18px
    });
    if (n === 3) order[2].style.gridColumn = '1 / span 2';
    order.forEach(function (e) { var v = e.children[1]; if (v && n <= 2) v.style.fontSize = n === 1 ? '34px' : '26px'; });
    var f = (TYPE_SHARE[kpiType] || 1) * periodShare();
    // a reopened job counts once, a cancelled one not, a reassigned one for whoever completed it
    var jobs = Math.round(18 * f);
    $('[data-xval]', els[5]).textContent = String(jobs);
    $('[data-xsub]', els[5]).textContent = jobs === 1 ? 'job completed' : 'jobs completed';
    // callbacks on addresses where his job was the last one completed, over the calls he completed
    var calls = Math.round(40 * f), cb = Math.round(3 * f);
    $('[data-xval]', els[6]).textContent = calls ? (Math.round(cb / calls * 1000) / 10) + '%' : '—';
    $('[data-xsub]', els[6]).textContent = calls ? cb + ' of ' + calls + ' calls came back' : 'No completed calls yet';
  }
  function tileDemoLabel() {
    var l = byId('roleDemoLbl'); if (!l) return;
    l.textContent = 'Demo tiles: ' + TILE_PEOPLE[tilePerson].name + ' · tap for the next';
  }
  ACT.demoRole = function () {
    tilePerson = (tilePerson + 1) % TILE_PEOPLE.length; remember('tilePerson', tilePerson);
    tileDemoLabel();
    paintKPI();
    var p = TILE_PEOPLE[tilePerson], places = tilePlaces(tilePerson);
    var txt = places.map(function (id, i) { return (i + 1) + ': ' + (id ? '#' + id : 'empty'); }).join(' · ');
    toast(p.name + ' — ' + txt + (p.over ? ' (place 3 added for him)' : ''), 'dashboard');
  };
  setTimeout(tileDemoLabel, 0);
  /* Legal (04.12): Terms of Service and Privacy Policy are the web app's public
     pages (/terms-of-service, /privacy-policy). The app opens them in a browser
     view over the app (Chrome Custom Tab / Safari view) — one document for web and
     app, changed without an app release. Without signal it says so. */
  ACT.openLegal = function (el) {
    var doc = el && el.dataset ? el.dataset.doc : 'terms';
    if (typeof net !== 'undefined' && !net.online) { toast('Needs a connection — the document opens from the web', 'cloud_off'); return; }
    go(doc === 'privacy' ? 'more-privacy' : 'more-terms', 'modal');
  };
  ACT.demoKpiOff = function () {
    kpiOff = !kpiOff; remember('kpiOff', kpiOff); paintKPI();
    var n = byId('kpiOffLbl'); if (n) n.textContent = kpiOff ? 'Demo: role without KPIs · tap to undo' : 'Demo: role without KPIs';
    toast(kpiOff ? 'This role has no tiles — Home goes straight to the jobs' : 'KPI tiles back', 'insights');
  };
  /* M10-5b: the tiles' states. A new period dims the old numbers until the
     new ones come; with no signal the last snapshot of each period shows
     with "Updated 8:12 AM", and a period never opened on this phone says
     "Not available offline". The job cards under them never wait. */
  var kpiSnaps = recall('kpiSnaps', { 'This month|All work types': '8:12 AM' });
  var kpiLastKey = '';
  function paintKpiState(r) {
    var tile = r && r.rev && r.rev.value.closest('div[style*="border-radius"]');
    var grid = tile && tile.parentElement; if (!grid || kpiOff) return;
    var key = period + '|' + kpiType;
    var head = periodRefs && periodRefs.qualifier;
    var upd = byId('kpiUpd');
    if (!upd && head) {
      upd = document.createElement('span'); upd.id = 'kpiUpd';
      upd.setAttribute('style', 'font:500 12px/1 Geist;color:#8A6114;margin-left:8px;white-space:nowrap');
      head.parentElement.insertBefore(upd, head.nextSibling);
    }
    var off = byId('kpiOffline');
    if (!off) {
      off = document.createElement('div'); off.id = 'kpiOffline';
      off.setAttribute('style', 'background:#fff;border:1px dashed #C8D5E8;border-radius:12px;padding:18px 16px;margin-bottom:20px;text-align:center;font:400 13.5px/1.45 Geist;color:#546478');
      off.dataset.disp = 'block'; off.style.display = 'none';
      grid.parentElement.insertBefore(off, grid);
    }
    if (net.online) {
      if (upd) upd.textContent = '';
      toggleDisplay(off, false); toggleDisplay(grid, true);
      if (kpiLastKey && kpiLastKey !== key) {
        grid.style.transition = 'opacity .2s'; grid.style.opacity = '.4';
        setTimeout(function () { grid.style.opacity = ''; }, 650);
      }
      kpiSnaps[key] = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      remember('kpiSnaps', kpiSnaps);
    } else if (kpiSnaps[key]) {
      if (upd) upd.textContent = 'Updated ' + kpiSnaps[key];
      toggleDisplay(off, false); toggleDisplay(grid, true);
    } else {
      if (upd) upd.textContent = '';
      off.innerHTML = '<span class="mi" style="font-size:22px;color:#A9B4C2;display:block;margin-bottom:6px">cloud_off</span><b style="font-weight:600;color:#1A2332">Not available offline</b><br>' + period + ' was never opened on this phone. It loads when you have signal.';
      toggleDisplay(off, true); toggleDisplay(grid, false);
    }
    kpiLastKey = key;
  }
  function paintKPI() {
    var r = kpiRefsGet(); if (!r) return;
    paintKpiOff(r);
    paintRoleTiles(r);
    paintKpiState(r);
    var kpi = kpiView();
    var pct = function (a, b) { return Math.max(0, Math.min(100, a / b * 100)); };
    if (r.rev) { setLead(r.rev.value, kfmt(kpi.revenue)); if (r.rev.bar) r.rev.bar.style.width = pct(kpi.revenue, kpi.target) + '%'; }
    if (r.est) {
      r.est.value.textContent = kpi.estValue >= 1e6 ? kfmt(kpi.estValue) : '$' + Math.round(kpi.estValue / 1000) + 'k';
      var cp = kpi.conv / kpi.estimates * 100;
      if (r.convPct) r.convPct.textContent = cp.toFixed(1) + '%';
      if (r.est.bar) r.est.bar.style.width = pct(cp, 100) + '%';
      /* M10-6 / M10-6b (session 18.11): targets are set for Revenue, Avg ticket
         and Closing only — this tile has none, so it stays neutral, with no
         word (it read "Behind · target 25%") */
      var estTile = r.est.value.closest('div[style*="border-radius"]');
      var tw = estTile && $('[data-track]', estTile); if (tw) tw.remove();
    }
    if (r.avg) {
      setLead(r.avg.value, kfmt(kpi.avgTicket));
      // the target half of the tile was the board's "$2,0k" — a decimal point too (#76)
      var tgt = r.avg.value.lastElementChild; if (tgt) tgt.textContent = '/ ' + kfmt(kpi.avgTarget);
      if (r.avg.bar) r.avg.bar.style.width = pct(kpi.avgTicket, kpi.avgTarget) + '%';
      // the caption was fixed at "Below target" however big the tickets got
      if (r.avgNote) {
        r.avgNote.textContent = kpi.avgTicket >= kpi.avgTarget ? 'On track' : 'Behind';
        r.avgNote.style.color = kpi.avgTicket >= kpi.avgTarget ? '#16A34A' : '#DC2626';
      }
    }
    if (r.close) {
      // closing % is the estimates closed over the estimates written, said in words
      var cl = kpi.closed / kpi.estimates * 100;
      setLead(r.close.value, Math.round(cl) + '%');
      if (r.close.bar) r.close.bar.style.width = pct(cl, kpi.closeTarget) + '%';
      if (r.estCount) r.estCount.textContent = Math.round(kpi.closed) + ' of ' + kpi.estimates + ' estimates closed';
      trackWord(r.close.value.closest('div[style*="border-radius"]'), cl >= kpi.closeTarget);
    }
    // Revenue: the running period's Tracking against the target
    // (the board's $65.2k so far runs to $243k by the end of the period)
    if (r.rev) {
      var revTile = r.rev.value.closest('div[style*="border-radius"]');
      var proj = kpi.revenue * 243000 / 65200;
      var rt = r.rev.value.lastElementChild; if (rt) rt.textContent = '/ ' + '$' + Math.round(kpi.target / 1000) + 'k';
      var tl = revTile && $$('*', revTile).filter(function (e) { return !e.children.length && /^Tracking:/.test(norm(e.textContent)); })[0];
      // M10-7: a forecast only while the period runs; a finished one is judged on its sum
      var running = /^This /.test(period);
      if (tl) { tl.textContent = 'Tracking: ' + kfmt(proj); tl.style.display = running ? '' : 'none'; }
      trackWord(revTile, (running ? proj : kpi.revenue) >= kpi.target);
    }
    paintSparks();
    remember('kpi', kpi);
  }
  function kpiSale(total) {
    kpi.conv += 1; kpi.closed += 1;
    kpi.estValue += total;
    kpi.avgTicket = (kpi.avgTicket * (kpi.closed - 1) + total) / kpi.closed;
    paintKPI();
  }
  function kpiPaid(amount) { kpi.revenue += amount; paintKPI(); }
  paintKPI();

  /* =========================================================
     US-M03-9 (policy) — a technician works one job at a time: the one
     they are driving to or standing on. The queue is still theirs to look
     at before the day starts, which is what the design's "2 of 3" pager
     does, but the moment a job goes live the pager leaves and the card is
     the current job until it is closed out.
     ========================================================= */
  /* A job doesn't always start blank. An install visit arrives with the
     estimate the sales advisor already sold, so the tech's job is the work
     and the invoice, not building a quote. Each job carries its own state. */
  var JOBS = [
    {
      cust: '10512', no: 13,             // the web's numbers: 10512-J13 (FR-2.8)
      name: 'Randy Johnson', when: 'Today, 8:00 AM', brief: 'AC not cooling', type: 'Estimate',
      addr: '5010 N Cortez Ave, Tampa, FL 33614', away: '3.92 miles away', phone: '(813) 456-7890',
      est: 'none', inv: 'none',
      // no estimate on this one, so the job's own items are what it's worth
      items: [jobLine('SV-2007', 1), jobLine('MT-2002', 2)], sold: null
    },
    {
      cust: '10377', no: 8,
      name: 'Brent Kenzie', when: 'Today, 11:30 AM', brief: 'System replacement', type: 'Install',
      addr: '4407 Main St, Brandon, FL 33594', away: '11.4 miles away', phone: '(727) 415-3481',
      est: 'approved', inv: 'none',         // sold last week — go straight to the work
      // sold as a package: the items came across with the approval
      items: [
        jobLine('SV-3001', 1, 'estimate'), jobLine('MT-3101', 1, 'estimate'),
        jobLine('EQ-3201', 1, 'estimate'), jobLine('MT-3102', 1, 'estimate'),
        jobLine('MT-3103', 1, 'estimate'), jobLine('AD-3301', 1, 'estimate'),
        jobLine('AS-3401', 1, 'estimate')
      ],
      sold: { option: 'Option A', total: 5665 }
    },
    {
      cust: '10458', no: 3, gps: 'nofix',   // demo: the phone never gets a close fix here
      name: 'Joseph Lane', when: 'Today, 2:15 PM', brief: 'AC not cooling', type: 'Demand Service',
      addr: '255 Standish Drive, Tampa, FL 33615', away: '6.8 miles away', phone: '(352) 258-9710',
      est: 'none', inv: 'none',             // nothing quoted yet — the estimate is built on site
      items: [jobLine('SV-2007', 1)], sold: null
    },
    /* Marek, Oct 14: a prepaid maintenance plan is invoiced on its first
       visit; the visits after it are scheduled at zero dollars and carry
       the plan as a reference. */
    {
      cust: '10233', no: 21, gps: 'nomap',  // demo: the address has no point on the map
      name: 'Maria Gomez', when: 'Today, 4:00 PM', brief: 'Maintenance plan · visit 3 of 10 · prepaid', type: 'Maintenance',
      addr: '1180 W Linebaugh Ave, Tampa, FL 33612', away: '5.1 miles away', phone: '(813) 240-7718',
      est: 'none', inv: 'none',
      items: [], sold: null,
      plan: { visit: 3, of: 10, prepaid: true, total: 6000 }
    },
    /* 13.11 demo: an estimate visit with nothing on it — no items, no
       estimate — to build the estimate from the first option */
    {
      cust: '10655', no: 1, newCust: true,
      name: 'Paul Bennett', when: 'Today, 6:30 PM', brief: 'Old AC, wants options for a new system', type: 'Estimate',
      addr: '7012 N Himes Ave, Tampa, FL 33614', away: '4.6 miles away', phone: '(813) 555-0142',
      est: 'none', inv: 'none', items: [], sold: null
    }
  ];
  /* M3-11 demo: the job the office dispatches during the call. It lives at
     the end of the list once the push has brought it, reload or not. */
  var DEMO_DISPATCH = {
    cust: '10624', no: 4,
    name: 'Lisa Brown', when: 'Today, 5:30 PM', brief: 'Furnace makes a banging noise', type: 'Demand Service',
    addr: '3802 W Kennedy Blvd, Tampa, FL 33609', away: '7.25 miles away', phone: '(813) 555-0187',
    est: 'none', inv: 'none', items: [], sold: null
  };
  if (recall('demoDispatched', false)) JOBS.push(DEMO_DISPATCH);

  /* =========================================================
     The job's items.

     Two rules, both Marek's, when asked whether a job's price comes from
     the estimate or from the items: "It should be both." With an approved
     estimate the signed option is the price — the customer agreed to a
     number, not to a shopping list. Without one, the job is worth what its
     items are worth at their own unit prices.

     Each line stands alone: what it is, what it cost, how many. The
     quantity is the part that changes on site, so it is a stepper rather
     than a number printed on a chip.
     ========================================================= */
  var jobItemsRefs = null;
  (function () {
    var root = byId('job-general'); if (!root) return;
    var head = sel(root, 'Items')[0];
    if (!head) { MISS.push('job-general :: items'); return; }
    var headRow = head.parentElement, card = headRow.parentElement;
    var addBtn = card && card.lastElementChild;
    if (!card || !addBtn || addBtn === headRow) { MISS.push('job-general :: items card'); return; }
    jobItemsRefs = { card: card, count: headRow.lastElementChild, add: addBtn };
    // the design's two placeholder rows are a mock-up — real items replace them
    $$(':scope > div', card).forEach(function (e) {
      if (e !== headRow && e !== addBtn) e.remove();
    });
  })();

  /* M6-3 / M7-3 / M7-5: an item carries its own tax, frozen on the line.
     The price book is not taxable unless said; these items are, at 7.5%.
     A line = quantity × unit price + that line's tax (rounded per line). */
  function taxTable() { return {
    'Capacitor 45/5 µF': 7.5, 'Capacitor 45/5 MFD': 7.5, 'Condenser Fan Motor': 7.5, 'Blower Motor 1/2 HP': 7.5,
    'Thermostat Replacement': 7.5, 'R-410A Refrigerant (lb)': 7.5, 'Compressor, scroll 3-ton': 7.5,
    'Refrigerant R-410A, 4 lb': 7.5, 'UV Air Purifier': 7.5, 'Copper pipe 3/4 in': 7.5
  }; }
  var TAX_PCT = taxTable();
  function taxPct(it) {
    if (!it) return 0;
    if (typeof it.taxPct === 'number') return it.taxPct;
    return (TAX_PCT || taxTable())[it.name] || 0;
  }
  function lineTax(it) {
    if (!it || it.incl) return 0;
    return Math.round((it.price || 0) * (it.qty || 1) * taxPct(it)) / 100;
  }
  function lineGross(it) {
    if (!it || it.incl) return 0;
    return Math.round(((it.price || 0) * (it.qty || 1) + lineTax(it)) * 100) / 100;
  }
  function taxNote(it) { var t = lineTax(it); return t ? ' + ' + fmt(t) + ' tax' : ''; }
  function jobLabor(j) {
    return ((j && j.items) || []).reduce(function (a, it) { return a + it.labor * it.qty; }, 0);
  }
  function jobItemsTotal(j) {
    return ((j && j.items) || []).reduce(function (a, it) { return a + lineGross(it); }, 0);
  }
  /* Marek, Oct 21: "We want the job amount and invoice amount to match."
     Work added on site goes on the job, so the job is worth the signed
     option (after its discount) plus everything added since. The estimate
     is allowed to differ — the customer asked for more. */
  function siteItems(j) {
    return ((j && j.items) || []).filter(function (it) { return !(j.sold && it.from === 'estimate'); });
  }
  function jobAmount(j) {
    if (!j) return 0;
    var site = siteItems(j).reduce(function (a, it) { return a + (it.diff ? 0 : lineGross(it)); }, 0);
    return Math.round(((j.sold ? j.sold.total : 0) + site) * 100) / 100;
  }
  /* The invoice is made from the job. A job can have several invoices (an
     upsell after the first one is paid), so whatever an earlier invoice
     already billed is not billed again. */
  function invoiceRows(j) {
    var rows = [];
    if (!j) return rows;
    if (j.sold && !j.sold.invoiced) {
      /* QA 16.11 (R-008.1, p.809–811): the option's items are copied as lines,
         as the job shows them; one line only if they no longer add up */
      var opt = (j.items || []).filter(function (it) { return it.from === 'estimate' && !it.inv; });
      var optSum = Math.round(opt.reduce(function (a, it) { return a + lineGross(it); }, 0) * 100) / 100;
      if (opt.length && Math.abs(optSum - (j.sold.list || j.sold.total)) < 0.02) {
        opt.forEach(function (it) {
          var t = lineTax(it);
          rows.push({ name: (it.qty > 1 ? it.qty + ' × ' : '') + it.name + ' (' + j.sold.option + ')' + (t ? ' · incl. ' + fmt(t) + ' tax' : ''),
            price: lineGross(it), tax: t, est: true });
        });
      } else rows.push({ name: j.sold.option + ' — approved estimate', price: j.sold.list || j.sold.total, est: true });
      if (j.sold.discount) rows.push({ name: 'Discount · ' + j.sold.option, price: -j.sold.discount, disc: true, est: true });
    }
    siteItems(j).forEach(function (it) {
      if (it.inv) return;
      var t = lineTax(it);
      rows.push({
        name: (it.qty > 1 ? it.qty + ' × ' : '') + it.name + (it.incl ? ' (included in the sold price)' : it.diff ? ' (from ' + (j.estNo || 'the estimate') + ' · difference)' : it.from === 'site' || it.from === 'manual' ? ' (added on site)' : '') +
          (t ? ' · incl. ' + fmt(t) + ' tax' : ''),
        price: lineGross(it), tax: t
      });
    });
    return rows;
  }
  function mergeItems(into, add) {
    add.forEach(function (it) {
      // a part added on site is its own line, even when the signed option
      // has the same part — and nothing joins a line already invoiced
      var seen = it.sku && into.filter(function (o) {
        return o.sku === it.sku && (o.from === 'estimate') === (it.from === 'estimate') && !o.inv;
      })[0];
      if (seen) seen.qty += it.qty || 1;
      else into.push(it);
    });
    return into;
  }
  function jobAddPicked(picked) {
    var j = JOBS[jobIdx];
    if (!j) { back(); return; }
    j.items = mergeItems(j.items || [], picked.map(function (it) {
      return {
        sku: it.sku, name: it.name, type: it.type, cat: it.cat,
        price: it.price, labor: it.labor, qty: it.qty || 1, from: 'manual'   // the catalog's − 2 + is the quantity
      };
    }));
    renderJobItems();
    back();
    toast(picked.length
      ? picked.length + (picked.length === 1 ? ' item' : ' items') + ' added to the job'
      : 'Nothing selected', picked.length ? 'check_circle' : 'info');
  }

  var QTY_CHIP = 'display:inline-block;margin-top:6px;font:600 12.5px/1 Geist;color:#546478;' +
    'background:#EDF0F5;border-radius:5px;padding:5px 8px';

  /* Quantity is the thing that changes on site — two filters instead of
     one, a second pound of refrigerant. It was a flat "Qty: 2" chip, so
     the only way to correct it was to delete the line and add it again.
     It gets the same stepper the option builder uses, and the line, the
     total and the count all move with it. */
  function lockedMsg(it) {
    return 'This item is on invoice ' + (typeof it.inv === 'string' ? it.inv : invNo()) + '. Add a new line for the extra work';
  }
  function jobItemRow(it, idx) {
    var row = document.createElement('div');
    row.setAttribute('data-jobitem', '1');
    row.className = 'fj-item';
    var meta = [it.sku, it.cat].filter(Boolean).join(' \u00b7 ');
    if (it.from === 'estimate') meta += (meta ? ' \u00b7 ' : '') + 'from the estimate';
    if (!it.inv && it.diff) meta += (meta ? ' \u00b7 ' : '') + 'difference · not invoiced';

    /* Figma 12.12 ("job details"): the name and the line's price; under
       them the SKU, category and the type as a coloured dot-word, with
       "$89.00 each" under the price; then − 1 + in three boxes and a red
       bin. A line on an invoice has a greyed quantity and says where it is. */
    row.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">' +
      '<div data-nm style="flex:1;min-width:0;font:500 15px/1.3 Geist"></div>' +
      '<div data-price style="font:600 15px/1.3 Geist;flex:none;text-align:right"></div>' +
      '</div>' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-top:3px">' +
      '<div style="flex:1;min-width:0;font:400 13.5px/1.4 Geist;color:#546478"><span data-meta></span><span data-chip></span></div>' +
      '<span data-unit style="font:400 12.5px/1.4 Geist;color:#546478;flex:none;text-align:right"></span>' +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:10px">' +
      '<div class="fj-step">' +
      '<div data-minus><span class="mi">remove_circle_outline</span></div>' +
      '<div data-qty></div>' +
      '<div data-plus><span class="mi">add_circle_outline</span></div>' +
      '</div>' +
      '<div data-drop class="fj-bin"><span class="mi">delete_outline</span></div>' +
      '</div>';

    $('[data-nm]', row).textContent = it.name;
    $('[data-meta]', row).textContent = meta;
    var tdef = ITEM_TYPE[it.type] || ITEM_TYPE.material;
    $('[data-chip]', row).innerHTML = '<span class="fj-dot" style="color:' + (it.type === 'material' ? '#16A34A' : tdef[1]) + '">\u2022 ' + tdef[0] + '</span>';
    $('[data-unit]', row).textContent = fmt(it.price) + ' each';

    function paintRow() {
      $('[data-qty]', row).textContent = String(it.qty);
      $('[data-price]', row).textContent = fmt(lineGross(it));
      if (lineTax(it)) $('[data-unit]', row).textContent = fmt(it.price) + ' each' + taxNote(it);
      $('[data-minus]', row).style.opacity = it.qty > 1 && !it.inv ? '' : '.35';
      $('[data-plus]', row).style.opacity = it.inv ? '.35' : '';
    }
    paintRow();
    if (it.inv) {
      var ctl0 = $('[data-drop]', row).parentElement;
      ctl0.classList.add('fj-locked');
      ctl0.innerHTML = '<div class="fj-step"><div data-qty class="off">' + it.qty + '</div></div>' +
        '<span data-lockmsg data-tap="1" class="fj-lockmsg"><span class="mi">lock</span><span></span></span>';
      ctl0.lastElementChild.lastElementChild.textContent = 'Invoiced on ' + (typeof it.inv === 'string' ? it.inv : invNo());
      ctl0.lastElementChild.addEventListener('click', function (ev) { ev.stopPropagation(); toast(lockedMsg(it), 'lock'); }, true);
      return row;
    }

    [['[data-minus]', -1], ['[data-plus]', 1]].forEach(function (p) {
      var b = $(p[0], row);
      b.dataset.tap = '1';
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (it.inv) { toast(lockedMsg(it), 'lock'); return; }
        var next = it.qty + p[1];
        if (next < 1) return;
        it.qty = next;
        paintRow();
        saveJobs();
        paintJobTotal();
      }, true);
    });

    var drop = $('[data-drop]', row);
    drop.dataset.tap = '1';
    drop.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (it.inv) { toast(lockedMsg(it), 'lock'); return; }
      var j = JOBS[jobIdx]; if (!j) return;
      j.items.splice(idx, 1);
      saveJobs();
      renderJobItems();
      toast('Item removed from the job', 'delete_outline');
    }, true);

    return row;
  }

  function saveJobs() {
    remember('jobs', JOBS.map(function (j) {
      return { est: j.est, inv: j.inv, items: j.items, sold: j.sold, done: !!j.done, expenses: j.expenses,
        sentAt: j.sentAt || '', estType: j.estType || '', signoff: j.signoff || null, estNo: j.estNo || '', estTmp: !!j.estTmp, reopened: !!j.reopened, reopenReason: j.reopenReason || '', paused: !!j.paused, cancelled: !!j.cancelled, completedAt: j.completedAt || '', rcFilled: !!j.rcFilled, reopenReq: j.reopenReq || null, estDeclined: j.estDeclined || null, invNeeded: typeof j.invNeeded === 'boolean' ? j.invNeeded : null, paperApproved: j.paperApproved || null, pausedAt: j.pausedAt || 0, pausedFrom: j.pausedFrom || '', pauseReason: j.pauseReason || '', startReq: j.startReq || null, officeStartAt: j.officeStartAt || '', invList: j.invList || null, estSig: j.estSig || '', estBelow: j.estBelow || null, estMismatch: j.estMismatch || null, installTpls: j.installTpls || null };
    }));
  }

  var jobTotalEl = null;
  /* Only the money moves when a quantity does — rebuilding every row would
     throw away the stepper the finger is still on. */
  function paintJobTotal() {
    if (!jobTotalEl) return;
    var j = JOBS[jobIdx] || {};
    var tot = $('[data-tot]', jobTotalEl);
    if (tot) tot.textContent = fmt(jobAmount(j));
  }

  function renderJobItems() {
    if (!jobItemsRefs) return;
    var R = jobItemsRefs, j = JOBS[jobIdx] || {}, items = j.items || [];
    $$('[data-jobitem]', R.card).forEach(function (e) { e.remove(); });
    if (R.count) R.count.textContent = String(items.length);

    // Figma 12.12 ("empty state example"): the head, one line of text, no Total
    R.card.classList.toggle('fj-noitems', !items.length);
    if (!items.length) {
      var empty = document.createElement('div');
      empty.setAttribute('data-jobitem', '1');
      empty.className = 'fj-empty';
      empty.textContent = 'No items have been added to this job.';
      R.card.insertBefore(empty, R.add);
      if (!j.sold) { jobTotalEl = null; return; }
    }
    items.forEach(function (it, i) {
      var row = jobItemRow(it, i);
      /* What the customer signed for is not re-counted or struck off on the
         job: the signed estimate sets the price. Those rows lose their
         stepper and bin and say so; anything added on site keeps both. */
      if (it.from === 'estimate' && j.sold) {
        var ctl = $('[data-drop]', row); ctl = ctl && ctl.parentElement;
        if (ctl) {
          ctl.classList.add('fj-locked');
          ctl.innerHTML = '<div class="fj-step"><div data-qty class="off">' + it.qty + '</div></div>' +
            '<span class="fj-lockmsg"><span class="mi">lock</span><span></span></span>';
          ctl.lastElementChild.lastElementChild.textContent = 'Set by the signed ' + j.sold.option;
        }
      }
      /* M7-5 (#88): a part the sold price already covers is on the job for
         the record and bills $0 */
      if (j.sold && it.from !== 'estimate' && !it.inv && !it.diff) {
        var inc = document.createElement('div');
        inc.dataset.incl = String(i); inc.dataset.tap = '1';
        inc.setAttribute('style', 'display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:10px;font:500 13px/1.3 Geist;color:#33475B');
        inc.innerHTML = '<span>Included in the sold price' + (it.incl ? ' <span style="color:#8A97A8;font-weight:400">· Included · $0.00</span>' : '') + '</span>' + switchHtml(!!it.incl);
        row.appendChild(inc);
        if (it.incl) { var pr = $('[data-price]', row); if (pr) pr.innerHTML = '<span style="text-decoration:line-through;color:#A9B4C2;font-weight:500">' + fmt(it.price * it.qty) + '</span><br><span style="color:#16A34A">$0.00</span>'; }
      }
      R.card.insertBefore(row, R.add);
    });
    if (!R.card.dataset.inclwired) {
      R.card.dataset.inclwired = '1';
      R.card.addEventListener('click', function (ev) {
        var t = ev.target.closest('[data-incl]'); if (!t) return;
        ev.stopPropagation();
        var jj = JOBS[jobIdx], it = jj && jj.items[+t.dataset.incl]; if (!it) return;
        if (it.inv) { toast(lockedMsg(it), 'lock'); return; }
        it.incl = !it.incl; saveJobs();
        renderJobItems(); paintPayScreens();
        toast(it.incl ? it.name + ' — included in the sold price · $0.00' : it.name + ' — billed at ' + fmt(it.price * it.qty), 'sell');
      }, true);
    }

    var sold = j.sold;
    var total = jobAmount(j);
    if (sold && sold.discount) {
      var dl = document.createElement('div');
      dl.setAttribute('data-jobitem', '1');
      dl.setAttribute('style', 'display:flex;justify-content:space-between;gap:10px;padding:11px 0 3px;' +
        'border-top:1px solid #EDF0F5;font:500 13.5px/1.3 Geist;color:#546478');
      dl.innerHTML = '<span>Discount <span style="font-weight:400;color:#8A97A8">· on ' + sold.option + '</span></span>' +
        '<span style="font-weight:600;color:#16A34A;white-space:nowrap">−' + fmt(sold.discount) + '</span>';
      R.card.insertBefore(dl, R.add);
    }
    var foot = document.createElement('div');
    jobTotalEl = foot;
    foot.setAttribute('data-jobitem', '1');
    foot.className = 'fj-total';
    foot.innerHTML = '<div><div class="fj-totl">Total</div>' +
      '<div data-src class="fj-tothint"></div></div>' +
      '<span data-tot class="fj-totv"></span>';
    var extra = siteItems(j).length;
    $('[data-src]', foot).textContent = sold
      ? sold.option + ' approved' + (extra ? ' + ' + extra + ' more ' + (extra === 1 ? 'item' : 'items') + ' on the job' : '') + ' — the invoice bills the same'
      : 'Job items at unit price - the invoice bills the same';
    $('[data-tot]', foot).textContent = fmt(total);
    R.card.insertBefore(foot, R.add);
  }

  goBacks = recall('goBacks', []);

  if (recall('declined', false)) markDeclined();

  /* =========================================================
     Pricing preview: what the customer is actually shown.

     Three radios and an "Add extra notes" that did nothing, under a
     label — "Pricing preview type" — that does not say whose preview or
     when they would see it. It decides what lands on the option card at
     the customer's kitchen table: the monthly, the total, or both.

     So it drives the cards. Total only strips the monthly and its
     toggle; monthly only strips the total. Choosing something the plan
     cannot deliver is not possible — with no financing there is no
     monthly to show.
     ========================================================= */
  /* Marek, Oct 12: as in the web app — the customer is shown either the
     full amount or the monthly payment under the plan; the full price is
     a tap away from the monthly. R-007.1: which of the two, and under
     which plan, is the option's own choice. */
  // the letter the option gets if the technician leaves the field alone
  var optionNameTyped = '';
  /* Marek, Oct 12: warranty is written on the option — up to three lines,
     optional — and read on its card. */
  var optionWarranties = recall('optionWarranties', {});
  var custPicked = false;                         // has the customer tapped an option on the customer view
  var warrantyField;          // assigned where the form is built, earlier in the file; no initialiser
  // the three fields as one line; a label with no title and no detail is no warranty
  function typedWarranty() {
    if (!warrantyField) return null;
    var w = {}, any = false;
    WARRANTY_FIELDS.forEach(function (f) {
      w[f.key] = warrantyField[f.key] ? norm(warrantyField[f.key].value) : '';
      if (w[f.key] && f.key !== 'label') any = true;
    });
    return any ? w : null;
  }
  function fillWarranty(w) {
    if (!warrantyField) return;
    WARRANTY_FIELDS.forEach(function (f) {
      var inp = warrantyField[f.key]; if (!inp) return;
      inp.value = w && typeof w === 'object' ? (w[f.key] || '') : (f.key === 'title' && w ? String(w).slice(0, f.max) : '');
    });
    paintWarrantyCounts();
  }
  function paintWarrantyCounts() {
    if (!warrantyField) return;
    WARRANTY_FIELDS.forEach(function (f) {
      var c = $('[data-wcount="' + f.key + '"]');
      if (c && warrantyField[f.key]) c.textContent = warrantyField[f.key].value.length + ' / ' + f.max;
    });
  }
  // a line saved before the three fields was one free text
  function warrantyText(w) {
    if (!w) return '';
    if (typeof w === 'string') return w;
    return [w.label, w.title, w.detail].filter(Boolean).join(' · ');
  }
  // what the option form holds besides its items: the warranty line and the plan
  function keepOptionExtras(name, warranty) {
    if (!name) return;
    // QA 16.11 (R-007.3): the note went to "Option <last letter>", or nowhere on an edit
    if (optionNoteText) optionNotes[name] = optionNoteText; else delete optionNotes[name];
    remember('optionNotes', optionNotes);
    optionNoteText = '';
    if (warranty) optionWarranties[name] = warranty; else delete optionWarranties[name];
    remember('optionWarranties', optionWarranties);
    optionPlans[name] = formPlanIdx;
    remember('optionPlans', optionPlans);
    var card = optList && $$(':scope > div', optList).filter(function (c) { return optionName(c) === name; })[0];
    paintCardWarranty(card, name);
    if (card && typeof paintCardExtras === 'function') paintCardExtras(card);
    fillWarranty(NEW_WARRANTY);
    paintPlanEverywhere();
  }
  /* QA 16.11 (R-007.1, p.651–654): the warranty is printed at the foot of
     the option wherever the customer sees it */
  function warrantyEl(name) {
    var text = warrantyText(optionWarranties[name]); if (!text) return null;
    var line = document.createElement('div');
    line.dataset.warranty = '1';
    line.setAttribute('style', 'display:flex;gap:7px;align-items:flex-start;margin-top:8px;padding-top:8px;border-top:1px dashed #DDE3EE;font:400 12.5px/1.4 Geist;color:#546478');
    line.innerHTML = '<span class="mi" style="font-size:16px;color:#4A6FA5;flex:none">verified_user</span><span style="white-space:pre-line"></span>';
    line.children[1].textContent = text;
    return line;
  }
  function optTaxOf(n) {
    return Math.round((OPTION_ITEMS[n] || []).reduce(function (a, it) { return a + lineTax(it); }, 0) * 100) / 100;
  }
  function paintCardWarranty(card, name) {
    if (!card) return;
    var line = $('[data-warranty]', card);
    var text = warrantyText(optionWarranties[name]);
    if (!text) { if (line) line.remove(); return; }
    if (!line) {
      line = document.createElement('div');
      line.dataset.warranty = '1';
      line.setAttribute('style', 'display:flex;gap:7px;align-items:flex-start;margin-top:9px;font:400 12.5px/1.4 Geist;color:#546478');
      line.innerHTML = '<span class="mi" style="font-size:16px;color:#4A6FA5;flex:none">verified_user</span><span style="white-space:pre-line"></span>';
    }
    // at the foot of the option's items, as on the customer's copy
    var ib = typeof cardItemsBox === 'function' ? cardItemsBox(card) : null;
    if (ib) ib.appendChild(line); else card.appendChild(line);
    line.style.paddingTop = '8px'; line.style.borderTop = '1px dashed #DDE3EE';
    line.children[1].textContent = text;
  }
  function paintOptionName() {
    optionNameTyped = freeOptionName();
    var e = $('[data-optname]'); if (!e) return;
    e.value = optionNameTyped;
  }
  function typedOptionName() { return optionNameTyped; }

  /* =========================================================
     Two fields at the top of a new option.

     Three radio rows took a third of the screen to say one thing, above
     the items they were describing — the board draws a field with the
     answer in it and a chevron. The rows themselves are good rows, so
     they move into a sheet rather than being redrawn, and keep the wiring
     they already had.

     The name beside them is the letter the option will be given. It is a
     field so it reads like the one under it, and it is not editable: the
     letter is what every card, total and signature refers to.
     ========================================================= */
  /* The app writes a field as a white card with a hairline border — the
     closeout, the notes, the job card all do. A grey box with a heavy
     underline is a different app's furniture, so these two wear the same
     card as everything else.

     And a dropdown drops down. A bottom sheet is for a choice that
     deserves the whole screen; three words under the field you tapped do
     not, and the sheet covers the items the choice is about. */
  // the form column already spaces its children by 16px; a margin on top of
  // that is where the long gaps between the two fields came from
  var FIELD = 'display:block;background:#fff;border:1px solid #DDE3EE;border-radius:11px;' +
    'padding:12px 14px';
  var FIELD_LABEL = 'font:500 12.5px/1 Geist;color:#546478';
  var FIELD_VALUE = 'font:500 15.5px/1.2 Geist;color:#1A2332;margin-top:7px';
  var previewField = null;
  var paintFormPlan = function () { };
  function planName(p) { return p.rate ? p.name + ' ' + p.rate.toFixed(2) + '%' : p.name; }
  function setFormPlan(i) {
    formPlanIdx = PLANS[i] ? i : DEFAULT_PLAN;
    paintFormPlan();
    paintOptionSummary();
  }

  (function () {
    var root = byId('est-new-option'); if (!root) return;
    var head = sel(root, 'Pricing preview type')[0];
    var nameLabel = sel(root, 'Option name')[0];
    var nameBox = nameLabel && nameLabel.nextElementSibling;
    if (!head) { MISS.push('est-new-option :: preview type'); return; }

    var rows = ['Monthly payment + Total', 'Total only', 'Monthly payment only']
      .map(function (l) { var e = sel(root, l)[0]; return e && e.parentElement; });
    if (rows.some(function (r) { return !r; })) { MISS.push('est-new-option :: preview rows'); return; }

    // the field takes the heading's place; the rows sit in a holder of their own
    var holder = head.parentElement;
    var field = document.createElement('div');
    field.dataset.tap = '1';
    // Figma 12.12 ("add option"): the label above the field, the field a select with its list under it
    field.className = 'fj-select'; field.style.position = 'relative';
    field.innerHTML = '<span data-previewval data-selval></span><span class="mi" data-chev>expand_more</span>';
    var plab = document.createElement('div'); plab.className = 'fj-lb'; plab.textContent = 'Price shown';
    holder.insertBefore(plab, head);
    holder.insertBefore(field, head);
    head.remove();
    previewField = $('[data-previewval]', field);

    /* The board's three rows are cards, and three cards inside a dropdown
       are three cards inside a dropdown. The control keeps its choices and
       draws them as a list, which is what a dropdown is; the rows the board
       drew go with the heading they belonged to. */
    rows.forEach(function (r) { r.remove(); });

    var panel = document.createElement('div');
    panel.hidden = true;
    panel.setAttribute('style', 'position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:40;' +
      'background:#fff;border:1px solid #C8D5E8;border-radius:11px;overflow:hidden;' +
      'box-shadow:0 12px 28px rgba(26,35,50,.18)');
    panel.className = 'fj-selpanel';
    /* The choices are the plan for this option: the full amount, or one of
       the company's finance plans by name and monthly percentage. */
    PLANS.forEach(function (p, i) {
      var label = planName(p);
      var r = document.createElement('div');
      r.dataset.preview = String(i);
      r.dataset.tap = '1';
      r.setAttribute('style', 'display:flex;align-items:center;gap:11px;padding:14px 14px;' +
        'font:500 15px/1.2 Geist;color:#1A2332' + (i ? ';border-top:1px solid #EDF0F5' : ''));
      r.innerHTML = '<span class="mif" data-tick style="font-size:19px;color:#4A6FA5;width:21px"></span>' +
        '<span style="flex:1"></span>';
      r.children[1].textContent = label;
      panel.appendChild(r);
    });
    field.appendChild(panel);

    var chev = $('[data-chev]', field);
    function close() { panel.hidden = true; chev.textContent = 'expand_more'; }
    function paintPanel() {
      $$('[data-preview]', panel).forEach(function (r) {
        var on = +r.dataset.preview === formPlanIdx;
        $('[data-tick]', r).textContent = on ? 'radio_button_checked' : 'radio_button_unchecked';
        $('[data-tick]', r).style.color = on ? '#4A6FA5' : '#C8D5E8';
        r.style.background = on ? '#F5F8FC' : '';
      });
    }
    panel.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-preview]'); if (!r) return;
      ev.stopPropagation();
      var i = +r.dataset.preview;
      setFormPlan(i);
      close();
      toast(i === 0 ? 'This option shows the full amount' : 'This option shows ' + planName(PLANS[i]) + ' — the monthly payment', 'visibility');
    }, true);
    paintFormPlan = function () {
      previewField.textContent = planName(PLANS[formPlanIdx]);
      paintPanel();
    };
    paintFormPlan();
    panel.addEventListener('click', function (ev) { ev.stopPropagation(); }, true);
    field.addEventListener('click', function (ev) {
      if (panel.contains(ev.target)) return;             // a choice, not the field
      ev.stopPropagation();
      panel.hidden = !panel.hidden;
      chev.textContent = panel.hidden ? 'expand_more' : 'expand_less';
    }, true);
    // anywhere else closes it, the way a dropdown does
    document.addEventListener('click', function (ev) {
      if (!panel.hidden && !field.contains(ev.target)) close();
    }, true);

    if (nameBox) {
      nameLabel.remove();
      nameBox.removeAttribute('style');
      nameBox.innerHTML = '<div class="fj-lb">Option name</div>' +
        '<input data-optname class="fj-inp" maxlength="24" placeholder="e.g. Option A">';
      // what was typed is kept as it is typed, not read back off the field at
      // save time — the catalog trip in between makes that a guess
      $('[data-optname]', nameBox).addEventListener('input', function (ev) {
        optionNameTyped = norm(ev.target.value);
      });
    }

  })();

  /* A note the technician wants on the option — a reason, a caveat, what
     the price does not cover. It rides with the option to the customer. */
  var optionNoteText = '';

  /* "Note added — tap to edit" tells you a note exists and hides what it
     says. The note is three lines the customer will read; it is shown. */
  /* Figma 12.12 ("add option"): "Note" is a field of the form, always
     there — what is typed is the option's note, with no button to open it
     and none to save it. */
  function optionNoteArea() {
    var root = byId('est-new-option'); if (!root) return null;
    var ta = $('[data-optnotearea]', root);
    if (ta) return ta;
    var btn = $('[data-act="optionNote"]', root);
    if (!btn) return null;
    var box = document.createElement('div');
    box.innerHTML = '<div class="fj-lb">Note</div>' +
      '<textarea data-optnotearea class="fj-inp fj-area" rows="4" placeholder="Enter note"></textarea>';
    btn.parentElement.insertBefore(box, btn);
    btn.remove();
    ta = $('textarea', box);
    ta.addEventListener('input', function () { optionNoteText = ta.value.trim(); });
    return ta;
  }
  function paintOptionNote() {
    var ta = optionNoteArea(); if (!ta) return;
    if (document.activeElement !== ta || !optionNoteText) ta.value = optionNoteText;
  }
  ACT.optionNote = function () { var ta = optionNoteArea(); if (ta) ta.focus(); };

  /* ---- the plan card, and every monthly figure it drives ---- */
  var planRefs = null;
  (function () {
    var root = byId('est-draft'); if (!root) return;
    var head = sel(root, 'Plan selection')[0];
    // byText lands on the innermost match, so this is the label itself —
    // the tappable row is its parent
    var label = sel(root, 'Ally — 7.99% / 1.29%')[0];
    var drop = label && label.parentElement;
    var card = drop && drop.parentElement;
    if (!head || !label || !card) { MISS.push('est-draft :: plan card'); return; }

    /* R-007.1: the plan is chosen on each option now, so one plan for the
       whole estimate — its dropdown and its rate, APR and terms tiles —
       goes. What is left here applies to every option: the deposit. */
    head.textContent = 'Deposit';
    var why = document.createElement('div');
    why.setAttribute('style', 'font:400 12.5px/1.45 Geist;color:#8A97A8;margin:-6px 0 10px');
    why.textContent = 'What the customer puts down, on every option. The price each option shows — full amount or a finance plan — is set on the option.';
    head.parentElement.insertBefore(why, head.nextElementSibling);

    drop.dataset.tap = '1';
    drop.dataset.go = 'ov-plan';
    drop.dataset.mode = 'overlay';

    var tiles = $$('div', card).filter(function (e) {
      return /background:#F5F7FA;border-radius:8px/.test(e.getAttribute('style') || '');
    });
    toggleDisplay(drop, false);
    if (tiles[0]) toggleDisplay(tiles[0].parentElement, false);
    // the button carries an icon, so only its own text nodes identify it
    var down = sel(root, '~Add down payment')[0];
    planRefs = { label: label, tiles: tiles, down: down || null };
  })();

  /* A deposit is a sum of money, so it is typed as one. Four round numbers
     and a field for everything else was a list pretending to be a keypad —
     three dollars is as likely a figure as five hundred. One field, the
     common amounts beside it, and a line saying what it does to the price. */
  (function () {
    var row = planRefs && planRefs.down; if (!row) return;
    depDrop = dropdown(row);
    if (!depDrop) return;
    depDrop.panel.setAttribute('style',
      (depDrop.panel.getAttribute('style') || '') + ';padding:14px');
    /* Figma 12.12 ("estimate"): the field and the six amounts are in the
       Deposit card itself, always there — no row to tap first. */
    depDrop.panel.innerHTML =
      '<div class="fe-money"><span>$</span><input data-depinput class="fj-inp" inputmode="decimal" placeholder="0.00"></div>' +
      '<div data-depchips class="fe-chips"></div>' +
      '<div data-dephint hidden></div>';
    depDrop.panel.hidden = false;

    var chips = $('[data-depchips]', depDrop.panel);
    [10, 20].forEach(function (p) {
      var c = document.createElement('span');
      c.dataset.tap = '1';
      c.dataset.deppct = String(p);
      c.textContent = p + '%';
      chips.appendChild(c);
    });
    DEPOSIT_QUICK.forEach(function (v) {
      var c = document.createElement('span');
      c.dataset.tap = '1';
      c.dataset.dep = String(v);
      c.textContent = v ? '$' + v.toLocaleString('en-US') : 'None';
      chips.appendChild(c);
    });
    // on the panel itself: the panel stops a click from travelling further in, so a listener on the chips' own row never heard one
    depDrop.panel.addEventListener('click', function (ev) {
      var c = ev.target.closest('[data-dep],[data-deppct]'); if (!c) return;
      ev.stopPropagation();
      if (c.dataset.deppct) { depositPct = +c.dataset.deppct; deposit = 0; }
      else { depositPct = 0; deposit = +c.dataset.dep; }
      remember('depositPct', depositPct);
      var inp = $('[data-depinput]', depDrop.panel);
      inp.value = deposit ? deposit.toFixed(2) : '';
      paintDeposit();
      paintPlanEverywhere();
    }, true);
    $('[data-depinput]', depDrop.panel).addEventListener('input', function (ev) {
      deposit = Math.max(0, parseFloat(String(ev.target.value).replace(/[^0-9.]/g, '')) || 0);
      if (deposit > 0) { depositPct = 0; remember('depositPct', 0); }
      paintDeposit();
      paintPlanEverywhere();
    });
    paintDeposit();
  })();

  function paintPlanCard() {
    if (!planRefs) return;
    if (planRefs.down) {
      // the row carries its own dropdown now, so the last child is the panel;
      // the label is the row's own text
      var txt = [].slice.call(planRefs.down.childNodes).filter(function (n) {
        return n.nodeType === 3 && norm(n.nodeValue);
      })[0];
      if (txt) txt.nodeValue = depositPct > 0 ? 'Deposit ' + depositPct + '% of each option' : deposit ? 'Deposit ' + fmt(deposit) : 'Add deposit';
    }
  }

  /* Every card's "/month" was a number from the mock-up, and the "Tap for
     monthly" it sits next to never did anything. Both are the same sum. */
  var PER_MONTH = '<span style="font:500 13px/1 Geist;color:#546478"> / month</span>';
  function paintOptionPrices(screenId) {
    var root = byId(screenId); if (!root) return;
    var cards = $$('div', root).filter(function (e) {
      return /border-radius:12px/.test(e.getAttribute('style') || '') && optionName(e);
    });
    cards = cards.filter(function (e) { return !cards.some(function (o) { return o !== e && o.contains(e); }); });
    cards.forEach(function (c) {
      var total = OPTION_TOTALS[optionName(c)] || 0;
      var hint = $$('span', c).filter(function (e) { return /^Show (total|monthly)$/.test(norm(e.textContent)); })[0];
      var priceEl = $$('span', c).filter(function (e) {
        return /^\$[\d,]+\.\d\d/.test(norm(e.textContent)) && /font:700/.test(e.getAttribute('style') || '');
      })[0];
      if (!priceEl) return;
      // Marek, Oct 21: the customer sees the discount — it is part of the sale
      var off = optionDiscount(optionName(c));
      var disc = $('[data-disc]', c);
      if (off && !disc) {
        disc = document.createElement('div');
        disc.dataset.disc = '1';
        // the price row is the card's footer: the line continues it
        disc.setAttribute('style', 'font:500 12.5px/1.35 Geist;color:#16A34A;padding:0 14px 11px;margin-top:-3px;background:#F8FAFD');
        priceEl.parentElement.insertAdjacentElement('afterend', disc);
      }
      if (disc) {
        disc.hidden = !off;
        disc.textContent = off ? 'List ' + fmt(optionList(optionName(c))) + ' · Discount −' + fmt(off) : '';
      }
      // the option's own plan: the full amount, or a plan by name and %
      var op = planOf(optionName(c));
      var pl = $('[data-planln]', c);
      if (!pl) {
        pl = document.createElement('div');
        pl.dataset.planln = '1';
        pl.setAttribute('style', 'font:500 12.5px/1.35 Geist;color:#546478;padding:0 14px 11px;margin-top:-3px;background:' +
          (/background:#EBF0F8/.test(priceEl.parentElement.getAttribute('style') || '') ? '#EBF0F8' : '#F8FAFD'));
        (disc || priceEl.parentElement).insertAdjacentElement('afterend', pl);
      }
      pl.hidden = !op.rate;
      pl.textContent = op.rate ? planName(op) + ' • ' + fmt(total) + ' full amount' : '';
      if (!op.rate) {
        if (hint) hint.hidden = true;
        priceEl.textContent = fmt(total); return;
      }
      if (hint) hint.hidden = false;
      // a financed option opens on its monthly; the full amount is a tap away
      var showingMonthly = !hint || hint.dataset.shown !== 'total';
      if (showingMonthly) priceEl.innerHTML = fmt(monthlyFor(total, op)) + PER_MONTH;
      else priceEl.textContent = fmt(total);
      if (hint) hint.textContent = showingMonthly ? 'Show total' : 'Show monthly';

      if (hint && !hint.dataset.tap) {
        hint.dataset.tap = '1';
        hint.addEventListener('click', function (ev) {
          ev.stopPropagation();
          hint.dataset.shown = hint.dataset.shown === 'total' ? 'monthly' : 'total';
          paintOptionPrices(screenId);
        }, true);
      }
    });
  }

  function paintPlanEverywhere() {
    paintPlanCard();
    ['est-draft', 'est-review', 'est-ready', 'est-customer'].forEach(paintOptionPrices);
    paintOptionSummary();
    paintCustomerPlan();
    paintApproved();
  }

  /* SOP: four options, every one of them, presented most expensive first.
     Option A's card shows a monthly figure rather than its total, so its
     total comes from the option screen's own adjusted total ($1,089) —
     the design's number, not an invented one. */
  var OPTION_TOTALS = { 'Option A': 1089, 'Option B': 929, 'Option C': 1109 };

  /* A price on its own can't be sold onto a job — the job needs the items.
     The design's option cards already list them, so they are read back out
     of the accepted markup rather than invented alongside it. */
  var OPTION_ITEMS = {};
  /* Marek, Oct 21: the option's items at their own prices, and whatever the
     technician took off it as a separate discount line. */
  function optionList(name) {
    return Math.round((OPTION_ITEMS[name] || []).reduce(function (a, it) {
      return a + lineGross(it);
    }, 0) * 100) / 100;
  }
  function optionDiscount(name) {
    var list = optionList(name), total = OPTION_TOTALS[name] || 0;
    var d = Math.round((list - total) * 100) / 100;
    return list && d > 0.004 ? d : 0;
  }
  function seedOptionItems(screenId) {
    var root = byId(screenId); if (!root) return;
    var cards = $$('div', root).filter(function (e) {
      return /border-radius:12px/.test(e.getAttribute('style') || '') && optionName(e);
    });
    cards = cards.filter(function (e) { return !cards.some(function (o) { return o !== e && o.contains(e); }); });
    cards.forEach(function (c) {
      var name = optionName(c);
      if (!name || OPTION_ITEMS[name]) return;
      var lines = $$('div', c).filter(function (e) { return /font:400 14px/.test(e.getAttribute('style') || ''); });
      var items = lines.map(function (e) {
        var q = $('span', e);
        var nm = norm(e.textContent).replace(/^[0-9]+[ ]*/, '');
        var reg = BY_NAME[nm];
        var base = reg || { sku: '', name: nm, type: 'service', cat: '', price: 0, labor: 0 };
        return {
          sku: base.sku, name: base.name, type: base.type, cat: base.cat,
          price: base.price, labor: base.labor,
          qty: parseInt(norm(q ? q.textContent : '1'), 10) || 1
        };
      });
      if (items.length) OPTION_ITEMS[name] = items;
    });
  }

  // the name is a <span> on the draft screen and a <div> on Ready to present
  /* The name was found by matching "Option" and a letter, which is fine
     until a technician calls one "Premium". The element is marked the first
     time it is found and read by that mark afterwards, so a card answers to
     whatever it has been called. */
  function optionTitleEl(card) {
    var n = $('[data-optitle]', card);
    if (n) return n;
    n = $$('span,div', card).filter(function (e) {
      return !e.children.length && /^Option [A-Z]$/.test(norm(e.textContent));
    })[0];
    if (n) n.dataset.optitle = '1';
    return n || null;
  }
  function optionName(card) {
    var n = optionTitleEl(card);
    return n ? norm(n.textContent) : '';
  }
  function optionTotal(card) {
    var hint = $$('span', card).filter(function (e) { return /^Show (total|monthly)$/.test(norm(e.textContent)); })[0];
    var priceEl = $$('span', card).filter(function (e) {
      return /^\$[\d,]+\.\d\d/.test(norm(e.textContent)) && /font:700/.test(e.getAttribute('style') || '');
    })[0];
    // "Show total" means the card is currently showing the monthly figure
    if (hint && /Show total/.test(norm(hint.textContent))) return OPTION_TOTALS[optionName(card)] || 0;
    return priceEl ? money(priceEl.textContent) : 0;
  }

  function orderOptionsByPrice(screenId) {
    var root = byId(screenId); if (!root) return 0;
    var cards = $$('div', root).filter(function (e) {
      return optionName(e) && /border-radius:12px/.test(e.getAttribute('style') || '');
    });
    // keep only the outermost card per option
    cards = cards.filter(function (e) { return !cards.some(function (o) { return o !== e && o.contains(e); }); });
    if (cards.length < 2) return cards.length;
    var list = cards[0].parentElement;
    // QA 16.11 (R-007.1, p.647): no forced order — the options stay in the order the technician made them
    // the demo board drew C, A, B — highest price first; letters keep the order they were made in
    var key = function (c, i) { var m = /^Option ([A-Z])$/.exec(optionName(c)); return m ? m[1].charCodeAt(0) : 1000 + i; };
    var k = new Map(cards.map(function (c, i) { return [c, key(c, i)]; }));
    cards.slice().sort(function (a, b) { return k.get(a) - k.get(b); })
      .forEach(function (c) { list.appendChild(c); });
    // anything that isn't an option card (the "add" button) goes back to the end
    $$(':scope > div', list).forEach(function (e) {
      if (!optionName(e)) list.appendChild(e);
    });
    return cards.length;
  }

  /* Overview is the tech's own figures — useful in the morning, in the way
     for the rest of the day. Collapse it and the choice sticks. */
  (function () {
    var root = byId('home'); if (!root) return;
    var head = sel(root, '~Overview')[0];   // the period sits inside the heading, so only its own text names it
    var period = sel(root, 'Week')[0];
    var segRow = period && period.parentElement;
    // by now the tiles' grid has been restyled through .style, so its attribute is re-spelled
    var grid = $$('div', root).filter(function (e) { return e.style.gridTemplateColumns === '1fr 1fr'; })[0];
    if (!head || !segRow || !grid) { MISS.push('home :: overview collapse'); return; }

    head.style.display = 'flex';
    head.style.alignItems = 'center';
    head.style.gap = '3px';
    var chev = document.createElement('span');
    chev.className = 'mi';
    chev.setAttribute('style', 'font-size:22px;color:#8A97A8');
    head.appendChild(chev);

    var KEY = 'v360.overview';
    function remembered() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
    function remember(v) { try { localStorage.setItem(KEY, v); } catch (e) { } }

    var shut = remembered() === 'collapsed';
    function paint() {
      toggleDisplay(segRow, !shut);
      toggleDisplay(grid, !shut);
      chev.textContent = shut ? 'expand_more' : 'expand_less';
    }
    paint();
    head.dataset.tap = '1';
    head.addEventListener('click', function (ev) {
      ev.stopPropagation();
      shut = !shut;
      paint();
      remember(shut ? 'collapsed' : 'open');
    }, true);
  })();

  /* US-M04-4 — En route is a status, so the button holds the pressed state
     and releases on a second tap. */
  var paintEnroute = function () { };
  var paintOnsiteBar = function () { };
  var jobCard = null, homeCardSlot = null;
  /* Home while no job is on, the in-progress screen while one is. The same
     card either way — moved, never rebuilt. */
  function paintCard() {
    if (!jobCard) return;
    var target = state.onsite ? activeCardSlot : homeCardSlot;
    if (!target || jobCard.nextSibling === target) return;
    target.parentElement.insertBefore(jobCard, target);
  }
  function paintDriveTime(secs) {
    var el = $('[data-drivetime]');
    if (!el) return;
    if (secs === undefined) {
      secs = clock.drive + (clock.mode === 'drive' && clock.since
        ? (Date.now() - clock.since) / 1000 : 0);
    }
    el.textContent = shortClock(secs);
  }
  var paintDash = function () { };

  /* Every job screen carries a Start button in its header, and it kept
     offering to start a job that was already running. Hiding it left a
     gap — and the way to end a job was buried in the kebab, so tapping
     the running-job bar landed you on the job with nothing on screen
     that finished it.

     One slot, the next thing to do: Start before, Complete while it
     runs. Home's own Start sits inside a card rather than a header, and
     Home is not reachable while a job is running, so that one just
     hides. */
  var START_STYLE = '', COMPLETE_STYLE = '';
  function paintStartButtons() {
    paintStartButtonsInner();
    // X-3: a helper has no Complete in the header either
    jobHeaderBtns.forEach(function (b) { if (b.dataset.act === 'complete' && isHelper(JOBS[jobIdx])) b.style.display = 'none'; else if (b.dataset.act === 'complete') b.style.display = ''; });
    // a finished job being read has no Start and no Complete
    if (viewPast) jobHeaderBtns.forEach(function (b) { b.style.display = 'none'; });
  }
  function paintStartButtonsInner() {
    $$('.screen [data-act="start"],.screen [data-act="complete"]').forEach(function (b) {
      if (jobHeaderBtns.indexOf(b) > -1) return;
      if (b.dataset.cardbtn) return;        // the card paints its own row
      // Start before the job, Complete during it — one rule, read off
      // whichever the button happens to be
      var run = !!state.onsite && mineRunning();
      toggleDisplay(b, b.dataset.act === 'complete' ? run : !run);
    });
    jobHeaderBtns.forEach(function (b) {
      if (!START_STYLE) START_STYLE = b.getAttribute('style') || '';
      if (!COMPLETE_STYLE) {
        COMPLETE_STYLE = START_STYLE.replace('background:#4A6FA5', 'background:#16A34A');
      }
      if (state.onsite && mineRunning()) {
        b.dataset.act = 'complete';
        b.setAttribute('style', COMPLETE_STYLE);
        b.innerHTML = '<span class="mif" style="font-size:18px">task_alt</span>Complete';
      } else {
        b.dataset.act = 'start';
        b.setAttribute('style', START_STYLE);
        b.innerHTML = '<span class="mif" style="font-size:18px">play_arrow</span>Start';
      }
    });
    toggleDisplay(onsiteBar, !!state.onsite);
  }
  (function () {
    var btn = sel(byId('home'), '@navigation^1')[0];
    if (!btn) { MISS.push('home :: en route'); return; }
    var icon = $('.mi,.mif', btn);
    var OFF = btn.getAttribute('style');
    var ON = OFF.replace('background:#fff', 'background:#EBF0F8')
      .replace('border:1px solid #C8D5E8', 'border:1.5px solid #4A6FA5');
    paintEnroute = function () {
      btn.setAttribute('style', state.enroute ? ON : OFF);
      if (icon) icon.className = state.enroute ? 'mif' : 'mi';
    };
    paintEnroute();
  })();

  /* Pressing Start swapped the whole home screen for the in-progress one
     and took the technician's numbers away with it. A job runs for most of
     the day, so that hid the dashboard for most of the day, with no way
     back to it — the Home tab just landed on the same screen again.

     The dashboard is one set of nodes, not two copies: it moves to
     whichever home is on screen. Under the job while one is running,
     back at the top of Home when there isn't. Every KPI reference,
     the period menu and the Week/Month segment keep working because
     nothing is rebuilt. */
  (function () {
    var home = byId('home'), active = byId('home-active');
    if (!home || !active) return;
    var hs = $('.sc', home), as = $('.sc', active);
    // the collapse block above already appended a chevron into this
    // heading, so only its own text nodes still identify it
    var mark = sel(home, '~Overview')[0];
    if (!hs || !as || !mark) { MISS.push('home :: dashboard'); return; }

    // everything above the job heading is the dashboard
    var top = function (el) { while (el && el.parentElement !== hs) el = el.parentElement; return el; };
    var firstBlock = top(mark);
    var blocks = [];
    for (var b = firstBlock; b; b = b.nextElementSibling) {
      if (sel(b, 'Next jobs').length || sel(b, 'Current job').length) break;
      blocks.push(b);
    }
    var home1st = blocks.length ? blocks[blocks.length - 1].nextElementSibling : null;
    if (!blocks.length) { MISS.push('home :: dashboard blocks'); return; }

    paintDash = function () {
      var onJob = !!state.onsite;
      var target = onJob ? as : hs;
      if (blocks[0].parentElement === target) return;
      // same place either way: Home opens on your numbers, with the job
      // under them, running or not. Nothing on screen changes position
      // because a job started.
      var before = onJob ? as.firstElementChild : home1st;
      // the Next jobs heading sits inside its card now (Figma 12.12): the dashboard goes before that card
      while (before && before.parentElement && before.parentElement !== target) before = before.parentElement;
      blocks.forEach(function (el) { target.insertBefore(el, before); });
    };
  })();

  var jobIdx = 0;
  /* M3-1 / M3-3: the job the drive or work clock is running on. The tech
     can browse the other jobs while one is en route; Start or En route on
     another one pauses it first. */
  var runIdx = recall('runIdx', -1);
  function setRun(i) { runIdx = i; remember('runIdx', i); }
  function mineRunning() { return runIdx < 0 || runIdx === jobIdx; }
  /* M3-3 / M8-1b: the job's status, for what its buttons may offer —
     Completed only from In Progress or Paused; En route never on a job
     that is In Progress. */
  function curStatus() {
    var j = JOBS[jobIdx] || {};
    if (j.done) return 'completed';
    if (state.onsite && mineRunning()) return 'inprogress';
    if (state.enroute && mineRunning()) return 'enroute';
    if (j.paused) return 'paused';
    return 'dispatched';
  }
  function paintJobActions() {
    var ov = byId('ov-job-actions'); if (!ov) return;
    var st = curStatus();
    $$('.mi', ov).forEach(function (ic) {
      var row = ic.parentElement, k = norm(ic.textContent); if (!row) return;
      if (k !== 'task_alt' && k !== 'navigation') return;
      var off = (k === 'task_alt' && !(st === 'inprogress' || st === 'paused')) || (k === 'navigation' && st === 'inprogress');
      row.style.opacity = off ? '.45' : '';
      var sm = $('[data-stnote]', row);
      if (!sm) { sm = document.createElement('div'); sm.dataset.stnote = '1'; sm.setAttribute('style', 'font:400 12px/1.3 Geist;color:#8A97A8;margin-top:3px'); (ic.nextElementSibling || row).appendChild(sm); }
      sm.textContent = off ? (k === 'task_alt' ? 'Start the job first' : 'The job is in progress') : '';
      sm.style.display = off ? '' : 'none';
    });
  }
  var paintJob = function () { };

  /* A job is live from the moment the tech sets off, not from the moment
     they arrive — that is when the dispatcher, the customer and the clock
     all start treating it as the job in hand. Until then it is just the
     next one on the list. */
  function jobActive() { return !!(state.onsite || state.enroute); }
  /* X-3 (call 17.11): several technicians on one job — a lead the office
     picks, and helpers. Everyone sees the job on Home and History and adds
     photos and notes; each presses En route and Start for himself (the job
     takes the first press); only the lead completes it. The card says who
     else is on it. Demo: Brent Kenzie's install is done by two; the More
     demo row makes you the helper, with Tom Baker as the lead. */
  var crewHelper = recall('crewHelper', false);
  function crewOf(j) {
    if (!j || j.cust !== '10377') return null;
    return crewHelper ? { lead: 'Tom Baker', mates: ['Tom Baker', 'Mike Davis'] } : { lead: '', mates: ['Mike Davis'] };
  }
  function crewLabel(j) {
    var c = crewOf(j); if (!c) return '';
    return 'with ' + c.mates.map(function (m) { return m === c.lead ? m + ' (lead)' : m; }).join(', ');
  }
  function isHelper(j) { var c = crewOf(j); return !!(c && c.lead); }
  ACT.demoCrew = function () {
    crewHelper = !crewHelper; remember('crewHelper', crewHelper);
    var l = byId('crewDemoLbl'); if (l) l.textContent = crewHelper ? 'Demo: you are the lead on Brent Kenzie’s install' : 'Demo: you are a helper on Brent Kenzie’s install';
    paintJob(); paintStartButtons(); paintEnroute();
    toast(crewHelper ? 'Brent Kenzie’s install: Tom Baker is the lead, you help — he completes it' : 'Brent Kenzie’s install: you are the lead, Mike Davis helps', 'groups');
  };
  function openJobs() {
    var o = [];
    for (var i = 0; i < JOBS.length; i++) if (!JOBS[i].done && !JOBS[i].cancelled) o.push(i);
    // the job you are driving to comes first under Next jobs (M3-1)
    var at = (state.enroute || state.onsite) ? o.indexOf(runIdx) : -1;
    if (at > 0) { o.splice(at, 1); o.unshift(runIdx); }
    return o;
  }
  function jobStep(by) {
    // the Current job and the Next jobs browse alike (M3-1)
    var o = openJobs(), at = o.indexOf(jobIdx), to = at + by;
    if (at < 0 || to < 0 || to >= o.length) return;
    jobIdx = o[to];
    loadJob();
    paintJob();
  }

  /* The job's own estimate/invoice stage becomes the session state, so the
     Estimate and Finance tabs open where this job actually is. */
  function loadJob() {
    syncInvOwner();
    var j = JOBS[jobIdx];
    state.est = j ? j.est : 'none';
    state.inv = j ? j.inv : 'none';
    syncEstOwner();                  // after the stage: the approved record reads it
    if (typeof paintApproved === 'function') paintApproved();
    renderJobItems();
    renderExpenses();
  }
  function wireCurrentJob() {
    var root = byId('home'); if (!root) return;
    var counter = sel(root, '2 of 3')[0];
    var prev = byIcon(root, 'chevron_left')[0], next = byIcon(root, 'chevron_right')[0];
    var heading = sel(root, 'Next jobs')[0];
    var refs = {
      name: sel(root, 'Randy Johnson')[0],
      when: sel(root, 'Today, 8:00 AM')[0],
      brief: sel(root, 'AC not cooling')[0],
      type: sel(root, 'Estimate')[0],
      phone: sel(root, '(123) 456-7890')[0]
    };
    // address sits in a <div>street<br><span>distance</span></div> next to the pin
    var addrRow = sel(root, '@place^1')[0];
    var addr = addrRow ? $('div', addrRow) : null;
    var awaySpan = addr ? $('span', addr) : null;
    if (!counter || !prev || !next || !heading || !addr || !awaySpan ||
      Object.keys(refs).some(function (k) { return !refs[k]; })) {
      MISS.push('home :: current job'); return;
    }

    /* The card said "Next jobs" over one job that could not be left, and the
       pager counted a queue the arrows would not move through.

       Both halves work now, and the heading tells the tech which half they
       are looking at. Nothing live: "Next jobs", with the arrows walking the
       calls still open so the day can be seen before it starts. Live — en
       route or on site: "Current job", and the pager goes, because there is
       nothing to browse while one job is yours. */
    var pager = counter.parentElement;

    /* When the last job was closed the heading said "Nothing left today"
       over the card of the customer the tech had just left — name, address,
       phone and a live En route button for a call that no longer existed.
       An empty day is its own state, so it gets its own card. */
    var card = refs.name.closest('div[style*="border-radius:14px"]');
    var empty = document.createElement('div');
    empty.hidden = true;
    empty.dataset.homeempty = '1';
    empty.setAttribute('style', 'display:flex;flex-direction:column;align-items:center;gap:9px;' +
      'background:#fff;border:1px solid #DDE3EE;border-radius:14px;padding:30px 22px;text-align:center');
    empty.innerHTML =
      '<span class="mif" style="font-size:32px;color:#16A34A">task_alt</span>' +
      // M3-1: the words of the story, with the last sync time
      '<div style="font:600 16.5px/1.3 Geist">No jobs dispatched to you right now</div>' +
      '<div data-emptysync style="font:400 13.5px/1.5 Geist;color:#546478">' +
      'Last sync Today 9:42 AM · anything dispatch adds shows up here.</div>';
    // Nov 10: no "See today's hours" — the timesheet is Pro (Marek 02.11)
    card.parentElement.insertBefore(empty, card.nextSibling);

    function arrow(el, by) {
      el.dataset.tap = '1';
      el.addEventListener('click', function (ev) { ev.stopPropagation(); jobStep(by); }, true);
    }
    arrow(prev, -1);
    arrow(next, 1);

        paintJob = function () {
      var j = JOBS[jobIdx];
      if (!j) {
        heading.textContent = 'Nothing left today';
        pager.style.display = 'none';
        card.hidden = true;
        empty.hidden = false;
        return;
      }
      card.hidden = false;
      empty.hidden = true;
      // M3-1: "Current job" is In Progress only; on the way it is still Next jobs
      var open = openJobs(), at = open.indexOf(jobIdx), live = !!state.onsite && jobIdx === runIdx;
      heading.textContent = live ? 'Current job' : 'Next jobs';
      pager.style.display = open.length > 1 ? 'flex' : 'none';
      counter.textContent = (at + 1) + '/' + open.length;   // Figma 12.12: a badge beside the heading
      prev.style.color = at > 0 ? '#4A6FA5' : '#A9B4C2';
      next.style.color = at < open.length - 1 ? '#4A6FA5' : '#A9B4C2';
      refs.name.textContent = j.name;
      refs.when.textContent = j.when;
      refs.brief.textContent = j.brief;
      refs.type.textContent = j.type;
      setPhone(refs.phone, j.phone);
      addr.childNodes[0].nodeValue = j.addr;
      // QA 16.11: on site the distance has nothing left to say
      var here = state.onsite && typeof runIdx !== 'undefined' && runIdx === jobIdx;
      awaySpan.textContent = j.gps === 'nomap' || here ? '' : awayText(j.away);
    };
  }

  /* The in-progress screen is the same job — it can't keep showing the
     customer from the design mockup once the tech has moved on. */
  /* The in-progress screen has no card of its own any more. What is left
     to keep current is the green bar in the phone's chrome, which names the
     house you are standing in — and goes grey while the job is paused, so
     a stopped clock never looks like a running one.

     It writes the name into the bar's own text node rather than over the
     whole label, which had been quietly deleting the little white dot
     beside it on the first paint. */
  function wireActiveJobCard() {
    var lbl = onsiteBar && onsiteBar.children[0];
    var txt = lbl && [].slice.call(lbl.childNodes).filter(function (n) {
      return n.nodeType === 3 && norm(n.nodeValue);
    })[0];
    if (!txt) { MISS.push('phone :: on-site bar'); return; }
    paintOnsiteBar = function () {
      var j = JOBS[jobIdx];
      var rj = runIdx > -1 ? JOBS[runIdx] : j;
      txt.nodeValue = (state.paused ? 'Paused · ' : 'In Progress · ') + (rj ? rj.name : '');
      onsiteBar.style.background = state.paused ? '#546478' : '#16A34A';
    };
    var prev = paintJob;
    paintJob = function () { prev(); paintOnsiteBar(); };
  }

  /* The order button read "Confirm & order" before anything had been
     signed, and said so only after it was pressed. R-007.5: it is the
     customer's own words, "I confirm and order" — greyed out until the
     pad is signed, because the signature is the order. */
  var orderBtn = null;
  function paintOrderBtn() {
    if (!orderBtn) return;
    var on = estSigned;
    orderBtn.setAttribute('style', orderBtn.dataset.base +
      (on ? '' : ';background:#EDF0F5;color:#A9B4C2;border-color:#DDE3EE'));
    var icon = $('.mi,.mif', orderBtn);
    if (icon) icon.textContent = on ? 'check_circle' : 'task_alt';
    [].slice.call(orderBtn.childNodes).forEach(function (n) {
      if (n.nodeType === 3 && norm(n.nodeValue)) {
        n.nodeValue = 'I confirm and order';
      }
    });
  }
  (function () {
    var root = byId('est-customer'); if (!root) return;
    orderBtn = $$('[data-act="estOrder"]', root)[0];
    if (!orderBtn) { MISS.push('est-customer :: order button'); return; }
    orderBtn.dataset.base = orderBtn.getAttribute('style') || '';
    paintOrderBtn();
  })();

  // pick up where the tech left off: which job, each job's stage, and the
  // session flags — before the cards are painted
  jobIdx = recall('jobIdx', 0);
  var savedJobs = recall('jobs', []) || [];
  /* The seed changed: the third job used to arrive already quoted, and a
     phone that saved that keeps it quoted for good. A new seed number lets
     that one job start the way the data now says, once. */
  var JOBS_SEED = 3;
  var seedWas = recall('jobsSeed', 1);
  if (seedWas !== JOBS_SEED) {
    if (seedWas < 2 && savedJobs[2] && savedJobs[2].done !== true) savedJobs[2] = null;
    savedJobs[4] = null; savedJobs[5] = null;   // the empty estimate job takes place 4; Lisa moves after it
    remember('jobsSeed', JOBS_SEED);
  }
  savedJobs.forEach(function (s, i) {
    if (!JOBS[i] || !s) return;
    JOBS[i].est = s.est; JOBS[i].inv = s.inv; JOBS[i].done = !!s.done;
    if (s.items) JOBS[i].items = s.items;
    if (s.sold !== undefined) JOBS[i].sold = s.sold;
    if (s.expenses) JOBS[i].expenses = s.expenses;
    if (s.estNo) { JOBS[i].estNo = s.estNo; JOBS[i].estTmp = !!s.estTmp; }
    JOBS[i].reopened = !!s.reopened; JOBS[i].reopenReason = s.reopenReason || ''; JOBS[i].paused = !!s.paused; JOBS[i].cancelled = !!s.cancelled; JOBS[i].completedAt = s.completedAt || ''; JOBS[i].rcFilled = !!s.rcFilled; JOBS[i].reopenReq = s.reopenReq || null; JOBS[i].estDeclined = s.estDeclined || null; JOBS[i].paperApproved = s.paperApproved || null; if (typeof s.invNeeded === 'boolean') JOBS[i].invNeeded = s.invNeeded; JOBS[i].pausedAt = s.pausedAt || 0; JOBS[i].pausedFrom = s.pausedFrom || ''; JOBS[i].pauseReason = s.pauseReason || '';
    JOBS[i].startReq = s.startReq || null; JOBS[i].officeStartAt = s.officeStartAt || '';
    if (s.sentAt) JOBS[i].sentAt = s.sentAt;
    if (s.estType) JOBS[i].estType = s.estType;
    if (s.signoff) JOBS[i].signoff = s.signoff;
    if (s.invList) JOBS[i].invList = s.invList;
    if (s.estSig) JOBS[i].estSig = s.estSig;
    if (s.estBelow) JOBS[i].estBelow = s.estBelow;
    if (s.estMismatch) JOBS[i].estMismatch = s.estMismatch;
    if (s.installTpls) JOBS[i].installTpls = s.installTpls;
  });
  /* A day is empty when there are no jobs left in it — nothing else.
     Before the queue could be browsed, progress was a cursor and
     everything behind it was finished, so a session saved back then has
     no "done" on it at all. Read the cursor the way it was meant, then
     put it back on a job that is still open: otherwise a tech who
     finished yesterday opened the app to "Nothing left today" over a
     full list of calls. */
  if (!savedJobs.some(function (s) { return s && 'done' in s; })) {
    for (var jd = 0; jd < jobIdx && jd < JOBS.length; jd++) JOBS[jd].done = true;
  }
  if (!JOBS[jobIdx] || JOBS[jobIdx].done) {
    var stillOpen = openJobs();
    jobIdx = stillOpen.length ? stillOpen[0] : JOBS.length;
  }
  /* Extras used to live on the invoice alone. A phone that saved some puts
     them on the job they were added to, where the invoice now reads them. */
  if (extraItems.length && JOBS[jobIdx]) {
    JOBS[jobIdx].items = mergeItems(JOBS[jobIdx].items || [], extraItems.map(function (it) {
      var c = {}; for (var k in it) c[k] = it[k];
      c.from = 'site';
      return c;
    }));
    extraItems = []; remember('extraItems', []);
    saveJobs();
  }
  loadJob();
  (function () {
    var s = recall('state', null);
    if (s) {
      state.onsite = !!s.onsite; state.enroute = !!s.enroute;
      state.extra = !!s.extra; state.paused = !!s.paused;
    }
  })();
  wireCurrentJob();
  wireActiveJobCard();

  /* The dashboard's period could only be changed from the Timesheet,
     three screens away from the numbers it governs. The control sits with
     them now, at the end of the Week/Month/Quarter/Year row — the four
     shortcuts, then everything else. */
  (function () {
    var root = byId('home'); if (!root) return;
    var week = sel(root, 'Week')[0];
    var strip = week && week.parentElement;
    if (!strip) { MISS.push('home :: period strip'); return; }
    var more = document.createElement('div');
    more.dataset.tap = '1';
    more.dataset.go = 'ov-period';
    more.dataset.mode = 'overlay';
    more.setAttribute('style', 'flex:none;width:38px;display:flex;align-items:center;' +
      'justify-content:center;border-radius:7px;color:#546478');
    more.innerHTML = '<span class="mi" style="font-size:20px">more_vert</span>';
    strip.appendChild(more);
    paintPeriod();
  })();

  /* =========================================================
     The job card, in the order the technician reads it.

     Who and when. What is wrong and whether it is quoted. Where it is
     and the number to ring, side by side instead of a row each. What
     notes exist, said to be notes. What is on file. And last, the three
     things that can be done — with driving there first, because that is
     what happens first; it had been sitting second behind Start.

     Once they are driving, that button becomes the drive clock: a stop
     square and the time, so the running trip is on the card rather than
     only in the Timesheet.

     Everything here is moved, not rebuilt, so every reference the rest
     of the file holds on these nodes stays pointed at the same elements.
     ========================================================= */
  (function () {
    var root = byId('home'); if (!root) return;
    var nameEl = sel(root, 'Randy Johnson')[0];
    var card = nameEl && nameEl.closest('div[style*="border-radius:14px"]');
    if (!card || card.children.length < 3) { MISS.push('home :: job card'); return; }
    var info = card.children[0], chips = card.children[1], actions = card.children[2];
    var nameRow = info.children[0], briefRow = info.children[1];
    var addrRow = info.children[2], phoneRow = info.children[3];
    if (!nameRow || !briefRow || !addrRow || !phoneRow) { MISS.push('home :: card rows'); return; }

    function icon(name, size, colour) {
      var i = document.createElement('span');
      i.className = 'mi';
      i.setAttribute('style', 'font-size:' + size + 'px;color:' + colour + ';flex:none');
      i.textContent = name;
      return i;
    }

    var when = nameRow.children[1];
    if (when) {
      var w = document.createElement('span');
      w.setAttribute('style', 'display:flex;align-items:center;gap:5px;white-space:nowrap');
      nameRow.insertBefore(w, when);
      w.appendChild(icon('schedule', 16, '#8A97A8'));
      w.appendChild(when);
    }

    briefRow.insertBefore(icon('chat', 17, '#8A97A8'), briefRow.firstChild);
    if (briefRow.children[1]) briefRow.children[1].style.flex = '1';

    var pin = $('.mi', addrRow); if (pin) pin.remove();
    var callIcon = $('.mi', phoneRow); if (callIcon) callIcon.remove();
    var phone = phoneRow.firstElementChild;
    var addrText = addrRow.firstElementChild;
    if (addrText) addrText.style.flex = '1';
    addrRow.setAttribute('style', 'display:flex;justify-content:space-between;align-items:flex-start;' +
      'gap:12px;margin-top:12px;padding-top:12px;border-top:1px solid #EDF0F5');
    if (phone) addrRow.appendChild(phone);
    phoneRow.remove();

    // the design lists photos, files, jobs; past work comes first here
    var rest = $$(':scope > span', chips).slice(3);
    var counts = [rest[2], rest[0], rest[1]].filter(Boolean);
    chips.setAttribute('style', 'display:flex;flex-wrap:wrap;align-items:center;gap:7px;padding:0 15px 13px');
    var label = document.createElement('span');
    label.setAttribute('style', 'font:500 13px/1 Geist;color:#546478;flex:none');
    label.textContent = 'Notes';
    label.dataset.fhhead = '1';
    chips.insertBefore(label, chips.firstChild);
    // three note chips fit one line once the icons come off, and the words
    // already say what each is
    $$(':scope > span', chips).forEach(function (c) { var i = $('.mi', c); if (i) i.remove(); });

    var shelf = document.createElement('div');
    shelf.setAttribute('style', 'display:flex;gap:7px;padding:11px 15px;' +
      'background:#F8FAFD;border-top:1px solid #EDF0F5');
    counts.forEach(function (c) {
      c.setAttribute('style', (c.getAttribute('style') || '')
        .replace('display:flex', 'display:flex;flex:1;justify-content:center'));
      var ci = $('.mi', c); if (ci) ci.remove();
      shelf.appendChild(c);
    });
    card.insertBefore(shelf, actions);
    // Figma 12.12: the card's blocks are named for the stylesheet, and the
    // three counts sit under their own heading
    var histHead = document.createElement('div');
    histHead.dataset.fhhead = '1';
    histHead.textContent = 'Client History';
    shelf.insertBefore(histHead, shelf.firstChild);
    card.classList.add('fh-card'); info.classList.add('fh-info'); nameRow.classList.add('fh-namerow');
    briefRow.classList.add('fh-brief'); addrRow.classList.add('fh-addr');
    chips.classList.add('fh-notes'); shelf.classList.add('fh-hist'); actions.classList.add('fh-actions');

    // the label is a bare text node beside the icon, not a span of its own
    var start = sel(actions, '~Start')[0];
    var enroute = sel(actions, '~En route')[0];
    // byIcon hands back the glyph; the button is the box around it
    var kebab = (byIcon(actions, 'more_horiz')[0] || {}).parentElement;
    if (!start || !enroute || !kebab) { MISS.push('home :: card actions'); return; }
    // Figma 12.12: En route filled blue, the other two a light grey fill, no icons
    var PRIMARY = 'flex:1;height:48px;display:flex;align-items:center;justify-content:center;gap:6px;' +
      'background:#4A6FA5;color:#fff;border-radius:8px;font:500 16px/1 Geist';
    var OUTLINE = 'flex:1;height:48px;display:flex;align-items:center;justify-content:center;gap:6px;' +
      'background:#EEF1F6;border:1px solid #E3E8EF;color:#1A2332;border-radius:8px;font:500 16px/1 Geist';
    // the amber this app already uses for Driving, everywhere else it appears
    var DRIVING = 'flex:1;height:52px;display:flex;align-items:center;justify-content:center;gap:7px;' +
      'background:#D97706;color:#fff;border-radius:10px;font:600 16px/1 Geist;' +
      'font-variant-numeric:tabular-nums';

    start.setAttribute('style', OUTLINE);
    var si = $('.mi,.mif', start); if (si) si.className = 'mi';

    kebab.setAttribute('style', OUTLINE);
    kebab.textContent = 'Details';
    kebab.dataset.go = 'job-general';
    kebab.removeAttribute('data-mode');

    actions.appendChild(enroute);
    actions.appendChild(start);
    actions.appendChild(kebab);

    jobCard = card;
    homeCardSlot = document.createComment('job card');
    card.parentElement.insertBefore(homeCardSlot, card.nextSibling);

    // on site, the green the bar at the top of the screen wears; paused,
    // the slate the bar turns
    var ONSITE = 'flex:1;height:52px;display:flex;align-items:center;justify-content:center;gap:7px;' +
      'background:#16A34A;color:#fff;border-radius:10px;font:600 16px/1 Geist;' +
      'font-variant-numeric:tabular-nums';
    var PAUSED = ONSITE.split('background:#16A34A').join('background:#546478');

    /* Three slots, and they never move or empty out.

       The first is whatever is live: where you are going, how long you have
       been driving, how long you have been here. The second is the state
       change — Start before the visit, Complete during it. The third is
       always Job Details.

       This also replaces the earlier painter, which captured the outlined
       style the first button no longer wears. */
    paintEnroute = function () {
      var mine = mineRunning();
      var pj = JOBS[jobIdx] || {};
      // Jean, Nov 5: the button says what it does — "Pause · 0:08"; paused,
      // it is grey and says Paused, and a tap resumes with the clock going on
      var heldHere = !state.onsite && !(state.enroute && mine) && pj.paused && pj.pausedFrom !== 'drive' && !pj.done;
      if (state.onsite && mine) {
        enroute.dataset.act = 'pauseJob';
        // the word and the clock on two lines, as Paused / Tap to resume: "Pause · 1:12:05"
        // on one line did not fit a third of the row (Nov 10)
        enroute.setAttribute('style', (state.paused ? PAUSED : ONSITE) + ';min-width:0;white-space:nowrap;flex-direction:column;gap:3px');
        enroute.innerHTML = '<span style="display:flex;align-items:center;gap:5px"><span class="mif" style="font-size:17px">pause</span>Pause</span>' +
          '<span data-jobtime style="font:500 11.5px/1 Geist;opacity:.85;font-variant-numeric:tabular-nums">0:00</span>';
      } else if (heldHere) {
        // QA 16.11 (R-003.3, p.447): the paused job's button says Paused, and one tap resumes
        enroute.dataset.act = 'start';
        enroute.setAttribute('style', PAUSED + ';min-width:0;white-space:nowrap;flex-direction:column;gap:3px');
        enroute.innerHTML = '<span style="display:flex;align-items:center;gap:5px"><span class="mif" style="font-size:17px">pause_circle</span>Paused</span>' +
          '<span style="font:500 11.5px/1 Geist;opacity:.85">Tap to resume</span>';
      } else if (state.enroute && mine) {
        enroute.dataset.act = 'enroute';
        enroute.setAttribute('style', DRIVING);
        enroute.innerHTML = '<span class="mif" style="font-size:17px">stop_circle</span>' +
          '<span data-drivetime>0:00</span>';
      } else {
        enroute.dataset.act = 'enroute';
        enroute.setAttribute('style', PRIMARY);
        enroute.innerHTML = 'En route';
      }

      start.dataset.cardbtn = '1';
      var done = state.onsite && mine;   // M3-1: Paused offers En route and Start, not Complete
      start.dataset.act = done ? 'complete' : heldHere ? 'enroute' : 'start';
      start.setAttribute('style', OUTLINE);
      if (heldHere) {                    // resuming is the first button; leaving for parts is this one
        start.innerHTML = 'En route';
        toggleDisplay(start, true);
        paintDriveTime(); paintClock();
        return;
      }
      // 'Complete' plus an icon is the widest this row ever gets: at 375px
      // the three buttons are 96px each, so the glyph gives back the slack
      start.innerHTML = done ? 'Complete' : 'Start';
      // X-3: a helper has no Complete — the lead closes the job
      toggleDisplay(start, !(done && isHelper(pj)));

      paintDriveTime();
      paintClock();
    };
    paintEnroute();
  })();

  (function () {
    var orig = paintJob;
    paintJob = function () {
      orig.apply(this, arguments);
      var j = JOBS[jobIdx], card = jobCard; if (!card) return;
      var el = $('[data-crew]', card), txt = crewLabel(j);
      if (!txt) { if (el) el.remove(); return; }
      if (!el) {
        el = document.createElement('div'); el.dataset.crew = '1';
        el.setAttribute('style', 'display:flex;align-items:center;gap:6px;margin:6px 0 2px;font:500 13px/1.3 Geist;color:#4A6FA5');
      }
      el.innerHTML = '<span class="mi" style="font-size:17px">groups</span><span></span>';
      el.children[1].textContent = txt;
      // under the name and time, as the status chip — and under the chip when there is one
      var whenEl = $$('span,div', card).filter(function (e) { return !e.children.length && norm(e.textContent) === j.when; })[0];
      var headRow = whenEl && whenEl.parentNode && whenEl.parentNode.parentNode;
      if (!headRow || !headRow.parentNode) return;
      var after = headRow.nextElementSibling && headRow.nextElementSibling !== el && headRow.nextElementSibling.textContent.length < 60 && /^(Reopened|Paused|On the way|Started by)/.test(norm(headRow.nextElementSibling.textContent)) ? headRow.nextElementSibling : headRow;
      if (after.nextSibling !== el) headRow.parentNode.insertBefore(el, after.nextSibling);
    };
  })();
  paintJob();

  /* =========================================================
     US-M12-9 — the unsaved-changes bar shows up only once
     something actually changed
     ========================================================= */
  var RC_SCREENS = ['rc-section', 'rc-furnace', 'rc-condenser', 'rc-refrigerant', 'rc-tech'];
  /* Figma 12.12: the dark "You made changes" bar is one Save button under
     the card. Every edit calls showSaveBar(), which now marks the card as
     changed; the button is off until then. */
  function hideSaveBar() { }
  function showSaveBar() { if (typeof rcSetDirty === 'function') rcSetDirty(true); }
  RC_SCREENS.forEach(function (id) {
    var root = byId(id); if (!root) return;
    var label = sel(root, 'You made changes to Report Card')[0];
    if (!label) { MISS.push(id + ' :: save bar'); return; }
    label.parentElement.style.display = 'none';
  });

  /* =========================================================
     US-M10-2 / US-M12-6 / US-M12-7 — signatures are actually signed
     ========================================================= */
  function signaturePad(screenId, placeholder, onSign) {
    var root = byId(screenId); if (!root) return null;
    var ph = sel(root, placeholder)[0];
    if (!ph) { MISS.push(screenId + ' :: signature ' + placeholder); return null; }
    var box = ph.parentElement;
    box.classList.add('sigwrap');
    ph.classList.add('sigph');
    var cv = document.createElement('canvas');
    box.appendChild(cv);
    var ctx = null, drawing = false, signed = false, sized = false;

    /* Size on first use rather than at build time — the screen is display:none
       until it's navigated to, so it has no layout to measure before that.
       Re-size while still blank, in case the first measurement was taken
       mid-transition or with the pane collapsed. */
    function size() {
      var r = box.getBoundingClientRect();
      if (r.width < 4) return false;
      if (sized && Math.abs(r.width - cv._w) < 2) return true;
      if (sized && signed) return true;          // never wipe an existing signature
      var dpr = window.devicePixelRatio || 1;
      cv._w = r.width;
      cv.width = r.width * dpr; cv.height = r.height * dpr;
      ctx = cv.getContext('2d');
      ctx.scale(dpr, dpr);
      ctx.strokeStyle = '#1A2332'; ctx.lineWidth = 2.2;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      sized = true;
      return true;
    }
    function pos(e) {
      var r = cv.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    }
    cv.addEventListener('pointerdown', function (e) {
      e.stopPropagation();
      if (!size() || !ctx) return;   // nothing to draw on yet — don't mark it signed
      drawing = true;
      cv.setPointerCapture(e.pointerId);
      var p = pos(e);
      ctx.beginPath(); ctx.moveTo(p[0], p[1]);
      if (!signed) { signed = true; ph.style.opacity = '0'; if (onSign) onSign(); }
    });
    cv.addEventListener('pointermove', function (e) {
      if (!drawing || !ctx) return;
      var p = pos(e);
      ctx.lineTo(p[0], p[1]); ctx.stroke();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
      cv.addEventListener(ev, function () { drawing = false; });
    });

    return {
      clear: function () {
        if (ctx) ctx.clearRect(0, 0, cv.width, cv.height);
        signed = false; ph.style.opacity = '';
      },
      isSigned: function () { return signed; }
    };
  }

  /* the drawn signature, cut to the ink, for the approved record */
  function signatureImage(cv) {
    if (!cv) return '';
    try {
      var w = cv.width, h = cv.height, d = cv.getContext('2d').getImageData(0, 0, w, h).data;
      var x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 0) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 < 0) return '';
      var pad = 6; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
      var c = document.createElement('canvas'); c.width = x1 - x0 + 1; c.height = y1 - y0 + 1;
      c.getContext('2d').drawImage(cv, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
      return c.toDataURL('image/png');
    } catch (e) { return ''; }
  }
  function stamp() {
    var d = new Date();
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var h = d.getHours() % 12 || 12;
    return months[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear() + ', ' +
      h + ':' + String(d.getMinutes()).padStart(2, '0') + ' ' + (d.getHours() < 12 ? 'AM' : 'PM');
  }

  // customer signs the chosen estimate option — the Pending chip flips to signed
  var resetCustomerSignature = function () { estSigned = false; };
  var paintSigWhen = function () { };
  (function () {
    var root = byId('est-customer'); if (!root) return;
    var pending = sel(root, 'Pending')[0];
    var when = sel(root, 'Oct 7, 2026, 9:09 AM')[0];
    /* QA 16.11 (R-007.5): the box showed Oct 7 before anyone signed, and
       another job's signing time after — it is this job's moment of signing */
    paintSigWhen = function () {
      if (!when) return;
      var on = estSigned && estSignedAt;
      when.textContent = on ? estSignedAt : 'Date and time are added when the customer signs';
      when.style.color = on ? '' : '#A9B4C2';
    };
    paintSigWhen();
    var pendingStyle = pending && pending.getAttribute('style');
    var pad = signaturePad('est-customer', 'Sign here', function () {
      estSigned = true;
      estSignedAt = stamp();
      var sj = JOBS[jobIdx]; if (sj) sj.paperApproved = null;
      paintOrderBtn();
      paintSigWhen();
      if (pending) {
        pending.textContent = 'Signed';
        pending.style.background = '#16A34A';
        pending.style.borderColor = '#16A34A';
        pending.style.color = '#fff';
      }
    });
    resetCustomerSignature = function () {
      estSigned = false;
      if (pad) pad.clear();
      if (pending) { pending.textContent = 'Pending'; if (pendingStyle) pending.setAttribute('style', pendingStyle); }
      paintSigWhen();
      paintOrderBtn();
    };
  })();

  // Report Card waiver (49–50) and the technician's own signature (54)
  /* Confirm & order used to fire on an unsigned sheet. The signature is the
     order — without it there is nothing to hold the customer to. */
  var rcPads = {};
  (function () {
    var root = byId('rc-customer'); if (!root) return;
    rcPads.custDate = sel(root, 'Date: Oct 7, 2026')[0];
    rcPads.custClear = sel(root, '@refresh^1')[0];
    rcPads.cust = signaturePad('rc-customer', 'Customer signs here', function () { rcSigned('cust'); });
  })();
  (function () {
    var root = byId('rc-tech'); if (!root) return;
    rcPads.techBy = sel(root, 'Marek Stroz · Oct 7, 2026, 4:32 PM')[0];
    rcPads.tech = signaturePad('rc-tech', 'Signed', function () { rcSigned('tech'); });
  })();

  /* The line saying when the Report Card last changed is the thing you
     reach for when you wonder who changed it — and the only part of it that
     opened anything was the icon at the far end, a 23px target on a line
     the width of the screen. The line is the control. */
  (function () {
    var root = byId('rc-overview'); if (!root) return;
    var stamp = sel(root, 'Latest change: Oct 7, 2026, 9:09 AM (Marek Stroz)')[0];
    var strip = stamp && stamp.parentElement;
    if (!strip) { MISS.push('rc-overview :: latest change'); return; }
    strip.dataset.tap = '1';
    strip.dataset.go = 'rc-changes';
  })();

  /* =========================================================
     The Report Card's key, said in one line.

     Three ratings took three cards and a third of the first screen, and
     said their meaning with a coloured dot — which is the one thing a
     colour-blind technician cannot read, on the control they use most.
     An icon carries the meaning whether or not the colour lands: a tick,
     a warning triangle, an exclamation.

     It stays where the board put it, above the sections and below the
     stamp, with room of its own — three cards was too much furniture for
     a key, but folding it into the stamp line made one crowded block out
     of two separate things.

     This runs before the sections fold, while the only "Good" on this
     screen is still the one in the key.
     ========================================================= */
  (function () {
    var root = byId('rc-overview'); if (!root) return;
    var good = sel(root, 'Good')[0];
    var card = good && good.parentElement;
    var row = card && card.parentElement;
    if (!row || row.children.length !== 3) { MISS.push('rc-overview :: rating key'); return; }

    // Figma 12.12 (6352:101887): a tick, a warning triangle, an octagon with "!"
    var KEY = [
      ['check', 'Good'],
      ['warning_amber', 'Needs Attention'],
      ['report', 'Needs Immediate Action']
    ];
    $$(':scope > div', row).forEach(function (chip, i) {
      var spec = KEY[i];
      var dot = chip.children[0], label = chip.children[1];
      if (!dot || !label) { MISS.push('rc-overview :: key ' + i); return; }
      chip.removeAttribute('style'); chip.className = 'fr-key';
      dot.removeAttribute('style'); dot.className = 'mi fr-keyic';
      dot.dataset.r = String(i);
      dot.textContent = spec[0];
      label.removeAttribute('style');
      label.textContent = spec[1];
    });
    row.removeAttribute('style'); row.className = 'fr-legend';
  })();

  /* =========================================================
     The Report Card opens where it is.

     Fifty-four items in five sections, and every section was a screen of
     its own: tap in, answer, save, come back out, find your place again.
     That takes the overview away — the three colour counts and the bars
     saying which sections still need attention — exactly while the tech is
     working through them, and the only way to compare two sections is to
     leave one.

     The sections fold open in place instead, each on its own, so two
     half-answered sections can be open at once and the counts above stay
     on screen.

     Nothing is rebuilt: each body is the one the board drew, moved out of
     its screen into a panel under its own card, with its ratings, pickers,
     cameras, switches and signature pads still bound to the same nodes.
     ========================================================= */
  (function () {
    var root = byId('rc-overview'); if (!root) return;
    var SECTIONS = [
      ['Household Analysis', ['rc-section']],
      ['Comfort Analysis', ['rc-comfort']],
      ['System Analysis', ['rc-furnace', 'rc-condenser', 'rc-refrigerant']],
      ['Customer Section', ['rc-customer']],
      ['Technician Section', ['rc-tech']]
    ];
    var panels = [];

    // it was the scrolling body of a screen; in a panel it is just a block
    function loosen(sc) {
      sc.classList.remove('sc');
      var st = (sc.getAttribute('style') || '')
        .split('flex:1;').join('')
        .split('overflow-y:auto;').join('');
      st = st.split(/padding:[^;]+;?/).join('');
      sc.setAttribute('style', 'padding:13px 0 2px;' + st);
      return sc;
    }

    SECTIONS.forEach(function (spec) {
      var title = sel(root, spec[0])[0];
      var card = title && title.closest('div[style*="border-radius:12px"]');
      if (!card) { MISS.push('rc-overview :: ' + spec[0]); return; }

      var head = title.parentElement;
      if (head === card) {
        /* Customer and Technician are a single flex row with no wrapper, so
           a panel appended to them would land beside the title rather than
           under it. They get a head of their own. */
        var row = document.createElement('div');
        row.setAttribute('style', 'display:flex;align-items:center;gap:10px');
        while (card.firstChild) row.appendChild(card.firstChild);
        card.appendChild(row);
        card.setAttribute('style', (card.getAttribute('style') || '')
          .split(';display:flex;align-items:center;gap:10px').join(''));
        head = row;
      }

      var chev = byIcon(head, 'chevron_right')[0];
      if (!chev) { MISS.push('rc-overview :: ' + spec[0] + ' chevron'); return; }

      // the row opened a screen; now it opens itself
      [card, head, title].forEach(function (e) {
        if (e.dataset.go) { delete e.dataset.go; delete e.dataset.mode; }
      });
      chev.textContent = 'expand_more';

      var panel = document.createElement('div');
      panel.dataset.rcpanel = '1';
      panel.hidden = true;
      panel.setAttribute('style', 'margin-top:12px;border-top:1px solid #EDF0F5');

      var bodies = [];
      spec[1].forEach(function (id, i) {
        var src = byId(id), sc = src && $('.sc', src);
        if (!sc) { MISS.push(spec[0] + ' :: ' + id + ' body'); return; }
        if (i === 0 && spec[0] === 'System Analysis') {
          // System Analysis brings its own three-way control across with it
          // (only there — a rating row already wired carries the same mark)
          var lbl = $('[data-seg]', src);
          var ctl = lbl && lbl.parentElement;
          if (ctl) {
            ctl.setAttribute('style', (ctl.getAttribute('style') || '')
              .split('margin:0 16px 12px;').join('margin:13px 0 0;'));
            panel.appendChild(ctl);
          }
        }
        panel.appendChild(loosen(sc));
        if (i > 0) sc.hidden = true;
        bodies.push(sc);
      });

      if (!bodies.length) {
        var none = document.createElement('div');
        none.setAttribute('style', 'padding:14px 2px 4px;font:400 13.5px/1.5 Geist;color:#8A97A8');
        none.textContent = 'Items 8-19 are not drawn on the design board yet.';
        panel.appendChild(none);
      }

      card.appendChild(panel);
      var me = { card: card, panel: panel, chev: chev };
      panels.push(me);

      if (spec[0] === 'System Analysis') {
        rcSysPick = function (i) {
          bodies.forEach(function (b, k) { b.hidden = k !== i; });
        };
      }

      head.dataset.tap = '1';
      head.addEventListener('click', function (ev) {
        ev.stopPropagation();
        // each section is its own: two half-answered sections open at once is
        // a thing a technician does, and shutting one to see another is how
        // the screens behaved before
        var opening = me.panel.hidden;
        me.panel.hidden = !opening;
        me.chev.textContent = opening ? 'expand_less' : 'expand_more';
        if (opening) {
          // scrollIntoView also moves the phone itself when the list is too
          // short to bring the card to the top; only the list scrolls
          setTimeout(function () {
            var box = me.card.closest('.sc'); if (!box) return;
            var d = me.card.getBoundingClientRect().top - box.getBoundingClientRect().top - 12;
            box.scrollTo({ top: box.scrollTop + d, behavior: 'smooth' });
          }, 20);
        }
      }, true);
    });

  })();

  /* =========================================================
     A customer saying no is a state the app has to hold. Without it the
     estimate is stuck "ready to present" forever and the tech has to
     rebuild the call when they change their mind on the doorstep.
     ========================================================= */
  (function () {
    var root = byId('est-customer'); if (!root) return;
    // the order button's icon changes with the signature, so it is found
    // by what it does rather than by the glyph it is wearing
    var confirm = $('[data-act="estOrder"]', root);
    var footer = confirm && confirm.parentElement;
    if (!footer) { MISS.push('est-customer :: footer'); return; }

    /* Marek, Oct 8: the customer-facing page carries the company, and
       "request changes" sits beside approve and decline. */
    var sc = $('.sc', root);
    if (sc) {
      var brand = document.createElement('div');
      brand.setAttribute('style', 'display:flex;align-items:center;gap:11px;padding:4px 2px 14px');
      brand.innerHTML = '<div style="width:40px;height:40px;border-radius:10px;background:#1C2B3A;color:#fff;display:flex;align-items:center;justify-content:center;font:800 13px/1 Geist;letter-spacing:.02em">AND</div>' +
        '<div><div style="font:600 15px/1.2 Geist">AND Services</div><div style="font:400 12.5px/1.3 Geist;color:#546478;margin-top:3px">Tampa, FL · (813) 555-0100 · Lic. CAC1819XXX</div></div>';
      sc.insertBefore(brand, sc.firstChild);
    }
    var changes = document.createElement('div');
    changes.setAttribute('data-act', 'custChanges');
    changes.dataset.tap = '1';
    changes.setAttribute('style',
      'padding:11px 16px 2px;text-align:center;font:600 14px/1 Geist;color:#4A6FA5;background:#fff;flex:none');
    changes.textContent = 'Request changes';
    footer.parentElement.insertBefore(changes, footer);

    var decline = document.createElement('div');
    decline.setAttribute('data-act', 'estDecline');
    decline.dataset.tap = '1';
    decline.setAttribute('style',
      'padding:11px 16px 2px;text-align:center;font:600 14px/1 Geist;color:#8A97A8;background:#fff;flex:none');
    decline.textContent = 'Decline all options';   // M6-12 (#79)
    footer.parentElement.insertBefore(decline, footer);
  })();

  /* =========================================================
     A customer who is thinking about it.

     The board puts a follow-up date on the screen the estimate is
     presented from, and it was not built. Without it "they'll think about
     it" is a conversation nobody wrote down — the tech drives away and
     the estimate goes quiet.

     Four answers, because a technician standing at a door picks a rough
     day and not a calendar square, and the date each one means is shown
     so it is a date and not a phrase.
     ========================================================= */
  var FOLLOW_UP = [['Tomorrow', 1], ['In three days', 3], ['Next week', 7],
    ['In two weeks', 14], ['No follow-up', -1]];
  var followUpDays = -1;
  var followField = null;

  function followDate(days) {
    if (days < 0) return 'Not set';
    var d = new Date();
    d.setDate(d.getDate() + days);
    var M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return M[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
  }
  function paintFollowUp() {
    if (followField) followField.textContent = followDate(followUpDays);
    $$('[data-follow]').forEach(function (r) {
      var on = +r.dataset.follow === followUpDays;
      r.style.background = on ? '#F2F5F9' : '';
      $('.mi,.mif', r).style.visibility = on ? 'visible' : 'hidden';
    });
  }

  (function () {
    var list = byId('followList'); if (!list) return;
    FOLLOW_UP.forEach(function (spec) {
      var r = document.createElement('div');
      r.dataset.tap = '1';
      r.dataset.follow = String(spec[1]);
      r.setAttribute('style', 'display:flex;align-items:center;gap:12px;padding:15px 18px;' +
        'font:500 15.5px/1.2 Geist;border-bottom:1px solid #EDF0F5');
      r.innerHTML = '<span class="mif" style="font-size:20px;color:#4A6FA5;width:22px">check</span>' +
        '<span style="flex:1"></span><span data-when style="font:400 13px/1 Geist;color:#8A97A8"></span>';
      r.children[1].textContent = spec[0];
      $('[data-when]', r).textContent = spec[1] < 0 ? '' : followDate(spec[1]);
      list.appendChild(r);
    });
    list.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-follow]'); if (!r) return;
      ev.stopPropagation();
      followUpDays = +r.dataset.follow;
      remember('followUpDays', followUpDays);
      closeOverlays(false);
      paintFollowUp();
      toast(followUpDays < 0 ? 'No follow-up set'
        : 'Follow up on ' + followDate(followUpDays), 'event');
    }, true);
  })();

  /* =========================================================
     What the customer is shown, and what the signature records.

     Three screens carried the mock-up's answers instead of the job's.

     The customer's own summary quoted Ally at 12 months whatever the
     technician had picked on the draft — different finance terms on the
     screen being signed from the ones that were chosen a tap earlier.

     Its "special notes" box was a div. The one place the customer gets to
     put something in their own words could not be typed into, and nothing
     carried it anywhere.

     And Approved was the mock-up end to end: Option C, its four items and
     $1,109.00, signed by Randy Johnson at 9:09 AM on a date in 2025 —
     whichever option the customer actually chose and whenever they
     actually signed. That screen is the record of the sale.
     ========================================================= */
  var specialNote = '';
  var custPlanRefs = null;
  var approvedRefs = null;

  // the plan of the option in hand — the one the customer picked or signed
  function planLine() { return planName(planOf(pickedOption)); }
  function planTerms() {
    var p = planOf(pickedOption);
    if (!p.rate) return 'Paid in full — no financing';
    return fmt(monthlyFor(OPTION_TOTALS[pickedOption] || 0, p)) + ' a month · chosen for ' + pickedOption;
  }

  function paintCustomerPlan() {
    if (!custPlanRefs) return;
    custPlanRefs.name.textContent = planLine();
    custPlanRefs.terms.textContent = planTerms();
  }

  // M6-16 (#81): the approval's Activity line says it was by hand
  function paintPaperNote() {
    var root = byId('est-approved'); if (!root) return;
    var sc = $('.sc', root); if (!sc) return;
    var n = $('[data-paper]', root), j = JOBS[jobIdx] || {}, pa = j.paperApproved;
    if (!pa) { if (n) n.remove(); return; }
    if (!n) {
      n = document.createElement('div'); n.dataset.paper = '1';
      n.setAttribute('style', 'display:flex;gap:9px;align-items:flex-start;padding:11px 13px;margin-bottom:11px;background:#F4F7FB;border:1px solid #DDE3EE;border-radius:11px;font:400 13px/1.45 Geist;color:#33475B');
      sc.insertBefore(n, sc.firstChild);
    }
    n.innerHTML = '<span class="mi" style="font-size:19px;color:#4A6FA5">history_edu</span><span>Approved by hand by ' + pa.by + ' · ' + pa.at +
      (pa.photo ? ' — signed paper copy attached' : ' — no photo of the paper copy') + '</span>';
  }
  function paintApproved() {
    paintPaperNote();
    var R = approvedRefs; if (!R) return;
    var pick = pickedOption;
    // the record of a job sold earlier is the job's own sale: its option,
    // the items it brought and its total (an install sold on the sale job)
    var sj = typeof JOBS !== 'undefined' ? JOBS[jobIdx] : null;
    var sold = sj && state.est === 'approved' && sj.sold && OPTION_TOTALS[sj.sold.option] === undefined ? sj.sold : null;
    if (sold) pick = sold.option;
    R.name.textContent = pick;

    var items = sold ? (sj.items || []).filter(function (it) { return it.from === 'estimate'; }) : OPTION_ITEMS[pick] || [];
    R.items.innerHTML = '';
    items.forEach(function (it) {
      // the row is a quantity in a span and the name as the row's own text
      var row = R.itemTpl.cloneNode(true);
      var q = $('span', row);
      if (q) q.textContent = String(it.qty);
      var txt = [].slice.call(row.childNodes).filter(function (n) {
        return n.nodeType === 3 && norm(n.nodeValue);
      })[0];
      if (txt) txt.nodeValue = ' ' + it.name;
      else row.appendChild(document.createTextNode(' ' + it.name));
      R.items.appendChild(row);
    });
    var aw = warrantyEl(sold ? sold.option : pick); if (aw) R.items.appendChild(aw);
    R.total.textContent = fmt(sold ? sold.total : OPTION_TOTALS[pick] || 0);
    // Marek, Oct 21: the discount is on the record the customer signed
    var off = sold ? sold.discount || 0 : optionDiscount(pick), dl = R.total.parentElement && $('[data-disc]', R.total.parentElement.parentElement);
    if (off && !dl && R.total.parentElement) {
      dl = document.createElement('div');
      dl.dataset.disc = '1';
      dl.setAttribute('style', 'font:500 12.5px/1.35 Geist;color:#16A34A;margin-top:6px;padding:0 14px 10px');   // QA 16.11: off the card's border
      R.total.parentElement.insertAdjacentElement('afterend', dl);
    }
    if (dl) { dl.hidden = !off; dl.textContent = off ? 'List ' + fmt(sold ? sold.list || sold.total + off : optionList(pick)) + ' · Discount −' + fmt(off) : ''; }

    var when = estSignedAt || stamp();
    R.stamp.textContent = when;
    var j = typeof JOBS !== 'undefined' ? JOBS[jobIdx] : null;
    R.sig.textContent = 'Signed by ' + (j ? j.name : 'the customer') + ' · ' + when;
    var A = R.sigArea;
    if (A) {
      A.style.display = 'flex'; A.style.alignItems = 'center'; A.style.justifyContent = 'flex-start';
      // the drawn signature sits on a tinted box, as on the paid invoice
      A.classList.toggle('fe-sigimg', !!(j && !j.paperApproved && j.estSig));
      if (j && j.paperApproved) {
        A.innerHTML = '<span class="mi" style="font-size:22px;color:#546478;margin-right:9px">history_edu</span>' +
          '<span style="font:400 13.5px/1.4 Geist;color:#546478">Signed on paper · marked approved by ' + (j.paperApproved.by || 'the office') +
          (j.paperApproved.photo ? ' · photo of the paper copy attached' : ' · no photo') + '</span>';
      } else if (j && j.estSig) {
        A.innerHTML = '<img alt="Customer signature" src="' + j.estSig + '" style="display:block;height:64px;max-width:100%">';
      } else {
        A.innerHTML = '<span style="font:italic 400 22px/1 Georgia,serif;color:#1A2332">' + (j ? j.name : '') + '</span>';
      }
    }
    R.rej.textContent = String(Math.max(0, optCount - 1));
    R.planName.textContent = planLine();
    R.planTerms.textContent = planTerms();

    // the customer's own words, where they were written, on the record
    R.note.hidden = !specialNote;
    if (specialNote) R.noteText.textContent = specialNote;
  }

  (function () {
    var root = byId('est-customer'); if (!root) return;
    var sc = $$('.sc', root).pop(); if (!sc) { MISS.push('est-customer :: body'); return; }

    var lbl = sel(root, 'Plan')[0];
    var row = lbl && lbl.parentElement;
    if (row && row.children.length >= 3) custPlanRefs = { name: row.children[1], terms: row.children[2] };
    else MISS.push('est-customer :: plan row');

    var box = $$(':scope > div', sc).filter(function (e) {
      return norm(e.textContent) === 'Write additional special notes';
    })[0];
    if (!box) { MISS.push('est-customer :: special notes'); return; }

    // the date sits with the note, above the signature it may replace
    var fu = document.createElement('div');
    fu.dataset.tap = '1';
    fu.dataset.go = 'ov-followup';
    fu.dataset.mode = 'overlay';
    fu.setAttribute('style', 'display:flex;align-items:center;gap:12px;background:#fff;' +
      'border:1px solid #DDE3EE;border-radius:11px;padding:12px 14px;margin-top:12px');
    fu.innerHTML = '<span class="mi" style="font-size:20px;color:#4A6FA5">event</span>' +
      '<div style="flex:1"><div style="font:500 12.5px/1 Geist;color:#546478">Follow-up date</div>' +
      '<div data-followval style="font:500 15.5px/1.2 Geist;margin-top:6px"></div></div>' +
      '<span class="mi" style="font-size:21px;color:#A9B4C2">chevron_right</span>';
    box.parentElement.insertBefore(fu, box.nextSibling);
    // Marek, Oct 21: follow-ups are Pro — the row is kept out of the Core app
    fu.dataset.followrow = '1';
    fu.style.display = 'none';
    followField = $('[data-followval]', fu);
    followUpDays = -1;
    paintFollowUp();
    var ta = document.createElement('textarea');
    ta.className = 'inp';
    ta.placeholder = 'Write additional special notes';
    ta.setAttribute('style', 'width:100%;height:80px;resize:none;padding:13px 14px;' +
      'background:#fff;border:1px solid #DDE3EE;border-radius:11px;font:400 14.5px/1.5 Geist');
    box.parentElement.replaceChild(ta, box);
    ta.addEventListener('input', function () { specialNote = ta.value; });
  })();

  (function () {
    var root = byId('est-approved'); if (!root) return;
    var sc = $$('.sc', root).pop(); if (!sc) { MISS.push('est-approved :: body'); return; }
    /* found by what they say, not where they sit: the Request changes
       button is put in between them before this runs */
    var kids = [].slice.call(sc.children);
    var find = function (re) { return kids.filter(function (k) { return re.test(norm(k.textContent)); })[0]; };
    var card = sc.children[1], sig = find(/^Customer signature/), rej = find(/^(Rejected|Declined) options/), pl = find(/^Plan selected/);
    var stampEl = sel(root, 'Oct 7, 2026, 9:09 AM')[0];
    var head = card && card.children[0];
    var items = card && card.children[1];
    var totalRow = card && card.children[2];
    if (!stampEl || !head || !items || !items.children.length || !totalRow ||
      !sig || sig.children.length < 3 || !rej || rej.children.length < 2 ||
      !pl || pl.children.length < 3) {
      MISS.push('est-approved :: record'); return;
    }

    var note = document.createElement('div');
    note.hidden = true;
    note.setAttribute('style', 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;' +
      'padding:14px;margin-bottom:12px');
    note.innerHTML =
      '<div style="font:600 12px/1 Geist;letter-spacing:.07em;color:#8A97A8;' +
      'text-transform:uppercase;margin-bottom:8px">Customer&rsquo;s note</div>' +
      '<div data-note style="font:400 14.5px/1.5 Geist;color:#1A2332"></div>';
    sc.insertBefore(note, rej);

    approvedRefs = {
      stamp: stampEl,
      name: head.children[1],
      items: items,
      itemTpl: items.children[0].cloneNode(true),
      total: totalRow.children[1],
      sig: sig.children[2],
      sigArea: sig.children[1],
      rej: rej.children[1],
      planName: pl.children[1],
      planTerms: pl.children[2],
      note: note,
      noteText: $('[data-note]', note)
    };
    paintApproved();
    paintCustomerPlan();
  })();

  /* A paid invoice is not the end of the job — the customer can add work,
     or the first invoice can be wrong. US-M11-5. */
  (function () {
    var root = byId('inv-paid'); if (!root) return;
    // QA 16.11: the first .sc here is the job's tab strip — the button belongs in the body
    var sc = $$('.sc', root).filter(function (e) { return /overflow-y/.test(e.getAttribute('style') || ''); })[0];
    if (!sc) { MISS.push('inv-paid :: body'); return; }
    /* Figma 12.12 ("paid"): "Create new invoice", filled, held at the bottom.
       It is pale while everything on the job is already invoiced — the tap
       then says so (11.12 review, item 12). */
    var btn = document.createElement('div');
    btn.setAttribute('data-act', 'reinvoice');
    btn.dataset.tap = '1'; btn.dataset.reinvmain = '1';
    btn.className = 'fg-primary';
    btn.textContent = 'Create new invoice';
    var foot = document.createElement('div');
    foot.className = 'fg-sheetfoot fe-foot fe-paidfoot';
    foot.appendChild(btn);
    sc.parentElement.insertBefore(foot, sc.nextSibling);
  })();

  /* A declined estimate stays presentable — that is the whole point. */
  var declinedOnce = false;
  function markDeclined() {
    declinedOnce = true;
    remember('declined', true);
    var root = byId('est-ready'); if (!root) return;
    if (byId('declinedNote')) return;
    var list = sel(root, 'Options list')[0];
    if (!list) return;
    var note = document.createElement('div');
    note.id = 'declinedNote';
    note.setAttribute('style',
      'display:flex;align-items:flex-start;gap:9px;background:#FEF3E2;border:1px solid #F3D9AE;' +
      'border-radius:11px;padding:12px 13px;margin-bottom:12px');
    note.innerHTML = '<span class="mi" style="font-size:19px;color:#D97706;margin-top:1px">history_toggle_off</span>' +
      '<div style="font:400 13px/1.45 Geist;color:#7A5B12">Declined earlier &mdash; still open to present again.</div>';
    list.parentElement.insertBefore(note, list);
  }

  /* =========================================================
     US-W11-1 / W-11 (decision) — four options, and the same four
     everywhere. The mockup's "3/6" was the outlier: FR-5.12 says up to 4
     and the SOP presents exactly 4.
     ========================================================= */
  var MAX_OPTIONS = 4;
  var optCount = 3;              // the accepted draft ships with A, B and C
  // declared before the block that calls paintOptions(), or they'd still be
  // undefined on the first paint and blow the button's styling away
  var optSendBtn = null;
  var SEND_ON = 'height:52px;display:flex;align-items:center;justify-content:center;gap:8px;' +
    'background:#4A6FA5;color:#fff;border-radius:11px;font:600 16px/1 Geist';
  var optList = null, optAddBtn = null, optCard = null, optFooters = [];
  (function () {
    var root = byId('est-draft'); if (!root) return;
    var a = sel(root, 'Option A')[0];
    optCard = a && a.closest('div[style*="border-radius"]');
    optList = optCard && optCard.parentElement;
    optAddBtn = sel(root, '@add^1')[0];
    optSendBtn = sel(root, '@send^1')[0];
    // the counter is repeated on draft / in review / ready to present
    ['est-draft', 'est-review', 'est-ready'].forEach(function (id) {
      var f = sel(byId(id), 'Options: 3/6')[0];
      if (f) optFooters.push(f); else MISS.push(id + ' :: options counter');
    });
    if (!optCard || !optList || !optFooters.length) { MISS.push('est-draft :: options'); return; }
    ['est-ready', 'est-draft', 'est-review'].forEach(seedOptionItems);
    $$(':scope > div', optList).forEach(function (c) {
      var n = optionName(c); if (!n) return;
      (SEED_OPTS = SEED_OPTS || []).push({ name: n, card: c.cloneNode(true), total: OPTION_TOTALS[n], items: (OPTION_ITEMS[n] || []).slice() });
    });
    // an estimate built from empty has no demo options under it
    estSeedCleared = recall('seedCleared', false); estSeedDeleted = recall('seedDeleted', []);
    if (estSeedCleared) clearSeedOptions();
    else estSeedDeleted.forEach(function (n) {
      $$(':scope > div', optList).forEach(function (c) { if (optionName(c) === n) { c.remove(); optCount--; delete OPTION_TOTALS[n]; delete OPTION_ITEMS[n]; } });
    });
    // rebuild the options the tech added before the reload
    addedOptions.slice().forEach(function (o) { addOption(o.total, o.items, true, o.name); });
    paintOptions();
    syncEstOwner();

    // the empty state quotes the limit too
    var empty = sel(byId('est-empty'), 'Start by adding a new option. You can create up to 6 options for this job.')[0];
    if (empty) empty.textContent = 'Start by adding a new option. You can create up to ' +
      MAX_OPTIONS + ' options for this job.';
  })();

  function paintOptions() {
    var short = MAX_OPTIONS - optCount;
    optFooters.forEach(function (f) { f.textContent = 'Options ' + optCount + '/' + MAX_OPTIONS + ':'; });
    if (optAddBtn) optAddBtn.style.opacity = optCount >= MAX_OPTIONS ? '.45' : '';
    paintNextStep();
    ['est-draft', 'est-review', 'est-ready'].forEach(orderOptionsByPrice);
    paintPriceRange();
    paintPlanEverywhere();
  }

  /* The draft used to show one greyed-out "Send to review" that refused to
     work until a fourth option existed, with the only way to build one
     buried under three full-height option cards. Both halves were wrong:
     the send was dead, and adding an option was hidden.

     They are two different things, so they are two buttons, side by side
     and both live. Four options is the ceiling, not a quota — an estimate
     with two goes to review just the same. The dashed button in the list
     still works for anyone who scrolls that far. */
  var optAddSecondary = null;
  function paintNextStep() {
    if (!optSendBtn) return;
    if (!optAddSecondary) {
      var row = document.createElement('div');
      row.setAttribute('style', 'display:flex;gap:9px;align-items:stretch');
      optSendBtn.parentElement.insertBefore(row, optSendBtn);
      optAddSecondary = document.createElement('div');
      optAddSecondary.dataset.tap = '1';
      optAddSecondary.dataset.act = 'newOption';
      row.appendChild(optAddSecondary);
      optSendBtn.style.flex = '1.5';
      row.appendChild(optSendBtn);
    }
    var room = optCount < MAX_OPTIONS;
    /* Figma 12.12 ("estimate"): "Add option" as a text button, "Present to
       customer" filled beside it, no icons. */
    optAddSecondary.removeAttribute('style');
    optAddSecondary.className = 'fg-textbtn2' + (room ? '' : ' fe-dim');
    optAddSecondary.textContent = 'Add option';
    var shown = optSendBtn.style.display;
    optSendBtn.removeAttribute('style'); optSendBtn.style.display = shown;
    optSendBtn.className = 'fg-primary';
    // the label it has on the draft (paintDraftAction keeps it in step on every visit)
    var resend = state.est === 'changes';
    optSendBtn.innerHTML = '<span class="mi" style="font-size:20px">' + (resend ? 'send' : 'present_to_all') + '</span>' + (resend ? 'Resend for approval' : 'Present to customer');
    var plus = $('#est-draft [data-estplus]'); if (plus) plus.classList.toggle('fe-dim', !room);
    optSendBtn.dataset.act = 'estSendReview';
  }

  /* The footer range has to move when an option is added, or it quietly
     misreports what the customer is being shown. */
  function paintPriceRange() {
    var live = Object.keys(OPTION_TOTALS)
      .slice(0, optCount)
      .map(function (k) { return OPTION_TOTALS[k]; })
      .filter(function (v) { return v > 0; });
    // QA 16.11: with no option the footer kept another job's range — it says there is none
    var txt = live.length ? fmt(Math.min.apply(null, live)) + ' – ' + fmt(Math.max.apply(null, live)) : 'No options yet';
    ['est-draft', 'est-review', 'est-ready'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      $$('span', root).forEach(function (e) {
        if (e.dataset.range || /^\$[\d,]+\.\d\d\s*–\s*\$[\d,]+\.\d\d$/.test(norm(e.textContent))) {
          e.dataset.range = '1';
          e.textContent = txt;
        }
      });
    });
  }

  /* Changing an option opened the board's "Option with items" screen,
     which never knew which option it was showing and whose Save wrote
     into the new-option form — a price typed there was lost. An option
     is changed in the form it was built in, filled with what it holds. */
  var editingOption = null;
  function paintFormTitle() {
    var root = byId('est-new-option'); if (!root) return;
    var t = $('[data-formtitle]', root) || sel(root, 'Add new option')[0];
    if (!t) return;
    t.dataset.formtitle = '1';
    t.textContent = editingOption ? 'Edit ' + editingOption : 'Add new option';
  }
  function editOption(n) {
    if (!n || OPTION_TOTALS[n] === undefined) return false;
    optionItems = (OPTION_ITEMS[n] || []).map(function (it) { var c = {}; for (var k in it) c[k] = it[k]; return c; });
    var list = optionList(n);
    optAdjust = 0;
    optRevised = list && OPTION_TOTALS[n] < list - 0.005 ? OPTION_TOTALS[n] : null;
    optDisc = optRevised !== null ? Math.round((list - optRevised) * 100) / 100 : 0; optDiscKept = false; adjMsg = null;
    editingOption = n;
    renderOptionItems();
    optionNoteText = optionNotes[n] || ''; paintOptionNote();
    fillWarranty(optionWarranties[n] || null);
    setFormPlan(planIdxOf(n));
    optionNameTyped = n;
    var nf = $('[data-optname]'); if (nf) nf.value = n;
    paintFormTitle();
    paintAdjust();
    paintOptionSummary();
    go('est-new-option', 'modal');
    return true;
  }
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest && ev.target.closest('[data-go="est-option"]');
    if (!el) return;
    // QA 16.11 (R-007.3): the ⋮ sits inside the card's header — it opens the menu, not Edit
    var kb = ev.target.closest('[data-go="ov-option-menu"]');
    if (kb && el.contains(kb)) return;
    var n = '';
    if (el.closest('#ov-option-menu')) n = menuName();
    else if (optList && optList.contains(el)) {
      var card = $$(':scope > div', optList).filter(function (c) { return c.contains(el); })[0];
      n = card ? optionName(card) : '';
    }
    if (!n) return;
    ev.stopPropagation(); ev.preventDefault();
    closeOverlays(true);
    editOption(n);
  }, true);
  // only Option A's header carried the tap; any option card opens its own edit
  document.addEventListener('click', function (ev) {
    if (!optList || state.est === 'declined' || curPage() !== 'est-draft') return;
    var t = ev.target;
    if (!t.closest || !optList.contains(t) || t.closest('[data-go], [data-act], [data-tap], input, button')) return;
    var card = $$(':scope > div', optList).filter(function (c) { return c.contains(t); })[0];
    var n = card ? optionName(card) : '';
    if (!n) return;
    ev.stopPropagation(); ev.preventDefault();
    editOption(n);
  }, true);

  /* M6 (13.11): every job has its own estimate. What the draft list shows
     is rebuilt from the job's own record when another job is opened: the
     demo's A/B/C unless they were cleared or deleted on it, then the
     options built on it. */
  var SEED_OPTS = SEED_OPTS || [];
  var estSeedCleared = recall('seedCleared', false);
  var estSeedDeleted = recall('seedDeleted', []);
  function rebuildOptions() {
    if (!optList) return;
    $$(':scope > div', optList).forEach(function (c) { if (optionName(c)) c.remove(); });
    Object.keys(OPTION_TOTALS).forEach(function (k) { delete OPTION_TOTALS[k]; });
    Object.keys(OPTION_ITEMS).forEach(function (k) { delete OPTION_ITEMS[k]; });
    optCount = 0;
    var anchor = optAddBtn && optAddBtn.parentElement === optList ? optAddBtn : null;
    if (!estSeedCleared) SEED_OPTS.forEach(function (o) {
      if (estSeedDeleted.indexOf(o.name) >= 0) return;
      optList.insertBefore(o.card.cloneNode(true), anchor);
      if (o.total !== undefined) OPTION_TOTALS[o.name] = o.total;
      OPTION_ITEMS[o.name] = o.items.slice();
      optCount++;
    });
    addedOptions.slice().forEach(function (o) { addOption(o.total, o.items, true, o.name); });
    paintOptions();
    $$(':scope > div', optList).forEach(function (c) { if (optionName(c) && typeof paintCardExtras === 'function') paintCardExtras(c); });
  }
  var estByJob = recall('estByJob', {});
  var estOwner = recall('estOwner', null);
  function estSnap() {
    return { addedOptions: addedOptions, seedCleared: estSeedCleared, seedDeleted: estSeedDeleted, optionPlans: optionPlans,
      optionWarranties: optionWarranties, optionNotes: optionNotes, pickedOption: pickedOption, estSigned: estSigned,
      estSignedAt: estSignedAt, specialNote: specialNote, depositPct: depositPct, deposit: deposit, optionItems: optionItems,
      mediaBlk: mediaBlk, mineBlk: mineBlk, photoCount: photoCount, photoTypeCount: photoTypeCount,
      estPhotos: estPhotos };
  }
  function estRestore(o, j) {
    var fresh = !o;
    o = o || {};
    // a job seen for the first time: an empty estimate (the demo A/B/C only
    // on Randy, the board's own job) and the photos the job came with
    addedOptions = o.addedOptions || [];
    estSeedCleared = fresh ? !!(j && j.cust !== '10512') : !!o.seedCleared;
    estSeedDeleted = o.seedDeleted || [];
    optionPlans = o.optionPlans || {};
    optionWarranties = o.optionWarranties || {};
    optionNotes = o.optionNotes || (fresh && j && j.cust === '10512' ? { 'Option B': 'Includes the duct work the attic needs before the new unit goes in.' } : {});
    remember('optionNotes', optionNotes);
    pickedOption = o.pickedOption || 'Option A';
    estSigned = !!o.estSigned; estSignedAt = o.estSignedAt || '';
    specialNote = o.specialNote || '';
    depositPct = typeof o.depositPct === 'number' ? o.depositPct : 10;
    deposit = o.deposit || 0;
    optionItems = o.optionItems || [];
    estPhotos = o.estPhotos || []; remember('estPhotos', estPhotos);
    var empty = j && (j.newCust || !(j.items || []).length && j.cust !== '10512' && j.cust !== '10458');
    mediaBlk = o.mediaBlk || (fresh && j && j.newCust ? { Before: 0, After: 0, Other: 0 } : { Before: 1, After: 1, Other: 0 });
    mineBlk = o.mineBlk || { Before: 0, After: 0, Other: 0 };
    photoTypeCount = o.photoTypeCount || (fresh && j && j.newCust ? { Before: 0, After: 0 } : { Before: 4, After: 20 });
    photoCount = typeof o.photoCount === 'number' ? o.photoCount : (fresh && j && j.newCust ? 0 : 24); remember('photoCount', photoCount);
    ['addedOptions', 'optionPlans', 'optionWarranties', 'depositPct', 'optionItems', 'mediaBlk', 'mineBlk', 'photoTypeCount'].forEach(function (k) {
      remember(k, { addedOptions: addedOptions, optionPlans: optionPlans, optionWarranties: optionWarranties, depositPct: depositPct,
        optionItems: optionItems, mediaBlk: mediaBlk, mineBlk: mineBlk, photoTypeCount: photoTypeCount }[k]);
    });
    remember('seedCleared', estSeedCleared); remember('seedDeleted', estSeedDeleted);
    rebuildOptions();
    if (typeof paintMediaBlocks === 'function') paintMediaBlocks();
    if (typeof paintTypeCounts === 'function') paintTypeCounts();
    if (typeof resetCustomerSignature === 'function' && !estSigned) resetCustomerSignature();
  }
  function syncEstOwner() {
    if (typeof JOBS === 'undefined' || !JOBS[jobIdx] || !optList) return;
    if (estOwner === undefined) estOwner = recall('estOwner', null);
    if (estByJob === undefined) estByJob = recall('estByJob', {});
    var k = String(jobIdx);
    if (estOwner == null) { estOwner = k; remember('estOwner', k); return; }
    if (estOwner === k) return;
    estByJob[estOwner] = estSnap();
    estRestore(estByJob[k], JOBS[jobIdx]);
    estOwner = k; remember('estOwner', k); remember('estByJob', estByJob);
  }
  function clearSeedOptions() {
    if (!optList) return;
    $$(':scope > div', optList).forEach(function (c) {
      var n = optionName(c); if (!n) return;
      c.remove();
      delete OPTION_TOTALS[n]; delete OPTION_ITEMS[n];
    });
    optCount = 0;
  }

  function freeOptionName() {
    // an empty estimate starts at A — the demo options are cleared on save
    if (state.est === 'none') return 'Option A';
    // the next free letter, not the next number: an option can be deleted
    var taken = {};
    if (optList) {
      $$(':scope > div', optList).forEach(function (c) {
        var n = optionName(c); if (n) taken[n] = 1;
      });
    }
    for (var li = 0; li < 26; li++) {
      var cand = 'Option ' + String.fromCharCode(65 + li);
      if (!taken[cand]) return cand;
    }
    return 'Option';
  }

  function addOption(total, items, replay, wanted) {
    if (!optCard || !optList) return false;
    var name = norm(wanted || '') || freeOptionName();
    // an option saved again under its own name replaces the card it had —
    // after an edit, and on a reload that replays an edited demo option
    $$(':scope > div', optList).forEach(function (c) {
      if (optionName(c) !== name) return;
      c.remove(); optCount = Math.max(0, optCount - 1);
    });
    addedOptions = addedOptions.filter(function (o) { return replay || o.name !== name; });
    if (optCount >= MAX_OPTIONS) return false;
    var copy = optCard.cloneNode(true);
    // the template is a clone of a card that may itself have been renamed,
    // so the title is found by its mark and not by the letter it started with
    var title = optionTitleEl(copy);
    if (title) { title.textContent = name; title.dataset.optitle = '1'; }
    else MISS.push('est-draft :: option title');

    // the clone arrives with Option A's line items — swap in the real ones
    if (items && items.length) {
      var rows = $$('div', copy).filter(function (e) {
        return /^\d+$/.test(norm($('span', e) ? $('span', e).textContent : '')) &&
          /font:400 14px/.test(e.getAttribute('style') || '');
      });
      var box = rows.length ? rows[0].parentElement : null;
      if (box) {
        box.innerHTML = '';
        items.forEach(function (it) {
          var row = document.createElement('div');
          row.setAttribute('style', 'display:flex;gap:10px;font:400 14px/1.3 Geist');
          row.innerHTML = '<span style="font-weight:600;color:#8A97A8;min-width:16px"></span>';
          row.firstChild.textContent = String(it.qty);
          row.appendChild(document.createTextNode(it.name));
          box.appendChild(row);
        });
      }
    }

    // the new option carries the total the tech actually built
    if (items && items.length) OPTION_ITEMS[name] = items;
    if (total) {
      OPTION_TOTALS[name] = total;
      var priceEl = $$('span', copy).filter(function (e) {
        return /^\$[\d,]+\.\d\d/.test(norm(e.textContent)) && /font:700/.test(e.getAttribute('style') || '');
      })[0];
      var hint = $$('span', copy).filter(function (e) { return /^Show (total|monthly)$/.test(norm(e.textContent)); })[0];
      if (priceEl) { priceEl.textContent = fmt(total); }
      if (hint) hint.textContent = 'Show monthly';
    }
    optList.insertBefore(copy, optAddBtn && optAddBtn.parentElement === optList ? optAddBtn : null);
    if (!replay) {
      addedOptions.push({ name: name, total: total, items: items || [] });
      remember('addedOptions', addedOptions);
    }
    optCount++;
    paintOptions();
    return true;
  }

  /* =========================================================
     The option menu, which only ever edited.

     Eight rows, and seven of them closed the sheet and did nothing:
     duplicate, the note and description toggles, email, SMS, print
     preview and delete. On the screen where a technician builds the thing
     the customer signs.

     They work on the option the menu was opened from — which the sheet
     did not know either, so it said "Option A" over whichever card you
     had tapped.
     ========================================================= */
  var menuCard = null;
  var optionNotes = (typeof optionNotes === 'object' && optionNotes) || recall('optionNotes', null) ||
    { 'Option B': 'Includes the duct work the attic needs before the new unit goes in.' };
  var showDesc = showDesc || {};          // read by option cards painted before this line runs
  var showNote = {};

  function cardItems(card) {
    var n = optionName(card);
    return (OPTION_ITEMS[n] || []).slice();
  }
  function cardItemsBox(card) { return card.children[1]; }

  /* The item lines on a card are a quantity and a name. The descriptions
     live in the catalog, so they are looked up rather than stored twice. */
  function descOf(name) {
    var row = CATALOG_ROWS.filter(function (r) { return r[0] === name; })[0];
    return row ? row[1] : '';
  }

  function paintCardExtras(card) {
    var n = optionName(card); if (!n) return;
    var box = cardItemsBox(card); if (!box) return;

    $$('[data-optdesc]', box).forEach(function (e) { e.remove(); });
    paintCardWarranty(card, n);            // after a reload too, at the foot of the items
    if ((showDesc || {})[n]) {
      $$(':scope > div', box).forEach(function (line) {
        if (line.dataset.optdesc) return;
        var nm = norm(line.textContent).replace(/^[0-9]+[ ]*/, '');
        var d = descOf(nm); if (!d) return;
        var el = document.createElement('div');
        el.dataset.optdesc = '1';
        el.setAttribute('style', 'font:400 12.5px/1.45 Geist;color:#8A97A8;margin:-2px 0 2px 26px');
        el.textContent = d;
        box.insertBefore(el, line.nextSibling);
      });
    }

    var note = $('[data-optnote]', card);
    if (optionNotes[n] && showNote[n] !== false) {
      if (!note) {
        note = document.createElement('div');
        note.dataset.optnote = '1';
        note.setAttribute('style', 'margin:0 14px 12px;padding:10px 12px;background:#F5F7FA;' +
          'border:1px solid #DDE3EE;border-radius:9px;font:400 12.5px/1.45 Geist;color:#546478');
        // above the price row — the plan line under the price is the card's last child now
        var prow = $$(':scope > div', card).filter(function (d) { return /justify-content:space-between/.test(d.getAttribute('style') || ''); })[0];
        card.insertBefore(note, prow || card.lastElementChild);
      }
      note.textContent = optionNotes[n];
      note.hidden = false;
    } else if (note) {
      note.hidden = true;
    }
  }

  function paintAllCards() {
    ['est-draft', 'est-review', 'est-ready'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var cards = $$('div', root).filter(function (e) {
        return /border-radius:12px/.test(e.getAttribute('style') || '') && optionName(e);
      });
      cards = cards.filter(function (e) { return !cards.some(function (o) { return o !== e && o.contains(e); }); });
      cards.forEach(paintCardExtras);
    });
  }

  (function () {
    // the kebab says which card it belongs to
    /* One listener for every kebab, whenever its card was made: a card
       added or duplicated after the page loaded is a copy, and a copy does
       not carry the listener its original had — its menu then worked on
       no card at all. */
    document.addEventListener('click', function (ev) {
      var k = ev.target.closest && ev.target.closest('#est-draft [data-go="ov-option-menu"], #est-review [data-go="ov-option-menu"], #est-ready [data-go="ov-option-menu"]');
      if (!k) return;
          menuCard = k.closest('div[style*="border-radius:12px"]');
          var title = byId('optMenuName');
          var n = menuCard && optionName(menuCard);
          if (title && n) title.textContent = n;
          var noteRow = byId('optMenuNote'), descRow = byId('optMenuDesc');
          // the label is the row's own text, next to the icon element
          function relabel(row, text) {
            if (!row) return;
            var t = [].slice.call(row.childNodes).filter(function (x) {
              return x.nodeType === 3 && norm(x.nodeValue);
            })[0];
            if (t) t.nodeValue = text;
          }
          relabel(noteRow, showNote[n] === false ? 'Show note' : 'Hide note');
          if (noteRow) toggleDisplay(noteRow, !!optionNotes[n]);
          relabel(descRow, showDesc[n] ? 'Hide description' : 'Show description');
    }, true);

    var menu = byId('ov-option-menu'); if (!menu) return;
    var title = sel(menu, 'Option A')[0];
    if (title) title.id = 'optMenuName';
    // each row is an icon and a bare label, so the row itself is what owns
    // the text — there is no element whose whole text is "Duplicate option"
    function row(label) { return sel(menu, '~' + label)[0] || null; }
    var rows = {
      dup: row('Duplicate option'), note: row('Hide note'), desc: row('Show description'),
      mail: row('Send by email'), sms: row('Send by SMS'),
      print: row('Print preview'), del: row('Delete option')
    };
    /* The board offers a preview and a print; only the preview came across.
       A technician with a van printer wants the paper, not a picture of it. */
    if (rows.print) {
      var paper = rows.print.cloneNode(true);
      paper.dataset.act = 'optMenuPaper';
      paper.removeAttribute('data-go');
      var icon = $('.mi,.mif', paper); if (icon) icon.textContent = 'print';
      [].slice.call(paper.childNodes).forEach(function (n) {
        if (n.nodeType === 3 && norm(n.nodeValue)) n.nodeValue = 'Print';
      });
      rows.print.parentElement.insertBefore(paper, rows.print.nextSibling);
    }
    if (rows.note) rows.note.id = 'optMenuNote';
    if (rows.desc) rows.desc.id = 'optMenuDesc';
    Object.keys(rows).forEach(function (k) {
      if (!rows[k]) { MISS.push('ov-option-menu :: ' + k); return; }
      rows[k].dataset.act = 'optMenu' + k.charAt(0).toUpperCase() + k.slice(1);
      rows[k].removeAttribute('data-go');
    });
  })();

  function menuName() { return menuCard ? optionName(menuCard) : ''; }

  ACT.optMenuDup = function () {
    var n = menuName();
    closeOverlays(true);
    if (!n) return;
    if (!addOption(OPTION_TOTALS[n] || 0, cardItems(menuCard))) {
      toast('Maximum ' + MAX_OPTIONS + ' options per job', 'block');
      return;
    }
    paintAllCards();
    toast(n + ' copied — edit the copy to make it different', 'content_copy');
  };
  ACT.optMenuNote = function () {
    var n = menuName();
    closeOverlays(true);
    if (!n) return;
    showNote[n] = showNote[n] === false;
    paintAllCards();
    toast(showNote[n] === false ? 'Note hidden from the card' : 'Note shown on the card', 'sticky_note_2');
  };
  ACT.optMenuDesc = function () {
    var n = menuName();
    closeOverlays(true);
    if (!n) return;
    showDesc[n] = !showDesc[n];
    paintAllCards();
    toast(showDesc[n] ? 'Item descriptions shown' : 'Item descriptions hidden', 'subject');
  };
  /* QA 16.11 (R-007.2, p.660–664): Send and Print are the estimate's — all
     its options in one PDF — with the address it goes to and the paper size */
  function estPhotosInPdf() {
    var n = typeof estPhotos !== 'undefined' ? estPhotos.length : 0;
    return n ? ' and ' + n + (n === 1 ? ' photo after them' : ' photos after them') : '';
  }
  function estLabel() { var j = JOBS[jobIdx] || {}; return 'Estimate ' + (estNoOf(j) || ''); }
  ACT.optMenuMail = function () {
    closeOverlays(true);
    // M6-13 (call 11.11): nothing is queued — it says it needs signal
    if (!net.online) { toast('Send by email needs a connection', 'cloud_off'); return; }
    var j = JOBS[jobIdx] || {};
    confirmSheet({ title: 'Email ' + estLabel() + '?', text: 'Every option' + estPhotosInPdf() + ', as one PDF, to ' + custEmail(j) + ' (' + (j.name || 'the customer') + ').',
      ok: 'Send', alt: null, onOk: function () { queued('Estimate'); toast(estLabel() + ' emailed to ' + custEmail(j), 'mail'); } });
  };
  ACT.optMenuSms = function () {
    var n = menuName();
    closeOverlays(true);
    queued('Estimate');
    toast(net.online ? n + ' sent by SMS' : n + ' will be sent by SMS when there is signal', 'sms');
  };
  ACT.optMenuPrint = function () {
    closeOverlays(true);
    go('est-preview', 'modal');
  };
  ACT.optMenuPaper = function () {
    closeOverlays(true);
    function print(size) {
      if (!net.online) { toast('Printing the PDF made on this phone from the company template · ' + size, 'print'); return; }
      toast(estLabel() + ' sent to the printer · ' + size, 'print');
    }
    confirmSheet({ title: 'Print ' + estLabel(), text: 'Every option' + estPhotosInPdf() + ', on the paper size you pick.', ok: 'Letter', alt: 'Legal', neutral: true,
      onOk: function () { print('Letter'); }, onAlt: function () { print('Legal'); } });
  };
  // the approved record can be sent and printed too
  (function () {
    var root = byId('est-approved'); if (!root) return;
    var sc = $$('.sc', root).pop(); if (!sc) return;
    var row = document.createElement('div');
    row.setAttribute('style', 'display:flex;gap:10px;margin-top:12px');
    row.innerHTML = '<div data-act="optMenuMail" data-tap="1" style="flex:1;height:46px;display:flex;align-items:center;justify-content:center;gap:7px;background:#fff;border:1px solid #C8D5E8;border-radius:10px;color:#4A6FA5;font:600 14px/1 Geist"><span class="mi" style="font-size:19px">mail</span>Email</div>' +
      '<div data-act="optMenuPaper" data-tap="1" style="flex:1;height:46px;display:flex;align-items:center;justify-content:center;gap:7px;background:#fff;border:1px solid #C8D5E8;border-radius:10px;color:#4A6FA5;font:600 14px/1 Geist"><span class="mi" style="font-size:19px">print</span>Print</div>';
    sc.appendChild(row);
  })();
  ACT.optMenuDel = function () {
    var n = menuName(), card = menuCard;
    closeOverlays(true);
    if (!card || !n) return;
    if (optCount <= 1) { toast('An estimate needs at least one option', 'block'); return; }
    card.remove();
    delete OPTION_TOTALS[n];
    delete OPTION_ITEMS[n];
    if (!addedOptions.some(function (o) { return o.name === n; }) && estSeedDeleted.indexOf(n) < 0) { estSeedDeleted.push(n); remember('seedDeleted', estSeedDeleted); }
    addedOptions = addedOptions.filter(function (o) { return o.name !== n; });
    remember('addedOptions', addedOptions);
    optCount = Math.max(0, optCount - 1);
    if (pickedOption === n) pickedOption = optionName($$(':scope > div', optList)[0]) || 'Option A';
    paintOptions();
    paintPlanEverywhere();
    toast(n + ' deleted', 'delete_outline');
  };

  /* what the customer turned down, on the record that says how many */
  (function () {
    var root = byId('est-approved'); if (!root) return;
    var rej = sel(root, 'Rejected options')[0];
    var row = rej && rej.parentElement;
    if (!row) { MISS.push('est-approved :: rejected row'); return; }
    rej.textContent = 'Declined options';
    row.dataset.tap = '1';
    row.dataset.go = 'ov-rejected';
    row.dataset.mode = 'overlay';
    row.addEventListener('click', function () {
      var list = byId('rejectedList'); if (!list) return;
      list.innerHTML = '';
      Object.keys(OPTION_TOTALS).filter(function (n) { return n !== pickedOption; })
        .forEach(function (n) {
          var card = document.createElement('div');
          card.setAttribute('style', 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;' +
            'padding:13px 14px;margin-bottom:9px');
          // Marek, Oct 21: the chosen option is approved, the others declined
          card.innerHTML = '<div style="display:flex;align-items:baseline;gap:10px">' +
            '<span data-n style="flex:1;font:600 15.5px/1.2 Geist"></span>' +
            '<span style="font:600 11px/1 Geist;letter-spacing:.04em;color:#DC2626;background:#FDECEC;border-radius:5px;padding:4px 7px">DECLINED</span>' +
            '<span data-t style="font:600 15px/1 Geist;color:#546478"></span></div>' +
            '<div data-i style="margin-top:9px;font:400 13px/1.6 Geist;color:#8A97A8"></div>';
          $('[data-n]', card).textContent = n;
          $('[data-t]', card).textContent = fmt(OPTION_TOTALS[n] || 0);
          $('[data-i]', card).textContent = (OPTION_ITEMS[n] || [])
            .map(function (it) { return it.qty + ' × ' + it.name; }).join(' · ');
          list.appendChild(card);
        });
      if (!list.children.length) {
        list.innerHTML = '<div style="padding:24px 4px;text-align:center;font:400 14px/1.5 Geist;' +
          'color:#8A97A8">This estimate had only the one option.</div>';
      }
    }, true);
  })();

  /* =========================================================
     US-M05-1 — "Add note" actually adds one, stamped with the author
     and the time, into the same card the sheet already uses.
     ========================================================= */
  function noteStamp() {
    var d = new Date();
    var m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var h = d.getHours() % 12 || 12;
    return m[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear() + ' – ' +
      h + ':' + String(d.getMinutes()).padStart(2, '0') + ' ' + (d.getHours() < 12 ? 'AM' : 'PM');
  }

  /* =========================================================
     Notes: three kinds, one store.

     A technician writing a note has to know who ends up reading it. The
     detailed description and the technician's notes travel with the job
     to the customer; private notes never leave the company, which is the
     whole reason the kind exists — "customer has a small baby, do not
     ring the doorbell" is not for the customer to read back. Every list
     now says which it is, in words, above the notes themselves.

     The office writes the detailed description, so it stays read-only
     here. The two the technician writes, the technician can fix and
     remove — a note typed on a phone in a plant room is going to have
     mistakes in it, and there was no way to correct one.

     One store behind three surfaces: the Notes tab's segment and the two
     dialogs off Home show the same notes, so an edit in either shows in
     both.
     ========================================================= */
  var NOTE_KINDS = {
    detailed: {
      seg: 'Detailed', title: 'Detailed description',
      shared: true, readOnly: true, add: ''
    },
    /* M4-4, open decision A56 at its default (29.10): field notes can reach
       the customer — Marek, 05.10 — so the banner says they may be printed,
       and points anything private to an internal note. */
    tech: {
      seg: "Technician's", title: "Technician's Notes",
      shared: false, readOnly: false, add: 'Add field note',
      icon: 'info',
      banner: 'Field notes are visible to the office and may be printed on customer documents. Use an internal note for anything the customer must not see.'
    },
    private: {
      seg: 'Private', title: 'Private Notes',
      shared: false, readOnly: false, add: 'Add internal note',          // the web's name (#40)
      banner: 'Internal notes are never shown to the customer.'
    }
  };
  var NOTE_ORDER = ['detailed', 'tech', 'private'];

  /* the design's own cards are the starting content — read once, then the
     store is what every surface draws from */
  var noteCard = null;
  function noteListBox(screenId) {
    var root = byId(screenId); if (!root) return null;
    var any = $$('div', root).filter(function (e) {
      // the dialogs draw the card at 11px, the sheet the tab came from at 12px
      var st = e.getAttribute('style') || '';
      return /border-radius:1[12]px/.test(st) && /background:#F5F7FA/.test(st);
    })[0];
    return any ? any.parentElement : null;
  }
  function noteSeed(screenId) {
    var box = noteListBox(screenId);
    if (!box) { MISS.push(screenId + ' :: note cards'); return []; }
    if (!noteCard) noteCard = box.firstElementChild.cloneNode(true);
    return $$(':scope > div', box).map(function (c) {
      var meta = $$('span', c);
      return {
        text: norm(c.firstElementChild.textContent),
        stamp: meta[0] ? norm(meta[0].textContent) : '',
        author: meta[1] ? norm(meta[1].textContent) : ''
      };
    });
  }

  var notes = recall('notes.v2', null);
  if (!notes) {
    notes = {
      detailed: noteSeed('ov-note-detailed'),
      tech: noteSeed('ov-note-tech'),
      private: noteSeed('ov-note-private')
    };
    /* Nov 5 (Jean): newest note on top — the seeded ones get older times
       down the list, so the order reads at a glance */
    var OLDER = ['Oct 28, 2026 – 9:15 AM', 'Oct 27, 2026 – 4:40 PM', 'Oct 24, 2026 – 11:05 AM'];
    Object.keys(notes).forEach(function (k) {
      (notes[k] || []).forEach(function (r, i) { if (r && 'stamp' in r) r.stamp = OLDER[Math.min(i, OLDER.length - 1)]; });
    });
    remember('notes.v2', notes);
  } else {
    noteSeed('ov-note-detailed');          // still need the card template
  }
  function saveNotes() { remember('notes.v2', notes); if (typeof paintNoteChips === 'function') paintNoteChips(); }
  // the queue went out: nothing on the notes is waiting any more
  function clearNotesWaiting() {
    var any = false;
    Object.keys(notes || {}).forEach(function (k) {
      (notes[k] || []).forEach(function (r) { if (r.waiting) { r.waiting = ''; any = true; } });
    });
    if (any) { saveNotes(); paintNotes(); }
  }

  function noteStampNow() { return noteStamp(); }

  /* ---- one surface: a list box, an optional add button, a banner ---- */
  var noteSurfaces = [];

  function noteBanner(kind) {
    var k = NOTE_KINDS[kind];
    var el = document.createElement('div');
    el.setAttribute('data-notebanner', '1');
    // the office's job notes need no banner; the two kinds kept from the
    // customer say so
    el.setAttribute('style', 'display:' + (k.banner ? 'flex' : 'none') + ';align-items:center;gap:8px;margin:0 16px 12px;' +
      'padding:10px 12px;border-radius:10px;font:500 12.5px/1.35 Geist;' +
      'background:#FEF3E2;border:1px solid #F3D9AE;color:#8A6114');
    el.innerHTML = '<span class="mi" style="font-size:18px;flex:none">' + (k.icon || 'lock') + '</span><span></span>';
    el.children[1].textContent = k.banner || '';
    return el;
  }

  function noteRow(kind, rec, idx) {
    var k = NOTE_KINDS[kind];
    var card = noteCard.cloneNode(true);
    card.setAttribute('data-note', '1');
    var body = card.firstElementChild;
    var meta = card.children[1];
    body.textContent = rec.text;

    // date and author move together so the actions get the right-hand side
    meta.innerHTML = '<span></span>';
    meta.firstElementChild.textContent = rec.stamp + (rec.author ? ' · ' + rec.author : '');
    /* R-011, M4-4b: a note added or changed without signal says so until the
       queue sends it — the office does not have it yet. */
    if (rec.waiting) {
      var w = document.createElement('span');
      w.setAttribute('style', 'display:inline-flex;align-items:center;gap:4px;margin-left:8px;' +
        'font:600 11.5px/1 Geist;color:#B45309;background:#FEF3E2;border-radius:5px;padding:3px 6px;white-space:nowrap');
      w.innerHTML = '<span class="mi" style="font-size:13px">schedule</span>';
      w.appendChild(document.createTextNode(rec.waiting === 'edit' ? 'Change waiting' : 'Waiting'));
      w.title = 'Not sent yet — goes to the office when you’re back online';
      meta.firstElementChild.appendChild(w);
    }
    meta.setAttribute('style', 'display:flex;justify-content:space-between;align-items:center;' +
      'gap:10px;margin-top:11px;font:500 12.5px/1 Geist;color:#8A97A8');

    // M4-4 (#41): Edit and Delete are on his own notes only — a note by
    // Sarah Thompson or James Reynolds is read, not changed
    if (k.readOnly || rec.author !== 'Marek Stroz') return card;

    var acts = document.createElement('div');
    acts.setAttribute('style', 'display:flex;gap:2px;flex:none;margin:-8px -6px -8px 0');
    [['edit', 'Edit'], ['delete_outline', 'Delete']].forEach(function (a) {
      var b = document.createElement('span');
      b.className = 'mi';
      b.dataset.tap = '1';
      b.dataset.noteact = a[0];
      b.setAttribute('role', 'button');
      b.setAttribute('aria-label', a[1] + ' note');
      b.setAttribute('style', 'font-size:19px;color:#8A97A8;padding:8px;border-radius:8px');
      b.textContent = a[0];
      acts.appendChild(b);
    });
    meta.appendChild(acts);

    acts.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var hit = ev.target.closest('[data-noteact]');
      if (!hit) return;
      if (hit.dataset.noteact === 'edit') editNote(card, kind, idx);
      else confirmDelete(card, kind, idx);
    }, true);
    return card;
  }

  /* Deleting is one tap away from losing what someone wrote, so it asks.
     Figma 12.12 ("delete"): a bottom sheet over the dimmed notes — the red
     bin, "Delete this note?", what it means, Cancel and a red Delete. */
  function confirmDelete(card, kind, idx) {
    var el = sheetEl('ov-note-del'), b = $('[data-sheetbody]', el);
    b.style.background = '#F5F7FA';
    b.innerHTML = '<div class="fg-grip" style="padding:0 0 18px"><div></div></div>' +
      '<div class="fj-delic"><span class="mi">delete_outline</span></div>' +
      '<div class="fj-deltitle">Delete this note?</div>' +
      '<div class="fj-deltext">This note will be permanently deleted. This action cannot be undone.</div>' +
      '<div class="fj-foot2" style="display:flex;gap:8px"><div class="fg-textbtn2" data-back data-tap="1">Cancel</div>' +
      '<div class="fg-primary fj-danger" data-delyes data-tap="1">Delete</div></div>';
    b.onclick = function (ev) {
      if (!ev.target.closest('[data-delyes]')) return;
      ev.stopPropagation();
      if (topId() === 'ov-note-del') back();
      notes[kind].splice(idx, 1);
      saveNotes();
      paintNotes(kind);
      queued('Note');
      toast('Note deleted', 'delete_outline');
    };
    go('ov-note-del', 'overlay');
  }

  /* Figma 12.12 ("add note"): on the Notes tab the editor is a sheet of its
     own — the title ("Add field note"), the X, the banner that says who
     reads the note, the text filling the sheet, Cancel and Save. What is
     typed is still kept as a draft from the first keystroke (M4-5), so the
     X or a tap outside loses nothing; Cancel asks before a draft goes. */
  var noteSheet = null;
  function openNoteSheet(kind, idx) {
    var editing = idx > -1, rec = editing ? notes[kind][idx] : null;
    if (editing && !rec) return;
    var word = kind === 'private' ? 'internal' : 'field';
    var sh = fjSheet('ov-note-edit', (editing ? 'Edit ' : 'Add ') + word + ' note');
    if (!noteSheet) {
      sh.body.classList.add('fj-notebody');
      sh.body.innerHTML = '<div class="fj-banner"><span class="mi">info</span><span data-nsbanner></span></div>' +
        '<div data-nsdraft class="fj-draft"><span>Draft</span>saved on this phone, not sent</div>' +
        '<textarea data-nstext class="fj-notearea" placeholder="Write the note"></textarea>';
      sh.foot.classList.add('fj-foot2');
      sh.foot.innerHTML = '<div class="fg-textbtn2" data-nscancel data-tap="1">Cancel</div><div class="fg-primary" data-nssave data-tap="1">Save</div>';
      noteSheet = { ta: $('[data-nstext]', sh.body), kind: kind, idx: idx };
      var S = noteSheet;
      S.paint = function () {
        var has = !!norm(S.ta.value);
        $('[data-nssave]', sh.foot).classList.toggle('fg-off', !has);
        $('[data-nsdraft]', sh.body).style.display = has && S.idx < 0 ? 'flex' : 'none';
      };
      S.ta.addEventListener('input', function () { if (S.idx < 0) setDraft(S.kind, S.ta.value); S.paint(); });
      sh.el.addEventListener('click', function (ev) {
        if (ev.target.closest('[data-back]')) { setTimeout(function () { paintNotes(S.kind); }, 0); return; }
        if (ev.target.closest('[data-nscancel]')) {
          if (S.idx > -1 || !norm(S.ta.value)) { if (S.idx < 0) setDraft(S.kind, ''); back(); paintNotes(S.kind); return; }
          confirmSheet({ title: 'Discard draft?', text: 'The note you started is removed from this phone. Nothing is sent.',
            ok: 'Discard', danger: true, alt: null,
            onOk: function () { setDraft(S.kind, ''); paintNotes(S.kind); toast('Draft discarded', 'delete_outline'); } });
          return;
        }
        if (!ev.target.closest('[data-nssave]')) return;
        var text = S.ta.value.trim();
        if (!text) { S.ta.focus(); return; }
        var k = S.kind, label = k === 'private' ? 'Internal' : 'Field';
        if (S.idx > -1) {
          var r = notes[k][S.idx]; if (!r) { back(); return; }
          r.text = text; r.stamp = noteStampNow(); r.waiting = !net.online ? 'edit' : '';
          saveNotes(); back(); paintNotes(k);
          queued('Note', label + ' note change');
          toast(net.online ? 'Note updated' : 'Note updated — will sync', 'edit_note');
        } else {
          notes[k].unshift({ text: text, stamp: noteStampNow(), author: 'Marek Stroz', waiting: !net.online ? 'add' : '' });
          saveNotes(); setDraft(k, ''); back(); paintNotes(k);
          queued('Note', label + ' note');
          toast(net.online ? 'Note added' : 'Note saved — will sync', 'edit_note');
        }
      });
    }
    noteSheet.kind = kind; noteSheet.idx = idx;
    $('[data-nsbanner]', sh.body).textContent = NOTE_KINDS[kind].banner || '';
    noteSheet.ta.value = editing ? rec.text : (noteDrafts[kind] || '');
    noteSheet.paint();
    go('ov-note-edit', 'overlay');
    setTimeout(function () { noteSheet.ta.focus(); noteSheet.ta.selectionStart = noteSheet.ta.selectionEnd = noteSheet.ta.value.length; }, 60);
  }

  function noteEditor(value) {
    var box = document.createElement('div');
    box.setAttribute('data-noteeditor', '1');
    box.innerHTML =
      '<textarea class="inp" rows="3" placeholder="Write the note" ' +
      'style="height:auto;padding:11px 12px;font:400 15px/1.5 Geist;resize:none"></textarea>' +
      '<div style="display:flex;gap:9px;margin-top:9px">' +
      '<div data-cancel style="flex:1;height:46px;display:flex;align-items:center;justify-content:center;' +
      'background:#fff;border:1px solid #C8D5E8;color:#546478;border-radius:10px;font:600 14.5px/1 Geist">Cancel</div>' +
      '<div data-save style="flex:1;height:46px;display:flex;align-items:center;justify-content:center;' +
      'background:#4A6FA5;color:#fff;border-radius:10px;font:600 14.5px/1 Geist">Save note</div></div>';
    $('textarea', box).value = value || '';
    return box;
  }

  function editNote(card, kind, idx) {
    if (card.closest('#job-notes')) { openNoteSheet(kind, idx); return; }
    if ($('[data-noteeditor]', card)) return;
    var rec = notes[kind][idx];
    var box = noteEditor(rec.text);
    var hide = $$(':scope > div', card);
    hide.forEach(function (e) { toggleDisplay(e, false); });
    card.appendChild(box);
    noteAddAside(card.parentElement, true, box);
    noteSheetMode(card.parentElement, box, 'Edit ' + (kind === 'private' ? 'internal' : 'field') + ' note');
    var ta = $('textarea', box);
    setTimeout(function () { ta.focus(); }, 30);
    box.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (ev.target.closest('[data-cancel]')) { paintNotes(kind); return; }
      if (!ev.target.closest('[data-save]')) return;
      var text = ta.value.trim();
      if (!text) { ta.focus(); return; }
      rec.text = text;
      rec.stamp = noteStampNow();
      rec.waiting = !net.online ? 'edit' : '';
      saveNotes();
      paintNotes(kind);
      queued('Note', (kind === 'private' ? 'Internal' : 'Field') + ' note change');
      toast(net.online ? 'Note updated' : 'Note updated — will sync', 'edit_note');
    }, true);
  }

  /* =========================================================
     A half-written note is the thing most likely to be interrupted.

     The customer walks back in, the phone rings, the tech taps Photos to
     check what they just shot — and every one of those repainted the list
     and took the typing with it. A reload took it too. So the note got
     rewritten from memory, or more often not written at all.

     It is kept as a draft from the first keystroke, one per kind, the way
     the close-out already keeps its twelve fields. Come back to the sheet
     and the editor is open with the words still in it. Cancel is what
     throws a draft away, because Cancel is the only thing that means "I
     don't want this".
     ========================================================= */
  var noteDrafts = recall('notes.draft.v1', {}) || {};
  // a draft the technician just asked for should take the keyboard; one put
  // back by a repaint should not
  var focusDraft = false;

  function setDraft(kind, text) {
    if (text) noteDrafts[kind] = text; else delete noteDrafts[kind];
    remember('notes.draft.v1', noteDrafts);
  }

  function addNote(kind, box) {
    var editor = noteEditor(noteDrafts[kind] || '');
    box.appendChild(editor);
    noteAddAside(box, true, editor);
    noteSheetMode(box, editor, NOTE_KINDS[kind].add);
    var ta = $('textarea', editor);
    if (focusDraft) {
      setTimeout(function () {
        ta.focus();
        ta.selectionStart = ta.selectionEnd = ta.value.length;   // after what's there
      }, 30);
    }
    /* M4-5 (#43): what is typed is a draft kept on this phone — through a
       closed sheet, a reload or a killed app — and says so. Discarding it
       asks first. */
    var mark = document.createElement('div');
    mark.setAttribute('style', 'display:flex;align-items:center;gap:6px;margin-bottom:7px;font:600 11.5px/1 Geist;color:#8A6114');
    mark.innerHTML = '<span style="background:#FEF3E2;border:1px solid #F3D9AE;border-radius:5px;padding:4px 7px">Draft</span>' +
      '<span style="font-weight:400;color:#8A97A8">saved on this phone, not sent</span>';
    editor.insertBefore(mark, editor.firstChild);
    var cancelBtn = $('[data-cancel]', editor);
    function paintDraftMark() {
      var has = !!norm(ta.value);
      mark.style.display = has ? 'flex' : 'none';
      // in the sheets the button keeps the design's word; the question still comes before a draft goes
      if (cancelBtn) cancelBtn.textContent = has && !editor.closest('.overlay') ? 'Discard' : 'Cancel';
    }
    paintDraftMark();
    ta.addEventListener('input', function () { setDraft(kind, ta.value); paintDraftMark(); paintNoteSegment(); });
    editor.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (ev.target.closest('[data-cancel]')) {
        if (!norm(ta.value)) { setDraft(kind, ''); paintNotes(kind); return; }
        confirmSheet({ title: 'Discard draft?', text: 'The note you started is removed from this phone. Nothing is sent.',
          ok: 'Discard', danger: true, alt: null,
          onOk: function () { setDraft(kind, ''); paintNotes(kind); toast('Draft discarded', 'delete_outline'); } });
        return;
      }
      if (!ev.target.closest('[data-save]')) return;
      var text = ta.value.trim();
      if (!text) { ta.focus(); return; }
      notes[kind].unshift({ text: text, stamp: noteStampNow(), author: 'Marek Stroz', waiting: !net.online ? 'add' : '' });
      saveNotes();
      setDraft(kind, '');
      paintNotes(kind);
      queued('Note', (kind === 'private' ? 'Internal' : 'Field') + ' note');
      toast(net.online ? 'Note added' : 'Note saved — will sync', 'edit_note');
    }, true);
    return editor;
  }

  /* repaint every surface showing this kind — the tab and the dialog are
     two windows onto the same notes */
  function paintNotes(kind) {
    noteSurfaces.forEach(function (sf) {
      var k = sf.kind || tabNoteKind;
      if (kind && k !== kind) return;
      var spec = NOTE_KINDS[k];
      var onTab = sf.screen === 'job-notes';
      $$('[data-note],[data-noteeditor],[data-noteempty]', sf.box).forEach(function (e) { e.remove(); });
      notes[k].forEach(function (rec, i) { sf.box.appendChild(noteRow(k, rec, i)); });
      // a repaint is what used to lose the typing; now it puts it back
      // (on the Notes tab the draft waits in the editor's own sheet, and a line above the button says so)
      if (noteDrafts[k] && !NOTE_KINDS[k].readOnly && !onTab) addNote(k, sf.box);
      if (onTab) {
        /* Figma 12.12 ("notes - empty"): an icon and "No field notes yet".
           The banner stays, and the other kinds get the same state. */
        if (!notes[k].length) {
          var none = document.createElement('div');
          none.dataset.noteempty = '1'; none.className = 'fj-noteempty';
          none.innerHTML = '<span class="fj-noteic"><span class="mi">edit_note</span></span><div></div>';
          none.lastElementChild.textContent = 'No ' + { detailed: 'job', tech: 'field', private: 'internal' }[k] + ' notes yet';
          sf.box.appendChild(none);
        }
        var dl = sf.addBtn && sf.addBtn.parentElement && $('[data-notedraftline]', sf.addBtn.parentElement);
        if (dl) dl.style.display = noteDrafts[k] && norm(noteDrafts[k]) && !spec.readOnly ? 'flex' : 'none';
      }

      if (sf.banner) {
        var fresh = noteBanner(k);
        sf.banner.setAttribute('style', fresh.getAttribute('style'));
        sf.banner.innerHTML = fresh.innerHTML;
        if (onTab && sf.banner.firstElementChild) sf.banner.firstElementChild.textContent = 'info';
      }
      if (sf.addBtn) {
        // #42: while a note is being written the Add button steps aside, so
        // it does not sit over Cancel and Save note
        toggleDisplay(sf.addBtn, !spec.readOnly && !$('[data-noteeditor]', sf.box));
        var lbl = sf.addBtn.lastChild;
        if (spec.add && lbl && lbl.nodeType === 3) lbl.nodeValue = spec.add;
      }
      if (sf.count) sf.count.textContent = String(notes[k].length);
      if (!$('[data-noteeditor]', sf.box)) noteSheetMode(sf.box, null);
    });
    paintNoteSegment();
  }

  /* Figma 12.12 ("add note"): in a notes sheet the editor is the whole
     sheet — a way back, "Add field note", the X, the text filling the
     sheet, Cancel and Save at the bottom. The list comes back when the
     editor goes. The Notes tab keeps its editor in the list. */
  function noteSheetMode(box, editor, title) {
    var card = box && box.closest('.fg-notesheet'); if (!card) return;
    var ttl = $('[data-notettl]', card);
    card.classList.toggle('fg-editing', !!editor);
    if (!editor) { if (ttl && ttl.dataset.t0) { ttl.textContent = ttl.dataset.t0; ttl.dataset.t0 = ''; } return; }
    if (ttl) { if (!ttl.dataset.t0) ttl.dataset.t0 = ttl.textContent; ttl.textContent = title || ttl.dataset.t0; }
    var save = $('[data-save]', editor), ta = $('textarea', editor);
    if (save) save.textContent = 'Save';
    function ready() { if (save) save.classList.toggle('fg-off', !norm(ta.value)); }
    ta.addEventListener('input', ready); ready();
  }

  function noteAddAside(box, aside, editor) {
    noteSurfaces.forEach(function (sf) {
      if (sf.box !== box || !sf.addBtn) return;
      toggleDisplay(sf.addBtn, !aside && !NOTE_KINDS[sf.kind || tabNoteKind].readOnly);
    });
    if (aside && editor) setTimeout(function () { editor.scrollIntoView({ block: 'nearest' }); }, 40);
  }

  function noteSurface(screenId, kind) {
    var root = byId(screenId); if (!root) return;
    var box = noteListBox(screenId);
    if (!box) { MISS.push(screenId + ' :: note list'); return; }
    var addBtn = sel(root, '@add^1')[0] || null;
    var count = null;
    $$('span', root).forEach(function (e) {
      if (!count && /^[0-9]+$/.test(norm(e.textContent)) &&
        /border-radius:5px/.test(e.getAttribute('style') || '')) count = e;
    });
    var banner = noteBanner(kind || 'detailed');
    box.parentElement.insertBefore(banner, box);
    box.innerHTML = '';
    var sf = { screen: screenId, kind: kind, box: box, addBtn: addBtn, banner: banner, count: count };
    noteSurfaces.push(sf);
    if (addBtn) {
      addBtn.dataset.tap = '1';
      addBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var k = sf.kind || tabNoteKind;
        if (NOTE_KINDS[k].readOnly) return;
        if (sf.screen === 'job-notes') { openNoteSheet(k, -1); return; }
        var open = $('[data-noteeditor]', sf.box);
        if (open) { $('textarea', open).focus(); return; }
        focusDraft = true;
        addNote(k, sf.box);
        focusDraft = false;
      }, true);
    }
  }

  /* the Notes tab's segment picks the kind; the dialogs are fixed to one */
  var tabNoteKind = 'detailed';
  function paintNoteSegment() {
    var root = byId('job-notes'); if (!root) return;
    // the switches carry the web's names (Job · Field · Internal) once
    // mvpTrim has run, so either name finds them, and the count follows
    var WEB = { detailed: 'Job', tech: 'Field', private: 'Internal' };
    NOTE_ORDER.forEach(function (k) {
      var spec = NOTE_KINDS[k];
      var el = $$('div', root).filter(function (e) {
        var t = norm(e.textContent);
        return !e.children.length && (t.indexOf(spec.seg + ' ') === 0 || t.indexOf(WEB[k] + ' ') === 0);
      })[0];
      // a kind with a draft says so on its switch, so a reload does not hide it
      if (el) {
        var word = norm(el.textContent).indexOf(WEB[k] + ' ') === 0 ? WEB[k] : spec.seg;
        el.textContent = word + ' ' + notes[k].length;
        // Figma 12.12: the word, then the count in a round badge (drawn by app.css from these)
        el.setAttribute('data-fl', word); el.setAttribute('data-fc', String(notes[k].length));
      }
    });
  }

  noteSurface('ov-note-detailed', 'detailed');
  noteSurface('ov-note-tech', 'tech');
  noteSurface('ov-note-private', 'private');
  noteSurface('job-notes', null);
  (function () {
    var sf = noteSurfaces[noteSurfaces.length - 1];
    if (!sf || sf.screen !== 'job-notes') return;
    var segRow = sf.banner.previousElementSibling;
    var wrap = document.createElement('div');
    wrap.className = 'fj-notecard';
    sf.box.parentElement.insertBefore(wrap, segRow || sf.banner);
    if (segRow) { segRow.classList.add('fj-nseg'); wrap.appendChild(segRow); }
    wrap.appendChild(sf.banner); wrap.appendChild(sf.box);
    if (sf.addBtn) {
      sf.addBtn.classList.add('fg-noteadd');
      sf.addBtn.parentElement.classList.add('fj-notefoot');
      var dl = document.createElement('div');
      dl.dataset.notedraftline = '1'; dl.className = 'fj-draft'; dl.style.display = 'none';
      dl.innerHTML = '<span>Draft</span>saved on this phone, not sent';
      sf.addBtn.parentElement.insertBefore(dl, sf.addBtn);
    }
  })();
  paintNotes();

  /* =========================================================
     The notes opened as a card floating in the middle of the screen,
     sized to whatever was inside it. Two notes fitted. A job with ten —
     which is the job these were drawn for, a customer with history — ran
     off the bottom of the screen with nothing to scroll and no Add button
     left in reach.

     They are sheets now, the same ones the date picker uses: pinned to
     the bottom edge where a thumb is, the title and the Add button held
     still, and only the notes moving between them.
     ========================================================= */
  noteSurfaces.forEach(function (sf) {
    if (sf.screen.indexOf('ov-note-') !== 0) return;
    var card = sf.box.parentElement;
    var head = card.firstElementChild;
    if (!head) { MISS.push(sf.screen + ' :: note sheet'); return; }

    // Figma 12.12 ("notes"): a full-height sheet on the page's grey, white cards in it
    card.setAttribute('style',
      'position:absolute;left:0;right:0;bottom:0;height:calc(100% - 46px);display:flex;' +
      'flex-direction:column;background:#F5F7FA;border-radius:22px 22px 0 0;overflow:hidden;' +
      'box-shadow:0 -8px 30px rgba(26,35,50,.22)');
    card.classList.add('fg-notesheet');

    /* The private sheet was amber three times over — its edge, its title bar
       and the banner under them. The banner is the one saying the thing, so
       it keeps the colour and the chrome around it goes quiet. */
    var hs = head.getAttribute('style') || '';
    head.setAttribute('style', hs
      .split('background:#FEF3E2;').join('')
      .split('border-bottom:1px solid #F3D9AE').join('border-bottom:1px solid #EDF0F5'));
    // the count chip and the close were drawn amber to sit on an amber bar;
    // off it they are just more orange, so they match the other two sheets
    $$('span', head).forEach(function (e) {
      var st = e.getAttribute('style') || '';
      if (!/#B45309|#D97706|#8A6114/.test(st)) return;
      e.setAttribute('style', st
        .split('#B45309').join('#4A6FA5')
        .split('#D97706').join('#4A6FA5')
        .split('#8A6114').join('#546478')
        .split('background:#fff').join('background:#EBF0F8'));
    });

    var grip = document.createElement('div');
    grip.setAttribute('style', 'display:flex;justify-content:center;padding:10px 0 0;flex:none');
    grip.innerHTML = '<div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div>';
    card.insertBefore(grip, head);
    /* Figma 12.12: the list has its title and the X only. The way back on
       the left belongs to the editor ("add note") — it leaves the editor
       as Cancel does, and the X closes the sheet. */
    var back = document.createElement('span');
    back.className = 'mi';
    back.dataset.noteback = '1'; back.dataset.tap = '1';
    back.setAttribute('style', 'font-size:22px;color:#1A2332');
    back.textContent = 'chevron_left';
    head.insertBefore(back, head.firstElementChild);
    back.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var c = $('[data-noteeditor] [data-cancel]', sf.box); if (c) c.click();
    }, true);
    head.classList.add('fg-notehead');
    var ttlEl = $$('span', head).filter(function (e) { return /flex:1/.test(e.getAttribute('style') || ''); })[0];
    if (ttlEl) ttlEl.dataset.notettl = '1';
    if (sf.count) sf.count.dataset.notecount = '1';
    var listHead = document.createElement('div');
    listHead.className = 'fg-noteh';
    listHead.textContent = 'Notes';
    sf.box.parentElement.insertBefore(listHead, sf.box);
    if (sf.addBtn) sf.addBtn.classList.add('fg-noteadd');
    // the kind had an icon of its own next to it; the banner right below
    // already says who reads these, so the icon was only crowding the title
    var kindIcon = head.children[1];
    if (kindIcon && kindIcon.classList.contains('mi') &&
      !/arrow_back|close/.test(kindIcon.textContent)) kindIcon.remove();

    $$(':scope > div', card).forEach(function (el) { el.style.flex = 'none'; });
    sf.box.className = 'sc';
    sf.box.style.flex = '1';
    sf.box.style.overflowY = 'auto';
    sf.box.style.paddingBottom = '16px';
  });

  /* =========================================================
     Calling the customer on the way is what techs did before it was taken
     away from them. The number looked like a control and did nothing — and
     on the job card it sat inside the card's own tap target, so pressing it
     opened the job instead.
     ========================================================= */
  var PHONE_RE = /^\(\d{3}\)\s?\d{3}-\d{4}$/;

  // the job card paints before the numbers are made callable, so handle both
  function setPhone(el, num) {
    var a = $('a[data-tel]', el);
    if (!a) { el.textContent = num; return; }
    a.textContent = num;
    a.href = 'tel:+1' + num.replace(/\D/g, '');
  }

  function makeCallable(el) {
    if ($('a[data-tel]', el)) return;
    var num = norm(el.textContent);
    var a = document.createElement('a');
    a.dataset.tel = '1';
    a.href = 'tel:+1' + num.replace(/\D/g, '');
    a.textContent = num;
    a.setAttribute('style', 'color:inherit;text-decoration:none');
    el.textContent = '';
    el.appendChild(a);
    el.dataset.tap = '1';
    // the number sits inside cards that navigate; dialling must not also
    // open the job behind it
    a.addEventListener('click', function (ev) {
      ev.stopPropagation();
      toast('Calling ' + norm(a.textContent), 'call');
    });
  }

  $$('.screen,.overlay', phone).forEach(function (root) {
    $$('span,div', root).forEach(function (e) {
      if (e.children.length || !PHONE_RE.test(norm(e.textContent))) return;
      makeCallable(e);
    });
    // the handset icon beside a number dials the same number
    byIcon(root, 'call').forEach(function (ic) {
      var row = ic.parentElement;
      var a = row && $('a[data-tel]', row);
      if (!a) return;
      ic.dataset.tap = '1';
      ic.addEventListener('click', function (ev) { ev.stopPropagation(); a.click(); }, true);
    });
  });

  /* =========================================================
     Report Card ratings that count. Each Good / Attention / Immediate row is
     its own three-way control, the pick is kept, and the section badges on
     the overview move with them — so a tech sees where the red is before
     opening anything, which is what the badges were drawn for.
     ========================================================= */
  function rcPicks() {
    var p = recall('rcPicks', null);
    if (!p) { p = {}; remember('rcPicks', p); }
    return p;
  }
  function ratingRows(screenId) {
    var root = byId(screenId); if (!root) return;
    // the first three children are the control; a slot camera may follow them
    // in the same row (Household's Wi-Fi item does exactly that)
    var rows = $$('div', root).filter(function (e) {
      return e.children.length >= 3 && RATING.every(function (l, i) { return norm(e.children[i].textContent) === l; });
    });
    var picks = rcPicks();
    // Figma 12.12 (6352:102256): the picked button is tinted and outlined, not
    // solid — the look is in app.css (".fr-rbtn"), the pick is written on the row
    rows.forEach(function (row, idx) {
      if (row.dataset.rated) return;            // never wire the same row twice
      row.dataset.rated = '1';
      var key = screenId + ':' + idx;
      var kids = Array.prototype.slice.call(row.children, 0, 3);
      // the board's own pick: the one cell it drew filled
      var drawn = -1;
      kids.forEach(function (k, j) { if (!/background:#fff/.test(k.getAttribute('style') || '')) drawn = j; });
      row.removeAttribute('style'); row.classList.add('fr-rate');
      function paint(i) {
        row.dataset.rate = String(i);
        kids.forEach(function (k, j) {
          k.removeAttribute('style');
          k.className = 'fr-rbtn' + (j === i ? ' on' : '');
          k.dataset.r = String(j);
          k.setAttribute('role', 'button'); k.setAttribute('aria-pressed', j === i ? 'true' : 'false');
        });
      }
      kids.forEach(function (k, i) {
        k.dataset.tap = '1'; k.dataset.seg = '1';
        k.addEventListener('click', function (ev) {
          ev.stopPropagation();
          var was = +row.dataset.rate;
          if (was === i) return;
          paint(i);
          picks[key] = i;
          remember('rcPicks', picks);
          rcLogChange(row, was < 0 ? '' : RATING[was], RATING[i], i);
          paintRcBadges();
          if (typeof showSaveBar === 'function') showSaveBar(screenId);
        }, true);
      });
      paint(picks[key] !== undefined ? picks[key] : drawn);      // restored from the last session, else as drawn
    });
  }

  /* paintRcBadges() — the section badges and bars — is counted from the
     answers now; it lives with the Report Card's Figma pass at the end. */

  /* =========================================================
     Auto-wiring: back arrows, close buttons, overlay scrims
     ========================================================= */
  $$('.screen,.overlay', phone).forEach(function (root) {
    if (root.classList.contains('overlay')) {
      // first child of an overlay is the dimmed scrim
      var scrim = root.firstElementChild;
      if (scrim && /position:absolute;inset:0/.test(scrim.getAttribute('style') || '')) {
        scrim.dataset.tap = '1'; scrim.dataset.go = 'BACK';
      }
    }
    byIcon(root, 'arrow_back').concat(byIcon(root, 'close')).forEach(function (e) {
      if (e.dataset.go || e.dataset.act) return;
      var t = e.parentElement && e.parentElement.dataset;
      if (t && (t.go || t.act)) return;
      e.dataset.tap = '1'; e.dataset.go = 'BACK';
      e.style.padding = '6px'; e.style.margin = '-6px';
    });
  });

  /* everything on a page that still has no handler stays inert but tappable
     where it clearly reads as a control */
  $$('.screen,.overlay', phone).forEach(function (root) {
    $$('.mi,.mif', root).forEach(function (e) {
      var n = norm(e.textContent);
      if (/^(call|place|expand_more|expand_less|chevron_right|chevron_left|more_vert|more_horiz|search|refresh|edit|download|event|info|photo_camera|add|remove)$/.test(n)) {
        if (!e.dataset.tap) e.dataset.tap = '1';
      }
    });
  });

  /* =========================================================
     Click delegation
     ========================================================= */
  document.addEventListener('click', function (ev) {
    var t = ev.target;

    var tab = t.closest && t.closest('#tabbar .tab');
    if (tab) {
      /* M1-1: History and More keep their own back stack — leave Settings
         open on More, look at History, come back: Settings is still there.
         Tapping the tab you are on goes back to its first screen. */
      if (curPage() === 'est-customer') return;   // M6-10: the customer's view is locked
      var k = tab.dataset.tab, curK = stack[0] && TABOF[stack[0].id];
      if (curK && curK !== k) tabStacks[curK] = stack.filter(function (e) { return !isOv(e.id); });
      var saved = curK !== k ? tabStacks[k] : null; delete tabStacks[k];
      if (saved && saved.length > 1 && (k === 'history' || k === 'more') && saved.every(function (e) { return TABOF[e.id] === k; })) {
        go(saved[0].id, 'tab');
        for (var si = 1; si < saved.length; si++) go(saved[si].id, saved[si].mode === 'modal' ? 'modal' : 'push');
        return;
      }
      go(k === 'home' ? homeScreen() : k, 'tab');
      return;
    }

    if (t.closest && t.closest('[data-close]')) { byId('sheet').classList.remove('on'); return; }

    var el = t.closest && t.closest('[data-go],[data-act],[data-back],[data-toast]');
    if (!el || !phone.contains(el)) return;

    if (el.dataset.back !== undefined) { back(); return; }
    if (el.dataset.toast) { toast(el.dataset.toast, 'info'); return; }
    if (el.dataset.act) {
      var fn = ACT[el.dataset.act];
      if (fn) fn(el); else toast('Not wired: ' + el.dataset.act, 'info');
      return;
    }
    if (el.dataset.go) go(el.dataset.go, el.dataset.mode);
  }, false);

  /* =========================================================
     Auth screens
     ========================================================= */
  byId('li-eye').addEventListener('click', function () {
    var i = byId('li-pw'), on = i.type === 'password';
    i.type = on ? 'text' : 'password';
    this.textContent = on ? 'visibility' : 'visibility_off';
  });
  byId('li-rm').addEventListener('click', function () { this.classList.toggle('on'); });

  /* M1-5 / M1-5b. Demo answers: the password "vision360" signs in; any
     other is the server's neutral "incorrect" (no field marked); the 5th
     wrong one locks for 15:00; an email starting with "office" is a role
     without the technician app; offline there is no sign-in at all. */
  var liFails = 0, liLockTimer = null;
  function liMsg(html, icon) {
    var m = byId('li-msg'); if (!m) return;
    m.style.display = html ? 'flex' : 'none';
    m.innerHTML = html ? '<span class="mi" style="font-size:18px;margin-top:1px">' + (icon || 'error') + '</span><div style="flex:1">' + html + '</div>' : '';
  }
  function liLock() {
    var b = byId('li-go'), left = 15 * 60;
    b.disabled = true; b.style.opacity = '.5';
    function tick() {
      var mm = Math.floor(left / 60), ss = left % 60;
      liMsg('Too many attempts. Try again in ' + mm + ':' + (ss < 10 ? '0' : '') + ss + '.', 'lock_clock');
      if (left-- <= 0) { clearInterval(liLockTimer); liFails = 0; b.disabled = false; b.style.opacity = ''; liMsg(''); }
    }
    clearInterval(liLockTimer); tick(); liLockTimer = setInterval(tick, 1000);
  }
  function signIn() {
    var em = byId('li-em'), pw = byId('li-pw'), ok = true;
    if (byId('li-go').disabled) return;
    var emOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em.value.trim());
    em.classList.toggle('bad', !emOk); byId('li-em-e').classList.toggle('on', !emOk);
    var pwOk = pw.value.length > 0;
    pw.classList.toggle('bad', !pwOk); byId('li-pw-e').classList.toggle('on', !pwOk);
    liMsg(''); byId('li-bad').classList.remove('on');
    if (!emOk || !pwOk) return;
    if (!net.online) {
      liMsg('Sign-in needs a connection. Connect to the internet and try again.<div data-tap="1" id="li-online" style="font:500 12.5px/1 Geist;color:#8A97A8;margin-top:9px">Demo: back online</div>', 'cloud_off');
      var bo = byId('li-online'); if (bo) bo.onclick = function () { ACT.demoNet(); liMsg(''); };
      return;
    }
    var b = byId('li-go');
    b.disabled = true; b.innerHTML = 'Signing in…';
    setTimeout(function () {
      b.disabled = false; b.innerHTML = 'Sign in';
      if (/^office/i.test(em.value.trim()) && pw.value === 'vision360') {   // QA 16.11: a wrong password never learns the role
        liMsg('Your role doesn&rsquo;t use the technician app. Use the Vision360 web app, or ask your admin to turn the app on for your role.<div data-tap="1" id="li-other" style="font:600 13px/1 Geist;color:#4A6FA5;margin-top:9px">Use another account</div>', 'block');
        var o = byId('li-other'); if (o) o.onclick = function () { em.value = ''; pw.value = ''; liMsg(''); em.focus(); };
        return;
      }
      if (pw.value !== 'vision360') {
        liFails++;
        if (liFails >= 5) { liLock(); return; }
        // the design: both fields marked, one line under the password
        em.classList.add('bad'); pw.classList.add('bad');
        var bad = byId('li-bad');
        bad.textContent = 'Incorrect email or password.' + (liFails >= 3 ? ' ' + (5 - liFails) + (5 - liFails === 1 ? ' attempt' : ' attempts') + ' left before a 15-minute lock.' : '');
        bad.classList.add('on');
        return;
      }
      liFails = 0;
      remember('signedIn', true);        // US-M02-2: stays signed in across days
      homeLoadingUntil = Date.now() + 900;          // M3-1: "Loading your day…"
      paintJob();
      setTimeout(function () { paintJob(); }, 950);
      go(homeScreen(), 'root');
      toast('Welcome back, Marek', 'waving_hand');
      // M11-2b: notifications are asked right after the first sign-in, not at the first launch
      if (typeof askPerm === 'function') setTimeout(function () { askPerm('notif', function () { }); }, 1400);
    }, 620);
  }
  byId('li-go').addEventListener('click', signIn);
  // Sign in stays light until both fields have something in them (the design)
  function liReady() {
    var b = byId('li-go'); if (liLockTimer && b.style.opacity) return;
    b.disabled = !(byId('li-em').value.trim() && byId('li-pw').value);
    byId('li-bad').classList.remove('on');
    byId('li-em').classList.remove('bad'); byId('li-pw').classList.remove('bad');
  }
  byId('li-em').addEventListener('input', liReady);
  byId('li-pw').addEventListener('input', liReady);
  byId('li-pw').addEventListener('keydown', function (e) { if (e.key === 'Enter') signIn(); });

  byId('fg-go').addEventListener('click', function () {
    var em = byId('fg-em');
    var ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em.value.trim());
    em.classList.toggle('bad', !ok); byId('fg-em-e').classList.toggle('on', !ok);
    if (!ok) return;
    if (!net.online) { toast('Resetting a password needs a connection', 'cloud_off'); return; }
    // M1-8: the code goes to the work email, never by SMS (SMS is Pro)
    var at = em.value.trim().split('@');
    // the design: first letter, asterisks, last letter — h***h@gmail.com
    var masked = at[0].charAt(0) + '***' + (at[0].length > 1 ? at[0].charAt(at[0].length - 1) : '') + '@' + at[1];
    var to = byId('otp-to'); if (to) to.textContent = masked;
    go('otp', 'push'); startOtpTimer(); toast('If this email has an account, we sent a code', 'mail');
  });

  var otpTimer;
  function startOtpTimer() {
    var left = 60;
    byId('otp-rs').innerHTML = 'Resend in <span id="otp-t">1:00</span>';
    clearInterval(otpTimer);
    otpTimer = setInterval(function () {
      left--;
      var t = byId('otp-t');
      if (left <= 0) { clearInterval(otpTimer); byId('otp-rs').textContent = 'Resend code'; return; }
      if (t) t.textContent = Math.floor(left / 60) + ':' + (left % 60 < 10 ? '0' : '') + (left % 60);
    }, 1000);
  }
  byId('otp-rs').addEventListener('click', function () {
    if (/Resend code/.test(this.textContent)) { otpFails = 0; byId('otp-go').disabled = !digits.every(function (x) { return x.value; }); byId('otp-e').classList.remove('on'); startOtpTimer(); toast('New code emailed', 'mail'); }
  });
  var digits = $$('.otp-d'), otpFails = 0;
  digits.forEach(function (d, i) {
    d.addEventListener('paste', function (e) {
      var v = ((e.clipboardData || window.clipboardData).getData('text') || '').replace(/\D/g, '');
      if (v.length !== 6) return;
      e.preventDefault();
      digits.forEach(function (x, k) { x.value = v[k]; });
      digits[5].focus();
    });
    d.addEventListener('input', function () {
      this.value = this.value.replace(/\D/g, '').slice(0, 1);
      if (this.value && digits[i + 1]) digits[i + 1].focus();
      byId('otp-e').classList.remove('on');
      if (otpFails < 5) byId('otp-go').disabled = !digits.every(function (x) { return x.value; });
    });
    d.addEventListener('keydown', function (e) {
      if (e.key === 'Backspace' && !this.value && digits[i - 1]) digits[i - 1].focus();
      if (e.key === 'Enter') byId('otp-go').click();
    });
  });
  byId('otp-go').addEventListener('click', function () {
    var full = digits.every(function (d) { return d.value; });
    byId('otp-e').classList.toggle('on', !full);
    if (!full) { digits.forEach(function (d) { if (!d.value) d.classList.add('bad'); }); return; }
    var code = digits.map(function (d) { return d.value; }).join('');
    if (code === '000000') {
      otpFails++;
      digits.forEach(function (d) { d.value = ''; }); digits[0].focus();
      var e = byId('otp-e');
      e.textContent = otpFails >= 5 ? 'Too many attempts — request a new code.' : 'That code is not right. Check the email and try again.';
      e.classList.add('on');
      byId('otp-go').disabled = true;   // empty again: Verify waits for six digits (the design)
      return;
    }
    otpFails = 0;
    clearInterval(otpTimer);
    go('newpass', 'push');
  });

  /* M1-8: the web's password policy — at least 8 characters, an upper, a
     lower, a number and a special character. Each rule ticks as it is met,
     and the first one missing is what the error names. */
  var PW_RULES = [
    ['len', function (v) { return v.length >= 8; }, 'At least 8 characters.'],
    ['up', function (v) { return /[A-Z]/.test(v); }, 'Add an uppercase letter.'],
    ['low', function (v) { return /[a-z]/.test(v); }, 'Add a lowercase letter.'],
    ['num', function (v) { return /\d/.test(v); }, 'Add a number.'],
    ['sym', function (v) { return /[^A-Za-z0-9]/.test(v); }, 'Add a special character.']
  ];
  function pwMissing(v) { return PW_RULES.filter(function (r) { return !r[1](v); }); }
  function strength(v) {
    var met = PW_RULES.length - pwMissing(v).length;
    return met === PW_RULES.length ? 3 : met >= 3 ? 2 : met ? 1 : 0;
  }
  function npPaint() {
    var v = byId('np-a').value, w = byId('np-b').value;
    PW_RULES.forEach(function (r) {
      var e = $('#np-rules [data-rule="' + r[0] + '"]'); if (!e) return;
      var on = r[1](v);
      e.classList.toggle('ok', on);
      $('.mi', e).textContent = on ? 'check_circle' : 'cancel';
    });
    var b = byId('np-b');
    if (!w) { byId('np-ok').style.display = 'none'; byId('np-e').classList.remove('on'); b.classList.remove('bad'); return; }
    var same = v === w;
    byId('np-ok').style.display = same ? 'block' : 'none';
    byId('np-e').textContent = 'Passwords do not match';
    byId('np-e').classList.toggle('on', !same);
    b.classList.toggle('bad', !same);
  }
  byId('np-a').addEventListener('input', npPaint);
  byId('np-b').addEventListener('input', npPaint);
  $$('.np-eye').forEach(function (eye) {
    eye.addEventListener('click', function () {
      var i = byId(eye.dataset.for), on = i.type === 'password';
      i.type = on ? 'text' : 'password'; eye.textContent = on ? 'visibility' : 'visibility_off';
    });
  });
  byId('np-go').addEventListener('click', function () {
    var a = byId('np-a'), b = byId('np-b');
    var miss = pwMissing(a.value);
    var ok = !miss.length && a.value === b.value;
    byId('np-e').classList.toggle('on', !ok);
    byId('np-e').textContent = miss.length ? miss[0][2] : (a.value !== b.value ? 'Passwords do not match' : '');
    byId('np-ok').style.display = 'none';
    a.classList.toggle('bad', !!miss.length);
    b.classList.toggle('bad', !ok && !miss.length);
    if (!ok) return;
    a.value = ''; b.value = '';
    if (recall('signedIn', false)) {           // opened from Settings while signed in
      back();
      toast('Password changed', 'lock_reset');
      return;
    }
    // FR-1.4: a successful reset signs in
    remember('signedIn', true);
    go(homeScreen(), 'root');
    toast('Password updated — you’re signed in', 'lock_reset');
  });

  /* Figma 12.12 (6458:142096): Change password is a screen of Settings —
     the old password, the new one against the web's rule, and it again.
     The design draws only the filled, valid state; the states it leaves
     out (a wrong old password, a rule not met, no match) are the same as
     on "Set new password". The demo account's password is the sign-in one. */
  function cpPaint() {
    var v = byId('cp-a').value, w = byId('cp-b').value;
    PW_RULES.forEach(function (r) {
      var e = $('#cp-rules [data-rule="' + r[0] + '"]'); if (!e) return;
      var on = r[1](v);
      e.classList.toggle('ok', on);
      $('.mi', e).textContent = on ? 'check_circle' : 'cancel';
    });
    var b = byId('cp-b');
    if (!w) { byId('cp-ok').style.display = 'none'; byId('cp-e').classList.remove('on'); b.classList.remove('bad'); return; }
    var same = v === w;
    byId('cp-ok').style.display = same ? 'block' : 'none';
    byId('cp-e').textContent = 'Passwords do not match';
    byId('cp-e').classList.toggle('on', !same);
    b.classList.toggle('bad', !same);
  }
  ACT.openChangePass = function () {
    ['cp-old', 'cp-a', 'cp-b'].forEach(function (id) { var i = byId(id); i.value = ''; i.type = 'password'; i.classList.remove('bad'); });
    $$('.cp-eye').forEach(function (e) { e.textContent = 'visibility_off'; });
    byId('cp-old-e').classList.remove('on');
    cpPaint();
    go('more-password', 'push');
  };
  (function () {
    if (!byId('cp-go')) return;
    byId('cp-a').addEventListener('input', cpPaint);
    byId('cp-b').addEventListener('input', cpPaint);
    byId('cp-old').addEventListener('input', function () { this.classList.remove('bad'); byId('cp-old-e').classList.remove('on'); });
    $$('.cp-eye').forEach(function (eye) {
      eye.addEventListener('click', function (ev) {
        ev.preventDefault();
        var i = byId(eye.dataset.for), on = i.type === 'password';
        i.type = on ? 'text' : 'password'; eye.textContent = on ? 'visibility' : 'visibility_off';
      });
    });
    byId('cp-go').addEventListener('click', function () {
      var o = byId('cp-old'), a = byId('cp-a'), b = byId('cp-b');
      var oe = byId('cp-old-e');
      if (!o.value) { oe.textContent = 'Enter your current password'; oe.classList.add('on'); o.classList.add('bad'); return; }
      var miss = pwMissing(a.value);
      var ok = !miss.length && a.value === b.value;
      byId('cp-e').classList.toggle('on', !ok);
      byId('cp-e').textContent = miss.length ? miss[0][2] : (a.value !== b.value ? 'Passwords do not match' : '');
      byId('cp-ok').style.display = 'none';
      a.classList.toggle('bad', !!miss.length);
      b.classList.toggle('bad', !ok && !miss.length);
      if (!ok) return;
      if (!net.online) { toast('Changing the password needs a connection', 'cloud_off'); return; }
      if (o.value !== 'vision360') { oe.textContent = 'That is not your current password'; oe.classList.add('on'); o.classList.add('bad'); return; }
      o.value = ''; a.value = ''; b.value = '';
      back();
      toast('Password changed', 'lock_reset');
    });
  })();

  /* Marek, Nov 5 (#16): Call dispatch was buried in Help & support. One
     tap from the header of every job screen and from Home's own heading. */
  ACT.callDispatch = function () { toast('Calling dispatch — (813) 555-0100', 'call'); };
  (function () {
    var ICON = 'font-size:22px;color:#4A6FA5;padding:6px;margin:-6px -2px -6px 0';
    function icon() {
      var c = document.createElement('span');
      c.className = 'mi'; c.textContent = 'call';
      c.dataset.tap = '1'; c.dataset.act = 'callDispatch';
      c.setAttribute('aria-label', 'Call dispatch');
      c.setAttribute('style', ICON);
      return c;
    }
    // every job screen: the header reads "Job" with the back arrow before it
    $$('.screen', phone).forEach(function (scr) {
      var hdr = scr.firstElementChild; if (!hdr) return;
      var title = $$('span', hdr).filter(function (e) { return !e.children.length && norm(e.textContent) === 'Job' && /flex:1/.test(e.getAttribute('style') || ''); })[0];
      if (!title || !byIcon(hdr, 'arrow_back').length) return;
      title.insertAdjacentElement('afterend', icon());
    });
    /* 13.11: not on Home beside Overview any more — next to the KPI tiles
       it read as part of the numbers. Dispatch is one tap from every job
       screen's header and first in Help center (Marek 10.11). */
  })();

  /* =========================================================
     Marek, 10.11: More, top to bottom — the technician's profile, Sync
     now, the items the office turned on for him in the web app, Help
     center, Legal, Settings, Log out. In Core a technician has two
     modules, My schedule and Price book. The Pro and manager modules
     (Estimates, Invoices, Team performance, Reports, Approvals) are not
     shown in the first release (13.11).
     ========================================================= */
  var demoManager = false;
  var PERMS = [
    { key: 'schedule', icon: 'calendar_today', name: 'My schedule', sub: 'Your jobs, day by day', all: true },
    { key: 'pricebook', icon: 'paid', name: 'Price book items', sub: 'Customer prices, no cost', all: true },
  ];


  var PERM_PAGES = {
    estimates: { intro: 'The estimates you made or presented. Opens the job they belong to in the web app’s order.', rows: [
      ['request_quote', '10512-E03 · Randy Johnson', 'Sent · presented on this phone · $929.00 – $1,109.00'],
      ['request_quote', '10518-E01 · Brent Kenzie', 'Approved · Option B · $5,665.00'],
      ['request_quote', '10522-E02 · Maria Gomez', 'Draft · 2 options']] },
    invoices: { intro: 'Invoices on your jobs. Payments are taken on the job itself.', rows: [
      ['receipt_long', '10512-I01 · Randy Johnson', 'Paid · $169.00 · card'],
      ['receipt_long', '10518-I01 · Brent Kenzie', 'Partially paid · $2,000.00 of $5,665.00'],
      ['receipt_long', '10520-I01 · Joseph Lane', 'Unpaid · $240.00']] },
    team: { intro: 'How the team is doing this month. Turned on for leads and managers.', rows: [
      ['person', 'Marek Stroz', '$65.2k revenue · 43% closing'],
      ['person', 'Peter Johnson', '$58.1k revenue · 39% closing'],
      ['person', 'Luis Ortega', '$49.7k revenue · 35% closing']] },
    reports: { intro: 'Reports for managers. The full set lives in the web app.', rows: [
      ['bar_chart', 'Revenue by technician', 'This month'],
      ['bar_chart', 'Closing percentage by job type', 'This quarter'],
      ['file_download', 'Timesheet export for ADP', 'Weekly']] },
    approvals: { intro: 'What waits for a manager\u2019s yes.', rows: [
      ['percent', 'Discount over 10% · 10518 · Brent Kenzie', 'Asked by Luis Ortega · 9:12 AM'],
      ['lock_open', 'Reopen request · 10498 · Joseph Lane', 'Asked by Peter Johnson · yesterday']] }
  };
  function tagHtml(tag) {
    if (!tag) return '';
    var pro = tag === 'Pro';
    return '<span style="font:600 11px/1 Geist;border-radius:5px;padding:4px 7px;margin-left:6px;' +
      (pro ? 'color:#6D28D9;background:#F0EAFB;border:1px solid #DCCDF5' : 'color:#546478;background:#F1F4F9;border:1px solid #DDE3EE') + '">' + tag + '</span>';
  }
  function paintPermBlock() {
    var box = byId('permBlock'); if (!box) return;
    box.innerHTML = PERMS.map(function (x) {
      var go = x.key === 'schedule' ? ' data-act="openSchedule"'
        : x.key === 'pricebook' ? ' data-go="est-catalog" data-mode="push" data-pbbrowse="1"'
          : ' data-act="openPerm" data-perm="' + x.key + '"';
      return '<div class="rowi"' + go + '><span class="mi fm-ic">' + x.icon + '</span><span class="t">' + x.name +
        '<small>' + x.sub + '</small></span>' + tagHtml(x.tag) + '<span class="mi ch">chevron_right</span></div>';
    }).join('');
  }
  var helpSent = recall('helpSent', []);
  ACT.helpReport = function (el) {
    var feature = el.dataset.kind === 'feature';
    var sh = sheetEl('ov-helpreport'), b = $('[data-sheetbody]', sh);
    /* Figma 12.12 (6437:140008, 6437:140365): the title with an X and a line
       under it, a clip for the screenshot, Cancel and Send side by side.
       The PM's (11.12): "Vision360" in one word, the details the text
       promises stay under the link, and Send is pale until a line is written. */
    b.className = 'fm-form';
    b.innerHTML = '<div class="fg-grip"><div></div></div>' +
      '<div class="fg-sheethead"><span class="fg-sheettitle">' + (feature ? 'Feature request' : 'Report a problem') + '</span><span class="mi fg-x" data-back data-tap="1" role="button" aria-label="Close">close</span></div>' +
      '<div class="fm-intro">' + (feature ? 'What would make your day easier? It goes to your company and to the Vision360 team.' : 'What went wrong? It goes to your company and to Vision360 support, with the details below.') + '</div>' +
      '<textarea data-hrtext class="fj-inp fj-area" rows="4" placeholder="' + (feature ? 'e.g. show the gate code on Home' : 'e.g. photos don’t upload on job 10512-J02') + '"></textarea>' +
      // M12-2: a screenshot if he wants one, and — on a problem — what the app adds by itself
      '<div data-tap="1" data-hrshot class="fm-attach"><span class="mi">attach_file</span><span>Add a screenshot</span></div>' +
      (feature ? '' : '<div class="fm-sentwith">Sent with it: Vision360 2.4.1 (2411) · Samsung Galaxy S23 · ' +
        (syncQ.length ? syncQ.length + ' waiting to sync' : 'nothing waiting to sync') + ' · last sync ' + lastSyncAt + '</div>') +
      '<div class="fm-foot"><span class="fg-textbtn2" data-back data-tap="1">Cancel</span><span class="fg-primary fg-off" data-hrgo data-tap="1">Send</span></div>';
    var shot = false;
    var hrText = $('[data-hrtext]', b), hrGo = $('[data-hrgo]', b);
    hrText.addEventListener('input', function () { hrGo.classList.toggle('fg-off', !norm(hrText.value)); });
    b.onclick = function (ev) {
      var sh0 = ev.target.closest('[data-hrshot]');
      if (sh0) {
        shot = !shot;
        sh0.innerHTML = shot ? '<span class="mif" style="color:#16A34A">image</span><span style="flex:1;color:#1A2332">Screenshot attached</span><span class="mi" style="color:#8A97A8">close</span>'
          : '<span class="mi">attach_file</span><span>Add a screenshot</span>';
        return;
      }
      if (!ev.target.closest('[data-hrgo]')) return;
      if (!norm(hrText.value)) { toast('Write a line first', 'edit'); return; }
      // M12-2: five reports in ten minutes from one phone; the sixth waits, and what he wrote stays
      var now = Date.now();
      helpSent = helpSent.filter(function (t) { return now - t < 600000; });
      if (helpSent.length >= 5) { toast('Too many reports — try again later', 'hourglass_top'); return; }
      helpSent.push(now); remember('helpSent', helpSent);
      closeOverlays(true);
      if (!net.online) { toast('Will send when online', 'cloud_off'); return; }
      toast('Sent — thank you', feature ? 'lightbulb' : 'flag');
    };
    go('ov-helpreport', 'overlay');
  };
  ACT.openPerm = function (el) {
    var x = PERMS.filter(function (q) { return q.key === el.dataset.perm; })[0], pg = PERM_PAGES[el.dataset.perm];
    var root = byId('more-perm'); if (!x || !pg || !root) return;
    $('[data-ttl]', root).textContent = x.name;
    byId('permBody').innerHTML =
      '<div style="font:400 12.5px/1.5 Geist;color:#8A97A8;margin-bottom:12px">' + pg.intro + '</div>' +
      '<div class="card" style="overflow:hidden;margin-bottom:12px">' + pg.rows.map(function (r) {
        return '<div class="rowi" data-toast="' + r[1].replace(/"/g, '') + '"><span class="mi">' + r[0] + '</span><span class="t">' + r[1] + '<small>' + r[2] + '</small></span><span class="mi ch">chevron_right</span></div>';
      }).join('') + '</div>' +
      '<div style="display:flex;align-items:flex-start;gap:9px;background:#F5F7FA;border:1px solid #DDE3EE;border-radius:11px;padding:12px 13px">' +
      '<span class="mi" style="font-size:18px;color:#4A6FA5;margin-top:1px">admin_panel_settings</span><div style="font:400 12.5px/1.45 Geist;color:#546478">' +
      (x.all ? 'Every technician sees this' : x.mgr ? 'Managers see this' : 'You see this because the office turned on \u201c' + x.name + '\u201d for you in the web app') + (x.tag === 'Pro' ? ' \u00b7 Pro version' : '') + '.</div></div>';
    go('more-perm', 'push');
  };
  /* My schedule is not a screen of its own (Solomiia, 10.11): the day's
     jobs are on Home, so the row takes him there */
  /* Marek 10.11 (63–65 min): My schedule is a calendar, as in Workiz —
     pick a day; today has the jobs dispatched to him, earlier days what he
     did (read-only, the same cards History opens), later days what is
     already dispatched. */
  var schedSel = null;
  var SCHED_AHEAD = [
    [1, 'Maria Lopez', '9:00 AM', 'Maintenance', '10531-J02', 'Seasonal tune-up', '2210 W Swann Ave, Tampa, FL 33606', '10:30 AM'],
    [1, 'Daniel Ruiz', '1:30 PM', 'Demand Service', '10533-J01', 'No heat upstairs', '8131 N Armenia Ave, Tampa, FL 33604', '3:00 PM'],
    [2, 'Karen Webb', '10:00 AM', 'Estimate', '10536-J01', 'Replace 15-year-old system', '1502 E Fletcher Ave, Tampa, FL 33612', '11:30 AM'],
    [7, 'Tom Alvarez', '8:00 AM', 'Install', '10529-J03', 'Heat pump install, day 1', '6019 Gunn Hwy, Tampa, FL 33625', '4:00 PM'],
    [22, 'Linda Park', '7:30 AM', 'Maintenance', '10540-J01', 'Spring maintenance plan visit', '3310 W Bay to Bay Blvd, Tampa, FL 33629', '9:00 AM']
  ];
  /* earlier visits beyond the History demo cards: completed, read-only */
  var SCHED_PAST = [
    [-9, 'Gary Mills', '8:00 AM', 'Demand Service', '10498-J04', 'Thermostat blank', '4719 N Habana Ave, Tampa, FL 33614', '9:15 AM'],
    [-33, 'Sofia Reyes', '1:00 PM', 'Maintenance', '10467-J02', 'Fall tune-up', '905 S Dale Mabry Hwy, Tampa, FL 33609', '2:30 PM'],
    [-41, 'Mark Chen', '9:30 AM', 'Estimate', '10455-J01', 'Second opinion on a new system', '12020 N 56th St, Tampa, FL 33617', '11:00 AM']
  ];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function dayStart(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function sameDay(a, b) { return dayStart(a).getTime() === dayStart(b).getTime(); }
  function schedItems(day) {
    var today = dayStart(new Date()), d = dayStart(day), out = [];
    var diff = Math.round((d - today) / 86400000);
    if (diff === 0) openJobs().forEach(function (i) {
      var j = JOBS[i];
      var running = state.onsite && runIdx === i;
      out.push({ kind: 'open', idx: i, name: j.name, time: j.when.replace(/^Today, /, ''), type: j.type, no: jobNo(j), brief: j.brief, addr: j.addr,
        status: running ? 'In progress' : j.paused ? 'Paused' : state.enroute && jobIdx === i ? 'En route' : 'Dispatched' });
    });
    // done visits are the history's own cards
    $$('#history [data-act="histDetails"]').forEach(function (l) {
      var w = new Date(l.dataset.when);
      // a customer whose job is still open today is not also done today
      var openNow = diff === 0 && out.some(function (o) { return o.kind === 'open' && o.name === l.dataset.job; });
      var hj = JOBS.filter(function (x) { return x.name === l.dataset.job; })[0];
      /* QA 16.11 (R-003.4): a done visit had no job number and "Completed"
         where the time goes — both come from the visit itself */
      var no = '', tm = '';
      if (l.dataset.doneidx !== undefined && JOBS[+l.dataset.doneidx]) {
        var dj = JOBS[+l.dataset.doneidx]; no = jobNo(dj); tm = String(dj.when || '').replace(/^Today, /, '');
      } else if (hj) {
        var hr = custHist(hj).filter(function (r) { return r[1] === l.dataset.when; })[0];
        if (hr) no = hj.cust + '-J' + String(hr[0]).padStart(2, '0');
        tm = ({ 'Randy Johnson': '9:00 AM', 'Brent Kenzie': '1:30 PM', 'Joseph Lane': '10:00 AM' })[l.dataset.job] || '';
      }
      if (!isNaN(w) && sameDay(w, d) && !openNow) out.push({ kind: 'done', el: l, name: l.dataset.job, time: tm || 'Completed', type: l.dataset.type, brief: l.dataset.brief,
        addr: hj ? hj.addr : '', no: no, status: 'Completed' });
    });
    SCHED_PAST.forEach(function (a) {
      if (a[0] === diff) out.push({ kind: 'past', name: a[1], time: a[2], end: a[7], type: a[3], no: a[4], brief: a[5], addr: a[6], status: 'Completed' });
    });
    SCHED_AHEAD.forEach(function (a) {
      if (a[0] === diff) out.push({ kind: 'ahead', name: a[1], time: a[2], end: a[7], type: a[3], no: a[4], brief: a[5], addr: a[6], status: 'Dispatched' });
    });
    function mins(t) {
      var m = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(t || ''); if (!m) return -1;
      return (+m[1] % 12 + (/pm/i.test(m[3]) ? 12 : 0)) * 60 + +m[2];
    }
    out.sort(function (a, b) { return mins(a.time) - mins(b.time); });
    return out;
  }
  function paintSchedule() {
    if (!schedSel) schedSel = dayStart(new Date());
    var strip = byId('schedWeekStrip'), list = byId('schedList'); if (!strip || !list) return;
    var mon = dayStart(schedSel); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
    var today = dayStart(new Date());
    byId('schedMonth').textContent = MONTHS[schedSel.getMonth()] + ' ' + schedSel.getFullYear();
    var html = '';
    for (var k = 0; k < 7; k++) {
      var d = new Date(mon); d.setDate(mon.getDate() + k);
      var on = sameDay(d, schedSel), isToday = sameDay(d, today), has = schedItems(d).length > 0;
      // Figma 12.12: the picked day is a pale outlined box; today keeps its own mark (blue, bold)
      html += '<div data-tap="1" data-act="schedPick" data-day="' + d.getTime() + '" class="fm-wd' + (on ? ' on' : '') + (isToday ? ' today' : '') + '">' +
        '<span>' + DOW[d.getDay()] + '</span><b>' + d.getDate() + '</b><i' + (has ? ' class="has"' : '') + '></i></div>';
    }
    strip.innerHTML = html;
    var diff = Math.round((schedSel - today) / 86400000);
    byId('schedDay').textContent = (diff === 0 ? 'Today · ' : diff === 1 ? 'Tomorrow · ' : diff === -1 ? 'Yesterday · ' : '') +
      DOW[schedSel.getDay()] + ', ' + MONTHS[schedSel.getMonth()].slice(0, 3) + ' ' + schedSel.getDate();
    var items = schedItems(schedSel);
    /* Figma 12.12 (6383:122724): the day's jobs are the Timeline's cards */
    list.innerHTML = items.length ? items.map(function (it, n) {
      var act = it.kind === 'open' ? ' data-act="openNextJob" data-idx="' + it.idx + '"'
        : it.kind === 'done' ? ' data-act="schedDone" data-n="' + n + '"'
          : it.kind === 'past' ? ' data-toast="Completed · read-only · older jobs open from History"'
          : ' data-toast="Dispatched to you · it opens on the day"';
      return schedCardHtml(it, act);
    }).join('')
      : '<div class="fm-nojobs">No jobs on this day</div>';
    schedCache = items;
  }
  var schedCache = [];
  /* Marek 10.11 (63 min), Workiz: "the previous timeline… and then there is
     a daily schedule". Timeline is one list, past and coming, grouped by
     month, each day with its date on the left and today marked; it opens
     on today. Day is the week strip with a date picked. Both are the same
     jobs History lists (65 min: "the history in the list version or in the
     schedule version"). */
  var schedView = recall('schedView', 'timeline');
  var TL_STATUS = { 'Completed': '#16A34A', 'Dispatched': '#4A6FA5', 'En route': '#7C5CC4', 'In progress': '#D97706', 'Paused': '#8A97A8' };
  /* Figma 12.12 (6383:112026): one card for both views — "Job 10512-J12 | 8:00 AM",
     the problem in bold with the type as a tag, the customer and the address.
     The design marks a completed job with a small icon only; the status
     stays a word (PM, 11.12), as a tag at the right. */
  var SCHED_TAG = { 'Completed': 'ok', 'Dispatched': 'blue', 'En route': 'violet', 'In progress': 'amber', 'Paused': '' };
  function schedCardHtml(it, act) {
    var when = it.time && it.time !== 'Completed' ? it.time : '';
    return '<div class="fm-job' + (it.status === 'Completed' ? ' done' : '') + '" data-tap="1"' + act + '>' +
      '<div class="fm-job1"><span>' + (it.no ? 'Job ' + it.no : 'Job') + '</span>' +
      (when ? '<i></i><span class="mi">schedule</span><span>' + when + '</span>' : '') +
      '<span class="fm-tag ' + (SCHED_TAG[it.status] || '') + '">' + it.status + '</span></div>' +
      '<div class="fm-job2"><b>' + it.brief + '</b><span class="fm-tag blue">' + it.type + '</span></div>' +
      '<div class="fm-job3"><span>' + it.name + '</span>' + (it.addr ? '<i></i><span>' + it.addr + '</span>' : '') + '</div></div>';
  }
  var tlCache = [];
  function paintTimeline() {
    var box = byId('schedTimeline'); if (!box) return;
    var today = dayStart(new Date()), html = '', lastMonth = -1, n = 0;
    tlCache = [];
    for (var off = -60; off <= 30; off++) {
      var d = new Date(today); d.setDate(today.getDate() + off);
      var items = schedItems(d);
      // every day of the weeks around today is listed, empty or not (the design); further out, only days with jobs
      if (!items.length && (off < -7 || off > 14)) continue;
      if (d.getMonth() !== lastMonth) {
        lastMonth = d.getMonth();
        html += '<div class="fm-month" style="margin-top:' + (html ? '14px' : '0') + '">' +
          MONTHS[d.getMonth()].slice(0, 3).toUpperCase() + (d.getFullYear() !== today.getFullYear() ? ' ' + d.getFullYear() : '') +
          '<span></span></div>';
      }
      var isToday = off === 0;
      html += '<div' + (isToday ? ' id="tlToday"' : '') + ' class="fm-tlday' + (isToday ? ' today' : '') + '">' +
        '<div class="fm-tldate"><span>' + DOW[d.getDay()] + '</span><b>' + d.getDate() + '</b></div>' +
        '<div style="flex:1;min-width:0">';
      if (!items.length) html += '<div class="fm-nojobs">No jobs on this day</div>';
      items.forEach(function (it) {
        var act = it.kind === 'open' ? ' data-act="openNextJob" data-idx="' + it.idx + '"'
          : it.kind === 'done' ? ' data-act="tlDone" data-n="' + n + '"'
            : it.kind === 'past' ? ' data-toast="Completed · read-only · older jobs open from History"'
              : ' data-toast="Dispatched to you · it opens on the day"';
        tlCache[n++] = it;
        html += schedCardHtml(it, act);
      });
      html += '</div></div>';
    }
    box.innerHTML = html;
  }
  function paintSchedView() {
    var tl = schedView === 'timeline';
    $$('#schedSeg [data-view]').forEach(function (b) { b.classList.toggle('on', b.dataset.view === schedView); });
    toggleDisplay(byId('schedDayHead'), !tl);
    toggleDisplay(byId('schedDayBody'), !tl);
    toggleDisplay(byId('schedTimeline'), tl);
    if (tl) paintTimeline(); else paintSchedule();
  }
  function scrollToToday() {
    var t = byId('tlToday'), sc = byId('schedScroll');
    if (t && sc) sc.scrollTop = Math.max(0, t.offsetTop - sc.offsetTop - 10);
  }
  ACT.schedView = function (el) {
    schedView = el.dataset.view; remember('schedView', schedView);
    paintSchedView();
    if (schedView === 'timeline') scrollToToday(); else byId('schedScroll').scrollTop = 0;
  };
  ACT.tlDone = function (el) { var it = tlCache[+el.dataset.n]; if (it && it.el) ACT.histDetails(it.el); };
  ACT.openSchedule = function () {
    schedSel = dayStart(new Date()); paintSchedule(); paintSchedView(); go('more-schedule', 'push');
    if (schedView === 'timeline') setTimeout(scrollToToday, 30);
  };
  ACT.schedPick = function (el) { schedSel = new Date(+el.dataset.day); paintSchedule(); };
  ACT.schedWeek = function (el) { var d = new Date(schedSel); d.setDate(d.getDate() + 7 * (+el.dataset.step)); schedSel = d; paintSchedule(); };
  ACT.schedToday = function () { schedSel = dayStart(new Date()); paintSchedule(); if (schedView === 'timeline') scrollToToday(); };
  ACT.schedDone = function (el) { var it = schedCache[+el.dataset.n]; if (it && it.el) ACT.histDetails(it.el); };
  paintPermBlock();

  /* Settings, Marek 10.11: Photo upload, Wi-Fi only for large downloads,
     Storage, Appearance */
  /* Marek 10.11: photo size drives the company's storage, so the company
     sets it in the web app for the role, not each technician on his phone */
  var photoSize = 'Balanced';
  ACT.photoSize = function () { toast('Set by your company in the web app \u00b7 Balanced: good quality, quick upload', 'lock'); };
  var wifiOnly = recall('wifiOnly', false);
  /* Marek, 10.11: the language is the company's; Wi-Fi only stays the
     technician's own switch, saved on the phone */
  ACT.toggleWifiOnly = function () {
    wifiOnly = !wifiOnly; remember('wifiOnly', wifiOnly);
    paintSettingsNotes();
    toast(wifiOnly ? 'Large downloads wait for Wi-Fi — photos to the office still go on any connection' : 'Downloads use any connection', 'wifi');
  };
  ACT.remLocked = function () { toast('The company decides this reminder in the web app — not confirmed yet (W-02)', 'lock'); };
  ACT.wifiLocked = function () { toast('Set by your company in the web app · large downloads use any connection', 'lock'); };
  ACT.locLocked = function () { toast('Set by your company in the web app · Start checks you are at the address', 'lock'); };
  ACT.langLocked = function () {
    toast('Set by your company in the web app \u00b7 English', 'lock');
  };
  var storageCleared = recall('storageCleared', false);
  ACT.clearStorage = function () {
    var waiting = typeof waitingTotal === 'function' ? waitingTotal() : 0;
    confirmSheet({
      title: 'Clear storage?',
      text: 'Removes the jobs and photos the office already has. ' + (waiting ? waiting + (waiting === 1 ? ' item' : ' items') + ' not sent yet stay on this phone.' : 'Nothing is waiting to be sent.'),
      ok: 'Clear storage', danger: true, alt: null,
      onOk: function () { storageCleared = true; remember('storageCleared', true); paintSettingsNotes(); toast('Storage cleared · 231 MB freed', 'delete_sweep'); }
    });
  };
  var theme = recall('theme', 'System');      // M12-4: as the phone, out of the box
  var darkMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function applyTheme() {
    var dark = theme === 'Dark' || (theme === 'System' && !!(darkMq && darkMq.matches));
    phone.dataset.dark = dark ? '1' : '';
  }
  // "Same as the phone": the phone turns dark at 8 PM, the app follows when you come back to it
  if (darkMq && darkMq.addEventListener) darkMq.addEventListener('change', function () { applyTheme(); });
  applyTheme();
  function paintSettingsNotes() {
    var pn = byId('photoNote'); if (pn) pn.textContent = 'Balanced \u00b7 set by your company';
    var wn = byId('wifiNote'), ws = byId('wifiSw');
    if (wn) wn.textContent = (wifiOnly ? 'On' : 'Off') + ' · set by your company';
    if (ws) { ws.style.background = wifiOnly ? '#4A6FA5' : '#DDE3EE'; ws.firstElementChild.style.left = wifiOnly ? '24px' : '3px'; }
    var used = storageCleared ? '17 MB' : '248 MB';
    var waiting = typeof waitingTotal === 'function' ? waitingTotal() : 0;
    var sn = byId('storageNote'); if (sn) sn.textContent = used + ' used';
    var su = byId('stUsed'); if (su) su.textContent = used;
    var sj = byId('stJobs'); if (sj) sj.textContent = storageCleared ? '3' : '18';
    var sp = byId('stPhotos'); if (sp) sp.textContent = storageCleared ? '6' : '126';
    var sw = byId('stWaiting'); if (sw) sw.textContent = waiting ? waiting + (waiting === 1 ? ' item' : ' items') : 'Nothing';
    var tn = byId('themeNote'); if (tn) tn.textContent = theme === 'System' ? 'Same as the phone' : theme;
    $$('#more-appearance [data-theme]').forEach(function (r) {
      var on = r.dataset.theme === theme, ic = $('[data-themeic]', r);
      r.dataset.act = 'pickTheme';
      ic.className = on ? 'mif' : 'mi'; ic.style.color = on ? '#4A6FA5' : '#A9B4C2';
      ic.textContent = on ? 'radio_button_checked' : 'radio_button_unchecked';
    });
  }
  ACT.pickTheme = function (el) {
    theme = el.dataset.theme; remember('theme', theme);
    paintSettingsNotes();
    applyTheme();
    toast(theme === 'Dark' ? 'Dark theme' : theme === 'System' ? 'Same as the phone · ' + (phone.dataset.dark ? 'dark now' : 'light now') : 'Light theme', theme === 'Light' ? 'light_mode' : 'dark_mode');
  };
  paintSettingsNotes();
  (function () {
    var plain = go;
    go = function (id, mode) { plain(id, mode); if (id === 'more-storage' || id === 'more-settings') paintSettingsNotes(); };
    window.__proto && (window.__proto.go = go);
  })();

  /* Marek, Nov 5: Delete account is Google Play's requirement, and the
     account is the company's — the technician asks, the manager or the
     owner removes it. One request; the screen then says it is pending. */
  (function () {
    var note = byId('delReqNote'), txt = byId('delReqText'), btn = byId('delReqBtn');
    if (!note || !btn) return;
    function paint() {
      var at = recall('delReqAt', '');
      note.style.display = at ? 'flex' : 'none';
      toggleDisplay(btn, !at);
      if (at) txt.textContent = 'Deletion requested · ' + at + ' — your manager or the company owner confirms it';
    }
    ACT.requestDeletion = function () {
      confirmSheet({
        title: 'Request account deletion?',
        text: 'An email goes to your manager and the company owner. Jobs, invoices and payments you recorded stay with AND Services.',
        ok: 'Send the request', danger: true, alt: null,
        onOk: function () {
          remember('delReqAt', stamp());
          paint();
          toast('Request sent to your manager', 'mark_email_read');
        }
      });
    };
    paint();
  })();

  /* Nov 5: signing out with something still waiting to sync asks first.
     The waiting items stay on the phone either way and go up on the
     next sign-in; the question is so he does not lose track of them. */
  /* M1-11 (epic 12.11): sign-out never leaves work behind. Empty queue —
     a confirm. Online with a queue — it sends first and signs out by
     itself when the queue is empty. Offline with a queue — refused;
     there is no "Sign out anyway". */
  var soTimer = null;
  function soCounts() {
    var a = syncQ.length, ph = upPending + (typeof dpWaiting === 'function' ? dpWaiting() : 0);
    return { a: a, ph: ph, text: (a ? a + (a === 1 ? ' change' : ' changes') : '') + (a && ph ? ' and ' : '') + (ph ? ph + (ph === 1 ? ' photo' : ' photos') : '') };
  }
  /* Figma 12.12 (7078:15810, 7078:16261, 7078:16004): the three sheets with
     an icon square on top, centred. What stays the PM's (M1-11): the texts
     speak of "changes" and name the counts, the confirm says the phone's
     copies go, Log out is red, the refusal keeps "See what is waiting",
     and the progress sheet can be left with Cancel. Its bar and rows count
     what really went — the design's 65% over 8 of 10 does not add up. */
  function soProgress(tot) {
    var left = soCounts();
    var rows = [['sync_alt', 'Changes', tot.a, left.a], ['image', 'Photos', tot.ph, left.ph]].filter(function (r) { return r[2] > 0; });
    var all = tot.a + tot.ph, sent = 0;
    // the queue empties at the end of a send; while it runs, the strip's own count ("Sending 2 of 5") moves the bar
    var live = net.syncing ? (net.sent || 0) : 0;
    rows.forEach(function (r) {
      var part = Math.min(live, r[2]); live -= part;
      r[4] = Math.max(part, Math.max(0, Math.min(r[2], r[2] - r[3]))); sent += r[4];
    });
    var pct = all ? Math.round(sent / all * 100) : 100;
    return '<div class="fm-prog"><div><i style="width:' + pct + '%"></i></div><span>' + pct + '%</span></div>' +
      rows.map(function (r) { return '<div class="fm-progrow"><span class="mi">' + r[0] + '</span><span>' + r[1] + '</span><b>' + r[4] + '/' + r[2] + '</b></div>'; }).join('');
  }
  byId('logout').addEventListener('click', function () {
    var n = typeof waitingTotal === 'function' ? waitingTotal() : 0;
    if (!n) {
      confirmSheet({ title: 'Log out', text: 'Everything is sent. Logging out removes the jobs and photos kept on this phone; they stay in Vision360.',
        icon: 'logout', fm: true, row: true, ok: 'Log out', danger: true, onOk: function () { ACT.logout(); } });
      return;
    }
    var c = soCounts();
    if (!net.online) {
      confirmSheet({ title: 'Unable to log out', text: c.text.charAt(0).toUpperCase() + c.text.slice(1) + (n === 1 ? ' is' : ' are') + ' not sent yet. Connect to the internet to send ' + (n === 1 ? 'it' : 'them') + ', then sign out.',
        icon: 'wifi_off', iconTone: 'bad', fm: true, cancel: null,
        ok: 'OK', primary: true, alt: 'See what is waiting', altText: true, onAlt: function () { go('sync', 'push'); } });
      return;
    }
    var tot = { a: c.a, ph: c.ph };
    confirmSheet({ title: 'Sending data', text: 'Sending ' + c.text + ' before signing out. You are signed out as soon as everything is sent.',
      icon: 'sync', fm: true, ok: null, extra: soProgress(tot),
      onCancel: function () { clearInterval(soTimer); } });
    goOnline();
    clearInterval(soTimer);
    soTimer = setInterval(function () {
      var left = waitingTotal();
      var ex = $('[data-cfextra]', confirmEl);
      if (ex) ex.innerHTML = soProgress(tot);
      if (!net.online) { clearInterval(soTimer); closeOverlays(true); toast('Lost the connection — still signed in, nothing lost', 'cloud_off'); return; }
      if (!left) { clearInterval(soTimer); closeOverlays(true); ACT.logout(); }
    }, 400);
  });

  /* chat compose */
  function send() {
    var i = byId('msg'), v = i.value.trim(); if (!v) return;
    var th = byId('thread');
    var b = document.createElement('div');
    b.setAttribute('style', 'max-width:76%;align-self:flex-end;background:#4A6FA5;border-radius:14px 14px 4px 14px;padding:11px 13px');
    b.innerHTML = '<div style="font:400 14.5px/1.45 Geist;color:#fff"></div>' +
      '<div style="font:400 11px/1 Geist;color:#C9D8EE;margin-top:7px">Now · Sent</div>';
    b.firstChild.textContent = v;
    th.appendChild(b); i.value = ''; th.scrollTop = th.scrollHeight;
  }
  byId('msgSend').addEventListener('click', send);
  byId('msg').addEventListener('keydown', function (e) { if (e.key === 'Enter') send(); });

  /* =========================================================
     Screen index + flows
     ========================================================= */
  var SECT = {
    auth: 'Sign in', home: 'Home & dashboard', job: 'Job', estimate: 'Estimate — build',
    'estimate-states': 'Estimate — states', finance: 'Finance & payment',
    'finance-2': 'Invoice & extras', history: 'Jobs history', 'rc-system': 'Report Card — sections',
    'home-2': 'Period pickers', 'notes-media': 'Notes & media', app: 'App shell'
  };
  var MY = [
    { id: 'splash', title: 'Splash', section: 'auth', desc: 'Boot screen' },
    { id: 'login', title: 'Sign in', section: 'auth', desc: 'Email and password' },
    { id: 'forgot', title: 'Reset password', section: 'auth', desc: 'Request a code' },
    { id: 'otp', title: 'Enter code', section: 'auth', desc: '6-digit SMS code' },
    { id: 'newpass', title: 'New password', section: 'auth', desc: 'With strength meter' },
    { id: 'chat', title: 'Messages', section: 'app', desc: 'Pro · conversations, 3 unread' },
    { id: 'chat-thread', title: 'Chat thread', section: 'app', desc: 'Dispatch — live compose' },
    { id: 'timesheet', title: 'Timesheet', section: 'app', desc: 'Clocked-in timer, week' },
    { id: 'more', title: 'More', section: 'app', desc: 'Profile, sync, log out' }
  ];
  function buildIndex() {
    var all = MY.concat(META.map(function (m) {
      return { id: m.id, title: m.title, section: m.section, desc: m.desc };
    }));
    var groups = {};
    all.forEach(function (s) { (groups[s.section] = groups[s.section] || []).push(s); });
    var order = ['auth', 'home', 'job', 'estimate', 'estimate-states', 'finance', 'finance-2',
      'rc-system', 'history', 'home-2', 'notes-media', 'app'];
    var html = '', n = 0;
    // screens the flow no longer passes through, and words it no longer uses
    var GONE = { 'est-review': 1, 'est-ready': 1, closeout: 1, 'pay-card': 1, 'pay-cash': 1, 'pay-check': 1, 'pay-apps': 1,
      'add-empty': 1, 'add-items': 1, 'ov-pay-method': 1, chat: 1, 'chat-thread': 1 };
    var WORDS = [[/6 options/g, '4 options'], [/slider/gi, 'revised price'], [/private notes/gi, 'internal notes'],
      [/Private/g, 'Internal'], [/Technician['\u2019]s/g, 'Field'], [/Detailed/g, 'Job'], [/Send to review/g, 'Present to customer'], [/manager review/gi, 'presentation']];
    order.forEach(function (k) {
      if (!groups[k]) return;
      var kept = groups[k].filter(function (s) { return !GONE[s.id]; });
      if (!kept.length) return;
      html += '<div class="grp">' + (SECT[k] || k) + '</div>';
      kept.forEach(function (s) {
        WORDS.forEach(function (p) { s.title = String(s.title || '').replace(p[0], p[1]); s.desc = String(s.desc || '').replace(p[0], p[1]); });
        n++;
        html += '<div class="it" data-jump="' + s.id + '"><span class="n">' + n + '</span>' +
          '<span class="tx">' + s.title + (s.desc ? '<small>' + s.desc + '</small>' : '') + '</span></div>';
      });
    });
    byId('sheetBody').innerHTML = html;
  }
  buildIndex();
  byId('indexBtn').addEventListener('click', function () {
    byId('sheet').classList.add('on');
    var c = curPage();
    $$('#sheetBody .it').forEach(function (e) { e.classList.toggle('cur', e.dataset.jump === c); });
  });
  byId('sheetBody').addEventListener('click', function (ev) {
    var it = ev.target.closest('[data-jump]'); if (!it) return;
    byId('sheet').classList.remove('on');
    var id = it.dataset.jump;
    if (isOv(id)) {
      var base = { 'ov-job-actions': 'job-general', 'ov-option-menu': 'est-draft', 'ov-pay-method': 'fin-empty', 'ov-inv-share': 'inv-sent', 'ov-period': 'home', 'ov-period-month': 'home', 'ov-note-detailed': 'job-general', 'ov-note-tech': 'job-general', 'ov-note-private': 'job-general', 'ov-media-source': 'home-active' }[id] || 'home';
      go(base, 'root'); setTimeout(function () { go(id); }, 60);
    } else go(id, 'root');
  });

  /* dev mode: the screen index is hidden until you ask for it —
     press "/" on a keyboard, or triple-tap the status bar on a phone. */
  function devToggle(open) {
    document.body.classList.toggle('dev', open === undefined ? undefined : open);
    if (document.body.classList.contains('dev')) byId('indexBtn').click();
    else byId('sheet').classList.remove('on');
  }
  var taps = [];
  $('.statusbar').addEventListener('click', function () {
    var now = Date.now();
    taps = taps.filter(function (t) { return now - t < 700; });
    taps.push(now);
    if (taps.length >= 3) { taps = []; devToggle(); }
  });

  /* keyboard */
  document.addEventListener('keydown', function (e) {
    if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.key === 'ArrowLeft' || e.key === 'Backspace') { e.preventDefault(); back(); }
    if (e.key === 'Escape') byId('sheet').classList.remove('on');
    if (e.key === '/') { e.preventDefault(); devToggle(); }
  });

  /* clock */
  function tick() {
    var d = new Date();
    var h = d.getHours() % 12 || 12;
    byId('clock').textContent = h + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  tick(); setInterval(tick, 15000);


  /* ---------- boot ---------- */
  /* Marek, Oct 12: chat is not in the MVP; the notes are the web app's
     job notes, field notes and internal notes. */
  /* Marek, Oct 12: the history view should put the follow-ups that can
     turn into revenue first — the ones due today on top. */
  function paintFollowUps() {
    var root = byId('history'); if (!root) return;
    var list = $('.sc', root); if (!list) return;
    var card = $('[data-followups]', list);
    /* Marek, Nov 5: "just the history, no follow-up feature" — follow-ups are Pro */
    if (card) card.parentNode.removeChild(card);
    return;
    if (!card) {
      card = document.createElement('div');
      card.dataset.followups = '1';
      card.setAttribute('style', 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:13px 14px;margin-bottom:11px');
      list.insertBefore(card, list.firstChild);
    }
    var rows = [];
    if (recall('declined', false) && followUpDays >= 0) {
      var j = JOBS[jobIdx] || {};
      rows.push({ who: j.name || '', what: 'Estimate declined · thinking about it', due: followUpDays === 0 ? 'Today' : followDate(followUpDays), today: followUpDays === 0 });
    }
    rows.push({ who: 'Lisa Tran', what: 'Option C $1,109 · "call me after the 20th"', due: 'Oct 21', today: false });
    rows.push({ who: 'Dale Whitaker', what: 'Estimate sent Oct 9 · no answer yet', due: 'Today', today: true });
    rows.sort(function (a, b) { return (b.today ? 1 : 0) - (a.today ? 1 : 0); });
    card.innerHTML = '<div style="display:flex;align-items:center;gap:9px;margin-bottom:6px"><span class="mi" style="font-size:20px;color:#D97706">event_repeat</span>' +
      '<span style="flex:1;font:600 16px/1 Geist">Follow-ups</span><span style="font:600 12px/1 Geist;color:#D97706;background:#FEF3E2;border-radius:5px;padding:5px 8px">' + rows.length + '</span></div>';
    rows.forEach(function (r) {
      var d = document.createElement('div');
      d.dataset.tap = '1'; d.dataset.act = 'histDetails'; d.dataset.job = r.who;
      d.setAttribute('style', 'display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid #EDF0F5');
      d.innerHTML = '<div style="flex:1;min-width:0"><div style="font:600 14.5px/1.2 Geist"></div><div style="font:400 12.5px/1.35 Geist;color:#546478;margin-top:3px"></div></div>' +
        '<span style="font:600 12px/1 Geist;border-radius:5px;padding:5px 8px;white-space:nowrap;' + (r.today ? 'color:#fff;background:#D97706' : 'color:#546478;background:#EDF0F5') + '"></span>';
      d.children[0].children[0].textContent = r.who;
      d.children[0].children[1].textContent = r.what;
      d.children[1].textContent = r.due;
      card.appendChild(d);
    });
  }
  function mvpTrim() {
    /* M5-3 (#50): the job's form tab is "Forms" — the web's name, since
       a job holds more than one form */
    $$('[data-act="jobRC"]').forEach(function (t) { if (norm(t.textContent) === 'Report Card') t.textContent = 'Forms'; });
    // M5-12 (#68): the household section flags nothing — no "4 need attention" under its title
    $$('#rc-section div').forEach(function (d) { if (!d.children.length && /^Items 1–7 · \d+ need attention$/.test(norm(d.textContent))) d.textContent = 'Items 1–7'; });
    /* M5-12 (#72): field 54 has no photo slot; P15 Air Handler, P16
       Electrical Panel, P17 Front of House are a "Photos" block after 48 */
    // the sections now open inside the card page, so the fields are found by what they say
    var RCQ = '#rc-overview, #rc-tech, #rc-customer, #rc-refrigerant';
    $$('span', document).filter(function (e) { return e.closest(RCQ) && !e.children.length && norm(e.textContent) === 'P15' && /Tech signature/.test(e.parentElement.textContent); })
      .forEach(function (e) { e.remove(); });
    (function () {
      if ($('[data-rcphotos]')) return;
      var f48 = $$('div', document).filter(function (d) { return d.closest(RCQ) && /^48\s*Sequence of operation tested/.test(norm(d.textContent)); })[0]; if (!f48) return;
      var blk = document.createElement('div'); blk.dataset.rcphotos = '1';
      blk.setAttribute('style', f48.getAttribute('style') || 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:14px');
      blk.style.display = 'block';
      blk.innerHTML = '<div style="font:600 15px/1.3 Geist;margin-bottom:8px">Photos</div>' + [['P15', 'Air Handler'], ['P16', 'Electrical Panel'], ['P17', 'Front of House']].map(function (p) {
        return '<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid #EDF0F5"><span style="font:600 11px/1 Geist;color:#4A6FA5;background:#EBF0F8;border-radius:4px;padding:4px 6px">' + p[0] + '</span>' +
          '<span style="flex:1;font:500 14.5px/1.3 Geist">' + p[1] + '</span><span class="mi" data-tap="1" data-go="ov-media-source" style="font-size:20px;color:#4A6FA5">photo_camera</span></div>';
      }).join('');
      f48.parentElement.insertBefore(blk, f48.nextSibling);
      /* QA 16.11 (R-010.1, p.1095–1098): P15–P17 were added after the slots
         were wired, so their photos went in unlabelled — they bind like the rest */
      $$('[data-go="ov-media-source"]', blk).forEach(function (cam) {
        var r = cam.parentElement, chip = r.children[0], name = r.children[1];
        var binding = { slot: norm(chip.textContent), item: 'Photos · ' + norm(name.textContent), chip: chip, cam: cam };
        if (filledSlots[binding.slot]) markSlotFilled(binding);
        cam.addEventListener('click', function () { pendingSlot = binding; }, true);
      });
    })();
    /* M5-7 (#71): the waiver names the company from its settings; the
       customer signs with "Signer name"; no "I have read and agree" box
       and no separate "Save waiver" */
    (function () {
      var h49 = $$('span', document).filter(function (e) { return e.closest(RCQ) && norm(e.textContent) === 'Safety concerns acknowledgement'; })[0];
      var rc = h49 ? h49.closest('.screen') : byId('rc-customer'); if (!rc) return;
      $$('div', rc).forEach(function (d) {
        if (!d.children.length && /AND Services is not responsible/.test(d.textContent)) d.textContent = d.textContent.replace(/AND Services/g, COMPANY_NAME);
      });
      var agree = $$('span', rc).filter(function (e) { return norm(e.textContent) === 'I have read and agree to the above'; })[0];
      if (agree && agree.parentElement) agree.parentElement.remove();
      $$('div', document).filter(function (e) { return e.closest(RCQ) && !e.children.length && norm(e.textContent) === 'Save waiver'; })
        .forEach(function (sv) { var f = sv.parentElement; (f && norm(f.textContent) === 'Save waiver' ? f : sv).style.display = 'none'; });
      var head = $$('span', rc).filter(function (e) { return norm(e.textContent) === 'Customer Waiver'; })[0];
      var blk = head && head.parentElement && head.parentElement.parentElement;
      if (blk && !$('[data-wsigner]', blk)) {
        var lab = document.createElement('label');
        lab.setAttribute('style', 'display:block;margin:10px 0');
        lab.innerHTML = '<span style="display:block;font:500 12.5px/1 Geist;color:#546478;margin-bottom:6px">Signer name</span><input data-wsigner class="inp" style="width:100%;height:44px;padding:0 12px;border:1px solid #DDE3EE;border-radius:9px;font:400 15px/1 Geist">';
        blk.insertBefore(lab, head.parentElement.nextSibling);
      }
      var inp = $('[data-wsigner]', rc); if (inp && !inp.value) inp.value = (JOBS[jobIdx] || {}).name || '';
    })();
    /* M5-7 (#73): the technician's signature is his own — the signed-in
       user, not to be changed */
    (function () {
      var rt = byId('rc-overview'); if (!rt || $('[data-techsigner]')) return;
      var by = $$('div', rt).filter(function (d) { return !d.children.length && /^Marek Stroz · /.test(norm(d.textContent)); })[0];
      if (!by) return;
      var n = document.createElement('div'); n.dataset.techsigner = '1';
      n.setAttribute('style', 'font:400 12px/1.4 Geist;color:#8A97A8;margin-top:4px');
      n.textContent = 'Signed as the signed-in technician — it cannot be signed for someone else.';
      by.parentElement.insertBefore(n, by.nextSibling);
    })();
    /* M7-6b (#86): SMS is Pro — the invoice is emailed or printed */
    $$('#ov-inv-share .mi, #inv-paid .mi').forEach(function (ic) {
      if (norm(ic.textContent) !== 'sms') return;
      var row = ic.closest('[data-act="invSms"]') || ic.parentElement;
      if (row) row.style.display = 'none';
    });
    /* M5-3 (#69): the rating buttons are named as the legend names them —
       "Needs Attention", "Needs Immediate Action" — for TalkBack too */
    $$('[id^="rc-"] div, [id^="rc-"] span').forEach(function (e) {
      if (e.children.length) return;
      var t = norm(e.textContent);
      if (t === 'Attention') { e.setAttribute('aria-label', 'Needs Attention'); e.title = 'Needs Attention'; }
      if (t === 'Immediate') { e.setAttribute('aria-label', 'Needs Immediate Action'); e.title = 'Needs Immediate Action'; }
    });
    /* Marek, Oct 21: follow-ups are Pro ("if we're designing MVP, let's
       design MVP"), so History opens on the jobs, not on a callback list. */
    var fuCard = $('#history [data-followups]'); if (fuCard) fuCard.remove();
    /* Marek, Oct 21: inventory, truck stock and equipment are not in the
       MVP — the job menu's Equipment and Assets go with the More rows. */
    $$('#ov-job-actions .mi').forEach(function (ic) {
      var row = ic.parentElement;
      if (row && /^(hvac|inventory_2)$/.test(norm(ic.textContent)) && /Equipment|Assets/.test(row.textContent)) row.style.display = 'none';
    });
    // chat is Pro: nothing to be notified about
    $$('#more-notifications span').forEach(function (s) {
      if (norm(s.textContent) === 'New chat message' && s.parentElement) s.parentElement.style.display = 'none';
    });
    paintLocation();
    /* the address is the service address, as the web app calls it */
    ['job-general', 'cust-jobs', 'home', 'home-active'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); var n;
      while ((n = walker.nextNode())) if (/Work address/.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace('Work address', 'Service address');
    });
    /* warranty is written on the option now, not printed on every catalog item */
    ['est-catalog', 'add-catalog', 'est-preview', 'est-option', 'est-new-option', 'est-draft', 'est-customer'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      $$('div,span', root).forEach(function (e) {
        if (!e.children.length && /^Warranty: \d+ years?$/.test(norm(e.textContent))) e.remove();
      });
    });
    /* chat is Pro: dispatch is called, not messaged */
    var msg = $('#more-help [data-go="chat-thread"]'); if (msg) msg.style.display = 'none';
    /* Marek, Oct 12: weekly timesheet submission is out of the MVP */
    $$('button').forEach(function (b) { if (/Submit week/.test(b.textContent)) b.style.display = 'none'; });
    /* R-007.5: the box on the customer's screen is the customer's own
       special notes. The warranty is the technician's, written on the
       option — so the box keeps the name the board gave it. */
    var chatTab = $('#tabbar [data-tab="chat"]');
    if (chatTab) chatTab.style.display = 'none';
    var ROOTS = ['home', 'home-active', 'job-general', 'job-notes', 'ov-note-detailed', 'ov-note-tech', 'ov-note-private', 'cust-jobs'];
    var MAP = [[/Detailed description/g, 'Job notes'], [/Technician['\u2019]s Notes/g, 'Field notes'], [/Private Notes/g, 'Internal notes'],
      [/\bDetailed\b/g, 'Job'], [/Technician['\u2019]s/g, 'Field'], [/\bPrivate\b/g, 'Internal']];
    ROOTS.forEach(function (id) {
      var root = byId(id); if (!root) return;
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      var n;
      while ((n = walker.nextNode())) {
        var v = n.nodeValue; if (!/Detailed|Technician|Private/.test(v)) continue;
        MAP.forEach(function (p) { v = v.replace(p[0], p[1]); });
        n.nodeValue = v;
      }
    });
    /* R-007.2 / W-13: SMS is Pro — "not in the web, not in the mobile".
       Documents go by email or print. */
    ['ov-option-menu', 'inv-paid', 'ov-inv-share'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      byIcon(root, 'sms').forEach(function (ic) { if (ic.parentElement) ic.parentElement.style.display = 'none'; });
    });
    /* OD-15: who the invoice is made out to is the office's to change, and a
       paid invoice changes for nobody */
    $$('#inv-paid [data-go="inv-details"]').forEach(function (e) { e.style.display = 'none'; });
    // the old card form's camera read the card; no card is read by this app
    byIcon(byId('pay-card') || document.createElement('div'), 'photo_camera').forEach(function (e) { e.style.display = 'none'; });
    /* R-006.1: the catalog's tabs are the company's categories, synced from
       the web app's settings — the strip says where they come from */
    (function () {
      var root = byId('est-catalog'); if (!root) return;
      var first = sel(root, CATALOG_CATEGORIES[0])[0];
      var strip = first && first.parentElement; if (!strip) return;
      var note = document.createElement('div');
      note.dataset.catnote = '1';
      note.setAttribute('style', 'padding:0 16px 10px;margin-top:-4px;background:#fff;font:400 12px/1.35 Geist;color:#8A97A8;flex:none');
      note.textContent = 'Item types as in the web app’s Items';
      strip.insertAdjacentElement('afterend', note);
    })();
    // OD-4: the custom item row is there for the roles that may create items
    ['est-catalog', 'add-catalog'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      $$('span', root).forEach(function (e) {
        if (e.children.length || norm(e.textContent) !== 'Add custom item') return;
        var hint = document.createElement('span');
        hint.setAttribute('style', 'display:block;font:400 12px/1.35 Geist;color:#8A97A8;margin-top:4px');
        hint.textContent = 'Only roles allowed to create items see this';
        e.appendChild(hint);
      });
    });
  }
  // M3-10: each event's Push toggle, on by default
  (function () {
    var root = byId('more-notifications'); if (!root) return;
    var prefs = recall('notifPush', {});
    function paint(row) {
      var on = prefs[row.dataset.notif] !== false, sw = $('[data-notifsw]', row), knob = sw && sw.firstElementChild;
      if (!sw) return;
      sw.style.background = on ? '#4A6FA5' : '#DDE3EE';
      knob.style.right = on ? '3px' : ''; knob.style.left = on ? '' : '3px';
    }
    $$('[data-notif]', root).forEach(paint);
    root.addEventListener('click', function (ev) {
      var row = ev.target.closest('[data-notif]'); if (!row) return;
      prefs[row.dataset.notif] = prefs[row.dataset.notif] === false;
      remember('notifPush', prefs);
      paint(row);
    });
  })();

  /* =========================================================
     M3-11 — pushes, as the phone shows them: a banner over the top of the
     screen; a tap opens the job it names, or Home when that job is gone.
     The demo menu at the foot of More plays the office: a new job
     dispatched, then that job cancelled. And it switches the connection
     off and on, for showing offline work on a call.
     ========================================================= */
  var pushEl = document.createElement('div');
  pushEl.setAttribute('style', 'position:absolute;left:10px;right:10px;top:8px;z-index:60;display:flex;gap:11px;align-items:flex-start;' +
    'background:rgba(255,255,255,.97);border:1px solid #DDE3EE;border-radius:16px;padding:12px 13px;box-shadow:0 10px 30px rgba(26,35,50,.22);' +
    'transform:translateY(-140%);transition:transform .32s ease;cursor:pointer');
  pushEl.innerHTML = '<div style="width:34px;height:34px;border-radius:8px;background:#1C2B3A;color:#fff;font:700 12px/34px Geist;text-align:center;flex:none">V3</div>' +
    '<div style="flex:1;min-width:0"><div style="display:flex;justify-content:space-between;font:500 11.5px/1 Geist;color:#8A97A8"><span>VISION 360</span><span>now</span></div>' +
    '<div data-pushtitle style="font:600 14px/1.35 Geist;color:#1A2332;margin-top:5px"></div></div>';
  phone.appendChild(pushEl);
  var pushTap = null, pushHide = null;
  function showPush(text, onTap) {
    $('[data-pushtitle]', pushEl).textContent = text;
    pushTap = onTap;
    pushEl.style.transform = 'translateY(0)';
    clearTimeout(pushHide);
    pushHide = setTimeout(function () { pushEl.style.transform = 'translateY(-140%)'; }, 6000);
  }
  pushEl.addEventListener('click', function () {
    pushEl.style.transform = 'translateY(-140%)';
    if (pushTap) pushTap();
  });
  function jobIndexOf(j) { for (var i = 0; i < JOBS.length; i++) if (JOBS[i] === j) return i; return -1; }
  function demoGuard() {
    if (!recall('signedIn', false)) { toast('Sign in first', 'info'); return false; }
    if (!net.online) { toast('Pushes need a connection — go back online first', 'cloud_off'); return false; }
    return true;
  }
  ACT.demoPushDispatch = function () {
    if (!demoGuard()) return;
    var j = DEMO_DISPATCH;
    if (jobIndexOf(j) < 0) { JOBS.push(j); remember('demoDispatched', true); }
    j.cancelled = false;
    saveJobs(); paintJob();
    go(homeScreen(), 'root');
    setTimeout(function () {
      showPush('New job dispatched: ' + jobNo(j) + ' · ' + j.when, function () {
        var at = jobIndexOf(j); if (at < 0 || j.cancelled) { go(homeScreen(), 'root'); return; }
        if (!state.onsite) jobIdx = at;
        loadJob(); paintJob(); paintEnroute(); paintStartButtons();
        go('job-general', 'push');
      });
    }, 900);
  };
  ACT.demoPushCancel = function () {
    if (!demoGuard()) return;
    // the dispatched demo job if it is on Home, otherwise the last open job not being worked
    var open = openJobs().filter(function (i) { return i !== runIdx; });
    var at = jobIndexOf(DEMO_DISPATCH);
    if (open.indexOf(at) < 0) at = open[open.length - 1];
    var j = JOBS[at];
    if (!j) { toast('No job to cancel', 'info'); return; }
    j.cancelled = true;
    if (jobIdx === at) { var left = openJobs(); jobIdx = left.length ? left[0] : JOBS.length; loadJob(); }
    saveJobs(); paintJob(); paintEnroute();
    go(homeScreen(), 'root');
    setTimeout(function () {
      showPush(jobNo(j) + ' was cancelled by the office', function () { go(homeScreen(), 'root'); });
    }, 900);
  };
  /* M2-7 (Marek 10.11) / M2-4: the office cancelled a job while the
     technician, with no signal, kept working on it. When the queue goes up
     nothing he did is lost: the photos, the note, the money and his times go
     on the job with a mark for the office, and only "Completed" is not
     applied. Home says so in "Changes from the office"; the job leaves Home
     once he has read it (OK). The office decides: Mark as completed or Keep
     cancelled. */
  var officeChg = recall('officeChg', null);
  function paintOfficeChg() {
    var home = byId('home'); if (!home) return;
    var sc = $('.sc', home); if (!sc) return;
    var b = byId('officeChgBar');
    if (!b) {
      b = document.createElement('div'); b.id = 'officeChgBar';
      b.setAttribute('style', 'background:#fff;border:1.5px solid #C8D5E8;border-radius:12px;padding:13px 14px;margin-bottom:16px');
      sc.insertBefore(b, sc.firstElementChild);
    }
    toggleDisplay(b, !!officeChg);
    if (!officeChg) return;
    var j = JOBS[officeChg.idx] || {};
    b.innerHTML = '<div style="display:flex;align-items:center;gap:8px;font:600 15px/1.2 Geist;margin-bottom:8px"><span class="mi" style="font-size:20px;color:#4A6FA5">sync_alt</span>Changes from the office</div>' +
      '<div style="display:flex;gap:9px;font:400 13.5px/1.45 Geist;color:#1A2332"><span class="mi" style="font-size:18px;color:#DC2626;margin-top:1px">event_busy</span><div><b style="font-weight:600">' + jobNo(j) + ' · ' + (j.name || '') + '</b> was cancelled at ' + officeChg.at +
      '. What you did there is saved on the job for the office: ' + officeChg.saved + '. Completing it was not applied — the office decides.</div></div>' +
      '<div data-tap="1" data-act="officeChgOk" style="height:44px;display:flex;align-items:center;justify-content:center;margin-top:12px;border-radius:10px;background:#EBF0F8;color:#4A6FA5;font:600 15px/1 Geist">OK</div>';
  }
  ACT.officeChgOk = function () {
    if (!officeChg) return;
    var j = JOBS[officeChg.idx];
    if (j) { j.cancelled = true; if (jobIdx === officeChg.idx) { var left = openJobs(); jobIdx = left.length ? left[0] : JOBS.length; loadJob(); } saveJobs(); }
    officeChg = null; remember('officeChg', null);
    paintOfficeChg(); paintJob(); paintEnroute();
    toast('Read · the job is off your Home', 'check');
  };
  ACT.demoFieldCancel = function () {
    if (officeChg) { toast('Read the changes on Home first', 'info'); go(homeScreen(), 'root'); return; }
    var open = openJobs().filter(function (i) { return i !== runIdx; });
    var at = open.indexOf(jobIdx) > -1 ? jobIdx : open[0];
    if (at === undefined) { toast('No job to cancel', 'info'); return; }
    officeChg = { idx: at, at: '8:20 AM', saved: '4 photos, a field note, $250.00 cash and your start and finish times' };
    remember('officeChg', officeChg);
    jobIdx = at; loadJob();
    paintOfficeChg(); paintJob(); paintEnroute();
    go('home', 'root');
    toast('Back online · the queue went up — the office had cancelled this job', 'cloud_done');
  };
  setTimeout(paintOfficeChg, 0);
  ACT.demoNet = function () {
    if (net.online) { window.dispatchEvent(new Event('offline')); }
    else { window.dispatchEvent(new Event('online')); }
    paintDemoNet();
  };
  function paintDemoNet() {
    var e = byId('demoNetNote'); if (e) e.textContent = net.online ? 'Demo: go offline (M2-2)' : 'Demo: back online (M2-2)';
  }
  setTimeout(paintDemoNet, 0);

  /* M4-3 (#39): the Home card's note chips are the Notes tab's own counts
     in its order — "Job 2 · Field 2 · Internal 1" — not the board's
     "Job (1) · Internal (5) · Field". */
  function paintNoteChips() {
    if (!jobCard || typeof notes === 'undefined' || !notes) return;
    var label = $$('span', jobCard).filter(function (e) { return norm(e.textContent) === 'Notes'; })[0];
    var box = label && label.parentElement; if (!box) return;
    var chips = $$(':scope > span', box).filter(function (e) { return e !== label && /^(Job|Field|Internal|Detailed|Technician|Private)/.test(norm(e.textContent)); });
    var KIND = { Job: 'detailed', Detailed: 'detailed', Field: 'tech', Technician: 'tech', Internal: 'private', Private: 'private' };
    var NAME = { detailed: 'Job', tech: 'Field', private: 'Internal' };
    var byKind = {};
    chips.forEach(function (c) { var k = KIND[norm(c.textContent).split(/[\s(']/)[0]]; if (k) byKind[k] = c; });
    ['detailed', 'tech', 'private'].forEach(function (k) {
      var c = byKind[k]; if (!c) return;
      c.textContent = NAME[k] + ' ' + ((notes[k] || []).length);
      box.appendChild(c);                     // the tab's order: Job · Field · Internal
    });
  }
  setTimeout(paintNoteChips, 0);

  /* =========================================================
     M4-6 (#44) — the batch type step: right after "Use camera" or
     "Choose from gallery", one choice — Before · After · Other — for every
     photo of the batch. Cancel adds nothing. One photo's type is changed
     later on its own page.
     ========================================================= */
  var batchEl = document.createElement('div');
  batchEl.className = 'overlay'; batchEl.id = 'ov-batchtype';
  batchEl.innerHTML = '<div style="position:absolute;inset:0;background:rgba(28,43,58,.40)" data-back></div>' +
    '<div style="position:absolute;left:0;right:0;bottom:0;background:#fff;border-radius:22px 22px 0 0;padding:10px 16px 18px;box-shadow:0 -8px 30px rgba(26,35,50,.22)">' +
    '<div style="display:flex;justify-content:center;padding:0 0 10px"><div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div></div>' +
    '<div data-bttitle style="font:600 18px/1.25 Geist"></div>' +
    '<div data-btsub style="font:400 13.5px/1.45 Geist;color:#546478;margin:5px 0 14px"></div>' +
    '<div data-btlist></div>' +
    '<div data-back data-tap="1" style="height:44px;display:flex;align-items:center;justify-content:center;font:500 14.5px/1 Geist;color:#546478;margin-top:6px">Cancel</div></div>';
  ovLayer.appendChild(batchEl);
  INFO['ov-batchtype'] = { id: 'ov-batchtype', title: 'Photo type', section: 'app', tabs: false, overlay: true };
  var batchCb = null;
  ['Before', 'After', 'Other'].forEach(function (t) {
    var r = document.createElement('div');
    r.dataset.tap = '1'; r.dataset.bt = t;
    r.setAttribute('style', 'display:flex;align-items:center;gap:12px;height:54px;padding:0 14px;margin-bottom:8px;' +
      'border:1px solid #DDE3EE;border-radius:12px;font:600 15.5px/1 Geist');
    r.innerHTML = '<span class="mi" style="font-size:21px;color:#4A6FA5">' +
      ({ Before: 'history', After: 'task_alt', Other: 'photo_library' })[t] + '</span><span></span>';
    r.children[1].textContent = t;
    $('[data-btlist]', batchEl).appendChild(r);
  });
  batchEl.addEventListener('click', function (ev) {
    var r = ev.target.closest('[data-bt]');
    if (r) {
      ev.stopPropagation();
      photoType = r.dataset.bt; remember('photoType', photoType);
      var cb = batchCb; batchCb = null;
      closeOverlays(true);
      if (cb) cb.ok();
      return;
    }
    if (ev.target.closest('[data-back]') && batchCb) {
      var c = batchCb; batchCb = null;
      setTimeout(function () { c.cancel(); }, 0);
    }
  }, true);
  var typedByBlock = false;     // set by a Media block's +
  function batchTypeStep(from, ok, cancel) {
    // call 11.11: the step is gone. The block's + gave the type; anything
    // added elsewhere is Other until he changes it on the photo
    if (!typedByBlock) { photoType = 'Other'; remember('photoType', photoType); }
    typedByBlock = false;
    paintPhotoType();
    ok();
    return;
    var n = Math.max(1, mediaBatch);
    $('[data-bttitle]', batchEl).textContent = 'What are these photos?';
    $('[data-btsub]', batchEl).textContent = from === 'camera'
      ? 'One type for every shot you take now. You can change one photo later.'
      : n + ' ' + plural(n) + ' selected · one type for all of them. You can change one photo later.';
    batchCb = { ok: ok, cancel: cancel };
    go('ov-batchtype', 'overlay');
  }

  /* =========================================================
     M4-11 / M4-11b (#48, #61): Files. A file opens in the phone's viewer;
     "Choose file to upload" adds the technician's own file, which he may
     delete (asked first) while the job is open; an office file offers no
     delete.
     ========================================================= */
  (function () {
    var root = byId('files'); if (!root) return;
    var sc = $('.sc', root); if (!sc) return;
    var upRow = $('[data-fileup]', root);          // Figma 12.12: "Upload file" is the sheet's bottom button
    var count = $$('span span', root).filter(function (e) { return /^\d+$/.test(norm(e.textContent)); })[0];
    var office = $$(':scope > div', sc).filter(function (e) { return e !== upRow; });
    var mine = recall('myFiles', []);
    function open(name) {
      if (!net.online) { toast('Needs a connection — ' + name + ' is not on this phone yet', 'cloud_off'); return; }
      toast('Opens ' + name + ' in the phone’s viewer', 'open_in_new');
    }
    office.forEach(function (r) {
      r.dataset.tap = '1'; r.dataset.fileopen = '1';
      r.addEventListener('click', function () { open(norm((r.children[1] && r.children[1].children[0] || r).textContent)); });
    });
    function paint() {
      $$('[data-myfile]', sc).forEach(function (e) { e.remove(); });
      mine.forEach(function (f, i) {
        var r = office[0] ? office[0].cloneNode(true) : document.createElement('div');
        r.dataset.myfile = String(i); r.dataset.tap = '1'; r.dataset.fileopen = '1';
        var txt = r.children[1];
        if (txt) { txt.children[0].textContent = f.name; txt.children[1].textContent = f.size + ' • ' + f.date + ' • by Marek Stroz'; }
        var ic = r.lastElementChild;
        // Figma 12.12: his own file carries the "⋮" (it asks before deleting); the office's, a download
        if (ic && ic.classList.contains('mi')) { ic.textContent = 'more_vert'; ic.dataset.fdel = '1'; ic.style.color = '#1A2332'; toggleDisplay(ic, !viewPast); }
        var mi0 = r.children[0] && $('.mi', r.children[0]); if (mi0) { mi0.textContent = 'picture_as_pdf'; r.children[0].style.color = '#DC2626'; }
        sc.insertBefore(r, office[0] || null);
      });
      if (count) count.textContent = String(office.length + mine.length);
      // a completed job's files are read: no upload
      if (upRow) toggleDisplay(upRow, !viewPast);
    }
    sc.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-myfile]'); if (!r) return;
      ev.stopPropagation();
      var f = mine[+r.dataset.myfile];
      if (ev.target.closest('[data-fdel]')) {
        confirmSheet({ title: 'Delete this file?', text: f.name + ' is removed from the job in the app and on the web.',
          ok: 'Delete', danger: true, alt: null,
          onOk: function () { mine.splice(+r.dataset.myfile, 1); remember('myFiles', mine); paint(); queued('File', 'File deleted'); toast(f.name + ' deleted', 'delete_outline'); } });
        return;
      }
      open(f.name);
    }, true);
    if (upRow) {
      upRow.dataset.tap = '1';
      upRow.addEventListener('click', function (ev) {
        ev.stopPropagation();
        mine.unshift({ name: 'Permit_5010_Cortez.pdf', size: '3.2 MB', date: stamp().split(',').slice(0, 2).join(',') });
        remember('myFiles', mine);
        paint();
        queued('File', 'File Permit_5010_Cortez.pdf');
        toast(net.online ? 'Permit_5010_Cortez.pdf uploaded' : 'Permit_5010_Cortez.pdf waiting — uploads when you’re back', 'upload_file');
      }, true);
    }
    paint();
    // the screen's rows follow whether the job is open or read-only
    new MutationObserver(function () { if (root.classList.contains('on')) paint(); }).observe(root, { attributes: true, attributeFilter: ['class'] });
  })();

  /* M8-1 (#52, #75): the "Before you complete" sheet — the hints, each
     with Go to, then Complete anyway or Back. Nothing is greyed or blocked. */
  /* M7-2 / M7-3: the preview before an invoice is made — every job line,
     the ones on an earlier invoice marked "On …" and not ticked */
  /* M6-14 / M7-3b (D1, D2, PM 05.11): the estimate is signed again while
     the earlier option is on an invoice.
     - no payment on that invoice: Update invoice (same number, new lines)
       or Keep invoice as it is;
     - paid or partly paid: it never changes — Add the difference puts the
       extra on the job for a new invoice; below the paid amount the office
       settles it. */
  function resignedOnInvoice(j, was, pick, total) {
    var no = typeof was.invoiced === 'string' ? was.invoiced : invNo();
    var current = no === invNo() && state.inv !== 'none';
    var unpaid = current && state.inv !== 'paid' && invPaidSoFar <= 0 && !invFinancing;
    function newEstItems(mark) {
      return (OPTION_ITEMS[pick] || []).map(function (it) {
        var c = {}; for (var k in it) c[k] = it[k];
        c.from = 'estimate'; if (mark) c.inv = mark;
        return c;
      });
    }
    function soldNow(inv) { return { option: pick, total: total, list: optionList(pick) || total, discount: optionDiscount(pick), invoiced: inv }; }
    function update() {
      var before = invFrozen ? invFrozen.total : was.total;
      j.items = (j.items || []).filter(function (it) { return it.from !== 'estimate'; }).concat(newEstItems(no));
      j.sold = soldNow(no);
      var keep = invFrozen ? invFrozen.rows.filter(function (r) { return !r.est; }) : [];
      var est = [{ name: pick + ' — approved estimate', price: j.sold.list, est: true }];
      if (j.sold.discount) est.push({ name: 'Discount', price: -j.sold.discount, disc: true, est: true });
      var rows = est.concat(keep);
      invFrozen = { no: no, rows: rows, total: Math.round(rows.reduce(function (a, r) { return a + r.price; }, 0) * 100) / 100 };
      remember('invFrozen', invFrozen);
      saveJobs(); renderJobItems(); paintPayScreens();
      queued('Invoice', no + ' updated after ' + (j.estNo || 'the estimate') + ' was signed again');
      toast(no + ' updated: ' + fmt(before) + ' → ' + fmt(invFrozen.total) + ' · email the updated invoice', 'receipt_long');
    }
    function difference() {
      var diff = Math.round((total - was.total) * 100) / 100;
      if (diff < -0.004) {
        j.estBelow = { option: pick, total: total, invoiced: was.total };
        saveJobs();
        toast(pick + ' is ' + fmt(-diff) + ' less than what ' + no + ' already bills — the office settles the difference', 'info');
        return;
      }
      // per item: what the new option has above what is already invoiced
      var had = {};
      (j.items || []).filter(function (it) { return it.from === 'estimate' || it.diff; }).forEach(function (it) { if (it.price > 0) had[it.name] = (had[it.name] || 0) + (it.qty || 1); });
      var add = [];
      (OPTION_ITEMS[pick] || []).forEach(function (it) {
        var more = (it.qty || 1) - (had[it.name] || 0);
        if (more > 0) { var c = {}; for (var k in it) c[k] = it[k]; c.qty = more; c.from = 'site'; c.diff = true; add.push(c); }
      });
      var sum = add.reduce(function (a, it) { return a + lineGross(it); }, 0);
      var rest = Math.round((diff - sum) * 100) / 100;
      if (Math.abs(rest) > 0.004) add.push({ name: 'Price difference', price: rest, qty: 1, from: 'site', diff: true, type: 'admin' });
      var what = add.map(function (it) { return (it.qty > 1 ? it.qty + ' × ' : '') + it.name; }).join(', ');
      confirmSheet({
        title: no + ' is paid and stays as it is',
        text: 'Add the difference to this job for a new invoice? ' + what + ' · +' + fmt(diff),
        ok: 'Add the difference', alt: 'Keep the job as it is',
        onOk: function () {
          j.items = (j.items || []).concat(add);
          j.sold = soldNow(was.invoiced);
          saveJobs(); renderJobItems(); paintPayScreens();
          queued('Job', 'Difference added from ' + (j.estNo || 'the estimate'));
          toast('Not invoiced · ' + add.length + (add.length === 1 ? ' item' : ' items') + ' · ' + fmt(diff) + ' — ready for a new invoice', 'note_add');
        },
        onAlt: function () { j.estMismatch = { option: pick, total: total }; saveJobs(); toast('Job kept as it is — its items differ from the approved ' + pick + ' (' + fmt(total) + ')', 'info'); }
      });
    }
    if (unpaid) {
      confirmSheet({
        title: 'Invoice ' + no + ' is not paid yet',
        text: 'Update it to ' + pick + '? ' + fmt(was.total) + ' → ' + fmt(total),
        ok: 'Update invoice', alt: 'Keep invoice as it is',
        onOk: update, onAlt: function () { setTimeout(difference, 0); }
      });
    } else difference();
  }
  function invPreview(j) {
    var el = sheetEl('ov-invprev'), b = $('[data-sheetbody]', el);
    var rows = invoiceRows(j), tot = Math.round(rows.reduce(function (a, r) { return a + r.price; }, 0) * 100) / 100;
    var onInv = (j.items || []).filter(function (it) { return it.inv; });
    if (j.sold && j.sold.invoiced) onInv = [{ name: j.sold.option + ' — approved estimate', inv: j.sold.invoiced, est: 1 }].concat(onInv.filter(function (it) { return it.from !== 'estimate'; }));
    /* Figma 12.12 ("invoice preview"): the title and the X over a divider,
       the line about who is billed, the lines and the Total in one card,
       Cancel and Create invoice side by side. The tick before each line
       stays (PM, review 11.12 item 13). */
    b.classList.add('fe-sheet');
    b.innerHTML = '<div class="fg-grip"><div></div></div>' +
      '<div class="fg-sheethead"><span class="fg-sheettitle">Invoice preview</span><span class="mi fg-x" data-back data-tap="1" role="button" aria-label="Close">close</span></div>' +
      '<div class="fm-intro">Bill to ' + (j.name || 'the customer') + ' · the lines go on the invoice as they are and cannot be changed after.</div>' +
      '<div class="fe-card fe-items fe-prevcard"><div data-iplines style="max-height:38vh;overflow:auto"></div>' +
      '<div class="fe-linetotal"><span>Total</span><span>' + (net.online ? '' : '≈ ') + fmt(tot) + '</span></div></div>' +
      '<div class="fm-foot"><div class="fg-textbtn2" data-back data-tap="1">Cancel</div>' +
      '<div class="fg-primary" data-tap="1" data-ipgo>Create invoice</div></div>';
    var lines = $('[data-iplines]', b);
    rows.forEach(function (r) { lines.appendChild(feRowLine(r, '<span class="mif fe-tick">check_box</span>')); });
    onInv.forEach(function (it) {
      var d = feLine((it.qty > 1 ? it.qty + ' × ' : '') + it.name, 'On ' + (typeof it.inv === 'string' ? it.inv : invNo()), '<span class="mi fe-tick">check_box_outline_blank</span>');
      d.classList.add('off');
      lines.appendChild(d);
    });
    if (tot < 0) $('[data-ipgo]', b).classList.add('fg-off');
    b.onclick = function (ev) {
      if (!ev.target.closest('[data-ipgo]')) return;
      if (tot < 0) { toast('An invoice cannot be below $0.00', 'block'); return; }
      closeOverlays(true);
      ACT.createInvoice();
    };
    go('ov-invprev', 'overlay');
  }
  function sheetEl(id) {
    var el = byId(id);
    if (el) return el;
    el = document.createElement('div');
    el.className = 'overlay'; el.id = id;
    el.innerHTML = '<div style="position:absolute;inset:0;background:rgba(28,43,58,.40)" data-back></div>' +
      '<div data-sheetbody style="position:absolute;left:0;right:0;bottom:0;background:#fff;border-radius:22px 22px 0 0;padding:10px 16px 18px;box-shadow:0 -8px 30px rgba(26,35,50,.22)"></div>';
    ovLayer.appendChild(el);
    INFO[id] = { id: id, title: id, section: 'app', tabs: false, overlay: true };
    return el;
  }
  /* M10-9: the company's announcements, from the settings sync. Shown within
     their dates (the company's days, offline too); two lines, the newest
     start on top, "+N" for the rest, and a tap opens them all. A link in
     the text is plain text — it does not open. None active → no line. */
  var ANNS = [
    { text: 'Holiday party, Jan 3rd, 5:00 PM, Wesley Chapel', from: 'Nov 21', to: 'Jan 3', at: 21 },
    { text: 'Office closed Friday Nov 27', from: 'Nov 20', to: 'Nov 27', at: 20 },
    { text: 'Open enrolment for the health plan, Dec 1st — details at hr.andservices.com/benefits', from: 'Nov 18', to: 'Dec 1', at: 18 }
  ];
  function paintAnnouncements() {
    var root = byId('home'); if (!root) return;
    // Figma 12.12: a light card inside the page margins, the two newest as one
    // flowing text (two lines at most), a round "+N" for the rest, no close
    var bar = byId('annBar');
    if (!bar) return;
    var txt = $('[data-anntxt]', bar), more = $('[data-annmore]', bar); if (!txt || !more) return;
    var list = ANNS.slice().sort(function (a, b) { return b.at - a.at; });
    toggleDisplay(bar, list.length > 0);
    txt.textContent = list.slice(0, 2).map(function (a) { return a.text; }).join('. ');
    more.textContent = '+' + (list.length - 2);        // counts what the line does not show
    more.style.display = list.length > 2 ? '' : 'none';
  }
  ACT.openAnnouncements = function () {
    var el = sheetEl('ov-anns'), b = $('[data-sheetbody]', el);
    var list = ANNS.slice().sort(function (a, c) { return c.at - a.at; });
    // Figma 12.12 ("announcements"): title + X, a divider, plain rows
    b.style.background = '#F5F7FA'; b.style.padding = '10px 16px 22px';
    b.innerHTML = '<div style="display:flex;justify-content:center"><div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div></div>' +
      '<div class="fg-sheethead"><div class="fg-sheettitle">Announcements</div><span class="mi fg-x" data-back data-tap="1">close</span></div>' +
      list.map(function (a, i) {
        return '<div style="padding:12px 0;' + (i ? 'border-top:1px solid #DDE3EE' : '') + '">' +
          '<div data-anntext style="font:400 15px/1.45 Geist;color:#1A2332;word-break:break-word"></div>' +
          '<div style="font:400 12.5px/1.3 Geist;color:#546478;margin-top:4px">' + a.from + ' – ' + a.to + '</div></div>';
      }).join('');
    // as text — a link in it is not a link
    $$('[data-anntext]', b).forEach(function (e, i) { e.textContent = list[i].text; });
    go('ov-anns', 'overlay');
  };
  setTimeout(paintAnnouncements, 0);
  /* M11-2b: each permission is asked when it is first needed, with our own
     screen first saying why, then the phone's own prompt. Notifications
     after the first sign-in; location at the first Start; the camera at
     the first photo. Each refusal has its own way on: no location → Start
     is blocked with Open settings; no camera → "Camera access is off" with
     Open settings, and the gallery still works; no notifications → jobs
     still arrive with every sync. */
  var perms = recall('perms', {});
  var PERM_ASK = {
    /* Figma 12.12 (frames "notifications", "location"): centred sheet, the
       choice is made on our own sheet. Notification wording is the 11.12
       review's, not the frame's ("Turn on notifications", "head out",
       "Allow" / "Not now", the More → Settings line, the dispatched push). */
    notif: { icon: 'notifications', title: 'Turn on notifications', why: 'Get notified when a job is dispatched to you, when it’s time to head out, and when a customer approves an estimate.', sys: 'Allow Vision360 to send you notifications?',
      go: 'Allow', skip: 'Not now', later: 'You can turn them on later in More → Settings → Notifications.',
      push: ['New job dispatched', '10512-J02 · Today 8:00 AM'] },
    loc: { icon: 'location_on', title: 'Share your location', why: 'See job distance and confirm you’re on-site when you tap Start. No background tracking.', sys: 'Allow Vision360 to access this device’s location?', allow: 'While using the app',
      go: 'Allow while using app', skip: 'Don’t allow', refuse: true },
    cam: { icon: 'photo_camera', title: 'Camera', why: 'To take job photos and videos. They go on the job — not in your phone’s gallery.', sys: 'Allow Vision360 to take pictures and record video?', allow: 'While using the app',
      go: 'Continue', skip: 'Not now' }
  };
  function askPerm(key, then) {
    if (perms[key]) { then(perms[key] === 'yes'); return; }
    var a = PERM_ASK[key], el = sheetEl('ov-perm-ask'), b = $('[data-sheetbody]', el);
    b.style.background = '#F5F7FA'; b.style.textAlign = 'center';
    b.innerHTML = '<div style="display:flex;justify-content:center;padding:0 0 12px"><div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div></div>' +
      '<div class="fg-picon"><span class="mi">' + a.icon + '</span></div>' +
      '<div style="font:600 20px/1.25 Geist;letter-spacing:-.01em">' + a.title + '</div>' +
      '<div style="font:400 15px/1.5 Geist;color:#3D4A5C;margin:6px 8px 0;text-wrap:pretty">' + a.why + '</div>' +
      (a.push ? '<div class="fg-push"><div class="fg-push-c"><div style="display:flex;align-items:center;gap:8px"><span class="fg-push-ic"><span class="mi">visibility</span></span><span style="font:500 13.5px/1 Geist;color:#3D4A5C">Vision360</span></div>' +
        '<div style="font:600 14.5px/1.3 Geist;margin-top:8px">' + a.push[0] + '</div><div style="font:400 12.5px/1.4 Geist;color:#546478;margin-top:2px">' + a.push[1] + '</div></div><div class="fg-push-u"></div></div>' : '') +
      (a.later ? '<div style="font:400 12.5px/1.45 Geist;color:#8A97A8;margin:14px 8px 0">' + a.later + '</div>' : '') +
      '<div data-tap="1" data-pgo style="height:52px;display:flex;align-items:center;justify-content:center;border-radius:11px;background:#4A6FA5;color:#fff;font:500 16px/1 Geist;margin-top:20px">' + a.go + '</div>' +
      '<div data-tap="1" data-pskip style="height:48px;display:flex;align-items:center;justify-content:center;font:500 16px/1 Geist;color:#1A2332;margin-top:4px">' + a.skip + '</div>';
    b.onclick = function (ev) {
      if (ev.target.closest('[data-pskip]')) {
        closeOverlays(true);
        // "Don't allow" on location is a refusal: Start stays blocked, with Open settings.
        // "Not now" records nothing — the question comes back the next time it is needed.
        if (a.refuse) { perms[key] = 'no'; remember('perms', perms); }
        if (key !== 'cam') permRefused(key);
        then(false);
        return;
      }
      if (!ev.target.closest('[data-pgo]')) return;
      closeOverlays(true);
      // the phone's own prompt
      confirmSheet({ title: a.sys, text: 'Android · Vision360', ok: a.allow || 'Allow', alt: 'Don’t allow', neutral: true,
        onOk: function () { perms[key] = 'yes'; remember('perms', perms); then(true); },
        onAlt: function () { perms[key] = 'no'; remember('perms', perms); permRefused(key); then(false); } });
    };
    go('ov-perm-ask', 'overlay');
  }
  function permRefused(key) {
    if (key === 'notif') toast('No notifications — your jobs still arrive with every sync', 'notifications_off');
    if (key === 'loc') confirmSheet({ title: 'Location is off', text: 'Start checks you are at the address. Turn location on for Vision360 in the phone’s settings — or call the office to start the job for you.', ok: 'Open settings', alt: 'Call office', icon: 'location_on', primary: true, altText: true,
      onOk: function () { perms.loc = 'yes'; remember('perms', perms); toast('Back from settings · location on', 'location_on'); },
      onAlt: function () { toast('Calling (813) 555-0100', 'call'); } });
    if (key === 'cam') toast('Camera access is off — Open settings to turn it on; the gallery still works', 'no_photography');
  }
  (function () {
    var start0 = ACT.start, cam0 = ACT.useCamera;
    ACT.start = function (el) {
      // resuming a paused job is not checked against the address, so it asks nothing
      var pj = JOBS[jobIdx] || {};
      if (perms.loc === 'yes' || (pj.paused && pj.pausedFrom !== 'drive')) return start0.apply(this, arguments);
      var args = arguments, self = this;
      if (perms.loc === 'no') { permRefused('loc'); return; }
      askPerm('loc', function (ok) { if (ok) start0.apply(self, args); });
    };
    ACT.useCamera = function (el) {
      if (perms.cam === 'yes') return cam0.apply(this, arguments);
      var args = arguments, self = this;
      if (perms.cam === 'no') { closeOverlays(true); permRefused('cam'); return; }
      closeOverlays(true);
      askPerm('cam', function (ok) { if (ok) cam0.apply(self, args); });
    };
  })();
  /* M2-4 / M11-9: free space on the phone. Under 500 MB a banner says so;
     under 200 MB the camera stops (the gallery still works) — and nothing
     waiting to be sent is ever touched. Demo row in More steps through. */
  var lowStore = recall('lowStore', 0);
  function paintLowStore() {
    var home = byId('home'); if (!home) return;
    var b = byId('lowStoreBar');
    if (!b) {
      b = document.createElement('div'); b.id = 'lowStoreBar'; b.dataset.disp = 'flex';
      b.setAttribute('style', 'align-items:flex-start;gap:10px;padding:11px 16px;font:500 13px/1.4 Geist;flex:none');
      var sc = $('.sc', home); if (sc) home.insertBefore(b, sc);
    }
    toggleDisplay(b, lowStore > 0);
    if (!lowStore) return;
    var full = lowStore === 2;
    b.style.background = full ? '#FDECEC' : '#FEF3E2'; b.style.color = full ? '#991B1B' : '#7A5B12';
    b.style.borderBottom = '1px solid ' + (full ? '#F5C2C2' : '#F3D9AE');
    b.innerHTML = '<span class="mi" style="font-size:19px;color:' + (full ? '#DC2626' : '#D97706') + '">' + (full ? 'no_photography' : 'sd_card_alert') + '</span><span>' +
      (full ? 'Phone storage full · 150 MB free. The camera is off until you free up space — the gallery still works, and nothing waiting to send is lost.'
        : 'Storage almost full · 420 MB free on this phone. Free up space in the phone’s settings before the camera stops at 200 MB.') + '</span>';
  }
  ACT.demoLowStore = function () {
    lowStore = (lowStore + 1) % 3; remember('lowStore', lowStore);
    var l = byId('lowStoreLbl'); if (l) l.textContent = ['Demo: phone storage almost full', 'Demo: phone storage full', 'Demo: phone storage back to normal'][lowStore];
    paintLowStore(); go('home', 'tab');
    toast(['Storage back to normal', 'Under 500 MB free — banner on Home', 'Under 200 MB free — camera off, gallery works'][lowStore], 'sd_card');
  };
  (function () {
    var cam1 = ACT.useCamera;
    ACT.useCamera = function () {
      if (lowStore === 2) { closeOverlays(true); toast('The camera is off — under 200 MB free. Choose from the gallery, or free up space', 'no_photography'); return; }
      return cam1.apply(this, arguments);
    };
  })();
  setTimeout(paintLowStore, 0);
  function beforeComplete(hints, completeNow) {
    var el = sheetEl('ov-before'), b = $('[data-sheetbody]', el);
    b.innerHTML = '<div style="display:flex;justify-content:center;padding:0 0 10px"><div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div></div>' +
      '<div style="font:600 18px/1.25 Geist;margin-bottom:12px">Before you complete</div>' +
      hints.map(function (h, i) {
        return '<div style="display:flex;align-items:center;gap:10px;padding:12px 0;border-top:1px solid #EDF0F5">' +
          '<span class="mi" style="font-size:20px;color:#D97706">info</span><span style="flex:1;font:500 14.5px/1.35 Geist">' + h[0] + '</span>' +
          '<span data-tap="1" data-hint="' + i + '" style="font:600 14px/1 Geist;color:#4A6FA5;white-space:nowrap">Go to</span></div>';
      }).join('') +
      '<div data-tap="1" data-anyway style="height:52px;display:flex;align-items:center;justify-content:center;margin-top:12px;border-radius:11px;background:#16A34A;color:#fff;font:600 16px/1 Geist">Complete anyway</div>' +
      '<div data-back data-tap="1" style="height:44px;display:flex;align-items:center;justify-content:center;font:500 14.5px/1 Geist;color:#546478;margin-top:4px">Back</div>';
    b.onclick = function (ev) {
      var h = ev.target.closest('[data-hint]');
      if (h) { closeOverlays(true); hints[+h.dataset.hint][1](); return; }
      if (ev.target.closest('[data-anyway]')) { closeOverlays(true); completeNow(); }
    };
    go('ov-before', 'overlay');
  }
  // M8-7 (#55): "Tell the manager why" — required, up to 500 characters
  function reasonSheet(who, send) {
    var el = sheetEl('ov-reason'), b = $('[data-sheetbody]', el);
    /* Figma 12.12 (6373:109942): the sheet's layout. The title, the counter
       and the hint are the PM's (11.12). */
    b.className = 'fm-form';
    b.innerHTML = '<div class="fg-grip"><div></div></div>' +
      '<div class="fg-sheethead"><span class="fg-sheettitle">Ask manager to reopen</span><span class="mi fg-x" data-back data-tap="1" role="button" aria-label="Close">close</span></div>' +
      '<div class="fm-intro"></div>' +
      '<textarea data-why class="fj-inp fj-area" rows="4" placeholder="Explain why you want to reopen this job"></textarea>' +
      '<div style="display:flex;justify-content:space-between;font:400 12.5px/1 Geist;color:#546478;margin-top:8px"><span data-whyhint>Tell the manager why</span><span data-whycount>0 / 500</span></div>' +
      '<div class="fm-foot"><span class="fg-textbtn2" data-back data-tap="1">Cancel</span><span class="fg-primary" data-send data-tap="1">Send</span></div>';
    b.children[2].textContent = 'Only a manager, team leader or admin puts ' + who + '’s job back to In Progress.';
    var ta = $('[data-why]', b), sendBtn = $('[data-send]', b), hint = $('[data-whyhint]', b), cnt = $('[data-whycount]', b);
    function paint() {
      var n = ta.value.length, empty = !norm(ta.value), long = n > 500;
      cnt.textContent = n + ' / 500';
      hint.textContent = empty ? 'Tell the manager why' : long ? 'Up to 500 characters' : '';
      sendBtn.classList.toggle('fg-off', empty || long);
      return !(empty || long);
    }
    ta.addEventListener('input', paint); paint();
    b.onclick = function (ev) {
      if (!ev.target.closest('[data-send]') || !paint()) return;
      var why = norm(ta.value);
      closeOverlays(true);
      send(why);
    };
    go('ov-reason', 'overlay');
    setTimeout(function () { ta.focus(); }, 60);
  }
  function custEmail(j) {
    var p = String((j && j.name) || 'customer').toLowerCase().split(' ');
    return p.join('.') + '@example.com';
  }
  /* M8-4 (#54): a job waiting on its emailed sign-off says so on History */
  function paintHistTags() {
    $$('#history [data-act="histDetails"]').forEach(function (l) {
      var j = null; for (var i = 0; i < JOBS.length; i++) if (JOBS[i].name === l.dataset.job) j = JOBS[i];
      var card = l.closest('.sc > div'); if (!card) return;
      var tag = $('[data-awaittag]', card);
      var on = !!(j && j.signoff && j.signoff.state === 'awaiting');
      if (on && !tag) {
        tag = document.createElement('span'); tag.dataset.awaittag = '1';
        tag.setAttribute('style', 'display:inline-block;margin-top:8px;font:600 11.5px/1 Geist;color:#B45309;background:#FEF3E2;border-radius:5px;padding:4px 7px');
        tag.textContent = 'Awaiting sign-off';
        card.insertBefore(tag, card.children[2] || null);
      }
      if (tag) tag.style.display = on ? '' : 'none';
    });
  }
  setTimeout(paintHistTags, 0);

  /* =========================================================
     M5-3 / M5-4 (#50, #74): the job's tab is "Forms" — a list of its forms
     (the AC Report Card; on an install, the AC install template); a tap
     opens the form, "Forms" goes back to the list.
     ========================================================= */
  var formsBox = null, rcParts = [];
  (function () {
    var root = byId('rc-overview'); if (!root) return;
    var kids = [].slice.call(root.children);
    var strip = kids.filter(function (k) { return /General/.test(k.textContent) && /Finance/.test(k.textContent) && k.children.length >= 5; })[0];
    if (!strip) { MISS.push('rc-overview :: forms'); return; }
    // the card itself (the "Latest change" line and the sections): rcFigma() makes it a screen of its own
    rcParts = kids.slice(kids.indexOf(strip) + 1);
    formsBox = document.createElement('div');
    formsBox.className = 'sc ff-list';
    root.insertBefore(formsBox, strip.nextSibling);
    formsBox.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-form]'); if (!r) return;
      ev.stopPropagation();
      if (r.dataset.form === 'rc') rcOpen();
      else if (r.dataset.form === 'plumbing' || r.dataset.form === 'electrical')
        toast('Shown for the industries — only the AC Report Card is built in this demo', 'info');
      else if (r.dataset.form === 'linked') itOpenLinked();
      else if (r.dataset.form === 'itadd') itAddSheet();
      else if (/^it:/.test(r.dataset.form)) itOpen(r.dataset.form.slice(3));
    }, true);
  })();

  /* =========================================================
     M5-13 / M5-13b / M5-14 (16.11): the install template is the seller's.
     It opens from the Forms tab of the job where the install estimate was
     approved — "Sold install — fill the install template" — with Amount,
     Financing and the seller taken from the signed option; the crew's scope,
     site conditions, parts (no prices) and photo slots; Submit tells the
     office. The install job reads it from the sale, read-only. It replaces
     the old 12-field close-out, and it never blocks Completed.
     ========================================================= */
  var IT_TEMPLATES = ['AC install', 'AC duct install', 'Plumbing install', 'Electrical install'];
  var IT_OFFER = { 'AC install': ['Installation', 'Replacement'] };   // seeded by Reenbit per estimate type
  var IT_USERS = ['Marek Stroz', 'James Reynolds', 'Peter Johnson', 'Luis Ortega'];
  var IT_SITE = ['Attic access', 'Crawl space', 'Roof work', 'Panel upgrade needed', 'Permit required', 'Old unit to haul away', 'Pets on site'];
  var IT_SLOTS = ['Outdoor unit location', 'Indoor unit / air handler', 'Electrical panel', 'Thermostat'];
  var IT_ME = 'Marek Stroz';
  var IT_LINKED = {
    from: '10377-J07', name: 'AC install', status: 'submitted', submittedAt: 'Nov 6, 2026, 4:12 PM', amount: 5665, financing: true,
    seller: 'James Reynolds', days: '2', prefilled: true,
    scope: 'Replace the 3-ton condensing unit and the air handler in the hall closet. New line set through the existing chase; keep the old pad. The customer works from home — call 30 minutes before you arrive.',
    site: ['Attic access', 'Permit required', 'Old unit to haul away'], siteText: 'Gate code 4412. The dog stays inside.',
    parts: [{ name: 'Condensing unit, 3-ton 16 SEER', qty: 1 }, { name: 'Air handler, variable speed', qty: 1 }, { name: 'Line set, 3/8" × 25 ft', qty: 1 },
      { name: 'Refrigerant R-410A, 8 lb', qty: 1 }, { name: 'Disconnect box 60A', qty: 1 }],
    photos: { 'Outdoor unit location': 1, 'Indoor unit / air handler': 1, 'Electrical panel': 1 }, history: []
  };
  var itCur = null, itLinkedOpen = false;
  function itEsc(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function itEst(j) { return j === JOBS[jobIdx] ? state.est : j.est; }
  function itSale(j) { return j && j.type !== 'Install' && itEst(j) === 'approved' && j.sold ? j.sold : null; }
  function itOffered(j) {
    var sold = itSale(j); if (!sold) return [];
    return IT_TEMPLATES.filter(function (n) { return (IT_OFFER[n] || []).indexOf(j.estType || '') >= 0; });
  }
  function itFin(sold) { return planIdxOf(sold.option) > 0; }
  function itList(j) {
    var have = Object.keys((j && j.installTpls) || {});
    itOffered(j).forEach(function (n) { if (have.indexOf(n) < 0) have.unshift(n); });
    return have;
  }
  function itSubmitted(t) { return t && (t.status === 'submitted' || t.status === 'waiting'); }
  function itNeedsHint(j) {
    if (!j || !itOffered(j).length) return false;
    var all = (j.installTpls) || {};
    return !Object.keys(all).some(function (k) { return itSubmitted(all[k]); });
  }
  function itGet(j, name, make) {
    j.installTpls = j.installTpls || {};
    var t = j.installTpls[name];
    if (!t && make) {
      var sold = itSale(j);
      t = j.installTpls[name] = {
        name: name, status: 'new', amount: sold ? sold.total : null, amountTyped: '', financing: sold ? itFin(sold) : null,
        seller: sold ? IT_ME : '', days: '', scope: '', site: [], siteText: '', parts: [], photos: {}, history: [],
        prefilled: !!sold, prefillOf: sold ? { option: sold.option, total: sold.total, fin: itFin(sold) } : null
      };
    }
    return t;
  }
  function itSubLine(t, offered) {
    if (!t || t.status === 'new') return offered ? 'Sold install — fill the install template' : 'Not started';
    if (t.status === 'waiting') return 'Submitted · waiting to send';
    if (t.status === 'submitted') return 'Submitted ' + t.submittedAt + (t.savedAfter ? ' · changed since' : '');
    return 'In progress · saved ' + (t.savedAt || '');
  }
  function itReadOnly(j) { return itLinkedOpen || !!viewPast || !!(j && j.done); }
  // M5-13b: the template follows the option the customer last signed
  function itFollow(j, t) {
    if (!t || !t.prefilled || itLinkedOpen) return '';
    if (itEst(j) === 'changes') return 'The sold estimate is being changed — Amount and Financing update when the customer signs again';
    var sold = itSale(j); if (!sold || !t.prefillOf) return '';
    var fin = itFin(sold);
    if (t.prefillOf.option === sold.option && Math.abs(t.prefillOf.total - sold.total) < 0.005 && t.prefillOf.fin === fin) return '';
    if (itSubmitted(t)) return 'changed';
    t.history.unshift({ at: stamp(), by: 'Server', what: 'Updated from ' + (j.estNo || 'the estimate') + ' (re-approved): Amount ' + fmt(t.amount) + ' → ' + fmt(sold.total) + ', Financing ' + (t.financing ? 'Yes' : 'No') + ' → ' + (fin ? 'Yes' : 'No') });
    t.amount = sold.total; t.financing = fin; t.prefillOf = { option: sold.option, total: sold.total, fin: fin };
    saveJobs();
    return '';
  }
  function itDaysOk(v) {
    if (v === '' || v == null) return true;
    if (!/^\d+(\.\d+)?$/.test(String(v))) return false;
    var n = parseFloat(v); return n >= 0.5 && n <= 30 && Math.abs(n * 2 - Math.round(n * 2)) < 1e-9;
  }
  function itQtyOk(q) { return /^\d+$/.test(String(q)) && +q >= 1 && +q <= 999; }
  var IT_SEC = 'font:600 12px/1 Geist;letter-spacing:.07em;color:#8A97A8;text-transform:uppercase;margin:18px 0 9px';
  var IT_CARD = 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:13px 14px';
  var IT_IN = 'width:100%;height:46px;padding:0 13px;background:#fff;border:1px solid #DDE3EE;border-radius:10px;font:400 15px/1 Geist';
  var IT_ERR = 'font:500 12.5px/1.3 Geist;color:#DC2626;margin-top:6px';
  function itCurT() {
    if (itLinkedOpen) return IT_LINKED;
    var j = JOBS[jobIdx]; return j && itCur ? itGet(j, itCur, true) : null;
  }
  function paintInstall() {
    var body = byId('itBody'); if (!body) return;
    var j = JOBS[jobIdx] || {}, t = itCurT(); if (!t) return;
    var ro = itReadOnly(j), dis = ro ? ' disabled' : '';
    byId('itTitle').textContent = itLinkedOpen ? t.name + ' · from ' + t.from : t.name;
    var chip = byId('itChip');
    var st = itLinkedOpen ? 'READ-ONLY' : t.status === 'submitted' ? 'SUBMITTED' : t.status === 'waiting' ? 'WAITING TO SEND' : t.status === 'progress' ? 'IN PROGRESS' : 'NEW';
    chip.textContent = st;
    chip.style.color = st === 'SUBMITTED' ? '#15803D' : st === 'WAITING TO SEND' ? '#8A6114' : '#546478';
    chip.style.background = st === 'SUBMITTED' ? '#E7F6EC' : st === 'WAITING TO SEND' ? '#FEF3E2' : '#EDF0F5';
    toggleDisplay(byId('itFoot'), !ro);
    var sb = byId('itSubmitBtn');
    if (sb) sb.innerHTML = '<span class="mi" style="font-size:19px">send</span>' + (itSubmitted(t) ? 'Save changes' : 'Submit');
    var follow = itFollow(j, t), h = '';
    if (itLinkedOpen) h += '<div style="' + IT_CARD + ';background:#F3F6FA;font:400 13px/1.45 Geist;color:#546478">From the sale job ' + t.from + ' · submitted ' + t.submittedAt + ' by ' + t.seller + '. Read-only on the install job.</div>';
    else if (ro) h += '<div style="' + IT_CARD + ';background:#F3F6FA;font:400 13px/1.45 Geist;color:#546478">The job is completed — the template is read-only until a reopen.</div>';
    if (follow === 'changed') h += '<div style="' + IT_CARD + ';background:#FEF8EC;border-color:#F3D9A4;font:500 13.5px/1.4 Geist;color:#8A6114">The approved estimate changed' + (j.sold ? ' — ' + j.sold.option + ' · ' + fmt(j.sold.total) : '') +
      (ro ? '' : '<div data-tap="1" data-act="itFromEst" style="height:40px;display:flex;align-items:center;justify-content:center;margin-top:10px;background:#fff;border:1px solid #E8C77E;border-radius:9px;color:#8A6114;font:600 14px/1 Geist">Update from the estimate</div>') + '</div>';
    else if (follow) h += '<div style="' + IT_CARD + ';background:#FEF8EC;border-color:#F3D9A4;font:500 13.5px/1.4 Geist;color:#8A6114">' + follow + '</div>';

    // job basics
    h += '<div style="' + IT_SEC + '">Job basics</div><div style="' + IT_CARD + '">';
    h += '<div style="font:500 12.5px/1 Geist;color:#546478;margin-bottom:6px">Amount</div>';
    if (t.prefilled) h += '<div style="font:700 20px/1.1 Geist">' + fmt(t.amount) + '</div><div style="font:400 12px/1.4 Geist;color:#8A97A8;margin-top:4px">From the approved ' + (t.prefillOf ? t.prefillOf.option : j.sold ? j.sold.option : 'option') + (j.estNo && !itLinkedOpen ? ' of ' + j.estNo : '') + ' — after the discount, with tax</div>';
    else h += '<input data-itf="amountTyped" class="inp" inputmode="decimal" placeholder="0.00" value="' + itEsc(t.amountTyped) + '" style="' + IT_IN + '"' + dis + '>';
    h += '<div style="font:500 12.5px/1 Geist;color:#546478;margin:16px 0 7px">Financing</div><div style="display:flex;gap:8px">' +
      [['Yes', true], ['No', false]].map(function (o) {
        var on = t.financing === o[1];
        return '<div data-tap="1" data-itfin="' + o[0] + '" style="flex:1;height:42px;display:flex;align-items:center;justify-content:center;border-radius:9px;font:600 14px/1 Geist;' +
          (on ? 'background:#4A6FA5;color:#fff' : 'background:#fff;border:1px solid #DDE3EE;color:#546478') + '">' + o[0] + '</div>';
      }).join('') + '</div>';
    if (t.prefilled && t.prefillOf) h += '<div style="font:400 12px/1.4 Geist;color:#8A97A8;margin-top:5px">' + (t.prefillOf.fin ? 'The signed option has a payment plan' : 'The signed option is the full amount') + ' · can be changed</div>';
    h += '<div style="font:500 12.5px/1 Geist;color:#546478;margin:16px 0 7px">Sales technician (for the install team)</div>' +
      '<div data-tap="1" data-itseller="1" style="display:flex;align-items:center;justify-content:space-between;height:46px;padding:0 13px;border:1px solid #DDE3EE;border-radius:10px;font:400 15px/1 Geist;color:' + (t.seller ? '#1A2332' : '#A9B4C2') + '">' +
      itEsc(t.seller || 'Pick a user') + '<span class="mi" style="font-size:20px;color:#8A97A8">expand_more</span></div>';
    if (t.prefilled) h += '<div style="font:400 12px/1.4 Geist;color:#8A97A8;margin-top:5px">The estimate’s author · information for the crew</div>';
    h += '<div style="font:500 12.5px/1 Geist;color:#546478;margin:16px 0 7px">Days of work</div>' +
      '<input data-itf="days" class="inp" inputmode="decimal" placeholder="e.g. 1.5" value="' + itEsc(t.days) + '" style="' + IT_IN + '"' + dis + '>' +
      '<div data-iterr="days" style="' + IT_ERR + ';display:' + (itDaysOk(t.days) ? 'none' : 'block') + '">From 0.5 to 30, in steps of 0.5</div>';
    h += '</div>';

    // scope
    h += '<div style="' + IT_SEC + '">Scope for the crew</div><div style="' + IT_CARD + '">' +
      '<div style="display:flex;align-items:center;gap:6px;font:500 12px/1 Geist;color:#8A6114;margin-bottom:8px"><span class="mi" style="font-size:16px">visibility_off</span>Not shown to the customer</div>' +
      '<textarea data-itf="scope" maxlength="4000" rows="5" placeholder="What the crew installs, where, and what to watch for" style="width:100%;resize:none;padding:11px 12px;border:1px solid #DDE3EE;border-radius:10px;font:400 14.5px/1.5 Geist"' + dis + '>' + itEsc(t.scope) + '</textarea>' +
      '<div data-itcount style="text-align:right;font:400 12px/1 Geist;color:#8A97A8;margin-top:5px">' + (t.scope || '').length.toLocaleString('en-US') + ' / 4,000</div></div>';

    // site conditions
    h += '<div style="' + IT_SEC + '">Site conditions</div><div style="' + IT_CARD + '">' +
      IT_SITE.map(function (c) {
        var on = (t.site || []).indexOf(c) >= 0;
        return '<div data-tap="1" data-itsite="' + itEsc(c) + '" style="display:flex;align-items:center;gap:10px;padding:9px 0;font:400 14.5px/1.3 Geist">' +
          '<span class="' + (on ? 'mif' : 'mi') + '" style="font-size:22px;color:' + (on ? '#4A6FA5' : '#A9B4C2') + '">' + (on ? 'check_box' : 'check_box_outline_blank') + '</span>' + itEsc(c) + '</div>';
      }).join('') +
      '<input data-itf="siteText" class="inp" placeholder="Anything else — gate code, parking, pets" value="' + itEsc(t.siteText) + '" style="' + IT_IN + ';margin-top:6px"' + dis + '></div>';

    // parts
    h += '<div style="' + IT_SEC + '">Parts for the crew</div><div style="' + IT_CARD + '">' +
      '<div style="font:400 12px/1.4 Geist;color:#8A97A8;margin-bottom:6px">The crew’s pick list — no prices. What was actually used goes on the install job.</div>' +
      (t.parts.length ? t.parts.map(function (pt, i) {
        return '<div style="display:flex;align-items:flex-start;gap:8px;padding:9px 0;border-top:1px solid #EDF0F5">' +
          (pt.free ? '<input data-itpartname="' + i + '" class="inp" placeholder="Part name" value="' + itEsc(pt.name) + '" style="' + IT_IN + ';flex:1;height:42px"' + dis + '>'
            : '<span style="flex:1;font:500 14.5px/1.35 Geist;padding-top:11px">' + itEsc(pt.name) + '</span>') +
          '<div style="width:74px"><input data-itqty="' + i + '" class="inp" inputmode="numeric" value="' + itEsc(pt.qty) + '" style="' + IT_IN + ';height:42px;text-align:center"' + dis + '>' +
          '<div data-itqerr="' + i + '" style="' + IT_ERR + ';font-size:11px;display:' + (itQtyOk(pt.qty) ? 'none' : 'block') + '">From 1 to 999</div></div>' +
          (ro ? '' : '<span data-tap="1" data-itdrop="' + i + '" class="mi" style="font-size:21px;color:#A9B4C2;padding:10px 0 0 2px">delete_outline</span>') + '</div>';
      }).join('') : '<div style="font:400 13.5px/1.4 Geist;color:#8A97A8;padding:6px 0">No parts yet</div>') +
      (ro ? '' : '<div style="display:flex;gap:8px;margin-top:10px">' +
        '<div data-tap="1" data-act="itAddPart" style="flex:1;height:42px;display:flex;align-items:center;justify-content:center;gap:6px;border:1px solid #C8D5E8;border-radius:9px;color:#4A6FA5;font:600 13.5px/1 Geist"><span class="mi" style="font-size:18px">menu_book</span>From the price book</div>' +
        '<div data-tap="1" data-act="itAddFree" style="flex:1;height:42px;display:flex;align-items:center;justify-content:center;gap:6px;border:1px solid #C8D5E8;border-radius:9px;color:#4A6FA5;font:600 13.5px/1 Geist"><span class="mi" style="font-size:18px">edit</span>Free text</div></div>') +
      '</div>';

    // photos
    h += '<div style="' + IT_SEC + '">Photos</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:9px">' +
      IT_SLOTS.map(function (sl) {
        var n = (t.photos || {})[sl] || 0;
        return '<div data-tap="1" data-itphoto="' + itEsc(sl) + '" style="' + IT_CARD + ';padding:12px;display:flex;flex-direction:column;gap:8px;min-height:92px">' +
          '<span class="' + (n ? 'mif' : 'mi') + '" style="font-size:22px;color:' + (n ? '#16A34A' : '#4A6FA5') + '">' + (n ? 'check_circle' : 'photo_camera') + '</span>' +
          '<span style="font:500 13px/1.3 Geist">' + itEsc(sl) + '</span><span style="font:400 12px/1 Geist;color:#8A97A8">' + (n ? n + (n === 1 ? ' photo' : ' photos') : 'No photo') + '</span></div>';
      }).join('') + '</div>';

    // history (M5-5)
    var hist = t.history || [];
    h += '<div style="' + IT_SEC + '">History</div><div style="' + IT_CARD + ';font:400 13px/1.45 Geist;color:#546478">' +
      (hist.length ? hist.slice(0, 6).map(function (x, i) { return '<div style="padding:6px 0' + (i ? ';border-top:1px solid #EDF0F5' : '') + '"><b style="font-weight:600;color:#1A2332">' + itEsc(x.what) + '</b><br>' + itEsc(x.by) + ' · ' + itEsc(x.at) + '</div>'; }).join('')
        : (itLinkedOpen ? 'Submitted by ' + t.seller + ' · ' + t.submittedAt : 'Nothing saved yet')) + '</div>';
    body.innerHTML = h;
  }
  function itOpen(name) {
    var j = JOBS[jobIdx]; if (!j) return;
    itLinkedOpen = false; itCur = name;
    var t = itGet(j, name, true);
    if (!(j.installTpls && j.installTpls[name])) saveJobs();
    paintInstall();
    go('job-install', 'push');
    if (t.status === 'new' && !t.prefilled) toast('No approved estimate on this job — type the amount, pick financing and the seller', 'info');
  }
  function itOpenLinked() { itLinkedOpen = true; itCur = null; paintInstall(); go('job-install', 'push'); }
  function itAddSheet() {
    var j = JOBS[jobIdx]; if (!j) return;
    var el = sheetEl('ov-itadd'), b = $('[data-sheetbody]', el);
    b.innerHTML = '<div style="display:flex;justify-content:center;padding:0 0 10px"><div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div></div>' +
      '<div style="font:600 18px/1.25 Geist;margin-bottom:8px">Add an install template</div>' +
      IT_TEMPLATES.map(function (n) {
        var t = j.installTpls && j.installTpls[n];
        return '<div data-tap="1" data-itpick="' + n + '" style="display:flex;align-items:center;gap:10px;padding:13px 0;border-top:1px solid #EDF0F5;font:500 15px/1.3 Geist"><span class="mi" style="font-size:21px;color:#4A6FA5">handyman</span><span style="flex:1">' + n + '</span>' +
          (t ? '<span style="font:400 12.5px/1 Geist;color:#8A97A8">On this job · opens it</span>' : '') + '</div>';
      }).join('') +
      '<div data-back data-tap="1" style="height:44px;display:flex;align-items:center;justify-content:center;font:500 14.5px/1 Geist;color:#546478;margin-top:4px">Cancel</div>';
    b.onclick = function (ev) { var r = ev.target.closest('[data-itpick]'); if (!r) return; closeOverlays(true); itOpen(r.dataset.itpick); };
    go('ov-itadd', 'overlay');
  }
  function itPick(title, list, cb) {
    var el = sheetEl('ov-itpick'), b = $('[data-sheetbody]', el);
    b.innerHTML = '<div style="display:flex;justify-content:center;padding:0 0 10px"><div style="width:38px;height:4px;border-radius:2px;background:#DDE3EE"></div></div>' +
      '<div style="font:600 18px/1.25 Geist;margin-bottom:8px">' + title + '</div>' +
      (list.length > 6 ? '<input data-itsearch class="inp" placeholder="Search by name" style="' + IT_IN + ';margin-bottom:6px">' : '') +
      '<div data-itrows style="max-height:46vh;overflow:auto">' + list.map(function (n) {
        return '<div data-tap="1" data-itopt="' + itEsc(n) + '" style="padding:13px 2px;border-top:1px solid #EDF0F5;font:400 15px/1.3 Geist">' + itEsc(n) + '</div>';
      }).join('') + '</div>' +
      '<div data-back data-tap="1" style="height:44px;display:flex;align-items:center;justify-content:center;font:500 14.5px/1 Geist;color:#546478;margin-top:4px">Cancel</div>';
    var sr = $('[data-itsearch]', b);
    if (sr) sr.addEventListener('input', function () {
      var q = sr.value.trim().toLowerCase();
      $$('[data-itopt]', b).forEach(function (r) { r.style.display = !q || r.dataset.itopt.toLowerCase().indexOf(q) >= 0 ? '' : 'none'; });
    });
    b.onclick = function (ev) { var r = ev.target.closest('[data-itopt]'); if (!r) return; closeOverlays(true); cb(r.dataset.itopt); };
    go('ov-itpick', 'overlay');
  }
  function itPriceBookNames() {
    var seen = {}, out = [];
    CATALOG_ROWS.forEach(function (r) { if (r[2] > 0 && !seen[r[0]]) { seen[r[0]] = 1; out.push(r[0]); } });
    Object.keys(ITEMS).forEach(function (k) { var it = ITEMS[k]; if (it.price > 0 && !seen[it.name]) { seen[it.name] = 1; out.push(it.name); } });
    return out.sort();
  }
  (function () {
    var body = byId('itBody'); if (!body) return;
    body.addEventListener('input', function (ev) {
      var t = itCurT(); if (!t || itReadOnly(JOBS[jobIdx])) return;
      var e = ev.target;
      if (e.dataset.itf) {
        if (e.dataset.itf === 'scope' && e.value.length > 4000) e.value = e.value.slice(0, 4000);
        t[e.dataset.itf] = e.value;
        if (e.dataset.itf === 'scope') { var c = $('[data-itcount]', body); if (c) c.textContent = e.value.length.toLocaleString('en-US') + ' / 4,000'; }
        if (e.dataset.itf === 'days') { var de = $('[data-iterr="days"]', body); if (de) de.style.display = itDaysOk(e.value.trim()) ? 'none' : 'block'; }
      }
      if (e.dataset.itqty !== undefined) {
        var i = +e.dataset.itqty; t.parts[i].qty = e.value.trim();
        var qe = $('[data-itqerr="' + i + '"]', body); if (qe) qe.style.display = itQtyOk(t.parts[i].qty) ? 'none' : 'block';
      }
      if (e.dataset.itpartname !== undefined) t.parts[+e.dataset.itpartname].name = e.value;
      t.dirty = true;
    });
    body.addEventListener('click', function (ev) {
      var t = itCurT(); if (!t) return;
      var ro = itReadOnly(JOBS[jobIdx]);
      var x = ev.target.closest('[data-itfin],[data-itseller],[data-itsite],[data-itdrop],[data-itphoto]'); if (!x) return;
      ev.stopPropagation();
      if (ro) { if (!x.dataset.itphoto) toast(itLinkedOpen ? 'Read-only on the install job — the seller fills it on the sale' : 'Read-only — the job is completed', 'lock'); else toast('Photo · ' + x.dataset.itphoto, 'image'); return; }
      if (x.dataset.itfin) { t.financing = x.dataset.itfin === 'Yes'; t.dirty = true; paintInstall(); return; }
      if (x.dataset.itseller) { itPick('Sales technician', IT_USERS, function (n) { t.seller = n; t.dirty = true; paintInstall(); }); return; }
      if (x.dataset.itsite) {
        var c = x.dataset.itsite, k = t.site.indexOf(c);
        if (k >= 0) t.site.splice(k, 1); else t.site.push(c);
        t.dirty = true; paintInstall(); return;
      }
      if (x.dataset.itdrop) { t.parts.splice(+x.dataset.itdrop, 1); t.dirty = true; paintInstall(); return; }
      if (x.dataset.itphoto) {
        var sl = x.dataset.itphoto; t.photos[sl] = (t.photos[sl] || 0) + 1; t.dirty = true; paintInstall();
        toast('Photo added · labelled "' + sl + '"', 'photo_camera');
      }
    }, true);
  })();
  function itCheck(t) {
    if (!itDaysOk(String(t.days).trim())) { toast('Days of work: from 0.5 to 30, in steps of 0.5', 'edit'); return false; }
    var bad = t.parts.filter(function (pt) { return !itQtyOk(pt.qty); })[0];
    if (bad) { toast((bad.name || 'A part') + ': quantity from 1 to 999', 'edit'); return false; }
    if (!t.prefilled && t.amountTyped && !/^\d+(\.\d{1,2})?$/.test(String(t.amountTyped).trim())) { toast('Enter the amount in dollars and cents, for example 12600.00', 'edit'); return false; }
    return true;
  }
  ACT.itSave = function () {
    var j = JOBS[jobIdx], t = itCurT(); if (!j || !t || itLinkedOpen) return;
    if (!itCheck(t)) return;
    t.parts = t.parts.filter(function (pt) { return String(pt.name).trim(); });
    if (t.status === 'new') t.status = 'progress';
    t.savedAt = stamp();
    t.history.unshift({ at: t.savedAt, by: IT_ME, what: itSubmitted(t) ? 'Changed after submit' : 'Saved' });
    if (itSubmitted(t)) t.savedAfter = true;
    t.dirty = false; saveJobs(); queued('Form', t.name + ' saved');
    paintInstall();
    toast(itSubmitted(t) ? t.name + ' saved · logged, the office is not emailed again' : t.name + ' saved', 'check_circle');
  };
  function itTellOffice(j, t) {
    var all = j.installTpls || {}, names = Object.keys(all).filter(function (k) { return all[k].status === 'submitted'; });
    toast('Office told: ' + t.seller + ' sold an install on ' + jobNo(j) + ' (' + j.name + '): ' + (names.length > 1 ? 'now ' : '') + names.length + (names.length === 1 ? ' template — ' : ' templates — ') + names.join(', ') + '.', 'mark_email_read');
  }
  ACT.itSubmit = function () {
    var j = JOBS[jobIdx], t = itCurT(); if (!j || !t || itLinkedOpen) return;
    if (itSubmitted(t)) { ACT.itSave(); return; }
    if (!itCheck(t)) return;
    /* QA 16.11 (W-16): Submit went through with no financing and no seller,
       and the office was told "Marek Stroz sold" — Submit needs them */
    var miss = [];
    if (!t.prefilled && !String(t.amountTyped || '').trim() && t.amount == null) miss.push('the amount');
    if (t.financing === null || t.financing === undefined || t.financing === '') miss.push('Financing yes or no');
    if (!t.seller) miss.push('the sales technician');
    if (!String(t.days).trim()) miss.push('days of work');
    if (miss.length) { toast('Before Submit: ' + miss.join(', '), 'edit'); return; }
    t.parts = t.parts.filter(function (pt) { return String(pt.name).trim(); });
    var at = stamp();
    t.history.unshift({ at: at, by: IT_ME, what: 'Submitted' });
    queued('Form', t.name + ' submitted');
    if (net.online) { t.status = 'submitted'; t.submittedAt = at; saveJobs(); paintInstall(); itTellOffice(j, t); }
    if (typeof formsList === 'function' && formsBox) formsList(formsBox.style.display !== 'none');
    else { t.status = 'waiting'; saveJobs(); paintInstall(); toast(t.name + ' · Submitted · waiting to send — the office is told when it reaches the server', 'cloud_off'); }
  };
  // offline submits become Submitted when they reach the server (M5-13)
  function itFlushWaiting() {
    if (typeof JOBS === 'undefined') return;
    JOBS.forEach(function (j) {
      var all = j.installTpls || {};
      Object.keys(all).forEach(function (k) {
        var t = all[k]; if (t.status !== 'waiting') return;
        t.status = 'submitted'; t.submittedAt = stamp(); itTellOffice(j, t);
      });
    });
    saveJobs();
    if (curPage() === 'job-install') paintInstall();
  }
  ACT.itAddPart = function () {
    var t = itCurT(); if (!t) return;
    itPick('Add a part from the price book', itPriceBookNames(), function (n) {
      var seen = t.parts.filter(function (pt) { return !pt.free && pt.name === n; })[0];
      if (seen && itQtyOk(+seen.qty + 1)) seen.qty = +seen.qty + 1; else if (!seen) t.parts.push({ name: n, qty: 1 });
      t.dirty = true; paintInstall();
    });
  };
  ACT.itAddFree = function () { var t = itCurT(); if (!t) return; t.parts.push({ name: '', qty: 1, free: true }); paintInstall(); var ins = $$('[data-itpartname]', byId('itBody')); if (ins.length) ins[ins.length - 1].focus(); };
  ACT.itFromEst = function () {
    var j = JOBS[jobIdx], t = itCurT(), sold = itSale(j); if (!t || !sold) return;
    var fin = itFin(sold);
    t.history.unshift({ at: stamp(), by: IT_ME, what: 'Updated from the estimate: Amount ' + fmt(t.amount) + ' → ' + fmt(sold.total) + ', Financing ' + (t.financing ? 'Yes' : 'No') + ' → ' + (fin ? 'Yes' : 'No') });
    t.amount = sold.total; t.financing = fin; t.prefillOf = { option: sold.option, total: sold.total, fin: fin }; t.savedAfter = true;
    saveJobs(); queued('Form', t.name + ' updated from the estimate'); paintInstall();
    toast(t.name + ' updated from the estimate · the office is told', 'mark_email_read');
  };

  /* Figma 12.12 (6352:83065): a form is a card with its status as a pill
     above the name and a chevron; no leading icon. formsList(false) used to
     show the Report Card inside the job page — it opens its screen now. */
  function formsList(on) {
    if (!formsBox) return;
    if (on === false) { rcOpen(); return; }
    var j = JOBS[jobIdx] || {};
    var row = function (key, name, pill, tone, sub) {
      return '<div data-tap="1" data-form="' + key + '" class="ff-card" role="button"><div class="ff-main">' +
        '<span class="ff-pill" data-tone="' + (tone || '') + '">' + pill + '</span><div class="ff-name">' + name + '</div>' +
        (sub ? '<div class="ff-sub">' + sub + '</div>' : '') + '</div><span class="mi ff-chev">chevron_right</span></div>';
    };
    // an install template's line starts with its status: that part is the pill
    var itRow = function (key, name, line) {
      var m = /^(Not started|Submitted|In progress)(?: · | )?(.*)$/.exec(line);
      if (!m) return row(key, name, /^Read-only/.test(line) ? 'Submitted' : 'Not started', /^Read-only/.test(line) ? 'ok' : '', line);
      return row(key, name, m[1], m[1] === 'Submitted' ? 'ok' : m[1] === 'In progress' ? 'brand' : '', m[2]);
    };
    var offered = itOffered(j), its = itList(j), st = rcStatus(j);
    formsBox.innerHTML = row('rc', 'AC Report Card', st[0], st[1], st[2]) +
      (j.type === 'Install' && j.sold ? itRow('linked', IT_LINKED.name + ' · from ' + IT_LINKED.from, 'Read-only · submitted ' + IT_LINKED.submittedAt.split(',').slice(0, 2).join(',') + ' by ' + IT_LINKED.seller) : '') +
      its.map(function (n) { return itRow('it:' + n, n, itSubLine(j.installTpls && j.installTpls[n], offered.indexOf(n) >= 0)); }).join('') +
      // QA 16.11 (R-010.1, p.1089, 1105): one industry per company in the first release —
      // the AC job shows the AC card, not placeholders for plumbing and electrical
      (viewPast || j.done || j.type === 'Install' ? '' : '<div data-tap="1" data-form="itadd" class="ff-add" role="button"><span class="mi">add</span>Add an install template</div>');
    var ws = $('[data-wsigner]'); if (ws && !rcSig.cust) ws.value = j.name || '';   // the waiver's signer is this job's customer
  }

  ACT.toggleLocation = function () {
    setLocation(!locationOn);
    toast(locationOn ? 'Location on' : 'Location off — jobs can’t be started until it is back on',
      locationOn ? 'my_location' : 'location_disabled');
  };

  /* =========================================================
     Marek, Oct 21: expenses. "Technicians cannot create any expenses not
     related to the jobs" — a manager adds general ones in the web app.
     So the technician's expenses live on the job, under General: what it
     was, what it cost, and the receipt.
     ========================================================= */
  /* M4-12 (#49): the web's expense fields — vendor from the company's
     list (no free typing), category, vendor invoice no., date, amount with
     tax, description and a receipt photo. Vendor, category, date and amount
     are required; Save waits for them and says what is missing. */
  var VENDORS = ['Ferguson', 'Johnstone Supply', 'Carrier Enterprise', 'The Home Depot', 'Lowe’s'];
  var EXP_CATS = ['Materials', 'Equipment rental', 'Permits', 'Fuel', 'Tools', 'Other'];
  var expRefs = null;

  /* Figma 12.12: forms open as a sheet over the dimmed job — a grabber,
     the title and the X, the fields scrolling, the buttons held at the
     bottom. Built on the same parts as Photos and Add photo (".fg-…"). */
  function fjSheet(id, title) {
    var el = byId(id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'overlay'; el.id = id;
      el.innerHTML = '<div style="position:absolute;inset:0;background:rgba(28,43,58,.40)" data-back></div>' +
        '<div class="fj-sheet"><div class="fg-grip"><div></div></div>' +
        '<div class="fg-sheethead fg-inset"><span class="fg-sheettitle" data-fjtitle></span><span class="mi fg-x" data-back data-tap="1" role="button" aria-label="Close">close</span></div>' +
        '<div class="sc fj-sheetbody" data-fjbody></div><div class="fg-sheetfoot" data-fjfoot></div></div>';
      ovLayer.appendChild(el);
      INFO[id] = { id: id, title: id, section: 'app', tabs: false, overlay: true };
    }
    var r = { el: el, title: $('[data-fjtitle]', el), body: $('[data-fjbody]', el), foot: $('[data-fjfoot]', el) };
    if (title) r.title.textContent = title;
    return r;
  }
  /* Figma 12.12 ("select"): a field whose list opens right under it.
     Only the list's own values can be picked — there is no typing. */
  function fjSelect(host, options, placeholder) {
    var val = '';
    host.classList.add('fj-select');
    host.dataset.tap = '1';
    host.innerHTML = '<span data-selval></span><span class="mi">expand_more</span>';
    var dd = dropdown(host);
    dd.panel.classList.add('fj-selpanel');
    dd.panel.dataset.maxh = '290px';
    dd.panel.innerHTML = options.map(function (o) { return '<div data-tap="1" data-opt="' + o + '">' + o + '</div>'; }).join('');
    function paint() {
      var v = $('[data-selval]', host);
      v.textContent = val || placeholder; v.classList.toggle('ph', !val);
      $$('[data-opt]', dd.panel).forEach(function (o) { o.classList.toggle('on', o.dataset.opt === val); });
    }
    dd.panel.addEventListener('click', function (ev) {
      var o = ev.target.closest('[data-opt]'); if (!o) return;
      val = o.dataset.opt; paint(); dd.close();
      host.dispatchEvent(new Event('change', { bubbles: true }));
    }, true);
    host.addEventListener('click', function (ev) { if (!dd.panel.contains(ev.target)) dd.toggle(); });
    paint();
    return { get: function () { return val; }, set: function (v) { val = v || ''; paint(); dd.close(); } };
  }
  function fjLabel(text, req) { return '<div class="fj-lb">' + text + (req ? ' <b>*</b>' : '') + '</div>'; }

  (function () {
    if (!jobItemsRefs) return;
    var card = document.createElement('div');
    card.setAttribute('style', jobItemsRefs.card.getAttribute('style') || 'background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:14px');
    /* Figma 12.12 ("job details"): "Expenses ②" and "+" in the head, the
       rows, then Total with the line about removing one under it. */
    card.innerHTML =
      '<div class="fj-cardhead"><span class="fj-ttl">Expenses <span data-expcount class="fj-badge">0</span></span>' +
      '<span data-expadd data-tap="1" class="fj-plus" role="button" aria-label="Add expense"><span class="mi">add_circle_outline</span></span></div>' +
      '<div data-explist></div>' +
      '<div data-exptotal class="fj-total"><div><div class="fj-totl">Total</div><div class="fj-tothint">To remove an expense, ask the office</div></div>' +
      '<span data-expsum class="fj-totv"></span></div>';
    jobItemsRefs.card.insertAdjacentElement('afterend', card);

    /* Figma 12.12 ("add expenses"): the form is a sheet — Vendor, Category,
       Date and Amount with tax, Vendor invoice #, Description, Receipt,
       Cancel / Save. The vendor comes from the company's list only (M4-12:
       no free typing, no "Other"). */
    var sh = fjSheet('ov-expense', 'Add expense');
    sh.body.innerHTML =
      fjLabel('Vendor', 1) + '<div data-expsel="vendor"></div>' +
      fjLabel('Category', 1) + '<div data-expsel="cat"></div>' +
      '<div style="display:flex;gap:12px"><div style="flex:1;min-width:0">' + fjLabel('Date', 1) + '<input data-expf="date" type="date" class="fj-inp"></div>' +
      '<div style="flex:1;min-width:0">' + fjLabel('Amount with tax', 1) + '<input data-expf="amt" inputmode="decimal" placeholder="$0.00" class="fj-inp"></div></div>' +
      fjLabel('Vendor invoice #') + '<input data-expf="vinv" placeholder="e.g. INV-55821" class="fj-inp">' +
      fjLabel('Description') + '<textarea data-expf="desc" rows="4" placeholder="Enter description" class="fj-inp fj-area"></textarea>' +
      '<div class="fj-sect">Receipt</div><div class="fj-hint">Maximum 4 receipts allowed</div><div data-exprc></div>' +
      '<div data-expmiss class="fj-miss"></div>';
    sh.foot.classList.add('fj-foot2');
    sh.foot.innerHTML = '<div class="fg-textbtn2" data-back data-tap="1">Cancel</div><div class="fg-primary" data-expsave data-tap="1">Save</div>';
    var vendorSel = fjSelect($('[data-expsel="vendor"]', sh.body), VENDORS, 'Select vendor');
    var catSel = fjSelect($('[data-expsel="cat"]', sh.body), EXP_CATS, 'Select category');
    var F = function (k) { return $('[data-expf="' + k + '"]', sh.body); };
    expRefs = { card: card, list: $('[data-explist]', card), sum: $('[data-expsum]', card), count: $('[data-expcount]', card),
      total: $('[data-exptotal]', card), add: $('[data-expadd]', card), rc: $('[data-exprc]', sh.body),
      miss: $('[data-expmiss]', sh.body), save: $('[data-expsave]', sh.foot), photo: 0 };
    var R = expRefs, tried = false;
    // "86,40" reads as $86.40; more than two decimals, $0 or less is not an amount
    function amount() {
      var t = String(F('amt').value || '').trim().replace(/\$/g, '').replace(',', '.');
      if (!/^\d+(\.\d{1,2})?$/.test(t)) return NaN;
      var v = parseFloat(t);
      return v > 0 ? Math.round(v * 100) / 100 : NaN;
    }
    function missing() {
      var m = [];
      if (!vendorSel.get()) m.push('vendor');
      if (!catSel.get()) m.push('category');
      if (!F('date').value) m.push('date');
      if (!isFinite(amount())) m.push(F('amt').value ? 'an amount over $0 with two decimals at most' : 'amount');
      return m;
    }
    function paintSave() {
      var m = missing();
      // the line that names what is missing comes after a tap on Save, not while the form is still being filled
      R.miss.textContent = m.length && tried ? 'Missing: ' + m.join(', ') : '';
      R.save.classList.toggle('fg-off', !!m.length);
    }
    /* Figma 12.12 ("receipt added example"): the drop zone until there is
       a receipt; then thumbnails, each with an X, and "Add more" as the
       next cell until there are four (M4-12b). */
    function paintReceipts() {
      var n = R.photo || 0;
      if (!n) {
        R.rc.innerHTML = '<div class="fg-dropzone" data-rcadd data-tap="1"><span class="fg-dropic"><span class="mi">file_upload</span></span>' +
          '<div style="font:500 14.5px/1.3 Geist;color:#1A2332;margin-top:12px">Upload receipt</div>' +
          '<div style="font:400 12.5px/1.3 Geist;color:#546478;margin-top:4px">Choose from files or use camera</div></div>';
        return;
      }
      var h = '';
      for (var i = 0; i < n; i++) h += '<div class="fg-thumb"><span class="mi">receipt_long</span><span class="mi fg-thumbx" data-tap="1" data-rcdel="1" role="button" aria-label="Remove receipt">close</span></div>';
      if (n < 4) h += '<div class="fg-thumb fg-addmore" data-tap="1" data-rcadd><span class="mi">add_circle_outline</span>Add more</div>';
      R.rc.innerHTML = '<div class="fg-thumbs">' + h + '</div>';
    }
    function openForm() {
      ['amt', 'vinv', 'desc'].forEach(function (k) { F(k).value = ''; });
      vendorSel.set(''); catSel.set('');
      var d = new Date();
      F('date').value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      R.photo = 0; tried = false;
      paintReceipts(); paintSave();
      sh.body.scrollTop = 0;
      go('ov-expense', 'overlay');
    }
    card.addEventListener('click', function (ev) {
      if (ev.target.closest('[data-expadd]')) { ev.stopPropagation(); openForm(); }
    });
    sh.el.addEventListener('input', paintSave);
    sh.el.addEventListener('change', paintSave);
    sh.el.addEventListener('click', function (ev) {
      // M4-12b (#62): up to four receipt photos on one expense
      if (ev.target.closest('[data-rcdel]')) { R.photo = Math.max(0, (R.photo || 0) - 1); paintReceipts(); return; }
      if (ev.target.closest('[data-rcadd]')) { if (R.photo < 4) { R.photo = (R.photo || 0) + 1; paintReceipts(); } return; }
      if (ev.target.closest('[data-expsave]')) {
        tried = true;
        if (missing().length) { paintSave(); R.miss.scrollIntoView({ block: 'nearest' }); return; }
        var j = JOBS[jobIdx]; if (!j) return;
        var dd = F('date').value.split('-');
        var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        var amt = amount(), vendor = vendorSel.get();
        (j.expenses = j.expenses || []).push({
          vendor: vendor, cat: catSel.get(), vinv: norm(F('vinv').value), desc: norm(F('desc').value),
          date: MON[+dd[1] - 1] + ' ' + (+dd[2]) + ', ' + dd[0], amount: amt, receipt: R.photo,
          // the X-#### number is the server's, given at sync (pending until then)
          no: net.online ? nextExpenseNo() : ''
        });
        saveJobs();
        closeOverlays(); chrome();
        renderExpenses();
        queued('Expense', 'Expense ' + fmt(amt) + ' · ' + vendor);
        toast('Expense added to ' + j.name + '’s job', 'receipt_long');
      }
    });
  })();
  function nextExpenseNo() {
    var n = recall('expSeq', 1203) + 1; remember('expSeq', n);
    return 'X-' + n;
  }
  function renderExpenses() {
    var R = expRefs; if (!R) return;
    var j = JOBS[jobIdx] || {}, ex = j.expenses || [];
    R.list.innerHTML = '';
    R.count.textContent = String(ex.length);
    if (!ex.length) {
      R.list.innerHTML = '<div class="fj-empty">No expenses on this job. Only job-related expenses are added here; the office adds general ones in the web app.</div>';
    }
    ex.forEach(function (e) {
      var d = document.createElement('div');
      d.className = 'fj-exp';
      d.innerHTML = '<div style="flex:1;min-width:0"><div class="fj-exp1"></div><div class="fj-exp2"></div></div><span class="fj-expv"></span>';
      // M4-12: "Pending number · Ferguson · Materials · $86.40", numbered at sync
      d.children[0].children[0].textContent = (e.no || 'Pending number') + ' · ' + (e.vendor || e.desc) + (e.cat ? ' · ' + e.cat : '');
      d.children[0].children[1].textContent = [e.desc && e.vendor ? e.desc : '', e.vinv ? 'Vendor inv. ' + e.vinv : '', e.date || e.at,
        e.receipt ? (e.receipt > 1 ? e.receipt + ' receipts' : 'Receipt attached') : 'No receipt'].filter(Boolean).join(' · ');
      d.children[1].textContent = fmt(e.amount);
      R.list.appendChild(d);
    });
    R.total.style.display = ex.length ? '' : 'none';
    R.sum.textContent = fmt(ex.reduce(function (a, e) { return a + e.amount; }, 0));
  }

  /* =========================================================
     The estimate's type (R-007.1, FR-5.19). The web app will not create
     an estimate without one, so the first option asks. The types are the
     company's, from Settings; the one named like the job's type is
     ticked to start with, and a job type that names none ticks nothing.
     ========================================================= */
  var EST_TYPES = ['Repair', 'Installation', 'Replacement'];
  var EST_TYPE_FOR_JOB = { Install: 'Installation' };
  (function () {
    var list = byId('estTypeList'); if (!list) return;
    EST_TYPES.forEach(function (t, i) { list.appendChild(pickRow(i, i === 0, t, '', 'esttype')); });
    list.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-esttype]'); if (!r) return;
      ev.stopPropagation();
      var j = JOBS[jobIdx]; if (!j) return;
      j.estType = EST_TYPES[+r.dataset.esttype];
      saveJobs();
      closeOverlays(true);
      ACT.newOption();
      toast(j.estType + ' estimate — add its first option', 'request_quote');
    }, true);
  })();
  function askEstType() {
    var list = byId('estTypeList'); if (!list) return;
    var pre = EST_TYPE_FOR_JOB[(JOBS[jobIdx] || {}).type];
    paintTicks(list, 'esttype', pre ? EST_TYPES.indexOf(pre) : -1);
    go('ov-esttype', 'overlay');
  }

  /* =========================================================
     A custom item, as the web app makes one (OD-4, R-006.2): it goes into
     the price book with its name, description, price and quantity, and
     onto whatever it was added from. No warranty on it — warranty is the
     option's line. The row only shows for roles allowed to create items;
     the demo's user is the owner, so it shows here.
     ========================================================= */
  /* Figma 12.12 ("add custom item") with the PM's field set (decision №9,
     11.12 review item 10): Item name, Type, Sales description, Unit price,
     Taxable + Tax profile, Note — no Quantity. Save sits in the footer
     beside the line subtotal and waits for the three required fields. */
  (function () {
    var root = byId('est-custom-item'); if (!root) return;
    var F = function (k) { return $('[data-cif="' + k + '"]', root); };
    var chk = $('[data-citax]', root), saveBtn = $('[data-act="customItemSave"]', root), subVal = $('[data-cisub]', root);
    if (!F('name') || !F('price') || !chk || !saveBtn) { MISS.push('est-custom-item :: fields'); return; }
    // [label, the item's type, the catalog chip it is listed under]
    var TYPES = [['Service', 'service', 'Services'], ['Material', 'material', 'Materials'], ['Equipment', 'equipment', 'Equipment'],
      ['Asset', 'asset', 'Asset'], ['Admin', 'admin', 'Admin']];
    var TAXES = ['Florida Sales Tax 7%', 'Hillsborough County Tax 7.5%', 'Tax exempt 0%'];
    var typeSel = fjSelect($('[data-cisel="type"]', root), TYPES.map(function (x) { return x[0]; }), 'Select type');
    var taxSel = fjSelect($('[data-cisel="tax"]', root), TAXES, 'Select tax profile');
    taxSel.set(TAXES[0]);
    var taxable = true;
    function price() {
      var v = parseFloat(String(F('price').value).replace(/[^0-9.]/g, ''));
      return isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : NaN;
    }
    function paint() {
      var box = chk.firstElementChild;
      box.className = taxable ? 'mif' : 'mi';
      box.textContent = taxable ? 'check_box' : 'check_box_outline_blank';
      chk.classList.toggle('on', taxable);
      $('[data-citaxwrap]', root).hidden = !taxable;
      var pr = price();
      if (subVal) subVal.textContent = fmt(isFinite(pr) ? pr : 0);
      saveBtn.classList.toggle('fg-off', !(norm(F('name').value) && typeSel.get() && isFinite(pr)));
    }
    chk.addEventListener('click', function (ev) { ev.stopPropagation(); taxable = !taxable; paint(); });
    root.addEventListener('input', paint);
    root.addEventListener('change', paint);
    var seq = 0;
    ACT.customItemSave = function () {
      var name = norm(F('name').value), pr = price();
      var ty = TYPES.filter(function (x) { return x[0] === typeSel.get(); })[0];
      var desc = norm(F('desc').value), note = norm((F('note') || {}).value || '');
      if (!name) { toast('Give the item a name', 'info'); F('name').focus(); return; }
      if (!ty) { toast('Pick the item’s type', 'info'); return; }
      if (!isFinite(pr)) { toast('Enter the item’s price', 'info'); F('price').focus(); return; }
      seq++;
      var pct = taxable ? parseFloat((/([\d.]+)%/.exec(taxSel.get()) || [0, 0])[1]) || 0 : 0;
      var it = { sku: 'PB-' + (9000 + seq), name: name, desc: desc, price: pr,
        cat: 'Custom', type: ty[1], labor: 0, qty: 1, taxPct: pct, note: note };
      CATALOG_ROWS.push([name, desc, it.price, ty[2]]);
      catalogAddRow([name, desc, it.price, ty[2]]);
      var where = 'the option';
      if (catalogTarget === 'job' && JOBS[jobIdx]) {
        var c = {}; for (var k in it) c[k] = it[k];
        c.from = 'manual';
        JOBS[jobIdx].items = mergeItems(JOBS[jobIdx].items || [], [c]);
        saveJobs();
        renderJobItems();
        where = 'the job';
      } else {
        optionItems.push(it);
        renderOptionItems();
      }
      ['name', 'desc', 'price', 'note'].forEach(function (k) { if (F(k)) F(k).value = ''; });
      typeSel.set(''); taxSel.set(TAXES[0]); taxable = true;
      paint();
      queued('Price book');
      back();
      toast(name + ' saved to the price book · added to ' + where, 'library_add');
    };
    paint();
  })();

  /* =========================================================
     Completion sign-off (OD-12): the customer signs on this device; the
     button stays grey until they have.
     ========================================================= */
  var signoffPad = null;
  (function () {
    var btn = byId('soDone');
    signoffPad = signaturePad('signoff', 'Customer signs off here', function () {
      var w = byId('soWhen'); if (w) w.textContent = stamp();
      if (btn) { btn.style.background = '#16A34A'; btn.style.color = '#fff'; }
    });
  })();
  function openSignoff() {
    var j = JOBS[jobIdx] || {};
    if (signoffPad) signoffPad.clear();
    var btn = byId('soDone'); if (btn) { btn.style.background = '#EDF0F5'; btn.style.color = '#A9B4C2'; }
    var w = byId('soWhen'); if (w) w.textContent = 'Not signed';
    var nm = byId('soJob'); if (nm) nm.textContent = (jobNo(j) ? jobNo(j) + ' · ' : '') + (j.name || 'Job');
    var wt = byId('soWhat'); if (wt) wt.textContent = [stamp().split(',').slice(0, 2).join(','), j.addr, 'Technician: Marek Stroz'].filter(Boolean).join(' · ');
    // M8-3 (#53): the work done — the job's lines — and its total
    var ls = byId('soLines');
    if (ls) {
      var rows = invoiceRows(j);
      ls.innerHTML = rows.map(function (r) {
        return '<div style="display:flex;justify-content:space-between;gap:10px;padding:5px 0;font:400 13.5px/1.35 Geist;color:#546478"><span>' +
          r.name.replace(/[<>&]/g, '') + '</span><span style="font-weight:600;color:#1A2332;white-space:nowrap">' + (r.price < 0 ? '−' + fmt(-r.price) : fmt(r.price)) + '</span></div>';
      }).join('') + '<div style="display:flex;justify-content:space-between;padding:8px 0 0;margin-top:4px;border-top:1px solid #EDF0F5;font:600 15px/1 Geist"><span>Total</span><span>' + fmt(jobAmount(j)) + '</span></div>';
    }
    var sg = byId('soSigner'); if (sg) sg.value = j.name || '';
    go('signoff', 'push');
  }

  /* =========================================================
     Language, app lock and devices (PRD 776). English and Spanish ship in
     the first release and the technician picks on the phone; the app asks
     for the PIN, or a fingerprint, after five minutes idle.
     ========================================================= */
  var LANGS = ['English', 'Español'];
  var lang = recall('lang', 0);
  (function () {
    var list = byId('langList'); if (!list) return;
    LANGS.forEach(function (l, i) { list.appendChild(pickRow(i, i === 0, l, i ? 'Spanish' : '', 'lang')); });
    function paint() {
      paintTicks(list, 'lang', lang);
      var n = byId('langNote'); if (n) n.textContent = (LANGS[lang] || LANGS[0]) + ' \u00b7 set by your company';
    }
    list.addEventListener('click', function (ev) {
      var r = ev.target.closest('[data-lang]'); if (!r) return;
      ev.stopPropagation();
      lang = +r.dataset.lang; remember('lang', lang);
      paint();
      toast(lang ? 'Idioma: Español — this prototype’s text stays in English' : 'Language: English', 'language');
    }, true);
    paint();
  })();

  var LOCK_AFTER_MS = 5 * 60 * 1000;
  var lastTouch = Date.now();
  var pinTyped = '';
  ['pointerdown', 'keydown'].forEach(function (e) { document.addEventListener(e, function () { lastTouch = Date.now(); }, true); });
  function lockApp() {
    if (curPage() === 'applock') return;
    pinTyped = ''; paintPin();
    go('applock', 'modal');
  }
  function unlockApp(how) {
    if (curPage() !== 'applock') return;
    pinTyped = '';
    lastTouch = Date.now();
    back();
    toast(how === 'bio' ? 'Unlocked with fingerprint' : 'Unlocked', 'lock_open');
  }
  function paintPin() {
    var dots = byId('pinDots'); if (!dots) return;
    dots.innerHTML = '';
    for (var i = 0; i < 4; i++) {
      var d = document.createElement('span');
      d.setAttribute('style', 'width:14px;height:14px;border-radius:7px;border:2px solid #9DB4D6;background:' + (i < pinTyped.length ? '#9DB4D6' : 'transparent'));
      dots.appendChild(d);
    }
  }
  (function () {
    var pad = byId('pinPad'); if (!pad) return;
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].forEach(function (k) {
      var b = document.createElement('div');
      if (k) { b.dataset.tap = '1'; b.dataset.pin = k; }
      b.setAttribute('style', 'height:72px;display:flex;align-items:center;justify-content:center;border-radius:36px;' +
        'font:500 24px/1 Geist;color:#fff;' + (k && k !== '⌫' ? 'background:rgba(255,255,255,.10)' : ''));
      b.textContent = k;
      pad.appendChild(b);
    });
    pad.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-pin]'); if (!b) return;
      ev.stopPropagation();
      var k = b.dataset.pin;
      pinTyped = k === '⌫' ? pinTyped.slice(0, -1) : (pinTyped + k).slice(0, 4);
      paintPin();
      if (pinTyped.length === 4) setTimeout(function () { unlockApp('pin'); }, 150);
    }, true);
    paintPin();
  })();
  ACT.lockNow = function () { lockApp(); };
  /* M1-9: the data on the phone is encrypted; the phone's own screen lock is
     what keeps it from whoever picks the phone up. A phone without one is
     told once — Open settings or Later — and work is never blocked. */
  ACT.demoNoScreenLock = function () {
    if (recall('lockNudged', false)) { toast('Already told once on this phone — it is not asked again', 'screen_lock_portrait'); return; }
    remember('lockNudged', true);
    confirmSheet({ title: 'Set a screen lock on this phone', text: 'It protects your customers’ data if the phone is lost. Vision 360 keeps working either way.', ok: 'Open settings', alt: 'Later', neutral: true,
      onOk: function () { toast('Phone settings · Security · Screen lock', 'settings'); },
      onAlt: function () { toast('OK — it won’t ask again', 'schedule'); } });
  };
  /* Story 15 (9587): "sign in again". After 7 days without the server, or the
     clock moved back while offline — "Connect and sign in again". After the
     server refused the session — "Your session has ended". Either way the
     email is locked to the same person while changes wait, and nothing
     captured is lost: it is sent right after sign-in. */
  ACT.demoSignInAgain = function (el) {
    var ended = el && el.dataset && el.dataset.why === 'ended';
    var n = (typeof net !== 'undefined' && net.queue) ? net.queue : 3;
    var set = function (id, v) { var e = byId(id); if (e) e.textContent = v; };
    set('sa-title', ended ? 'Your session has ended' : 'Connect and sign in again');
    set('sa-text', ended ? 'Sign in again to keep working. This happens after a password change, when the office signs this phone out, or after 30 days without signing in.' : "You've been offline for more than 7 days. Connect to the internet and sign in to keep working.");
    set('sa-icon', ended ? 'logout' : 'cloud_off');
    set('sa-qn', n + (n === 1 ? ' change' : ' changes'));
    var ic = byId('sa-ic'); if (ic) ic.style.background = ended ? '#EBF0F8' : '#FEF3E2';
    var ii = byId('sa-icon'); if (ii) ii.style.color = ended ? '#4A6FA5' : '#B45309';
    go('signin-again', 'root');
  };
  ACT.signInAgain = function () {
    if (typeof net !== 'undefined' && !net.online) { toast('No connection — connect to the internet to sign in', 'cloud_off'); return; }
    var n = (typeof net !== 'undefined' && net.queue) ? net.queue : 3;
    go('home', 'root');
    toast('Signed in · ' + n + (n === 1 ? ' change' : ' changes') + ' sent', 'cloud_done');
  };
  ACT.unlockBio = function () { unlockApp('bio'); };
  /* Decision 29.10 (M1-9): the app has no PIN of its own — the phone's
     screen lock protects it — so it never locks itself after idle time and
     More has no App lock. The lock screen above stays unused. */

  /* =========================================================
     A salaried technician's day (OD-16). Pay is not by the job, but
     payroll still wants the day's start and end — Marek, Oct 21: "salary
     still clock in, clock out". Home carries the two buttons for them;
     an hourly technician's clock is the job's own.
     ========================================================= */
  var salaried = tsPayType !== 'hourly';
  var day = recall('day', { start: '', end: '', startMs: 0 });
  var dayCards = [];
  (function () {
    ['home', 'home-active'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      var sc = $('.sc', root); if (!sc) return;
      var card = document.createElement('div');
      card.setAttribute('style', 'display:flex;align-items:center;gap:12px;background:#fff;border:1px solid #DDE3EE;' +
        'border-radius:12px;padding:13px 14px;margin-bottom:14px');
      card.innerHTML = '<span class="mi" style="font-size:22px;color:#4A6FA5">schedule</span>' +
        '<div style="flex:1;min-width:0"><div style="font:600 15px/1.2 Geist">Your day</div>' +
        '<div data-daysub style="font:400 12.5px/1.35 Geist;color:#8A97A8;margin-top:4px"></div></div>' +
        '<div data-act="dayToggle" data-tap="1" data-daybtn style="height:40px;padding:0 14px;display:flex;align-items:center;gap:6px;border-radius:9px;font:600 14px/1 Geist"></div>';
      sc.insertBefore(card, sc.firstElementChild);
      dayCards.push(card);
    });
    paintDay();
  })();
  function paintDay() {
    var running = !!day.start && !day.end;
    dayCards.forEach(function (c) {
      toggleDisplay(c, false);   // Nov 5: Start day / End day belongs to the timesheet — Pro
      $('[data-daysub]', c).textContent = running ? 'Day started ' + day.start + ' · salaried'
        : day.end ? 'Day ended ' + day.end + ' · started ' + day.start : 'Salaried · start your day when you begin work';
      var b = $('[data-daybtn]', c);
      b.innerHTML = '<span class="mi" style="font-size:18px">' + (running ? 'stop_circle' : 'play_circle') + '</span>' + (running ? 'End day' : 'Start day');
      b.style.background = running ? '#fff' : '#4A6FA5';
      b.style.color = running ? '#DC2626' : '#fff';
      b.style.border = running ? '1px solid #F3C4C4' : '0';
    });
    var n = byId('salariedNote');
    if (n) n.textContent = 'Demo: pay type — ' + { hourly: 'Hourly', salary: 'Salary', daily: 'Daily rate' }[tsPayType] + ' · tap to change';
  }
  ACT.dayToggle = function (force) {
    var t = clockNow();
    /* M9-4 (#93): ending the day with a job on the clock pauses that job */
    if (day.start && !day.end && force !== true && (state.onsite || state.enroute) && mineRunning()) {
      var j = JOBS[runIdx >= 0 ? runIdx : jobIdx] || {};
      confirmSheet({
        title: 'End day?',
        text: jobNo(j) + ' will be paused at ' + t + '.',
        ok: 'End day', danger: true,
        onOk: function () {
          if (state.onsite) ACT.pauseJob(); else ACT.enroute();
          ACT.dayToggle(true);
        }
      });
      return;
    }
    if (day.start && !day.end) {
      day.end = t;
      toast('Day ended at ' + t + ' · ' + hm((Date.now() - day.startMs) / 1000) + ' recorded for payroll', 'stop_circle');
    } else {
      day = { start: t, end: '', startMs: Date.now() };
      toast('Day started at ' + t, 'play_circle');
    }
    remember('day', day);
    queued('Timesheet');
    paintDay();
  };
  /* M3-12 (#35): a warranty technician also sees the jobs booked for them
     that the office has not dispatched yet — listed, but not to be driven
     to or started until they are. */
  var warrantyTech = recall('warrantyTech', false);
  ACT.demoAdjust = function () {
    canAdjust = !canAdjust; remember('canAdjust', canAdjust);
    paintAdjust();
    var n = byId('adjustNote'); if (n) n.textContent = canAdjust ? 'Demo: technician without Adjust price' : 'Demo: Adjust price is off · tap to give it back';
    toast(canAdjust ? 'Adjust price on — new price, discounts and coupons allowed' : 'Adjust price off — the price stays the list price', 'sell');
  };
  setTimeout(function () { var n = byId('adjustNote'); if (n && !canAdjust) n.textContent = 'Demo: Adjust price is off · tap to give it back'; }, 0);
  var upcomingBox = null;
  function paintUpcoming() {
    var root = byId('home'), sc = root && $('.sc', root); if (!sc) return;
    if (!upcomingBox) {
      var head = sel(root, 'Next jobs')[0] || sel(root, 'Current job')[0];
      var block = head; while (block && block.parentElement !== sc) block = block.parentElement;
      upcomingBox = document.createElement('div');
      upcomingBox.setAttribute('style', 'margin:4px 0 14px');
      var BTN = 'flex:1;height:42px;display:flex;align-items:center;justify-content:center;gap:6px;border-radius:9px;font:600 14px/1 Geist;background:#F4F6F9;color:#A9B4C2;border:1px solid #E3E8EF';
      upcomingBox.innerHTML = '<div style="font:600 17px/1.2 Geist;margin:0 0 10px">Upcoming</div>' +
        '<div style="background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:14px">' +
        '<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><div style="font:600 16px/1.25 Geist">Maria Lopez</div>' +
        '<span style="font:600 11.5px/1 Geist;color:#8A6114;background:#FEF3E2;border-radius:5px;padding:5px 7px;white-space:nowrap">Not dispatched yet</span></div>' +
        '<div style="font:400 13.5px/1.4 Geist;color:#546478;margin-top:5px">Warranty · compressor replacement · Mon, Dec 15, 9:00 AM</div>' +
        '<div style="font:400 13px/1.4 Geist;color:#8A97A8;margin-top:3px">10512-J105 · 2207 W Platt St, Tampa, FL 33606</div></div>';  // call 11.11: no action buttons
      upcomingBox.addEventListener('click', function (ev) {
        if (!ev.target.closest('[data-undisp]')) return;
        ev.stopPropagation();
        toast('Not dispatched yet — the office dispatches it before you can go', 'schedule');
      }, true);
    }
    // under the Next jobs card, not between the heading and its card
    // the job card is moved around under its heading; the empty state stays after it
    var anchor = $$('*', sc).filter(function (e) { return !e.children.length && /^No jobs dispatched/.test(norm(e.textContent)); })[0];
    while (anchor && anchor.parentElement !== sc) anchor = anchor.parentElement;
    // the Next jobs card is one block now (Figma 12.12): Upcoming goes under it
    if (anchor && anchor.classList.contains('fh-next')) { if (anchor.nextSibling !== upcomingBox) sc.insertBefore(upcomingBox, anchor.nextSibling); }
    else if (anchor) { if (anchor.previousSibling !== upcomingBox) sc.insertBefore(upcomingBox, anchor); }
    else if (!upcomingBox.parentElement) sc.appendChild(upcomingBox);
    toggleDisplay(upcomingBox, warrantyTech);
    var n = byId('warrantyNote');
    if (n) n.textContent = warrantyTech ? 'Demo: showing a warranty technician · tap to undo (M3-12)' : 'Demo: show as a warranty technician (M3-12)';
  }
  /* Nov 5: for the demo — a draft estimate with the three ready options
     (A, B, C) on the current job, so the options list can be shown without
     building one first. Gone once a real option was saved; Reset demo data
     brings it back. */
  ACT.demoEstimate = function () {
    if (estSeedCleared || state.est !== 'none') {
      if (state.est !== 'none') { toast('This job already has an estimate', 'info'); return; }
      estSeedCleared = false; remember('seedCleared', false); addedOptions = []; remember('addedOptions', []); estSeedDeleted = []; rebuildOptions();
    }
    var j = JOBS[jobIdx];
    if (j && !j.estType) { j.estType = 'Repair'; }
    if (j && !j.estNo) { j.estNo = nextDocNo(j, 'E'); }
    saveJobs();
    if (state.est === 'none') { state.est = 'draft'; remember('state', state); }
    paintOptions();
    go('est-draft', 'root');
    toast('Draft estimate with 3 options on ' + (j ? jobNo(j) : 'the job'), 'request_quote');
  };
  ACT.demoWarranty = function () {
    warrantyTech = !warrantyTech; remember('warrantyTech', warrantyTech);
    paintUpcoming();
    toast(warrantyTech ? 'Home lists Upcoming warranty jobs that are not dispatched yet' : 'Back to a regular technician', 'verified_user');
  };
  paintUpcoming();
  ACT.toggleSalaried = function () {
    tsPayType = { hourly: 'salary', salary: 'daily', daily: 'hourly' }[tsPayType] || 'hourly';
    remember('payType', tsPayType);
    salaried = tsPayType !== 'hourly'; remember('salaried', salaried);
    paintDay(); paintClock();
    toast(tsPayType === 'salary' ? 'Salary · ' + fmt(PAY.salary) + ' a week — Home shows Start day / End day'
      : tsPayType === 'daily' ? 'Daily rate · ' + fmt(PAY.daily) + ' a day — Home shows Start day / End day'
        : 'Back to an hourly technician', 'badge');
  };

  /* The job's General tab kept the board's customer — "Johnson, Randy",
     his contact, his start time and his address — whichever job was open,
     so Job Details on Brent Kenzie in History read as Randy's job. It is
     painted from the job that is open (M4: the job tapped is the one shown). */
  (function () {
    var root = byId('job-general'); if (!root) return;
    var nameEl = sel(root, 'Johnson, Randy')[0];
    var refs = {
      contact: valueFor(root, 'Contact'), when: valueFor(root, 'Start date & time'),
      brief: valueFor(root, 'Brief description'), type: valueFor(root, 'Type'),
      callback: valueFor(root, 'Callback'),
      addr: valueFor(root, 'Work address') || valueFor(root, 'Service address')
    };
    if (!nameEl || !refs.contact || !refs.addr) { MISS.push('job-general :: customer'); return; }
    // M3-7: the service address opens Google Maps, here as on the card
    refs.addr.dataset.tap = '1'; refs.addr.dataset.maps = '1';
    refs.addr.style.cursor = 'pointer'; refs.addr.style.color = '#4A6FA5';
    refs.addr.setAttribute('role', 'link');
    refs.addr.addEventListener('click', function (ev) { ev.stopPropagation(); openMaps((JOBS[jobIdx] || {}).addr); }, true);
    var lastFirst = function (n) { var p = String(n || '').split(' '); return p.length > 1 ? p.slice(1).join(' ') + ', ' + p[0] : n; };
    var paintGeneral = function () {
      var j = JOBS[jobIdx]; if (!j) return;
      // a visit opened from a History card is that past visit, dated as the card is
      var c = viewPast && viewPast.card;
      var time = String(j.when).split(', ').pop();
      nameEl.textContent = j.name;                  // Figma 12.12: "Randy Johnson"
      /* M4-1b (#38): the contact is a link, blue as the phone on the Home
         card, and a tap opens the dialer with the contact's number */
      refs.contact.textContent = '';
      var tel = document.createElement('a');
      tel.dataset.tel = '1';
      tel.href = 'tel:+1' + String(j.phone || '').replace(/\D/g, '');
      tel.setAttribute('aria-label', 'Call ' + j.name + ' ' + (j.phone || ''));
      tel.setAttribute('style', 'color:#4A6FA5;text-decoration:none');
      tel.textContent = j.name;
      refs.contact.appendChild(tel);
      // M4-13 (#58): the row names whose history it opens
      var hrow = $$('[data-go="cust-jobs"]', root).filter(function (e) { return byIcon(e, 'history').length; })[0], hsub = hrow && $('span span', hrow);
      if (hsub) hsub.textContent = j.newCust ? 'New customer · no jobs here before' : custHist(j).length + ' earlier jobs for ' + j.name;
      if (hrow) { if (j.newCust) { hrow.removeAttribute('data-go'); hrow.dataset.toast = 'No earlier jobs for ' + j.name + ' — this is the first one'; } else { hrow.dataset.go = 'cust-jobs'; delete hrow.dataset.toast; } }
      var jchip = $$('span,div', root).filter(function (e) { return !e.children.length && /^\d+ jobs?$/i.test(norm(e.textContent)); })[0];
      if (jchip) { var nj = custJobCount(j); jchip.textContent = nj + (nj === 1 ? ' job' : ' jobs'); }
      paintCustHead(j);
      // More → Current job names the job in hand by its number
      var cur = byId('moreCurJob'), live = viewPast ? JOBS[viewPast.idx] : j;
      if (cur && live) cur.textContent = live.name + ' · ' + jobNo(live);
      if (refs.when) refs.when.textContent = c ? c.when + ', ' + time : j.when;
      if (refs.brief) refs.brief.textContent = c ? c.brief : j.brief;
      if (refs.type) refs.type.textContent = c ? c.type : j.type;
      // M4-1 / M4-17: "Yes" when the company's Callback item is on the job,
      // otherwise "No" — the design's "N/A" is not used
      if (refs.callback) refs.callback.textContent = (j.items || []).some(function (it) {
        return it.sku === 'CALLBACK' || /^callback$/i.test(norm(it.name || ''));
      }) ? 'Yes' : 'No';
      var cut = j.addr.indexOf(', ');
      refs.addr.textContent = '';
      refs.addr.appendChild(document.createTextNode(cut > 0 ? j.addr.slice(0, cut + 1) : j.addr));
      if (cut > 0) { refs.addr.appendChild(document.createElement('br')); refs.addr.appendChild(document.createTextNode(j.addr.slice(cut + 2))); }
    };
    var prev = paintJob;
    paintJob = function () { prev(); paintGeneral(); };
    paintGeneral();
  })();

  /* =========================================================
     M3-4 — the start check. "Getting your location…" with Cancel; a good
     fix within 100 ft (+50 ft GPS slack, A8) starts the job; a good fix
     further away is blocked with only Open in Maps; no fix in 30 s, or an
     address with no map location, offers Call your manager (Ask office to start is Pro).
     The demo: Start right after En route has arrived; without it the phone
     is where the card says; Joseph Lane's street never gives a fix; Maria
     Gomez's address has no point on the map.
     ========================================================= */
  var locToken = 0;
  /* Nov 5: "Ask office to start" is Pro. In MVP the tech calls the manager,
     who starts the job on the board. */
  function callManagerToStart() { closeOverlays(true); toast('Calling your manager — they start the job on the board', 'call'); }
  function clockNow() { return new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); }
  function locateThenStart() {
    var j = JOBS[jobIdx] || {}, token = ++locToken;
    var arrived = state.enroute && runIdx === jobIdx;
    confirmSheet({
      title: 'Getting your location…', text: 'Checking where you are against the service address.',
      ok: null, alt: null,
      onCancel: function () { locToken++; }         // nothing changes, nothing is queued
    });
    var noFix = j.gps === 'nofix' && !arrived, noMap = j.gps === 'nomap';
    setTimeout(function () {
      if (token !== locToken) { switchTo = -1; return; }
      var keeps = switchTo === jobIdx && runIdx > -1 && runIdx !== jobIdx ? ' ' + (JOBS[runIdx] || {}).name + '’s job keeps running.' : '';
      if (!(arrived && !noMap && !noFix)) switchTo = -1;
      if (noMap) {
        confirmSheet({ title: 'This address has no map location',
          text: 'Start checks where you are against the service address, and this one has no point on the map. Call your manager — they start the job on the board.' + keeps,
          ok: 'Call your manager', alt: null, onOk: callManagerToStart });
        return;
      }
      if (noFix) {
        confirmSheet({ title: 'No GPS fix',
          text: 'The phone could not tell closely enough where you are. Call your manager — they start the job on the board.' + keeps,
          ok: 'Call your manager', alt: null, onOk: callManagerToStart });
        return;
      }
      if (arrived) { closeOverlays(true); beginJob(); return; }
      var miles = jobAwayMiles();
      var far = miles < 0.2 ? Math.round(miles * 5280) + ' ft' : (Math.round(miles * 10) / 10) + ' miles';
      confirmSheet({ title: 'You’re ' + far + ' from the address. Start works within ' + START_RADIUS_FT + ' ft.',
        text: (j.addr || '') + '.' + keeps, ok: 'Open in Maps', alt: null, icon: 'location_on', primary: true,
        onOk: function () { openMaps(j.addr); } });
    }, noFix ? 30000 : 1400);
  }

  /* =========================================================
     M2-8 — the Sync screen, and what a job says while something of it
     is waiting. The strip and More's card open the same screen.
     ========================================================= */
  // the last queued item gets the words the screen shows for it
  function queuedFix(label) { var q = syncQ[syncQ.length - 1]; if (q && !net.online) q.what = label; paintSync(); }
  if (netbar) {
    netbar.style.cursor = 'pointer';
    netbar.addEventListener('click', function () {
      if (/^(splash|login|forgot|otp|newpass)$/.test(curPage() || '')) return;
      if (curPage() !== 'sync') go('sync', 'push');
    });
  }
  ACT.sendNow = function () {
    if (!net.online) { toast('No connection — everything sends by itself when you’re back', 'cloud_off'); return; }
    if (waitingTotal()) { goOnline(); return; }
    // nothing to push: a pull, and the time moves
    markSynced(); paintNet();
    toast('Up to date', 'cloud_done');
  };
  function paintSync() {
    var body = byId('syncBody'); if (!body) return;
    var st = syncState(), n = waitingTotal();
    var html = '<div class="card" style="display:flex;align-items:center;gap:12px;padding:15px;margin-bottom:16px">' +
      '<span class="mi" style="font-size:26px;color:' + (st.tone === 'warn' ? '#D97706' : st.tone === 'ok' ? '#16A34A' : st.tone === 'bad' ? '#DC2626' : '#4A6FA5') + '">' + st.icon + '</span>' +
      '<div style="flex:1"><div style="font:600 16px/1.3 Geist">' + (n || openIssues() || net.syncing ? esc(st.text) : 'Everything is sent') + '</div>' +
      '<div style="font:400 13px/1.4 Geist;color:#546478;margin-top:3px">Last sync Today ' + esc(lastSyncAt) + '</div></div></div>';
    if (notApplied.length) {
      html += '<div style="display:flex;align-items:center;gap:7px;font:600 12px/1 Geist;letter-spacing:.07em;color:#DC2626;text-transform:uppercase;margin:0 0 9px">' +
        '<span style="width:17px;height:17px;border-radius:50%;background:#DC2626;color:#fff;display:inline-flex;align-items:center;justify-content:center;font:700 12px/1 Geist;letter-spacing:0">!</span>' +
        notApplied.length + ' not applied</div>' +
        '<div style="font:400 12.5px/1.5 Geist;color:#546478;margin:-2px 0 10px">The office changed the same thing later, so the office&rsquo;s version stays. Redo sends yours again; Dismiss keeps the office&rsquo;s.</div>';
      notApplied.forEach(function (c, k) {
        var j = JOBS[c.job] || {};
        html += '<div class="card" style="padding:13px 14px;margin-bottom:10px;border:1px solid #F5C2C2">' +
          '<div style="font:600 14.5px/1.3 Geist">' + esc((jobNo(j) ? jobNo(j) + ' · ' : '') + (j.name || 'Job')) + '</div>' +
          naRow('You', c.you, c.youAt + ' · offline') +
          naRow('Office', c.office, c.by + ' · ' + c.officeAt) +
          '<div style="display:flex;gap:8px;margin-top:12px">' +
            '<button class="btn" data-act="naRedo" data-n="' + k + '" style="flex:1;height:40px;font-size:14px">Redo</button>' +
            '<button class="btn sec" data-act="naDismiss" data-n="' + k + '" style="flex:1;height:40px;font-size:14px;background:#fff;color:#1A2332;border:1px solid #DDE3EE">Dismiss</button>' +
          '</div></div>';
      });
    }
    if (notSent.length) {
      html += '<div style="font:600 12px/1 Geist;letter-spacing:.07em;color:' + (notSent.some(function (x) { return !x.handled; }) ? '#DC2626' : '#8A97A8') + ';text-transform:uppercase;margin:16px 0 9px">Not sent</div>';
      notSent.forEach(function (x, k) {
        var j = JOBS[x.job] || {};
        html += '<div class="card" style="padding:13px 14px;margin-bottom:10px;' + (x.handled ? '' : 'border:1px solid #F5C2C2') + '">' +
          '<div style="font:600 14.5px/1.3 Geist">' + esc(x.label || ((jobNo(j) ? jobNo(j) + ' · ' : '') + (j.name || 'Job'))) + '</div>' +
          '<div style="font:500 13.5px/1.45 Geist;color:#1A2332;margin-top:6px">' + esc(x.what) + '</div>' +
          (x.handled
            ? '<div style="display:flex;align-items:center;gap:6px;margin-top:8px;font:600 13px/1.3 Geist;color:#16A34A"><span class="mi" style="font-size:18px">check_circle</span>Handled by the office</div>' +
              '<div style="font:400 12px/1.4 Geist;color:#8A97A8;margin-top:3px">' + esc(x.handledNote) + '</div>'
            : x.kind === 'refused'
              ? '<div style="font:400 13px/1.45 Geist;color:#B42318;margin-top:4px">' + esc(x.reason) + '</div>'
            : x.kind === 'file'
              ? '<div style="font:400 13px/1.45 Geist;color:#B42318;margin-top:4px">' + esc(x.reason) + '</div>' +
                '<div style="display:flex;align-items:center;gap:6px;margin-top:8px;font:500 12.5px/1.3 Geist;color:#546478"><span class="mi" style="font-size:17px">smartphone</span>Kept on your phone</div>'
            : '<div style="font:400 13px/1.45 Geist;color:#B42318;margin-top:4px">' + esc(x.reason) + '</div>' +
              '<button class="btn" data-act="nsCall" data-n="' + k + '" style="margin-top:12px;height:40px;font-size:14px"><span class="mi" style="font-size:18px">call</span>Call office</button>' +
              '<div data-tap="1" data-act="nsHandled" data-n="' + k + '" style="text-align:center;margin-top:10px;color:#8A97A8;font:500 12.5px/1 Geist">Demo: the office sorts it out</div>') +
          '</div>';
      });
    }
    if (n) {
      html += '<div style="font:600 12px/1 Geist;letter-spacing:.07em;color:#8A97A8;text-transform:uppercase;margin:0 0 9px">Waiting</div>';
      var byJob = {};
      syncQ.forEach(function (q) { (byJob[q.job] = byJob[q.job] || []).push(q.what); });
      if (upPending && upJob > -1) (byJob[upJob] = byJob[upJob] || []).push(upPending + ' ' + plural(upPending));
      var dpw = n - syncQ.length - upPending;      // the upload demo's photos and video
      if (dpw > 0) (byJob[jobIdx] = byJob[jobIdx] || []).push(dpw + (dpw === 1 ? ' upload' : ' uploads'));
      Object.keys(byJob).forEach(function (k) {
        var j = JOBS[+k] || {}, seen = {}, parts = [];
        byJob[k].forEach(function (w) { seen[w] = (seen[w] || 0) + 1; });
        Object.keys(seen).forEach(function (w) { parts.push(w + (seen[w] > 1 ? ' ×' + seen[w] : '')); });
        html += '<div class="card" style="padding:13px 14px;margin-bottom:10px">' +
          '<div style="font:600 14.5px/1.3 Geist">' + esc((jobNo(j) ? jobNo(j) + ' · ' : '') + (j.name || 'Job')) + '</div>' +
          '<div style="font:400 13px/1.5 Geist;color:#546478;margin-top:4px">' + esc(parts.join(' · ')) + '</div></div>';
      });
      // M11-7's queue health is a section of this screen, not a second one
      var oldest = syncQ.length ? Math.max(0, Math.round((Date.now() - syncQ[0].at) / 60000)) : 0;
      html += '<div style="font:600 12px/1 Geist;letter-spacing:.07em;color:#8A97A8;text-transform:uppercase;margin:16px 0 9px">Queue health</div>' +
        '<div class="card" style="overflow:hidden">' +
        row('Changes waiting', String(syncQ.length)) + row('Photos and files waiting', String(n - syncQ.length)) +
        row('Oldest waiting', syncQ.length ? (oldest ? oldest + ' min ago' : 'Just now') : '—') +
        row('Last successful sync', 'Today ' + lastSyncAt, true) + '</div>';
    }
    if (syncDemo && !net.online) html += '<div data-tap="1" data-act="demoSyncOnline" style="display:flex;align-items:center;justify-content:center;gap:8px;margin-top:14px;color:#8A97A8;font:500 13px/1 Geist">' +
      '<span class="mi" style="font-size:17px;color:#A9B4C2">wifi</span>Demo: Tom walks outside &middot; back online</div>';
    body.innerHTML = html;
    function naRow(who, what, meta) {
      return '<div style="display:flex;gap:10px;margin-top:9px"><span style="flex:none;width:48px;font:600 12px/1.5 Geist;color:#8A97A8;text-transform:uppercase;letter-spacing:.05em">' + who + '</span>' +
        '<div style="flex:1;font:400 13.5px/1.45 Geist;color:#1A2332">' + esc(what) + '<div style="font:400 12px/1.4 Geist;color:#8A97A8;margin-top:2px">' + esc(meta) + '</div></div></div>';
    }
    function row(l, v, last) {
      return '<div style="display:flex;justify-content:space-between;padding:13px 15px;' + (last ? '' : 'border-bottom:1px solid #EDF0F5;') +
        'font:500 14px/1 Geist;color:#546478"><span>' + l + '</span><span style="font-weight:600;color:#1A2332">' + esc(v) + '</span></div>';
    }
    function esc(t) { return String(t).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }
  }
  /* M2-8 demo: Tom in a basement. Offline · 5 waiting, 2 on this job's card;
     outside it counts Sending 2 of 5 → All sent; two things the office
     changed meanwhile come back as "2 not applied" with Redo / Dismiss. */
  function demoJobs() {
    var a = jobIdx < JOBS.length ? jobIdx : (openJobs()[0] || 0);
    var b = openJobs().filter(function (i) { return i !== a; })[0];
    if (b === undefined) b = (a + 1) % JOBS.length;
    return [a, b];
  }
  function demoConflicts() {
    var ab = demoJobs();
    // Tom set 2 offline at 9:00, Helen set 3 in the office at 10:00 — the later one stays
    return [
      { job: ab[0], you: 'Capacitor 45/5 MFD · quantity 2', youAt: '9:00 AM', office: 'Capacitor 45/5 MFD · quantity 3 (this one stays)', by: 'Helen Park, office', officeAt: '10:00 AM',
        redo: 'Sent again · quantity is 2', dismiss: 'Kept the office’s · quantity 3' }
    ];
  }
  function demoNotSent() {
    var ab = demoJobs();
    return [{ job: ab[1], what: 'Payment $250.00 cash', reason: 'The server didn’t take it: the invoice is already paid in full in the office.',
      handled: false, handledNote: 'The office recorded the cash as a deposit on the next visit · Helen Park · just now' }];
  }
  ACT.demoSync = function () {
    var ab = demoJobs(), t = Date.now() - 40 * 60000;
    jobIdx = ab[0];
    if (net.online) { net.online = false; net.syncing = false; paintCardAvailability(); }
    notApplied = []; notSent = [];
    syncQ = [
      { job: ab[0], what: 'Quantity · Capacitor 45/5 MFD → 2', at: t },
      { job: ab[0], what: 'Status · Work done', at: t + 6e4 },
      { job: ab[1], what: 'Photo 3 of 12 (40%)', at: t + 12e4 },
      { job: ab[1], what: 'Field note', at: t + 18e4 },
      { job: ab[1], what: 'Payment $250.00 cash', at: t + 24e4 }
    ];
    net.queue = syncQ.length;
    syncDemo = true;
    paintNet(); paintDemoNet();
    closeOverlays && closeOverlays(true);
    go(homeScreen(), 'root');
    toast('Tom is in a basement · tap the strip for Sync', 'cloud_off');
  };
  function issuesMaybeDone() { if (!openIssues()) { net.sentFlash = true; flashThenHide(2200); } paintNet(); }
  ACT.nsCall = function (el) {
    ACT.callDispatch();
    var x = notSent[+el.dataset.n];
    // demo: the office sorts it out a few seconds after the call
    setTimeout(function () { if (x && !x.handled) { x.handled = true; issuesMaybeDone(); toast('The office handled the payment', 'check_circle'); } }, 4000);
  };
  ACT.nsHandled = function (el) { var x = notSent[+el.dataset.n]; if (x) { x.handled = true; issuesMaybeDone(); } };
  ACT.demoSyncOnline = function () { window.dispatchEvent(new Event('online')); paintDemoNet(); };
  function paintDemoSync() { paintSync(); }
  function naResolve(el, redo) {
    var c = notApplied[+el.dataset.n]; if (!c) return;
    notApplied.splice(+el.dataset.n, 1);
    toast(redo ? c.redo : c.dismiss, redo ? 'sync' : 'check');
    issuesMaybeDone();
  }
  ACT.naRedo = function (el) { naResolve(el, true); };
  ACT.naDismiss = function (el) { naResolve(el, false); };

  /* =========================================================
     Demo: photos and video (M4-7 / M6-4). 12 photos offline, each Waiting;
     outside they go up two at a time; a 20 MB video loses signal at 60% and,
     with the app reopened an hour later, carries on from 12 MB; Helen's web
     job page shows each new photo ~5 s after it lands; a 30 MB file is Not
     added and waits in Sync under Not sent, kept on the phone.
     ========================================================= */
  var dp = null;            // the demo's own media, so the real counts stay put
  var DP_LIMIT = 25;        // MB — assumption for the demo: 20 MB goes, 30 MB doesn't
  function dpWaiting() {
    if (!dp) return 0;
    return dp.photos.filter(function (x) { return x.st !== 'up'; }).length + (dp.video.st !== 'up' ? 1 : 0);
  }
  function dpChip(st, label) {
    return '<span style="position:absolute;left:5px;bottom:5px;font:600 10.5px/1 Geist;color:#fff;background:' +
      (st === 'up' ? 'rgba(22,163,74,.92)' : st === 'paused' ? 'rgba(217,119,6,.92)' : 'rgba(28,43,58,.78)') +
      ';border-radius:5px;padding:4px 6px;white-space:nowrap">' + label + '</span>';
  }
  function dpPaint() {
    var box = byId('dpBox'); if (!box || !dp) return;
    var TILE = 'aspect-ratio:1;border-radius:10px;position:relative;display:flex;align-items:center;justify-content:center;';
    var tiles = dp.photos.map(function (x) {
      var lab = x.st === 'up' ? 'Uploaded' : x.st === 'uploading' ? 'Uploading ' + Math.round(x.pct) + '%' : 'Waiting';
      return '<div style="' + TILE + 'background:#D4DBE6"><span class="mi" style="font-size:26px;color:#A9B4C2">image</span>' + dpChip(x.st, lab) + '</div>';
    }).join('');
    var v = dp.video, vpct = Math.round(v.mb / 20 * 100);
    var vlab = v.st === 'up' ? 'Uploaded' : v.st === 'paused' ? 'Paused · ' + Math.round(v.mb) + ' of 20 MB'
      : v.st === 'uploading' ? (v.resumed ? 'From 12 MB · ' : '') + vpct + '%' : 'Waiting';
    tiles += '<div style="' + TILE + 'background:#1C2B3A"><span class="mi" style="font-size:30px;color:#fff">play_circle</span>' +
      '<span style="position:absolute;top:5px;right:6px;font:600 10px/1 Geist;color:#DCE6F5">0:48 · 20 MB</span>' + dpChip(v.st, vlab) + '</div>';
    var link = dp.stage === 'offline' ? ['wifi', 'Demo: Tom walks outside · back online', 'dpOnline']
      : dp.stage === 'dropped' ? ['restart_alt', 'Demo: Tom closed the app · opens it an hour later', 'dpReopen']
        : dp.stage === 'done' ? ['video_file', 'Demo: add a 30 MB video', 'dpBig'] : null;
    box.innerHTML =
      '<div class="card" style="padding:12px 14px;margin-bottom:12px;display:flex;gap:11px;align-items:flex-start">' +
        '<span class="mi" style="font-size:21px;color:#4A6FA5;margin-top:1px">computer</span>' +
        '<div style="flex:1"><div style="font:600 13.5px/1.35 Geist">Office · Helen&rsquo;s web job page</div>' +
        '<div style="font:400 12.5px/1.45 Geist;color:#546478;margin-top:2px">10512-J02 shows <b style="color:#1A2332">' + dp.office + ' of 13</b> new' +
        (dp.officeAt ? ' · refreshed ' + dp.officeAt : '') + '. New files show after she refreshes the page.</div>' +
        '<div data-tap="1" data-act="dpRefresh" style="display:inline-flex;align-items:center;gap:5px;margin-top:7px;font:600 12.5px/1 Geist;color:#4A6FA5"><span class="mi" style="font-size:16px">refresh</span>Demo: Helen refreshes the page</div></div></div>' +
      '<div style="font:600 12px/1 Geist;letter-spacing:.07em;color:#8A97A8;text-transform:uppercase;margin:0 0 9px">10512-J02 · taken just now</div>' +
      '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:7px">' + tiles + '</div>' +
      (link ? '<div data-tap="1" data-act="' + link[2] + '" style="display:flex;align-items:center;justify-content:center;gap:8px;margin:14px 0 4px;color:#8A97A8;font:500 13px/1 Geist">' +
        '<span class="mi" style="font-size:17px;color:#A9B4C2">' + link[0] + '</span>' + link[1] + '</div>' : '') +
      '<div style="height:1px;background:#DDE3EE;margin:14px 0"></div>';
  }
  function dpStrip(text, pct) {
    if (!net.online) { up.phase = 'idle'; paintNet(); return; }
    up.phase = 'uploading'; up.text = text; up.pct = pct; paintNet();
  }
  // call 11.11: the web page does not update by itself — Helen sees what
  // had landed when she last refreshed
  function dpLanded() { }
  ACT.dpRefresh = function () {
    if (!dp) return;
    dp.office = dp.photos.filter(function (x) { return x.st === 'up'; }).length + (dp.video.st === 'up' ? 1 : 0);
    dp.officeAt = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    dpPaint();
  };
  function dpRun() {
    clearInterval(dp.timer);
    dp.timer = setInterval(function () {
      if (!dp || !net.online) return;
      var left = dp.photos.filter(function (x) { return x.st !== 'up'; });
      if (left.length) {
        // two at a time
        left.slice(0, 2).forEach(function (x) {
          x.st = 'uploading'; x.pct = Math.min(100, x.pct + 9);
          if (x.pct >= 100) { x.st = 'up'; dpLanded(); }
        });
        var done = 12 - dp.photos.filter(function (x) { return x.st !== 'up'; }).length;
        dpStrip('Uploading photos · ' + done + ' of 12 uploaded', done / 12 * 100);
      } else if (dp.video.st !== 'up') {
        var v = dp.video;
        v.st = 'uploading'; v.mb = Math.min(20, v.mb + (v.resumed ? 0.2 : 0.5));
        if (!v.resumed && v.mb >= 12) {
          // signal gone at 60%, and Tom closes the app
          v.mb = 12; v.st = 'paused'; dp.stage = 'dropped';
          net.online = false; up.phase = 'idle'; paintNet(); paintCardAvailability();
          dpPaint(); return;
        }
        if (v.mb >= 20) { v.st = 'up'; dpLanded(); }
        dpStrip('Uploading video · ' + v.mb.toFixed(1) + ' of 20 MB' + (v.resumed ? ' · resumed from 12 MB' : ''), v.mb / 20 * 100);
      } else {
        clearInterval(dp.timer);
        dp.stage = 'done';
        up.phase = 'done'; up.text = '12 photos and 1 video uploaded'; paintNet(); flashThenHide(2600);
      }
      dpPaint();
    }, 110);
  }
  ACT.demoPhotos = function () {
    if (dp) clearInterval(dp.timer);
    jobIdx = demoJobs()[0];
    if (net.online) { net.online = false; net.syncing = false; paintCardAvailability(); }
    dp = { stage: 'offline', office: 0, officeAt: '', video: { st: 'waiting', mb: 0, resumed: false },
      photos: Array.apply(null, Array(12)).map(function () { return { st: 'waiting', pct: 0 }; }) };
    var ph = byId('photos'), sc = ph && $('.sc', ph);
    if (!sc) { MISS.push('photos :: demo'); return; }
    var box = byId('dpBox');
    if (!box) { box = document.createElement('div'); box.id = 'dpBox'; sc.insertBefore(box, sc.firstElementChild); }
    up.phase = 'idle'; paintNet(); paintDemoNet(); dpPaint();
    closeOverlays(true);
    go('photos', 'push');
    toast('Tom is in a basement · 12 photos and a video', 'cloud_off');
  };
  ACT.dpOnline = function () {
    if (!dp) return;
    dp.stage = 'sending'; net.online = true; paintCardAvailability(); paintDemoNet(); dpRun();
  };
  ACT.dpReopen = function () {
    if (!dp) return;
    toast('An hour later · Tom opens the app', 'schedule');
    dp.stage = 'sending'; dp.video.resumed = true; dp.video.st = 'uploading';
    net.online = true; paintCardAvailability(); paintDemoNet(); dpPaint();
    setTimeout(dpRun, 900);
  };
  ACT.dpBig = function () {
    if (!dp) return;
    if (!notSent.some(function (x) { return x.kind === 'file'; })) notSent.push({ job: jobIdx, kind: 'file', label: '10512-J02 · Randy Johnson',
      what: 'site-walkthrough.mov · 30 MB', reason: 'Not added: files over ' + DP_LIMIT + ' MB don’t upload.', handled: false });
    paintNet();
    confirmSheet({ title: 'Not added', text: 'site-walkthrough.mov is 30 MB — over the ' + DP_LIMIT + ' MB limit. It stays on your phone, and Sync lists it under Not sent.',
      ok: 'Open Sync', alt: 'OK', onOk: function () { go('sync', 'push'); } });
  };

  /* =========================================================
     Demo: time zones. Every time is the company's clock — the office, Tom
     and Randy all see "9:00 AM", no zone, no conversion. Tom's phone in
     another zone changes nothing; "Tomorrow" turns "Today" at the company's
     midnight with no sync; the switch to daylight time moves nothing.
     ========================================================= */
  var tz = { phone: 'company', mid: false };
  var TZ_PHONE = {
    company: ['Same as company', 'Eastern', 0],
    pacific: ['Los Angeles', 'Pacific', -3],
    kyiv: ['Kyiv', 'Eastern European', 7]
  };
  function tzClock(offset) {
    // company now: Sat, Mar 7, 11:59 PM — or Sun, Mar 8, 12:00 AM
    var base = new Date(2026, 2, 7, 23, 59 + (tz.mid ? 1 : 0)); base.setHours(base.getHours() + offset);
    return base.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) + ', ' +
      base.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  function paintTz() {
    var body = byId('tzBody'); if (!body) return;
    var when = (tz.mid ? 'Today' : 'Tomorrow') + ', 9:00 AM', ph = TZ_PHONE[tz.phone];
    function seg(k) {
      var on = tz.phone === k;
      return '<span data-tap="1" data-act="tzPhone" data-k="' + k + '" style="flex:1;text-align:center;padding:9px 4px;border-radius:8px;font:' + (on ? 600 : 500) + ' 12.5px/1.2 Geist;' +
        (on ? 'background:#fff;color:#1A2332;box-shadow:0 1px 2px rgba(0,0,0,.08)' : 'color:#546478') + '">' + TZ_PHONE[k][0] + '</span>';
    }
    function row(who, what, last) {
      return '<div style="display:flex;justify-content:space-between;gap:10px;padding:12px 14px;' + (last ? '' : 'border-bottom:1px solid #EDF0F5;') + 'font:500 13.5px/1.35 Geist">' +
        '<span style="color:#546478">' + who + '</span><span style="font-weight:600;color:#1A2332;text-align:right">' + what + '</span></div>';
    }
    var H = 'font:600 12px/1 Geist;letter-spacing:.07em;color:#8A97A8;text-transform:uppercase;margin:18px 0 9px';
    body.innerHTML =
      '<div style="font:400 12.5px/1.5 Geist;color:#546478;margin-bottom:12px">Helen set 10512-J02 to 9:00 AM. Every time in Vision 360 is the company&rsquo;s clock (Tampa, FL · Eastern), with no zone shown and nothing converted.</div>' +
      '<div class="card" style="padding:14px 15px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center"><span style="font:600 16px/1.3 Geist">Randy Johnson</span>' +
        '<span style="font:500 13px/1 Geist;color:#546478;display:flex;align-items:center;gap:5px"><span class="mi" style="font-size:16px">schedule</span>' + when + '</span></div>' +
        '<div style="font:400 13px/1.4 Geist;color:#546478;margin-top:5px">10512-J02 · AC not cooling</div></div>' +
      '<div style="' + H + '">Who sees what</div>' +
      '<div class="card" style="overflow:hidden">' + row('Tom · the app', when) + row('Randy Johnson · reminder', 'Sun, Mar 8, 9:00 AM') + row('Helen · the office', '9:00 AM', true) + '</div>' +
      '<div style="' + H + '">Tom&rsquo;s phone time zone</div>' +
      '<div style="display:flex;gap:3px;background:#E6EAF1;border-radius:10px;padding:3px">' + seg('company') + seg('pacific') + seg('kyiv') + '</div>' +
      '<div style="font:400 12.5px/1.5 Geist;color:#546478;margin-top:8px">Phone clock: ' + tzClock(ph[2]) + ' (' + ph[1] + '). The job still reads <b style="color:#1A2332">' + when + '</b>.</div>' +
      '<div style="' + H + '">Company clock</div>' +
      '<div class="card" style="padding:13px 15px;display:flex;align-items:center;gap:12px">' +
        '<div style="flex:1"><div style="font:600 15px/1.3 Geist">' + tzClock(0) + '</div>' +
        '<div style="font:400 12.5px/1.4 Geist;color:#546478;margin-top:2px">' + (tz.mid ? 'Midnight passed: Tomorrow became Today on the phone, with no sync.' : 'One minute to the company&rsquo;s midnight.') + '</div></div>' +
        '<span data-tap="1" data-act="tzMid" style="font:600 13.5px/1 Geist;color:#4A6FA5;padding:8px 4px;white-space:nowrap">' + (tz.mid ? 'Back to 11:59' : '+1 minute') + '</span></div>' +
      '<div style="' + H + '">Daylight saving</div>' +
      '<div class="card" style="padding:13px 15px;display:flex;gap:11px"><span class="mi" style="font-size:20px;color:#4A6FA5">wb_sunny</span>' +
        '<div style="font:400 13px/1.5 Geist;color:#1A2332">Sun, Mar 8 is the switch to daylight time: at 2:00 AM the clocks go to 3:00 AM. The job is still <b>9:00 AM</b> for Tom, Randy and the office. Nothing moves.</div></div>';
  }
  ACT.demoTz = function () { tz = { phone: 'company', mid: false }; paintTz(); go('demo-tz', 'push'); };
  ACT.tzPhone = function (el) { tz.phone = el.dataset.k; paintTz(); };
  ACT.tzMid = function () { tz.mid = !tz.mid; paintTz(); if (tz.mid) toast('12:00 AM · Today, 9:00 AM · no sync', 'schedule'); };

  /* =========================================================
     Demo: M2-9 temporary number. Tom, offline on 10512-J02, makes an
     invoice: TMP-7F3A2C-0003 on his screen, no number on the one Randy
     sees; Send queues behind the invoice, Print needs the server. At 10:15
     the server gives 10512-I03 and the email goes with that PDF. Ann Lee's
     offline invoice on the same job lands at 10:40 — 10512-I04. If the lines
     were already on 10512-I02, nothing is created and Sync says so.
     ========================================================= */
  var tmpD = null;
  var TMP_LINES = [['Capacitor 45/5 MFD', 185], ['Service call', 89]];
  function tmpNo() { return tmpD.stage === 'offline' ? '10512-IXX' : tmpD.conflict ? '' : '10512-I03'; }
  function paintTmp() {
    var body = byId('tmpBody'); if (!body || !tmpD) return;
    var off = tmpD.stage === 'offline', refused = !off && tmpD.conflict;
    var H = 'font:600 12px/1 Geist;letter-spacing:.07em;color:#8A97A8;text-transform:uppercase;margin:18px 0 9px';
    var lines = TMP_LINES.map(function (l) {
      return '<div style="display:flex;justify-content:space-between;padding:7px 0;font:400 13.5px/1.3 Geist"><span>' + l[0] + '</span><span>$' + l[1].toFixed(2) + '</span></div>';
    }).join('') + '<div style="display:flex;justify-content:space-between;padding:9px 0 0;margin-top:4px;border-top:1px solid #EDF0F5;font:600 14.5px/1.3 Geist"><span>Total</span><span>$274.00</span></div>';
    function invCard(forCustomer) {
      var num = forCustomer ? (off ? '' : tmpNo())
        : off ? '10512-IXX · number after sync' : refused ? 'Not created' : '10512-I03';
      return '<div class="card" style="padding:14px 15px">' +
        '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><span style="font:600 16px/1.3 Geist">Invoice</span>' +
        (num ? '<span style="font:' + (off ? '500 12px' : '600 13px') + '/1.3 Geist;color:' + (refused ? '#B42318' : off ? '#8A97A8' : '#1A2332') + ';text-align:right">' + num + '</span>' : '') + '</div>' +
        '<div style="font:400 12.5px/1.4 Geist;color:#546478;margin:3px 0 8px">Randy Johnson · 10512-J02 · AC not cooling</div>' + lines + '</div>';
    }
    var view = tmpD.view;
    var html =
      '<div style="display:flex;gap:3px;background:#E6EAF1;border-radius:10px;padding:3px;margin-bottom:12px">' +
        ['tom', 'customer'].map(function (k) {
          var on = view === k;
          return '<span data-tap="1" data-act="tmpView" data-k="' + k + '" style="flex:1;text-align:center;padding:9px 4px;border-radius:8px;font:' + (on ? 600 : 500) + ' 13px/1.2 Geist;' +
            (on ? 'background:#fff;color:#1A2332;box-shadow:0 1px 2px rgba(0,0,0,.08)' : 'color:#546478') + '">' + (k === 'tom' ? 'Tom’s screen' : 'What Randy sees') + '</span>';
        }).join('') + '</div>' +
      invCard(view === 'customer');
    if (view === 'tom') {
      if (off) html += '<div style="font:400 12px/1.5 Geist;color:#8A97A8;margin-top:8px">XX until sync: the server gives the next number of Randy&rsquo;s invoices. Randy&rsquo;s screen shows no number.</div>';
      html += '<div style="display:flex;gap:8px;margin-top:12px">' +
        '<button class="btn" data-act="tmpSend" style="flex:1;height:44px;font-size:14px"><span class="mi" style="font-size:18px">send</span>Send to customer</button>' +
        '<button class="btn" data-act="tmpPrint" style="flex:none;width:100px;height:44px;font-size:14px;background:#fff;color:#1A2332;border:1px solid #DDE3EE"><span class="mi" style="font-size:18px">print</span>Print</button></div>';
      var em = tmpD.email;
      if (em) html += '<div style="display:flex;align-items:center;gap:8px;margin-top:10px;padding:10px 12px;border-radius:10px;font:500 13px/1.35 Geist;' +
        (em === 'sent' ? 'background:#E8F6ED;border:1px solid #B6E3C6;color:#15803D"><span class="mi" style="font-size:18px">mark_email_read</span>Sent to Randy Johnson at 10:15 AM · PDF 10512-I03'
            : 'background:#FDECEC;border:1px solid #F5C2C2;color:#B42318"><span class="mi" style="font-size:18px">unsubscribe</span>Not sent · the invoice was not created') + '</div>';
    } else if (!off && !refused && tmpD.email === 'sent') {
      html += '<div class="card" style="padding:12px 14px;margin-top:10px;display:flex;gap:10px;align-items:center"><span class="mi" style="font-size:22px;color:#DC2626">picture_as_pdf</span>' +
        '<div style="flex:1;font:400 13px/1.4 Geist"><b>Invoice 10512-I03</b> from AND Services<div style="color:#8A97A8;font-size:12px">Email · 10:15 AM · 10512-I03.pdf</div></div></div>';
    }
    // the customer's invoices, in the order the server took them
    var list = [['10512-I01', 'Paid'], ['10512-I02', 'Unpaid']];
    if (!off && !refused) list.push(['10512-I03', 'Tom · 10:15 AM']);
    if (tmpD.ann === 'synced') list.push([refused ? '10512-I03' : '10512-I04', 'Ann Lee · 10:40 AM']);
    html += '<div style="' + H + '">Randy Johnson&rsquo;s invoices on the server</div><div class="card" style="overflow:hidden">' +
      list.map(function (r, i) {
        return '<div style="display:flex;justify-content:space-between;padding:12px 14px;' + (i < list.length - 1 ? 'border-bottom:1px solid #EDF0F5;' : '') + 'font:500 13.5px/1.3 Geist">' +
          '<span style="font-weight:600">' + r[0] + '</span><span style="color:#546478">' + r[1] + '</span></div>';
      }).join('') + '</div>';
    html += '<div style="' + H + '">Ann Lee · same job, also offline</div>' +
      '<div class="card" style="padding:12px 14px;font:400 13px/1.45 Geist">Her invoice: <b>' + (tmpD.ann === 'synced' ? (refused ? '10512-I03' : '10512-I04') + '</b> · her phone got signal at 10:40, after Tom&rsquo;s, so it came second'
        : '10512-IXX</b> · number after sync') + '</div>';
    var links = [];
    if (off) {
      links.push(['wifi', 'Demo: 10:15 AM · Tom walks outside', 'tmpOnline']);
      if (!tmpD.conflict) links.push(['call_split', 'Demo: what if the lines were already on 10512-I02', 'tmpConflict']);
    } else if (tmpD.ann !== 'synced') links.push(['wifi', 'Demo: 10:40 AM · Ann Lee&rsquo;s phone gets signal', 'tmpAnn']);
    html += links.map(function (l) {
      return '<div data-tap="1" data-act="' + l[2] + '" style="display:flex;align-items:center;justify-content:center;gap:8px;margin-top:14px;color:#8A97A8;font:500 13px/1.3 Geist">' +
        '<span class="mi" style="font-size:17px;color:#A9B4C2">' + l[0] + '</span>' + l[1] + '</div>';
    }).join('');
    if (tmpD.conflict && off) html += '<div style="font:400 12px/1.5 Geist;color:#8A97A8;text-align:center;margin-top:6px">Set: Capacitor and Service call are already on 10512-I02.</div>';
    body.innerHTML = html;
    var ttl = $('#demo-tmp .ttl'); if (ttl) ttl.textContent = off ? 'New invoice · offline' : refused ? 'Invoice · not created' : 'Invoice 10512-I03';
  }
  ACT.demoTmp = function (el, conflict) {
    jobIdx = demoJobs()[0];
    tmpD = { stage: 'offline', conflict: !!conflict, view: 'tom', email: '', ann: 'offline' };
    notSent = notSent.filter(function (x) { return x.kind !== 'refused'; });
    notApplied = [];
    if (net.online) { net.online = false; net.syncing = false; paintCardAvailability(); }
    syncQ = [{ job: jobIdx, what: 'Invoice 10512-IXX · created', at: Date.now() }];
    net.queue = syncQ.length;
    paintNet(); paintDemoNet(); paintTmp();
    closeOverlays(true);
    if (curPage() !== 'demo-tmp') go('demo-tmp', 'push');
  };
  ACT.tmpConflict = function () { ACT.demoTmp(null, true); toast('The lines are already on 10512-I02', 'call_split'); };
  ACT.tmpView = function (el) { tmpD.view = el.dataset.k; paintTmp(); };
  ACT.tmpSend = function () {
    if (tmpD.stage !== 'offline') {
      if (tmpD.conflict) { toast('There is no invoice to send', 'info'); return; }
      if (tmpD.email === 'sent') { toast('Already sent · 10512-I03', 'info'); return; }
      tmpD.email = 'sent'; paintTmp(); toast('Emailed to Randy Johnson · PDF 10512-I03', 'mail'); return;
    }
    // proposal 12.11 (R-011): it waits — the server emails it after it gives the number
    tmpD.mailQ = true;
    toast('Waiting · emailed after sync with its final number', 'schedule_send');
  };
  ACT.tmpPrint = function () {
    if (tmpD.stage === 'offline') {
      // call 11.11: the PDF is made on the phone from the company template (to agree with Marek)
      confirmSheet({ title: 'Print preview · made on this phone', text: 'From the company template, with its logo. It shows no invoice number until sync.', ok: 'Print', alt: null,
        onOk: function () { toast('Sent to the printer', 'print'); } });
      return;
    }
    toast(tmpD.conflict ? 'There is no invoice to print' : 'Opening 10512-I03.pdf', tmpD.conflict ? 'info' : 'picture_as_pdf');
  };
  ACT.tmpOnline = function () { window.dispatchEvent(new Event('online')); paintDemoNet(); };
  function tmpSynced() {
    tmpD.stage = 'synced';
    lastSyncAt = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); remember('lastSyncAt', lastSyncAt);
    if (tmpD.conflict) {
      notSent.push({ job: jobIdx, kind: 'refused', label: '10512-J02 · Randy Johnson', what: 'Invoice · Capacitor 45/5 MFD, Service call · $274.00',
        reason: 'The invoice was not created — the lines are already on 10512-I02.', handled: false });
      toast('Not created · see Sync', 'error');
    } else {
      if (tmpD.mailQ) { tmpD.mailQ = false; tmpD.email = 'sent'; }
      toast('10512-I03 replaced 10512-IXX everywhere' + (tmpD.email === 'sent' ? ' · emailed to Randy Johnson' : ''), 'check_circle');
    }
    setTimeout(paintTmp, 0);
  }
  ACT.tmpAnn = function () { tmpD.ann = 'synced'; paintTmp(); toast('Ann Lee’s invoice arrived second · ' + (tmpD.conflict ? '10512-I03' : '10512-I04'), 'receipt_long'); };

  /* Figma 12.12 ("preview"): a page with a back chevron and "Preview";
     "Options list", then a card per option — its items with the quantity
     as a pill and the description under the name, then the price with
     "Show total" / "Show monthly". It is drawn from the estimate's own
     options (it used to be the board's two options whatever the draft
     held); the note and the warranty of an option are still shown, and
     the photos follow the options. The Financing card is gone. */
  var pvShown = {};
  function paintPreview() {
    var root = byId('est-preview'), body = root && $('[data-pvbody]', root); if (!body) return;
    var names = optList ? $$(':scope > div', optList).map(optionName).filter(Boolean) : [];
    if (!names.length) names = Object.keys(OPTION_TOTALS);
    body.innerHTML = '<div class="fe-h" style="margin-bottom:10px">Options list</div>';
    names.forEach(function (n) {
      var total = OPTION_TOTALS[n] || 0, op = planOf(n), off = optionDiscount(n);
      var card = document.createElement('div');
      card.className = 'fe-card fe-pvopt'; card.dataset.pvopt = n;
      card.innerHTML = '<div class="fe-pvh"></div>';
      card.firstChild.textContent = n;
      (OPTION_ITEMS[n] || []).forEach(function (it) {
        var r = document.createElement('div'); r.className = 'fe-pvrow';
        r.innerHTML = '<i class="fe-qty"></i><div><b></b><span></span></div>';
        r.children[0].textContent = (it.qty || 1) + 'x';
        $('b', r).textContent = it.name;
        var d = it.desc || descOf(it.name);
        var ds = $('div > span', r);
        if (d) ds.textContent = d; else ds.hidden = true;
        card.appendChild(r);
      });
      if (optionNotes[n] && showNote[n] !== false) {
        var note = document.createElement('div'); note.className = 'fe-pvnote';
        note.textContent = optionNotes[n];
        card.appendChild(note);
      }
      var w = warrantyEl(n);
      if (w) { w.removeAttribute('style'); w.className = 'fe-pvwarranty'; card.appendChild(w); }
      var monthly = !!op.rate && pvShown[n] !== 'total';
      var pr = document.createElement('div'); pr.className = 'fe-pvprice';
      pr.innerHTML = '<span></span>' + (op.rate ? '<span data-tap="1" data-pvtoggle></span>' : '');
      pr.firstChild.innerHTML = monthly ? fmt(monthlyFor(total, op)) + ' <small>/ month</small>' : fmt(total);
      if (op.rate) pr.lastChild.textContent = monthly ? 'Show total' : 'Show monthly';
      card.appendChild(pr);
      if (off) {
        var dl = document.createElement('div'); dl.className = 'fe-pvdisc';
        dl.textContent = 'List ' + fmt(optionList(n)) + ' · Discount −' + fmt(off);
        card.appendChild(dl);
      }
      body.appendChild(card);
    });
  }
  (function () {
    var root = byId('est-preview'); if (!root) return;
    var head = root.firstElementChild, sc = $('.sc', root);
    if (!head || !sc) { MISS.push('est-preview :: figma layout'); return; }
    head.removeAttribute('style'); head.className = 'hdr fm-hdr';
    head.innerHTML = '<span class="back mi" data-tap="1" data-go="BACK">chevron_left</span><span class="ttl">Preview</span>';
    sc.innerHTML = '<div data-pvbody></div>';
    sc.classList.add('fe-page', 'fe-pv');
    sc.addEventListener('click', function (ev) {
      var t = ev.target.closest('[data-pvtoggle]'); if (!t) return;
      ev.stopPropagation();
      var n = t.closest('[data-pvopt]').dataset.pvopt;
      pvShown[n] = pvShown[n] === 'total' ? 'monthly' : 'total';
      paintPreview();
    }, true);
  })();

  /* M6-13b (call 11.11): with no signal the preview is the PDF made on the
     phone from the company template, not "needs a connection". */
  function paintPreviewNote() {
    var root = byId('est-preview'), sc = root && $('.sc', root); if (!sc) return;
    var n = byId('pvNote');
    if (!n) {
      n = document.createElement('div'); n.id = 'pvNote';
      n.setAttribute('style', 'display:flex;gap:9px;align-items:flex-start;background:#FEF3E2;border:1px solid #F3D9AE;border-radius:11px;padding:11px 13px;margin-bottom:12px;font:400 12.5px/1.45 Geist;color:#7A5B12');
      n.innerHTML = '<span class="mi" style="font-size:18px;color:#D97706">cloud_off</span><span>No connection · this PDF is made on the phone from the company template. The server&rsquo;s PDF comes after sync.</span>';
      sc.insertBefore(n, sc.firstElementChild);
    }
    n.style.display = net.online ? 'none' : 'flex';
  }
  paintMediaBlocks();

  /* M2-9: at sync the server numbers what was made offline from the
     customer's sequence, and the app swaps the temporary number everywhere. */
  function estNoOf(j) {
    if (!j) return '';
    return j.estNo || (j.est && j.est !== 'none' ? (j.cust || '10512') + '-E02' : '');
  }
  function finalizeNumbers() {
    var done = [];
    if (invTemp && invNum) {
      var was = invNum, cj = JOBS[jobIdx] || {};
      invNum = nextDocNo(cj, 'I'); invTemp = false;
      remember('invNum', invNum); remember('invTemp', false);
      done.push(was + ' is now ' + invNum);
      if (typeof paintPayScreens === 'function') paintPayScreens();
    }
    JOBS.forEach(function (j) {
      (j.expenses || []).forEach(function (e) { if (!e.no) { e.no = nextExpenseNo(); done.push('Expense ' + e.no + ' recorded'); } });
    });
    JOBS.forEach(function (j) {
      if (!j.estTmp) return;
      var was = j.estNo;
      j.estNo = nextDocNo(j, 'E'); j.estTmp = false;
      done.push(was + ' is now ' + j.estNo);
    });
    if (!done.length) return;
    saveJobs();
    renderExpenses();
    paintEstStatus();
    paintCustomerEstNo();
    setTimeout(function () { toast(done.join(' · '), 'tag'); }, 2400);
  }
  // the customer's view names the estimate only by its real number
  function paintCustomerEstNo() {
    var root = byId('est-customer'); if (!root) return;
    var row = $('[data-estnorow]', root);
    if (!row) {
      var lbl = sel(root, 'Customer')[0], base = lbl && lbl.parentElement;
      if (!base) return;
      row = base.cloneNode(true);
      row.dataset.estnorow = '1';
      row.children[0].textContent = 'Estimate';
      // QA 16.11: the clone read "Estimate10512-E03" — the number sits on the right like the others
      row.style.display = 'flex'; row.style.gap = '12px';
      row.children[1].style.marginLeft = 'auto'; row.children[1].style.textAlign = 'right';
      base.parentElement.insertBefore(row, base);
    }
    var j = JOBS[jobIdx] || {}, no = estNoOf(j);
    row.children[1].textContent = no;
    row.style.display = no && !j.estTmp ? 'flex' : 'none';
  }

  /* "2 waiting" on the job's card, and a line in its details */
  function paintWaiting() {
    if (typeof JOBS === 'undefined') return;
    var j = JOBS[jobIdx]; if (!j) return;
    var n = waitingFor(jobIdx);
    var home = byId('home');
    var nameEl = home && $$('span,div', home).filter(function (e) { return !e.children.length && norm(e.textContent) === j.name; })[0];
    var chip = $('[data-waitchip]', home || document);
    if (nameEl && (!chip || chip.previousSibling !== nameEl)) {
      if (chip) chip.remove();
      chip = document.createElement('span');
      chip.dataset.waitchip = '1';
      chip.setAttribute('style', 'margin-left:8px;font:600 11.5px/1 Geist;color:#B45309;background:#FEF3E2;border-radius:5px;padding:4px 7px;white-space:nowrap;vertical-align:middle');
      nameEl.parentNode.insertBefore(chip, nameEl.nextSibling);
    }
    if (chip) { chip.textContent = n + ' waiting'; chip.style.display = n ? '' : 'none'; }
    var gen = byId('job-general'), sc = gen && $('.sc', gen);
    var line = sc && $('[data-waitline]', sc);
    if (sc && !line) {
      line = document.createElement('div');
      line.dataset.waitline = '1';
      line.dataset.tap = '1'; line.dataset.go = 'sync'; line.dataset.mode = 'push';
      line.setAttribute('style', 'display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:10px;' +
        'background:#FEF3E2;border:1px solid #F3D9AE;color:#8A6114;font:500 13px/1.35 Geist');
      line.innerHTML = '<span class="mi" style="font-size:18px">schedule</span><span>Changes on this job are waiting to be sent</span>';
      sc.insertBefore(line, sc.firstChild);
    }
    if (line) line.style.display = n && !viewPast ? 'flex' : 'none';
  }

  /* =========================================================
     M3-1 / M3-3 on Home: the job's state under its time — "On the way ·
     12 min", "Paused", "Reopened · Start" — the "will be paused" question,
     and the day's empty, loading and first-start-offline states.
     ========================================================= */
  function pausePrompt(kind) {
    if (!(state.enroute || state.onsite) || runIdx < 0 || runIdx === jobIdx) return false;
    if (kind === 'start' && switchTo === jobIdx) return false;   // already answered: the check decides
    var r = JOBS[runIdx] || {}, c = JOBS[jobIdx] || {};
    /* A34 (default): en route on one job and going on to another, the
       first one's drive closes and it goes back to Dispatched — no pause,
       no question. */
    if (state.enroute && !state.onsite) {
      state.enroute = false;
      setRun(-1);
      setClock('off');
      queued('Job status', 'Status: Dispatched');
      paintEnroute();
      setTimeout(function () { toast(jobNo(r) + ' · ' + r.name + ' — drive closed, back to Dispatched', 'undo'); }, 2600);
      return false;
    }
    confirmSheet({
      title: jobNo(r) + ' · ' + r.name + ' will be paused. ' + (kind === 'start' ? 'Start ' : 'Go en route to ') + jobNo(c) + '?',
      text: 'Its clock stops now, and it waits on your Home as Paused.',
      ok: kind === 'start' ? 'Yes, start' : 'Yes, go en route', alt: null,
      onOk: function () {
        if (kind === 'start') { switchTo = jobIdx; ACT.start(); return; }
        pauseRunning(); ACT[kind]();
      }
    });
    return true;
  }
  function markPaused(j) {
    if (!j) return;
    j.paused = true; j.pausedAt = Date.now(); j.pausedFrom = ''; j.officeStartAt = '';
    saveJobs();
  }
  function pauseRunning() {
    markPaused(JOBS[runIdx]);
    state.enroute = false; state.onsite = false; state.paused = false;
    setClock('off');
    setRun(-1);
    queued('Job status', 'Status: Paused');
    saveJobs();
    paintEnroute(); paintJob();
  }
  var homeLoadingUntil = 0;
  (function () {
    var home = byId('home'); if (!home || !jobCard) return;
    var stateBox = document.createElement('div');
    stateBox.dataset.homestate = '1';
    stateBox.hidden = true;
    stateBox.setAttribute('style', 'display:flex;flex-direction:column;align-items:center;gap:9px;background:#fff;' +
      'border:1px solid #DDE3EE;border-radius:14px;padding:30px 22px;text-align:center');
    jobCard.parentElement.insertBefore(stateBox, jobCard);
    var chip = document.createElement('span');
    chip.dataset.statuschip = '1';
    chip.setAttribute('style', 'display:inline-block;margin-left:8px;font:600 11.5px/1.25 Geist;border-radius:5px;padding:4px 7px;vertical-align:middle;max-width:100%');
    function paintHomeState() {
      var j = JOBS[jobIdx];
      // QA 16.11 (R-004): the card's job count is this customer's, not "12 Jobs" on everyone
      var jc = j && $$('span,div', jobCard).filter(function (e) { return !e.children.length && /^\d+ Jobs?$/.test(norm(e.textContent)); })[0];
      if (jc) { var nj = custJobCount(j); jc.textContent = nj + (nj === 1 ? ' Job' : ' Jobs'); }
      // the job's state, next to its time
      var whenEl = j && $$('span,div', jobCard).filter(function (e) { return !e.children.length && norm(e.textContent) === j.when; })[0];
      var txt = '', tone = '';
      if (j && state.enroute && runIdx === jobIdx) {
        var secs = clock.drive + (clock.mode === 'drive' && clock.since ? (Date.now() - clock.since) / 1000 : 0);
        txt = 'On the way · ' + Math.max(1, Math.round(secs / 60)) + ' min'; tone = 'brand';
      } else if (j && state.onsite && runIdx === jobIdx && j.officeStartAt) {
        txt = 'Started by the office · ' + j.officeStartAt; tone = 'brand';
      } else if (j && j.paused && j.pausedFrom === 'drive') { txt = 'Paused · on the way'; tone = 'grey';
      } else if (j && j.paused) { txt = 'Paused' + (j.pauseReason ? ' · ' + j.pauseReason : ''); tone = 'grey'; }   // short: the timer did not fit the card
      else if (j && typeof officeChg !== 'undefined' && officeChg && officeChg.idx === jobIdx) { txt = 'Cancelled by the office'; tone = 'grey'; }
      else if (j && j.reopened) { txt = reopenTag(j); tone = 'warn'; }
      if (whenEl && txt) {
        /* Nov 5: the chip sits on its own line under the name and time —
           "Paused · Picking up material" did not fit next to the time */
        var headRow = whenEl.parentNode && whenEl.parentNode.parentNode;
        if (headRow && headRow.parentNode && chip.previousSibling !== headRow) {
          headRow.parentNode.insertBefore(chip, headRow.nextSibling);
          chip.style.margin = '8px 0 2px';
        }
        chip.textContent = txt;
        chip.style.color = tone === 'brand' ? '#4A6FA5' : tone === 'warn' ? '#B45309' : '#546478';
        chip.style.background = tone === 'brand' ? '#EBF0F8' : tone === 'warn' ? '#FEF3E2' : '#EDF0F5';
        chip.style.display = '';
      } else chip.style.display = 'none';
      // the empty day names the last sync
      var es = $('[data-emptysync]', home);
      if (es) es.textContent = 'Last sync Today ' + lastSyncAt + ' · anything dispatch adds shows up here.';
      // loading, and a first start with no data and no connection
      var loading = Date.now() < homeLoadingUntil;
      if (net.online && recall('signedIn', false)) remember('dayLoaded', true);
      var noData = !net.online && !recall('dayLoaded', false);
      stateBox.hidden = !(loading || noData);
      if (loading) {
        stateBox.innerHTML = '<span class="mi" style="font-size:30px;color:#A9B4C2">hourglass_top</span>' +
          '<div style="font:600 16px/1.3 Geist;color:#546478">Loading your day…</div>' +
          '<div style="width:100%;height:12px;border-radius:6px;background:#EDF0F5;margin-top:6px"></div>' +
          '<div style="width:70%;height:12px;border-radius:6px;background:#EDF0F5"></div>';
      } else if (noData) {
        stateBox.innerHTML = '<span class="mi" style="font-size:30px;color:#D97706">cloud_off</span>' +
          '<div style="font:600 16px/1.3 Geist">Connect to the internet to download your day</div>' +
          '<div style="font:400 13px/1.5 Geist;color:#546478">Your jobs come down the first time you are online; after that the app works without signal.</div>';
      }
      paintNextList();
      paintReqBar(j);
      // M8-5 (#67): a Paused card offers "Add field note" — why it can't be finished
      var pn = $('[data-pausednote]', jobCard);
      if (!pn && chip.parentNode) {
        pn = document.createElement('div'); pn.dataset.pausednote = '1'; pn.dataset.tap = '1';
        pn.setAttribute('style', 'display:inline-flex;align-items:center;gap:5px;margin:8px 0 0 14px;font:600 13px/1 Geist;color:#4A6FA5;cursor:pointer');   // QA 16.11: in line with the card's text
        pn.innerHTML = '<span class="mi" style="font-size:17px">edit_note</span>Add field note';
        pn.addEventListener('click', function (ev) {
          ev.stopPropagation();
          go('job-general', 'push');
          setTimeout(function () {
            go('ov-note-tech', 'overlay');
            setTimeout(function () { var a = $$('#ov-note-tech [data-tap]').filter(function (e) { return /Add field note$/.test(norm(e.textContent)); })[0]; if (a) a.click(); }, 250);
          }, 300);
        });
      }
      if (pn) {
        if (chip.parentNode && pn.parentNode !== chip.parentNode.parentNode) chip.parentNode.parentNode.insertBefore(pn, chip.parentNode.nextSibling);
        pn.style.display = j && j.paused ? 'inline-flex' : 'none';
      }
      if (!stateBox.hidden) {
        jobCard.hidden = true;
        var em = $('[data-homeempty]', home); if (em) em.hidden = true;
      } else if (j) jobCard.hidden = false;
    }
    /* M3-1: with a job In Progress, Home is its Current job card, and the
       other jobs are listed under it as Next jobs. One opens to its details,
       where Start asks whether to pause the running one. */
    var nextList = document.createElement('div');
    nextList.dataset.nextlist = '1';
    nextList.setAttribute('style', 'margin-top:16px');
    function paintNextList() {
      var show = !!state.onsite && runIdx > -1;
      if (!show) { nextList.hidden = true; return; }
      if (nextList.previousSibling !== jobCard && jobCard.parentElement) jobCard.parentElement.insertBefore(nextList, jobCard.nextSibling);
      var rows = openJobs().filter(function (i) { return i !== runIdx; });
      nextList.hidden = !rows.length;
      nextList.innerHTML = '<div style="font:600 18px/1 Geist;margin:0 0 10px">Next jobs</div>';
      rows.forEach(function (i) {
        var j = JOBS[i];
        var r = document.createElement('div');
        r.dataset.tap = '1'; r.dataset.act = 'openNextJob'; r.dataset.idx = String(i);
        r.setAttribute('style', 'display:flex;align-items:center;gap:10px;background:#fff;border:1px solid #DDE3EE;border-radius:12px;padding:12px 14px;margin-bottom:8px');
        var tag = j.paused ? 'Paused' + (j.pauseReason ? ' · ' + j.pauseReason : '') : j.reopened ? reopenTag(j) : '';
        r.innerHTML = '<div style="flex:1;min-width:0"><div style="font:600 15px/1.25 Geist"></div>' +
          '<div style="font:400 12.5px/1.35 Geist;color:#546478;margin-top:3px"></div></div>' +
          (tag ? '<span style="font:600 11.5px/1 Geist;color:#546478;background:#EDF0F5;border-radius:5px;padding:4px 7px;white-space:nowrap"></span>' : '') +
          '<span class="mi" style="font-size:20px;color:#A9B4C2">chevron_right</span>';
        r.children[0].children[0].textContent = j.name;
        r.children[0].children[1].textContent = j.when + ' · ' + j.type + ' · ' + jobNo(j) + (crewLabel(j) ? ' · ' + crewLabel(j) : '');
        if (tag) r.children[1].textContent = tag;
        nextList.appendChild(r);
      });
    }
    // the card moves to the in-progress screen after this paints; the list follows it
    var moveCard = paintCard;
    paintCard = function () { moveCard(); paintNextList(); };
    ACT.openNextJob = function (el) {
      jobIdx = +el.dataset.idx;
      loadJob(); paintJob(); paintEnroute(); paintStartButtons();
      go('job-general', 'push');
    };
    // M3-5: the card says a start was asked for, and offers to call
    var reqBar = document.createElement('div');
    reqBar.dataset.reqbar = '1';
    reqBar.setAttribute('style', 'display:flex;align-items:flex-start;gap:9px;margin:12px 0 0;padding:11px 12px;border-radius:10px;' +
      'background:#FEF3E2;border:1px solid #F3D9AE;color:#7A5B12;font:500 13px/1.4 Geist');
    function paintReqBar(j) {
      var on = !!(j && j.startReq && !state.onsite);
      if (!on) { reqBar.hidden = true; return; }
      var row = $('[data-act="start"]', jobCard); row = row && row.parentElement;
      if (row && reqBar.nextSibling !== row) row.parentElement.insertBefore(reqBar, row);
      reqBar.hidden = false;
      reqBar.innerHTML = '<span class="mi" style="font-size:18px;color:#D97706;margin-top:1px">support_agent</span>' +
        '<div style="flex:1"><b style="font-weight:600">Start requested · ' + j.startReq.at + '</b> — Your time counts from now once the office starts the job.</div>' +
        '<span data-tap="1" data-toast="Calling the office — (813) 555-0100" style="font:600 13px/1 Geist;color:#4A6FA5;white-space:nowrap;padding:3px 0">Call office</span>';
    }
    var prev = paintJob;
    // the card's buttons follow the job on it, not the one being driven to
    paintJob = function () { prev(); paintEnroute(); paintHomeState(); };
    setInterval(function () { if (state.enroute) paintHomeState(); }, 30000);
    setInterval(function () { var j = JOBS[jobIdx]; if (j && j.paused && curPage() === 'home') paintHomeState(); }, 1000);
    // M3-7: the address on the card opens Google Maps
    (function () {
      // the address block is the one carrying "… miles away" under the street
      var away = $$('span', jobCard).filter(function (e) { return /miles away$/.test(norm(e.textContent)); })[0];
      var row = away && away.parentElement; if (!row) { MISS.push('home :: address'); return; }
      row.dataset.tap = '1'; row.style.cursor = 'pointer';
      row.setAttribute('role', 'link'); row.setAttribute('aria-label', 'Open the address in Google Maps');
      row.addEventListener('click', function (ev) { ev.stopPropagation(); openMaps((JOBS[jobIdx] || {}).addr); }, true);
    })();
    // a first start offline downloads the day as soon as there is signal
    window.addEventListener('online', function () { setTimeout(paintJob, 50); });
    paintHomeState();
  })();

  /* M4-13 (#58) / M4-13b (#59): the customer's history — "Jobs – Randy
     Johnson" over the summary "12 visits · 3 technicians · last on Dec 13,
     2025 · Total spent: $8,420.00"; the magnifier searches this customer's
     job titles, with a filter by job type — not other customers. */
  var custHead = null;
  (function () {
    var root = byId('cust-jobs'); if (!root) return;
    var t = sel(root, 'Jobs')[0], sub = t && t.nextElementSibling;
    if (!t || !sub) { MISS.push('cust-jobs :: head'); return; }
    custHead = { title: t, sub: sub };
    var list = $('.sc', root), head = t.parentElement.parentElement;
    /* Figma 12.12 ("jobs"): a full-height sheet — the title with the
       customer's name and the X, the summary under it, the job types as a
       filter row, a search field that is always there, then the cards. */
    var sheet = document.createElement('div'); sheet.className = 'fg-sheet';
    sheet.innerHTML = '<div class="fg-grip"><div></div></div>';
    while (root.firstChild) sheet.appendChild(root.firstChild);
    root.appendChild(sheet);
    head.className = 'fg-sheethead fg-inset fj-jobshead'; head.removeAttribute('style');
    t.className = 'fg-sheettitle'; t.removeAttribute('style');
    sub.className = 'fj-jobssub'; sub.removeAttribute('style');
    byIcon(head, 'arrow_back').concat(byIcon(head, 'search')).forEach(function (e) { e.remove(); });
    var x = document.createElement('span');
    x.className = 'mi fg-x'; x.textContent = 'close'; x.dataset.tap = '1'; x.dataset.go = 'BACK';
    x.setAttribute('role', 'button'); x.setAttribute('aria-label', 'Close');
    head.appendChild(x);
    var bar = document.createElement('div');
    bar.className = 'fj-jobsbar';
    bar.innerHTML = '<div data-cjtypes class="fj-chips"></div>' +
      '<label class="fj-search"><span class="mi">search</span><input data-cjq placeholder="Search..."></label>';
    list.parentElement.insertBefore(bar, list);
    list.classList.add('fj-jobslist');
    var TYPES = ['All', 'Install', 'Demand Service', 'Maintenance', 'Estimate'], pick = 'All';
    function paintChips() {
      $('[data-cjtypes]', bar).innerHTML = TYPES.map(function (x) {
        return '<span data-tap="1" data-cjtype="' + x + '"' + (x === pick ? ' class="on"' : '') + '>' + x + '</span>';
      }).join('');
    }
    function filter() {
      var q = norm($('[data-cjq]', bar).value).toLowerCase(), shown = 0;
      $$(':scope > div', list).forEach(function (row) {
        if (row.dataset.cjempty) return;
        var line = row.children[1], title = line && line.children[0], type = line && line.children[1];
        var ok = (!q || norm(title ? title.textContent : '').toLowerCase().indexOf(q) > -1) &&
          (pick === 'All' || norm(type ? type.textContent : '') === pick);
        row.hidden = !ok; if (ok) shown++;
      });
      var none = $('[data-cjempty]', list);
      if (!none) { none = document.createElement('div'); none.dataset.cjempty = '1'; none.setAttribute('style', 'padding:28px 10px;text-align:center;font:400 14px/1.5 Geist;color:#8A97A8'); none.textContent = 'No jobs of this customer match'; list.appendChild(none); }
      none.hidden = shown > 0;
    }
    paintChips();
    bar.addEventListener('input', filter);
    bar.addEventListener('click', function (ev) {
      var c = ev.target.closest('[data-cjtype]'); if (!c) return;
      pick = c.dataset.cjtype; paintChips(); filter();
    });
    // the sheet opens on all of the customer's jobs, whatever was searched last time
    custHead.reset = function () { $('[data-cjq]', bar).value = ''; pick = 'All'; paintChips(); };
  })();
  /* QA 16.11 (R-004): every customer showed Randy's four visits under
     "12 visits · 3 technicians · Total spent $8,420" — a new customer too —
     and the head did not add up to its own list. Each customer has his own
     earlier jobs; the head is counted from them. An undecided estimate is
     listed but spends nothing. [no, date, attachments, title, type, technician, amount] */
  /* The visits Marek made himself are the same ones his History shows,
     on the same days (HIST_AGO); a number is days ago, a string a date. */
  function custHistData() { return {
    '10512': [[12, 1, 2, 'AC not cooling', 'Estimate', 'Marek Stroz', '$79.00 \u2013 $3,509.00'],
              [11, 'Jun 18, 2026', 3, 'Seasonal tune-up', 'Maintenance', 'Marek Stroz', 0],
              [10, 'Mar 4, 2026', 1, 'Thermostat replacement', 'Demand Service', 'Peter Jones', 189.99],
              [9, 'Dec 2, 2025', 7, 'System replacement', 'Install', 'Dale Ortiz', 8230.01]],
    '10377': [[6, 4, 2, 'AC not cooling', 'Maintenance', 'Marek Stroz', 1109],
              [7, 'Oct 30, 2026', 6, 'AC install \u00b7 sold', 'Install', 'James Reynolds', 5665]],
    '10458': [[2, 20, 3, 'AC not cooling', 'Demand Service', 'Marek Stroz', 428],
              [1, 'Jan 15, 2026', 1, 'Thermostat replacement', 'Demand Service', 'Peter Jones', 220]],
    '10233': [[20, 'Aug 14, 2026', 2, 'Maintenance plan \u00b7 visit 2 of 10', 'Maintenance', 'Marek Stroz', 0],
              [19, 'Feb 11, 2026', 2, 'Maintenance plan \u00b7 visit 1 of 10', 'Maintenance', 'Peter Jones', 0]],
    '10624': [[3, 'Sep 22, 2026', 1, 'Furnace tune-up', 'Maintenance', 'Peter Jones', 149]]
  }; }
  function histDateOf(v) {
    if (typeof v !== 'number') return v;
    var d = new Date(); d.setDate(d.getDate() - v);
    return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
  }
  function custHist(j) {
    var h = ((j && !j.newCust && custHistData()[j.cust]) || []).map(function (r) { r = r.slice(); r[1] = histDateOf(r[1]); return r; });
    return h.sort(function (x, y) { return new Date(y[1]) - new Date(x[1]); });   // newest first
  }   // a function: read before this line runs
  function custJobCount(j) { return custHist(j).length + 1; }       // the earlier ones and this one
  var custRowTpl = null;
  function addInfoData() { return {
    '10512': ['Mar 2014', '24 years', 'Gate code 4417 · dog in the back yard'],
    '10377': ['Jun 2019', '8 years', 'Side gate, unit behind the garage'],
    '10458': ['Aug 2008', '31 years', '—'],
    '10233': ['Jan 2021', '5 years', 'Call on arrival · condo, unit 4B'],
    '10655': ['Sep 2026', '19 years', '—'],
    '10624': ['Oct 2016', '12 years', '—']
  }; }                                   // a function: read before this line runs
  // the job's start and when it is planned to end (R-009.1, p.899)
  function jobEndText(j) {
    var m = /(\d{1,2}):(\d{2}) ([AP]M)/.exec(j && j.when || ''); if (!m) return '';
    var mins = (+m[1] % 12 + (m[3] === 'PM' ? 12 : 0)) * 60 + +m[2] + (j.type === 'Install' ? 240 : 90);
    var hh = Math.floor(mins / 60) % 24, mm = mins % 60;
    return String(j.when).replace(/\d{1,2}:\d{2} [AP]M/, ((hh % 12) || 12) + ':' + String(mm).padStart(2, '0') + ' ' + (hh >= 12 ? 'PM' : 'AM'));
  }
  function paintJobInfo(j) {
    var a = addInfoData()[j.cust] || ['—', '—', '—'];
    var v = { movein: a[0], houseage: a[1], email: custEmail(j), access: a[2] };
    $$('#job-general [data-addinfo]').forEach(function (r) { r.children[1].textContent = v[r.dataset.addinfo] || '—'; });
    var root = byId('job-general'); if (!root) return;
    var al = sel(root, 'Additional information')[0], ab = al && al.nextElementSibling;
    var abt = ab && [].filter.call(ab.childNodes, function (n) { return n.nodeType === 3 && /\d/.test(n.nodeValue); })[0];
    if (abt) abt.nodeValue = '';                 // Figma 12.12: no counter on the row
    var st = sel(root, 'Start date & time')[0], srow = st && st.parentElement;
    if (srow) {
      var er = $('[data-endrow]', root);
      if (!er) { er = srow.cloneNode(true); er.dataset.endrow = '1'; er.children[0].textContent = 'End date & time'; srow.parentElement.insertBefore(er, srow.nextSibling); }
      if (er.children[1]) er.children[1].textContent = jobEndText(j) || '—';
    }
    // Figma 12.12: the job's files are rows in the Files card itself (painted in the job block at the end)
    if (typeof paintJobFiles === 'function') paintJobFiles();
  }
  function paintCustHead(j) {
    if (j && typeof paintJobInfo === 'function') paintJobInfo(j);
    if (!custHead || !j) return;
    custHead.title.textContent = 'Jobs - ' + j.name;        // Figma 12.12: a hyphen
    if (custHead.reset && curPage() !== 'cust-jobs') custHead.reset();
    var h = custHist(j), techs = {}, spent = 0;
    h.forEach(function (r) { techs[r[5]] = 1; if (typeof r[6] === 'number') spent += r[6]; });
    var nt = Object.keys(techs).length;
    custHead.sub.textContent = h.length
      ? h.length + (h.length === 1 ? ' visit' : ' visits') + ' \u00b7 ' + nt + (nt === 1 ? ' technician' : ' technicians') +
        ' \u00b7 last on ' + h[0][1] + ' \u00b7 Total spent: ' + fmt(spent)
      : 'No earlier jobs \u2014 this is the first one';
    // Figma 12.12: "Total spent" goes to the second line whole
    if (h.length) {
      var cutAt = custHead.sub.textContent.indexOf('Total spent');
      var tail = document.createElement('span'); tail.style.whiteSpace = 'nowrap';
      tail.textContent = custHead.sub.textContent.slice(cutAt);
      custHead.sub.textContent = custHead.sub.textContent.slice(0, cutAt);
      custHead.sub.appendChild(tail);
    }
    var list = $('#cust-jobs .sc'); if (!list) return;
    var rows = $$(':scope > div', list).filter(function (r) { return !r.dataset.cjempty; });
    if (!custRowTpl && rows[0]) custRowTpl = rows[0].cloneNode(true);
    if (!custRowTpl) return;
    rows.forEach(function (r) { r.remove(); });
    var none = $('[data-cjempty]', list);
    if (!none) { none = document.createElement('div'); none.dataset.cjempty = '1'; none.setAttribute('style', 'padding:28px 10px;text-align:center;font:400 14px/1.5 Geist;color:#8A97A8'); list.appendChild(none); }
    none.textContent = h.length ? 'No jobs of this customer match' : 'No earlier jobs for ' + j.name + ' — today’s visit is the first one';
    h.forEach(function (r) {
      var row = custRowTpl.cloneNode(true);
      row.hidden = false; row.style.opacity = '';
      var top = row.children[0], line = row.children[1], foot = row.children[3];
      var left = top.children[0];
      left.children[0].textContent = j.cust + '-J' + String(r[0]).padStart(2, '0');
      left.children[1].textContent = r[1];
      var att = top.children[1]; if (att && att.lastElementChild) { att.lastElementChild.textContent = r[2]; att.title = r[2] + ' photos and files on this job'; }
      line.children[0].textContent = r[3];
      line.children[1].textContent = r[4];
      row.children[2].textContent = r[5];
      /* Figma 12.12: what the amount is, above it — a range is the estimate's
         options, a single sum is what was invoiced (the frame mixes the two) */
      var amt = foot.lastElementChild;
      amt.className = 'fj-amt';
      amt.innerHTML = '<span class="fj-cap"></span><span></span>';
      amt.children[0].textContent = typeof r[6] === 'number' ? 'Invoiced' : 'Estimate options';
      amt.children[1].textContent = typeof r[6] === 'number' ? fmt(r[6]) : r[6];
      row.classList.add('fj-jobcard');
      list.insertBefore(row, none || null);
    });
    if (none) none.hidden = h.length > 0;
  }


  /* Marek, Nov 5: Pause asks why — one tap on the reason and the job is
     paused, no Save. A handful of reasons to start; a note only for Other.
     The office sees the reason with the Paused status. */
  var pauseSheetHtml = null;
  var PAUSE_REASONS = [['restaurant', 'Lunch'], ['coffee', 'Break'], ['local_shipping', 'Picking up material'],
    ['hourglass_top', 'Waiting for the customer'], ['more_horiz', 'Other']];
  (function () {
    var plainPause = ACT.pauseJob;
    /* Figma 12.12 ("pause reason"): "Pause reason" and the X, then the
       reasons as boxed rows with a radio mark. One tap still pauses (Marek,
       Nov 5) — nothing is pre-selected when pausing; when the reason is
       being changed the current one is the marked row. "Other" keeps its
       note field, which the frame does not draw. */
    pauseSheetHtml = function (cur, goLabel) {
      return '<div class="fg-grip" style="padding:0 0 2px"><div></div></div>' +
        '<div class="fg-sheethead"><span class="fg-sheettitle">Pause reason</span><span class="mi fg-x" data-back data-tap="1" role="button" aria-label="Close">close</span></div>' +
        PAUSE_REASONS.map(function (r) {
          var on = r[1] === cur;
          return '<div class="fg-radio" data-tap="1" data-preason="' + r[1] + '"><span class="' + (on ? 'mif' : 'mi') + '" style="font-size:20px;color:' + (on ? '#4A6FA5' : '#C8D5E8') + '">' +
            (on ? 'radio_button_checked' : 'radio_button_unchecked') + '</span>' + r[1] + '</div>';
        }).join('') +
        '<div data-pother hidden style="padding:4px 0 2px"><textarea data-pnote class="inp" rows="2" placeholder="What is the pause for?" style="width:100%;height:auto;padding:11px 12px;font:400 15px/1.5 Geist;resize:none"></textarea>' +
        '<div data-tap="1" data-pgo class="fg-primary" style="margin-top:10px">' + goLabel + '</div></div>';
    };
    function applyPause(reason) {
      var j = JOBS[jobIdx];
      closeOverlays(true);
      plainPause();
      if (j && j.paused) {
        j.pauseReason = reason; saveJobs();
        var q = syncQ[syncQ.length - 1]; if (q && /Paused/.test(q.what || '')) q.what = 'Status: Paused · ' + reason;
        toast('Paused · ' + reason + ' — the clock has stopped', 'pause_circle');
      }
    }
    ACT.pauseJob = function () {
      if (!state.onsite || !mineRunning()) return;
      var el = sheetEl('ov-pause'), b = $('[data-sheetbody]', el);
      b.style.background = '#F5F7FA';
      b.innerHTML = pauseSheetHtml('', 'Pause');
      b.onclick = function (ev) {
        var r = ev.target.closest('[data-preason]');
        if (r && r.dataset.preason !== 'Other') { applyPause(r.dataset.preason); return; }
        var other = $('[data-pother]', b);
        if (r) { other.hidden = false; $('[data-pnote]', b).focus(); return; }
        if (ev.target.closest('[data-pgo]')) {
          var note = norm($('[data-pnote]', b).value);
          applyPause(note ? 'Other — ' + note : 'Other');
        }
      };
      go('ov-pause', 'overlay');
    };
    // starting again clears the reason
    var plainBegin = ACT.start;
    ACT.start = function () { var j = JOBS[jobIdx]; if (j && j.pauseReason) { j.pauseReason = ''; saveJobs(); } return plainBegin.apply(this, arguments); };
  })();

  /* Dec 14: the job's own header shows its status and the buttons that
     status allows, the same as the card on Home — one strip under the
     header on every job tab.
       Dispatched   En route · Start
       En route     "On the way · 12 min" · Start
       In progress  "Pause · 0:08" (the timer is on the button) · Complete
       Paused       "Paused · Lunch" · a grey "Paused" button that resumes
     (Nov 5 call, 30-31 min: the button says Pause with the timer; after a
     pause it is grey and says Paused, a tap carries on.)
     The single Start / Complete button that sat in the header gives way to
     it; the kebab stays. */
  (function () {
    var strips = [];
    var seen = [];
    jobHeaderBtns.forEach(function (btn) {
      var hdr = btn.parentElement;
      if (!hdr || seen.indexOf(hdr) > -1) return;
      seen.push(hdr);
      var s = document.createElement('div');
      s.dataset.jobstate = '1';
      s.setAttribute('style', 'display:flex;align-items:center;gap:8px;padding:8px 14px;background:#fff;border-bottom:1px solid #EDF0F5;flex:none');
      s.innerHTML = '<span data-jschip style="flex:0 1 auto;margin-right:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:600 13px/1 Geist;border-radius:6px;padding:8px 9px"></span><span data-jsbtns style="display:flex;gap:8px;flex:none"></span>';
      hdr.parentNode.insertBefore(s, hdr.nextSibling);
      s.addEventListener('click', function (ev) {
        if (ev.target.closest('[data-jschip]')) {
          var pj = JOBS[jobIdx] || {};
          if (pj.paused && pj.pausedFrom !== 'drive') { ev.stopPropagation(); changePauseReason(); }
          return;
        }
        var b = ev.target.closest('[data-jsact]'); if (!b) return;
        ev.stopPropagation();
        var a = b.dataset.jsact;
        if (a === 'enroute') ACT.enroute();
        else if (a === 'start') ACT.start();
        else if (a === 'pause') ACT.pauseJob();
        else if (a === 'complete') ACT.complete();
        setTimeout(paintJobState, 60);
      });
      strips.push(s);
    });
    var BTN = 'height:44px;display:inline-flex;align-items:center;gap:5px;padding:0 13px;border-radius:10px;font:600 14.5px/1 Geist;cursor:pointer;white-space:nowrap;';
    var KIND = {
      primary: BTN + 'background:#4A6FA5;color:#fff',
      green: BTN + 'background:#16A34A;color:#fff',
      line: BTN + 'background:#fff;color:#4A6FA5;border:1px solid #C8D5E8',
      grey: BTN + 'background:#546478;color:#fff'
    };
    function btn(act, icon, label, kind) {
      return '<span data-tap="1" data-jsact="' + act + '" style="' + KIND[kind] + '"><span class="mif" style="font-size:18px">' + icon + '</span>' + label + '</span>';
    }
    var lastKey = '';
    function paintJobState() {
      // the old single button in the header is gone
      jobHeaderBtns.forEach(function (b) { b.style.display = 'none'; });
      var j = JOBS[jobIdx] || {};
      var st = curStatus();
      var hide = !!viewPast || st === 'completed';
      var txt = '', fg = '#4A6FA5', bg = '#EBF0F8', btns = '', timer = '';
      if (st === 'dispatched') {
        txt = j.reopened ? reopenTag(j) : 'Dispatched';
        if (j.reopened) { fg = '#B45309'; bg = '#FEF3E2'; }
        btns = btn('enroute', 'navigation', 'En route', 'line') + btn('start', 'play_arrow', 'Start', 'primary');
      } else if (st === 'enroute') {
        var d = clock.drive + (clock.mode === 'drive' && clock.since ? (Date.now() - clock.since) / 1000 : 0);
        txt = 'On the way · ' + Math.max(1, Math.round(d / 60)) + ' min';
        btns = btn('start', 'play_arrow', 'Start', 'primary');
      } else if (st === 'inprogress') {
        var w = clock.work + (clock.mode === 'work' && clock.since ? (Date.now() - clock.since) / 1000 : 0);
        txt = ''; timer = shortClock(w);
        btns = btn('pause', 'pause', 'Pause · <span data-jstimer style="font-variant-numeric:tabular-nums"></span>', 'line') + (isHelper(j) ? '' : btn('complete', 'task_alt', 'Complete', 'green'));
      } else if (st === 'paused') {
        txt = j.pausedFrom === 'drive' ? 'Paused · on the way' : 'Paused' + (j.pauseReason ? ' · ' + j.pauseReason : '');
        fg = '#546478'; bg = '#EDF0F5';
        btns = btn('start', 'play_arrow', 'Paused', 'grey');
      }
      var key = st + '|' + btns.length + '|' + hide;
      strips.forEach(function (s) {
        s.style.display = hide ? 'none' : 'flex';
        var c = s.children[0], bb = s.children[1];
        var canChange = st === 'paused' && j.pausedFrom !== 'drive';
        var ck = txt + '|' + canChange;
        if (c.dataset.ck !== ck) {
          c.textContent = txt;
          // Dec 14: a wrong tap on the reason is fixed here — the chip opens the reasons again
          if (canChange) { var ic = document.createElement('span'); ic.className = 'mi'; ic.textContent = 'expand_more'; ic.setAttribute('style', 'font-size:16px;vertical-align:-3px;margin-left:2px'); c.appendChild(ic); }
          c.dataset.ck = ck;
        }
        if (canChange) { c.dataset.tap = '1'; c.style.cursor = 'pointer'; } else { delete c.dataset.tap; c.style.cursor = ''; }
        c.style.color = fg; c.style.background = bg;
        c.style.display = txt ? '' : 'none';
        bb.style.marginLeft = txt ? '' : 'auto';
        if (bb.dataset.key !== key) { bb.innerHTML = btns; bb.dataset.key = key; }
        var tm = bb.querySelector('[data-jstimer]');
        if (tm && tm.textContent !== timer) tm.textContent = timer;
      });
      lastKey = key;
    }
    /* Dec 14: the reason is picked in one tap with no Save (Marek, Nov 5),
       so a wrong tap is fixed afterwards: a tap on "Paused · Lunch" opens
       the same list and the new reason replaces the old one. The pause
       itself and its start time do not change. */
    function changePauseReason() {
      var j = JOBS[jobIdx]; if (!j || !j.paused) return;
      var el = sheetEl('ov-pause'), b = $('[data-sheetbody]', el);
      var cur = (j.pauseReason || '').replace(/^Other.*$/, 'Other');
      b.style.background = '#F5F7FA';
      b.innerHTML = pauseSheetHtml(cur, 'Save reason');
      function apply(reason) {
        closeOverlays(true);
        if (reason === j.pauseReason) return;
        j.pauseReason = reason; saveJobs();
        queued('Job status', 'Pause reason: ' + reason);
        paintJob(); paintJobState();
        toast('Reason changed · ' + reason, 'pause_circle');
      }
      b.onclick = function (ev) {
        var r = ev.target.closest('[data-preason]');
        if (r && r.dataset.preason !== 'Other') { apply(r.dataset.preason); return; }
        var other = $('[data-pother]', b);
        if (r) { other.hidden = false; $('[data-pnote]', b).focus(); return; }
        if (ev.target.closest('[data-pgo]')) {
          var note = norm($('[data-pnote]', b).value);
          apply(note ? 'Other — ' + note : 'Other');
        }
      };
      go('ov-pause', 'overlay');
    }
    // the same on Home: the card's "Paused · Lunch" chip
    document.addEventListener('click', function (ev) {
      var hc = ev.target.closest && ev.target.closest('[data-statuschip]'); if (!hc) return;
      var hj = JOBS[jobIdx] || {};
      if (hj.paused && hj.pausedFrom !== 'drive') { ev.stopPropagation(); changePauseReason(); }
    }, true);
    var p0 = paintStartButtons;
    paintStartButtons = function () { p0.apply(this, arguments); paintJobState(); };
    var j0 = paintJob;
    paintJob = function () { j0.apply(this, arguments); paintJobState(); };
    setInterval(paintJobState, 1000);
    paintJobState();
  })();


  /* Nov 5: a card payment ends with the customer signing the receipt with a
     finger, as on a card terminal. The signature goes on the invoice PDF. */
  var cardSig = recall('cardSig', '');
  var paySigned = false, openPaySign = function () { };
  (function () {
    var el = sheetEl('ov-cardsign'), b = $('[data-sheetbody]', el);
    // the charge has gone through — the sheet does not close on a stray tap
    el.firstElementChild.removeAttribute('data-back');
    /* Figma 12.12 ("take payment" with the signature, phone and tablet):
       the amount and how it came in as the title, the line for the
       technician, the pad in a white card, Clear and Done side by side.
       Done waits for a signature. */
    b.classList.add('fe-signsheet');
    b.innerHTML = '<div class="fg-grip"><div></div></div>' +
      '<div class="fg-sheethead"><span class="fg-sheettitle" data-csamt>Approved</span></div>' +
      '<div class="fm-intro">Hand the phone to the customer. Their signature goes on the receipt and the invoice PDF.</div>' +
      '<div class="fe-card fe-signcard"><div class="fe-signbox"><span>Customer signs here</span></div></div>' +
      '<div class="fm-foot"><div class="fg-textbtn2" data-tap="1" data-csclear>Clear</div>' +
      '<div class="fg-primary fg-off" data-tap="1" data-csgo>Done</div></div>';
    function csOff(off) { $('[data-csgo]', b).classList.toggle('fg-off', !!off); }
    var pad = signaturePad('ov-cardsign', 'Customer signs here', function () { csOff(false); });
    b.onclick = function (ev) {
      if (ev.target.closest('[data-csclear]')) { if (pad) pad.clear(); csOff(true); return; }
      if (!ev.target.closest('[data-csgo]')) return;
      if (pad && !pad.isSigned()) { toast('The customer signs first', 'draw'); return; }
      var cv = $('canvas', b);
      cardSig = cv ? cv.toDataURL('image/png') : '';
      remember('cardSig', cardSig);
      closeOverlays(true);
      paySigned = true;
      ACT.payInline();
      paintCardSig();
    };
    openPaySign = function (m) {
      var amtEl = $$('[data-payamt]').filter(function (e) { return e.offsetParent; })[0];
      var taking = amtEl ? parseFloat(String(amtEl.value).replace(/[^0-9.]/g, '')) : NaN;
      if (!isFinite(taking) || taking <= 0) taking = payAmount;
      if (pad) pad.clear();
      csOff(true);
      // financing is not money in hand — the lender pays later (Financing pending)
      // the sum is the payment, not the notes handed over: the change is on the payment screen
      $('[data-csamt]', b).textContent = fmt(Math.min(taking, payAmount)) + ' • ' +
        (m.id === 'financing' ? 'Financing — the lender pays later' : m.name + ' received');
      go('ov-cardsign', 'overlay');
    };
    ACT.stripePay = function () {
      var amt = $('#ov-stripe [data-stripeamt]');
      var btn = $('#ov-stripe [data-stripebtn]');
      if (btn) btn.textContent = 'Processing…';
      setTimeout(function () {
        closeOverlays(true);
        stripeApproved = true;
        if (pad) pad.clear();
        csOff(true);
        $('[data-csamt]', b).textContent = (amt ? amt.textContent : '') + ' • Card approved';
        go('ov-cardsign', 'overlay');
      }, 900);
    };
  })();
  // the paid invoice shows the signature the PDF carries
  function paintCardSig() {
    var R = receiptRefs(); if (!R) return;
    var card = R.title.closest('div[style*="border-radius"]') || R.title.parentElement.parentElement;
    var box = $('[data-cardsig]', byId('inv-paid'));
    if (!box) {
      box = document.createElement('div'); box.dataset.cardsig = '1';
      box.className = 'fe-card fe-sigcard';
      card.insertAdjacentElement('afterend', box);
    }
    var show = !!cardSig && !!receipt;
    box.hidden = !show;
    if (!show) return;
    var j = JOBS[jobIdx] || {};
    // Figma 12.12 ("paid"): a card of its own — the heading, the signature on a tinted box, who and when
    box.innerHTML = '<div class="fe-h">Customer signature</div>' +
      '<div class="fe-sigimg"><img alt="Customer signature" src="' + cardSig + '"></div>' +
      '<div class="fe-sigcap">' + (j.name || 'Customer') + ' · ' + (invPaidAt || '') + '</div>';
  }
  paintCardSig();

  /* Jean, Nov 5: Start and Pause swap Home for its running twin, and the
     page jumped to the top. The job card stays where the thumb left it. */
  (function () {
    var plainGo = go;
    go = function (id, mode) {
      var from = curPage();
      var swap = from !== id && /^home(-active)?$/.test(from || '') && /^home(-active)?$/.test(id || '');
      var y = swap && jobCard && jobCard.isConnected ? jobCard.getBoundingClientRect().top : null;
      if (id === 'est-preview') paintPreview();
      plainGo(id, mode);
      // the Sync screen was painted only when the connection changed — opened
      // with nothing waiting, it was a title and a button
      if (id === 'sync') paintSync();
      if (id === 'est-preview') paintPreviewNote();
      if (id === 'job-general') paintMediaBlocks();
      if (y === null) return;
      function settle() {
        var sc = $('.sc', byId(id));
        if (sc && jobCard && sc.contains(jobCard)) sc.scrollTop += jobCard.getBoundingClientRect().top - y;
      }
      settle(); requestAnimationFrame(settle); setTimeout(settle, 80);
    };
    window.__proto && (window.__proto.go = go);
  })();

  function boot() {
    mvpTrim();
    // Figma 12.12: Forms and the AC Report Card (after mvpTrim: it works on what mvpTrim leaves).
    // A slip in it must not keep the app from starting.
    try { rcFigma(); } catch (e) { MISS.push('rc-card :: ' + e.message); console.error(e); }
    renderExpenses();
    paintDraftAction();
    stack = [{ id: 'splash', mode: 'root' }];
    $$('.screen,.overlay', phone).forEach(function (e) { e.classList.remove('on', 'leaving'); });
    byId('splash').classList.add('on');
    paintPayScreens();          // the invoice screens carry the saved number and sums before anyone sees them
    chrome();
    setTimeout(function () { byId('splashBar').style.width = '100%'; }, 120);
    // "keep me signed in" means exactly that — no login every morning
    setTimeout(function () { go(recall('signedIn', false) ? homeScreen() : 'login', 'replace'); }, 1600);
  }
  /* =========================================================
     Figma "mobile app" page, 12.12 — Home in the designer's layout.

     Overview and Next jobs are each one white card; the job card reads
     time and status, name, the call, address and phone, Notes, Client
     History, then the three buttons. Nothing here is rebuilt: the nodes
     the rest of this file holds keep their place and their handlers —
     they are named for the stylesheet (app.css, ".fh-…"), and the few
     things a stylesheet cannot know (which Overview block is first and
     last on screen, a chip's word and its count) are written as
     attributes each time Home is repainted.
     ========================================================= */
  (function () {
    var home = byId('home'), active = byId('home-active');
    if (!home || !jobCard) return;
    var hs = $('.sc', home);
    var title = sel(home, '~Overview')[0], headRow = title && title.parentElement;
    var week = sel(home, 'Week')[0], segRow = week && week.parentElement;
    var grid = $$('div', home).filter(function (e) { return e.style.gridTemplateColumns === '1fr 1fr'; })[0];
    if (title) title.classList.add('fh-ovtitle');
    if (headRow) headRow.classList.add('fh-ovhead');
    if (segRow) segRow.classList.add('fh-seg');
    if (grid) grid.classList.add('fh-grid');

    // Next jobs: the heading, the job and its empty / loading states in one card
    var heading = sel(home, 'Next jobs')[0] || sel(home, 'Current job')[0] || sel(home, 'Nothing left today')[0];
    var nextHead = heading && heading.parentElement;
    if (nextHead && hs && nextHead.parentElement === hs) {
      nextHead.classList.add('fh-nexthead');
      var wrap = document.createElement('div');
      wrap.className = 'fh-next';
      hs.insertBefore(wrap, nextHead);
      var stop = $('[data-homeempty]', hs), n = nextHead;
      while (n) {
        var nx = n.nextSibling;
        if (n !== upcomingBox) wrap.appendChild(n);
        if (n === stop) break;
        n = nx;
      }
    } else MISS.push('home :: next jobs card');

    var CHIPS = '[data-go="ov-note-detailed"],[data-go="ov-note-tech"],[data-go="ov-note-private"],[data-go="cust-jobs"],[data-go="photos"],[data-go="files"]';
    function setAttr(el, k, v) { if (el.getAttribute(k) !== v) el.setAttribute(k, v); }
    function pass() {
      // which Overview block opens the card and which closes it
      if (headRow && grid && headRow.parentElement === grid.parentElement) {
        var segs = [], e = headRow;
        while (e) { segs.push(e); if (e === grid) break; e = e.nextElementSibling; }
        if (e === grid) {
          var vis = segs.filter(function (s) { return s.style.display !== 'none' && !s.hidden; });
          segs.forEach(function (s) {
            s.classList.add('fh-ov');
            var pos = ((s === vis[0] ? 'first ' : '') + (s === vis[vis.length - 1] ? 'last' : '')).trim() || 'mid';
            setAttr(s, 'data-fpos', pos);
          });
        }
      }
      // "Job 2" / "5 Jobs" → the word, then the count in a round badge
      $$(CHIPS, jobCard).forEach(function (c) {
        if (c.parentElement && !/fh-(notes|hist)/.test(c.parentElement.className)) return;
        var t = norm(c.textContent), label = t, count = '';
        var a = /^(\d+)\s+(.+)$/.exec(t), b = /^(.+?)\s+(\d+)$/.exec(t);
        if (a) { count = a[1]; label = a[2]; } else if (b) { label = b[1]; count = b[2]; }
        if (/^Jobs?$/.test(label) && a) label = 'Jobs';
        c.classList.add('fh-chip');
        setAttr(c, 'data-fl', label); setAttr(c, 'data-fc', count);
      });
    }
    var mo = new MutationObserver(function () { run(); });
    var OPTS = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style', 'hidden'] };
    function run() {
      mo.disconnect();
      try { pass(); } catch (err) { console.warn('[proto] figma home', err); }
      mo.observe(home, OPTS); if (active) mo.observe(active, OPTS);
    }
    run();
  })();

  /* =========================================================
     Figma "mobile app" page, 12.12 — the job's screens in the designer's
     layout: "Job details" in the header, the tabs as a segmented pill, and
     on General each card with its count in a round badge and a "+" in the
     head. As on Home, the nodes the rest of this file holds stay where
     they are and keep their handlers; they are named for the stylesheet
     (app.css, ".fj-…"). The status strip under the header stays (11.12
     review, item 1): the frames draw no status, timer or Pause.
     ========================================================= */
  var paintJobFiles = null;
  (function () {
    $$('[data-jobstate]', phone).forEach(function (s) {
      var hdr = s.previousElementSibling; if (!hdr) return;
      hdr.classList.add('fj-head');
      var t = $$('span', hdr).filter(function (e) { return !e.children.length && norm(e.textContent) === 'Job'; })[0];
      if (t) t.textContent = 'Job details';
    });

    var root = byId('job-general'); if (!root) return;
    var sc = $$('.sc', root).filter(function (e) { return /overflow-y/.test(e.getAttribute('style') || ''); })[0];
    if (!sc) { MISS.push('job-general :: figma layout'); return; }
    sc.classList.add('fj-page');
    function plus(attrs, label) {
      var b = document.createElement('span');
      b.className = 'fj-plus'; b.dataset.tap = '1';
      Object.keys(attrs).forEach(function (k) { b.dataset[k] = attrs[k]; });
      b.setAttribute('role', 'button'); b.setAttribute('aria-label', label);
      b.innerHTML = '<span class="mi">add_circle_outline</span>';
      return b;
    }

    // the customer's card: the name, "5 jobs", Job history on one line, the block of two fields open
    var hist = byIcon(sc, 'history')[0], custCard = hist && hist.closest('.fj-page > div');
    if (custCard) {
      custCard.classList.add('fj-cust');
      var over = custCard.firstElementChild;
      if (over && /uppercase/.test(over.getAttribute('style') || '')) over.style.display = 'none';
      var hsub = $('span span', hist.parentElement); if (hsub) hsub.style.display = 'none';
      var al = sel(custCard, 'Additional information')[0]; if (al) al.classList.add('fj-addlabel');
    } else MISS.push('job-general :: customer card');

    // Media: the badge beside the title, "+" for a new photo; the title opens the Photos sheet
    paintMediaBlocks();
    var mcount = $('[data-mediacount]', root), mhead = mcount && mcount.parentElement;
    if (mhead) {
      mhead.classList.add('fj-cardhead');
      mcount.className = 'fj-badge'; mcount.removeAttribute('style');
      var mt = mhead.firstElementChild;
      mt.classList.add('fj-ttl'); mt.dataset.tap = '1'; mt.dataset.go = 'photos'; mt.dataset.mode = 'push';
      mhead.appendChild(plus({ act: 'addPhoto' }, 'Add photo'));
    } else MISS.push('job-general :: media head');

    // Files: the job's files as rows in the card — the same rows the Files sheet holds
    var upIc = byIcon(root, 'upload_file')[0], up = upIc && upIc.parentElement, fcard = up && up.parentElement;
    var filesSc = $('#files .sc'), upBtn = $('#files [data-fileup]');
    if (fcard && filesSc) {
      var ft = fcard.firstElementChild;
      var fhead = document.createElement('div'); fhead.className = 'fj-cardhead';
      fcard.insertBefore(fhead, ft);
      ft.classList.add('fj-ttl'); ft.dataset.tap = '1'; ft.dataset.go = 'files'; ft.dataset.mode = 'push';
      fhead.appendChild(ft);
      var fcount = document.createElement('span'); fcount.className = 'fj-badge'; fhead.appendChild(fcount);
      var fplus = plus({ fjfileup: '1' }, 'Upload file'); fhead.appendChild(fplus);
      fplus.addEventListener('click', function (ev) { ev.stopPropagation(); if (upBtn) upBtn.click(); }, true);
      var fbox = document.createElement('div'); fbox.dataset.jobfiles = '1';
      fcard.replaceChild(fbox, up);
      paintJobFiles = function () {
        var rows = $$(':scope > div', filesSc).filter(function (r) { return r.dataset.fileopen; });
        fbox.innerHTML = '';
        rows.forEach(function (r) {
          var c = r.cloneNode(true);
          c.addEventListener('click', function (ev) {
            ev.stopPropagation();
            var del = ev.target.closest('[data-fdel]'), od = del && $('[data-fdel]', r);
            if (od) od.click(); else r.click();
          });
          fbox.appendChild(c);
        });
        if (!rows.length) fbox.innerHTML = '<div class="fj-empty">No files have been added to this job.</div>';
        fcount.textContent = String(rows.length);
      };
      new MutationObserver(function () { paintJobFiles(); }).observe(filesSc, { childList: true });
      paintJobFiles();
    } else MISS.push('job-general :: files card');

    // Items: the badge, "+" in the head; the button under the list gives way to it
    if (jobItemsRefs) {
      var ih = jobItemsRefs.count.parentElement;
      ih.classList.add('fj-cardhead');
      ih.firstElementChild.classList.add('fj-ttl');
      jobItemsRefs.count.className = 'fj-badge'; jobItemsRefs.count.removeAttribute('style');
      ih.appendChild(plus({ act: 'jobAddItem' }, 'Add new item'));
      jobItemsRefs.add.classList.add('fj-gone');
      renderJobItems();
    }
  })();

  /* Figma 12.12 ("add item"): the catalog is a full-height sheet — the
     title and the X, the types as a filter row, the search under them,
     "Add custom item" as a solid row, a square "+" on each card that turns
     into − 2 + (and a blue edge) once added, and a wide Save beside the
     count. The rows, pills and counters are the ones catalog() wired. */
  (function () {
    var root = byId('est-catalog'); if (!root) return;
    var kids = $$(':scope > div', root);
    var head = kids[0], search = kids[1], chips = kids[2], foot = kids[kids.length - 1];
    var done = foot && $('[data-act="estCatalogDone"]', foot), arrow = head && byIcon(head, 'arrow_back')[0];
    if (!head || !search || !chips || !done || !arrow || !$('input', search)) { MISS.push('est-catalog :: figma layout'); return; }
    var sheet = document.createElement('div'); sheet.className = 'fg-sheet';
    sheet.innerHTML = '<div class="fg-grip"><div></div></div>';
    while (root.firstChild) sheet.appendChild(root.firstChild);
    root.appendChild(sheet);
    root.classList.add('fj-cat');
    head.className = 'fg-sheethead fg-inset'; head.removeAttribute('style');
    var ttl = $$('span', head).filter(function (e) { return e !== arrow; })[0];
    if (ttl) { ttl.className = 'fg-sheettitle'; ttl.setAttribute('style', 'flex:1'); }
    arrow.className = 'mi fg-x'; arrow.textContent = 'close'; arrow.removeAttribute('style');
    arrow.setAttribute('role', 'button'); arrow.setAttribute('aria-label', 'Close');
    head.appendChild(arrow);
    chips.classList.add('fj-chips'); chips.removeAttribute('style');
    sheet.insertBefore(chips, search);
    var first = chips.firstElementChild; if (first && norm(first.textContent) === 'All items') first.textContent = 'All';
    search.className = 'fj-catsearch'; search.removeAttribute('style');
    search.firstElementChild.className = 'fj-search'; search.firstElementChild.removeAttribute('style');
    $('input', search).placeholder = 'Search...';
    $('input', search).removeAttribute('style'); $('input', search).className = '';
    var custom = $('[data-go="est-custom-item"]', root); if (custom) custom.classList.add('fj-customrow');
    foot.classList.add('fg-sheetfoot', 'fj-foot2', 'fj-catfoot'); foot.removeAttribute('style');
    done.textContent = 'Save'; done.className = 'fg-primary'; done.removeAttribute('style');
  })();

  /* =========================================================
     Figma "mobile app" page, 12.12 — the Estimate and Finance tabs, the
     invoice, the paid invoice, Take payment and the signature in the
     designer's layout. As on the job's other tabs, the nodes the rest of
     this file holds stay where they are and keep their handlers and their
     texts; they are named for the stylesheet (app.css, ".fe-…"), and what
     the frames put elsewhere is moved, not rebuilt. What is built at run
     time (Take payment, the signature sheet, the invoice lines, the
     invoice preview) is drawn that way where it is built.
     ========================================================= */
  (function () {
    function bodyOf(root) {
      return $$('.sc', root).filter(function (e) { return /overflow-y/.test(e.getAttribute('style') || ''); })[0] || null;
    }
    function cardOf(el) {
      while (el && !/border-radius:1[12]px/.test(el.getAttribute('style') || '')) el = el.parentElement;
      return el;
    }
    function leaf(root, re) {
      return $$('span,div', root).filter(function (e) { return !e.children.length && re.test(norm(e.textContent)); })[0] || null;
    }

    /* ---- the invoice (created or sent) and the paid invoice ---- */
    ['inv-sent', 'inv-paid'].forEach(function (id) {
      var root = byId(id); if (!root) return;
      // the same header as the job's other tabs; no status strip once there is an invoice (11.12 review, section 3)
      var hdr = root.firstElementChild;
      if (hdr) {
        hdr.classList.add('fj-head');
        var t = $$('span', hdr).filter(function (e) { return !e.children.length && norm(e.textContent) === 'Job'; })[0];
        if (t) t.textContent = 'Job details';
      }
      var sc = bodyOf(root); if (!sc) { MISS.push(id + ' :: figma layout'); return; }
      sc.classList.add('fe-page');
      // the invoice card: the number and the status pill, the timeline, the amount as a plain row
      var no = leaf(root, /^(Invoice)$/i), icard = no && cardOf(no);
      if (icard) {
        icard.classList.add('fe-invcard');
        if (icard.lastElementChild) icard.lastElementChild.classList.add('fe-amount');
      } else MISS.push(id + ' :: invoice card');
      // "Invoice details" and, on the paid one, "Payment": the heading in the card's own weight
      $$('span,div', root).filter(function (e) { return !e.children.length && /^(invoice details|payment)$/i.test(norm(e.textContent)); }).forEach(function (h) {
        var c = cardOf(h); if (!c) return;
        c.classList.add('fe-kvcard');
        h.classList.add('fe-kvh');
        if (/^payment$/i.test(norm(h.textContent))) c.classList.add('fe-receipt');
      });
    });
    var sent = byId('inv-sent');
    if (sent) {
      // the row that opens the signed estimate, under the switch that attaches it
      $$('[data-act="openApproved"]', sent).forEach(function (r) { r.classList.add('fe-openrow'); });
    }
    var paid = byId('inv-paid'), psc = paid && bodyOf(paid);
    if (psc) {
      // Figma ("paid"): Items, Payment, Customer signature, Invoice details, then Email and Print
      var mail = $('[data-act="invMail"]', psc), row = mail && mail.parentElement;
      var det = $$('.fe-kvcard', psc).filter(function (c) { return !c.classList.contains('fe-receipt'); })[0];
      if (row && det) { row.classList.add('fe-btnrow'); psc.insertBefore(row, det.nextSibling); }
      else MISS.push('inv-paid :: email and print');
    }
  })();

  /* Figma 12.12 ("add option"): the form is a sheet over the estimate — the
     title and an X, the fields each under its label, the note always
     there, the items in one card with "+" in their heading, and Cancel and
     Save held at the bottom. The same form edits an option. */
  (function () {
    var root = byId('est-new-option'); if (!root) return;
    var kids = $$(':scope > div', root), head = kids[0], body = kids[1];
    var x = head && byIcon(head, 'close')[0], save = head && $('[data-act="estSaveOption"]', head);
    var add = $('[data-act="optAddItem"]', root), ihead = optItemsBox && optItemsBox.firstElementChild;
    if (!x || !save || !body || !add || !ihead) { MISS.push('est-new-option :: figma layout'); return; }
    var sheet = document.createElement('div'); sheet.className = 'fg-sheet';
    sheet.innerHTML = '<div class="fg-grip"><div></div></div>';
    while (root.firstChild) sheet.appendChild(root.firstChild);
    root.appendChild(sheet);
    head.className = 'fg-sheethead fg-inset'; head.removeAttribute('style');
    var ttl = $('[data-formtitle]', head) || $$('span', head).filter(function (e) { return e !== x; })[0];
    if (ttl) { ttl.className = 'fg-sheettitle'; ttl.removeAttribute('style'); }
    x.className = 'mi fg-x'; x.removeAttribute('style');
    x.setAttribute('role', 'button'); x.setAttribute('aria-label', 'Close');
    head.appendChild(x);
    body.classList.add('fe-form');
    var foot = document.createElement('div');
    foot.className = 'fg-sheetfoot fj-foot2';
    foot.innerHTML = '<div class="fg-textbtn2" data-tap="1" data-go="BACK">Cancel</div>';
    foot.appendChild(save);
    sheet.appendChild(foot);
    paintOptionSave();
    // "Option items" and "+": the way the list grows is in its heading
    var row = document.createElement('div'); row.className = 'fe-secthead';
    optItemsBox.insertBefore(row, ihead);
    ihead.removeAttribute('style'); ihead.className = 'fj-lb';
    row.appendChild(ihead);
    add.className = 'fj-plus'; add.removeAttribute('style');
    add.setAttribute('role', 'button'); add.setAttribute('aria-label', 'Add new items');
    add.innerHTML = '<span class="mi">add_circle_outline</span>';
    row.appendChild(add);
    if (optEmptyState) optEmptyState.classList.add('fe-optempty');
    // Summary, Adjust the price: headings in the labels' weight, the sums in a card of rows
    ['Summary', 'Adjust the price'].forEach(function (t) {
      var h = sel(root, t)[0]; if (!h) return;
      h.classList.add('fe-formh');
      if (t === 'Summary' && h.nextElementSibling) h.nextElementSibling.classList.add('fe-sumcard');
    });
    optionNoteArea();
  })();

  /* Figma 12.12 ("estimate", "read only (estimate)"): under the tabs a
     plain line with the estimate's number and the link to its preview;
     "Options list" with the count and the price range under it and "+" on
     the right; the option cards; Deposit as one card with its field and
     six amounts; Photos as a card with an upload area; "Add option" and
     "Present to customer" held at the bottom. The status chip stays — the
     draft screen is also Sent, Changes requested and Declined (11.12
     review, item 6). Declined, and a finished job opened to be read, are
     the read-only frame: no "+", no menus, the deposit as a value, no
     buttons. */
  (function () {
    var root = byId('est-draft'); if (!root || !optList) return;
    var sc = optList.parentElement;
    sc.classList.add('fe-page', 'fe-est');
    // the strip
    var pv = $('[data-go="est-preview"]', root), strip = pv && pv.parentElement;
    if (strip) {
      strip.classList.add('fe-strip');
      [].slice.call(pv.childNodes).forEach(function (n) { if (n.nodeType === 3) n.remove(); });
      var pt = document.createElement('span'); pt.dataset.estpv = '1'; pt.textContent = 'Preview draft';
      pv.appendChild(pt);
    } else MISS.push('est-draft :: strip');
    // "Options list", the count and the range, "+"
    var head = sel(sc, 'Options list')[0], cnt = optFooters[0], range = $('[data-range]', root);
    if (head && cnt) {
      var hrow = document.createElement('div'); hrow.className = 'fe-opthead';
      sc.insertBefore(hrow, head);
      var left = document.createElement('div'); left.style.cssText = 'flex:1;min-width:0';
      hrow.appendChild(left);
      head.removeAttribute('style'); head.className = 'fe-h';
      left.appendChild(head);
      var line = document.createElement('div'); line.className = 'fe-optcount';
      var oldRow = cnt.parentElement;
      line.appendChild(cnt);
      if (range) { line.appendChild(document.createTextNode(' ')); line.appendChild(range); }
      left.appendChild(line);
      if (oldRow && !oldRow.children.length) oldRow.remove();
      var plus = document.createElement('span');
      plus.className = 'fj-plus'; plus.dataset.tap = '1'; plus.dataset.act = 'newOption'; plus.dataset.estplus = '1';
      plus.setAttribute('role', 'button'); plus.setAttribute('aria-label', 'Add option');
      plus.innerHTML = '<span class="mi">add_circle_outline</span>';
      hrow.appendChild(plus);
    } else MISS.push('est-draft :: options head');
    optList.classList.add('fe-opts');
    if (optAddBtn && optAddBtn.parentElement === optList) optAddBtn.classList.add('fj-gone');
    // Deposit: the title and the help move into the card
    var down = planRefs && planRefs.down, dcard = down && down.parentElement;
    var dhead = sel(sc, 'Deposit').filter(function (e) { return e.parentElement === sc; })[0];
    if (dcard && dhead) {
      var why = dhead.nextElementSibling;
      dcard.dataset.depcard = '1'; dcard.classList.add('fe-depcard');
      var dh = document.createElement('div'); dh.className = 'fe-dephead';
      dhead.removeAttribute('style'); dhead.className = 'fe-h';
      dh.appendChild(dhead);
      var val = document.createElement('span'); val.dataset.depval = '1'; val.className = 'fe-pillval';
      dh.appendChild(val);
      dcard.insertBefore(dh, dcard.firstChild);
      if (why && why !== dcard) { why.removeAttribute('style'); why.className = 'fe-help'; dcard.insertBefore(why, dh.nextSibling); }
      paintDeposit();
    } else MISS.push('est-draft :: deposit card');
    // the footer: the two buttons in one row, the paper line under them
    paintOptions();          // the footer's "Add option" is made on a paint
    paintDraftAction();
    var foot = optSendBtn;
    while (foot && foot.parentElement && foot.parentElement !== root) foot = foot.parentElement;
    if (optSendBtn && optAddSecondary && foot && foot !== optSendBtn) {
      var row = document.createElement('div'); row.className = 'fe-estbtns';
      row.appendChild(optAddSecondary); row.appendChild(optSendBtn);
      var paper = $('[data-act="estPaper"]', foot);
      while (foot.firstChild) foot.removeChild(foot.firstChild);
      foot.removeAttribute('style'); foot.className = 'fg-sheetfoot fe-foot fe-estfoot';
      foot.appendChild(row);
      if (paper) foot.appendChild(paper);
      paintOptions();
      paintDraftAction();
    } else MISS.push('est-draft :: footer');
  })();

  /* Figma 12.12 ("actions"): the option's menu is a sheet — a grabber, the
     option's name and an X, and each action a bordered row of its own:
     Edit, Duplicate, the note, the descriptions, Delete in red. Sending
     and printing are the whole estimate's (QA 16.11, R-007.2; 11.12
     review, item 7), so they open from "⋮" on the line under the tabs. */
  (function () {
    var menu = byId('ov-option-menu'), root = byId('est-draft'); if (!menu || !root) return;
    var box = menu.children[1], card = box && box.firstElementChild, title = byId('optMenuName');
    var cancel = box && box.lastElementChild !== card ? box.lastElementChild : null;
    if (!card || !title) { MISS.push('ov-option-menu :: figma layout'); return; }
    function tidy(r) {
      var hid = r.style.display === 'none';
      r.removeAttribute('style'); r.className = 'fe-act';
      if (hid) r.style.display = 'none';
      return r;
    }
    var ICON = { optMenuNote: 'note_alt', optMenuDesc: 'visibility' };
    var whole = [], rows = [];
    $$(':scope > div', card).forEach(function (r) {
      if (r === title) return;
      tidy(r);
      var ic = $('.mi,.mif', r);
      if (ic) { ic.removeAttribute('style'); if (ICON[r.dataset.act]) ic.textContent = ICON[r.dataset.act]; }
      if (r.dataset.act === 'optMenuDel') r.classList.add('bad');
      if (r.dataset.act === 'optMenuSms') r.style.display = 'none';   // R-007.2 / W-13: SMS is Pro
      (/^optMenu(Mail|Sms|Print|Paper)$/.test(r.dataset.act || '') ? whole : rows).push(r);
    });
    function sheet(host, ttl, list, x) {
      host.removeAttribute('style'); host.className = 'fm-sheet fe-menu';
      host.innerHTML = '<div class="fg-grip"><div></div></div><div class="fg-sheethead"></div><div class="fm-sheetlist"></div>';
      var hd = host.children[1];
      ttl.removeAttribute('style'); ttl.className = 'fg-sheettitle';
      hd.appendChild(ttl); hd.appendChild(x);
      list.forEach(function (r) { host.children[2].appendChild(r); });
    }
    function closeX(el) {
      el = el || document.createElement('span');
      el.removeAttribute('style'); el.className = 'mi fg-x'; el.textContent = 'close';
      el.dataset.tap = '1'; el.dataset.go = 'BACK';
      el.setAttribute('role', 'button'); el.setAttribute('aria-label', 'Close');
      return el;
    }
    sheet(box, title, rows, closeX(cancel));
    // the estimate's own menu
    var em = document.createElement('div');
    em.className = 'overlay'; em.id = 'ov-est-menu';
    em.innerHTML = '<div style="position:absolute;inset:0;background:rgba(28,43,58,.42)" data-tap="1" data-go="BACK"></div><div></div>';
    ovLayer.appendChild(em);
    INFO['ov-est-menu'] = { id: 'ov-est-menu', title: 'Estimate menu', section: 'app', tabs: false, overlay: true };
    var et = document.createElement('span'); et.textContent = 'Estimate';
    sheet(em.children[1], et, whole, closeX());
    var strip = $('.fe-strip', root);
    if (strip && whole.length) {
      var k = document.createElement('span');
      k.className = 'mi fe-stripmore'; k.textContent = 'more_vert';
      k.dataset.tap = '1'; k.dataset.go = 'ov-est-menu';
      k.setAttribute('role', 'button'); k.setAttribute('aria-label', 'Estimate actions');
      strip.appendChild(k);
    }
  })();

  /* Figma 12.12 ("estimate", empty): a small disc with its icon, the title
     and the line of help in the middle, and the button held at the bottom
     with no icon. The words stay the app's — "No estimate yet" and the
     limit of options — and the estimate type is still asked first (11.12
     review, item 8). */
  (function () {
    var root = byId('est-empty'); if (!root) return;
    var ic = byIcon(root, 'request_quote')[0], disc = ic && ic.parentElement, box = disc && disc.parentElement;
    var btn = $('[data-act="newOption"]', root), foot = btn && btn.parentElement;
    if (!box || !foot) { MISS.push('est-empty :: figma layout'); return; }
    box.removeAttribute('style'); box.className = 'fe-empty';
    disc.removeAttribute('style'); disc.className = 'fe-emptyic';
    ic.removeAttribute('style'); ic.textContent = 'pending_actions';
    var t = disc.nextElementSibling, h = t && t.nextElementSibling;
    if (t) { t.removeAttribute('style'); t.className = 'fe-emptyt'; }
    if (h) { h.removeAttribute('style'); h.className = 'fe-emptys'; }
    foot.removeAttribute('style'); foot.className = 'fg-sheetfoot fe-foot';
    btn.removeAttribute('style'); btn.className = 'fg-primary';
  })();

  /* The estimate's states the frames do not draw — the customer's screen
     with the options and the signature, and the approved estimate — keep
     their content and wear the same parts as the drawn ones: the line
     under the tabs, the option card with quantity pills, headings in the
     cards' own weight, the signature on a tinted box, plain outlined
     buttons. */
  (function () {
    var apr = byId('est-approved');
    if (apr) {
      var pv = $('[data-go="est-preview"]', apr), strip = pv && pv.parentElement;
      if (strip) strip.classList.add('fe-strip');
      var sc = $$('.sc', apr).filter(function (e) { return /overflow-y/.test(e.getAttribute('style') || ''); })[0];
      if (sc) sc.classList.add('fe-page', 'fe-apr');
      var chg = $('[data-act="estChanges"]', apr); if (chg) chg.classList.add('fe-outbtn');
      var mail = sc && $('[data-act="optMenuMail"]', sc); if (mail) mail.parentElement.classList.add('fe-btnrow');
    }
    var cust = byId('est-customer');
    if (cust) {
      var csc = $('.sc', cust); if (csc) csc.classList.add('fe-cust');
    }
  })();

  /* Saving an option, the customer's signature and a payment each land on
     their screen as the only one in the history, so the header's back
     arrow had nothing to go back to — and inside a job there is no bottom
     navigation any more (Figma 12.12), which left no way out of the job.
     With nothing behind it, the arrow leaves the job for the tab it was
     opened from. */
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('.fj-head [data-go="BACK"]');
    if (!a || stack.length > 1 || !isJobScreen(curPage())) return;
    ev.stopPropagation(); ev.preventDefault();
    var t = tabOrigin;
    go(t && t !== 'home' && byId(t) ? t : homeScreen(), 'tab');
  }, true);

  /* =========================================================
     Figma "mobile app" page, 12.12 — the job's Forms tab and the AC Report
     Card (frames 6352:83065, 6352:101887, 6352:102071, 6352:102256,
     6357:102908, 6357:103760, 6357:104030).

     Forms is a list of cards, the status as a pill above the name. The
     Report Card opens as a screen of its own — a back chevron and "AC
     Report Card", no job header or tabs — with the key, five sections that
     fold open, and one Save under them.

     As in the passes before, nothing is rebuilt: the section bodies are the
     nodes the rest of this file wired (ratings, pickers, slot cameras,
     switches, signature pads); they are named for the stylesheet (app.css,
     ".fr-…" and ".ff-…") and re-seated where the frame puts them.

     Where the frames themselves are wrong the prototype keeps its own
     answer: all 54 items with their numbers and titles (the frames skip 6,
     7 and 16, call 49 "Location" and leave 54 unnamed), Condenser and
     Refrigerant in the look of the drawn Furnace, items 28–33 editable,
     badges and bars counted from the answers, photo slots with their label
     and a taken state, the change history, a Save that is off until
     something changed, and signatures that stay signed.
     ========================================================= */
  var rcLog = recall('rcLog', []);       // what changed since the last Save — the next entry of the change history
  var rcSig = recall('rcSig', {});       // { cust: { at, name, img }, tech: { at, img } }
  var RC_SEED_LATEST = 'Oct 7, 2026, 9:09 AM';
  var RC_ME = 'Marek Stroz';

  function rcKey() { return 'j' + jobIdx; }
  function rcSt() { var all = recall('rcState', {}); return all[rcKey()] || {}; }
  function rcSetSt(patch) {
    var all = recall('rcState', {}), s = all[rcKey()] || {};
    Object.keys(patch).forEach(function (k) { s[k] = patch[k]; });
    all[rcKey()] = s;
    remember('rcState', all);
  }
  function rcPaintSave() {
    var b = $('#rc-card [data-act="rcSave"]'); if (!b) return;
    var dirty = !!rcSt().dirty;
    b.classList.toggle('fg-off', !dirty);
    b.setAttribute('aria-disabled', dirty ? 'false' : 'true');
  }
  function rcSetDirty(on) {
    if (!!rcSt().dirty !== !!on) rcSetSt({ dirty: !!on });
    rcPaintSave();
  }
  function rcDateOnly(at) { return String(at || '').split(',').slice(0, 2).join(','); }

  /* which item a control belongs to: its number and its title */
  function rcItemOf(el) {
    var prow = el.closest('.fr-prow');
    if (prow) return { n: '', t: 'Photos · ' + norm(($('.fr-pname', prow) || prow).textContent) };
    var row = el.closest('.fr-lrow') || el.closest('.fr-item');
    if (row && row.classList.contains('fr-lrate')) row = row.previousElementSibling;
    var n = row && $('.fr-num', row), t = row && $('.fr-ititle', row);
    return { n: n ? norm(n.textContent) : '', t: t ? norm(t.textContent) : 'Report Card' };
  }
  function rcLogChange(el, from, to, tone, label) {
    var it = rcItemOf(el);
    var key = it.n + '|' + it.t + '|' + (label || '');
    var hit = rcLog.filter(function (r) { return r.key === key; })[0];
    if (hit) {
      hit.to = to || ''; hit.tone = tone;
      if (hit.from === hit.to) rcLog.splice(rcLog.indexOf(hit), 1);   // put back as it was: not a change
    } else {
      rcLog.push({ key: key, n: it.n, t: it.t + (label ? ' · ' + label : ''), from: from || '', to: to || '', tone: tone });
    }
    remember('rcLog', rcLog);
  }

  /* the card's status on the Forms list — only "Not started" is drawn */
  function rcStatus(j) {
    // a finished visit opened from History is read, not edited: no draft state of the current job on it
    if (viewPast) return j.rcFilled ? ['Completed', 'ok', ''] : ['Not started', '', ''];
    var st = rcSt();
    var sub = j.rcFilled && st.savedAt ? 'Latest change: ' + st.savedAt + ' (' + RC_ME + ')' : j.rcFilled ? 'Latest change: today (' + RC_ME + ')' : '';
    if (st.dirty) return ['Unsaved changes', 'warn', sub];
    if (!j.rcFilled) return ['Not started', '', ''];
    if (st.signed) return ['Completed', 'ok', sub];
    return ['In progress', 'brand', sub];
  }

  function rcOpen() { go('rc-card', 'push'); }

  /* Leaving with changes that were not saved asks first. The answers are on
     the phone either way (a draft), so "Leave without saving" loses nothing
     and the card says "Unsaved changes" on the Forms list. */
  function rcLeave() {
    if (viewPast || !rcSt().dirty) { back(); return; }
    confirmSheet({
      title: 'Save changes to the Report Card?',
      text: 'You made changes that are not saved yet. If you leave without saving, they stay on this phone as a draft.',
      ok: 'Save', primary: true, alt: 'Leave without saving',
      onOk: function () { rcDoSave(); back(); },
      onAlt: function () { back(); }
    });
  }

  function rcSigBox(who) {
    var el = who === 'cust' ? rcPads.custDate : rcPads.techBy;
    var card = el && el.closest('.fr-item');
    return card ? $('.sigwrap', card) : null;
  }
  function rcDoSave() {
    var j = JOBS[jobIdx], at = stamp();
    if (j) { j.rcFilled = true; saveJobs(); }       // M8-1: no Report Card hint once it is filled
    ['cust', 'tech'].forEach(function (w) {
      var pad = rcPads[w], box = rcSigBox(w), cv = box && $('canvas', box);
      if (!rcSig[w] || !pad || !pad.isSigned() || !cv) return;
      try { rcSig[w].img = cv.toDataURL('image/png'); } catch (e) { }
    });
    remember('rcSig', rcSig);
    var hist = recall('rcHistory', []);
    hist.unshift({
      at: at, by: RC_ME,
      rows: rcLog.length ? rcLog.map(function (r) { return { n: r.n, t: r.t, from: r.from, to: r.to, tone: r.tone }; })
        : [{ n: '', t: 'Report Card', from: '', to: 'Saved' }]
    });
    remember('rcHistory', hist);
    rcLog = []; remember('rcLog', rcLog);
    rcSetSt({ dirty: false, savedAt: at, signed: !!rcSig.tech, waiver: !!rcSig.cust });
    rcPaintHistory();
    rcPaint();
    queued('Report Card');
    toast(net.online ? 'Report Card saved' : 'Report Card saved locally — will sync');
  }

  /* the entries saved on this phone go above the board's own two */
  function rcPaintHistory() {
    var root = byId('rc-changes'), sc = root && $('.sc', root); if (!sc) return;
    $$('[data-rchist]', sc).forEach(function (e) { e.remove(); });
    var TONE = { 0: '#16A34A', 1: '#D97706', 2: '#DC2626' };
    var first = sc.firstChild;
    recall('rcHistory', []).forEach(function (h) {
      var g = document.createElement('div');
      g.dataset.rchist = '1';
      g.innerHTML = '<div style="display:flex;align-items:center;gap:9px;margin-bottom:9px"><span style="font:600 14px/1 Geist"></span>' +
        '<span style="font:600 11.5px/1 Geist;color:#4A6FA5;background:#EBF0F8;border-radius:5px;padding:4px 7px"></span></div>' +
        '<div style="font:400 12.5px/1 Geist;color:#8A97A8;margin-bottom:9px"></div>' +
        '<div style="background:#fff;border:1px solid #DDE3EE;border-radius:12px;overflow:hidden"></div>';
      g.children[0].children[0].textContent = h.at;
      g.children[0].children[1].textContent = h.rows.length + (h.rows.length === 1 ? ' change' : ' changes');
      g.children[1].textContent = 'by ' + h.by;
      h.rows.forEach(function (r, i) {
        var row = document.createElement('div');
        row.setAttribute('style', 'padding:12px 14px' + (i < h.rows.length - 1 ? ';border-bottom:1px solid #EDF0F5' : ''));
        row.innerHTML = '<div style="display:flex;gap:8px;font:500 14px/1.3 Geist;margin-bottom:8px"><span style="color:#8A97A8;font-weight:600;font-size:12px"></span><span></span></div>' +
          '<div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap"><span style="font:500 13.5px/1.3 Geist;color:#8A97A8;text-decoration:line-through"></span>' +
          '<span class="mi" style="font-size:16px;color:#A9B4C2">arrow_forward</span><span style="font:600 13.5px/1.3 Geist"></span></div>';
        row.children[0].children[0].textContent = r.n;
        row.children[0].children[1].textContent = r.t;
        var was = row.children[1].children[0], now = row.children[1].children[2];
        was.textContent = r.from || '—';
        if (!r.from) was.style.textDecoration = 'none';
        now.textContent = r.to || '—';
        now.style.color = !r.to ? '#8A97A8' : TONE[r.tone] || '#16A34A';
        g.lastElementChild.appendChild(row);
      });
      sc.insertBefore(g, first);
    });
  }

  /* Section badges and bars, counted from the answers. A rated section:
     green / orange / red by its Good / Attention / Immediate picks, grey for
     what is not rated yet; the badge is how many are flagged, red when any
     is Immediate. Household has only dropdowns, so its bar is how much of
     it is answered and it has no badge. */
  function paintRcBadges() {
    var scr = byId('rc-card'); if (!scr) return;
    $$('.fr-sec', scr).forEach(function (sec) {
      var bar = $('.fr-bar', sec), badge = $('.fr-badge', sec);
      if (!bar) return;
      var c = [0, 0, 0], rest = 0;
      var rated = $$('[data-rate]', sec);
      if (rated.length) {
        rated.forEach(function (r) { var v = +r.dataset.rate; if (v >= 0 && v <= 2) c[v]++; else rest++; });
      } else {
        $$('[data-has]', sec).forEach(function (b) { if (b.dataset.has === '1') c[0]++; else rest++; });
      }
      bar.innerHTML = c.map(function (n, i) { return n ? '<i data-r="' + i + '" style="flex:' + n + '"></i>' : ''; }).join('') +
        (rest ? '<i style="flex:' + rest + '"></i>' : '');
      if (badge) {
        var flagged = rated.length ? c[1] + c[2] : 0;
        badge.hidden = !flagged;
        badge.textContent = String(flagged);
        badge.dataset.tone = c[2] ? 'bad' : 'warn';
        badge.setAttribute('aria-label', flagged + ' flagged');
      }
      var sum = $('[data-rcsummary]', sec);
      if (sum) {
        sum.textContent = 'System Analysis — ' + c[0] + ' good, ' + c[1] + (c[1] === 1 ? ' needs' : ' need') + ' attention, ' +
          c[2] + (c[2] === 1 ? ' needs' : ' need') + ' immediate action' + (rest ? ', ' + rest + ' not rated yet' : '') + '.';
      }
    });
  }

  function rcPaintSig(who) {
    var box = rcSigBox(who); if (!box) return;
    var s = rcSig[who], pad = rcPads[who];
    var live = !!(pad && pad.isSigned());
    box.classList.toggle('signed', !!s);
    box.style.backgroundImage = s && s.img && !live ? 'url(' + s.img + ')' : '';
    if (who === 'cust' && rcPads.custDate) rcPads.custDate.textContent = 'Date: ' + rcDateOnly(s ? s.at : stamp());
    if (who === 'tech' && rcPads.techBy) rcPads.techBy.textContent = RC_ME + ', ' + (s ? s.at : rcDateOnly(stamp()));
    var clear = who === 'cust' ? rcPads.custClear : rcPads.techClear;
    if (clear) clear.classList.toggle('off', !s);
  }
  function rcSigned(who) {
    var signer = $('[data-wsigner]');
    rcSig[who] = { at: stamp(), name: who === 'cust' ? (signer && signer.value.trim()) || '' : RC_ME, img: '' };
    remember('rcSig', rcSig);
    rcPaintSig(who);
    var box = rcSigBox(who);
    if (box) rcLogChange(box, '', who === 'cust' ? 'signed' + (rcSig.cust.name ? ' by ' + rcSig.cust.name : '') : 'signed by ' + RC_ME);
    showSaveBar();
  }
  function rcClearSig(who) {
    if (!rcSig[who]) return;
    var pad = rcPads[who]; if (pad) pad.clear();
    delete rcSig[who];
    remember('rcSig', rcSig);
    rcPaintSig(who);
    var box = rcSigBox(who);
    if (box) rcLogChange(box, 'signed', 'cleared', 2);
    showSaveBar();
  }

  /* 53 Tech notes is the job's own technician notes (the sheet "+" opens) */
  function rcPaintNotes() {
    var box = $('#rc-card [data-rcnotes]'); if (!box) return;
    var list = (typeof notes !== 'undefined' && notes && notes.tech) || [];
    box.innerHTML = '';
    list.forEach(function (n) {
      var d = document.createElement('div');
      d.className = 'fr-note';
      d.innerHTML = '<div></div><div></div>';
      d.children[0].textContent = n.text;
      d.children[1].textContent = [n.stamp, n.author].filter(Boolean).join(' · ');
      box.appendChild(d);
    });
    if (!list.length) {
      var none = document.createElement('div');
      none.className = 'fr-help'; none.style.padding = '0';
      none.textContent = 'No technician notes yet';
      box.appendChild(none);
    }
  }

  /* every time the card comes on screen */
  function rcPaint() {
    var scr = byId('rc-card'); if (!scr) return;
    var hist = recall('rcHistory', []);
    var latest = $('[data-rclatest]', scr);
    if (latest) latest.textContent = 'Latest change: ' + (hist[0] ? hist[0].at : RC_SEED_LATEST) + ' (' + RC_ME + ')';
    rcPaintNotes();
    rcPaintSig('cust'); rcPaintSig('tech');
    paintRcBadges();
    rcPaintSave();
  }

  function rcFigma() {
    var ov = byId('rc-overview');
    if (!ov || byId('rc-card') || !formsBox) return;
    var page = rcParts.filter(function (e) { return e.classList.contains('sc'); })[0];
    var strip = rcParts.filter(function (e) { return /^Latest change:/.test(norm(e.textContent)); })[0];
    if (!page) { MISS.push('rc-card :: body'); return; }
    function mk(cls, html) { var d = document.createElement('div'); d.className = cls; if (html) d.innerHTML = html; return d; }
    function bare(e, cls) { e.removeAttribute('style'); if (cls !== undefined) e.className = cls; return e; }
    function styleOf(e) { return e.getAttribute('style') || ''; }

    /* ---- the screen: back chevron, "AC Report Card", the card, Save ---- */
    var scr = document.createElement('div');
    scr.className = 'screen'; scr.id = 'rc-card';
    scr.setAttribute('data-tabs', 'off');
    scr.innerHTML = '<div class="hdr fm-hdr"><span class="back mi" data-tap="1" data-act="rcBack" role="button" aria-label="Back">chevron_left</span>' +
      '<span class="ttl">AC Report Card</span></div>';
    bare(page, 'sc fr-page');
    scr.appendChild(page);
    var foot = mk('fg-sheetfoot fr-foot', '<div class="fg-primary fg-off" data-act="rcSave" data-tap="1" role="button">Save</div>');
    scr.appendChild(foot);
    ov.parentElement.insertBefore(scr, ov.nextSibling);
    INFO['rc-card'] = { id: 'rc-card', title: 'AC Report Card', section: 'job', tabs: false, overlay: false };

    // the list of sections; the change history goes under it
    var secs = page.children[1];
    if (secs) bare(secs, 'fr-secs');
    if (strip) {
      bare(strip, 'fr-latest');
      strip.innerHTML = '<span class="mi">history</span><span data-rclatest style="flex:1"></span><span class="mi">chevron_right</span>';
      strip.dataset.tap = '1'; strip.dataset.go = 'rc-changes';
      strip.setAttribute('role', 'button');
      page.appendChild(strip);
    }
    (function () {
      var h = byId('rc-changes'), hdr = h && h.firstElementChild; if (!hdr) return;
      var bk = byIcon(hdr, 'arrow_back')[0], tt = $$('span', hdr).filter(function (e) { return !e.classList.contains('mi'); })[0];
      if (!bk || !tt) return;
      bare(hdr, 'hdr fm-hdr'); bare(bk, 'back mi'); bk.textContent = 'chevron_left'; bare(tt, 'ttl');
    })();

    /* ---- Household keeps 6 and 7 (the frame stops at 5) ---- */
    (function () {
      var five = $$('[data-rcpanel] span', page).filter(function (e) { return norm(e.textContent) === 'Health Concerns'; })[0];
      var card5 = five && five.closest('div[style*="border-radius:12px"]');
      if (!card5) { MISS.push('rc-card :: item 5'); return; }
      var after = card5;
      [[6, 'Other Concern 1'], [7, 'Other Concern 2']].forEach(function (it) {
        var d = document.createElement('div');
        d.setAttribute('style', CARD_ST);
        d.innerHTML = rcTitle(it[0], it[1]) + rcPickBox('hh' + it[0], 'Pick concern');
        after.parentElement.insertBefore(d, after.nextSibling);
        after = d;
        var box = $('[data-rcpick]', d);
        rcPicker(box, 'hh:' + it[0], RC_OPTIONS['Health Concerns']);
      });
    })();

    /* ---- sections: "Title (range)" with its bar under it, badge, chevron ---- */
    var RANGE = { 'Household Analysis': '(1-7)', 'Comfort Analysis': '(8-19)', 'System Analysis': '(20-48)', 'Customer Section': '(49-50)', 'Technician Section': '(51-54)' };
    $$('[data-rcpanel]', page).forEach(function (panel) {
      var card = panel.parentElement, head = card.firstElementChild;
      var old = [].slice.call(head.children);
      var title = old[0], range = old[1], chev = old[old.length - 1], badge = old.length === 4 ? old[2] : null;
      var name = norm(title.textContent);
      var bar = head.nextElementSibling !== panel ? head.nextElementSibling : null;
      bare(card, 'fr-sec'); card.dataset.sec = name;
      bare(head, 'fr-sechead');
      head.setAttribute('role', 'button');
      var main = mk('fr-secmain'), line = mk('fr-secline');
      bare(title, 'fr-sectitle'); bare(range, 'fr-range');
      range.textContent = RANGE[name] || '';
      line.appendChild(title); line.appendChild(range);
      if (badge) { bare(badge, 'fr-badge'); badge.hidden = true; line.appendChild(badge); }
      main.appendChild(line);
      if (bar) { bare(bar, 'fr-bar'); bar.innerHTML = ''; main.appendChild(bar); }
      head.insertBefore(main, chev);
      bare(chev, 'mi fr-chev');
      bare(panel, 'fr-panel');
      [].slice.call(panel.children).forEach(function (b) {
        if ($('[data-seg]', b) && b.children.length === 3 && !b.querySelector('[data-rated]')) { b.classList.add('fr-seg'); return; }
        var wasHidden = b.hidden;
        bare(b, 'fr-body'); b.hidden = wasHidden;
      });
    });

    /* ---- items ---- */
    var BRANDS = ['Daikin', 'Rheem', 'Carrier', 'Trane', 'Goodman', 'Bryant'];
    var YEARS = ['2026', '2025', '2024', '2023', '2022', '2021', '2020', '2019', '2018', '2017', '2016', '2015', '2012', '2010', 'Older'];
    var PLACES = ['Closet', 'Garage', 'Attic', 'Hall'];
    var picks = rcPicks();

    function numOf(card) { var n = $('.fr-num', card); return n ? norm(n.textContent) : ''; }

    /* a number someone can type: kept, logged, and a change of the card */
    function numField(inp, key, label) {
      if (rcValues[key] !== undefined) inp.value = rcValues[key];
      inp.dataset.was = inp.value;
      inp.addEventListener('input', function () { showSaveBar(); pct(inp.closest('.fr-item')); });
      inp.addEventListener('change', function () {
        rcValues[key] = inp.value; remember('rcValues', rcValues);
        rcLogChange(inp, inp.dataset.was, inp.value, undefined, label);
        showSaveBar();
      });
    }
    /* rated against actual: the "110%" box of the board, for every R / A pair */
    function pct(card) {
      if (!card) return;
      var chip = $('.fr-pct', card), r = $('[data-numlabel="R"]', card), a = $('[data-numlabel="A"]', card);
      if (!chip || !r || !a) return;
      var rv = parseFloat(r.value), av = parseFloat(a.value);
      var ok = isFinite(rv) && isFinite(av) && rv > 0;
      chip.hidden = !ok;
      if (!ok) return;
      var p = Math.round(av / rv * 100);
      chip.textContent = p + '%';
      chip.dataset.tone = Math.abs(p - 100) > 6 ? 'warn' : '';
    }
    /* a slot camera: the square button of the frame, with the slot's label in it */
    function camButton(cam, chip, host, small) {
      var wrap = cam.parentElement;
      var own = !!wrap && wrap.children.length === 1 && /width:4[48]px/.test(styleOf(wrap));
      if (own) bare(wrap, 'fr-cam');
      else { wrap = mk('fr-cam'); wrap.appendChild(cam); }
      bare(cam);
      cam.setAttribute('role', 'button');
      if (chip) {
        bare(chip); chip.classList.add('fr-slot'); wrap.appendChild(chip);
        cam.setAttribute('aria-label', 'Photo ' + norm(chip.textContent).replace(' ✓', ''));
        if (/✓/.test(chip.textContent)) wrap.classList.add('on');
      }
      if (small) wrap.classList.add('sm');
      if (!own && host) host.appendChild(wrap);
      return wrap;
    }
    /* a slot the board labelled but gave no binding (or no camera at all) */
    function bindSlot(cam, chip, item) {
      var binding = { slot: norm(chip.textContent), item: item, chip: chip, cam: cam };
      if (filledSlots[binding.slot]) markSlotFilled(binding);
      cam.addEventListener('click', function () { pendingSlot = binding; }, true);
    }
    function slotChip(text) {
      var c = document.createElement('span');
      c.textContent = text;
      return c;
    }
    /* items 28–33, 37, 38, 41–44: the frame draws the rating as a pill with
       nothing to set it. A tap on the row opens the same three buttons. */
    function pillRow(row, pill) {
      var n = numOf(row), key = 'pill:' + n;
      var drawn = RATING.indexOf(norm(pill.textContent));
      bare(pill, 'fr-pill');
      var edit = document.createElement('span');
      edit.className = 'mi fr-edit'; edit.textContent = 'expand_more';
      row.appendChild(edit);
      row.dataset.tap = '1';
      row.setAttribute('role', 'button');
      var editor = mk('fr-rate fr-lrate');
      editor.hidden = true;
      RATING.forEach(function (l, i) {
        var b = mk('fr-rbtn'); b.textContent = l; b.dataset.r = String(i); b.dataset.tap = '1';
        b.setAttribute('role', 'button');
        if (i) b.setAttribute('aria-label', i === 1 ? 'Needs Attention' : 'Needs Immediate Action');
        editor.appendChild(b);
      });
      row.parentElement.insertBefore(editor, row.nextSibling);
      function paint(v) {
        row.dataset.rate = String(v);
        pill.dataset.r = String(v);
        pill.textContent = v < 0 ? 'Not rated' : RATING[v];
        [].forEach.call(editor.children, function (b, i) { b.classList.toggle('on', i === v); });
      }
      function fold(open) { editor.hidden = !open; edit.textContent = open ? 'expand_less' : 'expand_more'; }
      row.addEventListener('click', function (ev) {
        if (ev.target.closest('.fr-cam')) return;
        ev.stopPropagation();
        fold(editor.hidden);
      }, true);
      editor.addEventListener('click', function (ev) {
        var b = ev.target.closest('.fr-rbtn'); if (!b) return;
        ev.stopPropagation();
        var v = +b.dataset.r, was = +row.dataset.rate;
        fold(false);
        if (v === was) return;
        paint(v);
        picks[key] = v; remember('rcPicks', picks);
        rcLogChange(row, was < 0 ? '' : RATING[was], RATING[v], v);
        paintRcBadges();
        showSaveBar();
      });
      paint(picks[key] !== undefined ? picks[key] : drawn);
    }

    function tidyCard(card) {
      var st = styleOf(card);
      var isList = /overflow:\s*hidden/.test(st);
      var hasSwitch = !!$('[data-on]', card);
      bare(card, isList ? (hasSwitch ? 'fr-split' : 'fr-item fr-list') : 'fr-item');

      // number badge, title, the row they sit in
      $$('span', card).forEach(function (s) {
        if (s.children.length || !/^\d+$/.test(norm(s.textContent)) || !/min-width/.test(styleOf(s))) return;
        var t = s.nextElementSibling, row = s.parentElement;
        bare(s, 'fr-num');
        if (t) bare(t, 'fr-ititle');
        if (row === card) { card.classList.add('fr-inline'); return; }
        bare(row, isList ? (hasSwitch ? 'fr-item fr-inline' : 'fr-lrow') : 'fr-ihead');
      });
      var n = numOf(card), head = $('.fr-ihead', card);
      var title = head ? norm(($('.fr-ititle', head) || head).textContent) : '';

      // value rows: selects, number fields
      [].slice.call(card.children).forEach(function (row) {
        if (row === head || row.tagName !== 'DIV' || row.classList.contains('fr-lrow')) return;
        var kids = [].slice.call(row.children);
        var fields = kids.filter(function (k) { return k.children.length === 2 && !k.children[0].children.length && /height:46px/.test(styleOf(k.children[1])) && !byIcon(k, 'expand_more').length; });
        if (fields.length && fields.length === kids.length) {
          bare(row, 'fr-row');
          fields.forEach(function (f) {
            var lab = f.children[0], box = f.children[1];
            var label = norm(lab.textContent), text = norm(box.textContent), real = /font:600/.test(styleOf(box));
            if (n === '22' && label === 'R') label = 'RA';          // Figma 6357:102908: RA / SA, as on item 23
            bare(f, 'fr-field'); bare(lab, 'fr-flabel'); lab.textContent = label;
            var inp = document.createElement('input');
            inp.className = 'fj-inp'; inp.setAttribute('inputmode', 'decimal');
            inp.placeholder = real ? '-' : text === '—' ? '-' : text;
            if (real) inp.value = text;
            inp.dataset.numlabel = label;
            inp.setAttribute('aria-label', title + ' ' + label);
            f.replaceChild(inp, box);
            numField(inp, 'num:' + n + ':' + label, label);
          });
          if ($('[data-numlabel="R"]', row) && $('[data-numlabel="A"]', row) && head) {
            var chip = $$('span', head).filter(function (e) { return /^\d+%$/.test(norm(e.textContent)); })[0];
            if (!chip) { chip = document.createElement('span'); head.appendChild(chip); }
            bare(chip, 'fr-pct');
            pct(card);
          }
        }
      });
      // every box with a chevron is a select; the ones the board only drew become real lists
      byIcon(card, 'expand_more').forEach(function (ic) {
        var box = ic.parentElement;
        if (!box || box.classList.contains('fr-lrow') || box === card || ic.classList.contains('fr-edit')) return;
        var val = $('span', box);
        var wired = !!box.dataset.rcpick || !!val.dataset.rcval;
        var dim = box.parentElement.dataset.dim;
        bare(box, 'fr-select'); bare(ic, 'mi fr-selchev');
        var holder = box.parentElement;
        if (holder !== card) {
          // a select in a row of its own, or one of several side by side (with a camera at the end)
          if (holder.parentElement !== card) { bare(holder, 'fr-field'); holder = holder.parentElement; }
          bare(holder, 'fr-row');
        }
        if (dim) val.dataset.dim = dim;
        if (!wired) {
          var idx = [].indexOf.call(box.parentElement.children, box);
          var opts = title === 'Brand' ? (idx === 0 ? BRANDS : YEARS) : title === 'Location' ? PLACES : null;
          if (!opts) return;
          var was = norm(val.textContent), key = 'sys:' + n + ':' + idx;
          val.dataset.rcval = '1';
          if (rcValues[key] === undefined && opts.indexOf(was) > -1) rcValues[key] = opts.indexOf(was);
          box.dataset.tap = '1';
          rcPicker(box, key, opts);
        }
        val.removeAttribute('style');
        if (box.dataset.has === undefined) box.dataset.has = '1';
      });
      // 34: the heat pump / straight cool box is a choice too
      $$('div', card).forEach(function (d) {
        if (d.children.length || norm(d.textContent) !== 'HP' || !/flex:\.8/.test(styleOf(d))) return;
        bare(d, 'fr-select'); d.style.flex = '0 0 60px';
        d.parentElement.classList.add('fr-x3');           // three selects and a camera in 314px
        d.innerHTML = '<span data-rcval>HP</span><span class="mi fr-selchev">expand_more</span>';
        d.dataset.tap = '1';
        if (rcValues['sys:34:type'] === undefined) rcValues['sys:34:type'] = 0;
        rcPicker(d, 'sys:34:type', ['HP', 'SC']);
        $('[data-rcval]', d).removeAttribute('style');
      });
      $$('[data-rcnum]', card).forEach(function (inp) { numField(inp, 'num:' + inp.dataset.rcnum, ''); });

      // slot labels and cameras
      var chips = $$('span', card).filter(function (e) { return !e.children.length && /^P\d+(\s*,\s*\d+)*( ✓)?$/.test(norm(e.textContent)); });
      byIcon(card, 'photo_camera').forEach(function (cam) {
        var chip = chips.shift() || null;
        if (!chip && n === '39') {                 // the board gave P11 a camera and no label
          chip = slotChip('P11');
          bindSlot(cam, chip, '39 · Fan Cap μF');
        }
        var host = cam.parentElement === head ? ($('.fr-row', card) || card) : null;
        camButton(cam, chip, host);
      });
      // a label with no camera (41 · P12): the row gets one
      chips.forEach(function (chip) {
        var row = chip.closest('.fr-lrow'); if (!row) return;
        var cam = document.createElement('span');
        cam.className = 'mi'; cam.textContent = 'photo_camera';
        cam.dataset.tap = '1'; cam.dataset.go = 'ov-media-source';
        var pill0 = row.lastElementChild;
        var wrap = camButton(cam, chip, null, true);
        row.insertBefore(wrap, pill0);
        bindSlot(cam, chip, numOf(row) + ' · ' + norm($('.fr-ititle', row).textContent));
      });

      // the read-only rating pills become editable rows
      $$('.fr-lrow', card).forEach(function (row) {
        var pill = row.lastElementChild;
        if (pill && RATING.indexOf(norm(pill.textContent)) > -1) pillRow(row, pill);
      });

      // switches (51, 52) and the tick of 48
      $$('[data-on]', card).forEach(function (sw) {
        sw.classList.add('fr-switch');
        sw.setAttribute('role', 'switch');
        sw.addEventListener('click', function () {
          var on = sw.dataset.on === '1';
          rcLogChange(sw, on ? 'No' : 'Yes', on ? 'Yes' : 'No');
          showSaveBar();
        }, true);     // capture: the switch's own handler stops the click there
      });
      byIcon(card, 'check_box').concat(byIcon(card, 'check_box_outline_blank')).forEach(function (cb) {
        cb.classList.add('fr-check');
        cb.setAttribute('role', 'checkbox');
        cb.addEventListener('click', function () {
          var on = norm(cb.textContent) === 'check_box';
          rcLogChange(cb, on ? 'No' : 'Yes', on ? 'Yes' : 'No');
          showSaveBar();
        }, true);
      });
    }

    $$('.fr-body', page).forEach(function (body) {
      [].slice.call(body.children).forEach(function (el) {
        var st = styleOf(el);
        if (el.dataset.rcphotos) {
          // P15–P17: a card of rows, each with its own slot camera
          bare(el, 'fr-item fr-photos');
          var ttl = el.firstElementChild;
          bare(ttl, 'fr-ihead'); ttl.innerHTML = '<span class="fr-ititle">Photos</span>';
          [].slice.call(el.children).slice(1).forEach(function (r) {
            var chip = r.children[0], nm = r.children[1], cam = r.children[2];
            bare(r, 'fr-prow'); bare(nm, 'fr-pname');
            camButton(cam, chip, r);
          });
          return;
        }
        if (/text-transform:uppercase/.test(st)) { bare(el, 'fr-group'); return; }
        if (byIcon(el, 'task_alt').length) {
          bare(el, 'fr-summary');
          var txt = el.lastElementChild; bare(txt); txt.dataset.rcsummary = '1';
          return;
        }
        if (/border-radius:\s*12px/.test(st)) tidyCard(el);
      });
    });

    /* ---- 49–50: the waiver and the customer's signature ---- */
    (function () {
      var wv = $$('.fr-item div', page).filter(function (d) { return !d.children.length && /I understand the severity/.test(d.textContent); })[0];
      if (wv) bare(wv, 'fr-waiver');
      var inp = $('[data-wsigner]', page);
      if (inp) {
        var lab = inp.parentElement;
        bare(lab, 'fr-field'); bare(lab.firstElementChild, 'fr-flabel');
        bare(inp, 'fj-inp');
        inp.dataset.was = inp.value;
        inp.addEventListener('input', function () { showSaveBar(); });
        inp.addEventListener('change', function () { rcLogChange(inp, inp.dataset.was, inp.value, undefined, 'Signer name'); inp.dataset.was = inp.value; });
      }
      var date = rcPads.custDate, clear = rcPads.custClear;
      if (!date || !clear) { MISS.push('rc-card :: customer signature'); return; }
      bare(date.parentElement, 'fr-sigrow'); bare(date);
      bare(clear, 'fr-clear');
      clear.innerHTML = '<span class="mi">close</span>Clear signature';
      clear.dataset.tap = '1'; clear.setAttribute('role', 'button');
      clear.addEventListener('click', function (ev) { ev.stopPropagation(); rcClearSig('cust'); }, true);
      var box = rcSigBox('cust'); if (box) { bare(box, 'sigwrap fr-sig'); box.setAttribute('aria-label', 'Customer signature'); }
    })();

    /* ---- 51–54: toggles, notes with "+" in the head, the technician's own signature ---- */
    (function () {
      var tn = $$('.fr-ititle', page).filter(function (e) { return norm(e.textContent) === 'Tech notes'; })[0];
      var card = tn && tn.closest('.fr-item');
      if (card) {
        var head = $('.fr-ihead', card);
        $$('span', head).forEach(function (s) { if (s !== tn && !s.classList.contains('fr-num')) s.remove(); });   // the count chip
        var add = sel(card, '@add^1')[0];
        if (add) add.remove();
        var plus = document.createElement('span');
        plus.className = 'fj-plus'; plus.dataset.tap = '1'; plus.dataset.go = 'ov-note-tech';
        plus.setAttribute('role', 'button'); plus.setAttribute('aria-label', "Add technician's note");
        plus.innerHTML = '<span class="mi">add_circle_outline</span>';
        head.appendChild(plus);
        var list = [].slice.call(card.children).filter(function (c) { return c !== head; })[0];
        if (!list) { list = document.createElement('div'); card.appendChild(list); }
        bare(list, 'fr-notes'); list.dataset.rcnotes = '1';
      } else MISS.push('rc-card :: tech notes');

      var by = rcPads.techBy;
      if (!by) { MISS.push('rc-card :: tech signature'); return; }
      var row = mk('fr-sigrow');
      by.parentElement.insertBefore(row, by);
      var cap = document.createElement('span');
      row.appendChild(cap);
      by.remove(); rcPads.techBy = cap;
      var clear = document.createElement('span');
      clear.className = 'fr-clear'; clear.dataset.tap = '1'; clear.setAttribute('role', 'button');
      clear.innerHTML = '<span class="mi">close</span>Clear signature';
      clear.addEventListener('click', function (ev) { ev.stopPropagation(); rcClearSig('tech'); }, true);
      row.appendChild(clear);
      rcPads.techClear = clear;
      var helper = $('[data-techsigner]', page); if (helper) bare(helper, 'fr-help');
      var box = rcSigBox('tech'); if (box) { bare(box, 'sigwrap fr-sig'); box.setAttribute('aria-label', 'Technician signature'); }
    })();

    // a signature that was drawn and never saved did not survive the reload
    ['cust', 'tech'].forEach(function (w) { if (rcSig[w] && !rcSig[w].img) delete rcSig[w]; });

    rcPaintHistory();
    rcPaint();
  }

  /* =========================================================
     ===== Tablet =====  (tablet frames of the Figma "mobile app" page)

     One breakpoint, the same as app.css: 768px and wider. Everything the
     tablet needs that a stylesheet cannot do lives in this block:
       isTablet()      true at 768px and wider
       TB_OVERLAYS     how each .overlay is drawn (side / dialog / dialog-wide / pop / page);
                       an overlay that is not listed is a 480px centred dialog
       TB_SIDEPAGES    "sheet pages" drawn as a side sheet over the page beneath
                       (value 'dialog': a centred dialog over it instead)
       TB_FULLPAGES    "sheet pages" drawn as an ordinary full page
       TB_CLASSES      shared layout classes put on existing nodes (selector -> classes)
       tbHomeGrid()    Next jobs as a list of every open job
     Nothing here runs under 768px except removing what it added.
     ========================================================= */
  var tbMQ = window.matchMedia ? window.matchMedia('(min-width:768px)') : null;
  function isTablet() { return !!(tbMQ && tbMQ.matches); }
  var TB_OVERLAYS = {
    'ov-note-detailed': 'side', 'ov-note-tech': 'side', 'ov-note-private': 'side',
    'ov-anns': 'side', 'ov-safety': 'side', 'ov-tutorials': 'side',
    'ov-worktype': 'pop', 'ov-period': 'pop', 'ov-histperiod': 'pop', 'ov-histjob': 'pop',
    'ov-perm-ask': 'dialog', 'ov-confirm': 'dialog',
    'ov-helpreport': 'dialog-wide', 'ov-reason': 'dialog-wide',
    // the job page (second half): "page" is a full page with its own header and footer
    'ov-pause': 'pop', 'ov-job-actions': 'pop', 'ov-option-menu': 'pop', 'ov-est-menu': 'pop',
    'ov-note-edit': 'side', 'ov-note-del': 'dialog', 'ov-expense': 'page',
    'ov-invprev': 'dialog-wide', 'ov-cardsign': 'dialog-wide'
  };
  // a side page is a 480px sheet on the right; 'dialog' makes it a 600px centred dialog instead
  var TB_SIDEPAGES = { files: 1, 'hist-filters': 1, 'est-custom-item': 'dialog' };
  var TB_FULLPAGES = { photos: 1, 'image-desc': 1, 'cust-jobs': 1, 'est-catalog': 1, 'est-new-option': 1 };
  var TB_CLASSES = {};
  var tbLastTap = null, tbHomeGrid = function () { };
  (function () {
    try {
      document.addEventListener('click', function (ev) {
        var t = ev.target && ev.target.closest && ev.target.closest('[data-go],[data-act],[data-tap]');
        if (t && !t.closest('.overlay')) tbLastTap = t;
      }, true);

      function tagOverlays() {
        $$('.overlay', phone).forEach(function (o) {
          var want = TB_OVERLAYS[o.id] || 'dialog';
          if (o.getAttribute('data-tb') !== want) o.setAttribute('data-tb', want);
        });
      }
      function tagClasses() {
        Object.keys(TB_CLASSES).forEach(function (q) {
          $$(q, phone).forEach(function (e) { TB_CLASSES[q].split(' ').forEach(function (c) { e.classList.add(c); }); });
        });
      }
      // a popover opens under the control that was tapped
      function placePop(o) {
        var p = o.children[1], a = tbLastTap; if (!p) return;
        if (!a || !a.isConnected) { p.style.removeProperty('--tb-top'); return; }
        var box = a.closest('[data-go="ov-worktype"],.fm-hmore,[data-go="ov-period"],[data-go="ov-histperiod"]') || a;
        var r = box.getBoundingClientRect(), f = phone.getBoundingClientRect();
        p.style.setProperty('--tb-top', Math.round(r.bottom - f.top + 4) + 'px');
        p.style.setProperty('--tb-right', Math.max(8, Math.round(f.right - r.right)) + 'px');
        p.style.setProperty('--tb-w', Math.max(152, Math.round(r.width)) + 'px');
      }
      // a side sheet page keeps the page it came from on screen behind it
      function paintUnder() {
        var pid = curPage(), tab = isTablet();
        $$('.screen.tb-under', phone).forEach(function (e) { e.classList.remove('tb-under'); });
        $$('.screen', phone).forEach(function (e) {
          e.classList.toggle('tb-sidepage', tab && !!TB_SIDEPAGES[e.id]);
          e.classList.toggle('tb-dialogpage', tab && TB_SIDEPAGES[e.id] === 'dialog');
          e.classList.toggle('tb-fullpage', tab && !!TB_FULLPAGES[e.id]);
        });
        if (tab && TB_SIDEPAGES[pid]) phone.setAttribute('data-tbside', '1'); else phone.removeAttribute('data-tbside');
        if (!tab || !TB_SIDEPAGES[pid]) return;
        for (var i = stack.length - 1, seen = false; i >= 0; i--) {
          if (isOv(stack[i].id)) continue;
          if (!seen) { seen = true; continue; }
          var u = byId(stack[i].id); if (u) u.classList.add('tb-under');
          break;
        }
      }
      var chrome0 = chrome;
      chrome = function () {
        chrome0.apply(this, arguments);
        try {
          tagOverlays(); paintUnder();
          var top = topId(), o = top && isOv(top) ? byId(top) : null;
          if (o && isTablet() && o.getAttribute('data-tb') === 'pop') placePop(o);
          tbHomeGrid(true);
        } catch (e) { console.warn('[proto] tablet chrome', e); }
      };
      // the dimmed part of a side sheet page closes it, as a scrim does
      phone.addEventListener('click', function (ev) {
        var s = ev.target;
        if (s && s.classList && s.classList.contains('tb-sidepage') && s.classList.contains('on')) back();
      });
      tagOverlays(); tagClasses();
      // the tablet's dialogs carry an X in the corner (7078:16985); it does what Cancel does
      if (typeof confirmEl !== 'undefined' && confirmEl.children[1] && !$('.tb-x', confirmEl)) {
        var cx = document.createElement('span');
        cx.className = 'mi fg-x tb-x'; cx.setAttribute('data-back', ''); cx.dataset.tap = '1';
        cx.setAttribute('role', 'button'); cx.setAttribute('aria-label', 'Close'); cx.textContent = 'close';
        confirmEl.children[1].appendChild(cx);
      }
      new MutationObserver(function () { tagOverlays(); }).observe(byId('overlays') || phone, { childList: true });
      function onResize() { try { tagClasses(); paintUnder(); tbHomeGrid(true); } catch (e) { console.warn('[proto] tablet resize', e); } }
      if (tbMQ) { if (tbMQ.addEventListener) tbMQ.addEventListener('change', onResize); else if (tbMQ.addListener) tbMQ.addListener(onResize); }
    } catch (e) { MISS.push('tablet :: ' + e.message); console.error(e); }
  })();

  /* Tablet: Next jobs is every open job at once, one full-width card under another (6643:12722).
     The job card is one node the rest of this file paints for the job in
     jobIdx, and it stays that: the other jobs are drawn as copies of it,
     each taken right after the card was painted for that job. A tap on a
     copy makes that job the current one and passes the tap on to the same
     place on the real card, so every handler stays the one the phone uses. */
  (function () {
    try {
      if (!jobCard) return;
      var building = false, lastSig = '', timer = 0;
      var mo = new MutationObserver(function () { clearTimeout(timer); timer = setTimeout(function () { tbHomeGrid(false); }, 80); });
      var OPTS = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style', 'hidden'] };
      function clones(w) { return $$('[data-tbclone]', w || phone); }
      function sig(open) {
        return [jobIdx, open.join(','), !!state.enroute, !!state.onsite, !!state.paused, runIdx, net.online,
          JOBS.map(function (j) { return [j.paused ? 1 : 0, j.pauseReason || '', j.reopened ? 1 : 0, j.done ? 1 : 0, j.cancelled ? 1 : 0, j.est, j.inv].join('.'); }).join('|')].join('~');
      }
      function chipWords(card) {
        $$('.fh-chip', card).forEach(function (c) {
          var t = norm(c.textContent), label = t, count = '';
          var a = /^(\d+)\s+(.+)$/.exec(t), b = /^(.+?)\s+(\d+)$/.exec(t);
          if (a) { count = a[1]; label = a[2]; } else if (b) { label = b[1]; count = b[2]; }
          if (/^Jobs?$/.test(label) && a) label = 'Jobs';
          c.setAttribute('data-fl', label); c.setAttribute('data-fc', count);
        });
      }
      tbHomeGrid = function (force) {
        if (building || !jobCard) return;
        var wrap = jobCard.parentElement;
        var open = openJobs();
        var on = isTablet() && !!wrap && wrap.classList.contains('fh-next') && !jobCard.hidden && open.indexOf(jobIdx) > -1;
        if (!on) {
          clones().forEach(function (c) { c.remove(); });
          $$('.tb-jobgrid', phone).forEach(function (w) { w.classList.remove('tb-jobgrid'); w.removeAttribute('data-tbn'); });
          jobCard.style.order = ''; lastSig = '';
          return;
        }
        if (curPage() !== 'home') return;
        var s = sig(open);
        if (!force && s === lastSig && clones(wrap).length === open.length - 1) return;
        building = true; mo.disconnect();
        try {
          clones().forEach(function (c) { c.remove(); });
          var cur = jobIdx;
          open.forEach(function (i, pos) {
            if (i === cur) { jobCard.style.order = String(pos); return; }
            jobIdx = i; loadJob(); paintJob();
            var c = jobCard.cloneNode(true);
            c.removeAttribute('id');
            $$('[id]', c).forEach(function (e) { e.removeAttribute('id'); });
            c.setAttribute('data-tbclone', String(i));
            c.style.order = String(pos);
            chipWords(c);
            wrap.appendChild(c);
          });
          jobIdx = cur; loadJob(); paintJob();
          wrap.classList.add('tb-jobgrid');
          wrap.setAttribute('data-tbn', String(open.length));
          var cnt = $('.fh-nexthead>div:last-child>span:first-child', wrap);
          if (cnt) cnt.setAttribute('data-tbcount', String(open.length));
          lastSig = sig(open);
        } catch (e) { console.warn('[proto] tablet home grid', e); }
        mo.takeRecords(); mo.observe(jobCard, OPTS);
        building = false;
      };
      window.addEventListener('click', function (ev) {
        var c = ev.target && ev.target.closest && ev.target.closest('[data-tbclone]');
        if (!c) return;
        ev.stopImmediatePropagation(); ev.preventDefault();
        var t = ev.target.closest('[data-go],[data-act],[data-tap],[data-statuschip],a');
        if (!t || !c.contains(t)) t = c;
        var path = [];
        for (var n = t; n && n !== c; n = n.parentElement) path.unshift([].indexOf.call(n.parentElement.children, n));
        var i = +c.getAttribute('data-tbclone');
        if (!JOBS[i]) return;
        jobIdx = i; loadJob(); paintJob();
        var real = jobCard;
        path.forEach(function (ix) { real = real && real.children[ix]; });
        tbHomeGrid(true);
        if (real && t !== c) real.click();
      }, true);
      mo.observe(jobCard, OPTS);
    } catch (e) { MISS.push('tablet home :: ' + e.message); console.error(e); }
  })();

  /* Tablet: the customer's jobs page shows the figures of its subtitle as four tiles
     (6656:47645). The node is hidden under 768px (.tb-x); the subtitle stays the phone's. */
  (function () {
    try {
      var paintCustHead0 = paintCustHead;
      paintCustHead = function (j) {
        paintCustHead0.apply(this, arguments);
        try {
          var bar = $('#cust-jobs .fj-jobsbar'); if (!bar || !j) return;
          var t = $('.tb-jobtiles', bar.parentElement);
          if (!t) { t = document.createElement('div'); t.className = 'tb-x tb-jobtiles'; bar.parentElement.insertBefore(t, bar); }
          var h = custHist(j), techs = {}, spent = 0;
          h.forEach(function (r) { techs[r[5]] = 1; if (typeof r[6] === 'number') spent += r[6]; });
          t.hidden = !h.length;
          t.innerHTML = !h.length ? '' : [['Total visits', h.length], ['Technicians', Object.keys(techs).length], ['Last visit', h[0][1]], ['Total spent', fmt(spent)]]
            .map(function (x) { return '<div><span>' + x[0] + '</span><b>' + x[1] + '</b></div>'; }).join('');
        } catch (e) { console.warn('[proto] tablet customer tiles', e); }
      };
    } catch (e) { MISS.push('tablet customer tiles :: ' + e.message); console.error(e); }
  })();

  boot();

  if (MISS.length) console.warn('[proto] unmatched selectors (' + MISS.length + '):\n' + MISS.join('\n'));

  /* A misspelled icon name has no ligature, so the font renders the raw string
     and blows the row's layout apart. Catch it once the font is in. */
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      var probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;font-size:24px;white-space:nowrap';
      document.body.appendChild(probe);
      var seen = {}, broken = [];
      $$('.mi,.mif', phone).forEach(function (e) {
        var n = norm(e.textContent), cls = e.className;
        if (!/^[a-z0-9_]+$/.test(n) || seen[cls + n]) return;
        seen[cls + n] = 1;
        probe.className = /\bmif\b/.test(cls) ? 'mif' : 'mi';   // the glyph only: a class that sizes the icon's box is not the icon
        probe.textContent = n;
        if (probe.getBoundingClientRect().width > 34) broken.push(n + ' (' + cls + ')');
      });
      probe.remove();
      if (broken.length) console.warn('[proto] icon names with no glyph:\n' + broken.join('\n'));
    });
  }
  /* Nov 5: More → Price book is for looking prices up, not for adding to an
     estimate — same list, titled "Price book", without Add, custom item or
     the "items added" footer. Any tap outside the catalog ends that mode. */
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (t.closest && t.closest('[data-pbbrowse]')) document.body.dataset.pb = '1';
    else if (!(t.closest && t.closest('#est-catalog'))) delete document.body.dataset.pb;
    var cat = byId('est-catalog'); if (!cat) return;
    // Figma 12.12 (6393:123496): from More it is a page — a back chevron and "Price book items", as the row in More says
    var ttl = $$('span', cat.firstElementChild || cat).filter(function (e) { return !e.children.length && /^(Add new item|Price book|Price book items)$/.test(norm(e.textContent)); })[0];
    if (ttl) ttl.textContent = document.body.dataset.pb ? 'Price book items' : 'Add new item';
    var x = $('.fg-sheethead .fg-x', cat);
    if (x) x.textContent = document.body.dataset.pb ? 'chevron_left' : 'close';
  }, true);

  window.__proto = { go: go, back: back, state: state, miss: MISS };
})();
