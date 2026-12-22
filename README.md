# Ešte jeden ťah

Jednoduchý kalendár na dohadovanie hier Civilization s kamarátmi. Bez registrácie: otvoríš odkaz, vyberieš svoje meno a označíš, kedy môžeš (áno / možno / nie).

- Statická stránka bez buildu: `index.html`, `style.css`, `app.js`, čistá logika v `logic.js`, kreslené hexy v `art.js`
- Dáta sú v Supabase. Tabuľky nie sú verejné, číta a zapisuje sa len cez funkcie, ktoré vyžadujú tajný kľúč skupiny z odkazu (`#k=…`)
- Testy: `npm test`
- Denný ping (`.github/workflows/ping.yml`) drží bezplatnú databázu hore
