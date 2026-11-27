/*!
 * Website chat assistant (demo widget)
 * One script, no dependencies, no backend. Answers come from a per-business JSON config.
 * Embed:  <script src="widget.js" data-config="clinic.json"></script>
 * Matching is keyword/token scoring with typo tolerance. It is NOT a general AI.
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 1. Text helpers and matcher
   * ------------------------------------------------------------------ */

  var STOP = {};
  ('a an the is are am was do does did you your yours i me my we our us to of for in on at and or can could ' +
   'would will please plz pls kindly tell about there any have has it its this that with be so if ' +
   'hai hain ho hota hoti hote ka ki ke ko se mein me main mai par pe bhi to ye yeh wo woh kya kia ' +
   'ap aap hum mera meri mere kar kr karo kru karna bata batao btao bataen dein dain de do na ji').split(' ')
    .forEach(function (w) { STOP[w] = 1; });

  function normalise(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/['’`]/g, '')
      .replace(/[^a-z0-9؀-ۿ]+/g, ' ')
      .trim();
  }
  function tokens(s) {
    var n = normalise(s);
    return n ? n.split(' ') : [];
  }

  // Damerau-Levenshtein (optimal string alignment): a swapped pair counts as one typo.
  function distance(a, b) {
    var m = a.length, n = b.length, i, j, d = [];
    for (i = 0; i <= m; i++) { d[i] = [i]; }
    for (j = 0; j <= n; j++) { d[0][j] = j; }
    for (i = 1; i <= m; i++) {
      for (j = 1; j <= n; j++) {
        var c = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
        if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[m][n];
  }

  // Similarity of one user token to one keyword token: 1 exact, ~0.85-0.9 fuzzy, 0 none.
  // Short words (under 5 chars) and numbers must match exactly, so "fees" does not match "feel".
  function tokSim(u, k) {
    if (u === k) return 1;
    var lu = u.length, lk = k.length;
    if (Math.min(lu, lk) < 5 || /\d/.test(u) || /\d/.test(k)) return 0;
    if ((u.indexOf(k) === 0 || k.indexOf(u) === 0) && Math.abs(lu - lk) <= 3) return 0.9;
    var lim = Math.min(lu, lk) >= 9 ? 2 : 1;
    return distance(u, k) <= lim ? 0.85 : 0;
  }

  // Match one keyword (or phrase) against the user's tokens. Every token of a phrase must be
  // present, each on a different user token. Returns { s: points, used: [user token indexes] }.
  function phraseMatch(utoks, kw) {
    var exact = kw.charAt(0) === '=', kt = tokens(exact ? kw.slice(1) : kw), sum = 0, used = [], i, j;
    if (!kt.length) return null;
    for (i = 0; i < kt.length; i++) {
      var best = 0, bj = -1;
      for (j = 0; j < utoks.length; j++) {
        if (used.indexOf(j) !== -1) continue;
        var s = exact ? (utoks[j] === kt[i] ? 1 : 0) : tokSim(utoks[j], kt[i]);
        if (s > best) { best = s; bj = j; }
      }
      if (!best) return null;
      sum += best; used.push(bj);
    }
    return { s: sum, used: used };
  }
  // Each user token counts once per intent, so near-synonyms (kitna/kitne/kitni) do not stack.
  function keywordConfidence(utoks, kws) {
    var hits = [], i, p = 0, taken = {};
    for (i = 0; i < kws.length; i++) { var h = phraseMatch(utoks, kws[i]); if (h) hits.push(h); }
    hits.sort(function (a, b) { return b.s - a.s; });
    hits.forEach(function (h) {
      if (h.used.some(function (j) { return taken[j]; })) return;
      h.used.forEach(function (j) { taken[j] = 1; });
      p += h.s;
    });
    if (!p) return 0;
    return Math.min(1, 0.6 + 0.2 * (p - 1));
  }
  function content(toks) {
    var out = [], seen = {};
    toks.forEach(function (t) { if (!STOP[t] && !seen[t]) { seen[t] = 1; out.push(t); } });
    return out;
  }
  // Dice-style overlap between the user's content words and a sample question.
  function variantConfidence(utoks, variants) {
    var ut = content(utoks), best = 0;
    if (!ut.length) return 0;
    (variants || []).forEach(function (q) {
      var qt = content(tokens(q)), matched = 0;
      if (!qt.length) return;
      qt.forEach(function (k) {
        for (var j = 0; j < ut.length; j++) { if (tokSim(ut[j], k)) { matched++; break; } }
      });
      if (!matched) return;
      var dice = (2 * matched) / (ut.length + qt.length);
      if (dice > best) best = dice;
    });
    return best;
  }

  // Built-in intents. Keywords cover English and Roman Urdu. Configs can add more via "extraKeywords".
  var INTENTS = [
    { id: 'booking', kw: ['book', 'booking', 'appointment', 'appoint', 'reserve', 'reservation', 'slot', 'visit',
        'admission', 'enroll', 'enrol', 'enrolment', 'register', 'registration', 'milna', 'milna hai', 'time lena',
        'appointment lena', 'appointment chahiye', 'book karna', 'book karni', 'book krna', 'dakhla', 'dakhla lena'] },
    { id: 'hours', kw: ['hours', 'timing', 'timings', 'open', 'opening', 'closing', 'close', 'closed', 'khulta', 'khulte', 'khulti',
        'khula', 'kab khulta', 'kab tak', 'kab band', 'band hota', 'kitne baje', 'kis time', 'what time', 'sunday', 'friday',
        'schedule', 'working hours', 'waqt'] },
    { id: 'location', kw: ['address', 'location', 'where', 'kahan', 'kahaan', 'kidhar', 'kidher', 'map', 'directions', 'direction',
        'located', 'pata', 'lokation', 'adress', 'raasta', 'near', 'parking'] },
    { id: 'price', kw: ['price', 'prices', 'pricing', 'cost', 'costs', 'fee', 'fees', 'fess', 'charges', 'charge', 'rate', 'rates',
        'kitna', 'kitne', 'kitni', 'qeemat', 'qimat', 'kimat', '=paise', '=paisay', 'rupay', 'rupees', 'kharcha', 'kitne ka',
        'how much', 'package', 'packages', 'afford', 'expensive', 'discount'] },
    { id: 'services', kw: ['services', 'service', 'treatments', 'treatment', 'courses', 'course', 'classes', 'subjects', 'offer',
        'offers', 'provide', 'kya kya', 'what do you do', 'khidmat', 'kaam'] },
    { id: 'contact', kw: ['contact', 'phone', 'number', 'call', 'whatsapp', 'whatsap', 'watsapp', 'raabta', 'rabta', 'baat karni',
        'speak', 'human', 'person', 'owner', 'manager', 'email'] },
    { id: 'thanks', kw: ['thanks', 'thank', 'thankyou', 'shukriya', 'shukria', 'jazakallah', 'bye', 'goodbye', 'hafiz', 'allah hafiz'] },
    { id: 'greeting', kw: ['hi', 'hello', 'hey', 'hola', 'salam', 'salaam', 'slam', 'assalam', 'assalamualaikum', 'assalamoalaikum',
        'aoa', 'asalam', 'asslam', 'morning', 'evening', 'helo', 'hy'] }
  ];

  function extraFor(cfg, id) {
    return (cfg.extraKeywords && cfg.extraKeywords[id]) || [];
  }
  // Handoff mode: "whatsapp" (default, original behaviour), "email" or "phone".
  function modeOf(cfg) {
    var m = String((cfg && cfg.handoff) || 'whatsapp').toLowerCase();
    return m === 'email' || m === 'phone' ? m : 'whatsapp';
  }
  function validEmail(a) { return /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(String(a || '')); }
  function telHref(cfg) {
    var n = String(cfg.phoneNumber || cfg.phoneDisplay || '').replace(/[^\d+]/g, '');
    return /\d{6,}/.test(n) ? 'tel:' + n : '';
  }
  // Build the end-of-flow handoff: { mode, href, label, note } (href '' when the contact detail is missing).
  function buildHandoff(cfg, summary) {
    var mode = modeOf(cfg);
    if (mode === 'email') {
      var to = String(cfg.contactEmail || '').trim();
      return { mode: mode, label: 'Send by email', testid: 'mailto-link',
        href: validEmail(to) ? 'mailto:' + to + '?subject=' + encodeURIComponent('Website enquiry') +
          '&body=' + encodeURIComponent(summary).replace(/%0A/g, '%0D%0A') : '',
        note: 'This opens your own email app with the message typed out. Nothing is sent until you press send there.' };
    }
    if (mode === 'phone') {
      return { mode: mode, label: 'Call ' + (cfg.phoneDisplay || 'us'), testid: 'tel-link', href: telHref(cfg),
        note: 'Tap to call. Nothing happens until you confirm the call on your phone.' };
    }
    return { mode: mode, label: 'Send on WhatsApp', testid: 'wa-link', href: waLink(cfg, summary),
      note: 'This opens WhatsApp with your message typed out. Nothing is sent until you press send there.' +
        (cfg.whatsappIsPlaceholder ? ' (Demo: this number is a placeholder.)' : '') };
  }
  function fmtLines(arr) { return arr.join('\n'); }
  function serviceLine(s) { return '• ' + s.name + (s.price ? ' — ' + s.price : ''); }

  function answerFor(id, cfg) {
    var m = cfg.messages || {};
    var name = cfg.businessName || 'us';
    var services = cfg.services || [];
    var wa = modeOf(cfg) === 'whatsapp';
    switch (id) {
      case 'greeting':
        if (!wa) return m.greeting || ('Hello! Welcome to ' + name + '. Ask me about opening hours, services or location, or leave an enquiry for the team.');
        return m.greeting || ('Assalam o Alaikum! Welcome to ' + name + '. Ask me about timings, prices or location, or I can take your booking details.');
      case 'thanks':
        if (!wa) return m.thanks || 'You are welcome! If you need anything else, just type here.';
        return m.thanks || 'You are welcome! If you need anything else, just type here. Allah Hafiz.';
      case 'hours':
        var h = (cfg.hours || []).map(function (x) { return x.days + ': ' + x.time; });
        if (!h.length) return wa ? 'Please message us on WhatsApp for our timings.' : 'Opening hours are not listed on the website. Please contact the team.';
        return 'Our timings:\n' + fmtLines(h) + (cfg.hoursNote ? '\n' + cfg.hoursNote : '');
      case 'location':
        return (cfg.address ? 'We are at ' + cfg.address + '.' : (wa ? 'Please ask us on WhatsApp for the address.' : 'Please contact the team for the address.')) +
          (cfg.mapUrl ? '\nMap: ' + cfg.mapUrl : '');
      case 'services':
        return services.length ? 'What we offer:\n' + fmtLines(services.map(serviceLine)) +
          (cfg.priceNote ? '\n' + cfg.priceNote : '') : (wa ? 'Please ask us on WhatsApp about our services.' : 'Please contact the team about our services.');
      case 'price':
        if (!wa && !services.some(function (s) { return s.price; })) {
          return m.price || 'Prices are not listed on the website. Please contact the team for a quote.';
        }
        return services.length ? 'Our prices:\n' + fmtLines(services.map(serviceLine)) +
          (cfg.priceNote ? '\n' + cfg.priceNote : '') : (wa ? 'Please ask us on WhatsApp for prices.' : 'Please contact the team for prices.');
      case 'contact':
        if (!wa) {
          return (cfg.phoneDisplay ? 'You can call us on ' + cfg.phoneDisplay + '. ' : '') +
            (modeOf(cfg) === 'email' && cfg.contactEmail ? 'Our enquiry address is ' + cfg.contactEmail + '. ' : '') +
            'I can also prepare an enquiry ' + (modeOf(cfg) === 'email' ? 'email' : 'with a call button') + ' for you now.';
        }
        return (cfg.phoneDisplay ? 'You can reach us on ' + cfg.phoneDisplay + '. ' : '') +
          'The quickest way is WhatsApp. I can pass your details to the team now.';
      default:
        return '';
    }
  }
  function serviceAnswer(s) {
    return s.name + (s.description ? ': ' + s.description : '') + (s.price ? '\nPrice: ' + s.price : '');
  }

  /**
   * match(cfg, text) -> { id, confidence, answer, action, matched }
   * id is 'fallback' when confidence is under the threshold.
   */
  function match(cfg, text) {
    var utoks = tokens(text);
    var threshold = typeof cfg.threshold === 'number' ? cfg.threshold : 0.5;
    var cands = [], byId = {};
    function add(c) { cands.push(c); byId[c.id] = c; }

    INTENTS.forEach(function (it) {
      var conf = keywordConfidence(utoks, it.kw.concat(extraFor(cfg, it.id)));
      if (it.id === 'greeting' && utoks.length > 4) conf = Math.max(0, conf - 0.2);
      if (conf) add({ id: it.id, conf: conf, kind: 'intent' });
    });
    (cfg.services || []).forEach(function (s) {
      var kws = (s.keywords || []).concat([s.name]);
      var conf = keywordConfidence(utoks, kws);
      if (conf) add({ id: 'service:' + (s.id || s.name), conf: conf, kind: 'service', svc: s });
    });
    (cfg.faqs || []).forEach(function (f) {
      var conf = Math.max(keywordConfidence(utoks, f.keywords || []), variantConfidence(utoks, f.questions));
      if (conf) add({ id: 'faq:' + f.id, conf: conf, kind: 'faq', faq: f });
    });

    var best = null;
    cands.forEach(function (c) { if (!best || c.conf > best.conf) best = c; }); // ties keep earlier (specific before greeting)
    if (!best || best.conf < threshold) {
      return { id: 'fallback', confidence: best ? best.conf : 0, answer: (cfg.messages && cfg.messages.fallback) ||
        (modeOf(cfg) === 'whatsapp' ? "I'm not sure about that one. Shall I pass this to the team on WhatsApp?"
          : "I'm not sure about that one, and I would rather not guess. Please contact the team. Shall I prepare an enquiry " + (modeOf(cfg) === 'email' ? 'email' : 'with a call button') + '?'),
        action: 'fallback' };
    }

    // A service named together with a price word -> that service's price.
    var priceHit = byId.price && byId.price.conf >= threshold;
    if (best.kind === 'service' || (best.id === 'price' && cands.some(function (c) { return c.kind === 'service' && c.conf >= threshold; }))) {
      var svc = best.kind === 'service' ? best.svc : cands.filter(function (c) { return c.kind === 'service'; })
        .sort(function (a, b) { return b.conf - a.conf; })[0].svc;
      if (priceHit || best.id === 'price') {
        return { id: 'service-price:' + (svc.id || svc.name), confidence: best.conf, action: null,
          answer: svc.name + (svc.price ? ': ' + svc.price + '.' : ': please ask us for the price.') + (cfg.priceNote ? '\n' + cfg.priceNote : '') };
      }
      return { id: best.id, confidence: best.conf, action: null, answer: serviceAnswer(svc) };
    }
    if (best.kind === 'faq') {
      return { id: best.id, confidence: best.conf, action: best.faq.action || null, answer: best.faq.answer };
    }
    var action = best.id === 'booking' ? 'booking' : (best.id === 'contact' ? 'offer' : null);
    var answer = best.id === 'booking'
      ? ((cfg.messages && cfg.messages.booking) || (modeOf(cfg) === 'whatsapp' ? 'Happy to help you book. I will take a few details and prepare a WhatsApp message for the team.'
        : 'Happy to help. I will take a few details and prepare ' + (modeOf(cfg) === 'email' ? 'an email to the team.' : 'them for your call to the team.')))
      : answerFor(best.id, cfg);
    return { id: best.id, confidence: best.conf, answer: answer, action: action };
  }

  /* ------------------------------------------------------------------ *
   * 2. Optional AI mode (local Ollama, off by default, for recorded demos)
   * ------------------------------------------------------------------ */
  function askOllama(cfg, question) {
    var ai = cfg.aiMode || {};
    if (!ai.enabled || typeof fetch !== 'function') return Promise.resolve(null);
    var ctx = ['Business: ' + cfg.businessName, 'Address: ' + (cfg.address || 'n/a')];
    (cfg.hours || []).forEach(function (h) { ctx.push('Hours ' + h.days + ': ' + h.time); });
    (cfg.services || []).forEach(function (s) { ctx.push('Service: ' + s.name + ' ' + (s.price || '') + ' ' + (s.description || '')); });
    (cfg.faqs || []).forEach(function (f) { ctx.push('FAQ: ' + (f.questions || [])[0] + ' -> ' + f.answer); });
    var sys = 'You are the website assistant for a small business in Lahore. Answer briefly using ONLY the facts below. ' +
      'If the answer is not in the facts, reply exactly: UNKNOWN. Reply in the language the customer used.\n' + ctx.join('\n');
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, ai.timeoutMs || 15000);
    return fetch((ai.endpoint || 'http://localhost:11434').replace(/\/$/, '') + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctl ? ctl.signal : undefined,
      body: JSON.stringify({ model: ai.model || 'llama3.2', stream: false,
        messages: [{ role: 'system', content: sys }, { role: 'user', content: question }] })
    }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        clearTimeout(timer);
        var t = j && j.message && typeof j.message.content === 'string' ? j.message.content.trim() : '';
        return t && t.indexOf('UNKNOWN') === -1 ? t : null;
      })
      .catch(function () { clearTimeout(timer); return null; }); // fail silently
  }

  /* ------------------------------------------------------------------ *
   * 3. UI
   * ------------------------------------------------------------------ */
  var CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box}',
    '.w{--brand:#0f766e;--on:#fff;--tint:color-mix(in srgb,var(--brand) 10%,#fff);--tint2:color-mix(in srgb,var(--brand) 22%,#fff);',
    '--deep:color-mix(in srgb,var(--brand) 78%,#000);font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:15px;line-height:1.5;color:#1b1f23}',
    '.launcher{position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;align-items:center;gap:10px;border:0;cursor:pointer;',
    'background:linear-gradient(135deg,var(--brand),var(--deep));color:var(--on);height:58px;min-width:58px;padding:0 22px 0 18px;border-radius:29px;font:600 15px system-ui,sans-serif;',
    'box-shadow:0 10px 30px color-mix(in srgb,var(--brand) 45%,transparent),0 2px 6px rgba(0,0,0,.15);transition:transform .2s,box-shadow .2s}',
    '.launcher::before{content:"";position:absolute;inset:0;border-radius:inherit;animation:ring 2.4s ease-out 1s 3}',
    '@keyframes ring{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--brand) 50%,transparent)}100%{box-shadow:0 0 0 18px transparent}}',
    '.launcher:hover{transform:translateY(-3px);box-shadow:0 14px 34px color-mix(in srgb,var(--brand) 55%,transparent),0 2px 6px rgba(0,0,0,.15)}',
    '.launcher svg{width:24px;height:24px;flex:none}',
    '.launcher[aria-expanded=true] .lbl{display:none}',
    '.launcher[aria-expanded=true]{padding:0 17px}',
    '.teaser{position:fixed;right:20px;bottom:90px;z-index:2147483000;max-width:260px;background:#fff;color:#1b1f23;border-radius:16px 16px 4px 16px;',
    'padding:12px 34px 12px 14px;font:500 14px/1.4 system-ui,sans-serif;box-shadow:0 10px 30px rgba(15,23,42,.18);cursor:pointer;animation:rise .35s ease-out}',
    '.teaser[hidden]{display:none}',
    '.teaser b{display:block;color:var(--brand);font-size:13px;margin-bottom:2px}',
    '.teaser .tx{position:absolute;top:4px;right:6px;border:0;background:transparent;color:#6b7280;font-size:18px;cursor:pointer;width:26px;height:26px;border-radius:50%}',
    '.teaser .tx:hover{background:#f1f5f9}',
    'button:focus-visible,input:focus-visible,a:focus-visible{outline:3px solid #ffbf47;outline-offset:2px}',
    '.panel{position:fixed;right:20px;bottom:92px;z-index:2147483000;width:380px;max-width:calc(100vw - 16px);height:min(600px,calc(100dvh - 110px));',
    'display:flex;flex-direction:column;background:#fff;border-radius:22px;overflow:hidden;box-shadow:0 24px 60px rgba(15,23,42,.28),0 2px 8px rgba(15,23,42,.08);animation:pop .22s ease-out}',
    '.panel[hidden]{display:none}',
    '@keyframes pop{from{opacity:0;transform:translateY(14px) scale(.97)}to{opacity:1;transform:none}}',
    '@keyframes rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}',
    '.head{background:linear-gradient(135deg,var(--brand),var(--deep));color:var(--on);padding:16px 14px 16px 16px;display:flex;align-items:center;gap:12px}',
    '.av{position:relative;flex:none;width:42px;height:42px;border-radius:50%;background:rgba(255,255,255,.2);border:2px solid rgba(255,255,255,.45);',
    'display:flex;align-items:center;justify-content:center;font:700 17px system-ui,sans-serif;color:var(--on)}',
    '.av::after{content:"";position:absolute;right:-1px;bottom:-1px;width:11px;height:11px;border-radius:50%;background:#22c55e;border:2px solid #fff}',
    '.head .t{flex:1;min-width:0}',
    '.head .n{font-weight:700;font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:-.01em}',
    '.head .s{font-size:12px;opacity:.88}',
    '.x{background:rgba(255,255,255,.12);border:0;color:inherit;width:34px;height:34px;border-radius:50%;cursor:pointer;font-size:20px;line-height:1;flex:none}',
    '.x:hover{background:rgba(255,255,255,.26)}',
    '.log{flex:1;overflow-y:auto;padding:16px 14px;display:flex;flex-direction:column;gap:10px;overscroll-behavior:contain;',
    'background:linear-gradient(180deg,var(--tint) 0,#f8fafc 140px)}',
    '.m{max-width:84%;padding:10px 14px;border-radius:18px;white-space:pre-wrap;overflow-wrap:anywhere;animation:rise .2s ease-out}',
    '.m.bot{background:#fff;border-bottom-left-radius:6px;align-self:flex-start;box-shadow:0 1px 2px rgba(15,23,42,.06),0 4px 14px rgba(15,23,42,.06)}',
    '.m.user{background:linear-gradient(135deg,var(--brand),var(--deep));color:var(--on);border-bottom-right-radius:6px;align-self:flex-end;box-shadow:0 4px 14px color-mix(in srgb,var(--brand) 25%,transparent)}',
    '.m a{color:inherit;text-decoration:underline}',
    '.m.typing{display:flex;gap:4px;padding:14px 16px}',
    '.m.typing i{width:7px;height:7px;border-radius:50%;background:#94a3b8;animation:dot 1s infinite}',
    '.m.typing i:nth-child(2){animation-delay:.15s}.m.typing i:nth-child(3){animation-delay:.3s}',
    '@keyframes dot{0%,60%,100%{opacity:.35;transform:none}30%{opacity:1;transform:translateY(-3px)}}',
    '.wa{display:inline-flex;align-items:center;justify-content:center;margin-top:8px;padding:11px 16px;border-radius:12px;background:#25a244;color:#fff!important;',
    'font-weight:700;text-decoration:none!important;min-height:44px}',
    '.wa.alt{background:linear-gradient(135deg,var(--brand),var(--deep));color:var(--on)!important}',
    '.note{display:block;margin-top:6px;font-size:12px;color:#6b7280}',
    '.chips{display:flex;flex-wrap:wrap;gap:6px;padding:10px 12px 2px;background:#f8fafc;max-height:118px;overflow-y:auto}',
    '.chips:empty{display:none}',
    '.chip{border:1px solid var(--tint2);background:var(--tint);color:var(--deep);border-radius:999px;padding:7px 13px;font:600 13.5px system-ui,sans-serif;cursor:pointer;min-height:36px;transition:background .15s,color .15s,transform .15s}',
    '.chip:hover{background:var(--brand);border-color:var(--brand);color:var(--on);transform:translateY(-1px)}',
    'form{display:flex;align-items:center;gap:8px;padding:10px 12px 8px;background:#f8fafc}',
    'input{flex:1;min-width:0;border:1px solid #e2e8f0;border-radius:999px;padding:11px 16px;font:16px system-ui,sans-serif;background:#fff;color:#1b1f23;',
    'box-shadow:0 1px 2px rgba(15,23,42,.05);transition:border-color .15s,box-shadow .15s}',
    'input:focus{outline:none;border-color:var(--brand);box-shadow:0 0 0 3px var(--tint2)}',
    '.send{flex:none;border:0;background:linear-gradient(135deg,var(--brand),var(--deep));color:var(--on);border-radius:50%;width:44px;height:44px;cursor:pointer;',
    'display:flex;align-items:center;justify-content:center;transition:transform .15s}',
    '.send:hover{transform:scale(1.06)}',
    '.send svg{width:19px;height:19px}',
    '.foot{font-size:11px;color:#94a3b8;text-align:center;padding:2px 12px 10px;background:#f8fafc}',
    '.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
    '@media(max-width:480px){.panel{right:8px;left:8px;width:auto;max-width:none;bottom:84px;border-radius:18px}.launcher{right:12px;bottom:12px}.teaser{right:12px;bottom:82px}}',
    '@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}'
  ].join('');

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  var ICON_SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  var ICON_CHAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.5-4.6A8 8 0 1 1 21 12z"/></svg>';

  function onColour(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#ffffff';
    var n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 160 ? '#111111' : '#ffffff';
  }

  // Render plain text; http(s) URLs become links. Everything goes through textContent.
  function renderText(node, text) {
    String(text).split(/(https?:\/\/[^\s]+)/g).forEach(function (part, i) {
      if (i % 2 === 1) {
        var a = el('a', null, part);
        a.href = part; a.target = '_blank'; a.rel = 'noopener noreferrer';
        node.appendChild(a);
      } else if (part) {
        node.appendChild(document.createTextNode(part));
      }
    });
  }

  function waDigits(num) { return String(num || '').replace(/\D/g, ''); }
  function waLink(cfg, summary) {
    return 'https://wa.me/' + waDigits(cfg.whatsappNumber) + '?text=' + encodeURIComponent(summary);
  }

  function mount(cfg) {
    if (document.getElementById('demo-chat-host')) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var host = el('div'); host.id = 'demo-chat-host';
    var root = host.attachShadow({ mode: 'open' });
    root.appendChild(el('style', null, CSS));
    var w = el('div', 'w');
    w.style.setProperty('--brand', cfg.brandColor || '#0f766e');
    w.style.setProperty('--on', onColour(cfg.brandColor || '#0f766e'));
    root.appendChild(w);

    var launcher = el('button', 'launcher');
    launcher.type = 'button';
    launcher.setAttribute('aria-expanded', 'false');
    launcher.setAttribute('aria-controls', 'chat-panel');
    launcher.setAttribute('aria-label', 'Open chat with ' + (cfg.businessName || 'us'));
    launcher.innerHTML = ICON_CHAT; // static trusted markup, no user input
    launcher.appendChild(el('span', 'lbl', cfg.launcherLabel || 'Chat with us'));

    var panel = el('div', 'panel');
    panel.id = 'chat-panel'; panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Chat with ' + (cfg.businessName || 'us'));

    var head = el('div', 'head');
    var av = el('div', 'av', ((cfg.businessName || 'C').replace(/^the\s+/i, '').trim().charAt(0) || 'C').toUpperCase());
    av.setAttribute('aria-hidden', 'true');
    head.appendChild(av);
    var ht = el('div', 't');
    ht.appendChild(el('div', 'n', (cfg.businessName || 'Chat').replace(/\s*\(unofficial demo\)\s*$/i, '')));
    ht.appendChild(el('div', 's', cfg.subtitle || 'Automated assistant. Replies are from our FAQ.'));
    var closeBtn = el('button', 'x', '×');
    closeBtn.type = 'button'; closeBtn.setAttribute('aria-label', 'Close chat');
    head.appendChild(ht); head.appendChild(closeBtn);

    var log = el('div', 'log');
    log.setAttribute('role', 'log'); log.setAttribute('aria-live', 'polite'); log.setAttribute('aria-label', 'Conversation');
    var chips = el('div', 'chips');
    chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Quick replies');

    var form = el('form');
    var input = el('input');
    input.type = 'text'; input.maxLength = 300; input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Type your message');
    input.placeholder = 'Type your question...';
    var send = el('button', 'send'); send.type = 'submit';
    send.setAttribute('aria-label', 'Send');
    send.innerHTML = ICON_SEND; // static trusted markup
    form.appendChild(input); form.appendChild(send);

    var foot = el('div', 'foot', cfg.footer || (modeOf(cfg) === 'email' ? 'Enquiries open in your own email app when you press the button.' :
      (modeOf(cfg) === 'phone' ? 'Calls start only when you tap the call button.' :
        (cfg.whatsappIsPlaceholder ? 'Demo mode: WhatsApp number is a placeholder.' : 'Enquiries are sent via WhatsApp when you press the button.'))));

    [head, log, chips, form, foot].forEach(function (n) { panel.appendChild(n); });
    var teaser = el('div', 'teaser'); teaser.hidden = true;
    var tb = el('b', null, (cfg.businessName || '').replace(/\s*\(unofficial demo\)\s*$/i, '') || 'Hi there');
    teaser.appendChild(tb);
    teaser.appendChild(document.createTextNode(cfg.teaser || 'Hi! Have a question? I can answer right away.'));
    var tx = el('button', 'tx', '\u00d7'); tx.type = 'button'; tx.setAttribute('aria-label', 'Dismiss');
    teaser.appendChild(tx);
    w.appendChild(panel); w.appendChild(teaser); w.appendChild(launcher);
    document.body.appendChild(host);

    var flow = null, welcomed = false, busy = false;

    function scroll() { log.scrollTop = log.scrollHeight; }
    function addMsg(who, text) {
      var m = el('div', 'm ' + who);
      renderText(m, text);
      log.appendChild(m); scroll();
      return m;
    }
    function clearChips() { while (chips.firstChild) chips.removeChild(chips.firstChild); }
    function setChips(list) {
      clearChips();
      list.forEach(function (c) {
        var b = el('button', 'chip', c.label);
        b.type = 'button';
        b.addEventListener('click', function () {
          if (c.fn) { addMsg('user', c.label); clearChips(); c.fn(); } else { onUser(c.label); }
        });
        chips.appendChild(b);
      });
      scroll();
    }
    function defaultChips() {
      setChips((cfg.quickReplies || []).map(function (q) { return { label: q }; }));
    }
    function botSay(text, then) {
      clearChips();
      var t = el('div', 'm bot typing');
      t.appendChild(el('i')); t.appendChild(el('i')); t.appendChild(el('i'));
      t.setAttribute('aria-hidden', 'true');
      log.appendChild(t); scroll();
      setTimeout(function () {
        if (t.parentNode) t.parentNode.removeChild(t);
        addMsg('bot', text);
        if (then) then();
      }, reduce ? 0 : 350);
    }

    /* ---- booking / enquiry flow ---- */
    function startFlow(prefill) {
      flow = { step: 'name', data: { need: (prefill && prefill.need) || '' } };
      botSay('Happy to help. What is your name?', function () {
        setChips([{ label: 'Cancel', fn: cancelFlow }]);
      });
    }
    function cancelFlow() {
      flow = null;
      botSay('No problem, nothing has been sent. Anything else I can help with?', defaultChips);
    }
    function askNeed() {
      flow.step = 'need';
      botSay('What do you need? Pick one or type it.', function () {
        var l = (cfg.services || []).slice(0, 5).map(function (s) { return { label: s.name }; });
        l.push({ label: 'Cancel', fn: cancelFlow });
        setChips(l);
      });
    }
    function finishFlow() {
      var d = flow.data;
      var summary = 'Hello ' + (cfg.businessName || '') + ', I would like to enquire via your website chat.\n' +
        'Name: ' + d.name + '\nPreferred time: ' + d.time + '\nNeed: ' + d.need;
      flow = null;
      clearChips();
      setTimeout(function () {
        var m = el('div', 'm bot');
        m.appendChild(document.createTextNode('Thank you, ' + d.name + '. Your enquiry is ready' + (modeOf(cfg) === 'phone' ? ' (have these details to hand when you call)' : '') + ':\nName: ' + d.name + '\nPreferred time: ' + d.time + '\nNeed: ' + d.need));
        m.appendChild(el('br'));
        var h = buildHandoff(cfg, summary);
        if (h.href) {
          var a = el('a', h.mode === 'whatsapp' ? 'wa' : 'wa alt', h.label);
          a.href = h.href;
          if (h.mode !== 'phone') { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
          a.setAttribute('data-testid', h.testid);
          m.appendChild(a);
          m.appendChild(el('span', 'note', h.note));
        } else {
          m.appendChild(el('span', 'note', 'Sorry, I do not have a contact detail to hand this over. Please use the contact details on this website.'));
        }
        log.appendChild(m); scroll();
        setChips([{ label: 'Start another enquiry', fn: function () { startFlow(); } }, { label: 'Ask a question', fn: function () { botSay('Go ahead, I am listening.', defaultChips); } }]);
      }, reduce ? 0 : 350);
    }
    function flowInput(text) {
      var n = normalise(text);
      if (/^(cancel|stop|quit|exit|nahi|nahin|no|rehne do|chor do|cancel karo)$/.test(n)) return cancelFlow();
      var v = text.replace(/\s+/g, ' ').trim();
      if (flow.step === 'name') {
        if (v.length < 2) return botSay('Could you type your name, please?');
        flow.data.name = v.slice(0, 60);
        flow.step = 'time';
        return botSay('Thanks, ' + flow.data.name + '. When would you like to come in or be contacted?', function () {
          setChips((cfg.timeChips || ['Today', 'Tomorrow', 'This weekend']).map(function (t) { return { label: t }; })
            .concat([{ label: 'Cancel', fn: cancelFlow }]));
        });
      }
      if (flow.step === 'time') {
        flow.data.time = v.slice(0, 80);
        if (flow.data.need) return finishFlow();
        return askNeed();
      }
      if (flow.step === 'need') {
        flow.data.need = v.slice(0, 200);
        return finishFlow();
      }
    }

    /* ---- main message handling ---- */
    function respond(text) {
      var res = match(cfg, text);
      if (res.id === 'fallback') {
        busy = true;
        askOllama(cfg, text).then(function (ai) {
          busy = false;
          if (ai) { botSay(ai + '\n(AI-generated demo answer, may be inaccurate.)', defaultChips); return; }
          botSay(res.answer, function () {
            setChips([
              { label: 'Yes, pass to team', fn: function () { startFlow({ need: text.slice(0, 200) }); } },
              { label: 'No, ask something else', fn: function () { botSay('Sure, go ahead.', defaultChips); } }
            ]);
          });
        });
        return;
      }
      if (res.action === 'booking') { botSay(res.answer, function () { startFlow(); }); return; }
      if (res.action === 'offer') {
        botSay(res.answer, function () {
          setChips([{ label: 'Yes, send enquiry', fn: function () { startFlow(); } }, { label: 'Not now', fn: function () { botSay('No problem.', defaultChips); } }]);
        });
        return;
      }
      botSay(res.answer, defaultChips);
    }
    function onUser(text) {
      text = text.replace(/\s+/g, ' ').trim();
      if (!text || busy) return;
      addMsg('user', text);
      clearChips();
      if (flow) flowInput(text); else respond(text);
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = input.value; input.value = '';
      onUser(v);
    });

    /* ---- open / close / focus ---- */
    function open() {
      teaser.hidden = true;
      panel.hidden = false;
      launcher.setAttribute('aria-expanded', 'true');
      launcher.setAttribute('aria-label', 'Close chat');
      if (!welcomed) {
        welcomed = true;
        addMsg('bot', cfg.welcome || (modeOf(cfg) === 'whatsapp'
          ? 'Assalam o Alaikum! I am the assistant for ' + (cfg.businessName || 'this business') + '. Ask me about timings, prices or location, or leave an enquiry for the team.'
          : 'Hello! I am the automated assistant for ' + (cfg.businessName || 'this business') + '. Ask me about opening hours, services or location, or leave an enquiry for the team.'));
        defaultChips();
      }
      input.focus();
    }
    function close() {
      panel.hidden = true;
      launcher.setAttribute('aria-expanded', 'false');
      launcher.setAttribute('aria-label', 'Open chat with ' + (cfg.businessName || 'us'));
      launcher.focus();
    }
    launcher.addEventListener('click', function () { if (panel.hidden) open(); else close(); });
    closeBtn.addEventListener('click', close);
    var teaserTimer = setTimeout(function () { if (panel.hidden && !welcomed) teaser.hidden = false; }, cfg.teaserDelay != null ? cfg.teaserDelay : 1800);
    teaser.addEventListener('click', function (e) { if (e.target === tx) return; open(); });
    tx.addEventListener('click', function (e) { e.stopPropagation(); clearTimeout(teaserTimer); teaser.hidden = true; });
    function ask(text) { if (panel.hidden) open(); setTimeout(function () { onUser(String(text)); }, welcomed ? 0 : 250); }
    panel.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      var f = Array.prototype.slice.call(panel.querySelectorAll('button,input,a[href]')).filter(function (n) { return !n.disabled && n.offsetParent !== null; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1], active = root.activeElement;
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    });

    return { open: open, close: close, ask: ask, host: host };
  }

  /* ------------------------------------------------------------------ *
   * 4. Boot
   * ------------------------------------------------------------------ */
  var api = {
    version: '1.2.0', match: match, buildHandoff: buildHandoff, normalise: normalise, tokens: tokens, mount: mount,
    init: function (cfg) {
      if (document.body) { api.instance = mount(cfg); return api.instance; }
      document.addEventListener('DOMContentLoaded', function () { api.instance = mount(cfg); });
    },
    ask: function (text) { if (api.instance) api.instance.ask(text); }
  };
  window.DemoChat = api;

  var me = document.currentScript;
  if (me && me.getAttribute('data-config')) {
    var url = new URL(me.getAttribute('data-config'), document.baseURI).href;
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (cfg) { api.init(cfg); })
      .catch(function (err) {
        if (window.console) console.warn('[chat widget] could not load config ' + url + ' (' + err.message + '). Serve the folder over http, file:// blocks fetch.');
      });
  }
})();
