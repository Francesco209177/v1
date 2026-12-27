#!/usr/bin/env python3
"""Ricerca offline Nasdaq: legge gli ZIP di tutto-nasdaq.ts senza estrarli.
Python 3 + numpy, pandas, numba, exchange-calendars.
Nessun broker, nessuna rete, nessun accesso alle chiavi API.
"""
import os
for key in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ.setdefault(key, "4")

import argparse
import csv
import gzip
import hashlib
import json
import math
import sys
import tempfile
import zipfile
from pathlib import Path
import numpy as np
import pandas as pd

try:
    from numba import njit
    HAS_NUMBA = True
except ImportError:
    HAS_NUMBA = False
    def njit(*args, **kw):
        return lambda f: f

CAPITAL = 10_000.
RESERVE = .33
FX = 1.10                         # scenario USD/EUR costante, senza trading valutario
FEE = 1.0                         # EUR per ordine
COSTS = (5., 10.)                 # punti base per lato, scenario centrale e stress
SHORT_BPS = 2.                     # costo short aggiuntivo per trade, ipotetico
TARGET = 25.
LOOK = (1, 3, 5, 10, 15, 30)
HOLDS = (1, 3, 5, 10, 15, 30)
SLOTS = np.arange(31, 342, 10, dtype=np.int16)
# 72 regole predefinite, poi durate e allocazioni. Il segnale non dipende dall'uscita.
RULES = [(look, trend, vol, direction)
         for look in LOOK for trend in (1, -1) for vol in (1., 1.5)
         for direction in (0, 1, -1)]
EXCLUDED = {"TQQQ", "SQQQ"}        # ETF a leva, non usati nella prima ricerca
ETF = {"QQQ", "SPY"}
TRAIN = ("2004-01-01", "2023-12-31")
TEST = ("2024-01-01", "2026-12-31")
BOUNDARY = "2018-01-01"
COLS = ["t", "o", "h", "l", "c", "v"]
HOME = Path.home()

def jsave(path, obj):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, indent=2, ensure_ascii=False, allow_nan=False))
    tmp.replace(path)

def source_hash():
    return hashlib.sha256(Path(__file__).read_bytes()).hexdigest()

def locate(mode, override=None):
    if override:
        p = Path(override).expanduser()
        if not p.is_file():
            raise SystemExit(f"Archivio non trovato: {p}")
        return p
    glob = "nasdaq-minuti-2004-2023.zip" if mode == "ricerca" else "nasdaq-minuti-controllo-2024-*.zip"
    candidates = sorted({p.resolve() for d in (HOME/"Scaricati", HOME/"Downloads", HOME)
                         if d.is_dir() for p in d.glob(glob)})
    if len(candidates) != 1:
        raise SystemExit("Archivio mancante o ambiguo. Attendi lo scaricamento completo; "
                         "se necessario usa --archivio /percorso/file.zip. Trovati: "
                         + ", ".join(map(str, candidates)))
    return candidates[0]

def list_symbols(z):
    members = {}
    for item in z.infolist():
        name = Path(item.filename).name
        if not item.is_dir() and name.endswith(".csv.gz"):
            sym = name[:-7].upper()
            if sym in members:
                raise ValueError(f"Duplicato nello ZIP: {sym}")
            members[sym] = item.filename
    if not members:
        raise ValueError("Nessun file TITOLO.csv.gz nell'archivio.")
    return members

def calendar(start, end):
    import exchange_calendars as xc
    cal = xc.get_calendar("XNYS", start=start, end=end)
    s = cal.schedule.loc[start:end]
    op = "open" if "open" in s else "market_open"
    cl = "close" if "close" in s else "market_close"
    seconds = lambda c: pd.to_datetime(s[c], utc=True).to_numpy(dtype="datetime64[s]").astype(np.int64)
    dates = s.index.strftime("%Y-%m-%d").to_numpy(dtype="U10")
    opens, closes = seconds(op), seconds(cl)
    lengths = ((closes-opens)//60).astype(np.int16)
    if np.any((lengths <= 0) | (lengths > 390)):
        raise ValueError("Calendario non valido")
    return dates, opens, lengths

def read_symbol(z, member, opens, lengths):
    # Un titolo per volta; matrice circa 40 MB per vent'anni. UTC e sedute corte dal calendario.
    a = np.full((len(opens),390,5), np.nan, np.float32)
    seen = np.zeros(a.shape[:2], dtype=bool)
    duplicate = invalid = outside = raw = 0
    daykeys = opens//86400
    with z.open(member) as stream, gzip.GzipFile(fileobj=stream) as g:
        for chunk in pd.read_csv(g, usecols=COLS, dtype={"t":np.int64, **{c:np.float32 for c in COLS[1:]}},
                                 chunksize=200_000):
            raw += len(chunk)
            t = chunk["t"].to_numpy()
            i = np.searchsorted(daykeys, t//86400)
            safe = np.minimum(i, len(opens)-1)
            offset = t-opens[safe]
            m = offset//60
            take = (i<len(opens)) & (daykeys[safe]==t//86400) & (offset%60==0) & (m>=0) & (m<lengths[safe])
            outside += int((~take).sum())
            x = chunk[COLS[1:]].to_numpy(dtype=np.float32)[take]
            i, m = i[take], m[take]
            if not len(i):
                continue
            o,h,l,c,v = x.T
            good = np.isfinite(x).all(axis=1)&(l>0)&(h>=l)&(o>=l)&(o<=h)&(c>=l)&(c<=h)&(v>0)
            invalid += int((~good).sum())
            keys = i*390 + m
            # Non si usa nessuno dei record duplicati: possono essere discordanti.
            _, inv, counts = np.unique(keys, return_inverse=True, return_counts=True)
            dup = seen[i,m] | (counts[inv] > 1)
            duplicate += int(dup.sum())
            a[i,m] = np.where((good&~dup)[:,None], x, np.nan)
            seen[i,m] = True
    valid = np.isfinite(a[:,:,0])
    active = np.where(valid.any(axis=1))[0]
    expected = int(lengths[active[0]:active[-1]+1].sum()) if len(active) else 0
    quality = dict(rows=raw, valid=int(valid.sum()), invalid=invalid, duplicate=duplicate,
                   outside=outside, sessions=int(len(active)), expected=expected,
                   first=int(active[0]) if len(active) else -1, last=int(active[-1]) if len(active) else -1)
    return a, quality

def signal_matrix(a, lengths):
    # Alle 10:01 e poi ogni 10 minuti. Si conosce solo la barra precedente.
    c, v = a[:,:,3], a[:,:,4]
    i = SLOTS.astype(int)
    ix = i[:,None] + np.arange(-31,0)[None,:]
    ch, vh = c[:,ix], v[:,ix]
    with np.errstate(divide="ignore", invalid="ignore"):
        lc = np.log(ch)
        returns = np.diff(lc, axis=2)
        sigma = np.sqrt(np.mean(returns**2, axis=2))
        volume_ratio = vh[:,:,-5:].mean(axis=2) / vh[:,:,:-5].mean(axis=2)
        valid = (np.isfinite(ch).all(2)&np.isfinite(vh).all(2)&(ch[:,:,-1]>=5)
                 &((ch*vh).mean(2)>=100_000)&(sigma>0)
                 &(i[None,:]+2<lengths[:,None]))
        score = np.full((len(RULES),len(a),len(i)), -np.inf, np.float32)
        side = np.zeros_like(score, dtype=np.int8)
        for k,(look,trend,vol,direction) in enumerate(RULES):
            r = lc[:,:,-1]-lc[:,:,-1-look]
            strength = np.abs(r)/(sigma*np.sqrt(look))
            s = (np.sign(np.nan_to_num(r,nan=0.))*trend).astype(np.int8)
            ok = valid&(strength>=1.5)&(np.abs(r)>=.001)&(volume_ratio>=vol)
            if direction:
                ok &= s==direction
            score[k] = np.where(ok,strength,-np.inf)
            side[k] = np.where(ok,s,0)
    return score, side

def fills(a, lengths):
    # Segnale a m, ordine simulato all'apertura di m+1; nessun dato futuro nella selezione.
    o = a[:,:,0]
    entry = o[:,SLOTS+1].copy()
    index = np.arange(390,dtype=np.int16)
    nxt = np.minimum.accumulate(np.where(np.isfinite(o),index[None,:],390).astype(np.int16)[:,::-1],axis=1)[:,::-1]
    exits = np.full((len(HOLDS),len(a),len(SLOTS)),np.nan,np.float32)
    when = np.full(exits.shape,390,np.int16)
    for k,h in enumerate(HOLDS):
        plan = SLOTS+1+h
        q = nxt[:,plan]
        good = (plan[None,:]<lengths[:,None])&(q<lengths[:,None])
        exits[k] = np.where(good,np.take_along_axis(o,np.minimum(q,389),axis=1),np.nan)
        when[k] = np.where(good,q,390)
    return entry, exits, when

@njit(cache=True)
def simulate(which, sides, entry, exits, when, lengths, rule, horizon, hold, maxtrades, fraction,
             begin, finish, cost, details=False):
    """Una posizione alla volta. Entrata assente = ordine non eseguito.
    Uscita assente fino alla chiusura = trade irrisolto, addebito stress pari al nozionale;
    tale regola non è eleggibile per validazione automatica.
    """
    cash = peak = oppeak = CAPITAL
    reserve = dd = opdd = 0.
    trades = wins = missing = unresolved = late = longs = shorts = days_traded = 0
    positive = negative = 0.
    worst = 0.
    daily = np.zeros((finish-begin if details else 0,7),np.float64)
    bps = cost/10000.
    for d in range(begin,finish):
        count=0; pn=0.; blocked=-1; prev=cash+reserve
        missing_today=0; unresolved_today=0; late_today=0
        for slot in range(len(SLOTS)):
            if count>=maxtrades or cash<=FEE:
                break
            if SLOTS[slot]<=blocked:
                continue
            if SLOTS[slot]+1+hold>=lengths[d]:
                continue
            sym = which[rule,d,slot]
            side = sides[rule,d,slot]
            if sym<0 or side==0:
                continue
            p = np.float64(entry[sym,d,slot])
            if not np.isfinite(p):
                missing+=1;missing_today+=1
                continue
            n=math.floor(max(cash*fraction-FEE,0.)*FX/(p*(1+bps)))
            if n<=0:
                continue
            x=np.float64(exits[sym,horizon,d,slot])
            stop=when[sym,horizon,d,slot]
            if not np.isfinite(x):
                unresolved+=1;unresolved_today+=1
                profit=-n*p/FX-2*FEE   # stress convenzionale, non prezzo realmente osservato
                blocked=390
            else:
                profit=n*(side*(x-p)-bps*(p+x))/FX-2*FEE
                if side<0:
                    profit-=n*p/FX*SHORT_BPS/10000.
                if stop>SLOTS[slot]+1+hold:
                    late+=1;late_today+=1
                blocked=stop
            cash+=profit;pn+=profit;count+=1;trades+=1
            if side>0:longs+=1
            else:shorts+=1
            if profit>0:wins+=1;positive+=profit
            else:negative-=profit
        if count:days_traded+=1
        total=cash+reserve
        gain=max(total-peak,0.)*RESERVE
        reserve+=gain;cash-=gain
        peak=max(peak,total); dd=max(dd,1-total/peak)
        oppeak=max(oppeak,cash); opdd=max(opdd,1-cash/oppeak)
        worst=min(worst,total-prev)
        if details:
            daily[d-begin,0]=total;daily[d-begin,1]=cash;daily[d-begin,2]=reserve
            daily[d-begin,3]=count;daily[d-begin,4]=pn
            daily[d-begin,5]=unresolved_today;daily[d-begin,6]=late_today
    total=cash+reserve
    ann=((total/CAPITAL)**(220./max(1,finish-begin))-1)*100 if total>0 else -100.
    return np.array([total,cash,reserve,ann,dd*100,opdd*100,trades,wins,missing,unresolved,late,
                     longs,shorts,days_traded,positive,negative,worst]),daily

METRICS = ("patrimonio","operativo","riserva","annuo_220_pct","drawdown_pct","drawdown_operativo_pct",
           "trade","vincenti","ordini_non_eseguiti","uscite_irrisolte","uscite_ritardate",
           "long","short","giorni_operativi","profitti","perdite","peggiore_giorno")
def metrics(v):
    d={k:round(float(x),6) for k,x in zip(METRICS,v)}
    d["rendimento_pct"]=round((d["patrimonio"]/CAPITAL-1)*100,6)
    return d

def score_result(v, stress, needed):
    if v[6]<needed or stress[6]<needed or v[9]>0 or stress[9]>0:
        return -1e9
    return float(min(v[3],stress[3])-.5*max(v[4],stress[4]))

def description(c):
    look, trend, vol, direction = RULES[c["rule"]]
    return (f"{c['universe']} | {'momentum' if trend==1 else 'reversal'} {look} min | "
            f"{'long+short' if direction==0 else 'long' if direction==1 else 'short'} | "
            f"volume >= {vol:.1f}x | durata {HOLDS[c['horizon']]} min | "
            f"max {c['maxtrades']} operazioni/giorno | capitale {c['fraction']*100:.0f}%")

def evaluate(c, book, arrays, lengths, begin, finish, details=False):
    which,sides=book
    e,x,w=arrays
    v,d=simulate(which,sides,e,x,w,lengths,c["rule"],c["horizon"],HOLDS[c["horizon"]],
                 c["maxtrades"],c["fraction"],begin,finish,COSTS[0],details)
    stress,_=simulate(which,sides,e,x,w,lengths,c["rule"],c["horizon"],HOLDS[c["horizon"]],
                      c["maxtrades"],c["fraction"],begin,finish,COSTS[1],False)
    return v,stress,d

def shortlist(universe, book, arrays, lengths, cut, count=3):
    results=[]
    for rule in range(len(RULES)):
        for horizon in range(len(HOLDS)):
            # Per singolo titolo una posizione al giorno. Scanner anche tre, a capitale 50/100%.
            variants=((1,1.),) if universe.startswith("titolo:") else ((1,1.),(1,.5),(3,1.),(3,.5))
            for mx,f in variants:
                c=dict(universe=universe,rule=rule,horizon=horizon,maxtrades=mx,fraction=f)
                v,s,_=evaluate(c,book,arrays,lengths,0,cut)
                rank=score_result(v,s,150)
                if rank>-1e8 and np.isfinite(rank):
                    results.append((rank,c,metrics(v),metrics(s)))
    results.sort(key=lambda t:t[0],reverse=True)
    finalists=[]
    for rank,c,v,s in results[:count]:
        a,b,_=evaluate(c,book,arrays,lengths,cut,len(lengths))
        cal_score=score_result(a,b,60)
        finalists.append(dict(config=c,descrizione=description(c),sviluppo=v,sviluppo_stress=s,
                               calibrazione=metrics(a),calibrazione_stress=metrics(b),
                               ranking_sviluppo=rank,ranking=min(rank,cal_score)))
    return finalists

def researchers(archive, dates, opens, lengths, chosen=None, frozen_symbols=None):
    """Legge solo il file richiesto; non apre l'altro ZIP. Simboli in ordine stabile."""
    with zipfile.ZipFile(archive) as z:
        members=list_symbols(z)
        symbols=sorted(k for k in members if k not in EXCLUDED)
        if chosen and chosen["universe"].startswith("titolo:"):
            wanted=chosen["universe"].split(":",1)[1]
            if wanted not in symbols:
                raise ValueError(f"Titolo congelato assente: {wanted}")
            symbols=[wanted]
        elif chosen and chosen["universe"]=="ETF":
            symbols=[s for s in symbols if s in ETF]
        elif chosen and chosen["universe"]=="azioni":
            symbols=[s for s in symbols if s not in ETF]
        if frozen_symbols is not None:
            missing=set(frozen_symbols)-set(symbols)
            if missing:
                raise ValueError(f"Titoli del paniere congelato mancanti: {sorted(missing)}")
            symbols=[s for s in symbols if s in frozen_symbols]
        if not symbols:
            raise ValueError("Nessun titolo eleggibile")
        n,d,m=len(symbols),len(dates),len(SLOTS)
        shape=(len(RULES),d,m)
        entry=np.full((n,d,m),np.nan,np.float32)
        exits=np.full((n,len(HOLDS),d,m),np.nan,np.float32)
        when=np.full(exits.shape,390,np.int16)
        arrays=(entry,exits,when)
        books={}
        for universe in (["azioni","ETF"] if chosen is None else [chosen["universe"]]):
            books[universe]=[np.full(shape,-np.inf,np.float32),np.full(shape,-1,np.int16),np.zeros(shape,np.int8)]
        cut=int(np.searchsorted(dates,BOUNDARY))
        candidates=[]; quality=[]
        for j,sym in enumerate(symbols):
            a,q=read_symbol(z,members[sym],opens,lengths)
            q["titolo"]=sym
            q["dal"]=str(dates[q["first"]]) if q["first"]>=0 else None
            q["al"]=str(dates[q["last"]]) if q["last"]>=0 else None
            q["copertura_pct"]=round(100*q["valid"]/q["expected"],2) if q["expected"] else 0
            quality.append(q)
            if not q["valid"]:
                continue
            score,side=signal_matrix(a,lengths)
            entry[j],exits[j],when[j]=fills(a,lengths)
            del a
            universe=("ETF" if sym in ETF else "azioni") if chosen is None else chosen["universe"]
            best,which,sides=books[universe]
            improve=score>best
            np.copyto(best,score,where=improve)
            np.copyto(which,j,where=improve)
            np.copyto(sides,side,where=improve)
            del improve
            if chosen is None:
                # Single-ticker book uses precisely the same signal and execution rules.
                w=np.where(side!=0,j,-1).astype(np.int16)
                candidates.extend(shortlist("titolo:"+sym,(w,side),arrays,lengths,cut,count=2))
                del w
            print(f"{j+1:3}/{n} {sym:8} {q['sessions']:5} sedute | "
                  f"{q['copertura_pct']:6.2f}% barre | {q['dal']} - {q['al']}",flush=True)
            del score,side
        if chosen is None:
            for name,(sc,w,side) in books.items():
                candidates.extend(shortlist(name,(w,side),arrays,lengths,cut,count=20))
            candidates.sort(key=lambda a:a["ranking"],reverse=True)
        return candidates,quality,books,arrays,symbols

def years_table(dates,daily):
    rows=[];prev=CAPITAL
    for y in sorted(set(d[:4] for d in dates)):
        a=daily[np.array([d.startswith(y) for d in dates])]
        if not len(a):continue
        end=float(a[-1,0])
        rows.append(dict(anno=y,sedute=len(a),operazioni=int(a[:,3].sum()),
                         utile_eur=round(end-prev,2),rendimento_pct=round((end/prev-1)*100,2) if prev>0 else None,
                         patrimonio=round(end,2),riserva=round(float(a[-1,2]),2)))
        prev=end
    return rows

def write_csv(path, rows):
    if rows:
        with path.open("w",newline="",encoding="utf-8") as f:
            writer=csv.DictWriter(f,fieldnames=list(rows[0]))
            writer.writeheader();writer.writerows(rows)

def audit(root):
    print("Controllo cartelle, senza leggere i prezzi o aprire gli ZIP di validazione.")
    print("Directory:",root)
    syms=sorted(p for p in root.iterdir() if p.is_dir() and not p.name.startswith(".")) if root.is_dir() else []
    num=sz=0
    for s in syms:
        fs=[p for p in s.glob("*.csv.gz") if p.stat().st_size>0]
        if fs:
            num+=len(fs);sz+=sum(p.stat().st_size for p in fs)
    print(f"Titoli presenti: {len(syms)} | file non vuoti: {num} | compressi: {sz/1e9:.2f} GB.")
    for d in (HOME/"Scaricati",HOME/"Downloads",HOME):
        if d.is_dir():
            for p in d.glob("nasdaq-minuti-*.zip"):
                print(p, f"{p.stat().st_size/1e9:.2f} GB")
    print("Il numero di file non certifica che il download sia completo.")

def selftest():
    from datetime import datetime, timezone
    opens=np.array([int(datetime(2020,1,2,14,30,tzinfo=timezone.utc).timestamp()),
                    int(datetime(2020,1,3,14,30,tzinfo=timezone.utc).timestamp())])
    lengths=np.array([390,210],dtype=np.int16)
    with tempfile.TemporaryDirectory() as tmp:
        f=Path(tmp)/"test.zip"
        header="t,o,h,l,c,v\n"
        rows="".join(f"{o+60*m},100,101,99,100,2000\n" for o,len0 in zip(opens,lengths) for m in range(len0))
        with zipfile.ZipFile(f,"w") as z:
            z.writestr("TEST.csv.gz",gzip.compress(header.encode())+gzip.compress(rows.encode()))
        with zipfile.ZipFile(f) as z:
            a,q=read_symbol(z,list_symbols(z)["TEST"],opens,lengths)
    assert q["valid"]==600 and np.isnan(a[1,210,0])
    a[0,30,:4]=[100,103,99,102]
    sc,side=signal_matrix(a,lengths)
    assert np.isfinite(sc[:,0,0]).any() and not np.isfinite(sc[:,1,0]).any()
    a[0,33,:4]=[102,103,99,102]
    entry,x,w=fills(a,lengths)
    assert entry[0,0]==100 and x[0,0,0]==102 and w[0,0,0]==33
    b=np.full((len(RULES),2,len(SLOTS)),-1,np.int16);s=np.zeros_like(b,dtype=np.int8)
    b[0,0,0]=0;s[0,0,0]=1
    v,d=simulate(b,s,entry[None],x[None],w[None],lengths,0,0,1,1,1.,0,2,5.,True)
    assert v[6]==1 and v[5]>=0 and v[2]>0 and abs(v[0]-v[1]-v[2])<1e-6
    # Mancanza del prezzo di uscita: non viene ignorata né sostituita scegliendo un altro titolo.
    xx=x.copy();ww=w.copy();xx[0,0,0]=np.nan;ww[0,0,0]=390
    v,_=simulate(b,s,entry[None],xx[None],ww[None],lengths,0,0,1,1,1.,0,2,5.,False)
    assert v[9]==1
    print("AUTOTEST OK: gzip concatenati, calendario, segnali, entrata/uscita, riserva, trade irrisolti.")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("azione",choices=["autotest","stato","ricerca","verifica"])
    p.add_argument("--archivio")
    p.add_argument("--risultati",type=Path,default=HOME/".desk-ricerca-nasdaq"/"chatgpt-risultati")
    p.add_argument("--cartella",type=Path,default=Path(os.environ.get("DESK_RICERCA_NASDAQ",str(HOME/".desk-ricerca-nasdaq")))/"minuti")
    a=p.parse_args()
    if a.azione=="autotest":selftest();return
    if a.azione=="stato":audit(a.cartella);return
    if not HAS_NUMBA:
        raise SystemExit("Numba non disponibile. Attiva l'ambiente .venv e verifica l'installazione.")
    out=a.risultati;out.mkdir(parents=True,exist_ok=True)
    frozen=out/"scelta.json"
    if a.azione=="ricerca":
        if frozen.exists():
            raise SystemExit("Esiste già scelta.json: per preservare la verifica non la sovrascrivo. "
                             "Usa verifica o una nuova cartella --risultati per una ricerca distinta.")
        archive=locate("ricerca",a.archivio)
        if "controllo" in archive.name.lower():
            raise SystemExit("Usa solo l'archivio di ricerca 2004-2023.")
        dates,opens,lengths=calendar(*TRAIN)
        candidates,quality,books,arrays,symbols=researchers(archive,dates,opens,lengths)
        write_csv(out/"copertura_ricerca.csv",quality)
        jsave(out/"classifica_ricerca.json",candidates)
        if not candidates:
            raise SystemExit("Nessuna configurazione supera i criteri minimi di campionamento e qualità.")
        best=candidates[0];cfg=best["config"]
        best["robusta_in_ricerca"]=bool(best["ranking"]>-1e8 and all(
            best[k]["annuo_220_pct"]>0 for k in ("sviluppo","sviluppo_stress","calibrazione","calibrazione_stress")))
        if cfg["universe"].startswith("titolo:"):
            selected_symbols=[cfg["universe"].split(":",1)[1]]
        elif cfg["universe"]=="ETF":
            selected_symbols=[s for s in symbols if s in ETF]
        else:
            selected_symbols=[s for s in symbols if s not in ETF]
        jsave(frozen,dict(versione=source_hash(),config=cfg,risultato=best,archivio=archive.name,paniere=selected_symbols))
        print("\nSCELTA CONGELATA:",description(cfg))
        print(f"Sviluppo 2004-2017: {best['sviluppo']['annuo_220_pct']:+.2f}% annuo")
        print(f"Calibrazione 2018-2023: {best['calibrazione']['annuo_220_pct']:+.2f}% annuo")
        print(f"Calibrazione stress: {best['calibrazione_stress']['annuo_220_pct']:+.2f}% annuo")
        print("Robusta in ricerca:",best["robusta_in_ricerca"])
        print("Validazione non ancora aperta. File:",frozen)
    else:
        if not frozen.is_file():raise SystemExit("Prima esegui ricerca.")
        saved=json.loads(frozen.read_text())
        if saved["versione"]!=source_hash():raise SystemExit("Codice modificato dopo la scelta; verifica interrotta.")
        archive=locate("verifica",a.archivio)
        if "2004-2023" in archive.name:raise SystemExit("Serve l'archivio di controllo dal 2024.")
        cfg=saved["config"];dates,opens,lengths=calendar(*TEST)
        _,quality,books,arrays,_=researchers(archive,dates,opens,lengths,chosen=cfg,frozen_symbols=saved["paniere"])
        # Conta sedute fino all'ultimo giorno effettivamente osservato; mai oltre il termine dei dati.
        last=max(q["last"] for q in quality)+1
        if last<=0:raise SystemExit("Archivio di controllo privo di sedute valide.")
        _,w,s=books[cfg["universe"]]
        v,stress,daily=evaluate(cfg,(w,s),arrays,lengths,0,last,details=True)
        report=dict(descrizione=description(cfg),periodo=[str(dates[0]),str(dates[last-1])],sedute=last,
                    centrale=metrics(v),stress=metrics(stress),annuale=years_table(dates[:last],daily),
                    robusta_in_ricerca=saved["risultato"]["robusta_in_ricerca"],
                    obiettivo_25_superato=bool(v[3]>=TARGET and v[9]==0),
                    obiettivo_25_superato_stress=bool(stress[3]>=TARGET and stress[9]==0))
        write_csv(out/"copertura_verifica.csv",quality)
        write_csv(out/"annuale.csv",report["annuale"])
        jsave(out/"esito_finale.json",report)
        print("\nESITO FINALE\n"+json.dumps(report,indent=2,ensure_ascii=False))
        print("File da inviare:",out/"esito_finale.json")
    print("Ipotesi: prezzi USD, cambio 1,10 costante, 1 EUR/ordine, 5/10 bp per lato, short 2 bp aggiuntivi.")
    print("Fiscalità esclusa; disponibilità short, spread effettivo e fills non osservati. Titoli attuali: survivorship bias.")
    print("Il rendimento annualizzato usa 220 sedute, non è una previsione né un minimo garantito.")

if __name__=="__main__":
    main()
