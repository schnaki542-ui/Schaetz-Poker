# Schätz-Poker ohne Claude veröffentlichen

Diese Anleitung macht aus den Spieldateien eine eigene Webseite, die jeder ohne Konto öffnen kann. Du brauchst etwa 20 Minuten, ein iPad (oder iPhone) mit Safari und zwei kostenlose Konten: **Google** (für die Datenbank „Firebase“) und **GitHub** (für die Webseite). Eine Kreditkarte brauchst du nicht.

Die alte Version in Claude bleibt unverändert.

**Tipp für iPad und iPhone:** Manche Seiten zeigen auf kleinen Bildschirmen nicht alle Knöpfe. Halte das iPad am besten quer, dann ist links die Seitenleiste zu sehen. Wenn ein Knopf fehlt, tippe in Safari links in der Adressleiste auf **„aA“** und dann auf **„Desktop-Website anfordern“**.

---

## Teil 1: Datenbank anlegen (Firebase)

Die Datenbank sorgt dafür, dass mehrere Handys am selben Tisch spielen können.

1. Öffne **console.firebase.google.com** und melde dich mit deinem Google-Konto an. Wenn du keins hast, lege dort eins an.
2. Tippe auf **„Projekt erstellen“** (englisch „Create a project“).
3. Gib als Namen **schaetz-poker** ein. Bestätige die Bedingungen und tippe auf **„Weiter“**.
4. Wenn nach **Google Analytics** gefragt wird: ausschalten. Dann **„Projekt erstellen“** und warten, bis es fertig ist. Tippe auf **„Weiter“**.
5. Öffne die **Realtime Database**. Am einfachsten geht das über diesen Direktlink:
   **console.firebase.google.com/project/_/database**
   Falls gefragt wird, wähle dein Projekt **schaetz-poker** aus.
   Andere Wege, falls der Link nicht klappt:
   - Links in der Seitenleiste die Gruppe **„Databases & Storage“** (bzw. „Datenbanken und Speicher“, in älteren Ansichten „Build“ / „Erstellen“) aufklappen und **„Realtime Database“** antippen. Ist keine Seitenleiste zu sehen, oben links auf das Symbol mit den drei Strichen tippen.
   - Oder oben in das **Suchfeld** der Firebase-Seite „Realtime Database“ eingeben.
   Wichtig: **Realtime Database** wählen, nicht „Firestore“.
6. Tippe auf **„Datenbank erstellen“**.
7. Standort: **Belgien (europe-west1)**. Tippe auf **„Weiter“**.
8. Wähle **„Im gesperrten Modus starten“** und tippe auf **„Aktivieren“**.
9. Du siehst jetzt den Reiter **„Daten“**. Oben steht eine Adresse, die ungefähr so aussieht:
   `https://schaetz-poker-1a2b3-default-rtdb.europe-west1.firebasedatabase.app/`
   Tippe auf das kleine Kopier-Symbol daneben (oder halte den Finger darauf und wähle „Kopieren“). Füge sie in die **Notizen-App** ein. Du brauchst sie in Teil 3.

### Sicherheitsregeln setzen

10. Tippe oben auf den Reiter **„Regeln“**.
11. Lösche den gesamten Text im Feld (in das Feld tippen, „Alles auswählen“, löschen).
12. Kopiere den folgenden Text vollständig und füge ihn ein:

```
{
  "rules": {
    "state": {
      "$code": {
        ".read": true,
        ".write": "$code.matches(/^[A-Z]{4}$/)",
        ".validate": "newData.hasChildren(['j', 't']) && newData.child('j').isString() && newData.child('j').val().length < 300000 && newData.child('t').isNumber()"
      }
    },
    "acts": {
      "$code": {
        ".read": true,
        "$id": {
          ".write": "$code.matches(/^[A-Z]{4}$/)",
          ".validate": "newData.hasChildren(['j', 't']) && newData.child('j').isString() && newData.child('j').val().length < 2000 && newData.child('t').isNumber()"
        }
      }
    },
    "lease": {
      "$code": {
        ".read": true,
        ".write": "$code.matches(/^[A-Z]{4}$/)",
        ".validate": "newData.hasChildren(['holder', 'exp']) && newData.child('holder').isString() && newData.child('holder').val().length < 40 && newData.child('exp').isNumber()"
      }
    }
  }
}
```

13. Tippe auf **„Veröffentlichen“**. Wenn eine Warnung kommt, dass die Regeln öffentlichen Zugriff erlauben: Das ist gewollt, denn Spieler ohne Konto müssen mitspielen können. Die Regeln lassen nur Spieltische zu und nichts anderes.

---

## Teil 2: Dateien auf dem iPad entpacken

14. Lade die Datei **schaetz-poker-ohne-claude.zip** herunter (sie liegt im Projekt). Speichere sie in der **Dateien-App**, zum Beispiel unter „Auf meinem iPad“.
15. Öffne die Dateien-App und tippe einmal auf die ZIP-Datei. Es entsteht ein Ordner **schaetz-poker-ohne-claude** mit diesen Dateien:
    `index.html`, `app.js`, `engine.js`, `questions.js`, `fbdb.js`, `config.js`, `database.rules.json`, `ANLEITUNG.md`

---

## Teil 3: Webseite anlegen (GitHub Pages)

16. Öffne **github.com** und tippe auf **„Sign up“**. Lege ein kostenloses Konto an (E-Mail, Passwort, Benutzername). Merke dir den **Benutzernamen**, er wird Teil des Links.
17. Tippe oben rechts auf **„+“** und dann **„New repository“**.
18. Repository name: **schaetz-poker**. Wähle **„Public“** (öffentlich, sonst geht die kostenlose Webseite nicht). Tippe auf **„Create repository“**.
19. Auf der nächsten Seite tippe auf den Link **„uploading an existing file“**.
20. Tippe auf **„choose your files“**. Gehe in der Dateien-App in den Ordner aus Schritt 15. Tippe oben rechts auf **„Auswählen“**, markiere **alle Dateien** und tippe auf **„Öffnen“**.
21. Warte, bis alle Dateien in der Liste stehen. Tippe unten auf **„Commit changes“**.

### Datenbank-Adresse eintragen

22. Tippe in der Dateiliste auf **config.js** und dann auf das **Stift-Symbol** (Bearbeiten).
23. Ersetze `HIER-DIE-ADRESSE-EINFÜGEN` durch deine Adresse aus Schritt 9. Die Anführungszeichen bleiben stehen. Danach sieht die Zeile so aus:
    `self.SP_DB_URL = "https://schaetz-poker-1a2b3-default-rtdb.europe-west1.firebasedatabase.app/";`
24. Tippe auf **„Commit changes …“** und noch einmal auf **„Commit changes“**.

### Webseite einschalten

25. Tippe oben im Repository auf **„Settings“** (Einstellungen). Bei schmaler Ansicht steht es eventuell im Menü „…“.
26. Tippe links (oder im Menü) auf **„Pages“**.
27. Unter **„Build and deployment“**: Source **„Deploy from a branch“**, Branch **„main“**, Ordner **„/ (root)“**. Tippe auf **„Save“**.
28. Warte 1 bis 3 Minuten und lade die Seite neu. Oben erscheint: „Your site is live at …“. Der Link lautet:
    `https://DEIN-BENUTZERNAME.github.io/schaetz-poker/`

---

## Teil 4: Testen und teilen

29. Öffne den Link. Unten auf der Startseite muss stehen: **„Online-Spiel bereit.“**
    - Steht dort „Noch keine Datenbank eingetragen“: Schritt 22 bis 24 prüfen.
    - Steht dort „Die Datenbank antwortet nicht“: Adresse in config.js auf Tippfehler prüfen.
    - Kommt beim Erstellen eines Tisches „Zugriff verweigert“: Regeln aus Schritt 12 noch einmal einfügen und veröffentlichen.
30. Tippe auf **„Online-Tisch erstellen“**. Du bekommst einen Code aus vier Buchstaben.
31. Schicke deinen Freunden den Link und den Code, z. B. per WhatsApp. Sie öffnen den Link, geben ihren Namen ein, tippen auf **„Tisch beitreten“** und geben den Code ein. Ein Konto brauchen sie nicht.

---

## Gut zu wissen

- **Kosten:** Beides ist kostenlos. Firebase erlaubt im Gratis-Tarif 100 gleichzeitige Verbindungen und 1 GB Daten. Ein Spieltisch braucht nur wenige Kilobyte.
- **Alte Tische:** Beendete Tische bleiben in der Datenbank liegen. Das stört nicht. Wer aufräumen will: Firebase, Realtime Database, Reiter „Daten“, bei „state“, „acts“ und „lease“ auf das Papierkorb-Symbol tippen. Das löscht alle Tische, auch laufende.
- **Wer was sieht:** Der Code der Webseite ist öffentlich lesbar (das ist bei GitHub Pages so). Die Tipps der anderen sind wie in der Claude-Version nur in der Oberfläche verdeckt. Für ein Spiel unter Freunden reicht das.
- **Offline-Spiel** gegen Bots geht auch ohne Datenbank.
- **Später ändern:** Wenn du eine neue Version der Dateien bekommst, lade sie in Schritt 19 bis 21 genauso hoch („Add file“, „Upload files“). Die Datei **config.js** dann nicht mit hochladen, sonst musst du die Adresse neu eintragen.
