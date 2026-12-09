"""
Ball in Play, Golfball and Slapball from the 🐐 JM Warehouse Reference 🐐 Google Sheet.

Warehouse Reference (the website) only carries Blitzball, Floorball and Wallball. The sheet has the
play-by-play for every other sport, so this module rebuilds seasons, games, standings, finishes,
rosters and player-season stat lines from it, in the same shape tools/scrape.py writes for the site.
scrape.py merges the result into data/wh.json.

Each tab is fetched on its own as CSV (a few MB in all), so the 10-minute refresh stays light.
The rules below were checked against the sheet's own stat tabs (BIP_Player Stats, Golfball_Player/TeamStats,
Slapball Stats): wides don't count as balls faced or legal deliveries, a batter's outs are the wickets
on balls they faced, catch % is caught ÷ (caught + dropped), save % is saves ÷ (saves + goals against).
"""
import csv, io, re, time, urllib.request

SHEET = '1ofO5ZxeXzTqGjGC9830Mfdwcb5QYKYrTPrunqQihz9A'
TABS = {  # tab name -> gid
    'bip': 930191458, 'bip_games': 1683525236, 'bip_rosters': 1269903130,
    'golf': 285053760, 'golf_games': 2122813838,
    'slap': 181664922, 'results': 2015474401,
}
UA = 'Mozilla/5.0 (compatible; WarehouseSpotlight/1.0; Jomboy Media show graphics)'
# Captains' League season by year in the sheet ("Captain's League 2025" = Season 2)
CL_OF_YEAR = {2024: 1, 2025: 2, 2026: 3, 2027: 4}


def fetch(gid, tries=3):
    url = f'https://docs.google.com/spreadsheets/d/{SHEET}/export?format=csv&gid={gid}'
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            return list(csv.reader(io.StringIO(urllib.request.urlopen(req, timeout=60).read().decode('utf-8', 'replace'))))
        except Exception as e:
            if i == tries - 1:
                raise RuntimeError(f'sheet tab {gid}: {e}')
            time.sleep(2 + 3 * i)


# the sheet's spelling -> the site's
ALIAS = {'kolinstone': 'kollinstone', 'petermoylen': 'petermoylan', 'kylemcdonald': 'kylemacdonald', 'jacksorenson': 'jacksorensen',
         'jimmyobrien': 'jimmyobrien', 'joezmcfly': 'joezmcfly'}


def norm(s):
    k = re.sub(r'[^a-z0-9]', '', str(s or '').lower())
    return ALIAS.get(k, k)


def fnum(x):
    try:
        return float(str(x).strip())
    except ValueError:
        return 0.0


def table(rows, header_first=None):
    """Rows -> list of dicts keyed by the header row (the first row whose first cell is header_first, else row 0)."""
    hi = 0
    if header_first:
        hi = next(i for i, r in enumerate(rows) if r and r[0].strip() == header_first)
    h = [c.strip() for c in rows[hi]]
    return [{h[j]: (r[j].strip() if j < len(r) else '') for j in range(len(h)) if h[j]} for r in rows[hi + 1:]]


def tourney(name):
    """'Captain's League 2025' -> ('CL', 2025, None); 'Ball in Play League 2' -> ('WC', None, 2)."""
    m = re.search(r"captain'?s'?\s+league\s+(20\d\d)", name, re.I)
    if m:
        return 'CL', int(m.group(1)), None
    m = re.search(r'(\d+)\s*$', name)
    return 'WC', None, int(m.group(1)) if m else 1


class Builder:
    def __init__(self, players, teams):
        self.players, self.teams = players, teams          # the site's {id: {...}} maps; new entries get added
        self.pid = {norm(v['n']): k for k, v in players.items()}
        self.tid = {norm(v['n']): k for k, v in teams.items()}
        self.seasons, self.lines, self.rosters = [], [], {}

    def player(self, name):
        name = name.strip()
        if not name or name in ('-', 'x') or 'not found' in name.lower():
            return None
        k = norm(name)
        if k not in self.pid:
            pid = 'sh-p-' + k
            self.players[pid] = {'n': name, 'f': '', 'l': '', 'img': None, 'src': 'sheet'}
            self.pid[k] = pid
        return self.pid[k]

    def team(self, name):
        name = re.sub(r'\*$', '', name.strip())
        if not name or name == '-':
            return None
        k = norm(name)
        if k not in self.tid:
            tid = 'sh-t-' + k
            self.teams[tid] = {'n': name, 'ab': '', 'logo': None, 'c1': None, 'c2': None, 'lg': None, 'src': 'sheet'}
            self.tid[k] = tid
        return self.tid[k]

    def season(self, sp, raw, lab, results):
        g, yr, num = tourney(raw)
        sid = f'sh-{sp}-' + norm(raw)
        if g == 'CL':
            cl = CL_OF_YEAR.get(yr, yr - 2023)
            n = f"Captains' League {lab} ({yr})"
            code = f'CL {lab}: {yr}'
        else:
            cl = None
            n = f'{lab} {num}'
            code = f'{lab} {num}'
            r = results.get((sp, 'WC', num))
            yr = r['yr'] if r else None
        s = {'id': sid, 'n': n, 'lg': 'sheet-' + sp + '-' + g.lower(), 'g': g, 'sp': sp, 'champ': None, 'mvp': None, 'mvpId': None,
             'code': code, 'yr': yr, 'num': cl if g == 'CL' else num, 'test': False, 'cl': cl, 'raw': raw, 'src': 'sheet',
             'stand': [], 'games': [], 'tables': {}, 'final': False, 'ab': {}}
        r = results.get((sp, 'CL', yr) if g == 'CL' else (sp, 'WC', num))
        if r and r.get('mvp'):
            s['mvp'] = r['mvp']
            s['mvpId'] = self.player(r['mvp'])
        s['_tr'] = r
        self.seasons.append(s)
        return s

    def add_game(self, s, n, a, ascore, h, hscore, w):
        ta, th = self.team(a), self.team(h)
        if not ta or not th:
            return
        s['games'].append({'id': f"{s['id']}-g{n}", 'n': n, 'a': ta, 'h': th, 'an': a, 'hn': h,
                           'as': ascore, 'hs': hscore, 'w': self.team(w) if w and w != '-' else None})

    def finish(self, s):
        """Standings from the games, then placings (see place())."""
        rec = {}
        for gm in s['games']:
            for t in (gm['a'], gm['h']):
                rec.setdefault(t, {'t': t, 'w': 0, 'l': 0, 'fin': None})
            if gm['w']:
                rec[gm['w']]['w'] += 1
                rec[gm['h'] if gm['w'] == gm['a'] else gm['a']]['l'] += 1
        s['stand'] = list(rec.values())
        tr = s.pop('_tr', None)
        if s['g'] == 'CL':
            if len(s['games']) >= GAMES_IN_EVENT.get(s['cl'], 8):
                place(s)
        else:
            if tr:
                w, l = self.team(tr['win']), self.team(tr['lose'])
                for r in s['stand']:
                    r['fin'] = 'Champion' if r['t'] == w else 'Runner-Up' if r['t'] == l else 'Participant'
            tidy(s)
        ch = next((r['t'] for r in s['stand'] if r['fin'] == 'Champion'), None)
        s['champ'] = self.teams[ch]['n'] if ch else None

    def line(self, s, cat, pid, tid, v):
        self.lines.append({'p': pid, 's': s['id'], 'c': cat, 't': tid, 'v': v, 'src': 'sheet'})


# games in a finished Captains' League event: Seasons 1-2 ran 8 round-robin games + 3rd-place game + final,
# Season 3 ran 6 + semifinal + final. Season 4 is assumed to follow Season 3 until it says otherwise.
# Season 4: 7 full games + 1 half game for seeding in each sport, then the final is the last game; no semifinal or
# 3rd-place game, so 3rd and 4th go by record.
GAMES_IN_EVENT = {1: 10, 2: 10, 3: 8, 4: 8}
NO_BRONZE = {4}
FIN_ORDER = {'Champion': 0, 'Runner-Up': 1, '3rd': 2, '4th': 3, 'Participant': 4, None: 5}


def tidy(s):
    s['stand'].sort(key=lambda r: (FIN_ORDER.get(r['fin'], 5), -r['w'], r['l']))
    s['final'] = any(r['fin'] == 'Champion' for r in s['stand'])


def place(s):
    """Captains' League placings from the last two games: the final, and either a 3rd-place game or a semifinal.
    Every team gets fin (Champion / Runner-Up / 3rd / 4th) and el, how their event ended."""
    gs = sorted((g for g in s['games'] if g.get('w')), key=lambda g: g['n'] or 0)
    if not gs:
        return
    lose = lambda g: g['h'] if g['w'] == g['a'] else g['a']
    fin = gs[-1]
    given = next((r['t'] for r in s['stand'] if r['fin'] == 'Champion'), None)
    if given and given != fin['w']:
        return  # the last game isn't the final: leave the site's placings alone
    out = {fin['w']: ('Champion', 'Won the final'), lose(fin): ('Runner-Up', 'Lost the final')}
    if s.get('cl') in NO_BRONZE:
        rest = sorted((r for r in s['stand'] if r['t'] not in out), key=lambda r: (-r['w'], r['l']))
        for i, r in enumerate(rest):
            out[r['t']] = ('3rd' if i == 0 else '4th', 'Missed the final')
        for r in s['stand']:
            r['fin'], r['el'] = out[r['t']]
        tidy(s)
        return
    prev = gs[-2] if len(gs) > 1 else None
    rest = [r['t'] for r in s['stand'] if r['t'] not in out]
    if prev and {prev['a'], prev['h']}.isdisjoint(out):
        out[prev['w']] = ('3rd', 'Won the 3rd-place game')
        out[lose(prev)] = ('4th', 'Lost the 3rd-place game')
    elif prev and lose(prev) not in out and prev['w'] in out:
        out[lose(prev)] = ('3rd', 'Lost the semifinal')
        for t in rest:
            out.setdefault(t, ('4th', 'Out after the round robin'))
    for r in s['stand']:
        r['fin'], r['el'] = out.get(r['t'], ('Participant', 'Out after the round robin'))
    tidy(s)


def tournament_results(rows):
    """Tournament Results tab: champion / runner-up / MVP per event."""
    out = {}
    for r in rows[1:]:
        if len(r) < 14 or not re.fullmatch(r'20\d\d(\.0)?', r[0].strip()):
            continue
        yr, lg, name = int(float(r[0])), r[1].strip(), r[2].strip()
        sp = 'bip' if re.search(r'ball\s*in.?play', name, re.I) else 'slap' if 'slap' in name.lower() else 'golf' if 'golf' in name.lower() else None
        if not sp:
            continue
        mvp = r[13].strip()
        e = {'yr': yr, 'win': r[3].strip(), 'lose': r[4].strip(), 'mvp': None if mvp in ('', 'x') else mvp}
        if lg.lower().startswith('captain'):
            out[(sp, 'CL', yr)] = e
        else:
            m = re.search(r'(\d+)\s*$', name)
            out[(sp, 'WC', int(m.group(1)) if m else 1)] = e
    return out


# ── Ball in Play ──
def build_bip(B, data, gamelog, rosters, results):
    rows = table(data)
    by = {}
    for r in rows:
        if r.get('SEASON'):
            by.setdefault(r['SEASON'], []).append(r)
    glog = {}
    for r in gamelog:
        if len(r) > 9 and r[1].strip() and re.match(r'Game\s*\d+', r[3].strip()):
            glog.setdefault(r[1].strip(), []).append(r)
    for raw, rs in by.items():
        s = B.season('bip', raw, 'Ball in Play', results)
        for r in glog.get(raw, []):
            n = int(re.search(r'\d+', r[3]).group(0))
            B.add_game(s, n, r[4], int(fnum(r[5])), r[6], int(fnum(r[7])), r[8].strip())
        B.finish(s)
        bat, bowl, fld, gp, team = {}, {}, {}, {}, {}
        for r in rs:
            g = r.get('GAME')
            ball = r.get('BALL', '').upper()
            wide = ball in ('WIDE', 'NO PITCH') or not ball  # wides, no-pitches and blank filler rows aren't legal balls
            runs = fnum(r.get('RUNS'))
            wk = r.get('WICKET', '')
            bt, bw, df = B.player(r.get('BATSMAN', '')), B.player(r.get('BOWLER', '')), B.player(r.get('DEF.  PLAYER', ''))
            if bt:
                team[bt] = r.get('BATTING TEAM')
                gp.setdefault(('bb', bt), set()).add(g)
                e = bat.setdefault(bt, dict(BF=0, R=0, Out=0, Dot=0, Lo=0, Hi=0, Can=0, BndR=0))
                if not wide:
                    e['BF'] += 1
                    e['R'] += runs
                    e['Dot'] += 1 if runs == 0 and not wk else 0
                    bnd = [r.get('Lo Boundary') == 'Y', r.get('Hi Boundary') == 'Y', r.get('Can/Logo?') == 'Y']
                    e['Lo'] += bnd[0]
                    e['Hi'] += bnd[1]
                    e['Can'] += bnd[2]
                    if any(bnd):
                        e['BndR'] += runs
                if wk:
                    e['Out'] += 1
            if bw:
                team[bw] = r.get('BOWLING TEAM')
                gp.setdefault(('bw', bw), set()).add(g)
                e = bowl.setdefault(bw, dict(Balls=0, RC=0, W=0, Dot=0, Wd=0))
                e['RC'] += runs
                e['W'] += 1 if r.get('Wicket?') == 'Y' else 0
                if wide:
                    e['Wd'] += 1
                else:
                    e['Balls'] += 1
                    e['Dot'] += 1 if runs == 0 and not wk else 0
            if df:
                team.setdefault(df, r.get('BOWLING TEAM'))
                gp.setdefault(('bf', df), set()).add(g)
                e = fld.setdefault(df, dict(CT=0, RO=0, SAV=0, GIV=0, DRP=0))
                e['CT'] += wk == 'Caught'
                e['RO'] += wk == 'Runout'
                e['SAV'] += fnum(r.get('SAVED'))
                e['GIV'] += fnum(r.get('GIVEN'))
                e['DRP'] += 1 if r.get('DROP', '').lower() in ('y', 'yes') else 0
        for cat, d in (('bb', bat), ('bw', bowl), ('bf', fld)):
            for pid, v in d.items():
                v = {k: (int(x) if float(x).is_integer() else x) for k, x in v.items()}
                v['GP'] = len(gp[(cat, pid)])
                B.line(s, cat, pid, B.team(team.get(pid, '')), v)
        # rosters: who played for whom (the CL draft), in sheet order
        for r in rosters:
            if len(r) > 4 and r[0].strip() == raw:
                tid = B.team(r[2])
                B.rosters.setdefault(s['id'], {})[tid] = [p for p in (B.player(x) for x in r[3:]) if p]
        if s['id'] not in B.rosters:
            ro = {}
            for pid, t in team.items():
                ro.setdefault(B.team(t), []).append(pid)
            B.rosters[s['id']] = ro


# ── Golfball ──
def build_golf(B, data, games, results):
    rows = table(data)
    by = {}
    for r in rows:
        if r.get('League'):
            by.setdefault(r['League'], []).append(r)
    for raw, rs in by.items():
        s = B.season('golf', raw, 'Golfball', results)
        ro = {}
        for r in games:
            if len(r) > 10 and r[0].strip() == raw and re.fullmatch(r'\d+(\.0)?', r[1].strip()) and r[3].strip():
                B.add_game(s, int(float(r[1])), r[3], int(fnum(r[5])), r[6], int(fnum(r[8])), r[9].strip())
            # the roster block sits to the right of each game row: Tournament, Team ID, Team, Player 1-4
            if len(r) > 16 and r[14].strip() == raw and r[16].strip():
                ro[B.team(r[16])] = [p for p in (B.player(x) for x in r[17:21]) if p]
        B.finish(s)
        dr, fd, gp, team = {}, {}, {}, {}
        for r in rs:
            g = r.get('Game #')
            gf, df = B.player(r.get('Golfer', '')), B.player(r.get('Defensive Player', ''))
            res = r.get('Drive Result', '')
            if gf:
                team[gf] = r.get('Golfing Team')
                gp.setdefault(('gd', gf), set()).add(g)
                e = dr.setdefault(gf, dict(DR=0, SDR=0, GRN=0, HIO=0, OUT=0, WTR=0, PUT=0, PM=0, CH=0, CHM=0, DK=0))
                st = r.get('Shot Type')
                if st == 'Drive':
                    e['DR'] += 1
                    e['SDR'] += r.get('Successful Drive?') == 'Y'
                    e['GRN'] += res == 'Green'
                    e['HIO'] += res == 'Hole-in-One'
                    e['OUT'] += res == 'Out'
                    e['WTR'] += res == 'Water'
                elif st == 'Putt':
                    e['PUT'] += 1
                    e['PM'] += r.get('Putt Result?') == 'Made'
                elif st == 'Chip':
                    e['CH'] += 1
                    e['CHM'] += r.get('Chip Result?') == 'Made'
                e['DK'] += int(fnum(r.get('Ducks')))
            if df:
                team.setdefault(df, r.get('Fielding Team'))
                gp.setdefault(('gf', df), set()).add(g)
                e = fd.setdefault(df, dict(CAU=0, STP=0, DRP=0))
                e['CAU'] += res == 'Out'
                e['STP'] += res == 'Stopped'
                e['DRP'] += res == 'Dropped'
        for cat, d in (('gd', dr), ('gf', fd)):
            for pid, v in d.items():
                v['GP'] = len(gp[(cat, pid)])
                B.line(s, cat, pid, B.team(team.get(pid, '')), v)
        if not ro:
            for pid, t in team.items():
                ro.setdefault(B.team(t), []).append(pid)
        B.rosters[s['id']] = ro


# ── Slapball ──
THROWS = ('Deep', 'Mid', 'Freeze', 'Penalty', 'Kickoff')


def build_slap(B, data, results):
    rows = table(data)
    by = {}
    for r in rows:
        if r.get('SEASON'):
            by.setdefault(r['SEASON'], []).append(r)
    for raw, rs in by.items():
        s = B.season('slap', raw, 'Slapball', results)
        # the sheet's own lookup writes "Player/Team Not Found" for some rows: fall back to the shooter's usual team
        bad = lambda t: not t or 'not found' in t.lower()
        usual = {}
        for r in rs:
            if not bad(r.get('SHOOTING TEAM')) and r.get('SHOOTING'):
                usual.setdefault(r['SHOOTING'], {}).setdefault(r['SHOOTING TEAM'], 0)
                usual[r['SHOOTING']][r['SHOOTING TEAM']] += 1
        usual = {p: max(v, key=v.get) for p, v in usual.items()}
        for r in rs:
            for col, pcol in (('SHOOTING TEAM', 'SHOOTING'), ('TURNOVER TEAM', 'TURNOVER'), ('ASSISTING TEAM', 'ASSISTING'),
                              ('STEAL TEAM', 'DEFENSIVE STEAL'), ('BLOCK TEAM', 'DEFENSIVE BLOCK')):
                if bad(r.get(col)):
                    r[col] = usual.get(r.get(pcol, ''), '')
        sc, teams_in = {}, {}
        for r in rs:
            g = r.get('GAME')
            t = r.get('SHOOTING TEAM')
            if t and t not in teams_in.setdefault(g, []):
                teams_in[g].append(t)
            if r.get('GOAL') == 'Yes' and t:
                sc[(g, t)] = sc.get((g, t), 0) + 1
        for g, ts in teams_in.items():
            if len(ts) != 2:
                continue
            a, h = ts
            x, y = sc.get((g, a), 0), sc.get((g, h), 0)
            B.add_game(s, int(fnum(g)), a, x, h, y, a if x > y else h if y > x else '')
        B.finish(s)
        sh, gk, de, gp, team = {}, {}, {}, {}, {}
        ensure = lambda d, cat, pid, tm, init: (gp.setdefault((cat, pid), set()), team.setdefault(pid, tm), d.setdefault(pid, dict(init)))[2]
        for r in rs:
            g = r.get('GAME')
            shooter, goalie = B.player(r.get('SHOOTING', '')), B.player(r.get('GOALIE', ''))
            ast, to = B.player(r.get('ASSISTING', '')), B.player(r.get('TURNOVER', ''))
            stl, blk = B.player(r.get('DEFENSIVE STEAL', '')), B.player(r.get('DEFENSIVE BLOCK', ''))
            goal = r.get('GOAL') == 'Yes'
            init = dict(SH=0, G=0, SL=0, SLG=0, TH=0, THG=0, A=0, TO=0)
            if shooter:
                e = ensure(sh, 'ss', shooter, r.get('SHOOTING TEAM'), init)
                gp[('ss', shooter)].add(g)
                st = r.get('SHOT TYPE')
                e['SH'] += 1
                e['G'] += goal
                if st == 'Slap':
                    e['SL'] += 1
                    e['SLG'] += goal
                elif st in THROWS:
                    e['TH'] += 1
                    e['THG'] += goal
            if ast:
                e = ensure(sh, 'ss', ast, r.get('ASSISTING TEAM') or r.get('SHOOTING TEAM'), init)
                gp[('ss', ast)].add(g)
                e['A'] += 1
            if to:
                e = ensure(sh, 'ss', to, r.get('TURNOVER TEAM'), init)
                gp[('ss', to)].add(g)
                e['TO'] += 1
            if goalie and r.get('GOAL') in ('Yes', 'No'):
                e = ensure(gk, 'sg', goalie, r.get('GOALIE TEAM'), dict(GA=0, SV=0))
                gp[('sg', goalie)].add(g)
                e['GA' if goal else 'SV'] += 1
            for who, k, tcol in ((stl, 'STL', 'STEAL TEAM'), (blk, 'BLK', 'BLOCK TEAM')):
                if who:
                    e = ensure(de, 'sd', who, r.get(tcol), dict(STL=0, BLK=0))
                    gp[('sd', who)].add(g)
                    e[k] += 1
        for cat, d in (('ss', sh), ('sg', gk), ('sd', de)):
            for pid, v in d.items():
                v['GP'] = len(gp[(cat, pid)])
                B.line(s, cat, pid, B.team(team.get(pid) or ''), v)
        ro = {}
        for pid, t in team.items():
            if t:
                ro.setdefault(B.team(t), []).append(pid)
        B.rosters[s['id']] = ro


def build(players, teams):
    """Fetch the sheet and return (seasons, lines, rosters); players / teams gain any new names in place."""
    t = {k: fetch(g) for k, g in TABS.items()}
    results = tournament_results(t['results'])
    B = Builder(players, teams)
    build_bip(B, t['bip'], t['bip_games'], t['bip_rosters'], results)
    build_golf(B, t['golf'], t['golf_games'], results)
    build_slap(B, t['slap'], results)
    lines = sorted(B.lines, key=lambda l: (l['s'], l['c'], l['p']))
    return B.seasons, lines, B.rosters
