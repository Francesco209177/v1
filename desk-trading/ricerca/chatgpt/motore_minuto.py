#!/usr/bin/env python3
"""Scanner intraday multi-trade: solo archivio locale 2004-2023.
Richiede motore_2004_2023.py nella stessa directory. Nessun broker, nessuna rete.
"""
import os
for k in ("OMP_NUM_THREADS","OPENBLAS_NUM_THREADS","MKL_NUM_THREADS","NUMBA_NUM_THREADS"):
    os.environ.setdefault(k,"4")
import argparse, csv, gzip, hashlib, json, math, tempfile, zipfile
from pathlib import Path
import numpy as np
from motore_2004_2023 import (metadata, inventory, calendar, read_symbol, split_factors,
    archive_stamp, jsave, write_csv, ETF, ETF_1X, ARCHIVE, TRAIN, TEST, CAPITAL,
    RESERVE, FX, FEE, SHORT_BPS, HAS_NUMBA, njit)

OUT=Path.home()/"risultati-nasdaq-chatgpt-minuto"
COSTS=(2.,5.,10.)
ACTIVE_MIN=.80
TRADES_MIN=3.
TARGET=25.
LOOKS=(1,3,5,15)
# Segnali ogni minuto, non solo ogni dieci. Le soglie sono fissate prima della verifica.
SIGNALS=[(f,k,d,t) for f,k in ([("movimento",k) for k in LOOKS]+[("VWAP",30),("rottura",10)])
          for d in (1,-1) for t in (1.,1.5)]
HOLDS=(1,3,5,10,20,30)
PROFILES=(("rapido",.0015,.003,2),("medio",.003,.006,3),("largo",.006,.012,5),("solo_stop_target",.004,.008,0))
MAXTRADES=(5,8)
FRACTIONS=(.5,1.)
SCOPES=("azioni","fondi","fondi_1x")

def code_hash():
    h=hashlib.sha256()
    for name in ("motore_minuto.py","motore_2004_2023.py"):
        h.update(Path(__file__).with_name(name).read_bytes())
    return h.hexdigest()

def groups(sym):
    if sym in ETF_1X:return ("fondi","fondi_1x")
    if sym in ETF:return ("fondi",)
    return ("azioni",)

def rolling_sum(a,k):
    z=np.concatenate((np.zeros((len(a),1),np.float64),np.cumsum(a,axis=1,dtype=np.float64)),axis=1)
    result=np.full(a.shape,np.nan,np.float64)
    result[:,k-1:]=z[:,k:]-z[:,:-k]
    return result

def indicators(a,factor):
    # Il segnale della barra m è noto alla fine della barra m.
    raw=a[:,:,3].astype(np.float64); vol=a[:,:,4].astype(np.float64)
    c=raw/factor[:,None]; v=vol*factor[:,None]
    valid=np.isfinite(c)&np.isfinite(v)&(c>0)&(v>0)
    with np.errstate(divide="ignore",invalid="ignore"):
        lc=np.log(c)
        ret=np.full(c.shape,np.nan)
        ret[:,1:]=lc[:,1:]-lc[:,:-1]
        sigma=np.sqrt(rolling_sum(np.nan_to_num(ret,nan=0.)**2,30)/30)
        v5=rolling_sum(np.nan_to_num(v,nan=0.),5)/5
        v30=rolling_sum(np.nan_to_num(v,nan=0.),30)
        ratio=v5/((v30-v5*5)/25)
        dollars=rolling_sum(np.nan_to_num(raw*vol,nan=0.),30)/30
        good=(rolling_sum(valid.astype(np.int8),31)==31)&(sigma>0)&(raw>=5)&(dollars>=100_000)&(ratio>=.8)
        # Obiettivo: confrontare movimenti significativi e deviazioni; niente dati futuri nel segnale.
        features={}
        for family,k in dict.fromkeys((f,k) for f,k,d,t in SIGNALS):
            if family=="movimento":
                r=np.full(c.shape,np.nan);r[:,k:]=lc[:,k:]-lc[:,:-k]
                strength=np.abs(r)/(sigma*np.sqrt(k))
            elif family=="VWAP":
                typical=(a[:,:,1]+a[:,:,2]+a[:,:,3])/3/factor[:,None]
                weighted=rolling_sum(np.nan_to_num(typical*v,nan=0.),30)/v30
                r=lc-np.log(weighted);strength=np.abs(r)/(sigma*np.sqrt(15.))
            else:
                h=a[:,:,1]/factor[:,None];l=a[:,:,2]/factor[:,None]
                prior_hi=np.full(c.shape,np.nan);prior_lo=np.full(c.shape,np.nan)
                prior_hi[:,k:]=np.lib.stride_tricks.sliding_window_view(h[:,:-1],k,axis=1).max(2)
                prior_lo[:,k:]=np.lib.stride_tricks.sliding_window_view(l[:,:-1],k,axis=1).min(2)
                r=np.where(c>prior_hi,np.log(c/prior_hi),np.where(c<prior_lo,np.log(c/prior_lo),0.))
                strength=np.abs(r)/sigma
            features[(family,k)]=(r,strength)
        for family,k,d,threshold in SIGNALS:
            r,s=features[(family,k)]
            ok=good&np.isfinite(s)&(s>=threshold)&(np.abs(r)>=.0005)
            yield np.where(ok,s,-np.inf).astype(np.float32),np.where(ok,np.sign(np.nan_to_num(r))*d,0).astype(np.int8)

def build(archive,period,chosen=None,frozen=None):
    dates,opens,lengths=calendar(*period)
    with zipfile.ZipFile(archive) as z:
        records=metadata(z,str(dates[-1]));members=inventory(z)
        syms=sorted(members if frozen is None else set(s for ss in frozen.values() for s in ss))
        if set(syms)-set(members):raise ValueError("Paniere congelato incompleto.")
        scopes=SCOPES if chosen is None else tuple(chosen)
        n,D=len(syms),len(dates)
        # Solo open e close, non tutte le barre OHLCV in memoria.
        prices=np.full((n,D,390,2),np.nan,np.float32)
        # In verifica si costruisce soltanto il segnale congelato per ciascun ambito.
        shape=(len(SIGNALS),D,390)
        books={s:[np.full(shape if chosen is None else (1,D,390),-np.inf,np.float32),
                  np.full(shape if chosen is None else (1,D,390),-1,np.int16),
                  np.zeros(shape if chosen is None else (1,D,390),np.int8)] for s in scopes}
        quality=[]
        for j,sym in enumerate(syms):
            a,q=read_symbol(z,members[sym],opens,lengths)
            q["titolo"]=sym;q["dal"]=str(dates[q["first"]]) if q["first"]>=0 else None
            q["al"]=str(dates[q["last"]]) if q["last"]>=0 else None
            q["copertura_pct"]=100*q["valid"]/q["expected"] if q["expected"] else 0
            quality.append(q)
            if q["valid"]:
                prices[j,:,:,0]=a[:,:,0];prices[j,:,:,1]=a[:,:,3]
                factor=split_factors(sym,dates,records)
                for k,(score,side) in enumerate(indicators(a,factor)):
                    for scope,(best,which,sides) in books.items():
                        if scope not in groups(sym) or (frozen is not None and sym not in frozen[scope]):continue
                        if chosen is not None and k!=chosen[scope]["config"]["signal"]:continue
                        index=k if chosen is None else 0
                        improve=score>best[index]
                        np.copyto(best[index],score,where=improve)
                        np.copyto(which[index],j,where=improve)
                        np.copyto(sides[index],side,where=improve)
                del score,side
            del a
            print(f"{j+1:3}/{n} {sym:8} {q['sessions']:5} sedute | {q['copertura_pct']:6.1f}% barre",flush=True)
    return dates,lengths,syms,prices,books,quality

@njit(cache=True)
def replay(which,side,prices,lengths,signal,hold,stop,target,no_progress,cap,fraction,begin,end,cost,details=False):
    # Un'unica posizione; segnali alle chiusure, esecuzione all'open successivo.
    cash=peak=tradepeak=CAPITAL;reserve=dd=trade_dd=0.
    trades=wins=longs=shorts=active=missing=unresolved=late=0
    stops=targets=times=abandons=duration=observations_missing=0
    positive=negative=0.
    daily=np.zeros((end-begin if details else 0,10),np.float64)
    bps=cost/10000.
    for d in range(begin,end):
        m=30;count=0;day_pnl=0.;day_wins=day_long=day_short=day_dur=0
        # Anche in seduta corta, ultimo ordine di uscita programmato 5 min prima della chiusura.
        last=int(lengths[d])-5
        while m+1+hold<=last and count<cap and cash>FEE:
            j=which[signal,d,m];s=side[signal,d,m]
            if j<0 or s==0:
                m+=1;continue
            ent=m+1;p=np.float64(prices[j,d,ent,0])
            if not np.isfinite(p):
                missing+=1;m+=1;continue
            qty=math.floor(max(cash*fraction-FEE,0.)*FX/(p*(1+bps)))
            if qty<=0:
                m+=1;continue
            planned=ent+hold;reason=0
            # Controllo stop/target a fine minuto; non si assume il fill al prezzo dello stop.
            for t in range(ent,planned):
                c=np.float64(prices[j,d,t,1])
                if not np.isfinite(c):
                    observations_missing+=1;continue
                r=s*(c/p-1.)
                if r<=-stop:
                    planned=t+1;reason=1;break
                if r>=target:
                    planned=t+1;reason=2;break
                break_even=2*bps+2*FEE*FX/(qty*p)+(SHORT_BPS/10000. if s<0 else 0.)
                if no_progress>0 and t-ent+1>=no_progress and r<break_even:
                    planned=t+1;reason=3;break
            exit_at=planned
            while exit_at<int(lengths[d]) and not np.isfinite(prices[j,d,exit_at,0]):
                exit_at+=1
            if exit_at==int(lengths[d]):
                unresolved+=1
                pnl=-qty*p/FX-2*FEE # stress convenzionale, uscita non osservabile
                m=int(lengths[d])
            else:
                x=np.float64(prices[j,d,exit_at,0])
                pnl=qty*(s*(x-p)-bps*(p+x))/FX-2*FEE
                if s<0:pnl-=qty*p/FX*SHORT_BPS/10000.
                late+=int(exit_at>planned)
                m=exit_at   # segnale alla chiusura del minuto di uscita, poi nuova entrata
            dur=exit_at-ent
            duration+=dur;day_dur+=dur
            stops+=int(reason==1);targets+=int(reason==2);abandons+=int(reason==3);times+=int(reason==0)
            cash+=pnl;day_pnl+=pnl;trades+=1;count+=1
            trade_total=cash+reserve;tradepeak=max(tradepeak,trade_total)
            trade_dd=max(trade_dd,1-trade_total/tradepeak)
            if pnl>0:
                wins+=1;day_wins+=1;positive+=pnl
            else:negative-=pnl
            if s>0:longs+=1;day_long+=1
            else:shorts+=1;day_short+=1
        if count:active+=1
        total=cash+reserve
        gain=max(total-peak,0.)*RESERVE
        reserve+=gain;cash-=gain;peak=max(peak,total);dd=max(dd,1-total/peak)
        if details:
            daily[d-begin,0]=total;daily[d-begin,1]=cash;daily[d-begin,2]=reserve
            daily[d-begin,3]=count;daily[d-begin,4]=day_pnl;daily[d-begin,5]=day_wins
            daily[d-begin,6]=day_long;daily[d-begin,7]=day_short;daily[d-begin,8]=day_dur
            daily[d-begin,9]=int(count>0)
    total=cash+reserve
    ann=((total/CAPITAL)**(220./max(1,end-begin))-1)*100 if total>0 else -100.
    return np.array([total,cash,reserve,ann,dd*100,trade_dd*100,trades,wins,longs,shorts,active,
        active/max(1,end-begin)*100,trades/max(1,active),duration/max(1,trades),missing,unresolved,
        late,observations_missing,stops,targets,times,abandons,positive,negative]),daily

NAMES=("patrimonio","operativo","riserva","annuo_220_pct","drawdown_seduta_pct","drawdown_trade_pct",
       "trade","vinte","long","short","sedute_operate","sedute_operate_pct","trade_per_seduta_attiva",
       "durata_media_min","ordini_non_eseguiti","uscite_irrisolte","uscite_ritardate","minuti_in_posizione_senza_close",
       "stop","target","uscite_tempo","abbandoni","profitti","perdite")
def metrics(v):
    result={k:round(float(x),6) for k,x in zip(NAMES,v)}
    result["trade_per_seduta_totale"]=round(float(v[12]*v[11]/100),6)
    return result
def eligible(v):
    return np.isfinite(v).all() and v[11]>=100*ACTIVE_MIN and v[12]>=TRADES_MIN and v[15]==0 and v[8]>=10 and v[9]>=10
def rank(v):
    return float(v[3]-.5*v[5])
def describe(c):
    f,k,d,t=SIGNALS[c["signal"]];name,st,tp,np0=PROFILES[c["profile"]]
    return f"{c['scope']} | {f} {k}min {'trend' if d==1 else 'reversal'} soglia {t} | {c['hold']}min, {name}, max {c['cap']}/giorno, quota {c['fraction']*100:.0f}%"
def eval_one(c,books,prices,lengths,begin,end,cost,details=False,frozen=False):
    _,w,s=books[c["scope"]];_,st,tp,ab=PROFILES[c["profile"]]
    return replay(w,s,prices,lengths,0 if frozen else c["signal"],c["hold"],st,tp,ab,c["cap"],c["fraction"],begin,end,cost,details)
def eval_costs(c,books,prices,lengths,begin,end,details=False,frozen=False):
    vals={};daily={}
    for cost in COSTS:
        v,d=eval_one(c,books,prices,lengths,begin,end,cost,details,frozen)
        vals[int(cost)]=v;daily[int(cost)]=d
    return vals,daily
def all_metrics(vals):return {f"{k}bp":metrics(v) for k,v in vals.items()}
def both_periods(vals,cal):
    return all(eligible(v) and v[3]>0 for v in [*vals.values(),*cal.values()])
def annual(dates,daily):
    rows=[];prev=CAPITAL
    for year in sorted(set(d[:4] for d in dates)):
        a=daily[np.array([d.startswith(year) for d in dates])]
        end=float(a[-1,0]);t=int(a[:,3].sum());days=int(a[:,9].sum())
        rows.append(dict(anno=year,sedute=len(a),sedute_operate=days,sedute_operate_pct=round(100*days/len(a),2),
            trade=t,vinte=int(a[:,5].sum()),long=int(a[:,6].sum()),short=int(a[:,7].sum()),
            durata_media_min=round(float(a[:,8].sum())/max(1,t),2),
            rendimento_pct=round((end/prev-1)*100,2) if prev>0 else None,patrimonio=round(end,2),
            riserva=round(float(a[-1,2]),2)))
        prev=end
    return rows

def select(archive,out):
    stamp=archive_stamp(archive)
    dates,lengths,syms,prices,books,q=build(archive,TRAIN)
    tested=screen_sims=deep_sims=0;selected={};finalists={}
    for scope in SCOPES:
        # ETF: periodo comune disponibile dal 2014; azioni: si sfrutta tutto il periodo.
        start=int(np.searchsorted(dates,"2014-01-01")) if scope!="azioni" else 0
        cut=int(np.searchsorted(dates,"2017-01-01" if scope!="azioni" else "2015-01-01"))
        screened=[]
        for sig in range(len(SIGNALS)):
            for hold in HOLDS:
                for profile in range(len(PROFILES)):
                    for cap in MAXTRADES:
                        for fraction in FRACTIONS:
                            c=dict(scope=scope,signal=sig,hold=hold,profile=profile,cap=cap,fraction=fraction)
                            v,_=eval_one(c,books,prices,lengths,start,cut,5)
                            ca,_=eval_one(c,books,prices,lengths,cut,len(dates),5)
                            tested+=1;screen_sims+=2
                            if not np.isfinite(v).all() or not np.isfinite(ca).all() or min(v[6],ca[6])<10:continue
                            screened.append((bool(eligible(v) and eligible(ca)),min(rank(v),rank(ca)),c))
        screened.sort(key=lambda t:(t[0],t[1]),reverse=True)
        usable=sum(x[0] for x in screened)
        print(f"{scope}: {len(screened)} configurazioni con trade, {usable} rispettano frequenza e qualità nei due periodi fino al 2018",flush=True)
        rows=[]
        for _,__,c in screened[:30]:
            dev,_=eval_costs(c,books,prices,lengths,start,cut)
            cal,_=eval_costs(c,books,prices,lengths,cut,len(dates))
            deep_sims+=6
            freq=all(eligible(v) for v in [*dev.values(),*cal.values()])
            fit=both_periods(dev,cal)
            score=min(rank(v) for v in [*dev.values(),*cal.values()])
            rows.append(dict(config=c,descrizione=describe(c),frequenza_ok=bool(freq),regge_ricerca=bool(fit),
                             ranking=score,sviluppo=all_metrics(dev),calibrazione=all_metrics(cal),
                             periodi=[[str(dates[start]),str(dates[cut-1])],[str(dates[cut]),str(dates[-1])]]))
        rows.sort(key=lambda r:(r["frequenza_ok"],r["regge_ricerca"],r["ranking"]),reverse=True)
        finalists[scope]=rows
        if rows:
            selected[scope]=rows[0]
            print("CONGELATA",scope,rows[0]["descrizione"],"frequenza",rows[0]["frequenza_ok"],
                  "regge",rows[0]["regge_ricerca"],flush=True)
    if stamp!=archive_stamp(archive):raise ValueError("Archivio cambiato durante ricerca.")
    frozen={scope:[s for s in syms if scope in groups(s)] for scope in selected}
    jsave(out/"congelate.json",dict(versione=code_hash(),archivio=stamp,scelte=selected,panieri=frozen,
               conteggio=dict(configurazioni=tested,screen=screen_sims,approfondimenti=deep_sims)))
    jsave(out/"finaliste.json",finalists);write_csv(out/"copertura_ricerca.csv",q)
    print("Configurazioni distinte testate:",tested,flush=True)
    print("Fase 2019-2023 ancora non utilizzata per selezione.",flush=True)

def verify(archive,out):
    state=json.loads((out/"congelate.json").read_text())
    if state["versione"]!=code_hash() or state["archivio"]!=archive_stamp(archive):raise ValueError("Archivio o codice cambiato dopo selezione.")
    chosen=state["scelte"]
    report=dict(conteggio=state["conteggio"],risultati={},criteri=dict(sedute_operate_min_pct=80,
            trade_medi_min_per_seduta_attiva=3,obiettivo_annuo_pct=25,costi_lato_bp=list(COSTS),
            commissione_eur=FEE,short_bp=SHORT_BPS,riserva=RESERVE,imposte="escluse",
            limiti="2019–2023 già consultato per precedenti strategie; non è una validazione completamente indipendente. Survivorship bias azioni; leva incorporata TQQQ/SQQQ."))
    if not chosen:
        report["conclusione"]="Nessun candidato con operazioni in ricerca.";jsave(out/"esito_finale.json",report);print(report["conclusione"]);return
    dates,lengths,syms,prices,books,q=build(archive,TEST,chosen,state["panieri"])
    if state["archivio"]!=archive_stamp(archive):raise ValueError("Archivio cambiato durante verifica.")
    write_csv(out/"copertura_verifica.csv",q)
    report["sedute_verifica"]=len(dates)
    count=0
    for scope,row in chosen.items():
        c=row["config"];vals,daily=eval_costs(c,books,prices,lengths,0,len(dates),True,True)
        count+=len(vals)
        freq=all(eligible(v) for v in vals.values())
        robust=bool(freq and row["regge_ricerca"] and all(v[3]>0 for v in vals.values()))
        result=dict(**row,verifica=all_metrics(vals),annuale={f"{k}bp":annual(dates,v) for k,v in daily.items()},
                    frequenza_verifica_ok=bool(freq),regge=robust,
                    obiettivo_25_superato=bool(robust and vals[5][3]>=TARGET))
        report["risultati"][scope]=result
        print(f"{scope:10}: {vals[5][3]:+.2f}% annuo | {vals[5][11]:.1f}% sedute attive | {vals[5][12]:.2f} op/giorno attivo | {vals[5][13]:.1f} min | {int(vals[5][6])} operazioni",flush=True)
    report["conteggio"]["backtest_verifica"]=count
    report["conclusione"]=("Almeno una configurazione supera i criteri e il 25%." if any(r["obiettivo_25_superato"] for r in report["risultati"].values()) else "Nessuna configurazione ha dimostrato il 25% con frequenza richiesta e robustezza.")
    jsave(out/"esito_finale.json",report)
    print(report["conclusione"])
    print("File:",out/"esito_finale.json")

def selftest():
    lengths=np.array([390,210],dtype=np.int16)
    a=np.full((2,390,5),np.nan,np.float32)
    for i,n in enumerate(lengths):
        a[i,:n,:]=100.;a[i,:n,4]=2000
    a[0,30,:4]=[100,102,100,102]
    a[0,31,:4]=[101,101,100,100]
    list(indicators(a,np.ones(2)))
    prices=np.stack((a[:,:,0],a[:,:,3]),axis=-1)[None]
    w=np.full((1,2,390),-1,np.int16);s=np.zeros_like(w,dtype=np.int8)
    for m in [30,40,50,60]:
        w[0,0,m]=0;s[0,0,m]=1
    v,d=replay(w,s,prices,lengths,0,3,.0015,.003,2,5,1.,0,2,5.,True)
    assert v[6]==4 and v[10]==1 and abs(v[11]-50)<1e-8 and v[18]>=1
    assert v[13]>0 and v[15]==0 and v[6]==v[8]+v[9]
    print("AUTOTEST OK: più ingressi al giorno, uscita anticipata, frequenza, costi e riserva.")

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("azione",choices=["autotest","tutto"])
    args=p.parse_args()
    if args.azione=="autotest":selftest();return
    if not HAS_NUMBA:raise SystemExit("Usa il Python della .venv.")
    if not ARCHIVE.is_file():raise SystemExit(f"Archivio non trovato: {ARCHIVE}")
    OUT.mkdir(parents=True,exist_ok=True)
    if not (OUT/"congelate.json").exists():select(ARCHIVE,OUT)
    verify(ARCHIVE,OUT)
if __name__=="__main__":main()
