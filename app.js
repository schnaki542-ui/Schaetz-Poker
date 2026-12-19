// Schätz-Poker (Version ohne Claude): Oberfläche und Netzwerk
{
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { } }
  };
  const rid = n => Array.from({ length: n }, () => "abcdefghijkmnpqrstuvwxyz23456789"[Math.floor(Math.random() * 32)]).join("");

  // Jedes Gerät bekommt eine eigene Spieler-ID, auch beim selben Konto
  let CID = store.get("sp_cid");
  if (!CID) { CID = "p_" + rid(10); store.set("sp_cid", CID); }

  let db = null;
  let mode = null;      // "local" | "online"
  let S = null;         // Tischzustand
  let isHost = false;
  let code = null;
  let unsubState = null, unsubActs = null;
  let hostLoop = null, leaseLoop = null, watchLoop = null;
  let saving = false, saveAgain = false, lastSaveErr = "";
  let lastSeenRev = -1, lastSeenAt = Date.now();
  const processed = new Set();
  let raiseTouchedKey = "";

  // ---------- Startseite ----------
  $("nameIn").value = store.get("sp_name") || "";
  $("nameIn").addEventListener("input", () => store.set("sp_name", $("nameIn").value.trim()));
  const myName = () => ($("nameIn").value.trim() || "Spieler").slice(0, 18);

  function readSettings() {
    const num = (id, d, lo, hi) => { const v = Math.round(Number($(id).value)); return isFinite(v) && v >= lo ? Math.min(v, hi) : d; };
    const sb = num("sbIn", 10, 1, 1e6);
    return {
      stack: num("stackIn", 1000, 50, 1e8), sb, bb: sb * 2,
      blindUp: Number($("upIn").value) || 0, timer: Number($("timerIn").value) || 0,
      showGuesses: $("showIn").value === "1"
    };
  }
  function addBots(s) {
    const n = Math.max(0, Math.min(15, Math.round(Number($("botsIn").value) || 0)));
    const lvl = $("lvlIn").value;
    for (let i = 0; i < n; i++) SP.addBot(s, lvl === "mix" ? SP.LEVELS[i % 3] : lvl);
  }

  $("localBtn").onclick = () => {
    stopAll();
    mode = "local"; isHost = true; code = "OFFLINE";
    S = SP.newTable(code, CID, readSettings());
    SP.addPlayer(S, { id: CID, name: myName() });
    addBots(S);
    if (S.players.length < 2) SP.addBot(S, "medium");
    startHostLoop();
    commit();
  };

  $("createBtn").onclick = async () => {
    $("createErr").textContent = "";
    if (!db) { $("createErr").textContent = "Ohne Datenbankverbindung geht nur das Offline-Spiel."; return; }
    $("createBtn").disabled = true;
    try {
      let c = null;
      for (let i = 0; i < 6 && !c; i++) {
        const t = Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ"[Math.floor(Math.random() * 24)]).join("");
        const snap = await db.doc("tables/" + t).get();
        const d = snap.exists ? snap.data() : null;
        if (!d || d.status === "finished" || Date.now() - (d.updatedAt || 0) > 6 * 3600e3) c = t;
      }
      if (!c) throw new Error("Kein freier Code gefunden");
      stopAll();
      mode = "online"; code = c; isHost = true;
      S = SP.newTable(code, CID, readSettings());
      SP.addPlayer(S, { id: CID, name: myName() });
      addBots(S);
      await lease();
      store.set("sp_last", code);
      startHostLoop();
      subscribeActs();
      subscribeState();
      commit();
    } catch (e) {
      $("createErr").textContent = "Der Tisch konnte nicht angelegt werden: " + (e && e.message || e);
    }
    $("createBtn").disabled = false;
  };

  $("codeIn").addEventListener("input", () => { $("codeIn").value = $("codeIn").value.toUpperCase().replace(/[^A-Z]/g, ""); });
  $("codeIn").addEventListener("keydown", e => { if (e.key === "Enter") $("joinBtn").click(); });
  $("joinBtn").onclick = () => joinTable($("codeIn").value.trim().toUpperCase(), true);
  $("resumeBtn").onclick = () => joinTable(store.get("sp_last"), false);

  async function joinTable(c, fresh) {
    $("joinErr").textContent = "";
    if (!db) { $("joinErr").textContent = "Keine Datenbankverbindung."; return; }
    if (!/^[A-Z]{4}$/.test(c || "")) { $("joinErr").textContent = "Der Code hat vier Buchstaben."; return; }
    $("joinBtn").disabled = true;
    try {
      const snap = await db.doc("tables/" + c).get();
      if (!snap.exists) { $("joinErr").textContent = "Diesen Tisch gibt es nicht."; return; }
      const d = JSON.parse(JSON.stringify(snap.data()));
      if (d.status === "finished" && !SP.findP(d, CID)) { $("joinErr").textContent = "An diesem Tisch ist das Spiel schon beendet."; return; }
      stopAll();
      mode = "online"; code = c; S = d; isHost = false;
      store.set("sp_last", code);
      subscribeState();
      if (S.host === CID) await tryHost(true);
      if (!SP.findP(S, CID)) send("join", { name: myName() });
      startWatch();
      render();
    } catch (e) {
      $("joinErr").textContent = "Beitreten fehlgeschlagen: " + (e && e.message || e);
    } finally { $("joinBtn").disabled = false; }
  }

  function showResume() {
    const last = store.get("sp_last");
    $("resumeBox").classList.toggle("hide", !(last && db && mode === null));
    if (last) $("resumeBtn").textContent = "Zurück zu Tisch " + last;
  }

  // ---------- Netzwerk ----------
  function stopAll() {
    [unsubState, unsubActs].forEach(u => { try { u && u(); } catch (e) { } });
    unsubState = unsubActs = null;
    [hostLoop, leaseLoop, watchLoop].forEach(t => t && clearInterval(t));
    hostLoop = leaseLoop = watchLoop = null;
    isHost = false; processed.clear();
  }

  const leaseRef = () => db.doc("tables/" + code + "/meta/host");
  async function lease() {
    try { const r = await leaseRef().acquire({ holder: CID, ttlMs: 45000 }); return !!r.acquired; }
    catch (e) { return false; }
  }

  function startHostLoop() {
    hostLoop = setInterval(() => {
      if (!S || !isHost) return;
      if (SP.tick(S, Date.now())) commit();
    }, 350);
    if (mode === "online") leaseLoop = setInterval(async () => {
      if (!isHost) return;
      await lease();
    }, 15000);
  }

  async function tryHost(force) {
    if (isHost || mode !== "online") return;
    if (!(await lease())) return;
    const snap = await db.doc("tables/" + code).get();
    if (!snap.exists) return;
    S = JSON.parse(JSON.stringify(snap.data()));
    if (!force && S.host !== CID) SP.log(S, "Dieses Gerät übernimmt die Spielleitung.");
    S.host = CID;
    isHost = true;
    if (watchLoop) { clearInterval(watchLoop); watchLoop = null; }
    startHostLoop();
    subscribeActs();
    commit();
  }

  // Nicht-Spielleiter prüfen, ob der Spielleiter noch da ist
  function startWatch() {
    if (watchLoop) clearInterval(watchLoop);
    watchLoop = setInterval(() => {
      if (isHost || !S || S.status === "finished") return;
      if (!SP.findP(S, CID)) return;
      if (Date.now() - lastSeenAt > 40000) tryHost(false);
    }, 8000);
  }

  function subscribeState() {
    if (unsubState) unsubState();
    let gotLive = false;
    const slow = setTimeout(() => { if (!gotLive) netNote("Verbindung langsam, Daten evtl. nicht aktuell."); }, 10000);
    unsubState = db.doc("tables/" + code).onSnapshot(snap => {
      if (!snap.metadata.fromCache) { gotLive = true; clearTimeout(slow); netNote(""); }
      if (!snap.exists) return;
      const d = snap.data();
      if (d.rev !== lastSeenRev) { lastSeenRev = d.rev; lastSeenAt = Date.now(); }
      if (isHost) {
        if (d.host !== CID && d.updatedAt > (S.updatedAt || 0)) {
          // Ein anderes Gerät hat übernommen
          isHost = false;
          [hostLoop, leaseLoop].forEach(t => t && clearInterval(t)); hostLoop = leaseLoop = null;
          if (unsubActs) { unsubActs(); unsubActs = null; }
          S = JSON.parse(JSON.stringify(d));
          startWatch();
          render();
        }
        return;
      }
      S = JSON.parse(JSON.stringify(d));
      render();
    }, err => { clearTimeout(slow); netNote("Verbindung unterbrochen (" + (err && err.code) + "). Seite neu öffnen."); });
  }

  function subscribeActs() {
    if (unsubActs) unsubActs();
    unsubActs = db.collection("tables/" + code + "/acts").onSnapshot(snap => {
      const fresh = snap.docs.filter(d => !processed.has(d.id)).map(d => ({ id: d.id, a: d.data() }))
        .sort((x, y) => (x.a.ts || 0) - (y.a.ts || 0));
      fresh.forEach(({ id, a }) => {
        processed.add(id);
        applyAct(a);
        db.doc("tables/" + code + "/acts/" + id).delete().catch(() => { });
      });
    }, () => netNote("Aktionen anderer Geräte kommen nicht an. Seite neu öffnen."));
  }

  function netNote(t) {
    $("gNet").textContent = t;
    $("gNet").classList.toggle("hide", !t);
  }

  // Aktion senden: Spielleiter wendet direkt an, andere schreiben in die Datenbank
  function send(kind, data) {
    const a = Object.assign({ kind, by: CID, ts: Date.now() }, data || {});
    if (isHost) { applyAct(a); return; }
    db.collection("tables/" + code + "/acts").add(a).catch(e => {
      netNote(e && e.code === "permission" ? "Die Datenbank lehnt Aktionen ab. Regeln prüfen." : "Aktion nicht gesendet, bitte erneut versuchen.");
    });
  }

  function applyAct(a) {
    if (!S || !a || typeof a.by !== "string") return;
    const now = Date.now();
    let ok = false;
    if (a.kind === "join") ok = SP.addPlayer(S, { id: a.by, name: String(a.name || "Spieler") });
    else if (a.kind === "leave") { SP.removePlayer(S, a.by); ok = true; }
    else if (a.kind === "guess" && a.hand === S.handNo) ok = SP.submitGuess(S, a.by, a.value);
    else if (a.kind === "act" && a.hand === S.handNo) ok = SP.act(S, a.by, { type: a.type, to: a.to }, now);
    else if (a.kind === "next" && a.hand === S.handNo && SP.findP(S, a.by)) ok = SP.nextHand(S, now);
    if (ok) commit();
  }

  function commit() {
    if (!S) return;
    S.rev = (S.rev || 0) + 1;
    S.updatedAt = Date.now();
    render();
    if (mode === "online" && isHost) save();
    if (mode === "local") store.set("sp_local", JSON.stringify(S));
  }

  async function save() {
    if (saving) { saveAgain = true; return; }
    saving = true;
    try {
      await db.doc("tables/" + code).set(JSON.parse(JSON.stringify(S)));
      if (lastSaveErr) { lastSaveErr = ""; netNote(""); }
    } catch (e) {
      lastSaveErr = (e && e.code) || "Fehler";
      netNote(lastSaveErr === "permission" ? "Speichern abgelehnt. Regeln der Datenbank prüfen." : "Speichern fehlgeschlagen, neuer Versuch …");
      if (lastSaveErr !== "permission") saveAgain = true;
      await new Promise(r => setTimeout(r, 1500));
    }
    saving = false;
    if (saveAgain) { saveAgain = false; save(); }
  }

  // ---------- Lobby ----------
  $("addBotBtn").onclick = () => { if (isHost && S.status === "lobby") { SP.addBot(S, $("addLvl").value); commit(); } };
  $("startBtn").onclick = () => { if (isHost && SP.startGame(S, Date.now())) commit(); };
  $("lobLeave").onclick = $("leaveBtn").onclick = () => leave();

  function leave() {
    if (mode === "online" && S) {
      if (isHost) {
        SP.removePlayer(S, CID);
        const humans = S.players.filter(p => !p.bot && !p.left);
        if (S.status === "lobby" && humans.length === 0) S.status = "finished";
        commit();
      } else send("leave");
    }
    if (mode === "local") store.del("sp_local");
    store.del("sp_last");
    setTimeout(() => { stopAll(); mode = null; S = null; code = null; render(); }, mode === "online" ? 600 : 0);
  }

  $("lobSettings").addEventListener("change", e => {
    if (e.target.id !== "lobShow" || !isHost || !S || S.status !== "lobby") return;
    S.settings.showGuesses = e.target.value === "1";
    commit();
  });
  $("lobPlayers").addEventListener("change", e => {
    const id = e.target.dataset.lvl;
    if (!id || !isHost) return;
    const p = SP.findP(S, id);
    if (p && p.bot) { p.bot = e.target.value; commit(); }
  });
  $("lobPlayers").addEventListener("click", e => {
    const id = e.target.dataset.kick;
    if (!id || !isHost) return;
    SP.removePlayer(S, id);
    commit();
  });

  function renderLobby() {
    $("lobCode").textContent = mode === "local" ? "Offline" : S.code;
    $("lobHelp").classList.toggle("hide", mode === "local");
    $("lobPlayers").innerHTML = S.players.map(p => {
      const me = p.id === CID;
      const lvl = p.bot ? (isHost
        ? `<select data-lvl="${esc(p.id)}" aria-label="Stärke">${SP.LEVELS.map(l => `<option value="${l}"${l === p.bot ? " selected" : ""}>${SP.LEVEL_NAME[l]}</option>`).join("")}</select>`
        : `<span class="tag lv">${esc(SP.LEVEL_NAME[p.bot])}</span>`) : "";
      const kick = isHost && !me ? `<button class="gho" data-kick="${esc(p.id)}">Entfernen</button>` : "";
      return `<li><span class="nm">${esc(p.name)}${me ? " (du)" : ""}${p.id === S.host ? " · Spielleitung" : ""}</span>${lvl}${kick}</li>`;
    }).join("");
    $("lobHostCtl").classList.toggle("hide", !isHost);
    $("startBtn").classList.toggle("hide", !isHost);
    $("startBtn").disabled = S.players.length < 2;
    $("lobWait").textContent = isHost
      ? (S.players.length < 2 ? "Mindestens zwei Spieler oder Bots nötig." : S.players.length + " von " + SP.MAX_PLAYERS + " Plätzen belegt.")
      : (SP.findP(S, CID) ? "Warte, bis die Spielleitung das Spiel startet." : "Du wirst hinzugefügt …");
    const st = S.settings;
    const showTxt = st.showGuesses ? "Immer alle zeigen" : "Nur beim Showdown";
    const showCtl = isHost
      ? `<label style="grid-column:1/-1">Tipps nach jeder Hand<select id="lobShow"><option value="0"${st.showGuesses ? "" : " selected"}>Nur beim Showdown zeigen (wie beim Poker)</option><option value="1"${st.showGuesses ? " selected" : ""}>Immer alle Tipps zeigen, auch von Ausgestiegenen</option></select></label>`
      : `<div class="small" style="grid-column:1/-1"><span class="mut">Tipps nach jeder Hand</span><br><b>${showTxt}</b></div>`;
    $("lobSettings").innerHTML = showCtl + [["Startkapital", st.stack], ["Blinds", st.sb + "/" + st.bb], ["Blinds steigen", st.blindUp ? "alle " + st.blindUp + " Hände" : "nie"], ["Bedenkzeit", st.timer ? st.timer + " s" : "unbegrenzt"]]
      .map(([k, v]) => `<div class="small"><span class="mut">${k}</span><br><b>${esc(v)}</b></div>`).join("");
  }

  // ---------- Spiel ----------
  $("guessBtn").onclick = () => {
    const h = S.hand; if (!h) return;
    let v = Number(String($("guessIn").value).replace(",", "."));
    if (!isFinite(v) || $("guessIn").value === "") { $("guessIn").focus(); return; }
    if (SP.qType(SP.Q(h.qi)) === "y" && $("bcIn").checked) v = -Math.abs(v);
    send("guess", { hand: S.handNo, value: v });
  };
  $("guessIn").addEventListener("keydown", e => { if (e.key === "Enter") $("guessBtn").click(); });
  $("foldBtn").onclick = () => sendAct("fold");
  $("callBtn").onclick = () => sendAct("call");
  $("raiseBtn").onclick = () => {
    const L = myLegal(); if (!L) return;
    const to = Number($("raiseIn").value);
    sendAct(to >= L.maxTo ? "allin" : "raise", to);
  };
  $("raiseRange").addEventListener("input", () => { $("raiseIn").value = $("raiseRange").value; raiseTouchedKey = turnKey(); updateRaiseLabel(); });
  $("raiseIn").addEventListener("input", () => { $("raiseRange").value = $("raiseIn").value; raiseTouchedKey = turnKey(); updateRaiseLabel(); });
  document.querySelector(".quick").addEventListener("click", e => {
    const q = e.target.dataset.q, L = myLegal();
    if (!q || !L) return;
    const potAfter = L.pot + L.toCall;
    let to = q === "min" ? L.minTo : q === "all" ? L.maxTo : L.curBet + Math.round(potAfter * (q === "half" ? 0.5 : 1));
    to = Math.max(L.minTo, Math.min(L.maxTo, to));
    $("raiseIn").value = to; $("raiseRange").value = to; raiseTouchedKey = turnKey(); updateRaiseLabel();
  });
  const nextClick = () => { if (S && S.hand && S.hand.phase === "done") send("next", { hand: S.handNo }); };
  $("nextBtn").onclick = nextClick;

  function sendAct(type, to) { send("act", { hand: S.handNo, type, to: to || 0 }); }
  function myLegal() { return S && S.hand ? SP.legal(S, CID) : null; }
  function turnKey() { return S && S.hand ? S.handNo + ":" + S.hand.phase + ":" + S.hand.curBet : ""; }
  function updateRaiseLabel() {
    const L = myLegal(); if (!L) return;
    const to = Number($("raiseIn").value);
    $("raiseBtn").textContent = to >= L.maxTo ? "All-in (" + L.maxTo + ")" : (L.curBet === 0 ? "Setzen " : "Erhöhen auf ") + to;
  }

  function seatPos(i, n, meIdx) {
    const a = Math.PI / 2 + (i - meIdx) * 2 * Math.PI / n;
    return { x: 50 + 50 * Math.cos(a), y: 50 + 50 * Math.sin(a), bx: 50 + 38 * Math.cos(a), by: 50 + 33 * Math.sin(a) };
  }

  function renderGame() {
    const h = S.hand, me = SP.findP(S, CID);
    $("gCode").textContent = mode === "local" ? "Offline" : "Tisch " + S.code;
    $("gBlinds").textContent = S.blinds ? "Blinds " + S.blinds.sb + "/" + S.blinds.bb : "";
    $("gHand").textContent = "Hand " + S.handNo;
    const canNext = !!(h && h.phase === "done" && S.status === "playing" && me && !me.left);
    $("nextBtn").classList.toggle("hide", !canNext);
    const ps = S.players;
    const meIdx = Math.max(0, ps.findIndex(p => p.id === CID));
    const res = h && h.results;
    const winners = new Set(res ? res.pots.flatMap(p => p.winners) : []);
    const t = h ? SP.qType(SP.Q(h.qi)) : "n";
    const now = Date.now();

    let seats = "", chips = "";
    ps.forEach((p, i) => {
      const pos = seatPos(i, ps.length, meIdx);
      const cls = ["seat"];
      if (p.id === CID) cls.push("me");
      if (h && h.toAct === p.id) cls.push("turn");
      if (p.folded) cls.push("fold");
      if (p.out || !p.inHand) cls.push("outp");
      if (winners.has(p.id) && h.phase === "done") cls.push("win");
      const tags = [];
      if (h && h.dealer === p.id) tags.push('<span class="tag d">D</span>');
      if (h && h.sb === p.id) tags.push('<span class="tag b">SB</span>');
      if (h && h.bb === p.id) tags.push('<span class="tag b">BB</span>');
      if (p.bot) tags.push(`<span class="tag lv">${esc(SP.LEVEL_NAME[p.bot])}</span>`);
      if (p.allin) tags.push('<span class="tag" style="background:var(--red)">All-in</span>');
      let status = p.out ? "ausgeschieden" : !p.inHand ? "wartet auf nächste Hand" : p.lastAct;
      if (h && h.phase === "guess" && p.inHand && !p.folded) status = p.guess === null ? "überlegt …" : "Tipp abgegeben";
      let gs = "";
      if (h && p.guess !== null && SP.guessVisible(S, p, CID)) {
        const d = h.answer !== null ? " · Δ " + SP.fmtNum(Math.round(Math.abs(p.guess - h.answer) * 1000) / 1000, t) : "";
        gs = `<div class="gs">${esc(SP.fmtAnswer(h.qi, p.guess) + d)}</div>`;
      }
      if (winners.has(p.id) && h.phase === "done" && p.won) status = "gewinnt " + p.won;
      let bar = "";
      if (h && h.toAct === p.id && h.deadline && S.settings.timer) {
        const left = Math.max(0, Math.min(1, (h.deadline - now) / (S.settings.timer * 1000)));
        bar = `<div class="bar"><i data-dl="${h.deadline}" style="width:${left * 100}%"></i></div>`;
      }
      seats += `<div class="${cls.join(" ")}" style="left:${pos.x}%;top:${pos.y}%">
        <div class="tags">${tags.join("")}</div>
        <div class="n">${esc(p.name)}${p.id === CID ? " (du)" : ""}</div>
        <div class="st">${p.stack}</div>
        <div class="la">${esc(status)}</div>${gs}
        ${p.bet > 0 ? `<div class="bt">Einsatz ${p.bet}</div>` : ""}${bar}</div>`;
      if (p.bet > 0 && h && h.phase !== "done") chips += `<div class="betchip" style="left:${pos.bx}%;top:${pos.by}%">${p.bet}</div>`;
    });
    $("seats").innerHTML = seats + chips;

    // Mitte
    let center = "";
    if (S.status === "finished") {
      const w = SP.findP(S, S.winner);
      center = `<div class="final"><h2>${esc(w ? w.name : "Ende")}</h2><p>${w ? "gewinnt das Spiel mit " + w.stack + " Chips." : ""}</p>${isHost ? '<button class="pri" id="againBtn">Neues Spiel, gleiche Runde</button>' : ""}</div>`;
    } else if (h) {
      const q = SP.Q(h.qi);
      const rc = (on, label, txt, extra) => `<div class="rc ${on ? "on" : "off"} ${extra || ""}"><span>${label}</span>${on ? esc(txt) : "?"}</div>`;
      center = `<div class="qcard">${esc(q[0])}${q[2] && t === "n" ? `<small>Antwort in ${esc(q[2])}</small>` : t === "y" ? "<small>Antwort als Jahreszahl</small>" : "<small>Antwort in Prozent</small>"}</div>
        <div class="reveal">
          ${rc(h.revealed >= 1, "Hinweis 1", SP.hintText(h.qi, h.hint1))}
          ${rc(h.revealed >= 2, "Hinweis 2", SP.hintText(h.qi, h.hint2))}
          ${rc(h.revealed >= 3, "Antwort", SP.fmtAnswer(h.qi, q[1]), "ans")}
        </div>
        <div class="potline">Pot <b>${SP.pot(S)}</b></div>`;
      if (res) {
        center += `<div class="res">${res.pots.map((pt, i) => {
          const names = pt.winners.map(id => (SP.findP(S, id) || {}).name || "?").join(" und ");
          return esc(pt.single ? names + " bekommt " + pt.amount + " zurück" : names + " gewinnt " + (res.pots.length > 1 ? (i ? "Side Pot " : "Hauptpot ") : "") + pt.amount);
        }).join("<br>")}</div>`;
      } else if (h.phase === "guess") center += `<div class="res">Alle geben ihren Tipp ab …</div>`;
      if (canNext) center += `<div><button class="pri" id="nextBtn2">Nächste Hand starten</button></div>`;
    }
    $("center").innerHTML = center;
    if ($("nextBtn2")) $("nextBtn2").onclick = nextClick;
    const again = $("againBtn");
    if (again) again.onclick = () => {
      S.status = "lobby"; S.hand = null; S.winner = null;
      S.players = S.players.filter(p => !p.left);
      S.players.forEach(p => { p.out = false; p.stack = 0; p.inHand = false; p.lastAct = ""; });
      commit();
    };

    // Eigenes Feld
    const L = myLegal();
    let stat = "";
    if (me) {
      stat = `<span>Chips <b>${me.stack}</b></span>`;
      if (h && me.guess !== null) stat += `<span>Dein Tipp <b>${esc(SP.fmtAnswer(h.qi, me.guess))}</b></span>`;
      if (h && me.guess !== null && h.answer !== null) stat += `<span>Abstand <b>${esc(SP.fmtNum(Math.round(Math.abs(me.guess - h.answer) * 1000) / 1000, t))}</b></span>`;
      if (L && L.toCall > 0) stat += `<span>Zu zahlen <b>${L.toCall}</b></span>`;
    }
    $("myStat").innerHTML = stat;

    const guessing = !!(h && h.phase === "guess" && me && me.inHand && !me.folded && me.guess === null);
    if (guessing && $("guessBox").classList.contains("hide")) {
      $("guessIn").value = "";
      $("bcIn").checked = false;
    }
    $("guessBox").classList.toggle("hide", !guessing);
    if (guessing) {
      const q = SP.Q(h.qi);
      $("guessLbl").textContent = "Dein Tipp" + (t === "y" ? " (Jahr)" : t === "p" ? " (Prozent)" : q[2] ? " (in " + q[2] + ")" : "");
      $("bcWrap").classList.toggle("hide", t !== "y");
    }

    $("actBox").classList.toggle("hide", !L);
    if (L) {
      $("callBtn").textContent = L.canCheck ? "Check" : (L.toCall >= me.stack ? "All-in mitgehen (" + L.toCall + ")" : "Mitgehen (" + L.toCall + ")");
      $("foldBtn").textContent = "Fold";
      $("raiseBox").classList.toggle("hide", !L.mayRaise);
      $("raiseBtn").classList.toggle("hide", !L.mayRaise);
      if (L.mayRaise) {
        const r = $("raiseRange");
        r.min = L.minTo; r.max = L.maxTo; r.step = 1;
        $("raiseIn").min = L.minTo; $("raiseIn").max = L.maxTo;
        if (raiseTouchedKey !== turnKey()) { r.value = L.minTo; $("raiseIn").value = L.minTo; }
        updateRaiseLabel();
      }
    }

    let wait = "";
    if (!me) wait = "Du schaust zu. Du wirst zur nächsten Hand hinzugefügt.";
    else if (me.out) wait = "Du bist ausgeschieden.";
    else if (!me.inHand) wait = "Du steigst mit der nächsten Hand ein.";
    else if (h && h.phase === "guess" && me.guess !== null) wait = "Warte auf die Tipps der anderen …";
    else if (h && h.toAct && h.toAct !== CID && !L) {
      const p = SP.findP(S, h.toAct);
      wait = p ? p.name + " ist am Zug." : "";
    } else if (h && h.phase === "done") wait = "Die Hand ist vorbei. Die nächste Hand startet, sobald jemand auf „Nächste Hand starten“ drückt.";
    if (L && h.deadline) wait = `<span class="timer" data-left="${h.deadline}"></span>`;
    $("waitBox").innerHTML = wait.startsWith("<span") ? wait : esc(wait);

    $("showNote").textContent = S.settings.showGuesses
      ? "Nach jeder Hand werden die Tipps aller Spieler aufgedeckt, auch von denen, die ausgestiegen sind."
      : "Die Tipps der anderen siehst du erst beim Showdown. Ausgestiegene Spieler zeigen ihren Tipp nicht.";
    const logEl = $("log");
    const atBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 30;
    logEl.innerHTML = S.log.map(l => `<div>${esc(l)}</div>`).join("");
    if (atBottom) logEl.scrollTop = logEl.scrollHeight;
    updateTimers();
  }

  function updateTimers() {
    const now = Date.now();
    document.querySelectorAll("[data-dl]").forEach(el => {
      const left = Math.max(0, Math.min(1, (Number(el.dataset.dl) - now) / ((S && S.settings.timer || 1) * 1000)));
      el.style.width = left * 100 + "%";
    });
    document.querySelectorAll("[data-left]").forEach(el => {
      el.textContent = "Du bist dran · noch " + Math.max(0, Math.ceil((Number(el.dataset.left) - now) / 1000)) + " s";
    });
  }
  setInterval(updateTimers, 500);

  // ---------- Ansicht wählen ----------
  function render() {
    const view = !S ? "home" : S.status === "lobby" ? "lobby" : "game";
    ["home", "lobby", "game"].forEach(v => $(v).classList.toggle("hide", v !== view));
    if (view === "home") showResume();
    if (view === "lobby") renderLobby();
    if (view === "game") renderGame();
  }

  // Offline-Spiel nach Neuladen fortsetzen
  function restoreLocal(saved) {
    if (!saved || !saved.players || !SP.findP(saved, CID)) return false;
    stopAll(); mode = "local"; isHost = true; code = "OFFLINE"; S = saved;
    startHostLoop(); render();
    return true;
  }

  const boot = () => {
    const raw = store.get("sp_local");
    if (raw) { try { const s = JSON.parse(raw); if (s.status !== "finished") restoreLocal(s); } catch (e) { } }
    render();
  };
  boot();

  // Datenbank verbinden (Adresse steht in config.js)
  (() => {
    const url = String(self.SP_DB_URL || "").trim();
    const setState = t => { $("dbState").textContent = t; };
    if (!url || url.indexOf("HIER") >= 0) {
      setState("Noch keine Datenbank eingetragen (Datei config.js). Online-Tische gehen erst danach, das Offline-Spiel schon.");
    } else {
      try { db = self.FBDB ? self.FBDB.connect(url) : null; } catch (e) { db = null; }
      if (!db) setState("Die Datenbank-Adresse in config.js ist ungültig. Online-Tische gehen nicht, das Offline-Spiel schon.");
      else {
        setState("Verbinde mit der Datenbank …");
        let ever = false;
        const slow = setTimeout(() => { if (!ever) setState("Die Datenbank antwortet nicht. Internet und Adresse in config.js prüfen."); }, 10000);
        db.onConnected(on => {
          if (on) { ever = true; clearTimeout(slow); setState("Online-Spiel bereit. Teile einfach den Link zu dieser Seite und den Tisch-Code."); }
          else if (ever) setState("Verbindung zur Datenbank unterbrochen, wird neu aufgebaut …");
        });
      }
    }
    $("createBtn").disabled = !db;
    $("joinBtn").disabled = !db;
    render();
  })();
}
