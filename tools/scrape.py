#!/usr/bin/env python3
"""Warehouse Spotlight scraper.

Reads the public Warehouse Reference pages (the same pages anyone can open in a browser),
pulls the stat tables out of the server-rendered HTML, and writes one JSON file the overlay
loads: data/wh.json.

  python3 tools/scrape.py            # incremental: finished seasons' games come from the last file
  FULL=1 python3 tools/scrape.py     # refetch every game page

Polite by design: 4 requests at a time, and a finished season's game pages are only fetched
once (the nightly FULL run re-checks them in case a stat was corrected).
"""
import json, os, re, sys, time, html as H, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sheet
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser

BASE = 'https://blitzball-platform-lucasdaversas-projects.vercel.app'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'wh.json')
FULL = os.environ.get('FULL') == '1'
UA = 'Mozilla/5.0 (compatible; WarehouseSpotlight/1.0; Jomboy Media show graphics)'
ID = r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
NREQ = 0


def get(path, tries=3):
    global NREQ
    for i in range(tries):
        try:
            NREQ += 1
            req = urllib.request.Request(BASE + path, headers={'User-Agent': UA})
            return urllib.request.urlopen(req, timeout=45).read().decode('utf-8', 'replace')
        except Exception as e:
            if i == tries - 1:
                raise RuntimeError(f'{path}: {e}')
            time.sleep(2 + 3 * i)


# ── React server-component payload (for the lists the HTML doesn't spell out) ──
def flight(page):
    parts = re.findall(r'self\.__next_f\.push\(\[1,"(.*?)"\]\)</script>', page, re.S)
    return ''.join(json.loads('"' + p + '"') for p in parts)


def objs_with(s, key):
    """Every JSON object in the payload that contains `key`."""
    out, i, dec = [], 0, json.JSONDecoder()
    while True:
        i = s.find(key, i)
        if i < 0:
            return out
        d, j = 0, i
        while j > 0:
            j -= 1
            c = s[j]
            if c == '}':
                d += 1
            elif c == '{':
                if d == 0:
                    break
                d -= 1
        try:
            o, end = dec.raw_decode(s[j:])
            out.append(o)
            i = j + end
        except Exception:
            i += len(key)


# ── HTML tables, each tagged with the headings above it ──
class Tables(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tables, self.head, self.inh, self.htxt = [], [], None, ''
        self.t = self.cell = self.row = self.href = None
        self.main = False
        self.options = {}
        self.sel = None
        self.opt = None

    def handle_starttag(self, tag, a):
        a = dict(a)
        if tag == 'main':
            self.main = True
        if tag == 'select':
            self.sel = a.get('id')
            self.options.setdefault(self.sel, [])
        if tag == 'option' and self.sel:
            self.opt = [a.get('value', ''), '']
        if not self.main:
            return
        if tag in ('h1', 'h2', 'h3', 'h4'):
            self.inh, self.htxt = tag, ''
        if tag == 'a' and a.get('href') and self.cell is not None and self.href is None:
            self.href = a['href']
        if tag == 'table':
            self.t = {'cols': [], 'rows': []}
        if self.t is None:
            return
        if tag == 'tr':
            self.row = []
        if tag in ('td', 'th'):
            self.cell, self.href = '', None

    def handle_endtag(self, tag):
        if tag == 'select':
            self.sel = None
        if tag == 'option' and self.opt:
            self.options[self.sel].append((self.opt[0], H.unescape(self.opt[1]).strip()))
            self.opt = None
        if tag in ('h1', 'h2', 'h3', 'h4') and self.inh == tag:
            lvl = int(tag[1])
            self.head = [x for x in self.head if x[0] < lvl] + [(lvl, re.sub(r'\s+', ' ', self.htxt).strip())]
            self.inh = None
        if self.t is None:
            return
        if tag in ('td', 'th') and self.cell is not None:
            self.row.append((re.sub(r'\s+', ' ', self.cell).strip(), self.href, tag == 'th'))
            self.cell = None
        if tag == 'tr' and self.row is not None:
            if self.row and all(c[2] for c in self.row) and not self.t['rows']:
                self.t['cols'] = [clean_col(c[0]) for c in self.row]
            elif self.row:
                self.t['rows'].append([(c[0], c[1]) for c in self.row])
            self.row = None
        if tag == 'table':
            self.t['name'] = self.head[-1][1] if self.head else ''
            self.t['path'] = [x[1] for x in self.head]
            self.tables.append(self.t)
            self.t = None

    def handle_data(self, d):
        if self.inh:
            self.htxt += d
        if self.cell is not None:
            self.cell += d
        if self.opt is not None:
            self.opt[1] += d


def clean_col(c):
    return re.sub(r'\s*[↑↓▲▼]\s*$', '', c).strip()


def parse(page):
    p = Tables()
    p.feed(page)
    return p


def idof(href, kind):
    m = re.match(rf'/{kind}/({ID})', href or '')
    return m.group(1) if m else None


def num(v):
    v = (v or '').strip().replace('−', '-')
    if v in ('', '—', '-', '–'):
        return None
    try:
        f = float(v)
        return int(f) if re.fullmatch(r'-?\d+', v) else f
    except ValueError:
        return v


# ── sports: which tables are player stats, keyed by what the site calls them ──
CATS = {  # table name on a season / game page -> (sport, category)
    'Batting': ('blitz', 'bat'), 'Pitching': ('blitz', 'pit'),
    'Skaters': ('floor', 'sk'), 'Goalies': ('floor', 'gk'),
    'Throwers': ('wall', 'thr'), 'Fielders': ('wall', 'fld'),
}
SPORT_OF = {'Blitzball': 'blitz', 'Floorball': 'floor', 'Wallball': 'wall', 'Ball-in-Play': 'bip', 'Golfball': 'golf', 'Slapball': 'slap'}


def ip_outs(v):
    """'5.2' innings -> 17 outs"""
    if v is None:
        return 0
    w, _, f = str(v).partition('.')
    return int(w or 0) * 3 + int(f or 0)


HIDE = set(json.load(open(os.path.join(ROOT, 'data', 'hide.json'))).get('games', {})) if os.path.exists(os.path.join(ROOT, 'data', 'hide.json')) else set()


def main():
    t0 = time.time()
    prev = {}
    if os.path.exists(OUT):
        try:
            prev = json.load(open(OUT))
        except Exception:
            prev = {}
    # FULL refetches every box score; the old file is still used to tell whether anything changed
    prev_games = {} if FULL else prev.get('games', {})

    # 1 · players + teams (with headshots / logos) and the season list
    ppage = get('/players')
    pl = {}
    for o in objs_with(flight(ppage), '"headshot_url"'):
        if 'display_name' in o:
            nm = (o.get('display_name') or '').strip() or f"{o.get('first_name') or ''} {o.get('last_name') or ''}".strip()
            pl[o['id']] = {'n': nm, 'f': o.get('first_name') or '', 'l': o.get('last_name') or '', 'img': o.get('headshot_url')}
    season_opts = parse(ppage).options.get('players-season-filter', [])
    teams = {}
    for o in objs_with(flight(get('/teams')), '"logo_url"'):
        if 'name' in o and 'league_id' in o:
            teams[o['id']] = {'n': o['name'], 'ab': (o.get('short_name') or '').strip(), 'logo': o.get('logo_url'),
                              'c1': o.get('primary_color'), 'c2': o.get('secondary_color'), 'lg': o['league_id']}
    tname = {v['n']: k for k, v in teams.items()}

    # 2 · leagues -> seasons (league group, champion, MVP)
    lflight = flight(get('/leagues'))
    leagues = {}
    for o in objs_with(lflight, '"slug"'):
        if 'sport_id' in o and 'name' in o:
            leagues[o['id']] = {'n': o['name'], 'slug': o['slug'], 'sport_id': o['sport_id']}
    groups = {}
    for b in objs_with(lflight, '"key"'):
        if 'leagues' in b and 'label' in b:
            for l in b['leagues']:
                groups[l['id']] = {'warehouse': 'WC', 'captains': 'CL', 'other': 'OT'}.get(b['key'], b['key'].upper())
    seasons = {}
    order = 0
    with ThreadPoolExecutor(4) as ex:
        lpages = dict(zip(leagues, ex.map(lambda lid: get('/leagues/' + lid), leagues)))
    for lid, page in lpages.items():
        for t in parse(page).tables:
            if t['cols'][:2] != ['Season', 'Sport']:
                continue
            for r in t['rows']:
                sid = idof(r[0][1], 'seasons')
                if not sid:
                    continue
                order += 1
                seasons[sid] = {'id': sid, 'n': r[0][0], 'lg': lid, 'g': groups.get(lid, 'OT'), 'sp': SPORT_OF.get(r[1][0], r[1][0].lower()),
                                'champ': None if r[2][0] in ('—', '') else r[2][0], 'mvp': None if r[3][0] in ('—', '') else r[3][0], 'mvpId': None}
    # short codes ("BB9", "CL Blitzball: 2025") from the players page filter, which also lists seasons no league page links
    for sid, lab in season_opts:
        if not re.fullmatch(ID, sid or ''):
            continue
        sport, _, code = lab.partition(' — ')
        s = seasons.setdefault(sid, {'id': sid, 'n': code, 'lg': None, 'g': 'OT', 'sp': SPORT_OF.get(sport, sport.lower()), 'champ': None, 'mvp': None, 'mvpId': None})
        s['code'] = code
    for s in seasons.values():
        y = re.search(r'(20\d\d)', s['n'] + ' ' + s.get('code', ''))
        s['yr'] = int(y.group(1)) if y else None
        m = re.search(r'(\d+)\s*$', s.get('code', '') or s['n'])
        s['num'] = int(m.group(1)) if m else None
        # dress rehearsals are test runs: listed, but kept out of careers, leaders and the ticker
        s['test'] = bool(re.search(r'rehears', s['n'] + ' ' + s.get('code', ''), re.I))
        # Captains' League numbering: 2024 = CL1, 2025 = CL2 …
        if s['g'] == 'CL' and s['yr'] and not s['test']:
            s['cl'] = s['yr'] - 2023
        s['short'] = short_name(s)

    # 3 · every season page: standings, games, full stat tables
    with ThreadPoolExecutor(4) as ex:
        spages = dict(zip(seasons, ex.map(lambda sid: get('/seasons/' + sid), seasons)))
    game_ids = []
    for sid, page in spages.items():
        s = seasons[sid]
        p = parse(page)
        s['stand'], s['games'], s['tables'] = [], [], {}
        for t in p.tables:
            nm = t['name']
            if t['cols'][:3] == ['Team', 'Record', 'Finish']:
                for r in t['rows']:
                    tid = idof(r[0][1], 'teams')
                    if not tid:
                        continue
                    w, _, l = r[1][0].partition('-')
                    s['stand'].append({'t': tid, 'w': num(w) or 0, 'l': num(l) or 0, 'fin': None if r[2][0] in ('—', '') else r[2][0]})
            elif t['cols'][:3] == ['#', 'Away', 'Home']:
                for r in t['rows']:
                    gid = idof(r[-1][1], 'games') if len(r) > 5 else None
                    if not gid:
                        continue
                    sc = re.match(r'\s*(\d+)\s*-\s*(\d+)', r[3][0])
                    s['games'].append({'id': gid, 'n': num(r[0][0]), 'a': tname.get(r[1][0]), 'h': tname.get(r[2][0]), 'an': r[1][0], 'hn': r[2][0],
                                       'as': int(sc.group(1)) if sc else None, 'hs': int(sc.group(2)) if sc else None,
                                       'w': tname.get(r[4][0]) if r[4][0] not in ('', '—') else None})
                    game_ids.append((sid, gid))
            elif t['cols'] and t['cols'][0] == 'Team' and 'GF' in t['cols']:
                s['tables']['team'] = {'cols': t['cols'][1:], 'rows': [[idof(r[0][1], 'teams')] + [num(c[0]) for c in r[1:]] for r in t['rows'] if idof(r[0][1], 'teams')]}
            elif nm in CATS:
                rows = [r for r in t['rows'] if idof(r[0][1], 'players')]
                s['tables'][CATS[nm][1]] = {'cols': t['cols'][2:], 'rows': [[idof(r[0][1], 'players'), r[1][0]] + [num(c[0]) for c in r[2:]] for r in rows]}
                for r in rows:
                    pid = idof(r[0][1], 'players')
                    pl.setdefault(pid, {'n': r[0][0], 'f': '', 'l': '', 'img': None})
        # test games (data/hide.json) come out; a season that loses any gets its standings rebuilt from what's left
        gone = [g for g in s['games'] if g['id'] in HIDE]
        if gone:
            s['games'] = [g for g in s['games'] if g['id'] not in HIDE]
            game_ids = [x for x in game_ids if x[1] not in HIDE]
            rec = {}
            for g in s['games']:
                for t in (g['a'], g['h']):
                    rec.setdefault(t, {'t': t, 'w': 0, 'l': 0, 'fin': None})
                if g['w']:
                    rec[g['w']]['w'] += 1
                    rec[g['h'] if g['w'] == g['a'] else g['a']]['l'] += 1
            s['stand'] = list(rec.values())
            s['champ'] = s['mvp'] = None
        s['final'] = any(x['fin'] == 'Champion' for x in s['stand'])
        if s['mvp']:
            s['mvpId'] = next((k for k, v in pl.items() if v['n'] == s['mvp']), None)

    # 4 · game box scores (finished seasons reuse the last scrape unless FULL)
    need = [(sid, gid) for sid, gid in game_ids if FULL or not (seasons[sid]['final'] and gid in prev_games)]
    games = {gid: prev_games[gid] for sid, gid in game_ids if gid in prev_games}
    with ThreadPoolExecutor(4) as ex:
        for (sid, gid), page in zip(need, ex.map(lambda x: get('/games/' + x[1]), need)):
            games[gid] = parse_game(sid, gid, parse(page), tname, pl)

    # 5 · team abbreviations per season ("KNST" -> The Knasty), proven by which games each abbr played in
    for s in seasons.values():
        s['ab'] = resolve_abbr(s, games, teams)

    # 6 · player-season lines: the season table where there is one, every column the box scores add on top
    lines = build_lines(seasons, games)
    # bookkeeping entries the site uses inside box scores (e.g. the "UNEARNED GHOST" pitcher) aren't people
    fake = {k for k, v in pl.items() if re.fullmatch(r'(unearned\s+)?ghost( runner)?|placeholder|tbd', v['n'].strip(), re.I)}
    lines = sorted((l for l in lines if l['p'] not in fake), key=lambda l: (l['s'], l['c'], l['p']))
    for k in fake:
        pl.pop(k, None)

    # 7 · Ball in Play, Golfball and Slapball from the Google Sheet (the site doesn't carry them).
    #     If the sheet can't be read this run, the last good copy of those sports is kept.
    rosters = {}
    try:
        sh_seasons, sh_lines, rosters = sheet.build(pl, teams)
        for s in sh_seasons:
            seasons[s['id']] = s
        lines += sh_lines
    except Exception as e:
        print(f'sheet skipped ({e}); keeping the last sheet data')
        for s in prev.get('seasons', []):
            if s.get('src') == 'sheet':
                seasons[s['id']] = s
        lines += [l for l in prev.get('lines', []) if l.get('src') == 'sheet']
        for k, v in prev.get('players', {}).items():
            pl.setdefault(k, v)
        for k, v in prev.get('teams', {}).items():
            teams.setdefault(k, v)
        rosters = {k: v for k, v in prev.get('rosters', {}).items() if k.startswith('sh-')}
    # site seasons: a roster is whoever logged a line for the team
    for s in seasons.values():
        if s.get('src') == 'sheet' or s['id'] in rosters:
            continue
        ro = {}
        for l in lines:
            if l['s'] == s['id'] and l.get('t'):
                ro.setdefault(l['t'], [])
                if l['p'] not in ro[l['t']]:
                    ro[l['t']].append(l['p'])
        rosters[s['id']] = {t: sorted(v) for t, v in ro.items()}
    for s in seasons.values():
        s['short'] = short_name(s)
        # Captains' League placings for the site's events too (it only marks champion and runner-up)
        if s['g'] == 'CL' and s.get('src') != 'sheet' and s['final']:
            sheet.place(s)

    data = {
        'v': 1, 'updated': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'src': BASE,
        'players': pl, 'teams': teams,
        'leagues': {k: dict(v, g=groups.get(k, 'OT'), sp=next((SPORT_OF.get(x['display_name']) for x in objs_with(lflight, '"display_name"') if x.get('id') == v['sport_id']), None)) for k, v in leagues.items()},
        'seasons': sorted(seasons.values(), key=season_key),
        'lines': lines, 'games': games, 'rosters': rosters,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    body = json.dumps(data, separators=(',', ':'), ensure_ascii=False)
    same = lambda x: json.dumps(dict(x, updated=None), sort_keys=True, separators=(',', ':'), ensure_ascii=False)
    if prev and same(prev) == same(data):
        print(f'no stat changes · {NREQ} requests · {time.time() - t0:.0f}s')
        return
    open(OUT, 'w').write(body)
    print(f'wrote {OUT} · {len(body) / 1024:.0f} KB · {len(pl)} players · {len(seasons)} seasons · {len(games)} games · {NREQ} requests · {time.time() - t0:.0f}s')


def short_name(s):
    code = s.get('code') or ''
    sp = {'blitz': 'Blitzball', 'floor': 'Floorball', 'wall': 'Wallball', 'bip': 'Ball in Play', 'golf': 'Golfball', 'slap': 'Slapball', 'curl': 'Curling'}.get(s['sp'], s['sp'].title())
    if s.get('test'):
        return s['n']
    if s['g'] == 'CL' and s.get('cl'):
        return f"CL{s['cl']} {sp}"
    if re.fullmatch(r'(BB|FB)\d+', code):
        return f"{'Blitzball Battle' if code.startswith('BB') else 'Floorball'} {code[2:]}"
    return s['n']


def season_key(s):
    return ({'CL': 0, 'WC': 1, 'OT': 2}.get(s['g'], 3), s['sp'], s.get('yr') or 0, s.get('num') or 0, s['n'])


def parse_game(sid, gid, p, tname, pl):
    g = {'s': sid, 'line': None, 'box': {}}
    for t in p.tables:
        if t['name'] == 'Line Score':
            g['line'] = {'cols': t['cols'][1:], 'rows': [[idof(r[0][1], 'teams')] + [num(c[0]) for c in r[1:]] for r in t['rows']]}
        elif t['name'] in CATS:
            rows = [r for r in t['rows'] if idof(r[0][1], 'players')]
            g['box'][CATS[t['name']][1]] = {'cols': t['cols'][2:], 'rows': [[idof(r[0][1], 'players'), tname.get(r[1][0], r[1][0])] + [num(c[0]) for c in r[2:]] for r in rows]}
            for r in rows:
                pl.setdefault(idof(r[0][1], 'players'), {'n': r[0][0], 'f': '', 'l': '', 'img': None})
    return g


def resolve_abbr(s, games, teams):
    sids = [x['t'] for x in s['stand']]
    abbrs = set()
    for k, tb in s['tables'].items():
        if k != 'team':
            abbrs |= {r[1] for r in tb['rows'] if r[1]}
    out = {}
    # a team's own short name wins
    for a in list(abbrs):
        hit = [t for t in sids if teams.get(t, {}).get('ab') == a]
        if len(hit) == 1:
            out[a] = hit[0]
    # every game narrows an abbr to the two clubs in its line score
    cand = {}
    for gm in s['games']:
        g = games.get(gm['id']) or {}
        pair = {r[0] for r in (g.get('line') or {}).get('rows', []) if r and r[0]}
        if len(pair) != 2:
            continue
        seen = {br[1] for b in g.get('box', {}).values() for br in b['rows'] if br[1] and br[1] not in teams}
        abbrs |= seen
        for a in seen:
            cand[a] = cand[a] & pair if a in cand else set(pair)
    changed = True
    while changed:
        changed = False
        for a, c in cand.items():
            c -= set(v for k, v in out.items() if k != a)
            if a not in out and len(c) == 1:
                out[a] = next(iter(c))
                changed = True
    # players under an abbr whose box rows carry a full team name (wallball) vote for it
    votes = {}
    for k, tb in s['tables'].items():
        if k == 'team':
            continue
        for r in tb['rows']:
            pid, a = r[0], r[1]
            for gm in s['games']:
                box = games.get(gm['id'], {}).get('box', {})
                for b in box.values():
                    for br in b['rows']:
                        if br[0] == pid and br[1] in teams:
                            votes.setdefault(a, {}).setdefault(br[1], 0)
                            votes[a][br[1]] += 1
    for a, v in votes.items():
        if a not in out and v:
            out[a] = max(v, key=v.get)
    # last resort: letters of the abbr in order inside the team name
    for a in abbrs - set(out):
        best = max(sids, key=lambda t: subseq_score(a, teams.get(t, {}).get('n', '')), default=None)
        if best and subseq_score(a, teams[best]['n']) > 0:
            out[a] = best
    return out


def subseq_score(a, name):
    n = re.sub(r'^(THE|TEAM)\s+', '', name.upper())
    n = re.sub(r'[^A-Z]', '', n)
    i = 0
    for ch in a.upper():
        i = n.find(ch, i)
        if i < 0:
            return 0
        i += 1
    return 2 if n[:1] == a[:1].upper() else 1


# columns the overlay adds up from box scores when a season page has no table for them
def build_lines(seasons, games):
    lines = []
    for s in seasons.values():
        per = {}  # (cat, pid) -> {'t': team, 'gp': set(), 'sum': {col: v}}
        for gm in s['games']:
            g = games.get(gm['id'])
            if not g:
                continue
            for cat, b in g['box'].items():
                for r in b['rows']:
                    pid, tid = r[0], r[1]
                    e = per.setdefault((cat, pid), {'t': tid, 'gp': set(), 'sum': {}})
                    e['gp'].add(gm['id'])
                    for c, v in zip(b['cols'], r[2:]):
                        if isinstance(v, (int, float)) and not is_rate(c):
                            e['sum'][c] = e['sum'].get(c, 0) + v
        cats = set(s['tables']) - {'team'} | {k[0] for k in per}
        for cat in cats:
            tb = s['tables'].get(cat)
            seen = set()
            if tb:
                for r in tb['rows']:
                    pid = r[0]
                    seen.add(pid)
                    st = {c: v for c, v in zip(tb['cols'], r[2:])}
                    e = per.get((cat, pid))
                    if e:
                        for c, v in e['sum'].items():
                            st.setdefault(c, v)
                        st['GP'] = st.get('GP') or len(e['gp'])
                    lines.append({'p': pid, 's': s['id'], 'c': cat, 't': s['ab'].get(r[1]) or (e['t'] if e else None), 'v': st})
            for (c2, pid), e in per.items():
                if c2 != cat or pid in seen:
                    continue
                st = dict(e['sum'])
                st['GP'] = len(e['gp'])
                lines.append({'p': pid, 's': s['id'], 'c': cat, 't': s['ab'].get(e['t'], e['t']), 'v': st, 'box': 1})
    # innings as a real number. Early Blitzball Battles played 2-out innings ("4.1" = 4½), later ones 3 —
    # the box-score outs say which, and ERA (ER × 2 ÷ IP) only matches the site with the right one.
    def wf(v):
        w, _, f = str(v.get('IP') or 0).partition('.')
        return int(w or 0), int(f or 0)
    vote = {}  # season -> outs per inning, from lines where only one reading fits
    for l in lines:
        v = l['v']
        if l['c'] == 'pit' and v.get('IP') is not None and v.get('Outs') is not None:
            w, f = wf(v)
            two, three = v['Outs'] == w * 2 + f, v['Outs'] == w * 3 + f
            if two != three:
                vote.setdefault(l['s'], []).append(2 if two else 3)
    opi_of = {s: max(set(x), key=x.count) for s, x in vote.items()}
    for l in lines:
        v = l['v']
        if l['c'] != 'pit':
            continue
        if v.get('IP') is None and v.get('Outs') is not None:
            v['IPd'] = round(v['Outs'] / opi_of.get(l['s'], 3), 4)
            continue
        w, f = wf(v)
        v['IPd'] = round(w + f / opi_of.get(l['s'], 3), 4)
    return lines


def is_rate(c):
    return c in ('AVG', 'OBP', 'SLG', 'OPS', 'OPS+', 'ERA', 'WHIP', 'SV%', 'GAA', 'Out Rate', 'Catch Rate', 'Fly Allowed Rate', 'Fault Rate', 'Win Rate', 'K%', 'BB%')


if __name__ == '__main__':
    sys.exit(main())
