// Schätz-Poker: Spiellogik und Bots. Läuft im Browser und in Node (für Tests).
(function (root) {
  "use strict";

  const MAX_PLAYERS = 16;
  const PHASES = ["guess", "bet1", "bet2", "bet3", "bet4"];
  const LEVELS = ["easy", "medium", "hard"];
  const LEVEL_NAME = { easy: "Einfach", medium: "Mittel", hard: "Schwer" };
  const BOT_NAMES = ["Ada", "Bruno", "Carla", "Dario", "Edda", "Fritz", "Greta", "Hugo", "Ilse", "Jonas",
    "Karla", "Luis", "Mila", "Nino", "Olga", "Paul", "Rosa", "Sven", "Tilda", "Udo"];

  // ---------- Zufall ----------
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(r) {
    let u = 0, v = 0;
    while (!u) u = r();
    while (!v) v = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const fix = x => Number(x.toPrecision(12));

  // ---------- Fragen und Hinweise ----------
  function Q(i) { return root.QUESTIONS[i]; }
  function qType(q) { return q[3] || "n"; }

  function sigStep(x) { return Math.pow(10, Math.floor(Math.log10(Math.abs(x))) - 1); }
  function niceFloor(x) { if (x <= 0) return 0; const e = sigStep(x); return fix(Math.floor(x / e) * e); }
  function niceCeil(x) { if (x <= 0) return 0; const e = sigStep(x); return fix(Math.ceil(x / e) * e); }

  // Breite eines Jahres-Hinweises: weiter zurück = unschärfer
  function yearScale(a) { return a < 0 ? 4 : a < 1000 ? 3 : a < 1700 ? 1.5 : 1; }

  function makeHints(qi, r) {
    const q = Q(qi), a = q[1], t = qType(q);
    let h1, h2;
    if (t === "y") {
      const k = yearScale(a), w1 = 60 * k, w2 = 12 * k;
      const p1 = 0.15 + 0.7 * r(), p2 = 0.1 + 0.8 * r();
      let lo1 = Math.floor((a - p1 * w1) / 5) * 5, hi1 = Math.ceil((a + (1 - p1) * w1) / 5) * 5;
      let lo2 = Math.floor(a - p2 * w2), hi2 = Math.ceil(a + (1 - p2) * w2);
      if (a <= 2026) { hi1 = Math.min(hi1, 2026); hi2 = Math.min(hi2, 2026); }
      h1 = [lo1, hi1]; h2 = [Math.max(lo2, lo1), Math.min(hi2, hi1)];
    } else if (t === "p") {
      const p1 = 0.15 + 0.7 * r(), p2 = 0.1 + 0.8 * r();
      const lo1 = clamp(Math.floor(a - p1 * 40), 0, 100), hi1 = clamp(Math.ceil(a + (1 - p1) * 40), 0, 100);
      const lo2 = clamp(Math.floor(a - p2 * 10), 0, 100), hi2 = clamp(Math.ceil(a + (1 - p2) * 10), 0, 100);
      h1 = [lo1, hi1]; h2 = [Math.max(lo1, lo2), Math.min(hi1, hi2)];
    } else {
      const W1 = 4, W2 = 1.5;
      const p1 = 0.15 + 0.7 * r(), p2 = 0.1 + 0.8 * r();
      const l1 = a / Math.pow(W1, p1), l2 = a / Math.pow(W2, p2);
      const lo1 = niceFloor(l1), hi1 = niceCeil(l1 * W1);
      const lo2 = niceFloor(l2), hi2 = niceCeil(l2 * W2);
      h1 = [lo1, hi1]; h2 = [Math.max(lo1, lo2), Math.min(hi1, hi2)];
    }
    return [h1, h2];
  }

  function fmtNum(x, t) {
    if (x === null || x === undefined || x === "") return "–";
    if (t === "y") return x < 0 ? (-x) + " v. Chr." : String(x);
    return Number(x).toLocaleString("de-DE", { maximumFractionDigits: 3 });
  }
  function fmtAnswer(qi, x) {
    const q = Q(qi), t = qType(q);
    const s = fmtNum(x, t);
    if (t === "y") return s;
    if (t === "p") return s + " %";
    return q[2] ? s + " " + q[2] : s;
  }
  function hintText(qi, h) {
    if (!h) return "";
    return "zwischen " + fmtAnswer(qi, h[0]) + " und " + fmtAnswer(qi, h[1]);
  }

  // ---------- Tisch ----------
  function defaultSettings() {
    return { stack: 1000, sb: 10, bb: 20, blindUp: 8, timer: 45, showGuesses: false };
  }

  function newTable(code, hostId, settings) {
    return {
      v: 1, code, host: hostId, status: "lobby", rev: 0, updatedAt: 0,
      settings: Object.assign(defaultSettings(), settings || {}),
      players: [], hand: null, handNo: 0, blinds: null, used: [], log: [], seed: (Math.random() * 2 ** 31) | 0,
      winner: null
    };
  }

  function log(s, msg) {
    s.log.push(msg);
    if (s.log.length > 40) s.log.splice(0, s.log.length - 40);
  }

  function findP(s, id) { return s.players.find(p => p.id === id); }

  function addPlayer(s, o) {
    if (s.players.length >= MAX_PLAYERS) return false;
    if (findP(s, o.id)) return false;
    const p = {
      id: o.id, name: String(o.name || "Spieler").slice(0, 18), bot: o.bot || null,
      stack: s.status === "lobby" ? 0 : s.settings.stack, bet: 0, total: 0,
      inHand: false, folded: false, allin: false, out: false, left: false,
      acted: false, raiseNo: -1, guess: null, aggr: 0, won: 0, lastAct: ""
    };
    s.players.push(p);
    log(s, p.name + (p.bot ? " (Bot, " + LEVEL_NAME[p.bot] + ")" : "") + " setzt sich an den Tisch.");
    return true;
  }

  function addBot(s, level) {
    const used = new Set(s.players.map(p => p.name));
    let name = BOT_NAMES.find(n => !used.has(n)) || ("Bot " + (s.players.length + 1));
    const id = "bot_" + Math.random().toString(36).slice(2, 9);
    return addPlayer(s, { id, name, bot: LEVELS.includes(level) ? level : "medium" });
  }

  function removePlayer(s, id) {
    const p = findP(s, id);
    if (!p) return;
    if (s.status === "lobby") {
      s.players = s.players.filter(x => x !== p);
      log(s, p.name + " hat den Tisch verlassen.");
      return;
    }
    p.left = true;
    if (s.hand && p.inHand && !p.folded) doFold(s, p, true);
    log(s, p.name + " hat den Tisch verlassen.");
    p.out = true;
  }

  function startGame(s, now) {
    if (s.players.length < 2) return false;
    s.status = "playing";
    s.players.forEach(p => { p.stack = s.settings.stack; p.out = false; });
    s.blinds = { sb: s.settings.sb, bb: s.settings.bb, level: 0 };
    s.handNo = 0;
    s.dealerId = null;
    log(s, "Das Spiel beginnt. Startkapital " + s.settings.stack + ", Blinds " + s.blinds.sb + "/" + s.blinds.bb + ".");
    startHand(s, now);
    return true;
  }

  function seatsFrom(s, startIdx, pred) {
    const n = s.players.length, out = [];
    for (let k = 1; k <= n; k++) {
      const p = s.players[(startIdx + k) % n];
      if (pred(p)) out.push(p);
    }
    return out;
  }
  function idx(s, p) { return s.players.indexOf(p); }

  function pickQuestion(s, r) {
    const total = root.QUESTIONS.length;
    if (s.used.length >= total) s.used = [];
    const free = [];
    for (let i = 0; i < total; i++) if (!s.used.includes(i)) free.push(i);
    const qi = free[Math.floor(r() * free.length)];
    s.used.push(qi);
    return qi;
  }

  function raiseBlinds(s) {
    const up = s.settings.blindUp;
    if (!up || s.handNo <= 1 || (s.handNo - 1) % up !== 0) return;
    const mult = [1, 1.5, 2.5, 4, 5, 7.5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200];
    const L = Math.min(s.blinds.level + 1, mult.length - 1);
    s.blinds.level = L;
    s.blinds.sb = Math.max(1, Math.round(s.settings.sb * mult[L]));
    s.blinds.bb = Math.max(2, Math.round(s.settings.bb * mult[L]));
    log(s, "Die Blinds steigen auf " + s.blinds.sb + "/" + s.blinds.bb + ".");
  }

  function startHand(s, now) {
    // Ausgeschiedene, die gegangen sind, entfernen (außer dem Dealer-Bezug)
    s.players = s.players.filter(p => !(p.left && p.id !== s.dealerId));
    const alive = s.players.filter(p => !p.out && !p.left && p.stack > 0);
    if (alive.length < 2) {
      s.status = "finished";
      s.winner = alive[0] ? alive[0].id : null;
      s.hand = null;
      log(s, alive[0] ? alive[0].name + " gewinnt das Spiel!" : "Das Spiel ist beendet.");
      return;
    }
    s.handNo++;
    raiseBlinds(s);
    const r = rng(s.seed + s.handNo * 7919);
    s.players.forEach(p => {
      p.bet = 0; p.total = 0; p.folded = false; p.allin = false; p.acted = false; p.raiseNo = -1;
      p.guess = null; p.aggr = 0; p.won = 0; p.lastAct = "";
      p.inHand = !p.out && !p.left && p.stack > 0;
      if (!p.inHand && p.stack <= 0 && !p.left) p.out = true;
    });
    // Dealer weiterrücken
    let dIdx = s.dealerId ? s.players.findIndex(p => p.id === s.dealerId) : -1;
    if (dIdx < 0) dIdx = Math.floor(r() * s.players.length) - 1;
    const dealer = seatsFrom(s, (dIdx + s.players.length) % s.players.length, p => p.inHand)[0];
    s.dealerId = dealer.id;
    s.players = s.players.filter(p => !p.left || p.id === s.dealerId);
    const di = idx(s, dealer);
    const order = seatsFrom(s, di, p => p.inHand); // ab links vom Dealer, Dealer zuletzt
    let sbP, bbP;
    if (order.length === 2) { sbP = dealer; bbP = order[0]; }
    else { sbP = order[0]; bbP = order[1]; }

    const qi = pickQuestion(s, r);
    const hints = makeHints(qi, r);
    s.hand = {
      no: s.handNo, qi, phase: "guess", revealed: 0, hint1: hints[0], hint2: hints[1], answer: null,
      dealer: dealer.id, sb: sbP.id, bb: bbP.id, curBet: 0, minRaise: s.blinds.bb, raiseNo: 0,
      toAct: null, deadline: s.settings.timer ? now + Math.max(30, s.settings.timer) * 1000 : 0,
      actAt: 0, pause: 0, nextAt: 0, results: null, botGuessAt: {}
    };
    s.players.filter(p => p.inHand && p.bot).forEach(p => {
      s.hand.botGuessAt[p.id] = now + 1500 + Math.floor(r() * 3500);
    });
    post(s, sbP, s.blinds.sb, "Small Blind");
    post(s, bbP, s.blinds.bb, "Big Blind");
    s.hand.curBet = Math.max(sbP.bet, bbP.bet, s.blinds.bb);
    log(s, "— Hand " + s.handNo + " — Dealer: " + dealer.name + ". Neue Frage, gebt eure Tipps ab.");
  }

  function post(s, p, amt, label) {
    const a = Math.min(amt, p.stack);
    p.stack -= a; p.bet += a; p.total += a;
    if (p.stack === 0) p.allin = true;
    p.lastAct = label + " " + a;
    log(s, p.name + " setzt " + label + " (" + a + ").");
  }

  function pot(s) { return s.players.reduce((t, p) => t + p.total, 0); }

  // ---------- Tipps ----------
  function submitGuess(s, pid, value) {
    const h = s.hand, p = findP(s, pid);
    if (!h || h.phase !== "guess" || !p || !p.inHand || p.folded) return false;
    const v = Number(value);
    if (!isFinite(v)) return false;
    p.guess = v;
    p.lastAct = "Tipp abgegeben";
    return true;
  }

  function beginBetting(s, now) {
    const h = s.hand;
    // Wer keinen Tipp hat, steigt aus
    s.players.forEach(p => {
      if (p.inHand && !p.folded && p.guess === null) {
        doFold(s, p, false);
        log(s, p.name + " hat keinen Tipp abgegeben und steigt aus.");
      }
    });
    h.phase = "bet1";
    log(s, "Alle Tipps sind abgegeben. Erste Setzrunde.");
    openRound(s, now, true);
  }

  // ---------- Setzrunden ----------
  function canAct(p) { return p.inHand && !p.folded && !p.allin; }
  function contenders(s) { return s.players.filter(p => p.inHand && !p.folded); }

  function openRound(s, now, preflop) {
    const h = s.hand;
    if (!preflop) {
      s.players.forEach(p => { p.bet = 0; });
      h.curBet = 0;
    }
    s.players.forEach(p => { p.acted = false; p.raiseNo = -1; if (p.inHand && !p.folded && !p.allin) p.lastAct = preflop ? p.lastAct : ""; });
    h.minRaise = s.blinds.bb;
    h.raiseNo = 0;
    const startAfter = preflop ? idx(s, findP(s, h.bb)) : idx(s, findP(s, h.dealer));
    const first = roundComplete(s) ? null : (seatsFrom(s, startAfter, p => needsAct(s, p))[0] || null);
    setToAct(s, first, now);
  }

  function needsAct(s, p) { return canAct(p) && (!p.acted || p.bet < s.hand.curBet); }

  function setToAct(s, p, now) {
    const h = s.hand;
    h.toAct = p ? p.id : null;
    if (!p) return;
    if (p.bot) h.actAt = now + 900 + Math.floor(Math.random() * 1600);
    h.deadline = !p.bot && s.settings.timer ? now + s.settings.timer * 1000 : 0;
  }

  function roundComplete(s) {
    const c = contenders(s);
    if (c.length <= 1) return true;
    const able = c.filter(canAct);
    if (able.length === 0) return true;
    if (able.length === 1 && able[0].bet >= s.hand.curBet) return true;
    return able.every(p => !needsAct(s, p));
  }

  function legal(s, pid) {
    const h = s.hand, p = findP(s, pid);
    if (!h || !p || !String(h.phase).startsWith("bet") || h.toAct !== pid) return null;
    const toCall = Math.min(h.curBet - p.bet, p.stack);
    const maxTo = p.bet + p.stack;
    const others = contenders(s).filter(o => o !== p && !o.allin).length;
    const mayRaise = (!p.acted || p.raiseNo !== h.raiseNo) && others > 0 && maxTo > h.curBet;
    const minTo = Math.min(maxTo, h.curBet === 0 ? s.blinds.bb : h.curBet + h.minRaise);
    return { toCall, canCheck: toCall <= 0, mayRaise, minTo, maxTo, pot: pot(s), curBet: h.curBet, bet: p.bet };
  }

  function doFold(s, p, silent) {
    p.folded = true; p.acted = true; p.lastAct = "Fold";
    if (!silent) log(s, p.name + " steigt aus.");
  }

  // a = {type:'fold'|'check'|'call'|'raise'|'allin', to}
  function act(s, pid, a, now) {
    const L = legal(s, pid);
    if (!L) return false;
    const h = s.hand, p = findP(s, pid);
    let type = a.type;
    if (type === "check" && !L.canCheck) type = "call";
    if (type === "call" && L.canCheck) type = "check";
    if (type === "fold") doFold(s, p);
    else if (type === "check") { p.acted = true; p.lastAct = "Check"; log(s, p.name + " checkt."); }
    else if (type === "call") {
      const c = L.toCall;
      p.stack -= c; p.bet += c; p.total += c; p.acted = true;
      if (p.stack === 0) p.allin = true;
      p.lastAct = p.allin ? "All-in " + p.bet : "Call " + p.bet;
      log(s, p.name + (p.allin ? " geht all-in mit " + c + "." : " geht mit (" + c + ")."));
    } else if (type === "raise" || type === "allin") {
      if (!L.mayRaise) return act(s, pid, { type: L.canCheck ? "check" : "call" }, now);
      let to = type === "allin" ? L.maxTo : Math.round(Number(a.to) || 0);
      to = clamp(to, L.minTo, L.maxTo);
      if (to <= h.curBet) return act(s, pid, { type: L.canCheck ? "check" : "call" }, now);
      const add = to - p.bet;
      const inc = to - h.curBet;
      const wasBet = h.curBet === 0;
      p.stack -= add; p.bet = to; p.total += add; p.acted = true;
      if (p.stack === 0) p.allin = true;
      if (inc >= h.minRaise) {
        h.minRaise = inc; h.raiseNo++;
        s.players.forEach(o => { if (o !== p && canAct(o)) o.acted = false; });
      }
      h.curBet = to;
      p.aggr++;
      p.lastAct = (p.allin ? "All-in " : wasBet ? "Bet " : "Raise ") + to;
      log(s, p.name + (p.allin ? " geht all-in (" + to + ")." : wasBet ? " setzt " + to + "." : " erhöht auf " + to + "."));
    } else return false;
    p.raiseNo = h.raiseNo;
    afterAction(s, p, now);
    return true;
  }

  function afterAction(s, p, now) {
    const h = s.hand;
    if (contenders(s).length <= 1 || roundComplete(s)) { h.toAct = null; h.pause = now + 900; return; }
    const next = seatsFrom(s, idx(s, p), q => needsAct(s, q))[0] || null;
    if (!next) { h.toAct = null; h.pause = now + 900; return; }
    setToAct(s, next, now);
  }

  function nextStreet(s, now) {
    const h = s.hand;
    const n = PHASES.indexOf(h.phase);
    if (h.phase === "bet4") return showdown(s, now);
    h.phase = PHASES[n + 1];
    h.revealed = n; // bet2 → 1, bet3 → 2, bet4 → 3
    if (h.revealed === 1) log(s, "Hinweis 1: Die Antwort liegt " + hintText(h.qi, h.hint1));
    if (h.revealed === 2) log(s, "Hinweis 2: Die Antwort liegt " + hintText(h.qi, h.hint2));
    if (h.revealed === 3) { h.answer = Q(h.qi)[1]; log(s, "Die Antwort lautet: " + fmtAnswer(h.qi, h.answer)); }
    openRound(s, now, false);
    // Kann niemand mehr setzen (All-ins), weiter aufdecken
    if (!h.toAct) h.pause = now + 2200;
    else h.pause = now + 1400;
  }

  function winAll(s, p, now) {
    const h = s.hand, total = pot(s);
    p.stack += total; p.won = total;
    h.results = { pots: [{ amount: total, winners: [p.id] }], show: false };
    h.phase = "done";
    h.toAct = null;
    log(s, p.name + " gewinnt " + total + " (alle anderen sind ausgestiegen).");
    // Auch bei vorzeitigem Ende alles aufdecken
    if (h.revealed < 1) log(s, "Hinweis 1 wäre gewesen: " + hintText(h.qi, h.hint1));
    if (h.revealed < 2) log(s, "Hinweis 2 wäre gewesen: " + hintText(h.qi, h.hint2));
    if (h.revealed < 3) log(s, "Die Antwort lautet: " + fmtAnswer(h.qi, Q(h.qi)[1]));
    h.revealed = 3; h.answer = Q(h.qi)[1];
  }

  function showdown(s, now) {
    const h = s.hand, ans = Q(h.qi)[1];
    h.answer = ans; h.revealed = 3;
    const cont = contenders(s);
    const all = s.players.filter(p => p.total > 0);
    const levels = [...new Set(all.map(p => p.total))].sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const L of levels) {
      let amount = 0;
      all.forEach(p => { amount += Math.min(p.total, L) - Math.min(p.total, prev); });
      const elig = cont.filter(p => p.total >= L);
      if (amount > 0) {
        if (elig.length === 0 && pots.length) pots[pots.length - 1].amount += amount;
        else if (elig.length) {
          const last = pots[pots.length - 1];
          if (last && last.elig.length === elig.length && last.elig.every(x => elig.includes(x))) last.amount += amount;
          else pots.push({ amount, elig });
        }
      }
      prev = L;
    }
    const dist = p => Math.abs(p.guess - ans);
    const dIdx = idx(s, findP(s, h.dealer));
    const out = [];
    pots.forEach(pt => {
      const best = Math.min(...pt.elig.map(dist));
      const winners = seatsFrom(s, dIdx, p => pt.elig.includes(p) && dist(p) === best);
      const share = Math.floor(pt.amount / winners.length);
      let rest = pt.amount - share * winners.length;
      winners.forEach(w => { const g = share + (rest > 0 ? 1 : 0); if (rest > 0) rest--; w.stack += g; w.won += g; });
      out.push({ amount: pt.amount, winners: winners.map(w => w.id), single: pt.elig.length === 1 });
    });
    h.results = { pots: out, show: true };
    h.phase = "done";
    h.toAct = null;
    cont.forEach(p => log(s, p.name + " tippte " + fmtAnswer(h.qi, p.guess) + " (Abstand " + fmtNum(fix(dist(p)), qType(Q(h.qi))) + ")."));
    out.forEach((pt, i) => {
      const names = pt.winners.map(id => findP(s, id).name).join(" und ");
      if (pt.single) log(s, names + " bekommt " + pt.amount + " zurück.");
      else log(s, names + " gewinnt " + (out.length > 1 ? (i === 0 ? "den Hauptpot" : "einen Side Pot") + " mit " : "") + pt.amount + ".");
    });
  }

  // Wird vom Spielleiter-Gerät regelmäßig aufgerufen. Gibt true zurück, wenn sich der Zustand geändert hat.
  function tick(s, now) {
    if (s.status !== "playing" || !s.hand) return false;
    const h = s.hand;
    if (h.phase === "done") {
      return false; // nächste Hand startet nur per Knopfdruck (nextHand)
    }
    if (h.phase === "guess") {
      let ch = false;
      s.players.forEach(p => {
        if (p.bot && p.inHand && p.guess === null && now >= (h.botGuessAt[p.id] || 0)) {
          submitGuess(s, p.id, botGuess(s, p)); ch = true;
        }
      });
      const waiting = s.players.filter(p => p.inHand && !p.folded && p.guess === null);
      if (waiting.length === 0 || (h.deadline && now >= h.deadline)) { beginBetting(s, now); return true; }
      return ch;
    }
    // Setzrunde
    if (h.pause && now < h.pause) return false;
    if (h.pause) h.pause = 0;
    const c = contenders(s);
    if (c.length === 1) { winAll(s, c[0], now); return true; }
    if (!h.toAct) {
      if (roundComplete(s)) { nextStreet(s, now); return true; }
      const first = seatsFrom(s, idx(s, findP(s, h.dealer)), q => needsAct(s, q))[0];
      setToAct(s, first || null, now);
      return true;
    }
    const p = findP(s, h.toAct);
    if (!p || !needsAct(s, p)) { afterAction(s, p || c[0], now); return true; }
    if (p.bot && now >= h.actAt) { act(s, p.id, botDecide(s, p), now); return true; }
    if (!p.bot && h.deadline && now >= h.deadline) {
      const L = legal(s, p.id);
      log(s, p.name + " hat die Zeit überschritten.");
      act(s, p.id, { type: L && L.canCheck ? "check" : "fold" }, now);
      return true;
    }
    return false;
  }

  function nextHand(s, now) {
    if (s.status !== "playing" || !s.hand || s.hand.phase !== "done") return false;
    finishHand(s);
    startHand(s, now);
    return true;
  }

  function finishHand(s) {
    s.players.forEach(p => {
      if (p.inHand && p.stack <= 0 && !p.out) { p.out = true; log(s, p.name + " ist ausgeschieden."); }
    });
  }

  // ---------- Bots ----------
  const BOT = {
    easy:   { sigN: 0.9,  sigY: 55, sigP: 22, noise: 0.22, bluff: 0.03, sims: 150, loose: 0.18 },
    medium: { sigN: 0.5,  sigY: 28, sigP: 12, noise: 0.08, bluff: 0.08, sims: 300, loose: 0.04 },
    hard:   { sigN: 0.28, sigY: 13, sigP: 6,  noise: 0.03, bluff: 0.14, sims: 600, loose: 0 }
  };
  const OPP = { sigN: 0.55, sigY: 28, sigP: 12 };

  function sampleAround(t, center, sig, r) {
    if (t === "n") return Math.max(0, center) * Math.exp(gauss(r) * sig) || 0;
    if (t === "p") return clamp(center + gauss(r) * sig, 0, 100);
    return center + gauss(r) * sig;
  }
  function sigFor(t, cfg, a) {
    if (t === "n") return cfg.sigN;
    if (t === "p") return cfg.sigP;
    return cfg.sigY * yearScale(a);
  }
  function roundGuess(t, x) {
    if (t === "y") return Math.round(x);
    if (t === "p") return Math.round(x * 2) / 2;
    if (x <= 0) return 0;
    const e = Math.pow(10, Math.floor(Math.log10(x)) - 2);
    return fix(Math.round(x / e) * e);
  }

  function botGuess(s, p) {
    const q = Q(s.hand.qi), t = qType(q), cfg = BOT[p.bot] || BOT.medium;
    return roundGuess(t, sampleAround(t, q[1], sigFor(t, cfg, q[1]), Math.random));
  }

  // Gewinnwahrscheinlichkeit aus Sicht des Bots (nur sein Wissen: eigener Tipp, sichtbare Hinweise)
  function botEquity(s, p, cfg) {
    const h = s.hand, q = Q(h.qi), t = qType(q), a0 = q[1];
    const opps = contenders(s).filter(o => o !== p);
    if (!opps.length) return 1;
    const range = h.revealed >= 2 ? h.hint2 : h.revealed >= 1 ? h.hint1 : null;
    const ownSig = sigFor(t, cfg, p.guess);
    const r = Math.random;
    let win = 0;
    for (let i = 0; i < cfg.sims; i++) {
      let ans;
      if (h.revealed >= 3) ans = a0;
      else {
        let ok = false;
        for (let k = 0; k < 25 && !ok; k++) {
          ans = sampleAround(t, p.guess, ownSig * 1.1, r);
          ok = !range || (ans >= range[0] && ans <= range[1]);
        }
        if (!ok) {
          const u = r();
          ans = t === "n" && range[0] > 0 ? range[0] * Math.pow(range[1] / range[0], u) : range[0] + (range[1] - range[0]) * u;
        }
      }
      const my = Math.abs(p.guess - ans);
      let best = true, ties = 1;
      for (const o of opps) {
        let sig = sigFor(t, OPP, ans);
        if (p.bot === "hard" && o.aggr > 0) sig *= Math.pow(0.8, Math.min(o.aggr, 3));
        const d = Math.abs(sampleAround(t, ans, sig, r) - ans);
        if (d < my) { best = false; break; }
        if (d === my) ties++;
      }
      if (best) win += 1 / ties;
    }
    return win / cfg.sims;
  }

  function botDecide(s, p) {
    const cfg = BOT[p.bot] || BOT.medium;
    const L = legal(s, p.id);
    if (!L) return { type: "fold" };
    const h = s.hand, r = Math.random;
    const n = contenders(s).length;
    const eq = clamp(botEquity(s, p, cfg) + gauss(r) * cfg.noise, 0, 1);
    const potNow = L.pot;
    const potOdds = L.toCall > 0 ? L.toCall / (potNow + L.toCall) : 0;
    const base = 1 / n;
    const strong = eq > Math.max(0.5, base * 2.2);
    const good = eq > Math.max(0.3, base * 1.5);
    const sizeTo = frac => Math.round(L.curBet + Math.max(h.minRaise, frac * (potNow + L.toCall)));
    const raiseTo = frac => {
      let to = sizeTo(frac);
      if (to >= L.maxTo * 0.75) return { type: "allin" };
      return { type: "raise", to };
    };

    if (p.bot === "easy") {
      if (L.canCheck) {
        if (L.mayRaise && (eq > 0.6 || r() < 0.06)) return raiseTo(0.3 + r() * 0.5);
        return { type: "check" };
      }
      if (L.mayRaise && eq > 0.75 && r() < 0.5) return raiseTo(0.5);
      if (eq >= potOdds * 0.7 || r() < cfg.loose) return { type: "call" };
      return { type: "fold" };
    }

    const hard = p.bot === "hard";
    if (L.canCheck) {
      if (L.mayRaise && strong) {
        if (hard && h.revealed < 3 && r() < 0.2) return { type: "check" }; // Slowplay
        if (hard && h.revealed === 3 && eq > 0.85) return raiseTo(0.9 + r() * 0.6);
        return raiseTo(0.5 + r() * 0.3);
      }
      if (L.mayRaise && good && r() < 0.5) return raiseTo(0.4 + r() * 0.2);
      if (L.mayRaise && h.revealed >= 1 && r() < cfg.bluff * (n <= 3 ? 1.5 : 0.6)) return raiseTo(0.5 + r() * 0.3);
      return { type: "check" };
    }
    // Es muss gezahlt werden
    if (L.mayRaise && strong && (eq > 0.7 || r() < 0.6)) {
      if (hard && eq > 0.88) return raiseTo(1 + r());
      return raiseTo(0.6 + r() * 0.4);
    }
    const implied = hard && h.revealed < 3 ? 0.9 : 1;
    if (eq >= potOdds * implied) return { type: "call" };
    if (hard && L.mayRaise && h.revealed === 3 && n === 2 && r() < cfg.bluff * 0.5) return raiseTo(0.8);
    if (r() < cfg.loose) return { type: "call" };
    return { type: "fold" };
  }

  // Sicht für die Anzeige: Tipps anderer erst beim Showdown zeigen
  function guessVisible(s, p, viewerId) {
    if (p.id === viewerId) return true;
    const h = s.hand;
    if (!h || h.phase !== "done" || !h.results || !p.inHand || p.guess === null) return false;
    if (s.settings.showGuesses) return true;
    return !!(h.results.show && !p.folded);
  }

  root.SP = {
    MAX_PLAYERS, LEVELS, LEVEL_NAME, newTable, addPlayer, addBot, removePlayer, startGame, startHand,
    submitGuess, act, legal, tick, nextHand, pot, findP, fmtAnswer, fmtNum, hintText, qType, Q, guessVisible,
    makeHints, botDecide, botEquity, contenders, defaultSettings, log
  };
})(typeof window !== "undefined" ? window : globalThis);
