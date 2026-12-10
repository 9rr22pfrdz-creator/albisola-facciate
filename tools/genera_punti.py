#!/usr/bin/env python3
"""Genera / rigenera i punti di scatto delle strade richieste da Gabriele.

Legge  data/strade-richieste.json  dal repo privato (via `gh api`), prende la geometria da data/strade.json
(repo pubblico, accanto a questo script in ../data/strade.json) e scrive data/punti/<idStrada>.json.

Esempi (dalla cartella tools/):
  python3 genera_punti.py --stato                  # riepilogo richieste + avanzamento foto (nessuna scrittura)
  python3 genera_punti.py                          # genera in ./punti-out i file mancanti (da rivedere)
  python3 genera_punti.py --push                   # come sopra e li carica nel repo privato (solo quelli mancanti)
  python3 genera_punti.py --rigenera --solo via-aurelia --passo 15 --push
        # rigenera una strada con passo diverso: gli id dei punti vicini (<=8 m) a quelli vecchi restano uguali;
        # i punti vecchi con foto che non trovano corrispondenza restano come "orfano": true (le foto non si perdono)

Formato data/punti/<id>.json:
  {"v":1,"street":id,"name":..,"step":20,"generated":"script|app","updated":iso,
   "points":[{"id":"<id>-<n>","n":n,"c":[lon,lat],"h":gradi,"s":indice_linea}]}
Puoi anche modificare il file a mano (spostare/aggiungere/togliere punti): l'app lo legge così com'è.
"""
import argparse, base64, json, math, os, re, subprocess, sys, datetime, urllib.request

REPO = '9rr22pfrdz-creator/albisola-facciate-foto'
KX, KY = 79630.2, 110574.0      # metri per grado a lat 44.33 (identico all'app)
HERE = os.path.dirname(os.path.abspath(__file__))

def gh(args, inp=None):
    r = subprocess.run(['gh', 'api'] + args, capture_output=True, text=True, input=inp)
    return r.returncode, r.stdout, r.stderr

def get_json(path):
    rc, out, err = gh([f'repos/{REPO}/contents/{path}'])
    if rc: return None, None
    j = json.loads(out)
    return json.loads(base64.b64decode(j['content']).decode()), j['sha']

def put_json(path, obj, sha, msg):
    body = {'message': msg, 'content': base64.b64encode(json.dumps(obj, ensure_ascii=False, indent=1).encode()).decode(), 'branch': 'main'}
    if sha: body['sha'] = sha
    rc, out, err = gh(['-X', 'PUT', f'repos/{REPO}/contents/{path}', '--input', '-'], inp=json.dumps(body))
    if rc: raise SystemExit(f'Errore PUT {path}: {err}')

def load_strade(path=None):
    p = path or os.path.join(HERE, '..', 'data', 'strade.json')
    if os.path.exists(p): return json.load(open(p))
    url = 'https://9rr22pfrdz-creator.github.io/albisola-facciate/data/strade.json'
    return json.load(urllib.request.urlopen(url))

def gen_points(street, step=20.0):
    pts, n = [], 0
    for li, line in enumerate(street['lines']):
        xy = [(lo * KX, la * KY) for lo, la in line]
        cum = [0.0]
        for a, b in zip(xy, xy[1:]): cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
        L = cum[-1]
        if L < 8: continue
        k = max(1, int(math.floor(L / step + 0.5)))
        def at(s):
            s = max(0, min(L, s)); i = 1
            while i < len(cum) - 1 and cum[i] < s: i += 1
            seg = cum[i] - cum[i - 1] or 1e-9; t = (s - cum[i - 1]) / seg
            return (xy[i - 1][0] + (xy[i][0] - xy[i - 1][0]) * t, xy[i - 1][1] + (xy[i][1] - xy[i - 1][1]) * t)
        for i in range(k):
            s = (i + 0.5) * L / k
            p = at(s); a = at(s - 3); b = at(s + 3)
            h = (math.degrees(math.atan2(b[0] - a[0], b[1] - a[1])) + 360) % 360
            n += 1
            pts.append({'id': f"{street['id']}-{n}", 'n': n, 'c': [round(p[0] / KX, 6), round(p[1] / KY, 6)], 'h': int(math.floor(h + 0.5)) % 360, 's': li})
    return pts

def dist(a, b): return math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY)

def regen_keep_ids(street, old, step, photo_ids):
    new = gen_points(street, step)
    used = set(); keep = []
    maxn = max([p['n'] for p in old] + [0])
    for p in new:
        best = None
        for o in old:
            if o['id'] in used or o.get('orfano'): continue
            d = dist(p['c'], o['c'])
            if d <= 8 and (best is None or d < best[0]): best = (d, o)
        if best:
            used.add(best[1]['id']); p['id'] = best[1]['id']; p['n'] = best[1]['n']
        else:
            maxn += 1; p['n'] = maxn; p['id'] = f"{street['id']}-{maxn}"
    for o in old:
        if o['id'] not in used and o['id'] in photo_ids:
            o = dict(o); o['orfano'] = True; new.append(o)
    new.sort(key=lambda p: (p.get('orfano', False), p['s'], p['n']))
    return new

def tree():
    rc, out, err = gh([f'repos/{REPO}/git/trees/main?recursive=1', '--jq', '.tree[]|select(.type=="blob")|.path'])
    return out.split() if rc == 0 else []

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--passo', type=float, default=20.0)
    ap.add_argument('--solo', help='id strada (es. corso-filippo-ferrari)')
    ap.add_argument('--rigenera', action='store_true')
    ap.add_argument('--push', action='store_true', help='carica nel repo privato')
    ap.add_argument('--out', default='punti-out')
    ap.add_argument('--stato', action='store_true')
    ap.add_argument('--strade', help='percorso locale di strade.json')
    ap.add_argument('--richieste', help='file locale al posto di quello nel repo')
    a = ap.parse_args()
    S = {s['id']: s for s in load_strade(a.strade)['streets']}
    if a.richieste: req, _ = json.load(open(a.richieste)), None
    else: req, _ = get_json('data/strade-richieste.json')
    if not req or not req.get('streets'):
        print('Nessuna strada richiesta (data/strade-richieste.json vuoto o assente).'); return
    paths = tree()
    photos = {}
    for p in paths:
        m = re.match(r'foto/([^/]+)/(.+)$', p)
        if m: photos.setdefault(m.group(1), []).append(m.group(2))
    print(f"{len(req['streets'])} strade richieste:")
    for r in req['streets']:
        sid = r['id']
        if a.solo and a.solo != sid: continue
        st = S.get(sid)
        if not st: print(f'  ! {sid}: non trovata in strade.json'); continue
        ppath = f'data/punti/{sid}.json'
        cur, sha = get_json(ppath)
        ids = [p['id'] for p in (cur or {}).get('points', [])]
        pids = {i for i in ids if i in photos}
        full = sum(1 for i in ids if any('-avanti-' in f for f in photos.get(i, [])) and any('-indietro-' in f for f in photos.get(i, [])))
        line = f"  - {r['name']} [{sid}] {st['len']} m, richiesta {r.get('requested','?')[:10]}: "
        line += (f"{len(ids)} punti, {full} completi, {len(pids)} con foto" if cur else 'punti NON ancora generati')
        print(line)
        if a.stato: continue
        if cur and not a.rigenera: continue
        if cur and a.rigenera: pts = regen_keep_ids(st, cur['points'], a.passo, pids)
        else: pts = gen_points(st, a.passo)
        doc = {'v': 1, 'street': sid, 'name': st['name'], 'step': a.passo, 'generated': 'script',
               'updated': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'points': pts}
        os.makedirs(a.out, exist_ok=True)
        fn = os.path.join(a.out, sid + '.json'); json.dump(doc, open(fn, 'w'), ensure_ascii=False, indent=1)
        print(f"      -> {len(pts)} punti scritti in {fn}" + (' (rigenerata)' if cur else ''))
        if a.push:
            put_json(ppath, doc, sha, f'Punti {sid} ({"rigenera" if cur else "genera"})'); print('      -> caricato nel repo privato')

if __name__ == '__main__': main()
