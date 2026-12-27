#!/usr/bin/env python3
"""Ricerca offline 2004-2023. Legge un solo ZIP senza estrarlo.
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
COSTS = (2., 5., 10.)             # punti base per lato
SHORT_BPS = 2.                     # costo short aggiuntivo per trade, ipotetico
TARGET = 25.
LOOK = (1, 3, 5, 10, 15, 30)
HOLDS = (1, 3, 5, 10, 15, 30)
SLOTS = np.arange(30, 341, 10, dtype=np.int16)  # minuto del segnale concluso
RULES = [(family, look, trend, vol, direction)
         for family, look in ([("movimento", x) for x in LOOK] +
                              [("VWAP", 30), ("rottura", 10), ("rottura", 30)])
         for trend in (1, -1) for vol in (1., 1.5) for direction in (0, 1, -1)]
ETF = {"QQQ", "SPY", "TQQQ", "SQQQ"}
ETF_1X = {"QQQ", "SPY"}
TRAIN = ("2004-01-01", "2018-12-31")
TEST = ("2019-01-01", "2023-12-31")
BOUNDARY = "2015-01-01"
COLS = ["t", "o", "h", "l", "c", "v"]
HOME = Path.home()
ARCHIVE = HOME/"Scaricati"/"nasdaq-minuti-2004-2023.zip"
OUTPUT = HOME/"risultati-nasdaq-chatgpt-2004-2023"

def jsave(path, obj):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, indent=2, ensure_ascii=False, allow_nan=False))
    tmp.replace(path)

def source_hash():
    return hashlib.sha256(Path(__file__).read_bytes()).hexdigest()


def metadata(z, cutoff=TEST[1]):
    # LEGGIMI deve essere letto prima di qualsiasi prezzo, anche durante la verifica.
    names=z.namelist()
    def entry(name):
        found=[n for n in names if Path(n).name==name]
        if len(found)!=1: raise ValueError(f"Archivio non valido: serve un solo {name}")
        return found[0]
    note=z.read(entry("LEGGIMI.txt")).decode("utf-8-sig")
    print("\nLEGGIMI.txt\n"+note.strip()+"\n",flush=True)
    records={}
    split_text=z.read(entry("splits.csv")).decode("utf-8-sig")
    import io
    from datetime import date
    reader=csv.DictReader(io.StringIO(split_text))
    if not reader.fieldnames or set(("titolo","data","rapporto"))-set(reader.fieldnames):
        raise ValueError("Formato splits.csv non riconosciuto")
    for row in reader:
        day=date.fromisoformat(row["data"]).isoformat()
        if day>cutoff or day>TEST[1]: continue    # mai usare eventi futuri nel periodo
        name=row["titolo"].strip().upper().removesuffix(".US")
        ratio=float(row["rapporto"])
        if not math.isfinite(ratio) or ratio<=0:
            raise ValueError(f"Rapporto split non valido: {name} {day}")
        key=(name,day)
        if key in records and records[key]!=ratio:
            raise ValueError(f"Split discordante: {key}")
        records[key]=ratio
    print(f"Frazionamenti validi fino al {cutoff}: {len(records)}",flush=True)
    return records

def split_factors(sym, dates, records):
    # Rettifica coerente per periodo, senza eventi successivi al periodo.
    # Per simulare quantità e costi rimangono i prezzi effettivi dell'epoca.
    factors=np.ones(len(dates),np.float64)
    for (name,day),ratio in records.items():
        if name==sym and day<=dates[-1]:
            factors[dates<day]*=ratio
    if not np.isfinite(factors).all() or np.any(factors<=0):
        raise ValueError(f"Fattori split errati per {sym}")
    return factors

def list_symbols(z):
    members = {}
    for item in z.infolist():
        name = Path(item.filename).name
        if not item.is_dir() and name.endswith(".csv.gz"):
            sym = name[:-7].upper().removesuffix(".US")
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


def signal_matrix(a, lengths, factor):
    # Usa solo barre fino al minuto del segnale, incluso. Gli indicatori sono
    # corretti per split; il filtro di liquidità usa prezzi/volumi nominali.
    i=SLOTS.astype(int)
    ix=i[:,None]+np.arange(-30,1)[None,:]
    raw=a[:,:,3][:,ix]
    vv=a[:,:,4][:,ix]
    ch=raw/factor[:,None,None]
    vh=vv*factor[:,None,None]
    hh=a[:,:,1][:,ix]/factor[:,None,None]
    ll=a[:,:,2][:,ix]/factor[:,None,None]
    with np.errstate(divide="ignore",invalid="ignore"):
        lc=np.log(ch)
        sigma=np.sqrt(np.mean(np.diff(lc,axis=2)**2,axis=2))
        vol_ratio=vh[:,:,-5:].mean(2)/vh[:,:,:-5].mean(2)
        valid=(np.isfinite(ch).all(2)&np.isfinite(vh).all(2)&(raw[:,:,-1]>=5)
               &((raw*vv).mean(2)>=100_000)&(sigma>0)&(i[None,:]+2<lengths[:,None]))
        score=np.full((len(RULES),len(a),len(i)),-np.inf,np.float32)
        side=np.zeros_like(score,dtype=np.int8)
        computed={}
        for k,(family,look,trend,vol,direction) in enumerate(RULES):
            key=(family,look)
            if key not in computed:
                if family=="movimento":
                    r=lc[:,:,-1]-lc[:,:,-1-look]
                    strength=np.abs(r)/(sigma*np.sqrt(look))
                    threshold=(strength>=1.5)&(np.abs(r)>=.001)
                elif family=="VWAP":
                    target=((hh+ll+ch)/3*vh).sum(2)/vh.sum(2)
                    r=lc[:,:,-1]-np.log(target)
                    strength=np.abs(r)/(sigma*np.sqrt(15.))
                    threshold=(strength>=1.5)&(np.abs(r)>=.001)
                else:
                    hi=hh[:,:,-look-1:-1].max(2)
                    lo=ll[:,:,-look-1:-1].min(2)
                    p=ch[:,:,-1]
                    r=np.where(p>hi,np.log(p/hi),np.where(p<lo,np.log(p/lo),0.))
                    strength=np.abs(r)/sigma
                    threshold=(strength>=1.)&(np.abs(r)>=.0005)
                computed[key]=(r,strength,threshold)
            r,strength,threshold=computed[key]
            s=(np.sign(np.nan_to_num(r,nan=0.))*trend).astype(np.int8)
            ok=valid&threshold&(vol_ratio>=vol)
            if direction:
                ok&=s==direction
            score[k]=np.where(ok,strength,-np.inf)
            side[k]=np.where(ok,s,0)
    return score,side

def fills(a, lengths):
    # Segnale alla chiusura del minuto m, entrata all'apertura del minuto m+1; nessun dato futuro nella selezione.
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
    cash = peak = oppeak = tradepeak = CAPITAL
    reserve = dd = opdd = trade_dd = 0.
    trades = wins = missing = unresolved = late = longs = shorts = days_traded = 0
    positive = negative = 0.
    worst = 0.
    daily = np.zeros((finish-begin if details else 0,10),np.float64)
    bps = cost/10000.
    for d in range(begin,finish):
        count=0; pn=0.; blocked=-1; prev=cash+reserve; win_today=long_today=short_today=0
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
            trade_total=cash+reserve
            tradepeak=max(tradepeak,trade_total)
            trade_dd=max(trade_dd,1-trade_total/tradepeak)
            if side>0:longs+=1;long_today+=1
            else:shorts+=1;short_today+=1
            if profit>0:wins+=1;win_today+=1;positive+=profit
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
            daily[d-begin,7]=win_today;daily[d-begin,8]=long_today;daily[d-begin,9]=short_today
    total=cash+reserve
    ann=((total/CAPITAL)**(220./max(1,finish-begin))-1)*100 if total>0 else -100.
    return np.array([total,cash,reserve,ann,dd*100,opdd*100,trades,wins,missing,unresolved,late,
                     longs,shorts,days_traded,positive,negative,worst,trade_dd*100]),daily

METRICS = ("patrimonio","operativo","riserva","annuo_220_pct","drawdown_pct","drawdown_operativo_pct",
           "trade","vincenti","ordini_non_eseguiti","uscite_irrisolte","uscite_ritardate",
           "long","short","giorni_operativi","profitti","perdite","peggiore_giorno","drawdown_trade_chiusi_pct")
def metrics(v):
    d={k:round(float(x),6) for k,x in zip(METRICS,v)}
    d["rendimento_pct"]=round((d["patrimonio"]/CAPITAL-1)*100,6)
    return d


def description(c):
    family,look,trend,vol,direction=RULES[c["rule"]]
    return (f"{c['universe']} | {family} {look} min "
            f"{'segui' if trend==1 else 'inverti'} | "
            f"{'long+short' if direction==0 else 'long' if direction==1 else 'short'} | "
            f"volume >= {vol:.1f}x | durata {HOLDS[c['horizon']]} min | "
            f"max {c['maxtrades']} operazioni/giorno | capitale {c['fraction']*100:.0f}%")

def evaluate(c,book,arrays,lengths,begin,finish,details=False):
    which,sides=book
    e,x,w=arrays
    vals=[];daily=[]
    for cost in COSTS:
        v,d=simulate(which,sides,e,x,w,lengths,c["rule"],c["horizon"],HOLDS[c["horizon"]],
                     c["maxtrades"],c["fraction"],begin,finish,cost,details)
        vals.append(v);daily.append(d)
    return vals,daily

def three(vals):
    return {f"{int(cost)}bp":metrics(v) for cost,v in zip(COSTS,vals)}

def score_result(vals,needed,both):
    if any(not np.isfinite(v).all() or v[6]<needed or v[9]>0 or
           (both and (v[11]<10 or v[12]<10)) for v in vals):
        return -1e9
    # Criterio fissato prima del 2019: peggiore rendimento ai tre costi,
    # penalizzato per drawdown. Evita di premiare il solo caso favorevole.
    return float(min(v[3] for v in vals)-.5*max(v[17] for v in vals))

def shortlist(universe,book,arrays,lengths,dates,cut,stats,count=3):
    results={True:[],False:[]}
    tested=0
    for rule in range(len(RULES)):
        both=RULES[rule][-1]==0
        for horizon in range(len(HOLDS)):
            variants=((1,1.),) if universe.startswith("titolo:") else ((1,1.),(1,.5),(3,1.),(3,.5))
            for mx,f in variants:
                c=dict(universe=universe,rule=rule,horizon=horizon,maxtrades=mx,fraction=f)
                vals,_=evaluate(c,book,arrays,lengths,0,cut)
                tested+=1
                rank=score_result(vals,150,both)
                if rank>-1e8:
                    results[both].append((rank,c,three(vals)))
    stats["configurazioni_distinte"]+=tested
    stats["backtest_sviluppo"]+=tested*len(COSTS)
    stats["configurazioni_per_ambito"][universe]=tested
    finalists=[]
    for both,bucket in results.items():
        bucket.sort(key=lambda t:t[0],reverse=True)
        for rank,c,v in bucket[:count]:
            vals,_=evaluate(c,book,arrays,lengths,cut,len(lengths))
            stats["configurazioni_calibrate"]+=1
            stats["backtest_calibrazione"]+=len(COSTS)
            ca=score_result(vals,60,both)
            cal=three(vals)
            replay, daily=evaluate(c,book,arrays,lengths,0,len(lengths),details=True)
            stats["backtest_riepilogo_ricerca"]+=len(COSTS)
            annuale={f"{int(cost)}bp":years_table(dates,d) for cost,d in zip(COSTS,daily)}
            fit=bool(ca>-1e8 and all(v[k]["annuo_220_pct"]>0 and cal[k]["annuo_220_pct"]>0 for k in v))
            finalists.append(dict(config=c,descrizione=description(c),bidirezionale=both,
                sviluppo=v,calibrazione=cal,riepilogo_2004_2018=three(replay),annuale_ricerca=annuale,
                ranking_sviluppo=rank,ranking=min(rank,ca),
                regge_in_ricerca=fit))
    return finalists

def group_names(symbol):
    if symbol in ETF_1X:return ("fondi","fondi_1x")
    if symbol in ETF:return ("fondi",)
    return ("azioni",)

def members_for(scope,symbols):
    if scope.startswith("titolo:"):
        t=scope.split(":",1)[1]
        return [t] if t in symbols else []
    return [s for s in symbols if scope in group_names(s)]

def inventory(z):
    members=list_symbols(z)
    missing=sorted(ETF-set(members))
    if missing:
        print("ATTENZIONE: ETF assenti dallo ZIP:",", ".join(missing),flush=True)
    return members

def init_book(shape):
    return [np.full(shape,-np.inf,np.float32),np.full(shape,-1,np.int16),np.zeros(shape,np.int8)]

def load_books(archive,dates,opens,lengths,stats=None,selected=None):
    """Questa funzione apre unicamente lo ZIP 2004-2023 passato dal chiamante.
    Prima ricerca e poi verifica, ciascuna con il proprio calendario.
    """
    with zipfile.ZipFile(archive) as z:
        records=metadata(z,str(dates[-1]))
        members=inventory(z)
        if selected is None:
            symbols=sorted(members)
            scopes=["azioni","fondi","fondi_1x"]
        else:
            scopes=sorted({c["config"]["universe"] for c in selected.values()})
            required=sorted({s for c in selected.values() for s in c["paniere"]})
            missing=set(required)-set(members)
            if missing:
                raise ValueError(f"Paniere fissato non presente: {sorted(missing)}")
            symbols=required
        if not symbols:
            raise ValueError("Nessun simbolo eleggibile.")
        n,d,m=len(symbols),len(dates),len(SLOTS)
        shape=(len(RULES),d,m)
        entry=np.full((n,d,m),np.nan,np.float32)
        exits=np.full((n,len(HOLDS),d,m),np.nan,np.float32)
        when=np.full(exits.shape,390,np.int16)
        arrays=(entry,exits,when)
        books={universe:init_book(shape) for universe in scopes}
        frozen_members={u:set(members_for(u,symbols)) for u in scopes}
        if selected is not None:
            frozen_members={}
            for c in selected.values():
                u=c["config"]["universe"]
                frozen_members.setdefault(u,set()).update(c["paniere"])
        cut=int(np.searchsorted(dates,BOUNDARY))
        candidates=[]; quality=[]
        for j,sym in enumerate(symbols):
            a,q=read_symbol(z,members[sym],opens,lengths)
            q["titolo"]=sym
            q["dal"]=str(dates[q["first"]]) if q["first"]>=0 else None
            q["al"]=str(dates[q["last"]]) if q["last"]>=0 else None
            q["copertura_pct"]=round(100*q["valid"]/q["expected"],2) if q["expected"] else 0
            valid=np.isfinite(a[:,:,0])
            for year in sorted(set(d[:4] for d in dates)):
                use=np.array([d.startswith(year) for d in dates])
                q[f"sedute_{year}"]=int(valid[use].any(1).sum())
                q[f"barre_{year}"]=int(valid[use].sum())
            del valid
            quality.append(q)
            if not q["valid"]:
                print(f"{j+1:3}/{n} {sym:8} nessuna barra valida nel periodo",flush=True)
                continue
            factor=split_factors(sym,dates,records)
            q["split_applicati"]=sum(name==sym and day<=dates[-1] for name,day in records)
            score,side=signal_matrix(a,lengths,factor)
            entry[j],exits[j],when[j]=fills(a,lengths)
            del a
            for universe,(best,which,sides) in books.items():
                if sym in frozen_members[universe]:
                    improve=score>best
                    np.copyto(best,score,where=improve)
                    np.copyto(which,j,where=improve)
                    np.copyto(sides,side,where=improve)
                    del improve
            if selected is None:
                w=np.where(side!=0,j,-1).astype(np.int16)
                candidates.extend(shortlist("titolo:"+sym,(w,side),arrays,lengths,dates,cut,stats,count=2))
                del w
            print(f"{j+1:3}/{n} {sym:8} {q['sessions']:5} sedute | "
                  f"{q['copertura_pct']:6.2f}% barre | {q['dal']} - {q['al']}",flush=True)
            del score,side
        if selected is None:
            for name,(sc,w,side) in books.items():
                candidates.extend(shortlist(name,(w,side),arrays,lengths,dates,cut,stats,count=20))
            candidates.sort(key=lambda a:a["ranking"],reverse=True)
        return candidates,quality,books,arrays,symbols

def years_table(dates,daily):
    rows=[];prev=CAPITAL
    for y in sorted(set(d[:4] for d in dates)):
        a=daily[np.array([d.startswith(y) for d in dates])]
        if not len(a):continue
        end=float(a[-1,0])
        peak=np.maximum.accumulate(np.r_[prev,a[:,0]])[1:]
        dd=float(np.max(1-a[:,0]/peak)*100) if np.all(peak>0) else None
        t=int(a[:,3].sum());w=int(a[:,7].sum())
        rows.append(dict(anno=y,sedute=len(a),operazioni=t,vinte=w,
                         vinte_pct=round(100*w/t,2) if t else 0,
                         long=int(a[:,8].sum()),short=int(a[:,9].sum()),
                         utile_eur=round(end-prev,2),rendimento_pct=round((end/prev-1)*100,2) if prev>0 else None,
                         drawdown_pct=round(dd,2) if dd is not None else None,patrimonio=round(end,2),riserva=round(float(a[-1,2]),2)))
        prev=end
    return rows

def write_csv(path,rows):
    if rows:
        keys=list(dict.fromkeys(k for row in rows for k in row))
        with path.open("w",newline="",encoding="utf-8") as f:
            writer=csv.DictWriter(f,fieldnames=keys)
            writer.writeheader();writer.writerows(rows)

def make_selection(candidates,symbols):
    # Le tre prove principali vengono congelate separatamente prima del 2019.
    # L'alternativa monodirezionale è una prova separata, non modifica il risultato principale.
    selected={}
    for group in ("azioni","fondi","fondi_1x"):
        for both in (True,False):
            pool=[]
            for row in candidates:
                c=row["config"];u=c["universe"]
                included=u==group or (u.startswith("titolo:") and group in group_names(u.split(":",1)[1]))
                if included and row["bidirezionale"]==both:
                    pool.append(row)
            if not pool:
                continue
            # Prima preferiamo candidati positivi ai tre costi nei due periodi,
            # poi il ranking penalizzato per drawdown già fissato.
            best=max(pool,key=lambda r:(r["regge_in_ricerca"],r["ranking"],r["ranking_sviluppo"]))
            selected[group+("_LS" if both else "_mono")]={
                **best,"paniere":members_for(best["config"]["universe"],symbols)}
    # Confronto dedicato di ciascun fondo, fissato anche questo prima del 2019.
    for sym in sorted(ETF):
        pool=[r for r in candidates if r["config"]["universe"]=="titolo:"+sym and r["bidirezionale"]]
        if pool:
            best=max(pool,key=lambda r:(r["regge_in_ricerca"],r["ranking"],r["ranking_sviluppo"]))
            selected[sym+"_LS"]={**best,"paniere":[sym]}
    return selected

def archive_stamp(archive):
    st=archive.stat()
    if not archive.is_file():raise ValueError("Archivio non leggibile")
    return {"size":st.st_size,"mtime_ns":st.st_mtime_ns}

def research(archive,out):
    if (out/"congelate.json").exists():
        raise SystemExit("Ricerca già congelata: usa verifica o tutto. Non sovrascrivo le strategie.")
    dates,opens,lengths=calendar(*TRAIN)
    stats=dict(configurazioni_distinte=0,backtest_sviluppo=0,configurazioni_calibrate=0,
               backtest_calibrazione=0,backtest_riepilogo_ricerca=0,configurazioni_per_ambito={})
    stamp=archive_stamp(archive)
    candidates,quality,books,arrays,symbols=load_books(archive,dates,opens,lengths,stats=stats)
    del books,arrays
    if stamp!=archive_stamp(archive):
        raise SystemExit("Lo ZIP è cambiato durante la ricerca: interrompo.")
    write_csv(out/"copertura_ricerca.csv",quality)
    jsave(out/"classifica_ricerca.json",candidates)
    jsave(out/"conteggio.json",stats)
    selected=make_selection(candidates,symbols)
    jsave(out/"congelate.json",dict(versione=source_hash(),archivio=stamp,scelte=selected,stats=stats,
        copertura_ricerca=quality))
    print("\nSCELTE CONGELATE PRIMA DEL 2019",flush=True)
    for name,row in selected.items():
        print(f"{name}: {row['descrizione']} | 2015-18 {row['calibrazione']['5bp']['annuo_220_pct']:+.2f}% annuo | regge in ricerca: {row['regge_in_ricerca']}")
    print(f"Configurazioni distinte provate: {stats['configurazioni_distinte']:,}")
    print("Non è stata usata la verifica 2019-2023 per scegliere.")

def verify(archive,out):
    saved=json.loads((out/"congelate.json").read_text())
    if saved["versione"]!=source_hash() or saved["archivio"]!=archive_stamp(archive):
        raise SystemExit("Codice o archivio cambiato dopo la scelta; verifica interrotta.")
    selected=saved["scelte"]
    report=dict(periodo_verifica=list(TEST),sedute=0,capitale=CAPITAL,
                obiettivo_pct=TARGET,statistiche=saved["stats"],risultati={},
                copertura_ricerca=saved["copertura_ricerca"],
                ipotesi=dict(commissione_euro_per_ordine=FEE,costi_lato_bp=list(COSTS),
                    short_bp_aggiuntivi=SHORT_BPS,cambio_usd_eur=FX,riserva=RESERVE,
                    fiscale="escluso: netto dei costi prima delle imposte",
                    drawdown="di fine seduta e su trade chiusi, non mark-to-market intraminuto",
                    leva="TQQQ e SQQQ incorporano leva; fondi_1x li esclude",
                    universo="azioni Nasdaq 100 attuali, non composizione storica",
                    stop="uscita a tempo, nessuno stop intratrade",
                    intervallo_segnali="ogni 10 minuti; entrata all apertura del minuto successivo"))
    report["ambiti_non_valutabili"]=[name for name in ("azioni_LS","fondi_LS","fondi_1x_LS","QQQ_LS","SPY_LS","TQQQ_LS","SQQQ_LS") if name not in selected]
    if not selected:
        report["conclusione"]="Nessuna configurazione ha superato i requisiti minimi nella ricerca."
        jsave(out/"esito_finale.json",report)
        print(report["conclusione"])
        return
    dates,opens,lengths=calendar(*TEST)
    _,quality,books,arrays,symbols=load_books(archive,dates,opens,lengths,selected=selected)
    if saved["archivio"]!=archive_stamp(archive):
        raise SystemExit("Lo ZIP è cambiato durante la verifica: interrompo.")
    write_csv(out/"copertura_verifica.csv",quality)
    report["sedute"]=len(dates)
    report["copertura_verifica"]=quality
    rows=[]
    for name,row in selected.items():
        cfg=row["config"];_,w,s=books[cfg["universe"]]
        vals,dailies=evaluate(cfg,(w,s),arrays,lengths,0,len(dates),details=True)
        numbers=three(vals)
        annual={f"{int(cost)}bp":years_table(dates,daily) for cost,daily in zip(COSTS,dailies)}
        for cost,tab in annual.items():
            for r in tab:
                rows.append(dict(ambito=name,fase="verifica",costo_per_lato=cost,**r))
        for cost,tab in row["annuale_ricerca"].items():
            for r in tab:
                rows.append(dict(ambito=name,fase="ricerca",costo_per_lato=cost,**r))
        good=bool(row["regge_in_ricerca"] and score_result(vals,100,row["bidirezionale"])>-1e8
                  and all(v[3]>0 for v in vals)
                  and sum(r["rendimento_pct"]>0 for r in annual["10bp"] if r["rendimento_pct"] is not None)>=3)
        reached=bool(good and vals[1][3]>=TARGET)
        report["risultati"][name]=dict(descrizione=row["descrizione"],paniere=row["paniere"],
            bidirezionale=row["bidirezionale"],
            sviluppo=row["sviluppo"],calibrazione=row["calibrazione"],
            riepilogo_2004_2018=row["riepilogo_2004_2018"],annuale_ricerca=row["annuale_ricerca"],
            verifica=numbers,annuale=annual,
            regge=good,raggiunge_25_pct_costi_5bp=reached,
            raggiunge_25_pct_costi_10bp=bool(good and vals[2][3]>=TARGET),
            pnl_meno_miglior_giorno_5bp=round(float(vals[1][0]-CAPITAL-dailies[1][:,4].max()),2))
    report["statistiche"]["configurazioni_verificate"]=len(selected)
    report["statistiche"]["backtest_verifica"]=len(selected)*len(COSTS)
    main=[v for v in report["risultati"].values() if v["bidirezionale"]]
    report["conclusione"]=("Almeno una strategia bidirezionale supera i criteri e il 25% a costi intermedi."
        if any(v["raggiunge_25_pct_costi_5bp"] for v in main)
        else "Nessuna strategia bidirezionale ha dimostrato il 25% annuo con i criteri stabiliti.")
    write_csv(out/"annuale.csv",rows)
    jsave(out/"esito_finale.json",report)
    print("\nESITO 2019-2023 (rendimenti annualizzati su 220 sedute, netti dei costi, ante imposte)")
    print(f"{'Ambito':16} {'0,02%':>10} {'0,05%':>10} {'0,10%':>10} {'DD 5bp':>9} {'Trade':>8} {'Vinte':>8} {'Regge':>7}")
    for name,r in report["risultati"].items():
        v=r["verifica"];m=v["5bp"]
        print(f"{name:16} {v['2bp']['annuo_220_pct']:9.2f}% {m['annuo_220_pct']:9.2f}% "
              f"{v['10bp']['annuo_220_pct']:9.2f}% {m['drawdown_trade_chiusi_pct']:8.2f}% "
              f"{int(m['trade']):8} {int(m['vincenti']):8} {str(r['regge']):>7}")
    print(report["conclusione"])
    print(f"Configurazioni distinte: {saved['stats']['configurazioni_distinte']:,}")
    print(f"Backtest a scenari di costo: {saved['stats']['backtest_sviluppo']+saved['stats']['backtest_calibrazione']+saved['stats']['backtest_riepilogo_ricerca']+len(selected)*len(COSTS):,}")
    print("File da inviare:",out/"esito_finale.json")
    print("Ipotesi: prezzi USD, cambio 1,10 costante, commissione 1 EUR/ordine oltre ai costi per lato; short 2 bp aggiuntivi per trade.")
    print("Fiscalità esclusa; ETF TQQQ/SQQQ hanno leva incorporata, azioni con survivorship bias. Risultato storico, non previsione.")

def selftest():
    from datetime import datetime,timezone
    dates=np.array(["2017-01-03","2017-01-04"])
    opens=np.array([int(datetime.fromisoformat(d+"T14:30:00+00:00").timestamp()) for d in dates])
    lengths=np.array([390,210],dtype=np.int16)
    with tempfile.TemporaryDirectory() as tmp:
        f=Path(tmp)/"test.zip"
        header="t,o,h,l,c,v\n"
        rows="".join(f"{o+60*m},100,101,99,100,2000\n" for o,len0 in zip(opens,lengths) for m in range(len0))
        with zipfile.ZipFile(f,"w") as z:
            z.writestr("LEGGIMI.txt","Prezzi di prova sintetici")
            z.writestr("splits.csv","titolo,data,rapporto\nTEST,2017-01-04,2\nTEST,2024-01-01,3\n")
            z.writestr("TEST.csv.gz",gzip.compress(header.encode())+gzip.compress(rows.encode()))
        with zipfile.ZipFile(f) as z:
            records=metadata(z)
            a,q=read_symbol(z,list_symbols(z)["TEST"],opens,lengths)
    assert q["valid"]==600 and np.isnan(a[1,210,0])
    factor=split_factors("TEST",dates,records)
    assert np.array_equal(factor,[2,1])
    a[0,30,:4]=[100,103,99,102]
    sc,side=signal_matrix(a,lengths,factor)
    assert np.isfinite(sc[:,0,0]).any() and not np.isfinite(sc[:,1,0]).any()
    # Il segnale della barra 30 non può entrare al prezzo 30.
    a[0,31,:4]=[101,103,99,101]
    a[0,32,:4]=[103,104,101,103]
    entry,x,w=fills(a,lengths)
    assert entry[0,0]==101 and x[0,0,0]==103 and w[0,0,0]==32
    b=np.full((len(RULES),2,len(SLOTS)),-1,np.int16);s=np.zeros_like(b,dtype=np.int8)
    b[0,0,0]=0;s[0,0,0]=1
    v,d=simulate(b,s,entry[None],x[None],w[None],lengths,0,0,1,1,1.,0,2,5.,True)
    assert v[6]==1 and v[7]==1 and v[2]>0 and abs(v[0]-v[1]-v[2])<1e-6
    xx=x.copy();ww=w.copy();xx[0,0,0]=np.nan;ww[0,0,0]=390
    v,_=simulate(b,s,entry[None],xx[None],ww[None],lengths,0,0,1,1,1.,0,2,5.,False)
    assert v[9]==1
    print("AUTOTEST OK: LEGGIMI, splits, gzip, minuto successivo, seduta corta, riserva, verifica uscite.")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("azione",choices=["autotest","ricerca","verifica","tutto"])
    a=p.parse_args()
    if a.azione=="autotest":selftest();return
    if not HAS_NUMBA:raise SystemExit("Numba non disponibile. Usa il Python della .venv.")
    # Non percorre altre cartelle e non cerca file. Una sola sorgente, un solo output locale.
    archive=ARCHIVE
    if not archive.is_file():raise SystemExit(f"Archivio non trovato: {archive}")
    out=OUTPUT;out.mkdir(parents=True,exist_ok=True)
    if a.azione=="ricerca" or (a.azione=="tutto" and not (out/"congelate.json").exists()):
        research(archive,out)
    if a.azione in ("verifica","tutto"):
        if not (out/"congelate.json").is_file():raise SystemExit("Esegui prima ricerca.")
        verify(archive,out)
    print("Risultati locali:",out)

if __name__=="__main__":
    main()
