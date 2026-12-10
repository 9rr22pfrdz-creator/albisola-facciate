# Strade di Albisola

Web app leggera (iPhone Safari / Home Screen / Mac) per raccogliere le foto di riferimento delle strade di Albisola Superiore e Albissola Marina.
Test personale, non commerciale.

- Si toccano le strade sulla mappa (linee blu = rete OSM selezionabile) per richiederle: l'app crea punti di scatto numerati ogni 20 m lungo l'asse della strada.
- Ogni punto ha due foto principali (avanti e indietro) più foto extra; si possono aggiungere punti liberi con titolo e nota.
- Dati e foto stanno in un repository **privato** separato, scritti dal browser con un token fine-grained salvato solo in `localStorage`.
- Mappa: © contributori OpenStreetMap (ODbL). Satellite opzionale: Esri World Imagery.
- `data/strade.json`: rete stradale (solo geometrie) da OSM, creata con `tools/build_strade.py`.
- `tools/genera_punti.py`: legge `data/strade-richieste.json` dal repo privato e (ri)genera `data/punti/<strada>.json`.
