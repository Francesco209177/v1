#!/usr/bin/env python3
"""Backtest offline, solo 2004–2023. Nessun broker, nessuna rete.
Segnali a candela conclusa; fill al minuto seguente. Posizioni collateralizzate.
Le statistiche sugli ETF 3x sono soltanto un confronto separato.
"""
import os
for k in ("OMP_NUM_THREADS","OPENBLAS_NUM_THREADS","MKL_NUM_THREADS","NUMBA_NUM_THREADS"):
    os.environ.setdefault(k,"4")
import argparse, csv, html, itertools, json, math, sys, tempfile, time, zipfile, hashlib
from pathlib import Path
import numpy as np
from motore_2004_2023 import calendar, metadata, list_symbols, read_symbol, split_factors, ETF, jsave
try:
    from numba import njit, prange
    NUMBA=True
except ImportError:
    NUMBA=False
    def njit(*a, **k):
        return lambda f:f
    prange=range

SCALES=(1,3,5,10,15,30)
METHODS=("armonica_regolare","armonica_con_trend","inversione_confermata")
PERIODS=np.array([4,6,9,12,18,24,36,48],np.int64)
GROUPS=("azioni","ETF_1x","misto_1x","ETF_3x_solo_diagnosi")
PHASES=((2004,2014),(2015,2018),(2019,2023))
THRESHOLDS=(.00035,.001,.0025)
RULES=list(itertools.product(range(18),range(2),THRESHOLDS,(0,1),(0,1)))
# gruppo definito separatamente; secondo indice: 0 stesso (priorità al flip), 1 nuova selezione.
# quarta dimensione: 0 nessuna soglia giornaliera, 1 +/-20; quinta: 0/1 = max 2/4 posizioni.
# Nessun limite al numero di operazioni sequenziali.
FX=1.10
RESERVE=.33
CAPITAL=10000.
# fee fissa EUR per lato, bp per lato, extra short bp all'apertura.
COSTS=((0.,0.,0.),(2.,1.,2.),(5.,1.,2.),(10.,1.,2.),(1.,0.,0.),(2.5,0.,0.))
COST_NAMES=("0bp","2bp","5bp","10bp","1bp_flat","2.5bp_flat")
CENTRAL=2
MAX_POS=4
MIN_TURN=50_000.
MIN_MOVE=.00012

def matrices():
    # Regressori su tempo relativo alla fine della finestra. Due cicli osservati.
    X=np.zeros((2,len(PERIODS),96,4))
    P=np.zeros((2,len(PERIODS),4,96))
    for mode in range(2):
        for j,p in enumerate(PERIODS):
            t=np.arange(1-2*p,1,dtype=float)
            cols=[np.ones(len(t)), np.sin(2*np.pi*t/p), np.cos(2*np.pi*t/p)]
            if mode: cols.append(t)
            mat=np.stack(cols,axis=1)
            X[mode,j,:len(t),:len(cols)]=mat
            P[mode,j,:len(cols),:len(t)]=np.linalg.pinv(mat)
    return X,P
XMAT,PMAT=matrices()

@njit(cache=True)
def harmonic(y,n,mode,X,P):
    best=0.; bestperiod=0.; bestamp=0.; bestquality=0.
    for j in range(len(PERIODS)):
        period=PERIODS[j]; length=2*period
        if n<length: continue
        start=n-length; base=y[start]
        if not np.isfinite(base): continue
        b=np.zeros(4); sy=0.; sy2=0.; sty=0.; valid=True
        for k in range(length):
            v=y[start+k]-base
            if not np.isfinite(v):
                valid=False; break
            sy+=v;sy2+=v*v;sty+=(k-(length-1)*.5)*v
            for z in range(3+mode): b[z]+=P[mode,j,z,k]*v
        if not valid: continue
        sst=sy2-sy*sy/length
        if mode: sst-=sty*sty/(length*(length*length-1)/12.)
        if sst<1e-12: continue
        sse=0.
        for k in range(length):
            v=y[start+k]-base
            yh=0.
            for z in range(3+mode):yh+=X[mode,j,k,z]*b[z]
            sse+=(v-yh)**2
        q=1.-sse/sst
        amp=math.sqrt(b[1]*b[1]+b[2]*b[2])
        if q<.55 or amp<.0002:continue
        slope=b[1]*2*math.pi/period
        if abs(slope)<1e-12:continue
        side=1. if slope>0 else -1.
        # Fit extrapolato alla prossima estremità prevista, massimo mezzo ciclo.
        last=y[n-1]-base
        excursion=0.
        for h in range(1,period//2+1):
            angle=2*math.pi*h/period
            pred=b[0]+b[1]*math.sin(angle)+b[2]*math.cos(angle)+b[3]*h
            excursion=max(excursion,side*(pred-last))
        excursion=min(excursion,2.5*amp)
        value=excursion*q
        if value>abs(best):
            best=side*value;bestperiod=float(period);bestamp=amp*2;bestquality=q
    return best,bestperiod,bestamp,bestquality

@njit(cache=True)
def features_one(a,length,X,P):
    out=np.zeros((18,390),np.float32)
    # metriche aggregate: segnali, periodo in minuti, ampiezza picco-picco, qualità,
    # verificabili al prossimo close, direzione giusta e 3 fasce orarie.
    stat=np.zeros((18,9),np.float64)
    logp=np.full(390,np.nan)
    for t in range(length):
        if np.isfinite(a[t,3]) and a[t,3]>0:logp[t]=math.log(a[t,3])
    for si in range(len(SCALES)):
        g=SCALES[si]; y=np.full(390,np.nan); n=0
        # stato ZigZag confermato con close osservati; reset ai buchi
        direction=0;ext=0.;extn=0;prev=0.;prevn=0;hasprev=False
        legs=np.zeros(3); times=np.zeros(3); count=0
        last_score=0.;last_amp=0.;last_quality=0.;last_period=0.
        for end in range(g-1,length,g):
            # Candela aggregata valida solo se ogni minuto sottostante esiste.
            valid=True
            for t in range(end-g+1,end+1):
                if not np.isfinite(logp[t]):valid=False
            if not valid:
                y[n]=np.nan;n+=1
                direction=0;hasprev=False;count=0;last_score=0.
                continue
            y[n]=logp[end];n+=1
            if end<20:continue
            move=0.;turn=0.;liquid=True
            for t in range(end-19,end+1):
                if not np.isfinite(logp[t]) or not np.isfinite(logp[t-1]) or not np.isfinite(a[t,4]):
                    liquid=False;break
                move+=abs(logp[t]-logp[t-1]);turn+=a[t,3]*a[t,4]
            move/=20;turn/=20
            if not liquid:
                direction=0;hasprev=False;count=0;last_score=0.
                continue
            cur=y[n-1]; threshold=max(.0006,2.5*move*math.sqrt(g))
            if direction==0:
                if not hasprev:
                    prev=cur;prevn=n;hasprev=True
                elif abs(cur-prev)>=threshold:
                    direction=1 if cur>prev else -1
                    ext=cur;extn=n
            else:
                if direction*(cur-ext)>0:ext=cur;extn=n
                elif direction*(ext-cur)>=threshold:
                    if extn>prevn:
                        for k in range(2):
                            legs[k]=legs[k+1];times[k]=times[k+1]
                        legs[2]=abs(ext-prev);times[2]=extn-prevn;count+=1
                    prev=ext;prevn=extn;direction=-direction
                    ext=cur;extn=n
                    if count>=3:
                        avg=(legs[0]+legs[1]+legs[2])/3.
                        avgt=(times[0]+times[1]+times[2])/3.
                        q=min(legs[0],legs[1],legs[2])/max(legs[0],legs[1],legs[2],1e-12)
                        q=math.sqrt(q*min(times[0],times[1],times[2])/max(times[0],times[1],times[2],1.))
                        last_amp=avg;last_quality=q;last_period=2*avgt
                    else:last_quality=0.
            if count>=3 and last_quality>=.25 and n-prevn<=max(2.,1.5*last_period/2):
                last_score=direction*max(0.,last_amp-direction*(cur-prev))*last_quality
            else:last_score=0.
            if move<MIN_MOVE or turn<MIN_TURN or a[end,3]<2. or end+1>=length-5:continue
            for mode in range(3):
                if mode<2:score,per,amp,q=harmonic(y,n,mode,X,P)
                else:score,per,amp,q=last_score,last_period,last_amp,last_quality
                if score==0.:continue
                k=si*3+mode
                # Attivo dal minuto successivo alla chiusura candela. Non oltre la prossima.
                for t in range(end+1,min(end+g+1,length-5)):
                    out[k,t]=score
                stat[k,0]+=1;stat[k,1]+=per*g;stat[k,2]+=amp;stat[k,3]+=q
                stat[k,6+min(2,end//130)]+=1
                # Verifica futura SOLO diagnostica; non entra nel segnale, ranking o sizing.
                if end+g<length:
                    ok=True
                    for t in range(end+1,end+g+1):
                        if not np.isfinite(logp[t]):ok=False
                    if ok:
                        stat[k,4]+=1
                        if score*(logp[end+g]-cur)>0:stat[k,5]+=1
    return out,stat

@njit(cache=True,parallel=True)
def features(day,length,X,P):
    n=len(day)
    f=np.zeros((18,n,390),np.float32);s=np.zeros((n,18,9))
    for i in prange(n):
        a,b=features_one(day[i],length,X,P)
        f[:,i,:]=a;s[i]=b
    return f,s

@njit(cache=True)
def rank(f,groups,length):
    # Top 8, ordinati solo in base al segnale già osservato.
    out=np.full((4,18,390,8),-1,np.int16)
    for group in range(4):
        for k in range(18):
            for t in range(21,length-5):
                vals=np.zeros(8)
                for j in range(f.shape[1]):
                    if not groups[group,j]:continue
                    score=abs(f[k,j,t])
                    if score<=vals[7]:continue
                    for q in range(8):
                        if score>vals[q]:
                            for r in range(7,q,-1):
                                vals[r]=vals[r-1];out[group,k,t,r]=out[group,k,t,r-1]
                            vals[q]=score;out[group,k,t,q]=j;break
    return out

@njit(cache=True)
def mark_equity(cash,qty,entry,notional,last):
    e=cash
    for z in range(MAX_POS):
        if qty[z]!=0:
            e+=notional[z]+qty[z]*(last[z]-entry[z])/FX
    return e

@njit(cache=True)
def day_sim(day,length,score,ranks,threshold,rotate,daily_limit,slots,money,fee,bp,borrow,reserve=0.,previous_peak=0.,polarity=None):
    # collateral: include whole gross notional for long AND short; no reuse of short sale proceeds.
    cash=money;qty=np.zeros(MAX_POS,np.int64);sym=np.full(MAX_POS,-1,np.int16)
    entry=np.zeros(MAX_POS);notional=np.zeros(MAX_POS);last=np.zeros(MAX_POS)
    entryfee=np.zeros(MAX_POS);start=np.zeros(MAX_POS,np.int16)
    gross=0.;cost=0.;trades=0;wins=0;duration=0;nl=0;ns=0
    worst=0.;high=max(previous_peak,money+reserve);dd=0.;stopped=False;target=0;stop=0;unresolved=0;gap=0
    gross_l=0.;gross_s=0.;net_l=0.;net_s=0.;entry_phase=np.zeros(3,np.int64)
    # No execution at the close price of a signal. At t, score is based on <=t-1.
    for t in range(21,length):
        flat=True
        for z in range(slots):
            if qty[z]!=0:flat=False;break
        if flat:
            if stopped or t>=length-5:break
            j=ranks[t,0]
            if j<0 or abs(score[j,t])<threshold:continue
        e=mark_equity(cash,qty,entry,notional,last)
        est=e-money
        for z in range(slots):
            if qty[z]!=0:est-=fee+abs(qty[z])*last[z]/FX*bp/10000.
        if daily_limit and not stopped and (est>=20. or est<=-20.):
            stopped=True
            if est>=20.:target=1
            else:stop=1
        priority=np.full(MAX_POS,-1,np.int16);npref=0
        for z in range(slots):
            if qty[z]==0:continue
            j=sym[z];p=day[j,t,0];s=score[j,t]
            if polarity is not None:s*=polarity[j]
            if not np.isfinite(day[j,t-1,3]):s=0.
            if not np.isfinite(p):
                gap+=1;continue
            # honor a changed signal, missing preceding candle and mandatory liquidation
            if stopped or t>=length-5 or abs(s)<threshold or s*qty[z]<0:
                g=qty[z]*(p-entry[z])/FX
                cf=fee+abs(qty[z])*p/FX*bp/10000.
                net=g-entryfee[z]-cf
                cash+=notional[z]+g-cf;gross+=g;cost+=cf
                trades+=1;wins+=int(net>0);duration+=t-start[z]
                entry_phase[min(2,start[z]//130)]+=1
                if qty[z]>0:nl+=1;gross_l+=g;net_l+=net
                else:ns+=1;gross_s+=g;net_s+=net
                if rotate==0 and s*qty[z]<0 and abs(s)>=threshold:
                    priority[npref]=j;npref+=1
                qty[z]=0;sym[z]=-1;notional[z]=0.;last[z]=0.
        if daily_limit and not stopped:
            est=mark_equity(cash,qty,entry,notional,last)-money
            for z in range(slots):
                if qty[z]!=0:est-=fee+abs(qty[z])*last[z]/FX*bp/10000.
            if est>=20. or est<=-20.:
                stopped=True
                if est>=20.:target=1
                else:stop=1
        if not stopped and t<length-5 and cash>fee:
            free=0
            for z in range(slots):
                if qty[z]==0:free+=1
            chosen=np.full(MAX_POS,-1,np.int16);n=0;total=0.
            # retain same ticker on a confirmed change first, otherwise use ranking.
            for k in range(npref+8):
                if n>=free:break
                j=priority[k] if k<npref else ranks[t,k-npref]
                if j<0:continue
                p=day[j,t,0];s=score[j,t]
                if abs(s)<threshold or not np.isfinite(p) or not np.isfinite(day[j,t-1,3]) or p<=0:continue
                found=False
                for z in range(slots):
                    if sym[z]==j or chosen[z]==j:found=True
                if found:continue
                chosen[n]=j;n+=1;total+=abs(s)
            # Dynamic split of available collateral by signal strength; at most 2/4 concurrent.
            open_equity=cash;exposure=0.
            for z in range(slots):
                if qty[z]!=0:
                    p=day[sym[z],t,0]
                    if not np.isfinite(p):p=last[z]
                    open_equity+=notional[z]+qty[z]*(p-entry[z])/FX
                    exposure+=abs(qty[z])*p/FX
            initial=max(0.,min(cash,open_equity-exposure))
            for k in range(n):
                j=chosen[k];p=day[j,t,0];s=score[j,t]
                if polarity is not None:s*=polarity[j]
                side=1 if s>0 else -1
                allowance=min(cash,initial*abs(s)/total)
                rate=(bp+(borrow if side<0 else 0.))/10000.
                units=int(max(0.,allowance-2*fee)/(p/FX*(1.+rate)))
                if units<=0:continue
                cf=fee+units*p/FX*rate
                if cf+units*p/FX>cash:continue
                for z in range(slots):
                    if qty[z]==0:
                        qty[z]=side*units;sym[z]=j;entry[z]=p;notional[z]=units*p/FX
                        last[z]=p;entryfee[z]=cf;start[z]=t
                        cash-=notional[z]+cf;cost+=cf;break
        # mark using only completed close; DD on available minute closes, not tick extrema.
        for z in range(slots):
            if qty[z]!=0:
                p=day[sym[z],t,3]
                if np.isfinite(p):last[z]=p
        e=mark_equity(cash,qty,entry,notional,last)
        high=max(high,e+reserve);dd=max(dd,(high-e-reserve)/max(1.,high));worst=min(worst,e-money)
    # No invented liquidation: a missing final five-minute window invalidates this strategy.
    for z in range(slots):
        if qty[z]!=0:unresolved+=1
    return (cash, gross,cost,float(trades),float(wins),float(duration),float(nl),float(ns),float(target),float(stop),
            float(unresolved),float(gap),high,dd,worst,gross_l,gross_s,net_l,net_s,
            float(entry_phase[0]),float(entry_phase[1]),float(entry_phase[2]))

# State columns: cash, reserve, realized high-water, high intraday total,
# drawdown, gross, costs, trade, wins, duration, L, S, target, stop, unresolved,
# gap, active days, positive days, loss days, beyond -20, min daily P/L,
# long gross, short gross, long net, short net, three time bands, start-month charge.
FIELDS=("operativo","riserva","hwm","picco","dd","lordo","costi","trade","vinte","minuti",
        "long","short","target","stop","irrisolte","buchi","sedute_attive","giorni_positivi",
        "giorni_negativi","oltre_stop","peggior_giorno","lordo_long","lordo_short","netto_long",
        "netto_short","trade_apertura","trade_centro","trade_finale")
@njit(cache=True,parallel=True)
def advance(states,configs,day,length,f,ranks,costs,month_change,daily,polarities):
    for i in prange(len(configs)):
        s=states[i]; group,k,rot,th,lim,slots,ci,seed=configs[i]
        if s[14]>0:continue
        if s[0]<=0:
            daily[i,0]=s[0]+s[1];daily[i,5]=s[0];daily[i,6]=s[1]
            continue
        before=s[0]+s[1]
        fee,bp,borrow=costs[ci,1],costs[ci,0],costs[ci,2]
        monthly=4.99 if ci>=4 and month_change else 0.
        s[0]-=monthly;s[6]+=monthly
        if s[0]<=0:
            daily[i,0]=s[0]+s[1];daily[i,2]=monthly;daily[i,5]=s[0];daily[i,6]=s[1];daily[i,7]=-monthly
            s[20]=min(s[20],-monthly)
            continue
        r=day_sim(day,length,f[k],ranks[group,k],THRESHOLDS[th],rot,lim,slots,s[0],fee,bp,borrow,s[1],s[3],polarities[seed])
        # tuple remainder after unresolved is diagnostic only; exclude invalid path from selection.
        if r[10]>0:
            s[14]+=r[10]
            daily[i,0]=np.nan
            continue
        op=r[0];total=op+s[1];pnl=total-before
        # HWM of total wealth; reserve only from newly realized profits.
        transfer=min(max(0.,op),max(0.,total-s[2])*RESERVE)
        s[0]=op-transfer;s[1]+=transfer;s[2]=max(s[2],total)
        s[3]=max(s[3],r[12],total)
        s[4]=max(s[4],r[13],(s[3]-total)/max(1.,s[3]))
        for z in range(5,14):s[z]+=r[z-4]
        s[15]+=r[11];s[16]+=int(r[3]>0);s[17]+=int(pnl>0);s[18]+=int(pnl<0)
        s[19]+=int(pnl< -20.01);s[20]=min(s[20],pnl)
        for z in range(21,28):s[z]+=r[z-6]
        daily[i,0]=total;daily[i,1]=r[1];daily[i,2]=r[2]+monthly;daily[i,3]=r[3]
        daily[i,4]=r[4];daily[i,5]=s[0];daily[i,6]=s[1];daily[i,7]=pnl

def describe(config):
    group,k,rot,th,lim,slots,ci,seed=map(int,config)
    return dict(gruppo=GROUPS[group],candela_min=SCALES[k//3],metodo=METHODS[k%3],
                selezione=("stesso_prioritario","nuova_selezione")[rot],
                punteggio_min=THRESHOLDS[th],limite_giornaliero=20 if lim else None,
                max_posizioni=slots,costi=COST_NAMES[ci],casuale_seed=seed)

def config_list():
    return [(g,k,r,THRESHOLDS.index(th),lim,2+2*slots,ci,0)
            for g in range(4) for k,r,th,lim,slots in RULES for ci in (CENTRAL,4)]

def describe_rows(states,cfg,days):
    rows=[]
    for i,(s,config) in enumerate(zip(states,cfg)):
        row=describe(config);row["config"]=list(map(int,config))
        row.update({name:float(value) for name,value in zip(FIELDS,s)})
        total=float(s[0]+s[1])
        valid=bool(s[14]==0 and total>0 and s[7]>0)
        row.update(valida=valid,patrimonio=total if s[14]==0 else None,
            annuo_220_pct=100*((total/CAPITAL)**(220/days)-1) if valid else None,
            lordo_medio_trade_eur=s[5]/s[7] if s[7] else None,
            rendimento_pct=(total/CAPITAL-1)*100 if s[14]==0 else None,
            netto_eur=total-CAPITAL if s[14]==0 else None,
            dd_pct=100*s[4],vinte_pct=100*s[8]/s[7] if s[7] else None,
            durata_media_min=s[9]/s[7] if s[7] else None,
            copertura_sedute_pct=100*s[16]/days,sedute=days)
        rows.append(row)
    return rows

def write_csv(path,rows):
    if not rows:return
    with path.open("w",encoding="utf-8",newline="") as f:
        writer=csv.DictWriter(f,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)

def summarize_daily(dates, daily):
    # daily columns: patrimonio, lordo, costi, trade, vinte, operativo, riserva, netto
    result={}
    if not np.isfinite(daily[:,0]).all():return result
    for gran in ("annuali","mensili"):
        keys=[str(d)[:4 if gran=="annuali" else 7] for d in dates]
        rows=[];prev=CAPITAL
        for key in dict.fromkeys(keys):
            x=daily[np.array([k==key for k in keys])]
            final=float(x[-1,0])
            rows.append(dict(periodo=key,patrimonio=final,operativo=float(x[-1,5]),riserva=float(x[-1,6]),
                rendimento_pct=100*(final/prev-1) if prev>0 else None,
                lordo_eur=float(x[:,1].sum()),costi_eur=float(x[:,2].sum()),netto_eur=final-prev,
                trade=int(x[:,3].sum()),vinte=int(x[:,4].sum()),sedute=len(x)))
            prev=final
        result[gran]=rows
    return result

def benchmark(day,length,index,capital,bp=0.,fee=0.):
    # fixed rule, QQQ only; independent of candidate signal/filters. Opening and early exit.
    if index<0:return capital,0.,0.,0
    p=day[index,0,0]
    if not np.isfinite(p):return capital,0.,0.,0
    q=np.nan
    for minute in range(length-5,length):
        q=day[index,minute,0]
        if np.isfinite(q):break
    if not np.isfinite(q):return np.nan,0.,0.,0
    if not np.isfinite(capital):return np.nan,0.,0.,0
    units=int(max(0.,capital-2*fee)/(p/FX*(1.+bp/10000)))
    gross=units*(q-p)/FX;cost=2*fee+units*(p+q)/FX*bp/10000 if units else 0.
    return capital+gross-cost,gross,cost,int(units>0)

def run_phase(archive,out,start,end,cfg):
    assert 2004<=start<=end<=2023
    dates,opens,lengths=calendar(f"{start}-01-01",f"{end}-12-31")
    D=len(dates)
    cfg=np.asarray(cfg,np.int64);C=len(cfg)
    states=np.zeros((C,len(FIELDS)),float)
    states[:,:1]=CAPITAL;states[:,2:4]=CAPITAL
    daily=np.zeros((C,D,8),float);daily[:,:,0]=np.nan
    with zipfile.ZipFile(archive) as z, tempfile.TemporaryDirectory(prefix="sinusoide_",dir=out) as tmp:
        records=metadata(z,str(dates[-1]))
        members=list_symbols(z);sy=sorted(members)
        n=len(sy);print(f"{start}–{end}: {n} strumenti, {D} sedute, {C} scenari.",flush=True)
        a=np.memmap(Path(tmp)/"barre.dat",dtype=np.float32,mode="w+",shape=(n,D,390,5))
        quality=[]
        for i,sym in enumerate(sy):
            arr,cov=read_symbol(z,members[sym],opens,lengths)
            # Same-day relative prices/turnover use actual historical quote. Split ratio
            # constant within each day, so log differences invariant; validate metadata
            # and factor anyway. No prior-day return or position crosses split date.
            split_factors(sym,dates,records)
            a[i]=arr;quality.append(dict(titolo=sym,**cov))
            del arr
            if (i+1)%10==0 or i+1==n:print(f"  dati {i+1}/{n}",flush=True)
        a.flush()
        write_csv(out/f"copertura_{start}_{end}.csv",quality)
        groups=np.array([[s not in ETF for s in sy],[s in ("QQQ","SPY") for s in sy],
                         [s not in ("TQQQ","SQQQ") for s in sy],
                         [s in ("TQQQ","SQQQ") for s in sy]],bool)
        stats=np.zeros((n,18,9));costs=np.array(COSTS,float)
        bench=np.zeros((len(COSTS),D,8));ben_cap=np.full(len(COSTS),CAPITAL)
        ben_op=np.full(len(COSTS),CAPITAL);ben_res=np.zeros(len(COSTS));ben_hwm=np.full(len(COSTS),CAPITAL)
        qi=sy.index("QQQ") if "QQQ" in sy else -1
        for d in range(D):
            today=np.ascontiguousarray(a[:,d])
            L=int(lengths[d])
            f,st=features(today,L,XMAT,PMAT);stats+=st
            ranks=rank(f,groups,L)
            month=(d==0 or str(dates[d])[:7]!=str(dates[d-1])[:7])
            advance(states,cfg,today,L,f,ranks,costs,month,daily[:,d,:],np.vstack([np.ones(n),np.random.default_rng(763021+int(str(dates[d]).replace("-",""))).choice(np.array([-1.,1.]),size=(12,n))]))
            for ci,(bp,fee,_) in enumerate(COSTS):
                monthly=4.99 if ci>=4 and month else 0.
                prev=ben_cap[ci]; ben_op[ci]-=monthly
                op,g,c,num=benchmark(today,L,qi,ben_op[ci],bp,fee)
                if not np.isfinite(op):
                    ben_op[ci]=np.nan;ben_cap[ci]=np.nan;bench[ci,d,0]=np.nan
                    continue
                val=op+ben_res[ci];delta=min(max(0.,op),max(0.,val-ben_hwm[ci])*RESERVE)
                ben_res[ci]+=delta;ben_op[ci]=op-delta;ben_hwm[ci]=max(val,ben_hwm[ci])
                ben_cap[ci]=val
                bench[ci,d]=[val,g,c+monthly,num, int((g-c)>0 and num>0),ben_op[ci],ben_res[ci],val-prev]
            if (d+1)%100==0 or d+1==D:print(f"  {start}-{end}: {d+1}/{D} sedute",flush=True)
        del a
    rows=describe_rows(states,cfg,D)
    for i,row in enumerate(rows):
        if row["valida"] and start==2019:
            row.update(summarize_daily(dates,daily[i]))
            if "annuali" not in row:
                raise RuntimeError("Serie patrimoniale incompleta in configurazione valida")
    rankings=[]
    for i,sym in enumerate(sy):
        for k in range(18):
            v=stats[i,k];cnt=v[0]
            if not cnt:continue
            rankings.append(dict(titolo=sym,candela_min=SCALES[k//3],metodo=METHODS[k%3],
                segnali=int(cnt),periodo_medio_min=float(v[1]/cnt),ampiezza_media_pct=float(100*v[2]/cnt),
                qualita_media=float(v[3]/cnt),direzione_verificabile=int(v[4]),direzione_corretta_pct=float(100*v[5]/v[4]) if v[4] else None,
                fascia_apertura=int(v[6]),fascia_centro=int(v[7]),fascia_finale=int(v[8])))
    rankings.sort(key=lambda r:r["segnali"],reverse=True)
    write_csv(out/f"classifica_{start}_{end}.csv",rankings)
    # No raw prices or symbol-minute data in report.
    summary=[{k:v for k,v in row.items() if k not in ("annuali","mensili")} for row in rows]
    write_csv(out/f"configurazioni_{start}_{end}.csv",summary)
    benchmarks=[]
    for i,name in enumerate(COST_NAMES):
        val=float(ben_cap[i])
        if not math.isfinite(val):
            benchmarks.append(dict(costi=name,patrimonio=None,annuo_220_pct=None,annuali=[],mensili=[]))
            continue
        benchmarks.append(dict(costi=name,patrimonio=val,annuo_220_pct=100*((val/CAPITAL)**(220/D)-1),
            trade=int(bench[i,:,3].sum()),lordo_eur=float(bench[i,:,1].sum()),costi_eur=float(bench[i,:,2].sum()),
            **summarize_daily(dates,bench[i])))
    return rows,benchmarks,quality,rankings

def select_train(rows):
    # Retain up to 2 configs per method/resolution/group/cost for calibration.
    # Require trades and valid end-of-day liquidation. No positive assumption.
    result=[]
    for g in GROUPS:
        for tf in SCALES:
            for m in METHODS:
                for ci in (CENTRAL,4):
                    cand=[r for r in rows if r["gruppo"]==g and r["candela_min"]==tf and r["metodo"]==m and r["config"][6]==ci and r["valida"] and r["trade"]>=30]
                    cand.sort(key=lambda r:(r["annuo_220_pct"]-.35*r["dd_pct"]),reverse=True)
                    result.extend(cand[:2])
    return result

def freeze(train,val):
    # Select one per method/group, plus best constrained and unrestricted to compare.
    by_train={tuple(x["config"]):x for x in train}
    eligible=[]
    for x in val:
        tr=by_train[tuple(x["config"])]
        if x["valida"] and x["trade"]>=30:
            robust=min(tr["annuo_220_pct"],x["annuo_220_pct"])-.35*max(tr["dd_pct"],x["dd_pct"])
            eligible.append(dict(config=x["config"],robust_score=robust,
                positiva_entrambe=tr["annuo_220_pct"]>0 and x["annuo_220_pct"]>0,
                sviluppo_annuo=tr["annuo_220_pct"],calibrazione_annuo=x["annuo_220_pct"],
                sviluppo_dd=tr["dd_pct"],calibrazione_dd=x["dd_pct"]))
    eligible.sort(key=lambda x:(x["positiva_entrambe"],x["robust_score"]),reverse=True)
    out={}
    for g in range(4):
        for ci in (CENTRAL,4):
            for sel in range(3+2):
                subset=[x for x in eligible if x["config"][0]==g and x["config"][6]==ci and
                      (x["config"][1]%3==sel if sel<3 else x["config"][4]==sel-3)]
                if subset:out.setdefault(tuple(subset[0]["config"][:6]),subset[0])
    return list(out.values())

def chart(rows):
    if not rows:return "<p>Strategia non valida o dati assenti.</p>"
    w=960;h=208;pad=30
    mx=max(1.,max(max(abs(r["lordo_eur"]),r["costi_eur"],abs(r["netto_eur"])) for r in rows))
    step=(w-2*pad)/len(rows);bw=max(2.,step*.29);mid=85
    svg=[f'<svg viewBox="0 0 {w} {h}" role="img"><line x1="{pad}" x2="{w-pad}" y1="{mid}" y2="{mid}" stroke="#687483"/>']
    for i,r in enumerate(rows):
        xc=pad+(i+.5)*step
        for k,v,color in ((-1,r["lordo_eur"],"#398bd4"),(0,-r["costi_eur"],"#f5a64d"),(1,r["netto_eur"],"#43b88a" if r["netto_eur"]>=0 else "#e77474")):
            bh=abs(v)/mx*68; yy=mid-bh if v>0 else mid
            svg.append(f'<rect x="{xc+k*bw-bw/2:.2f}" y="{yy:.2f}" width="{bw-1:.2f}" height="{bh:.2f}" fill="{color}"><title>{html.escape(r["periodo"])} {v:.2f} €</title></rect>')
        if len(rows)<=12 or i%3==0:svg.append(f'<text x="{xc:.2f}" y="168" text-anchor="middle" fill="#ced7df" font-size="{9 if len(rows)>12 else 13}">{r["periodo"]}</text>')
        if len(rows)<=12:svg.append(f'<text x="{xc:.2f}" y="189" text-anchor="middle" fill="#f3f5f7" font-size="12">{r["patrimonio"]:,.0f} €</text>')
    svg.append("</svg>")
    tab="<table><tr><th>Periodo</th><th>Lordo €</th><th>Costi €</th><th>Netto €</th><th>Patrimonio €</th><th>Trade</th></tr>"
    for r in rows:tab+=f'<tr><td>{r["periodo"]}</td><td>{r["lordo_eur"]:.2f}</td><td>{r["costi_eur"]:.2f}</td><td>{r["netto_eur"]:.2f}</td><td>{r["patrimonio"]:.2f}</td><td>{r["trade"]}</td></tr>'
    return "".join(svg)+tab+"</table>"

def monthly_charts(rows):
    if not rows:return "<p>Strategia non valida o dati assenti.</p>"
    return "".join(f"<h3>{year}</h3>"+chart([r for r in rows if r["periodo"].startswith(year)])
                   for year in dict.fromkeys(r["periodo"][:4] for r in rows))

def report(path,data):
    head='''<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sinusoide Nasdaq</title><style>body{background:#15171a;color:#ecf0f3;font:15px system-ui;max-width:1080px;padding:24px;margin:auto}article{background:#222830;border:1px solid #36414b;border-radius:12px;padding:20px;margin:15px 0}h1{font-size:26px}h2{font-size:18px}.big{font-size:32px;font-weight:bold}svg{width:100%;height:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{text-align:right;border-bottom:1px solid #39434c;padding:6px}td:first-child,th:first-child{text-align:left}summary{cursor:pointer;padding:12px 0}small{color:#b4bec8}.legend{color:#b9cddd}</style><h1>Sinusoide Nasdaq · verifica 2019–2023</h1><p>10.000 € iniziali · nessuna posizione overnight · <span style="color:#398bd4">lordo</span> · <span style="color:#f5a64d">costi</span> · <span style="color:#43b88a">netto</span>. Patrimonio per periodo sotto ogni grafico.</p>'''
    pieces=[head]
    ranks=sorted((r for r in data.get("classifica",[]) if r["direzione_verificabile"]>=100),
                 key=lambda r:r["direzione_corretta_pct"],reverse=True)
    pieces.append("<article><h2>Oscillazioni osservate</h2><p>Prime 30 combinazioni per percentuale direzionale sulla candela successiva, almeno 100 osservazioni. Statistica descrittiva, osservazioni sovrapposte, nessuna garanzia di profitto.</p><table><tr><th>Titolo</th><th>Candela</th><th>Metodo</th><th>Segnali</th><th>Ciclo min</th><th>Ampiezza %</th><th>Direzione %</th></tr>")
    for b in ranks[:30]:
        pieces.append(f'<tr><td>{html.escape(b["titolo"])}</td><td>{b["candela_min"]}</td><td>{html.escape(b["metodo"])}</td><td>{b["segnali"]}</td><td>{b["periodo_medio_min"]:.1f}</td><td>{b["ampiezza_media_pct"]:.3f}</td><td>{b["direzione_corretta_pct"]:.2f}</td></tr>')
    pieces.append("</table></article>")
    for r in data["verifica"]:
        title=" · ".join(str(r[k]) for k in ("gruppo","candela_min","metodo","selezione","limite_giornaliero","max_posizioni","costi"))
        pieces.append(f'<article><h2>{html.escape(title)}</h2>')
        if not r["valida"]:
            pieces.append(f'<p>Non valida. Trade {r["trade"]:.0f}; liquidazioni irrisolte {r["irrisolte"]:.0f}.</p></article>');continue
        pieces.append(f'<div class="big">{r["patrimonio"]:,.2f} €</div><p>{r["annuo_220_pct"]:+.2f}% / 220 sedute · DD {r["dd_pct"]:.2f}% · {r["trade"]:.0f} operazioni · {r["vinte_pct"]:.1f}% vinte · durata {r["durata_media_min"]:.1f} min</p>')
        pieces.append(chart(r["annuali"])+ "<details><summary>Dettaglio mensile</summary>"+monthly_charts(r["mensili"])+"</details></article>")
    pieces.append("<article><h2>Controllo casuale delle direzioni · 5 bp</h2><p>12 repliche per configurazione, segnale assoluto e orari invariati; polarità casuale indipendente per titolo/seduta. Risultato esplorativo.</p><table><tr><th>Configurazione</th><th>Valide</th><th>Originale</th><th>Media</th><th>P5</th><th>P95</th></tr>")
    for b in data["controlli_casuali"]:
        fmt=lambda x:f"{x:.2f}" if x is not None else "—"
        pieces.append(f'<tr><td>{html.escape(str(describe(b["config"])))}</td><td>{b["valide"]}/12</td><td>{fmt(b["patrimonio_originale"])}</td><td>{fmt(b["media"])}</td><td>{fmt(b["p5"])}</td><td>{fmt(b["p95"])}</td></tr>')
    pieces.append("</table></article>")
    for b in data["benchmark"]:
        label=f'{b["patrimonio"]:,.2f} €' if b["patrimonio"] is not None else "Uscita non verificabile"
        pieces.append(f'<article><h2>QQQ apertura–5 min prima della chiusura · {b["costi"]}</h2><div class="big">{label}</div>'+chart(b["annuali"])+"<details><summary>Dettaglio mensile</summary>"+monthly_charts(b["mensili"])+"</details></article>")
    pieces.append("</html>")
    path.write_text("".join(pieces),encoding="utf-8")

def selftest():
    # Artificial data only: clean sinusoid, drift, future mutation, repeat flips, costs and early close.
    t=np.arange(390);c=100*np.exp(.012*np.sin(2*np.pi*t/40))
    a=np.stack([c,c*1.001,c*.999,c,np.full(390,50000.)],axis=1).astype(np.float32)
    day=np.stack([a,a.copy()])
    f,s=features_one(a,390,XMAT,PMAT)
    assert np.count_nonzero(f[0])>100
    assert np.any(f[0]>0) and np.any(f[0]<0)
    changed=a.copy();changed[200:,:4]*=2
    f2,_=features_one(changed,390,XMAT,PMAT)
    assert np.array_equal(f[:,:201],f2[:,:201]),"future leakage"
    full,stats=features(day,390,XMAT,PMAT)
    gr=np.ones((4,2),bool);ranks=rank(full,gr,390)
    r=day_sim(day,390,full[0],ranks[0,0],.00035,0,0,2,10000.,0.,0.,0.)
    paid=day_sim(day,390,full[0],ranks[0,0],.00035,0,0,2,10000.,1.,5.,2.)
    assert r[10]==0 and r[3]>2 and r[6]>0 and r[7]>0
    assert abs(r[0]-10000-r[1]+r[2])<1e-6 and abs(paid[0]-10000-paid[1]+paid[2])<1e-6
    assert paid[2]>0 and paid[0]<r[0]
    short,stats=features(day,210,XMAT,PMAT); rr=rank(short,gr,210)
    early=day_sim(day,210,short[0],rr[0,0],.00035,0,1,2,10000.,0.,0.,0.)
    assert early[10]==0 and np.count_nonzero(short[:,:,205:])==0
    # Deliberately omit the exit window while the position is still live.
    missing=day.copy();missing[:,385:]=np.nan
    force=np.full((2,390),.002,np.float32);rankforce=np.tile(np.array([0,1,-1,-1,-1,-1,-1,-1],np.int16),(390,1))
    u=day_sim(missing,390,force,rankforce,.00035,0,0,2,10000.,0.,0.,0.)
    assert u[10]>0,"missing exit must be invalid"
    cfg=np.array([[0,0,0,0,0,2,2,0]],np.int64);state=np.zeros((1,len(FIELDS)))
    state[0,[0,2,3]]=CAPITAL;d=np.zeros((1,8))
    advance(state,cfg,day,390,full,ranks,np.array(COSTS),True,d,np.ones((13,2)))
    assert abs(d[0,0]-CAPITAL-d[0,1]+d[0,2])<1e-6
    assert abs(d[0,0]-state[0,0]-state[0,1])<1e-6
    cfg[0,6]=4;state[:]=0;state[0,[0,2,3]]=CAPITAL
    d[:]=0
    advance(state,cfg,day,390,full,ranks,np.array(COSTS),True,d,np.ones((13,2)))
    assert abs(d[0,0]-CAPITAL-d[0,1]+d[0,2])<1e-6 and d[0,2]>=4.99
    assert len(config_list())==3456
    print("SELFTEST OK: armonica, causalità, long/short, costi, riserva, stop seduta corta, uscita mancante.",flush=True)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archivio",type=Path,default=Path.home()/"Scaricati/nasdaq-minuti-2004-2023.zip")
    parser.add_argument("--output",type=Path,default=Path.home()/"PROGETTO TRADING"/"sinusoide_nasdaq_2004_2023")
    parser.add_argument("--selftest",action="store_true")
    args=parser.parse_args()
    selftest()
    if args.selftest:return
    if not NUMBA:raise SystemExit("Numba non disponibile: usa il .venv del progetto.")
    archive=args.archivio.resolve()
    # Restrict to explicitly identified historical archive; never search holdout folders.
    if archive.name!="nasdaq-minuti-2004-2023.zip":raise SystemExit("Indicare l'archivio storico nasdaq-minuti-2004-2023.zip.")
    args.output.mkdir(parents=True,exist_ok=True)
    out=args.output
    cfg=config_list()
    print(f"RICERCA SINUSOIDALE: {len(cfg)} configurazioni di sviluppo. 2004–2023 soltanto. Zero leva di portafoglio: ETF 3x solo diagnosi.",flush=True)
    tr,_,_,_=run_phase(archive,out,*PHASES[0],cfg)
    selected=select_train(tr)
    jsave(out/"sviluppo.json",dict(configurazioni=len(cfg),risultati=tr,candidati=selected))
    if not selected:
        jsave(out/"esito_sinusoide.json",dict(configurazioni_sviluppo=len(cfg),verifica=[],conclusione="Nessuna configurazione valida per la calibrazione. Consultare sviluppo.json e copertura."))
        raise SystemExit("Nessuna configurazione valida per la calibrazione.")
    va,_,_,_=run_phase(archive,out,*PHASES[1],[r["config"] for r in selected])
    frozen=freeze(tr,va)
    jsave(out/"congelate.json",dict(calibrate=len(va),risultati=va,congelate=frozen,
          firma=hashlib.sha256(Path(__file__).read_bytes()).hexdigest()))
    if not frozen:
        jsave(out/"esito_sinusoide.json",dict(configurazioni_sviluppo=len(cfg),configurazioni_calibrazione=len(va),verifica=[],conclusione="Nessuna configurazione valida dopo calibrazione. Consultare congelate.json e copertura."))
        raise SystemExit("Nessuna configurazione valida dopo calibrazione.")
    print("CONGELATE",len(frozen),[x["config"] for x in frozen],flush=True)
    testcfg=[x["config"][:6]+[i,0] for x in frozen for i in range(len(COSTS))]
    nullcfg=[x["config"][:6]+[CENTRAL,seed] for x in frozen for seed in range(1,13)]
    testcfg+=nullcfg
    alltest,bench,cov,ranking=run_phase(archive,out,*PHASES[2],testcfg)
    test=[r for r in alltest if r["casuale_seed"]==0]
    null=[r for r in alltest if r["casuale_seed"]!=0]
    controls=[]
    for r in test:
        if r["config"][6]!=CENTRAL:continue
        vals=[x["patrimonio"] for x in null if x["config"][:6]==r["config"][:6] and x["valida"]]
        controls.append(dict(config=r["config"],repliche=12,valide=len(vals),patrimonio_originale=r["patrimonio"],
            media=float(np.mean(vals)) if vals else None,
            p5=float(np.percentile(vals,5)) if vals else None,p95=float(np.percentile(vals,95)) if vals else None,
            sopra_casuale_pct=100*sum(v<r["patrimonio"] for v in vals)/len(vals) if vals and r["valida"] else None))
    for r in test:
        print(r["gruppo"],r["candela_min"],r["metodo"],r["selezione"],r["limite_giornaliero"],r["max_posizioni"],r["costi"],
            "INVALIDA" if not r["valida"] else f'{r["patrimonio"]:.2f} € | {r["annuo_220_pct"]:+.2f}% | DD {r["dd_pct"]:.2f}% | {r["trade"]:.0f} ordini completi | lordo medio {r["lordo_medio_trade_eur"]:.2f} €',
            flush=True)
    for r in test:
        prior=next(x for x in frozen if x["config"][:6]==r["config"][:6])
        r["positiva_sviluppo_calibrazione"]=prior["positiva_entrambe"]
        r["costo_selezione"]=COST_NAMES[prior["config"][6]]
        r["raggiunge_25_con_preselezione"]=bool(r["valida"] and r["annuo_220_pct"]>=25 and prior["positiva_entrambe"] and r["gruppo"]!="ETF_3x_solo_diagnosi")
    data=dict(periodi=PHASES,capitale=CAPITAL,riserva=RESERVE,configurazioni_sviluppo=len(cfg),
        configurazioni_calibrazione=len(va),configurazioni_congelate=len(frozen),scenari_verifica=len(test),scenari_casuali=len(null),controlli_casuali=controls,
        congelate=frozen,verifica=test,benchmark=bench,copertura=cov,classifica=ranking,
        nota="Esplorativo: 2019–2023 già osservato. Componenti attuali; short ipotetico, FX 1.10. ETF 3x esclusi dagli esiti senza leva. Fissi 1 EUR/lato e short 2bp nei casi 2/5/10bp; flat 4.99/mese con spread ipotetico e senza costo prestito modellato. Nessun dato futuro nel ranking, verifica direzionale successiva solo descrittiva. DD su close disponibili. Uscita da 5 min prima, tentativi a open successivi. Sviluppo e calibrazione a 5bp con fisso e a 1bp flat, tre soglie. Le percentuali direzionali descrittive non implicano redditività. I risultati che raggiungono 25 sono esplorativi, con preselezione e costi indicati, non una conferma indipendente. Costo di selezione riportato per finalista. Nessun limite ai trade sequenziali; massimo 2/4 contemporanei. Controllo casuale: 12 polarità random per titolo/seduta a parità di segnali assoluti, non ingresso a tempi casuali. Soglie +/-20 su P/L mark-to-close e costo di chiusura stimato, esecuzione alla prossima apertura disponibile, non garantite. Nessun costo prestito nei due scenari flat: ipotesi ottimistica.")
    jsave(out/"esito_sinusoide.json",data)
    report(out/"grafici.html",data)
    print("RISULTATO",out/"esito_sinusoide.json","GRAFICI",out/"grafici.html",flush=True)

if __name__=="__main__":main()
