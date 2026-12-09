'use strict';
// ════════════════════════════════════════════════════════════════════════
//  Warehouse Spotlight — shared engine for control.html + display.html
//  · data: data/wh.json, rebuilt from the public Warehouse Reference site by tools/scrape.py
//    (a launchd agent on Rob's Mac runs it every 10 minutes) plus Ball In Play / Golfball / Slapball from the JM Warehouse Reference sheet (tools/sheet.py)
//  · data/pool.json: the CL1–CL3 draft-pool one-sheet (draft boards aren't on the site)
//  · views for players, teams, league leaders and the draft pool, a bottom ticker,
//    and the relay transport (Jomboy Cloudflare relay + BroadcastChannel), as in Savant Spotlight
// ════════════════════════════════════════════════════════════════════════
const WH = (() => {
  // bump on every deploy, together with the ?v= on wh.js / wh.css in control.html and display.html
  const BUILD = 20261209.4;
  const HUB_DEFAULT = 'https://jomboy-relay.jomboymedia.workers.dev';
  const DATA_URL = 'data/wh.json', POOL_URL = 'data/pool.json', CAPT_URL = 'data/captains.json', PHOTO_URL = 'data/photos.json';
  const POLL_MS = 90 * 1000;

  // the same two frames as Savant Spotlight: between the host cams, or the All-JM column on the right
  const SAFE_DEFAULT = { l: 400, t: 48, r: 1520, b: 895 };
  const ALLJM = { l: 1392, t: 38, r: 1920, b: 1042 };
  const TICK_H = 58;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ── sports + stat categories ──
  const SPORTS = {
    blitz: { lab: 'Blitzball', short: 'BLITZ', color: '#2FB6E0' },
    floor: { lab: 'Floorball', short: 'FLOOR', color: '#F2994A' },
    wall: { lab: 'Wallball', short: 'WALL', color: '#A77BF3' },
    bip: { lab: 'Ball In Play', short: 'BIP', color: '#27AE60' },
    golf: { lab: 'Golfball', short: 'GOLF', color: '#F2C94C' },
    slap: { lab: 'Slapball', short: 'SLAP', color: '#E2574C' },
    curl: { lab: 'Warehouse Curling', short: 'CURL', color: '#4F7CFF' },
  };
  const SPORT_ORDER = ['blitz', 'bip', 'golf', 'slap', 'floor', 'wall', 'curl'];
  const CAT = {
    bat: { sp: 'blitz', lab: 'Batting', vol: 'PA', key: ['AVG', 'OPS', 'HR', 'RBI', 'OBP', 'SLG'], tick: ['AVG', 'HR', 'RBI', 'OPS'],
      table: ['GP', 'AB', 'H', '2B', 'HR', 'RBI', 'BB', 'SO', 'AVG', 'OBP', 'SLG', 'OPS', 'OPS+'], narrow: ['AB', 'H', 'HR', 'RBI', 'AVG', 'OPS'],
      ranks: ['AVG', 'OBP', 'SLG', 'OPS', 'OPS+', 'H', 'HR', 'RBI', 'BB', 'SO'] },
    pit: { sp: 'blitz', lab: 'Pitching', vol: 'IP', key: ['ERA', 'WHIP', 'K', 'IP', 'BB', 'H'], tick: ['IP', 'K', 'ERA', 'WHIP'],
      table: ['GP', 'IP', 'K', 'BB', 'H', 'ER', 'ERA', 'WHIP'], narrow: ['IP', 'K', 'ERA', 'WHIP'],
      ranks: ['ERA', 'WHIP', 'K', 'IP', 'BB', 'H'] },
    sk: { sp: 'floor', lab: 'Scoring', vol: 'GP', key: ['G', 'A', 'PTS', '+/-', 'SHOTS', 'PIM'], tick: ['G', 'A', 'PTS', '+/-'],
      table: ['GP', 'G', 'A', 'PTS', 'SHOTS', 'SOG', 'BLK', '+/-', 'PIM'], narrow: ['GP', 'G', 'A', 'PTS', '+/-'],
      ranks: ['G', 'A', 'PTS', 'SHOTS', '+/-', 'PIM'] },
    gk: { sp: 'floor', lab: 'Goaltending', vol: 'SA', key: ['SV%', 'GAA', 'W', 'SV', 'SA', 'SO'], tick: ['W', 'SV%', 'GAA'],
      table: ['GP', 'W', 'L', 'SA', 'SV', 'GA', 'SV%', 'GAA', 'SO'], narrow: ['GP', 'W', 'SV%', 'GAA'],
      ranks: ['SV%', 'GAA', 'W', 'SV', 'SA'] },
    thr: { sp: 'wall', lab: 'Throwing', vol: 'Throws', key: ['Out Rate', 'Outs', 'Throws', 'Fly Rate', 'Fault Rate', 'Faults'], tick: ['Throws', 'Outs', 'Out Rate'],
      table: ['GP', 'Throws', 'Outs', 'Flies Allowed', 'Faults', 'Double Faults', 'Out Rate', 'Fly Rate', 'Fault Rate'], narrow: ['Throws', 'Outs', 'Out Rate', 'Fault Rate'],
      ranks: ['Out Rate', 'Fly Rate', 'Fault Rate', 'Outs', 'Throws'] },
    fld: { sp: 'wall', lab: 'Fielding', vol: 'Opp', key: ['Catch Rate', 'Flies Caught', 'Opp', 'Outs Charged', 'Turned Around', 'False Starts'], tick: ['Flies Caught', 'Catch Rate'],
      table: ['GP', 'Throws Faced', 'Opp', 'Flies Caught', 'Outs Charged', 'Times Removed', 'Catch Rate', 'False Starts', 'Turned Around'], narrow: ['Opp', 'Flies Caught', 'Catch Rate'],
      ranks: ['Catch Rate', 'Flies Caught', 'Opp', 'Outs Charged'] },
  };
  // from the JM Warehouse Reference sheet: Ball In Play, Golfball, Slapball
  Object.assign(CAT, {
    bb: { sp: 'bip', lab: 'Batting', vol: 'BF', key: ['R', 'SR', 'RAvg', 'BND', 'Out', 'Dot%'], tick: ['R', 'SR', 'BND'],
      table: ['GP', 'BF', 'R', 'Out', 'RAvg', 'SR', 'Lo', 'Hi', 'Can', 'Dot%'], narrow: ['BF', 'R', 'SR', 'RAvg', 'BND'],
      ranks: ['R', 'SR', 'RAvg', 'BND', 'Dot%', 'Out'], basic: ['R', 'SR', 'BND'] },
    bw: { sp: 'bip', lab: 'Bowling', vol: 'Balls', key: ['W', 'Econ', 'BAvg', 'BSR', 'Balls', 'Wd'], tick: ['W', 'Econ'],
      table: ['GP', 'Balls', 'RC', 'W', 'Econ', 'BAvg', 'BSR', 'Dot%', 'Wd'], narrow: ['Balls', 'W', 'Econ', 'Wd'],
      ranks: ['W', 'Econ', 'BAvg', 'BSR', 'Dot%', 'Wd'], basic: ['W', 'Econ'] },
    bf: { sp: 'bip', lab: 'Fielding', vol: 'GP', key: ['DIS', 'CT', 'RO', 'RS', 'DRP'], tick: ['CT', 'RS'],
      table: ['GP', 'CT', 'RO', 'DIS', 'SAV', 'GIV', 'RS', 'DRP'], narrow: ['CT', 'RO', 'RS'],
      ranks: ['DIS', 'CT', 'RO', 'RS', 'DRP'], basic: ['CT', 'RS'] },
    gd: { sp: 'golf', lab: 'Golfing', vol: 'DR', key: ['DR%', 'PM', 'PUT%', 'GRN', 'HIO', 'DK'], tick: ['DR%', 'PM', 'PUT%'],
      table: ['GP', 'DR', 'SDR', 'DR%', 'GRN', 'HIO', 'OUT', 'WTR', 'PUT', 'PM', 'PUT%', 'CHM', 'DK'], narrow: ['DR', 'DR%', 'PM', 'PUT%'],
      ranks: ['DR%', 'PUT%', 'PM', 'GRN', 'HIO', 'OUT', 'WTR', 'DK'], basic: ['DR%', 'PM', 'PUT%'] },
    gf: { sp: 'golf', lab: 'Fielding', vol: 'CHN', key: ['CAU', 'CT%', 'STP', 'DRP'], tick: ['CAU', 'CT%'],
      table: ['GP', 'CAU', 'STP', 'DRP', 'CT%'], narrow: ['CAU', 'STP', 'CT%'],
      ranks: ['CAU', 'CT%', 'STP', 'DRP'], basic: ['CAU', 'STP'] },
    ss: { sp: 'slap', lab: 'Shooting', vol: 'SH', key: ['G', 'PTS', 'SH%', 'A', 'SH', 'TO'], tick: ['G', 'A', 'SH%'],
      table: ['GP', 'SH', 'G', 'SH%', 'SL', 'SLG', 'TH', 'THG', 'A', 'PTS', 'TO'], narrow: ['GP', 'G', 'A', 'PTS', 'SH%'],
      ranks: ['G', 'A', 'PTS', 'SH%', 'SH', 'SLG', 'THG', 'TO'], basic: ['G', 'A', 'SH%'] },
    sg: { sp: 'slap', lab: 'Goalie', vol: 'SA', key: ['SV%', 'SV', 'GA'], tick: ['SV', 'SV%'],
      table: ['GP', 'SA', 'SV', 'GA', 'SV%'], narrow: ['SV', 'GA', 'SV%'], ranks: ['SV%', 'SV', 'GA'], basic: ['SV', 'SV%'] },
    sd: { sp: 'slap', lab: 'Defense', vol: 'GP', key: ['STL', 'BLK'], tick: ['STL', 'BLK'],
      table: ['GP', 'STL', 'BLK'], narrow: ['STL', 'BLK'], ranks: ['STL', 'BLK'], basic: ['STL', 'BLK'] },
  });
  CAT.bat.basic = ['AVG', 'HR', 'OPS']; CAT.pit.basic = ['IP', 'K', 'ERA']; CAT.sk.basic = ['G', 'A', 'PTS']; CAT.gk.basic = ['SV%', 'GAA'];
  CAT.thr.basic = ['Outs', 'Out Rate']; CAT.fld.basic = ['Flies Caught', 'Catch Rate'];
  const CAT_ORDER = ['bat', 'pit', 'bb', 'bw', 'bf', 'gd', 'gf', 'ss', 'sg', 'sd', 'sk', 'gk', 'thr', 'fld'];
  // f: format · hi: higher is better (undefined = a count with no good/bad) · rate: needs a qualified sample
  const STAT = {
    GP: { lab: 'GP', long: 'Games' }, AB: { lab: 'AB', long: 'At-bats', hi: 1 }, PA: { lab: 'PA', long: 'Plate apps', hi: 1 },
    H: { lab: 'H', long: 'Hits', hi: 1 }, '2B': { lab: '2B', long: 'Doubles', hi: 1 }, '3B': { lab: '3B', long: 'Triples', hi: 1 }, HR: { lab: 'HR', long: 'Home runs', hi: 1 },
    XBH: { lab: 'XBH', long: 'Extra-base hits', hi: 1 }, RBI: { lab: 'RBI', long: 'RBI', hi: 1 }, BB: { lab: 'BB', long: 'Walks', hi: 1 }, HBP: { lab: 'HBP', long: 'Hit by pitch' },
    SO: { lab: 'SO', long: 'Strikeouts', hi: 0 },
    AVG: { lab: 'AVG', long: 'Batting avg', f: 'r3', hi: 1, rate: 1 }, OBP: { lab: 'OBP', long: 'On-base pct', f: 'r3', hi: 1, rate: 1 },
    SLG: { lab: 'SLG', long: 'Slugging', f: 'r3', hi: 1, rate: 1 }, OPS: { lab: 'OPS', long: 'OPS', f: 'r3', hi: 1, rate: 1 }, 'OPS+': { lab: 'OPS+', long: 'OPS+', f: 'i', hi: 1, rate: 1 },
    IP: { lab: 'IP', long: 'Innings', f: 'ip', hi: 1 }, K: { lab: 'K', long: 'Strikeouts', hi: 1 }, ER: { lab: 'ER', long: 'Earned runs', hi: 0 },
    ERA: { lab: 'ERA', long: 'ERA', f: 'd2', hi: 0, rate: 1 }, WHIP: { lab: 'WHIP', long: 'WHIP', f: 'd2', hi: 0, rate: 1 },
    G: { lab: 'G', long: 'Goals', hi: 1 }, A: { lab: 'A', long: 'Assists', hi: 1 }, PTS: { lab: 'PTS', long: 'Points', hi: 1 }, SHOTS: { lab: 'SHOTS', long: 'Shots', hi: 1 },
    SOG: { lab: 'SOG', long: 'Shots on goal', hi: 1 }, BLK: { lab: 'BLK', long: 'Blocks', hi: 1 }, '+/-': { lab: '+/-', long: 'Plus / minus', f: 'pm', hi: 1 }, PIM: { lab: 'PIM', long: 'Penalty min' },
    W: { lab: 'W', long: 'Wins', hi: 1 }, L: { lab: 'L', long: 'Losses', hi: 0 }, SA: { lab: 'SA', long: 'Shots faced', hi: 1 }, SV: { lab: 'SV', long: 'Saves', hi: 1 }, GA: { lab: 'GA', long: 'Goals against', hi: 0 },
    'SV%': { lab: 'SV%', long: 'Save pct', f: 'r3', hi: 1, rate: 1 }, GAA: { lab: 'GAA', long: 'Goals against avg', f: 'd2', hi: 0, rate: 1 },
    Throws: { lab: 'THROWS', long: 'Throws', hi: 1 }, Outs: { lab: 'OUTS', long: 'Outs', hi: 1 }, 'Flies Allowed': { lab: 'FLIES', long: 'Flies allowed', hi: 0 },
    Faults: { lab: 'FAULTS', long: 'Faults', hi: 0 }, 'Double Faults': { lab: 'DBL F', long: 'Double faults', hi: 0 },
    'Out Rate': { lab: 'OUT %', long: 'Out rate', f: 'r3', hi: 1, rate: 1 }, 'Fly Rate': { lab: 'FLY %', long: 'Fly allowed rate', f: 'r3', hi: 0, rate: 1 },
    'Fault Rate': { lab: 'FAULT %', long: 'Fault rate', f: 'r3', hi: 0, rate: 1 },
    'Throws Faced': { lab: 'FACED', long: 'Throws faced' }, Opp: { lab: 'OPP', long: 'Opportunities', hi: 1 }, 'Flies Caught': { lab: 'CATCHES', long: 'Flies caught', hi: 1 },
    'Outs Charged': { lab: 'CHARGED', long: 'Outs charged', hi: 0 }, 'Times Removed': { lab: 'REMOVED', long: 'Times removed', hi: 0 },
    'Catch Rate': { lab: 'CATCH %', long: 'Catch rate', f: 'r3', hi: 1, rate: 1 }, 'False Starts': { lab: 'FALSE ST', long: 'False starts', hi: 0 },
    'Turned Around': { lab: 'TURNED', long: 'Turned around', hi: 0 },
    // Ball In Play
    BF: { lab: 'BF', long: 'Balls faced', hi: 1 }, R: { lab: 'R', long: 'Runs', hi: 1 }, Out: { lab: 'OUT', long: 'Times out', hi: 0 }, Dot: { lab: 'DOT', long: 'Dot balls' },
    Lo: { lab: 'LO', long: 'Low boundaries', hi: 1 }, Hi: { lab: 'HI', long: 'High boundaries', hi: 1 }, Can: { lab: 'CAN', long: 'Can / logo hits', hi: 1 },
    BND: { lab: 'BND', long: 'Boundaries', hi: 1 }, SR: { lab: 'SR', long: 'Strike rate', f: 'd1', hi: 1, rate: 1 }, 'Dot%': { lab: 'DOT %', long: 'Dot-ball pct', f: 'r3', hi: 0, rate: 1 },
    Balls: { lab: 'BALLS', long: 'Balls bowled', hi: 1 }, RC: { lab: 'RC', long: 'Runs conceded', hi: 0 }, Wd: { lab: 'WD', long: 'Wides', hi: 0 },
    RAvg: { lab: 'AVG', long: 'Batting avg (runs per out)', f: 'd1', hi: 1, rate: 1 }, Econ: { lab: 'ECON', long: 'Economy', f: 'd2', hi: 0, rate: 1 }, BAvg: { lab: 'AVG', long: 'Bowling avg', f: 'd1', hi: 0, rate: 1 }, BSR: { lab: 'SR', long: 'Bowling strike rate', f: 'd1', hi: 0, rate: 1 },
    CT: { lab: 'CT', long: 'Catches', hi: 1 }, RO: { lab: 'RO', long: 'Run outs', hi: 1 }, DIS: { lab: 'DIS', long: 'Dismissals', hi: 1 },
    SAV: { lab: 'SAVED', long: 'Runs saved' }, GIV: { lab: 'GIVEN', long: 'Runs given' }, RS: { lab: '+/-', long: 'Runs saved +/-', f: 'pm', hi: 1 }, DRP: { lab: 'DROPS', long: 'Drops', hi: 0 },
    // Golfball
    DR: { lab: 'DRIVES', long: 'Drives', hi: 1 }, SDR: { lab: 'GOOD DR', long: 'Successful drives', hi: 1 }, 'DR%': { lab: 'DRIVE %', long: 'Drive success', f: 'r3', hi: 1, rate: 1 },
    GRN: { lab: 'GREENS', long: 'Greens hit', hi: 1 }, HIO: { lab: 'ACES', long: 'Holes-in-one', hi: 1 }, OUT: { lab: 'OUTS', long: 'Drives caught', hi: 0 }, WTR: { lab: 'WATER', long: 'Water balls', hi: 0 },
    PUT: { lab: 'PUTTS', long: 'Putts', hi: 1 }, PM: { lab: 'MADE', long: 'Putts made', hi: 1 }, 'PUT%': { lab: 'PUTT %', long: 'Putt pct', f: 'r3', hi: 1, rate: 1 },
    CH: { lab: 'CHIPS', long: 'Chips' }, CHM: { lab: 'CHIP IN', long: 'Chips made', hi: 1 }, DK: { lab: 'DUCKS', long: 'Ducks', hi: 1 },
    CAU: { lab: 'CATCHES', long: 'Drives caught', hi: 1 }, STP: { lab: 'STOPS', long: 'Stops', hi: 1 }, CHN: { lab: 'CHANCES', long: 'Chances' },
    'CT%': { lab: 'CATCH %', long: 'Catch pct', f: 'r3', hi: 1, rate: 1 },
    // Slapball
    SH: { lab: 'SHOTS', long: 'Shots', hi: 1 }, 'SH%': { lab: 'SHOT %', long: 'Shot pct', f: 'r3', hi: 1, rate: 1 }, SL: { lab: 'SLAPS', long: 'Slaps' }, SLG: { lab: 'S GOALS', long: 'Slap goals', hi: 1 },
    TH: { lab: 'THROWS', long: 'Throws' }, THG: { lab: 'T GOALS', long: 'Throw goals', hi: 1 }, TO: { lab: 'TO', long: 'Turnovers', hi: 0 },
    STL: { lab: 'STL', long: 'Steals', hi: 1 },
  };
  // the same letters mean different things by category: a pitcher's H and BB are allowed, a goalie's SO is a shutout
  const OVER = { pit: { H: { long: 'Hits allowed', hi: 0 }, BB: { long: 'Walks allowed', hi: 0 } }, gk: { SO: { lab: 'SO', long: 'Shutouts', hi: 1 } },
    bw: { W: { lab: 'WKTS', long: 'Wickets', hi: 1 }, Dot: { long: 'Dot balls bowled', hi: 1 }, 'Dot%': { long: 'Dot-ball pct', hi: 1 } }, bf: { DRP: { long: 'Dropped catches', hi: 0 } },
    gf: { DRP: { long: 'Dropped drives', hi: 0 } }, sg: { SA: { lab: 'FACED', long: 'Throws faced', hi: 1 }, GA: { long: 'Goals allowed', hi: 0 } }, sd: { BLK: { long: 'Blocks', hi: 1 } } };
  const sm = (cat, k) => Object.assign({}, STAT[k] || { lab: k, long: k }, OVER[cat]?.[k]);
  const statLab = k => STAT[k]?.lab || k;
  function fmt(k, v) {
    if (v == null || (typeof v === 'number' && !isFinite(v))) return '—';
    const f = STAT[k]?.f;
    if (f === 'r3') { const s = v.toFixed(3); return v < 1 && v >= 0 ? s.slice(1) : s; }
    if (f === 'd2') return v.toFixed(2);
    if (f === 'd1') return v.toFixed(1);
    if (f === 'i') return String(Math.round(v));
    if (f === 'pm') return v > 0 ? '+' + v : String(v);
    if (f === 'ip') { const w = Math.floor(v + 1e-6), t = (v - w) * 3; return Math.abs(t - Math.round(t)) < .03 ? `${w}.${Math.round(t)}` : v.toFixed(1); }
    return typeof v === 'number' ? String(Math.round(v * 100) / 100) : String(v);
  }

  // ── aggregate any set of lines of one category into one stat line ──
  const SUMS = {
    bat: ['GP', 'AB', 'H', '2B', 'XBH', 'HR', 'RBI', 'BB', 'HBP', 'SO'],
    pit: ['GP', 'IPd', 'K', 'BB', 'H', 'ER'],
    sk: ['GP', 'G', 'A', 'PTS', 'SHOTS', 'SOG', 'BLK', '+/-', 'PIM'],
    gk: ['GP', 'W', 'L', 'SO', 'SA', 'SV', 'GA'],
    thr: ['GP', 'Throws', 'Outs', 'Flies Allowed', 'Faults', 'Double Faults'],
    fld: ['GP', 'Throws Faced', 'Flies Caught', 'Outs Charged', 'Times Removed', 'False Starts', 'Turned Around'],
    bb: ['GP', 'BF', 'R', 'Out', 'Dot', 'Lo', 'Hi', 'Can', 'BndR'], bw: ['GP', 'Balls', 'RC', 'W', 'Dot', 'Wd'], bf: ['GP', 'CT', 'RO', 'SAV', 'GIV', 'DRP'],
    gd: ['GP', 'DR', 'SDR', 'GRN', 'HIO', 'OUT', 'WTR', 'PUT', 'PM', 'CH', 'CHM', 'DK'], gf: ['GP', 'CAU', 'STP', 'DRP'],
    ss: ['GP', 'SH', 'G', 'SL', 'SLG', 'TH', 'THG', 'A', 'TO'], sg: ['GP', 'GA', 'SV'], sd: ['GP', 'STL', 'BLK'],
  };
  const div = (a, b) => (b > 0 ? a / b : null);
  function agg(cat, lines) {
    const o = { n: lines.length };
    for (const k of SUMS[cat]) o[k] = lines.reduce((t, l) => t + (+l.v[k] || 0), 0);
    if (cat === 'bat') {
      o.PA = o.AB + o.BB + o.HBP;
      o['3B'] = Math.max(0, o.XBH - o['2B'] - o.HR);
      const tb = o.H + o['2B'] + 2 * o['3B'] + 3 * o.HR;
      o.AVG = div(o.H, o.AB); o.OBP = div(o.H + o.BB + o.HBP, o.PA); o.SLG = div(tb, o.AB);
      o.OPS = o.OBP != null && o.SLG != null ? o.OBP + o.SLG : null;
      // OPS+ is the site's own number per season; across seasons it's the PA-weighted average
      const w = lines.filter(l => l.v['OPS+'] != null);
      const wp = w.reduce((t, l) => t + (l.v.AB || 0) + (l.v.BB || 0) + (l.v.HBP || 0), 0);
      o['OPS+'] = lines.length === 1 ? lines[0].v['OPS+'] ?? null : wp ? w.reduce((t, l) => t + l.v['OPS+'] * ((l.v.AB || 0) + (l.v.BB || 0) + (l.v.HBP || 0)), 0) / wp : null;
    } else if (cat === 'pit') {
      o.IP = o.IPd; o.ERA = div(o.ER * 2, o.IPd); o.WHIP = div(o.BB + o.H, o.IPd);
    } else if (cat === 'gk') {
      o['SV%'] = div(o.SV, o.SA); o.GAA = div(o.GA, o.GP || (o.W + o.L));
    } else if (cat === 'thr') {
      const live = o.Throws - o.Faults;
      o['Out Rate'] = div(o.Outs, live); o['Fly Rate'] = div(o['Flies Allowed'], live); o['Fault Rate'] = div(o.Faults, o.Throws);
    } else if (cat === 'fld') {
      o.Opp = o['Flies Caught'] + o['Outs Charged']; o['Catch Rate'] = div(o['Flies Caught'], o.Opp);
    } else if (cat === 'bb') {
      o.SR = div(o.R * 100, o.BF); o.RAvg = o.Out ? o.R / o.Out : null; o.BND = o.Lo + o.Hi + o.Can; o['Dot%'] = div(o.Dot, o.BF);
    } else if (cat === 'bw') {
      o.Econ = div(o.RC * 6, o.Balls); o.BAvg = div(o.RC, o.W); o.BSR = div(o.Balls, o.W); o['Dot%'] = div(o.Dot, o.Balls);
    } else if (cat === 'bf') {
      o.DIS = o.CT + o.RO; o.RS = o.SAV + o.GIV;
    } else if (cat === 'gd') {
      o['DR%'] = div(o.SDR, o.DR); o['PUT%'] = div(o.PM, o.PUT);
    } else if (cat === 'gf') {
      o.CHN = o.CAU + o.STP + o.DRP; o['CT%'] = div(o.CAU, o.CAU + o.DRP);
    } else if (cat === 'ss') {
      o.PTS = o.G + o.A; o['SH%'] = div(o.G, o.SH);
    } else if (cat === 'sg') {
      o.SA = o.SV + o.GA; o['SV%'] = div(o.SV, o.SA);
    }
    return o;
  }

  // ════════════════════════════════════════════════════════════════════
  //  DATA
  // ════════════════════════════════════════════════════════════════════
  const DB = { ready: null, d: null, pool: null, S: {}, P: {}, T: {}, updated: '', listeners: new Set() };
  let readyRes;
  DB.ready = new Promise(r => (readyRes = r));
  async function fetchJSON(url) {
    const r = await fetch(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(url + ' ' + r.status);
    return r.json();
  }
  // Captains' League season names, the way the show says them. A season past the list falls back to "Season N".
  const CL_NICK = { 1: '', 2: 'The Deuce', 3: 'The Deuce 2', 4: 'The Quartet' };
  // season logos (img/); a season with no logo yet shows the WG tile
  const CL_LOGO = { 1: 'img/cl1.png', 2: 'img/cl2.png', 3: 'img/cl3.png' };
  const logoOf = s => (s && s.g === 'CL' && CL_LOGO[s.cl]) || null;
  function clName(s) {
    if (s.g !== 'CL' || !s.cl || s.test) return;
    const sp = SPORTS[s.sp]?.lab || '';
    const nick = CL_NICK[s.cl];
    s.title = s.cl === 1 ? "Captains League" : `Captains League Season ${s.cl}${nick ? ` ‘${nick}’` : ''}`;
    s.short = `${s.cl === 1 ? 'Captains League' : nick || `CL Season ${s.cl}`} · ${sp}`;
    s.full = `${s.title} · ${sp}`;
    s.big = s.cl === 1 ? 'Captains League' : nick || `Season ${s.cl}`;
    s.kicker = s.cl === 1 ? 'Captains League · Season 1' : `Captains League Season ${s.cl}`;
  }
  function index(d) {
    DB.d = d; DB.updated = d.updated;
    DB.P = d.players; DB.T = d.teams; DB.S = {};
    // our own headshots (data/photos.json) fill in players the site has no photo for
    for (const [n, src] of Object.entries(DB.photos || {})) {
      if (n.startsWith('_')) continue;
      const k = Object.keys(d.players).find(k => d.players[k].n.toLowerCase() === n.toLowerCase());
      if (k) d.players[k].img = src;
    }
    // captains: team id -> player id (data/captains.json is keyed by names, the way people write them)
    // DB.CS[season number][team id] = { p, n, nick } · DB.CAPS[key] = one captain across seasons
    DB.CS = {}; DB.CAPS = {};
    const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const cj = DB.capt || {}, nicks = cj.nick || {};
    DB.CL_SPORTS = cj.sports || {};
    const bySeason = cj.seasons || { 0: Object.fromEntries(Object.entries(cj).filter(([k, v]) => !k.startsWith('_') && typeof v === 'string')) };
    for (const [cl, map] of Object.entries(bySeason)) {
      for (const [tn, pn] of Object.entries(map)) {
        const t = Object.keys(d.teams).find(k => norm(d.teams[k].n) === norm(tn) || norm(d.teams[k].n) === norm('The ' + tn));
        const p = Object.keys(d.players).find(k => norm(d.players[k].n) === norm(pn)) || null;
        const key = p || 'n-' + norm(pn), c = { p, n: p ? d.players[p].n : pn, nick: nicks[pn] || '', key };
        c.say = c.nick || c.n;
        (DB.CS[cl] ||= {})[t || 'n-' + norm(tn)] = c;
        const C = (DB.CAPS[key] ||= Object.assign({}, c, { runs: [] }));
        C.runs.push({ cl: +cl, t: t || null, tn });
      }
    }
    d.seasons.forEach((s, i) => { s.i = i; DB.S[s.id] = s; clName(s); });
    // chronology within a league family: CL by year, Battles by number
    for (const s of d.seasons) s.ord = (s.yr || 0) * 100 + (s.num || 0);
    // the abbreviations the site's own stat tables use (KNST, FRZR …), latest event wins
    DB.AB = {};
    for (const s of d.seasons.slice().sort((a, b) => a.ord - b.ord)) for (const [a, t] of Object.entries(s.ab || {})) DB.AB[t] = a;
    DB.byP = {}; DB.byS = {};
    for (const l of d.lines) {
      (DB.byP[l.p] ||= []).push(l);
      (DB.byS[l.s] ||= []).push(l);
    }
    memo.clear();
  }
  let loading = null;
  async function load(onMsg) {
    if (loading) return loading;
    loading = (async () => {
      onMsg && onMsg('loading Warehouse stats');
      for (let i = 0; ; i++) {
        try {
          const [d, pool, capt, photos] = await Promise.all([fetchJSON(DATA_URL), fetchJSON(POOL_URL).catch(() => null), fetchJSON(CAPT_URL).catch(() => ({})), fetchJSON(PHOTO_URL).catch(() => ({}))]);
          DB.capt = capt || {}; DB.photos = photos || {};
          index(d); DB.pool = pool;
          break;
        } catch (e) {
          onMsg && onMsg('stats didn’t load — retrying');
          await new Promise(r => setTimeout(r, Math.min(30000, 3000 * (i + 1))));
        }
      }
      readyRes();
      // keep checking: the scraper commits new numbers through the night of a tournament
      setInterval(async () => {
        try {
          // the scraper only rewrites the file when a number changed, so a new stamp means new stats
          const d = await fetchJSON(DATA_URL);
          if (d.updated !== DB.updated) { index(d); DB.listeners.forEach(f => f(d.updated)); }
        } catch {}
      }, POLL_MS);
    })();
    return loading;
  }
  const onData = f => DB.listeners.add(f);
  const memo = new Map();
  const cached = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };

  // scope: 'cl' | 'wc' | 'ot' | 'all' · season: one id, or null for every season in the scope
  const SCOPES = { cl: 'Captains League', wc: 'Franchise', ot: 'Other events', all: 'Combined' };
  const SCOPE_SHORT = { cl: 'CAPTAINS LEAGUE', wc: 'FRANCHISE', ot: 'OTHER EVENTS', all: 'CL + FRANCHISE' };
  // a whole Captains League season (every sport) is picked as season "cl:3"
  const clNum = S => { const m = /^cl:(\d+)$/.exec(S?.season || ''); return m ? +m[1] : null; };
  const clSeasons = (n, sport) => DB.d.seasons.filter(s => s.g === 'CL' && !s.test && s.cl === n && (!sport || s.sp === sport))
    .sort((a, b) => SPORT_ORDER.indexOf(a.sp) - SPORT_ORDER.indexOf(b.sp));
  const clNums = () => [...new Set([...DB.d.seasons.filter(s => s.g === 'CL' && !s.test && s.cl).map(s => s.cl), ...Object.keys(DB.CL_SPORTS || {}).map(Number)])].sort((a, b) => a - b);
  const clTitle = n => n === 1 ? 'Captains League' : `Captains League Season ${n}${CL_NICK[n] ? ` ‘${CL_NICK[n]}’` : ''}`;
  const clBig = n => n === 1 ? 'Captains League' : CL_NICK[n] || `Season ${n}`;
  const clSports = n => (DB.CL_SPORTS?.[n] || [...new Set(clSeasons(n).map(s => s.sp))]);
  const inScope = (s, scope) => s && !s.test && (scope === 'all' || !scope || s.g === scope.toUpperCase());
  const seasonsIn = (scope, sport) => DB.d.seasons.filter(s => inScope(s, scope) && (!sport || s.sp === sport));
  const latest = list => list.slice().sort((a, b) => b.ord - a.ord || b.i - a.i)[0] || null;
  function scopeSeasons(S) {
    if (S.season && DB.S[S.season]) return [DB.S[S.season]];
    if (clNum(S)) return clSeasons(clNum(S), S.sport || null);
    return seasonsIn(S.scope || 'cl', S.sport || null);
  }
  const sids = S => new Set(scopeSeasons(S).map(s => s.id));
  const scopeKey = S => `${S.season || ''}|${S.scope || 'cl'}|${S.sport || ''}`;
  function scopeLabel(S) {
    if (S.season && DB.S[S.season]) return DB.S[S.season].short.toUpperCase();
    if (clNum(S)) return `${clTitle(clNum(S))}${S.sport ? ' · ' + SPORTS[S.sport].lab : ''}`.toUpperCase();
    return `${SCOPE_SHORT[S.scope || 'cl']}${S.sport ? ' · ' + SPORTS[S.sport].lab.toUpperCase() : ''} · CAREER`;
  }

  const P = id => DB.P[id] || { n: '?', img: null };
  const T = id => DB.T[id] || { n: id || '—', ab: '' };
  // a short tag for a team, for tight spots: its own short name, else letters of its name
  function tAbbr(id) {
    const t = T(id);
    if (t.ab) return t.ab;
    if (DB.AB[id]) return DB.AB[id];
    const w = t.n.replace(/^(The|Team)\s+/i, '').replace(/[^A-Za-z ]/g, '').split(/\s+/).filter(Boolean);
    return (w.length > 1 ? w.map(x => x[0]).join('') : (w[0] || '?').slice(0, 4)).toUpperCase().slice(0, 4);
  }
  const PALETTE = ['#2FB6E0', '#E2574C', '#F2994A', '#27AE60', '#A77BF3', '#F2C94C', '#EB5E9C', '#4F7CFF', '#16A3A3', '#9B7653', '#6FCF97', '#BB6BD9'];
  const hash = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const tColor = id => T(id).c1 || PALETTE[hash(id) % PALETTE.length];
  const NO_FACE = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#1d3350"/><circle cx="60" cy="48" r="24" fill="#3d5878"/><path d="M14 120c3-34 22-50 46-50s43 16 46 50z" fill="#3d5878"/></svg>');
  const face = id => P(id).img || NO_FACE;
  function logoHTML(id, cls = 'lg') {
    if (!id) return `<span class="${cls} mono" style="visibility:hidden"></span>`; // no team (between tournaments): keep the slot
    const t = T(id);
    if (t.logo) return `<img class="${cls}" src="${esc(t.logo)}" alt="">`;
    return `<span class="${cls} mono" style="--tc:${tColor(id)}">${esc(tAbbr(id))}</span>`;
  }
  const faceHTML = (id, cls = 'fc') => `<img class="${cls}${P(id).img ? '' : ' none'}" src="${esc(face(id))}" alt="">`;
  // a team's captain in one season (s = a season, or a season number); no season = the team's latest captain
  function captainOf(tid, s) {
    if (!DB.CS) return null;
    if (s != null) { const n = typeof s === 'number' ? s : s.g === 'CL' ? s.cl : null; return n != null ? DB.CS[n]?.[tid] || null : null; }
    const ns = Object.keys(DB.CS).filter(k => DB.CS[k][tid]).map(Number);
    return ns.length ? DB.CS[Math.max(...ns)][tid] : null;
  }
  const captains = pid => (DB.CAPS?.[pid]?.runs || []).map(r => r.t).filter(Boolean).filter((t, i, a) => a.indexOf(t) === i);
  const capKeyOf = pid => DB.CAPS?.[pid] ? pid : null;
  const firstLast = id => { const p = P(id); return p.l ? { f: p.f, l: p.l } : { f: '', l: p.n }; };

  // every line for a player in a scope, by category
  function playerLines(pid, S) {
    const ok = sids(S);
    return (DB.byP[pid] || []).filter(l => ok.has(l.s));
  }
  function playerAgg(pid, S) {
    return cached(`pa|${pid}|${scopeKey(S)}`, () => {
      const out = {};
      const L = playerLines(pid, S);
      for (const c of CAT_ORDER) { const ls = L.filter(l => l.c === c); if (ls.length) out[c] = agg(c, ls); }
      return out;
    });
  }
  // everyone's line for a category in a scope (the pool for ranks and leaderboards)
  function poolOf(cat, S) {
    return cached(`pool|${cat}|${scopeKey(S)}`, () => {
      const ok = sids(S), by = {};
      for (const sid of ok) for (const l of DB.byS[sid] || []) if (l.c === cat) (by[l.p] ||= []).push(l);
      const one = oneTourney(S);
      const rows = Object.entries(by).map(([p, ls]) => ({ p, a: agg(cat, ls), t: lastTeam(ls, one) }));
      const vols = rows.map(r => r.a[CAT[cat].vol] || 0).sort((a, b) => a - b);
      // qualified = at least 35% of a regular's workload (the 75th-percentile volume) in this pool
      const q = vols.length ? vols[Math.floor(vols.length * .75)] * .35 : 0;
      rows.forEach(r => (r.q = (r.a[CAT[cat].vol] || 0) >= Math.max(q, 1e-9)));
      return rows;
    });
  }
  // a player's team: in a picked season, the team they played for; over a career, only while their latest
  // tournament is still running (between tournaments nobody is on a team)
  function lastTeam(ls, keep) {
    const l = ls.slice().sort((a, b) => (DB.S[b.s]?.ord || 0) - (DB.S[a.s]?.ord || 0) || (DB.S[b.s]?.i || 0) - (DB.S[a.s]?.i || 0))[0];
    if (!l) return null;
    return keep || tourneyLive(DB.S[l.s]) ? l.t : null;
  }
  // a Captains League season counts as one tournament: it's running until every sport in it has a champion
  const tourneyLive = s => !!s && (!s.final || (s.g === 'CL' && s.cl && clSeasons(s.cl).some(x => !x.final)));
  const oneTourney = S => !!(S && ((S.season && DB.S[S.season]) || clNum(S)));
  // rank + percentile for one player's stat inside the pool (rate stats: qualified players only)
  function rankOf(cat, k, pid, S) {
    const M = sm(cat, k);
    const rows = poolOf(cat, S).filter(r => r.a[k] != null && (!M.rate || r.q));
    const me = rows.find(r => r.p === pid);
    // no rank for a count with no good/bad, or for a zero ("leads" with 0 shutouts says nothing)
    if (!me || M.hi == null || (M.hi === 1 && !M.rate && M.f !== 'pm' && !me.a[k])) return null;
    const hi = M.hi;
    const better = rows.filter(r => (hi ? r.a[k] > me.a[k] : r.a[k] < me.a[k])).length;
    const n = rows.length;
    return { rank: better + 1, n, pct: n > 1 ? Math.round(100 * (n - 1 - better) / (n - 1)) : 100, tied: rows.filter(r => r.a[k] === me.a[k]).length > 1 };
  }
  function board(cat, k, S, n = 10) {
    const M = sm(cat, k), hi = M.hi ?? 1;
    return poolOf(cat, S).filter(r => r.a[k] != null && (!M.rate || r.q))
      .sort((a, b) => (hi ? b.a[k] - a.a[k] : a.a[k] - b.a[k]) || (b.a[CAT[cat].vol] || 0) - (a.a[CAT[cat].vol] || 0)).slice(0, n);
  }
  // titles, runner-ups, MVPs, events played
  function honors(pid, S) {
    return cached(`hon|${pid}|${scopeKey(S)}`, () => {
      const L = playerLines(pid, S), seen = new Map();
      for (const l of L) if (!seen.has(l.s)) seen.set(l.s, l.t);
      const out = { events: seen.size, titles: [], runner: [], mvp: [] };
      for (const [sid, tid] of seen) {
        const s = DB.S[sid], st = s.stand.find(x => x.t === tid);
        if (st?.fin === 'Champion') out.titles.push(s);
        if (st?.fin === 'Runner-Up') out.runner.push(s);
      }
      for (const s of scopeSeasons(S)) if (s.mvpId === pid) out.mvp.push(s);
      return out;
    });
  }
  // a player's most recent team (in this scope)
  const teamOf = (pid, S) => playerLines(pid, S).length ? lastTeam(playerLines(pid, S), oneTourney(S)) : lastTeam(DB.byP[pid] || [], false);

  // teams
  function teamSeasons(tid, S) {
    return scopeSeasons(S).filter(s => s.stand.some(x => x.t === tid)).map(s => ({ s, st: s.stand.find(x => x.t === tid) }))
      .sort((a, b) => a.s.ord - b.s.ord || a.s.i - b.s.i);
  }
  function teamRecord(tid, S) {
    const ss = teamSeasons(tid, S);
    return { w: ss.reduce((t, x) => t + x.st.w, 0), l: ss.reduce((t, x) => t + x.st.l, 0), titles: ss.filter(x => x.st.fin === 'Champion'), ru: ss.filter(x => x.st.fin === 'Runner-Up'), n: ss.length, ss };
  }
  function teamPlayers(tid, S) {
    const ok = sids(S), by = {};
    for (const sid of ok) for (const l of DB.byS[sid] || []) if (l.t === tid) (by[l.p] ||= []).push(l);
    return by;
  }
  function h2h(t1, t2, S) {
    const g = [];
    for (const s of scopeSeasons(S)) for (const x of s.games) if ((x.a === t1 && x.h === t2) || (x.a === t2 && x.h === t1)) g.push({ s, x });
    return { g, w1: g.filter(o => o.x.w === t1).length, w2: g.filter(o => o.x.w === t2).length };
  }
  // the season a view needs when the scope is "career": the latest one this player / team played in
  function seasonFor(S, pid, tid) {
    if (S.season && DB.S[S.season]) return DB.S[S.season];
    let list = scopeSeasons(S);
    if (pid) { const mine = new Set((DB.byP[pid] || []).map(l => l.s)); list = list.filter(s => mine.has(s.id)); }
    if (tid) list = list.filter(s => s.stand.some(x => x.t === tid));
    return latest(list.filter(s => s.games.length)) || latest(list);
  }
  function gameLog(pid, s) {
    const rows = [];
    for (const g of s.games) {
      const G = DB.d.games[g.id];
      if (!G) continue;
      for (const [cat, b] of Object.entries(G.box)) {
        const r = b.rows.find(r => r[0] === pid);
        if (!r) continue;
        const tid = s.ab[r[1]] || (DB.T[r[1]] ? r[1] : null);
        const mine = tid === g.a ? 'a' : tid === g.h ? 'h' : null;
        const opp = mine === 'a' ? g.h : mine === 'h' ? g.a : null;
        const us = mine === 'a' ? g.as : g.hs, them = mine === 'a' ? g.hs : g.as;
        rows.push({ g, cat, cols: b.cols, vals: r.slice(2), opp, res: g.w ? (g.w === tid ? 'W' : 'L') : '', score: us != null ? `${us}-${them}` : '' });
      }
    }
    return rows;
  }

  // ════════════════════════════════════════════════════════════════════
  //  VIEWS  (each returns HTML for the body box; c = { S, W, H, slim, ... })
  // ════════════════════════════════════════════════════════════════════
  const empty = (a, b) => `<div class="empty">${esc(a)}${b ? `<small>${esc(b)}</small>` : ''}</div>`;
  const pctCol = p => p == null ? '#5c6f86' : p >= 80 ? '#36c27a' : p >= 60 ? '#7fd3a3' : p > 40 ? '#8aa0b8' : p > 20 ? '#f0a08f' : '#ef5b55';
  const sportTag = sp => `<span class="sp" style="--sc:${SPORTS[sp]?.color || '#888'}">${esc(SPORTS[sp]?.lab || sp)}</span>`;
  const ord = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  const catsFor = (agg, S) => CAT_ORDER.filter(c => agg[c] && (!S.sport || CAT[c].sp === S.sport));
  // which category a single-category view shows: the operator's pick if the player has it, else his main one
  function pickCat(aggs, S) {
    const have = catsFor(aggs, S);
    if (S.cat && have.includes(S.cat)) return S.cat;
    return have.sort((a, b) => (aggs[b].GP || 0) - (aggs[a].GP || 0))[0] || null;
  }

  // ── PLAYER ──
  function vCard(c, pid) {
    const S = c.S;
    if (clNum(S)) return vSeasonCard(c, pid, clNum(S));
    // no sport picked = the basics for every sport; a sport (or one event) = that sport in depth
    if (!S.sport && !(S.season && DB.S[S.season])) return vBasics(c, pid);
    return vDepth(c, pid);
  }
  function vDepth(c, pid) {
    const S = c.S, A = playerAgg(pid, S), H = honors(pid, S), cats = catsFor(A, S).filter(x => !thin(x, A[x]));
    if (!cats.length) return empty('No stats in this scope', 'Try another season, or All events.');
    // a career in one sport also lists every season of it with the finish, so the stat blocks give up some room
    const sp = S.sport || DB.S[S.season]?.sp;
    const evs = sp && !(S.season && DB.S[S.season]) ? sportEvents(pid, S, sp) : [];
    const list = evs.length > 1 && !c.mini;
    const maxCats = list || c.mini ? 2 : c.slim ? 4 : c.H > 560 ? 4 : 3;
    const use = cats.slice(0, maxCats);
    const tiles = c.slim ? (list ? 3 : 4) : list ? 5 : 6;
    const blocks = use.map(cat => {
      const a = A[cat], keys = CAT[cat].key.filter(k => a[k] != null).slice(0, tiles);
      return `<div class="cblk" style="--sc:${SPORTS[CAT[cat].sp].color}"><div class="cbh">${sportTag(CAT[cat].sp)}<b>${esc(CAT[cat].lab)}</b><i>${a.GP || a.n} GP${cat === 'bat' ? ` · ${a.PA} PA` : cat === 'pit' ? ` · ${fmt('IP', a.IP)} IP` : ''}</i></div>` +
        `<div class="tiles" style="--n:${keys.length}">${keys.map(k => {
          const r = rankOf(cat, k, pid, S);
          return `<div class="tile"><span class="v">${fmt(k, a[k])}</span><span class="k">${esc(statLab(k))}</span>` +
            (r ? `<span class="rk" style="--pc:${pctCol(r.pct)}">${r.rank === 1 ? 'LEADS' : ord(r.rank)}${r.rank === 1 && r.tied ? ' (T)' : ''} <em>of ${r.n}</em></span>` : '<span class="rk none">&nbsp;</span>') + '</div>';
        }).join('')}</div></div>`;
    }).join('');
    let sl = '';
    if (list) {
      const n = c.slim ? 4 : c.H > 600 ? 5 : 4, show = evs.slice(-n).reverse();
      sl = `<div class="slist fit" style="--n:${show.length}"><h4>Season by season${evs.length > n ? ` <i>latest ${n} of ${evs.length}</i>` : ''}</h4>` + show.map(e => {
        const cap = e.s.g === 'CL' ? captainOf(e.t, e.s) : null;
 return `<div class="dsr fr${e.st?.fin === 'Champion' ? ' champ' : ''}" style="--tc:${tColor(e.t)}"><span class="sn">${esc(e.s.g === 'CL' && e.s.cl ? clBig(e.s.cl) : (e.s.n || e.s.short).replace(/\s*\(\d{4}\)$/, ''))}</span>` +
          `<span class="tmn">${logoHTML(e.t, 'lgs')}<span><b>${esc(T(e.t).n)}</b><i>${cap ? (cap.p === pid ? 'CAPTAIN' : 'C · ' + esc(cap.say)) : e.s.g === 'CL' ? '' : 'FRANCHISE'}</i></span></span>` +
          `<span class="rec">${finTag(e.st, e.s)}<b>${e.st ? `${e.st.w}-${e.st.l}` : ''}</b></span><div class="bss">${basicsHTML(pid, new Set([e.s.id]), sp, c.slim ? 2 : 3)}</div></div>`;
      }).join('') + '</div>';
    }
    return `<div class="card${list ? ' depth' : ''}${c.slim ? ' slim' : ''}${c.mini ? ' mini' : ''}"><div class="blocks n${use.length}">${blocks}</div>${sl}${c.mini ? '' : `<div class="hons">${honHTML(H, c.slim)}</div>`}</div>`;
  }
  // every event of one sport a player played in this scope, oldest first, with his team and how it finished
  function sportEvents(pid, S, sp) {
    const seen = new Map();
    for (const l of playerLines(pid, S)) if (CAT[l.c]?.sp === sp && !seen.has(l.s)) seen.set(l.s, l.t);
    for (const s of scopeSeasons(S)) {
      if (s.sp !== sp || seen.has(s.id)) continue;
      const R = DB.d.rosters?.[s.id] || {}, t = Object.keys(R).find(t => R[t].includes(pid));
      if (t) seen.set(s.id, t);
    }
    return [...seen].map(([sid, t]) => { const s = DB.S[sid], R = DB.d.rosters?.[sid] || {}; const tt = Object.keys(R).find(x => R[x].includes(pid)) || t; return { s, t: tt, st: s.stand.find(x => x.t === tt) }; })
      .sort((a, b) => (a.s.g === b.s.g ? 0 : a.s.g === 'CL' ? 1 : -1) || a.s.ord - b.s.ord || (a.s.cl || 0) - (b.s.cl || 0));
  }
  function honHTML(H, slim) {
    const list = a => slim || a.length > 3 ? '' : `<em>${a.map(s => esc(s.short)).join(' · ')}</em>`;
    return [
      H.titles.length && `<span class="hon gold">🏆 ${H.titles.length}× CHAMPION${list(H.titles)}</span>`,
      H.mvp.length && `<span class="hon">★ ${H.mvp.length}× MVP${list(H.mvp)}</span>`,
      H.runner.length && `<span class="hon">${H.runner.length}× RUNNER-UP</span>`,
      `<span class="hon dim">${H.events} EVENT${H.events === 1 ? '' : 'S'}</span>`,
    ].filter(Boolean).join('');
  }
  // too small a sample to put on a graphic (a mop-up inning, two balls bowled)
  const thin = (c, a) => !a || (c === 'pit' && a.IP < 1) || (c === 'gk' && a.SA < 5) || (c === 'bw' && a.Balls < 6) || (c === 'sg' && a.SA < 3) || (c === 'sd' && !a.STL && !a.BLK);
  // the handful of numbers that sum up a player in one sport, over a set of events
  function basicsHTML(pid, sidSet, sp, max) {
    const L = (DB.byP[pid] || []).filter(l => sidSet.has(l.s)), out = [];
    for (const c of CAT_ORDER) {
      if (CAT[c].sp !== sp) continue;
      const ls = L.filter(l => l.c === c);
      if (!ls.length) continue;
      const a = agg(c, ls);
      if (thin(c, a)) continue;
      for (const k of CAT[c].basic) if (a[k] != null) out.push(`<span class="bs"><b>${fmt(k, a[k])}</b><i>${esc(sm(c, k).lab)}</i></span>`);
    }
    return out.slice(0, max).join('') || '<span class="bs none">no tracked stats</span>';
  }
  function vBasics(c, pid) {
    const S = c.S, L = playerLines(pid, S), H = honors(pid, S);
    const sps = SPORT_ORDER.filter(sp => L.some(l => CAT[l.c]?.sp === sp));
    if (!sps.length) return empty('No stats in this scope', 'Try another season, or Combined.');
    const rows = sps.map(sp => {
      const ev = new Set(L.filter(l => CAT[l.c].sp === sp).map(l => l.s));
      const ti = H.titles.filter(s => s.sp === sp).length;
      return `<div class="bsr" style="--sc:${SPORTS[sp].color}">${sportTag(sp)}<span class="ev2"><b>${ev.size}</b><i>EVENT${ev.size === 1 ? '' : 'S'}</i></span><span class="ti">${ti ? `🏆${ti > 1 ? ' ' + ti : ''}` : ''}</span><div class="bss">${basicsHTML(pid, ev, sp, c.slim ? 3 : 5)}</div></div>`;
    });
    return `<div class="card basics${c.slim ? ' slim' : ''}${c.mini ? ' mini' : ''}"><div class="bsl" style="--n:${rows.length}">${rows.join('')}</div>${c.mini ? '' : `<div class="hons">${honHTML(H, c.slim)}</div>`}</div>`;
  }

  // ── CAPTAINS LEAGUE: placings, drafts, captains ──
  const FIN_N = { Champion: 1, 'Runner-Up': 2, '3rd': 3, '4th': 4 };
  function finTag(st, s) {
    if (!st) return '<span class="fin">—</span>';
    const n = FIN_N[st.fin] || 0;
    const lab = n === 1 ? '🏆 CHAMPS' : n === 2 ? '2ND' : n === 3 ? '3RD' : n === 4 ? '4TH' : s && !s.final ? 'LIVE' : 'OUT';
    return `<span class="fin f${n}">${lab}</span>`;
  }
  // every Captains League event a player was on a team for (drafted, or captaining)
  function draftsOf(pid) {
    return cached(`dr|${pid}`, () => {
      const out = [];
      for (const s of DB.d.seasons) {
        if (s.g !== 'CL' || s.test || !s.cl) continue;
        const R = DB.d.rosters?.[s.id] || {};
        const tid = Object.keys(R).find(t => R[t].includes(pid)) || (DB.byS[s.id] || []).find(l => l.p === pid)?.t;
        if (!tid) continue;
        const cap = captainOf(tid, s);
        out.push({ s, t: tid, cap, isCap: !!cap && cap.p === pid, st: s.stand.find(x => x.t === tid) });
      }
      return out.sort((a, b) => a.s.cl - b.s.cl || SPORT_ORDER.indexOf(a.s.sp) - SPORT_ORDER.indexOf(b.s.sp));
    });
  }
  const avgFin = list => { const d = list.map(x => FIN_N[x.st?.fin]).filter(Boolean); return d.length ? d.reduce((a, b) => a + b, 0) / d.length : null; };
  // one Captains League season, every sport: which team, whose team, how it went, what he did
  function vSeasonCard(c, pid, n) {
    const D = draftsOf(pid).filter(d => d.s.cl === n), evs = clSeasons(n);
    const sports = clSports(n).filter(sp => !c.S.sport || sp === c.S.sport);
    if (!D.length) return empty(`Not on a team in ${clTitle(n)}`);
    const W = D.reduce((t, d) => t + (d.st?.w || 0), 0), L = D.reduce((t, d) => t + (d.st?.l || 0), 0);
    const ti = D.filter(d => d.st?.fin === 'Champion').length, fi = D.filter(d => FIN_N[d.st?.fin] <= 2).length;
    const rows = sports.map(sp => {
      const d = D.find(x => x.s.sp === sp), ev = evs.find(x => x.sp === sp);
      if (!d) return `<div class="ssr dim">${sportTag(sp)}<span class="tmn"><b>${ev && ev.games.length ? 'Didn’t play' : 'Still to come'}</b></span></div>`;
      return `<div class="ssr${d.st?.fin === 'Champion' ? ' champ' : ''}" style="--tc:${tColor(d.t)}">${sportTag(sp)}<span class="tmn">${logoHTML(d.t, 'lgs')}<span><b>${esc(T(d.t).n)}</b><i>${d.isCap ? 'CAPTAIN' : d.cap ? 'DRAFTED BY ' + esc(d.cap.say) : ''}</i></span></span>` +
        `<span class="rec">${finTag(d.st, d.s)}<b>${d.st ? `${d.st.w}-${d.st.l}` : ''}</b><i>${esc(c.slim ? '' : d.st?.el || '')}</i></span><div class="bss">${basicsHTML(pid, new Set([d.s.id]), sp, c.slim ? 2 : 4)}</div></div>`;
    });
    const tight = c.mini || (c.slim && (c.H - 120) / Math.max(1, rows.length) < 140);
    return `<div class="card season${c.slim ? ' slim' : ''}${tight ? ' mini' : ''}"><div class="tsum"><div><b>${D.length}</b><i>EVENTS</i></div><div><b>${W}-${L}</b><i>RECORD</i></div><div><b>${fi}</b><i>FINALS</i></div><div class="${ti ? 'gold' : ''}"><b>${ti}</b><i>TITLE${ti === 1 ? '' : 'S'}</i></div></div>` +
      `<div class="ssl" style="--n:${rows.length}">${rows.join('')}</div></div>`;
  }
  // the draft tab: where he went, who took him, how it turned out
  function draftFacts(pid) {
    const D = draftsOf(pid), picks = D.filter(d => !d.isCap);
    const by = {};
    for (const d of picks) if (d.cap) { const k = d.cap.key; (by[k] ||= { cap: d.cap, n: 0, ti: 0 }); by[k].n++; if (d.st?.fin === 'Champion') by[k].ti++; }
    const capList = Object.values(by).sort((a, b) => b.n - a.n || b.ti - a.ti);
    const mates = {};
    for (const d of picks) for (const p of DB.d.rosters?.[d.s.id]?.[d.t] || []) if (p !== pid && p !== d.cap?.p) mates[p] = (mates[p] || 0) + 1;
    const mate = Object.entries(mates).sort((a, b) => b[1] - a[1])[0];
    const pool = poolRows().find(r => pidByName(r.n) === pid);
    const sp = {};
    for (const d of picks) if (FIN_N[d.st?.fin]) (sp[d.s.sp] ||= []).push(FIN_N[d.st.fin]);
    const best = Object.entries(sp).filter(([, v]) => v.length > 1).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length]).sort((a, b) => a[1] - b[1])[0];
    const facts = [];
    if (capList[0] && capList[0].n > 1) facts.push(`Drafted by <b>${esc(capList[0].cap.say)}</b> ${capList[0].n} times${capList[0].ti ? ` · ${capList[0].ti} title${capList[0].ti > 1 ? 's' : ''} together` : ''}`);
    if (capList.length > 1) facts.push(`Played for <b>${capList.length}</b> different captains`);
    if (pool) facts.push(`Avg pick <b>${pool.pick.toFixed(1)}</b> · <b>${pool.r1}</b> first-rounder${pool.r1 === 1 ? '' : 's'} · highest #${pool.high}`);
    if (mate && mate[1] > 1) facts.push(`Most-shared roster: <b>${esc(P(mate[0]).n)}</b> (${mate[1]} events)`);
    if (best) facts.push(`Best sport: <b>${esc(SPORTS[best[0]].lab)}</b> · avg finish ${best[1].toFixed(2)}`);
    const cap = D.filter(d => d.isCap);
    if (cap.length) facts.push(`Captained <b>${cap.length}</b> event${cap.length > 1 ? 's' : ''} · ${cap.filter(d => d.st?.fin === 'Champion').length} title${cap.filter(d => d.st?.fin === 'Champion').length === 1 ? '' : 's'}`);
    return { D, picks, capList, facts, pool };
  }
  function vDraft(c, pid) {
    const F = draftFacts(pid), P2 = F.picks;
    if (!F.D.length) return empty('Never on a Captains League team', 'The draft tab covers Captains League Seasons 1–4.');
    const ti = P2.filter(d => d.st?.fin === 'Champion').length, fi = P2.filter(d => FIN_N[d.st?.fin] <= 2).length, af = avgFin(P2);
    const mx = Math.max(1, ...F.capList.map(x => x.n));
    // how much fits: two columns between the cams; one stacked column in the All-JM column
    let nCap = 4, nFact = 5, nEv;
    if (!c.slim) nEv = clamp(Math.floor((c.H - 150) / 46), 3, 10);
    else {
      let b = c.H - 66 - 40;
      nCap = c.H > 620 ? 3 : c.H > 440 ? 2 : 0; b -= nCap ? 26 + nCap * 54 : 0;
      nFact = c.H > 720 ? 2 : 0; b -= nFact ? 26 + nFact * 52 : 0;
      nEv = clamp(Math.floor((b - 26) / 46), 1, 10);
    }
    const caps = F.capList.slice(0, nCap).map(x => `<div class="dcap fr">${x.cap.p ? faceHTML(x.cap.p, 'fcs') : `<img class="fcs none" src="${NO_FACE}" alt="">`}<span><b>${esc(x.cap.say)}</b><i class="bar"><u style="width:${(x.n / mx) * 100}%"></u></i></span><em>${x.n}×${x.ti ? ` <small>🏆${x.ti}</small>` : ''}</em></div>`).join('');
    const list = F.D.slice().reverse().slice(0, nEv).map(d => `<div class="dev fr${d.st?.fin === 'Champion' ? ' champ' : ''}"><span class="sn">${esc(clBig(d.s.cl))}</span>${sportTag(d.s.sp)}<span class="tmn">${logoHTML(d.t, 'lgs')}<span><b>${esc(T(d.t).n)}</b><i>${d.isCap ? 'CAPTAIN' : d.cap ? 'C · ' + esc(d.cap.say) : ''}</i></span></span>${finTag(d.st, d.s)}</div>`).join('');
    return `<div class="draft${c.slim ? ' slim' : ''}"><div class="tsum"><div><b>${P2.length}</b><i>TIMES DRAFTED</i></div><div class="${ti ? 'gold' : ''}"><b>${ti}</b><i>TITLE${ti === 1 ? '' : 'S'}</i></div><div><b>${fi}</b><i>FINALS</i></div><div><b>${af == null ? '—' : af.toFixed(2)}</b><i>AVG FINISH</i></div></div>` +
      `<div class="dcols">${nCap || nFact ? `<div class="dl fit">${nCap ? `<h4>Drafted by</h4>${caps || '<p class="foot">Only ever a captain</p>'}` : ''}${nFact ? `<h4>Fun facts</h4><ul class="facts">${F.facts.slice(0, nFact).map(x => `<li class="fr">${x}</li>`).join('')}</ul>` : ''}</div>` : ''}<div class="dr fit" data-total="${F.D.length}" data-lab="events"><h4><span class="fitc">${F.D.length > nEv ? `Latest ${nEv} of ${F.D.length} events` : 'Every event'}</span></h4>${list}</div></div></div>`;
  }

  function capStats(key) {
    return cached(`cap|${key}`, () => {
      const C = DB.CAPS[key], ev = [], picks = {};
      for (const r of C.runs) {
        if (!r.t) { ev.push({ cl: r.cl, s: null, t: null, st: null, tn: r.tn }); continue; }
        let any = false;
        for (const s of clSeasons(r.cl)) {
          const st = s.stand.find(x => x.t === r.t);
          if (!st) continue;
          any = true;
          ev.push({ cl: r.cl, s, t: r.t, st });
          for (const p of DB.d.rosters?.[s.id]?.[r.t] || []) if (p !== C.p) (picks[p] ||= []).push({ s, t: r.t, st });
        }
        if (!any) ev.push({ cl: r.cl, s: null, t: r.t, st: null }); // a season still to be played
      }
      const real = ev.filter(e => e.st);
      return {
        C, ev, W: real.reduce((t, e) => t + e.st.w, 0), L: real.reduce((t, e) => t + e.st.l, 0),
        titles: real.filter(e => e.st.fin === 'Champion'), finals: real.filter(e => FIN_N[e.st.fin] <= 2), avg: avgFin(real),
        seasons: [...new Set(C.runs.map(r => r.cl))],
        picks: Object.entries(picks).map(([p, l]) => ({ p, n: l.length, ti: l.filter(x => x.st.fin === 'Champion').length })).sort((a, b) => b.n - a.n || b.ti - a.ti || P(a.p).n.localeCompare(P(b.p).n)),
      };
    });
  }
  // the newest Captains League season with a game played
  const latestCl = () => clNums().filter(n => clSeasons(n).some(s => s.games.length)).slice(-1)[0] || clNums().slice(-1)[0] || null;
  const capList = () => Object.keys(DB.CAPS || {}).map(capStats).sort((a, b) => b.titles.length - a.titles.length || (a.avg ?? 9) - (b.avg ?? 9) || b.seasons.length - a.seasons.length);
  const capFace = (C, cls = 'fcs') => C.p ? faceHTML(C.p, cls) : `<img class="${cls} none" src="${NO_FACE}" alt="">`;
  function vCapBoard(c) {
    const L = capList();
    if (!L.length) return empty('No captains on file', 'data/captains.json');
    const rh = Math.floor((c.H - 64) / Math.max(L.length, 5));
    return `<div class="capb${c.slim ? ' slim' : ''}" style="--rh:${rh}px"><div class="rkh"><b>The captains</b><i>${c.slim ? 'TITLES · AVG FINISH' : 'TITLES · FINALS · RECORD · AVG FINISH · PICKED MOST'}</i></div>` + L.map(x => {
      const top = x.picks[0];
      const teams = [...new Set(x.ev.map(e => e.t).filter(Boolean))];
      return `<div class="cbr">${capFace(x.C)}<span class="pn"><b>${esc(x.C.say)}</b><i>${teams.map(t => logoHTML(t, 'lgx')).join('')}S${x.seasons.join(', ')}</i></span>` +
        `<span class="cv gold"><b>${x.titles.length}</b><i>TITLES</i></span>${c.slim ? '' : `<span class="cv"><b>${x.finals.length}</b><i>FINALS</i></span><span class="cv"><b>${x.W}-${x.L}</b><i>RECORD</i></span>`}<span class="cv"><b>${x.avg == null ? '—' : x.avg.toFixed(2)}</b><i>AVG FIN</i></span>` +
        (c.slim ? '' : `<span class="pk">${top ? faceHTML(top.p, 'fcx') + `<b>${esc(P(top.p).n)}</b><i>${top.n}×</i>` : ''}</span>`) + '</div>';
    }).join('') + '</div>';
  }
  function vCapCard(c, key) {
    if (!DB.CAPS?.[key]) return empty('Pick a captain');
    const x = capStats(key), byCl = {};
    for (const e of x.ev) (byCl[e.cl] ||= []).push(e);
    let nS = 9, nP = c.slim ? 4 : 7;
    if (c.slim) { nS = clamp(Math.floor((c.H - 132) / 92), 1, 4); const b = c.H - 132 - nS * 92; nP = b > 110 ? Math.floor((b - 26) / 54) : 0; }
    const rows = Object.keys(byCl).map(Number).sort((a, b) => b - a).slice(0, nS).map(cl => {
      const es = byCl[cl], t = es.find(e => e.t)?.t;
      const chips = clSports(cl).map(sp => { const e = es.find(e => e.s?.sp === sp); return `<span class="cc">${sportTag(sp)}${e ? finTag(e.st, e.s) : '<span class="fin">—</span>'}</span>`; }).join('');
      return `<div class="csr fr">${CL_LOGO[cl] ? `<img class="cll" src="${CL_LOGO[cl]}" alt="">` : t ? logoHTML(t, 'lgs') : ''}<span class="sn"><b>${esc(clBig(cl))}</b><i>${esc(t ? T(t).n : es[0].tn)}</i></span><span class="ccs">${chips}</span></div>`;
    }).join('');
    const mx = Math.max(1, ...x.picks.map(p => p.n));
    const picks = x.picks.slice(0, nP).map(p => `<div class="dcap fr">${faceHTML(p.p, 'fcs')}<span><b>${esc(P(p.p).n)}</b><i class="bar"><u style="width:${(p.n / mx) * 100}%"></u></i></span><em>${p.n}×${p.ti ? ` <small>🏆${p.ti}</small>` : ''}</em></div>`).join('');
    return `<div class="draft capc${c.slim ? ' slim' : ''}"><div class="tsum"><div><b>${x.seasons.length}</b><i>SEASONS</i></div><div class="${x.titles.length ? 'gold' : ''}"><b>${x.titles.length}</b><i>TITLES</i></div><div><b>${x.W}-${x.L}</b><i>RECORD</i></div><div><b>${x.avg == null ? '—' : x.avg.toFixed(2)}</b><i>AVG FINISH</i></div></div>` +
      `<div class="dcols"><div class="dr fit"><h4>Season by season</h4>${rows}</div>${nP ? `<div class="dl fit"><h4>Picked most</h4>${picks || '<p class="foot">No drafts yet</p>'}</div>` : ''}</div></div>`;
  }
  function vCapSeason(c, n) {
    if (!n) return empty('Pick a Captains League season');
    const teams = Object.entries(DB.CS?.[n] || {}), sps = clSports(n), evs = clSeasons(n);
    if (!teams.length) return empty(`No captains on file for ${clTitle(n)}`);
    const rowsData = teams.map(([t, cap]) => { const es = evs.map(s => ({ s, st: s.stand.find(x => x.t === t) })).filter(e => e.st); return { t, cap, es, ti: es.filter(e => e.st.fin === 'Champion').length, avg: avgFin(es) }; })
      .sort((a, b) => b.ti - a.ti || (a.avg ?? 9) - (b.avg ?? 9));
    const head = `<tr class="cath"><td class="l">Captain</td>${sps.map(sp => `<td>${sportTag(sp)}</td>`).join('')}<td>🏆</td></tr>`;
    const body = rowsData.map(r => `<tr><td class="l"><span class="tmn">${capFace(r.cap)}${DB.T[r.t] ? logoHTML(r.t, 'lgs') : ''}<span><b>${esc(r.cap.say)}</b><i>${esc(DB.T[r.t] ? T(r.t).n : '')}</i></span></span></td>` +
      sps.map(sp => { const e = r.es.find(e => e.s.sp === sp); return `<td>${e ? finTag(e.st, e.s) + `<small>${e.st.w}-${e.st.l}</small>` : '<span class="fin">—</span>'}</td>`; }).join('') + `<td class="${r.ti ? 'win' : ''}">${r.ti}</td></tr>`).join('');
    const fs = clamp(Math.floor((c.H - 90) / (rowsData.length + 1) * .3), 15, 30);
    return `<div class="cseas${c.slim ? ' slim' : ''}" style="--fs:${fs}px"><div class="rkh"><b>${esc(clTitle(n))}</b><i>${sps.length} SPORTS · 4 CAPTAINS</i></div><table>${head}${body}</table></div>`;
  }
  function vRanks(c, pid) {
    const S = c.S, A = playerAgg(pid, S), cat = pickCat(A, S);
    if (!cat) return empty('No stats in this scope');
    const a = A[cat];
    const keys = CAT[cat].ranks.filter(k => a[k] != null);
    const rows = keys.map(k => ({ k, r: rankOf(cat, k, pid, S) })).filter(x => x.r);
    const q = poolOf(cat, S).find(r => r.p === pid)?.q;
    const n = poolOf(cat, S).filter(r => r.q).length;
    return `<div class="ranks"><div class="rkh">${sportTag(CAT[cat].sp)}<b>${esc(CAT[cat].lab)} percentiles</b><i>${q ? `vs ${n} qualified` : `<u>NOT QUALIFIED</u> · rates vs ${n} qualified`}</i></div>` +
      `<div class="rkl" style="--n:${rows.length}">${rows.map(({ k, r }) =>
        `<div class="rkr"><span class="k">${esc(sm(cat, k).long)}</span><span class="bar"><i style="width:${Math.max(4, r.pct)}%;--pc:${pctCol(r.pct)}"></i><b style="left:${Math.max(4, r.pct)}%;--pc:${pctCol(r.pct)}">${r.pct}</b></span><span class="v">${fmt(k, a[k])}</span><span class="r">${ord(r.rank)}/${r.n}</span></div>`).join('')}</div></div>`;
  }
  function vYears(c, pid) {
    const S = c.S, A = playerAgg(pid, S), cat = pickCat(A, S);
    if (!cat) return empty('No stats in this scope');
    const keys = c.W < 620 ? CAT[cat].narrow.slice(0, 4) : c.W < 800 ? CAT[cat].narrow : CAT[cat].table;
    const L = playerLines(pid, S).filter(l => l.c === cat).sort((a, b) => DB.S[a.s].g.localeCompare(DB.S[b.s].g) || DB.S[a.s].ord - DB.S[b.s].ord || DB.S[a.s].i - DB.S[b.s].i);
    let rows = L.map(l => ({ s: DB.S[l.s], t: l.t, a: agg(cat, [l]) }));
    const tot = A[cat];
    const fs = Math.min(clamp(Math.floor((c.H - 90) / (rows.length + 2) * .55), 15, 40), Math.floor(c.W / ((keys.length + 3) * 2.9)));
    // only as many seasons as fit; the latest ones win, the total still counts them all
    const fit = Math.max(1, Math.floor((c.H - 60 - fs * 3.4) / (fs * 1.62)) - 1);
    const cut = rows.length > fit ? rows.length - fit : 0;
    rows = rows.slice(cut);
    const evLab = s => s.g === 'CL' && s.cl ? clBig(s.cl) : (s.n || s.short).replace(/\s*\(\d{4}\)$/, '');
    return `<div class="tbl fit" data-from="start" style="--fs:${fs}px"><div class="rkh">${sportTag(CAT[cat].sp)}<b>${esc(CAT[cat].lab)} · season by season</b></div><table><thead><tr><th class="l">Event</th><th></th>${keys.map(k => `<th>${esc(statLab(k))}</th>`).join('')}</tr></thead><tbody>` +
      rows.map(r => `<tr class="fr"><td class="l"><span class="evl">${esc(S.sport || clNum(S) ? evLab(r.s) : r.s.short)}</span></td><td class="tm">${logoHTML(r.t, 'lgs')}</td>${keys.map(k => `<td>${fmt(k, r.a[k])}</td>`).join('')}</tr>`).join('') +
      (rows.length + cut > 1 ? `<tr class="tot"><td class="l">Total${cut ? ` <small>(${rows.length + cut})</small>` : ''}</td><td></td>${keys.map(k => `<td>${fmt(k, tot[k])}</td>`).join('')}</tr>` : '') + '</tbody></table></div>';
  }
  function vLog(c, pid) {
    const S = c.S, s = seasonFor(S, pid);
    if (!s) return empty('No games in this scope');
    const rows = gameLog(pid, s);
    if (!rows.length) return empty(`No box scores for ${s.short}`);
    const cats = [...new Set(rows.map(r => r.cat))];
    const cat = S.cat && cats.includes(S.cat) ? S.cat : cats.sort((a, b) => rows.filter(r => r.cat === b).length - rows.filter(r => r.cat === a).length)[0];
    let R = rows.filter(r => r.cat === cat);
    const cols = R[0].cols.filter(k => !/rate/i.test(k) || c.W > 800).slice(0, c.W < 620 ? 4 : c.W < 800 ? 5 : 9);
    const fs = Math.min(clamp(Math.floor((c.H - 90) / (R.length + 2) * .55), 15, 38), Math.floor(c.W / ((cols.length + 4) * 2.9)));
    R = R.slice(-Math.max(1, Math.floor((c.H - 60 - fs * 2) / (fs * 1.62))));
    return `<div class="tbl fit" data-from="start" style="--fs:${fs}px"><div class="rkh">${sportTag(s.sp)}<b>${esc(s.short)} · ${esc(CAT[cat].lab)} game log</b></div><table><thead><tr><th class="l">Opp</th><th>Res</th>${cols.map(k => `<th>${esc(statLab(k))}</th>`).join('')}</tr></thead><tbody>` +
      R.map(r => `<tr class="fr"><td class="l tmn"><span class="tmw">${r.opp ? logoHTML(r.opp, 'lgs') + esc(tAbbr(r.opp)) : '—'}</span></td><td class="gres ${r.res}">${r.res} ${esc(r.score)}</td>${cols.map(k => `<td>${fmt(k, r.vals[r.cols.indexOf(k)])}</td>`).join('')}</tr>`).join('') +
      '</tbody></table></div>';
  }
  // head to head: one stat per row, the better number lit
  function vTape(c, p1, p2) {
    const S = c.S, A = playerAgg(p1, S), B = playerAgg(p2, S);
    const cats = CAT_ORDER.filter(x => A[x] && B[x] && (!S.sport || CAT[x].sp === S.sport));
    if (!cats.length) return `<div class="duoq">${['a', 'b'].map((_, i) => `<div>${vCard(Object.assign({}, c, { W: c.W / 2, slim: true }), i ? p2 : p1)}</div>`).join('')}</div>`;
    const per = c.slim ? 4 : cats.length > 2 ? 4 : 6;
    const rows = [];
    const ln = p => esc((P(p).l || P(p).n).toUpperCase());
    for (const cat of cats.slice(0, c.slim ? 3 : 4)) {
      // every block says whose column is whose
      rows.push(`<tr class="cath"><td class="a">${ln(p1)}</td><td>${sportTag(CAT[cat].sp)} ${esc(CAT[cat].lab)}</td><td class="b">${ln(p2)}</td></tr>`);
      for (const k of CAT[cat].key.slice(0, per)) {
        const a = A[cat][k], b = B[cat][k], hi = sm(cat, k).hi;
        const wa = hi != null && a != null && b != null && (hi ? a > b : a < b), wb = hi != null && a != null && b != null && (hi ? b > a : b < a);
        rows.push(`<tr><td class="a${wa ? ' win' : ''}">${fmt(k, a)}</td><td class="k">${esc(sm(cat, k).long)}</td><td class="b${wb ? ' win' : ''}">${fmt(k, b)}</td></tr>`);
      }
    }
    const fs = clamp(Math.floor((c.H - 84) / rows.length * .62), 15, 34);
    return `<div class="tape" style="--fs:${fs}px">${whoStrip(p1, p2, 'p')}<table>${rows.join('')}</table></div>`;
  }

  // the names over the two columns of a head to head, faces out at each edge
  function whoStrip(a, b, kind) {
    const side = (id, cls) => kind === 'p'
      ? `<span class="${cls}">${faceHTML(id, 'fcs')}<b>${esc(P(id).n)}</b></span>`
      : `<span class="${cls}">${logoHTML(id, 'lgs')}<b>${esc(T(id).n)}</b></span>`;
    return `<div class="who">${side(a, 'a')}<i>VS</i>${side(b, 'b')}</div>`;
  }

  // ── TEAM ──
  function vTeamCard(c, tid) {
    const S = c.S, R = teamRecord(tid, S);
    if (!R.n) return empty('No events in this scope');
    const by = teamPlayers(tid, S);
    const top = [];
    for (const cat of CAT_ORDER) {
      if (S.sport && CAT[cat].sp !== S.sport) continue;
      const k = CAT[cat].key[0];
      const rows = Object.entries(by).map(([p, ls]) => ({ p, a: agg(cat, ls.filter(l => l.c === cat)) })).filter(r => r.a.n && r.a[k] != null && (!sm(cat, k).rate || (r.a[CAT[cat].vol] || 0) >= 3));
      const hi = sm(cat, k).hi ?? 1;
      rows.sort((a, b) => hi ? b.a[k] - a.a[k] : a.a[k] - b.a[k]);
      if (rows[0]) top.push({ cat, k, r: rows[0] });
    }
    const list = R.ss.slice(-(c.slim ? 7 : 8));
    const cs = seasonFor(S, null, tid), cap = captainOf(tid, cs && cs.g === 'CL' ? cs : undefined);
    return `<div class="tcard${c.slim ? ' slim' : ''}">${cap ? `<div class="capt">${cap.p ? faceHTML(cap.p, 'fcs') : ''}<i>CAPTAIN</i><b>${esc(cap.say)}</b></div>` : ''}<div class="tsum"><div><b>${R.w}-${R.l}</b><i>RECORD</i></div><div><b>${R.titles.length}</b><i>TITLE${R.titles.length === 1 ? '' : 'S'}</i></div><div><b>${R.ru.length}</b><i>RUNNER-UP</i></div><div><b>${R.n}</b><i>EVENTS</i></div></div>` +
      `<div class="tcols"><div class="tev"><h4>Event by event</h4>${list.map(x => `<div class="ev${x.st.fin === 'Champion' ? ' champ' : ''}">${sportTag(x.s.sp)}<span>${esc(x.s.short)}</span><b>${x.st.w}-${x.st.l}</b><em>${esc(x.st.fin || '')}</em></div>`).join('')}</div>` +
      `<div class="ttop"><h4>Best by category</h4>${top.slice(0, c.slim ? 4 : 6).map(x => `<div class="tp">${faceHTML(x.r.p, 'fcs')}<span><b>${esc(P(x.r.p).n)}</b><i>${esc(CAT[x.cat].lab)}</i></span><em>${fmt(x.k, x.r.a[x.k])}<small>${esc(statLab(x.k))}</small></em></div>`).join('')}</div></div></div>`;
  }
  function vStandings(c, s) {
    if (!s) return empty('Pick a season');
    // champion, runner-up, then win pct (the site lists teams in entry order)
    const fr = x => FIN_N[x.fin] || 5;
    const rows = s.stand.slice().sort((a, b) => fr(a) - fr(b) || b.w / Math.max(1, b.w + b.l) - a.w / Math.max(1, a.w + a.l) || b.w - a.w);
    const fs = Math.min(clamp(Math.floor((c.H - 60) / (rows.length + 1) * .5), 18, 40), Math.floor(c.W / 20));
    return `<div class="stand" style="--fs:${fs}px"><div class="rkh">${sportTag(s.sp)}<b>${esc(s.short)} standings</b><i>${s.final ? 'FINAL' : 'LIVE'}</i></div>` +
      rows.map((x, i) => `<div class="sr${x.fin === 'Champion' ? ' champ' : ''}"><span class="n">${i + 1}</span>${logoHTML(x.t)}<span class="tn">${esc(T(x.t).n)}${captainOf(x.t, s) ? `<small>C · ${esc(captainOf(x.t, s).say)}</small>` : ''}</span><b>${x.w}-${x.l}</b><em>${esc(x.fin && x.fin !== '—' ? x.fin : '')}</em></div>`).join('') + '</div>';
  }
  function vResults(c, s, tid) {
    if (!s) return empty('Pick a season');
    let g = s.games.slice();
    if (tid) g = g.filter(x => x.a === tid || x.h === tid);
    if (!g.length) return empty('No games yet', s.short);
    const max = c.slim ? 12 : c.W > 900 ? 16 : 10;
    g = g.slice(-max);
    const two = !c.slim && g.length > 8 && c.W > 900;
    const per = two ? Math.ceil(g.length / 2) : g.length;
    const fs = clamp(Math.floor((c.H - 60) / (per + .5) * .42), 15, 30);
    const row = x => `<div class="gm"><span class="gn">G${x.n}</span><span class="gt${x.w === x.a ? ' w' : ''}">${logoHTML(x.a, 'lgs')}${esc(tAbbr(x.a))}</span><b>${x.as ?? '—'}</b><i>–</i><b>${x.hs ?? '—'}</b><span class="gt r${x.w === x.h ? ' w' : ''}">${esc(tAbbr(x.h))}${logoHTML(x.h, 'lgs')}</span></div>`;
    return `<div class="res" style="--fs:${fs}px"><div class="rkh">${sportTag(s.sp)}<b>${esc(s.short)} results</b>${tid ? `<i>${esc(T(tid).n)}</i>` : ''}</div><div class="gms${two ? ' two' : ''}" style="grid-template-rows:repeat(${per},1fr)">${g.map(row).join('')}</div></div>`;
  }
  function vTeamLeaders(c, tid) {
    const S = c.S, by = teamPlayers(tid, S);
    const cats = CAT_ORDER.filter(cat => (!S.sport || CAT[cat].sp === S.sport) && Object.values(by).some(ls => ls.some(l => l.c === cat)));
    if (!cats.length) return empty('No player stats in this scope');
    const boxes = [];
    for (const cat of cats) {
      for (const k of CAT[cat].key.slice(0, cat === 'bat' || cat === 'sk' ? 2 : 1)) {
        const hi = sm(cat, k).hi ?? 1;
        const rows = Object.entries(by).map(([p, ls]) => ({ p, a: agg(cat, ls.filter(l => l.c === cat)) })).filter(r => r.a.n && r.a[k] != null && (!sm(cat, k).rate || (r.a[CAT[cat].vol] || 0) >= 3))
          .sort((a, b) => hi ? b.a[k] - a.a[k] : a.a[k] - b.a[k]).slice(0, 3);
        if (rows.length) boxes.push({ cat, k, rows });
      }
    }
    const use = boxes.slice(0, c.mini ? 2 : c.slim ? 4 : 6);
    return `<div class="lead${c.slim ? ' slim' : ''}" style="--n:${use.length}">${use.map(b => `<div class="lb" style="--sc:${SPORTS[CAT[b.cat].sp].color}"><h4>${esc(sm(b.cat, b.k).long)}<i>${esc(CAT[b.cat].lab)}</i></h4>${b.rows.map((r, i) => `<div class="lr${i ? '' : ' top'}">${faceHTML(r.p, 'fcs')}<span>${esc(P(r.p).n)}</span><b>${fmt(b.k, r.a[b.k])}</b></div>`).join('')}</div>`).join('')}</div>`;
  }
  function vTeamH2H(c, t1, t2) {
    const S = c.S, A = teamRecord(t1, S), B = teamRecord(t2, S), H = h2h(t1, t2, S);
    const rows = [['Record', `${A.w}-${A.l}`, `${B.w}-${B.l}`, A.w / Math.max(1, A.w + A.l), B.w / Math.max(1, B.w + B.l)], ['Titles', A.titles.length, B.titles.length, A.titles.length, B.titles.length],
      ['Runner-up', A.ru.length, B.ru.length, A.ru.length, B.ru.length], ['Events', A.n, B.n, null, null], ['Head to head', H.w1, H.w2, H.w1, H.w2]];
    const last = H.g.slice(-6);
    return `<div class="tape tt">${whoStrip(t1, t2, 't')}<table>${rows.map(([k, a, b, va, vb]) => `<tr><td class="a${va != null && va > vb ? ' win' : ''}">${a}</td><td class="k">${k}</td><td class="b${vb != null && vb > va ? ' win' : ''}">${b}</td></tr>`).join('')}</table>` +
      (last.length ? `<div class="hh"><h4>Meetings</h4>${last.map(o => { const f = o.x.a === t1, s1 = f ? o.x.as : o.x.hs, s2 = f ? o.x.hs : o.x.as;
        return `<div class="gm"><span class="gn">${esc(o.s.short)}</span><span class="gt${o.x.w === t1 ? ' w' : ''}">${esc(tAbbr(t1))}</span><b>${s1}</b><i>–</i><b>${s2}</b><span class="gt r${o.x.w === t2 ? ' w' : ''}">${esc(tAbbr(t2))}</span></div>`; }).join('')}</div>` : '') + '</div>';
  }

  // ── LEAGUE ──
  function statChoice(S) {
    const [cat, k] = (S.stat || '').split(':');
    if (CAT[cat] && STAT[k] && (!S.sport || CAT[cat].sp === S.sport)) return [cat, k];
    const c0 = CAT_ORDER.find(x => !S.sport || CAT[x].sp === S.sport);
    return [c0, CAT[c0].key[0]];
  }
  function vBoard(c) {
    const S = c.S, [cat, k] = statChoice(S), n = c.slim ? 8 : clamp(Math.floor((c.H - 60) / 58), 5, 10);
    const rows = board(cat, k, S, n);
    if (!rows.length) return empty('No qualified players', 'Try a wider scope.');
    const M = sm(cat, k), vals = rows.map(r => r.a[k]), hi = M.hi ?? 1;
    // bars run from the 10th-best on the board (short) to the leader (full), whichever way is good
    const mn = Math.min(...vals), mx = Math.max(...vals);
    const w = v => mx === mn ? 100 : hi ? 22 + 78 * (v - mn) / (mx - mn) : 22 + 78 * (mx - v) / (mx - mn);
    const rh = Math.floor((c.H - 64) / n);
    return `<div class="board" style="--rh:${rh}px"><div class="rkh">${sportTag(CAT[cat].sp)}<b>${esc(M.long)}</b><i>${M.rate ? 'QUALIFIED · ' : ''}${esc(CAT[cat].lab)}</i></div>` +
      rows.map((r, i) => `<div class="br${i ? '' : ' top'}"><span class="n">${i + 1}</span>${faceHTML(r.p, 'fcs')}<span class="pn">${esc(P(r.p).n)}</span>${logoHTML(r.t, 'lgs')}<span class="bar"><i style="width:${clamp(w(r.a[k]), 8, 100)}%;--sc:${SPORTS[CAT[cat].sp].color}"></i></span><b>${fmt(k, r.a[k])}</b></div>`).join('') + '</div>';
  }
  function vLeaders(c) {
    const S = c.S;
    const sp = S.sport || 'blitz';
    const cats = CAT_ORDER.filter(x => CAT[x].sp === sp);
    const boxes = [];
    for (const cat of cats) for (const k of CAT[cat].key.slice(0, c.slim ? 2 : 3)) { const r = board(cat, k, S, 3); if (r.length) boxes.push({ cat, k, rows: r }); }
    if (!boxes.length) return empty(`No ${SPORTS[sp].lab} stats in this scope`);
    const use = boxes.slice(0, c.slim ? 4 : 6);
    return `<div class="lead${c.slim ? ' slim' : ''}" style="--n:${use.length}">${use.map(b => `<div class="lb" style="--sc:${SPORTS[sp].color}"><h4>${esc(sm(b.cat, b.k).long)}<i>${esc(CAT[b.cat].lab)}</i></h4>${b.rows.map((r, i) => `<div class="lr${i ? '' : ' top'}">${faceHTML(r.p, 'fcs')}<span>${esc(P(r.p).n)}</span><b>${fmt(b.k, r.a[b.k])}</b></div>`).join('')}</div>`).join('')}</div>`;
  }
  function vChamps(c) {
    const S = c.S;
    const list = seasonsIn(S.scope || 'cl', S.sport || null).filter(s => s.stand.length).sort((a, b) => b.ord - a.ord || b.i - a.i).slice(0, c.slim ? 9 : 10);
    if (!list.length) return empty('No events in this scope');
    const fs = clamp(Math.floor((c.H - 60) / list.length * .42), 15, 30);
    return `<div class="champs" style="--fs:${fs}px"><div class="rkh"><b>Champions${S.scope === 'all' ? '' : ' · ' + esc(SCOPES[S.scope || 'cl'])}</b></div>` + list.map(s => {
      const ch = s.stand.find(x => x.fin === 'Champion'), ru = s.stand.find(x => x.fin === 'Runner-Up');
      return `<div class="ch">${sportTag(s.sp)}<span class="sn">${esc(s.big || s.short)}</span>${ch ? logoHTML(ch.t, 'lgs') + `<b>${esc(T(ch.t).n)}</b><i>${ch.w}-${ch.l}</i>` : '<b class="tbd">IN PROGRESS</b><i></i>'}` +
        (c.slim ? '' : `<em>${s.mvpId ? faceHTML(s.mvpId, 'fcx') + 'MVP ' + esc(P(s.mvpId).n) : ru ? 'over ' + esc(T(ru.t).n) : ''}</em>`) + '</div>';
    }).join('') + '</div>';
  }

  // ── DRAFT POOL (CL1–CL3 one-sheet) ──
  const POOL_M = {
    pick: { lab: 'Avg draft pick', short: 'AVG PICK', lo: 1, f: v => v.toFixed(1) }, round: { lab: 'Avg draft round', short: 'AVG ROUND', lo: 1, f: v => v.toFixed(2) },
    fin: { lab: 'Avg finish', short: 'AVG FINISH', lo: 1, f: v => v.toFixed(2) }, fvr: { lab: 'Finish vs round', short: 'FIN VS RD', f: v => (v > 0 ? '+' : '') + v.toFixed(2) },
    off: { lab: 'Offense rating', short: 'OFFENSE', f: v => String(v) }, def: { lab: 'Defense rating', short: 'DEFENSE', f: v => String(v) },
    impact: { lab: 'Impact rating', short: 'IMPACT', f: v => String(v) }, titles: { lab: 'Titles', short: 'TITLES', f: v => String(v) },
  };
  const poolRows = () => DB.pool?.players || [];
  const pidByName = n => Object.keys(DB.P).find(k => DB.P[k].n.toLowerCase() === String(n).toLowerCase());
  function vPoolRank(c) {
    const S = c.S, m = POOL_M[S.pm] ? S.pm : 'impact', M = POOL_M[m];
    let rows = poolRows().filter(r => r[m] != null && (S.pq === 'all' || r.q));
    rows.sort((a, b) => M.lo ? a[m] - b[m] : b[m] - a[m]);
    const n = c.slim ? 12 : clamp(rows.length, 1, 12);
    rows = rows.slice(0, n);
    const vals = rows.map(r => r[m]), mx = Math.max(...vals), mn = Math.min(...vals);
    const w = v => M.lo ? 15 + 85 * (mx - v) / ((mx - mn) || 1) : m === 'fvr' ? 15 + 85 * (v - mn) / ((mx - mn) || 1) : 15 + 85 * v / (mx || 1);
    const rh = Math.floor((c.H - 64) / n);
    return `<div class="board pool" style="--rh:${rh}px"><div class="rkh"><b>${esc(M.lab)}</b><i>${S.pq === 'all' ? 'ALL POOL PLAYERS' : 'QUALIFIED · 8+ DRAFTS'} · SEASONS 1–3</i></div>` +
      rows.map((r, i) => { const pid = pidByName(r.n); return `<div class="br${i < 3 ? ' top' : ''}"><span class="n">${i + 1}</span>${pid ? faceHTML(pid, 'fcs') : `<img class="fcs none" src="${NO_FACE}" alt="">`}<span class="pn">${esc(r.n)}</span><span class="dr">${r.drafted}×</span><span class="bar"><i style="width:${clamp(w(r[m]), 6, 100)}%;--sc:#2FB6E0"></i></span><b>${M.f(r[m])}</b></div>`; }).join('') + '</div>';
  }
  function vPoolCard(c, name) {
    const r = poolRows().find(x => x.n === name) || poolRows().find(x => pidByName(x.n) === name);
    if (!r) return empty('Not in the draft pool', 'The one-sheet covers Captains League Seasons 1–3 draft picks.');
    const rnd = [r.r1, r.r2, r.r3, r.r4], mx = Math.max(...rnd, 1);
    const sp = [['BIP', r.bip], ['Slap', r.slap], ['Blitz', r.blitz], ['Floor', r.floor], ['Golf', r.golf]];
    return `<div class="pcard${c.slim ? ' slim' : ''}"><div class="tsum"><div><b>${r.drafted}</b><i>DRAFTED</i></div><div><b>${r.pick.toFixed(1)}</b><i>AVG PICK</i></div><div><b>${r.fin.toFixed(2)}</b><i>AVG FINISH</i></div><div><b>${r.titles}</b><i>TITLES</i></div></div>` +
      `<div class="pc2"><div class="rounds"><h4>Taken by round</h4><div class="rbars">${rnd.map((v, i) => `<div><span style="height:${(v / mx) * 100}%"><b>${v}</b></span><i>R${i + 1}</i></div>`).join('')}</div><p>High pick #${r.high} · low #${r.low} · finish vs round <b class="${r.fvr >= 0 ? 'up' : 'dn'}">${POOL_M.fvr.f(r.fvr)}</b></p></div>` +
      `<div class="rates"><h4>Ratings <i>0–100 percentile</i></h4>${[['Offense', r.off], ['Defense', r.def], ['Impact', r.impact]].map(([k, v]) => `<div class="rkr"><span class="k">${k}</span><span class="bar"><i style="width:${Math.max(4, v)}%;--pc:${pctCol(v)}"></i><b style="left:${Math.max(4, v)}%;--pc:${pctCol(v)}">${v}</b></span></div>`).join('')}` +
      `<h4>Impact by sport</h4><div class="sps">${sp.map(([k, v]) => `<div><b style="--pc:${pctCol(v)}">${v == null ? '—' : v}</b><i>${k}</i></div>`).join('')}</div></div></div></div>`;
  }
  function vPoolRounds(c) {
    const R = DB.pool?.rounds || [];
    return `<div class="tape tt"><div class="rkh"><b>Where the winners came from</b><i>SEASONS 1–3 DRAFTS</i></div><table class="rtab"><tr class="cath"><td></td><td>Picks</td><td>Avg finish</td><td>Won title</td><td>Avg impact</td></tr>${R.map(x => `<tr><td class="k">Round ${x.r}</td><td>${x.picks}</td><td>${x.fin.toFixed(2)}</td><td>${Math.round(x.title * 100)}%</td><td class="win">${x.impact}</td></tr>`).join('')}</table>` +
      `<p class="foot">Top 20 single-event impact: ${Object.entries(DB.pool?.top20 || {}).map(([k, v]) => `Rd ${k}: <b>${v}</b>`).join(' · ')}</p></div>`;
  }
  function vPoolSteals(c) {
    const st = DB.pool?.steals || [], re = DB.pool?.reaches || [];
    const row = (x, good) => { const pid = pidByName(x[0]); return `<div class="stl">${pid ? faceHTML(pid, 'fcs') : `<img class="fcs none" src="${NO_FACE}" alt="">`}<span><b>${esc(x[0])}</b><i>${esc(x[1])} · pick #${x[2]} (round ${x[3]}) · team ${esc(x[4])}</i></span><em class="${good ? 'up' : 'dn'}">${x[5]}</em></div>`; };
    return `<div class="steals${c.slim ? ' slim' : ''}"><div><h4>Steals <i>best impact, round 2+, team finished 1st/2nd</i></h4>${st.map(x => row(x, 1)).join('')}</div><div><h4>Reaches <i>lowest impact, round 1, team finished 3rd/4th</i></h4>${re.map(x => row(x, 0)).join('')}</div></div>`;
  }

  // graphic lists per mode
  const VIEWS = {
    player: [
      { key: 'card', title: 'Player card', needP: 1 }, { key: 'ranks', title: 'Percentile ranks', needP: 1, cat: 1 },
      { key: 'years', title: 'Season by season', needP: 1, cat: 1 }, { key: 'log', title: 'Game log', needP: 1, cat: 1, season: 1 },
      { key: 'draft', title: 'Draft history', needP: 1 },
    ],
    capt: [
      { key: 'cboard', title: 'The captains' }, { key: 'ccard', title: 'Captain profile', needC: 1 }, { key: 'cseason', title: 'Season breakdown', cl: 1 },
    ],
    team: [
      { key: 'tcard', title: 'Team card', needT: 1 }, { key: 'stand', title: 'Standings', season: 1 }, { key: 'results', title: 'Results', season: 1 },
      { key: 'tlead', title: 'Team leaders', needT: 1 },
    ],
    league: [
      { key: 'board', title: 'Leaderboard', stat: 1 }, { key: 'leaders', title: 'League leaders' }, { key: 'champs', title: 'Champions' },
      { key: 'stand', title: 'Standings', season: 1 }, { key: 'results', title: 'Results', season: 1 },
    ],
    pool: [
      { key: 'prank', title: 'Draft pool rankings' }, { key: 'pcard', title: 'Draft profile', needP: 1 }, { key: 'rounds', title: 'Where the winners came from' }, { key: 'steals', title: 'Steals & reaches' },
    ],
  };
  const viewOf = (mode, key) => (VIEWS[mode] || VIEWS.player).find(v => v.key === key) || (VIEWS[mode] || VIEWS.player)[0];
  const hasView = s => !s.view || !!(VIEWS[s.mode || 'player'] || []).some(v => v.key === s.view);

  // auto-cycle: graphics, players, teams or seasons on a clock both screens share
  function cycleInfo(S) {
    const C = S.cycle;
    if (!C || !C.on || !C.list || C.list.length < 2) return null;
    const ms = clamp(+C.secs || 10, 3, 120) * 1000, n = C.list.length;
    const el = ((Date.now() - (C.t0 || 0)) % (ms * n) + ms * n) % (ms * n);
    const i = Math.floor(el / ms);
    return { what: C.what || 'views', item: C.list[i], i, n, next: ms - (el - i * ms) };
  }
  function effective(S) {
    const cyc = cycleInfo(S), E = Object.assign({}, S);
    if (cyc) {
      if (cyc.what === 'views') E.view = cyc.item;
      else if (cyc.what === 'players') { if (E.mode === 'capt') E.cap = cyc.item; else E.p = cyc.item; E.compare = false; }
      else if (cyc.what === 'teams') { E.t = cyc.item; E.compare = false; }
      else if (cyc.what === 'seasons') E.season = cyc.item;
      else if (cyc.what === 'stats') E.stat = cyc.item;
    }
    return { E, cyc };
  }

  // ════════════════════════════════════════════════════════════════════
  //  TICKER — everyone's numbers, leaders, results, standings
  // ════════════════════════════════════════════════════════════════════
  function tickerItems(TK) {
    const S = { scope: TK.scope || 'cl', season: TK.season || null, sport: TK.sport || null };
    const kind = TK.kind || 'players', out = [];
    const head = txt => `<span class="tkh">${esc(txt)}</span>`;
    if (kind === 'players' || kind === 'mix') {
      out.push(head(`${scopeLabel(S)} · EVERYONE’S NUMBERS`));
      const pids = new Set();
      for (const s of scopeSeasons(S)) for (const l of DB.byS[s.id] || []) pids.add(l.p);
      [...pids].sort((a, b) => (P(a).l || P(a).n).localeCompare(P(b).l || P(b).n)).forEach(pid => {
        const A = playerAgg(pid, S);
        const SFX = { pit: ' P', gk: ' G', fld: ' F', bw: ' BOWL', bf: ' F', gf: ' F', sg: ' G', sd: ' D' };
        const parts = CAT_ORDER.filter(c => A[c] && (!S.sport || CAT[c].sp === S.sport)).filter(c => !thin(c, A[c])).map(c =>
          `<em style="--sc:${SPORTS[CAT[c].sp].color}">${SPORTS[CAT[c].sp].short}${SFX[c] || ''}</em>` + CAT[c].tick.map(k => `${fmt(k, A[c][k])} <small>${esc(statLab(k))}</small>`).join(' '));
        if (parts.length) out.push(`<span class="tki">${faceHTML(pid, 'tf')}<b>${esc(P(pid).n)}</b>${parts.join(' ')}</span>`);
      });
    }
    if (kind === 'leaders' || kind === 'mix') {
      out.push(head(`${scopeLabel(S)} · LEADERS`));
      for (const cat of CAT_ORDER) {
        if (S.sport && CAT[cat].sp !== S.sport) continue;
        for (const k of CAT[cat].key.slice(0, 3)) {
          const r = board(cat, k, S, 3);
          if (r.length) out.push(`<span class="tki"><em style="--sc:${SPORTS[CAT[cat].sp].color}">${esc(sm(cat, k).long)}</em>${r.map((x, i) => `${i + 1}. <b>${esc(P(x.p).n)}</b> ${fmt(k, x.a[k])}`).join('  ')}</span>`);
        }
      }
    }
    if (kind === 'results' || kind === 'mix') {
      const ss = S.season ? [DB.S[S.season]] : seasonsIn(S.scope, S.sport).filter(s => s.games.length).sort((a, b) => b.ord - a.ord || b.i - a.i).slice(0, 2);
      for (const s of ss.filter(Boolean)) {
        out.push(head(`${s.short} · RESULTS`));
        for (const g of s.games.slice().reverse()) out.push(`<span class="tki g">${logoHTML(g.a, 'tl')}<b class="${g.w === g.a ? 'w' : ''}">${esc(tAbbr(g.a))} ${g.as ?? ''}</b>–<b class="${g.w === g.h ? 'w' : ''}">${g.hs ?? ''} ${esc(tAbbr(g.h))}</b>${logoHTML(g.h, 'tl')}</span>`);
      }
    }
    if (kind === 'standings' || kind === 'mix') {
      const ss = S.season ? [DB.S[S.season]] : seasonsIn(S.scope, S.sport).filter(s => s.stand.length).sort((a, b) => b.ord - a.ord || b.i - a.i).slice(0, 3);
      for (const s of ss.filter(Boolean)) {
        out.push(head(`${s.short} · STANDINGS`));
        s.stand.forEach((x, i) => out.push(`<span class="tki g">${i + 1}. ${logoHTML(x.t, 'tl')}<b>${esc(T(x.t).n)}</b>${captainOf(x.t, s) ? ` <small>C ${esc(captainOf(x.t, s).say)}</small>` : ''} ${x.w}-${x.l}${x.fin === 'Champion' ? ' 🏆' : ''}</span>`));
      }
    }
    return out;
  }

  // ════════════════════════════════════════════════════════════════════
  //  STAGE — 1920×1080: the panel (two looks) + the ticker strip
  // ════════════════════════════════════════════════════════════════════
  function createStage(host, opts = {}) {
    const layer = opts.layer || 'all';
    host.innerHTML = `<div class="stage"><div class="backdrop"></div><div class="panel"><div class="hd"></div><div class="vt"></div><div class="body"></div></div>` +
      `<div class="ticker"><div class="tkb"><b>WAREHOUSE</b><i>STATS</i></div><div class="tkw"><div class="tkt"></div></div></div></div>`;
    const el = host.querySelector('.stage'), panel = el.querySelector('.panel'), hd = el.querySelector('.hd'), vt = el.querySelector('.vt'), body = el.querySelector('.body');
    const tk = el.querySelector('.ticker'), tkt = el.querySelector('.tkt');
    el.classList.toggle('no-panel', layer === 'ticker');
    el.classList.toggle('no-ticker', layer === 'panel');
    let last = null, cycT = 0, hdKey = '', bodyKey = '', tkKey = '';

    function headerHTML(E, view, two) {
      const mode = E.mode || 'player';
      const half = (kind, id, kick, meta, logo) => {
        if (kind === 'p') {
          const tid = teamOf(id, E), nm = P(id).n;
          const fs = el.classList.contains('slim') ? Math.min(two ? 32 : 44, Math.floor((two ? 330 : 330) / (nm.length * .52))) : two ? Math.min(44, Math.floor(330 / (nm.length * .55))) : Math.min(68, Math.floor(700 / (nm.length * .55)));
          return `<div class="half" style="--tc:${tid ? tColor(tid) : '#1d3350'}"><div class="shot">${faceHTML(id, 'hs')}</div><div class="pid"><div class="kick">${kick}</div><div class="nm" style="font-size:${fs}px">${esc(nm)}</div><div class="meta">${esc(meta || (tid ? T(tid).n : ''))}</div></div>${tid ? logoHTML(tid, 'logo') : ''}</div>`;
        }
        if (kind === 't') {
          const nm = T(id).n;
          const fs = el.classList.contains('slim') ? Math.min(two ? 30 : 42, Math.floor(360 / (nm.length * .5))) : two ? Math.min(42, Math.floor(320 / (nm.length * .55))) : Math.min(66, Math.floor(760 / (nm.length * .55)));
          return `<div class="half" style="--tc:${tColor(id)}"><div class="shot tlogo">${logoHTML(id, 'tlg')}</div><div class="pid"><div class="kick">${kick}</div><div class="nm" style="font-size:${fs}px">${esc(nm)}</div><div class="meta">${esc(meta || '')}</div></div></div>`;
        }
        const sl = el.classList.contains('slim'), L = String(id).length || 1;
        const fx = sl ? Math.min(two ? 30 : 44, Math.floor((logo ? 220 : 330) / (L * .52))) : Math.min(two ? 44 : 66, Math.floor((logo ? (two ? 190 : 560) : two ? 330 : 760) / (L * .55)));
        return `<div class="half${logo ? ' haslogo' : ''}"><div class="shot ${logo ? 'clg' : 'wg'}">${logo ? `<img src="${esc(logo)}" alt="">` : '<span>WG</span>'}</div><div class="pid"><div class="kick">${kick}</div><div class="nm" style="font-size:${fx}px">${esc(id)}</div><div class="meta">${esc(meta || '')}</div></div></div>`;
      };
      const sc = scopeLabel(E);
      if (mode === 'player') {
        if (!E.p) return half('x', 'Pick a player', sc, '');
        const H = honors(E.p, E);
        const tight = two || el.classList.contains('slim');
        const meta = p => { const h = honors(p, E), cp = captains(p); return [cp.length ? `CAPTAIN · ${tight ? T(cp[cp.length - 1]).n : cp.map(t => T(t).n).join(' / ')}` : teamOf(p, E) ? T(teamOf(p, E)).n : '', h.titles.length ? `${h.titles.length}× CHAMP` : '', tight && (two || h.titles.length) ? '' : `${h.events} EVENT${h.events === 1 ? '' : 'S'}`].filter(Boolean).join(' · '); };
        const kick = two ? (E.sport ? SPORTS[E.sport].lab.toUpperCase() : clNum(E) ? `CL SEASON ${clNum(E)}` : SCOPE_SHORT[E.scope || 'cl']) : sc;
        void H;
        return half('p', E.p, kick, meta(E.p)) + (two ? half('p', E.p2, kick, meta(E.p2)) + '<div class="vs">VS</div>' : '');
      }
      if (mode === 'team') {
        if (view.needT && !E.t) return half('x', 'Pick a team', sc, '');
        if (!view.needT) { const s = seasonFor(E, null, E.t); return half('x', s ? (s.big || s.short) : 'Pick a season', s ? (s.kicker ? `${s.kicker.toUpperCase()} · ${SPORTS[s.sp]?.lab.toUpperCase() || ''}` : `${SPORTS[s.sp]?.lab.toUpperCase() || ''} · ${SCOPES[s.g.toLowerCase()] ? SCOPE_SHORT[s.g.toLowerCase()] : ''}`) : sc, s ? `${s.stand.length} TEAMS · ${s.games.length} GAMES${s.final ? '' : ' · LIVE'}` : '', logoOf(s)); }
        const meta = t => { const r = teamRecord(t, E), cs = seasonFor(E, null, t), cp = captainOf(t, cs && cs.g === 'CL' ? cs : undefined); return `${cp ? `CAPTAIN ${cp.say} · ` : ''}${r.w}-${r.l} · ${r.titles.length} TITLE${r.titles.length === 1 ? '' : 'S'} · ${r.n} EVENTS`; };
        return half('t', E.t, sc, meta(E.t)) + (two ? half('t', E.t2, sc, meta(E.t2)) + '<div class="vs">VS</div>' : '');
      }
      if (mode === 'league') {
        if (view.season) { const s = seasonFor(E); return half('x', s ? (s.big || s.short) : 'Pick a season', s ? (s.kicker ? `${s.kicker.toUpperCase()} · ${SPORTS[s.sp]?.lab.toUpperCase() || ''}` : `${SPORTS[s.sp]?.lab.toUpperCase() || ''}`) : sc, s ? `${s.stand.length} TEAMS · ${s.games.length} GAMES${s.final ? '' : ' · LIVE'}` : '', logoOf(s)); }
        return half('x', view.key === 'champs' ? 'Champions' : view.key === 'leaders' ? `${SPORTS[E.sport || 'blitz'].lab} leaders` : 'Leaderboard', sc, 'WAREHOUSE REFERENCE');
      }
      if (mode === 'capt') {
        if (view.cl) { const n = clNum(E) || latestCl(); return half('x', n ? clBig(n) : 'Pick a season', n ? `CAPTAINS LEAGUE SEASON ${n}` : 'CAPTAINS LEAGUE', n ? clSports(n).map(sp => el.classList.contains('slim') ? SPORTS[sp]?.short : SPORTS[sp]?.lab).join(' · ').toUpperCase() : '', CL_LOGO[n]); }
        if (view.needC) {
          const C = DB.CAPS?.[E.cap];
          if (!C) return half('x', 'Pick a captain', 'CAPTAINS LEAGUE', '');
          const x = capStats(E.cap), meta = `${[...new Set(x.ev.map(e => e.t).filter(Boolean))].map(t => T(t).n).join(' / ')} · ${x.titles.length} TITLE${x.titles.length === 1 ? '' : 'S'}`;
          const C2 = two && DB.CAPS?.[E.cap2], x2 = C2 && capStats(E.cap2);
          const one = (C, kick, m) => C.p ? half('p', C.p, kick, m) : half('x', C.say, kick, m);
          return one(C, 'CAPTAINS LEAGUE CAPTAIN', meta) + (C2 ? one(C2, 'CAPTAINS LEAGUE CAPTAIN', `${x2.titles.length} TITLES`) + '<div class="vs">VS</div>' : '');
        }
        return half('x', 'The captains', 'CAPTAINS LEAGUE', `SEASONS ${clNums()[0] || 1}–${clNums().slice(-1)[0] || 4} · ${Object.keys(DB.CAPS || {}).length} CAPTAINS`);
      }
      // pool
      if (view.needP) {
        const pid = pidByName(E.pp) || null;
        if (!E.pp) return half('x', 'Pick a pool player', 'SEASONS 1–3 DRAFT POOL', '');
        const r = poolRows().find(x => x.n === E.pp);
        return pid ? half('p', pid, 'SEASONS 1–3 DRAFT POOL', r ? `${r.drafted} DRAFTS · ${r.q ? 'QUALIFIED' : 'UNDER 8 DRAFTS'}` : '') : half('x', E.pp, 'SEASONS 1–3 DRAFT POOL', r ? `${r.drafted} DRAFTS` : '');
      }
      return half('x', "Captains' League pool", 'SEASONS 1–3 · 12 DRAFTS · 148 PICKS', 'DRAFT BOARDS + WAREHOUSE REFERENCE');
    }

    function render(S) {
      last = S; clearTimeout(cycT);
      if (!DB.d) return;
      const { E, cyc } = effective(S);
      if (cyc) cycT = setTimeout(() => last && render(last), cyc.next + 40);
      el.classList.toggle('off', !E.on);
      el.classList.toggle('clear', E.bg === 'clear');
      const slim = E.frame === 'col';
      el.classList.toggle('slim', slim);
      const sf = slim ? ALLJM : Object.assign({}, SAFE_DEFAULT, E.safe || {});
      const tkOn = !!(E.ticker && E.ticker.on) && layer !== 'panel';
      // the column stops above the ticker when both are up
      const bot = tkOn && slim ? Math.min(sf.b, 1080 - TICK_H - 8) : sf.b;
      Object.assign(panel.style, { left: sf.l + 'px', top: sf.t + 'px', width: (sf.r - sf.l) + 'px', height: (bot - sf.t) + 'px' });
      renderTicker(E, tkOn, slim);
      const mode = E.mode || 'player', view = viewOf(mode, E.view);
      const two = !!(E.compare && ((mode === 'player' && E.p && E.p2 && E.p2 !== E.p) || (mode === 'capt' && view.needC && E.cap && E.cap2 && E.cap2 !== E.cap) || (mode === 'team' && view.needT && E.t && E.t2 && E.t2 !== E.t) || (mode === 'pool' && view.needP && E.pp && E.pp2 && E.pp2 !== E.pp)));
      el.classList.toggle('duo', two);
      const hk = JSON.stringify([mode, view.key, slim, E.p, E.p2, E.t, E.t2, E.pp, E.pp2, E.cap, E.cap2, two, scopeKey(E), DB.updated]);
      if (hk !== hdKey) {
        hdKey = hk;
        if (mode === 'pool' && two) hd.innerHTML = ['pp', 'pp2'].map(k => headerHTML(Object.assign({}, E, { pp: E[k] }), view, true)).join('') + '<div class="vs">VS</div>';
        else hd.innerHTML = headerHTML(E, view, two);
        hd.classList.toggle('duo', two);
        hd.classList.remove('in'); void hd.offsetWidth; hd.classList.add('in');
      }
      const s = view.season ? seasonFor(E, mode === 'player' ? E.p : null, mode === 'team' ? E.t : null) : null;
      const vtTitle = two && (view.key === 'card' || view.key === 'tcard') ? 'Head to head' : view.title;
      const tag = mode === 'pool' ? 'SEASONS 1–3' : mode === 'capt' ? (view.cl ? clTitle(clNum(E) || latestCl() || 1).toUpperCase() : 'CAPTAINS LEAGUE') : view.season && s ? s.short : view.key === 'draft' ? 'CAPTAINS LEAGUE · EVERY DRAFT' : scopeLabel(E);
      const catTag = view.cat && mode === 'player' && E.p ? (() => { const c = pickCat(playerAgg(E.p, E), E); return c ? CAT[c].lab : ''; })() : '';
      vt.innerHTML = `<b>${esc(vtTitle)}</b><span>${[catTag, tag, slim ? '' : mode === 'pool' ? 'CL DRAFT BOARDS' : 'WAREHOUSE REFERENCE', cyc ? `AUTO ${cyc.i + 1}/${cyc.n}` : ''].filter(Boolean).map(esc).join(' · ')}</span>`;
      const bk = JSON.stringify([hk, view.key, E.cat, E.stat, E.pm, E.pq, E.sport, s?.id, bot]);
      if (bk === bodyKey) return;
      bodyKey = bk;
      const W = body.clientWidth || (sf.r - sf.l), Hh = body.clientHeight || 600;
      const c = { S: E, W, H: Hh, slim };
      let html;
      try {
        if (mode === 'player') {
          if (!E.p) html = empty('Pick a player');
          else {
            const one = (x, p) => view.key === 'card' ? vCard(x, p) : view.key === 'ranks' ? vRanks(x, p) : view.key === 'years' ? vYears(x, p) : view.key === 'draft' ? vDraft(x, p) : vLog(x, p);
            // head to head on the card is the tale of the tape, except for a whole Captains League season or the all-sports basics
            if (!two) html = one(c, E.p);
            else if (view.key === 'card' && (E.sport || (E.season && DB.S[E.season])) && !clNum(E)) html = vTape(c, E.p, E.p2);
            else html = halves(c, x => one(x, E.p), x => one(x, E.p2), faceHTML(E.p, 'fcs') + esc(P(E.p).n), faceHTML(E.p2, 'fcs') + esc(P(E.p2).n));
          }
        } else if (mode === 'capt') {
          if (view.key === 'cboard') html = vCapBoard(c);
          else if (view.key === 'cseason') html = vCapSeason(c, clNum(E) || latestCl());
          else if (!E.cap) html = empty('Pick a captain');
          else html = two ? halves(c, x => vCapCard(x, E.cap), x => vCapCard(x, E.cap2), esc(DB.CAPS[E.cap].say), esc(DB.CAPS[E.cap2].say)) : vCapCard(c, E.cap);
        } else if (mode === 'team') {
          if (view.needT && !E.t) html = empty('Pick a team');
          else if (view.key === 'tcard') html = two ? vTeamH2H(c, E.t, E.t2) : vTeamCard(c, E.t);
          else if (view.key === 'tlead') html = two ? halves(c, x => vTeamLeaders(x, E.t), x => vTeamLeaders(x, E.t2), logoHTML(E.t, 'lgs') + esc(T(E.t).n), logoHTML(E.t2, 'lgs') + esc(T(E.t2).n)) : vTeamLeaders(c, E.t);
          else if (view.key === 'stand') html = vStandings(c, s);
          else html = vResults(c, s, E.t && E.tfilter ? E.t : null);
        } else if (mode === 'league') {
          html = view.key === 'board' ? vBoard(c) : view.key === 'leaders' ? vLeaders(c) : view.key === 'champs' ? vChamps(c) : view.key === 'stand' ? vStandings(c, s) : vResults(c, s);
        } else {
          if (view.key === 'prank') html = vPoolRank(c);
          else if (view.key === 'pcard') html = !E.pp ? empty('Pick a pool player') : two ? halves(c, x => vPoolCard(x, E.pp), x => vPoolCard(x, E.pp2), esc(E.pp), esc(E.pp2)) : vPoolCard(c, E.pp);
          else if (view.key === 'rounds') html = vPoolRounds(c);
          else html = vPoolSteals(c);
        }
      } catch (e) { console.error(e); html = empty('This graphic hit a snag', String(e.message || e)); bodyKey = ''; }
      body.innerHTML = `<div class="vw in">${html}</div>`;
      fitLists(body);
    }
    // lists that run past their box drop rows (the oldest) until they fit; the header says how many are showing
    function fitLists(root) {
      for (const box of root.querySelectorAll('.fit')) {
        const rows = () => [...box.querySelectorAll('.fr')];
        let guard = 40;
        while (guard-- && rows().length > 1 && box.scrollHeight > box.clientHeight + 1) {
          const r = rows(); (box.dataset.from === 'start' ? r[0] : r[r.length - 1]).remove();
          if (box.style.getPropertyValue('--n')) box.style.setProperty('--n', rows().length);
        }
        const fc = box.querySelector('.fitc'), tot = +box.dataset.total;
        if (fc && tot) { const n = rows().length; fc.textContent = n < tot ? `Latest ${n} of ${tot} ${box.dataset.lab || ''}` : `Every ${box.dataset.lab === 'events' ? 'event' : 'one'}`; }
      }
    }
    function halves(c, fa, fb, la, lb) {
      const w = c.slim ? c.W : Math.floor((c.W - 6) / 2);
      const h = c.slim ? Math.floor((c.H - 6) / 2) : c.H;
      const sub = Object.assign({}, c, { W: w, H: h, slim: true, mini: !!c.slim });
      const tag = (l, cls) => l ? `<div class="htag ${cls}">${l}</div>` : '';
      return `<div class="halves${c.slim ? ' stack' : ''}"><div class="hf">${tag(la, 'a')}${fa(sub)}</div><div class="hf">${tag(lb, 'b')}${fb(sub)}</div></div>`;
    }
    function renderTicker(E, on, slim) {
      tk.classList.toggle('on', on);
      tk.style.width = (slim && on && layer !== 'ticker' ? ALLJM.l : 1920) + 'px';
      if (!on) return;
      const TK = Object.assign({ scope: E.scope, season: E.season, sport: E.sport }, E.ticker.follow === false ? E.ticker : { kind: E.ticker.kind, speed: E.ticker.speed });
      const key = JSON.stringify([TK.kind, TK.scope, TK.season, TK.sport, TK.speed, DB.updated, tk.style.width]);
      if (key === tkKey) return;
      tkKey = key;
      const items = tickerItems(TK);
      const one = items.join('<span class="dot">◆</span>') + '<span class="dot">◆</span>';
      tkt.innerHTML = `<div class="tkr">${one}</div><div class="tkr">${one}</div>`;
      // one pass of the strip at the chosen speed (px per second); both copies scroll, so the loop never shows a seam
      requestAnimationFrame(() => {
        const w = tkt.firstChild?.scrollWidth || 2000, pps = clamp(+TK.speed || 110, 40, 300);
        tkt.style.setProperty('--tw', w + 'px');
        tkt.style.animationDuration = (w / pps).toFixed(1) + 's';
        tkt.classList.remove('run'); void tkt.offsetWidth; tkt.classList.add('run');
      });
    }
    onData(() => { hdKey = bodyKey = tkKey = ''; if (last) render(last); });
    return { el, render };
  }

  // ════════════════════════════════════════════════════════════════════
  //  TRANSPORT (same relay + BroadcastChannel pattern as Savant Spotlight; rooms are prefixed wh-)
  // ════════════════════════════════════════════════════════════════════
  const relayRoom = room => 'wh-' + room;
  function hubOf(params) { return (params.get('hub') || HUB_DEFAULT).replace(/\/$/, ''); }
  function publisher(hub, getRoom, onStatus) {
    let bc = null, bcRoom = null, inflight = 0;
    return async payload => {
      const room = getRoom();
      if (bcRoom !== room) { try { bc && bc.close(); bc = new BroadcastChannel('wh-' + room); bcRoom = room; } catch { bc = null; } }
      try { bc && bc.postMessage(payload); } catch {}
      const my = ++inflight;
      onStatus('sending…', '');
      try {
        const r = await fetch(`${hub}/r/${encodeURIComponent(relayRoom(room))}`, { method: 'POST', body: JSON.stringify(payload), signal: AbortSignal.timeout(6000) });
        const j = await r.json().catch(() => ({}));
        if (my !== inflight) return;
        if (!r.ok) throw new Error('HTTP ' + r.status);
        onStatus(`sent · ${j.sent ?? 0} screen${j.sent === 1 ? '' : 's'} connected`, 'ok');
      } catch {
        if (my === inflight) onStatus('relay unreachable — OBS will not update', 'bad');
      }
    };
  }
  function subscribe(hub, room, apply) {
    try { new BroadcastChannel('wh-' + room).onmessage = e => apply(e.data); } catch {}
    const url = `${hub}/r/${encodeURIComponent(relayRoom(room))}`;
    let backoff = 2000;
    const open = () => {
      try {
        const ws = new WebSocket(url.replace(/^http/, 'ws'));
        ws.onopen = () => { backoff = 2000; };
        ws.onmessage = ev => { try { apply(JSON.parse(ev.data)); } catch {} };
        ws.onclose = () => { setTimeout(open, backoff); backoff = Math.min(backoff * 2, 30000); };
      } catch { setTimeout(open, backoff); }
    };
    open();
    const poll = async () => {
      try {
        const r = await fetch(url + '?t=' + Date.now(), { cache: 'no-store', signal: AbortSignal.timeout(6000) });
        const t = await r.text();
        if (t && t !== 'null') apply(JSON.parse(t));
      } catch {}
    };
    poll();
    setInterval(poll, 30000);
  }

  return { BUILD, DB, load, onData, SPORTS, SPORT_ORDER, CAT, CAT_ORDER, clNum, clNums, clTitle, clSports, latestCl, capList, captainOf, draftsOf, STAT, SCOPES, VIEWS, viewOf, hasView, POOL_M, P, T, tAbbr, face, logoHTML, faceHTML, tColor,
    seasonsIn, inScope, playerAgg, poolOf, board, honors, teamRecord, teamOf, scopeSeasons, seasonFor, poolRows, pidByName, fmt, statLab, effective, cycleInfo,
    createStage, esc, sm, clName, hubOf, publisher, subscribe, SAFE_DEFAULT, ALLJM };
})();
