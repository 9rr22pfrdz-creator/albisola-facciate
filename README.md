# Facciate di Albisola

Web app leggera (iPhone Safari / Home Screen) per raccogliere una foto di riferimento per ogni facciata di Albisola Superiore.
Test personale, non commerciale.

- Mappa: © contributori OpenStreetMap (ODbL). Satellite opzionale: Esri World Imagery.
- Le facciate sono precalcolate da OSM (`tools/build_facade.py` → `data/zone-<id>.geojson`): solo geometrie, nessuna foto.
- Le foto stanno in un repository **privato** separato, scritte dal browser con un token fine-grained salvato solo in `localStorage`.
- Aggiungere una zona: scaricare l'OSM della nuova area, `python build_facades.py <lon0,lat0,lon1,lat1> <id> "<nome>" <numero_iniziale>`, copiare i due GeoJSON in `data/` e aggiungere la zona a `data/zones.json` (e al precache di `sw.js`).
