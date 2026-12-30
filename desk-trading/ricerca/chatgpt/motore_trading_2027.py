#!/usr/bin/env python3
"""Backtest offline, adattamenti senza leva di ORB e Intraday Momentum.
Legge esclusivamente l'archivio 2004–2023. Non connette broker e non genera ordini.
Riferimenti: https://ssrn.com/abstract=4416622
https://ssrn.com/abstract=4729284 ; https://ssrn.com/abstract=4824172
"""
import argparse, csv, hashlib, html, json, math, tempfile, zipfile
from pathlib import Path
import numpy as np
from motore_2004_2023 import calendar, metadata, read_symbol, split_factors, list_symbols, jsave, write_csv, njit, HAS_NUMBA

HOME=Path.home()
ARCHIVE=HOME/"Scaricati/nasdaq-minuti-2004-2023.zip"
OUT=HOME/"PROGETTO TRADING/2027"
CAP=10000.
FX=1.10  # USD per EUR, scenario costante: nessuna speculazione valutaria
RESERVE=.33
PHASES=[("sviluppo","2004-01-01","2014-12-31","2004-01-01"),
        ("calibrazione","2015-01-01","2018-12-31","2014-10-01"),
        ("verifica","2019-01-01","2023-12-31","2018-10-01")]
# Tipo: 0=prima candela, 1=rottura dopo la candela, 2=noise band.
# Stop: 0=lato opposto del range, altrimenti frazione ATR. Target espresso in R.
BASE=[
 ("QQQ_ORB_5_R10","QQQ",0,0.,10.,30),
 ("QQQ_ORB_5_ATR05","QQQ",0,.05,0.,30),
 ("QQQ_BREAK_5_ATR05","QQQ",1,.05,0.,30),
 ("SPY_ORB_5_R10","SPY",0,0.,10.,30),
 ("SPY_ORB_5_ATR05","SPY",0,.05,0.,30),
 ("SPY_BREAK_5_ATR05","SPY",1,.05,0.,30),
 ("AZIONI_IN_PLAY_ATR10","azioni",1,.10,0.,30),
 ("AZIONI_IN_PLAY_ATR05","azioni",1,.05,0.,30),
 ("AZIONI_IN_PLAY_RANGE","azioni",1,0.,0.,30),
 ("QQQ_MOMENTUM_30","QQQ",2,0.,0.,30),
 ("SPY_MOMENTUM_30","SPY",2,0.,0.,30),
 ("QQQ_MOMENTUM_TRAIL_1","QQQ",2,0.,0.,1),
 ("SPY_MOMENTUM_TRAIL_1","SPY",2,0.,0.,1),
]
# 26 candidati, ognuno anche con un tetto giornaliero +20/-20 EUR.
CONFIGS=[dict(id=name+("_20" if cap else "_LIBERO"),family=("momentum" if kind==2 else ("stocks" if scope=="azioni" else "orb_etf")),
              scope=scope,kind=kind,atr=atr,target_r=tr,exit_step=step,cap=cap)
         for name,scope,kind,atr,tr,step in BASE for cap in (0.,20.)]
# Scenario zero completamente gratuito; gli altri includono ipotesi di prestito short
# round trip 2 bp, NON quotazioni di un broker. bp/lato include esecuzione/spread.
COSTS=[("0bp",0.,0.,0.,0.),("2bp",2.,0.,2.,0.),("5bp",5.,0.,2.,0.),
       ("10bp",10.,0.,2.,0.),("5bp+1EUR",5.,1.,2.,0.),
       ("flat_1bp",1.,0.,2.,4.99),("flat_2.5bp",2.5,0.,2.,4.99)]
MAIN=COSTS[2]

def prior14(x):
    """Media esclusivamente delle 14 sedute di calendario precedenti; nessun riempimento."""
    x=np.asarray(x,dtype=np.float64)
    ret=np.full_like(x,np.nan)
    if len(x)>14:
        w=np.lib.stride_tricks.sliding_window_view(x,14,axis=0)
        ret[14:]=np.mean(w[:-1],axis=-1)
    return ret

def features(a,lengths,factors,etf):
    n=len(a)
    c=np.asarray(a[:,:,3],np.float64)
    h=np.asarray(a[:,:,1],np.float64)
    l=np.asarray(a[:,:,2],np.float64)
    v=np.asarray(a[:,:,4],np.float64)
    o=np.asarray(a[:,0,0],np.float64)
    last=c[np.arange(n),lengths-1]
    # Evita ATR e volume giornaliero distorti da giorni incompleti.
    cover=np.isfinite(c).sum(axis=1)/lengths
    qualified=(cover>=.98)&np.isfinite(last)&np.isfinite(o)
    hi=np.max(np.where(np.isfinite(h),h,-np.inf),axis=1)/factors
    lo=np.min(np.where(np.isfinite(l),l,np.inf),axis=1)/factors
    prev=np.r_[np.nan,last[:-1]/factors[:-1]]
    prev[1:]=np.where(qualified[:-1],prev[1:],np.nan)
    tr=np.maximum(hi-lo,np.maximum(np.abs(hi-prev),np.abs(lo-prev)))
    tr[~qualified]=np.nan
    atr=prior14(tr)*factors
    dv=np.nansum(v,axis=1)*factors
    dv[~qualified]=np.nan
    adv=prior14(dv)/factors
    firstv=np.sum(v[:,:5],axis=1)*factors
    with np.errstate(divide="ignore",invalid="ignore"):
        rv=firstv/prior14(firstv)
    high=np.max(h[:,:5],axis=1); low=np.min(l[:,:5],axis=1)
    good=np.isfinite(a[:,:5,:]).all((1,2))
    side=np.where(good,np.sign(c[:,4]-o),0)
    feat=np.column_stack((o,high,low,side,atr,adv,rv))
    noise=np.empty((0,0,2),np.float32)
    if etf:
        with np.errstate(divide="ignore",invalid="ignore"):
            move=np.abs(c/o[:,None]-1)
            sigma=prior14(move)
            refprev=prev*factors
            up=np.maximum(o,refprev)[:,None]*(1+sigma)
            dn=np.minimum(o,refprev)[:,None]*(1-sigma)
        noise=np.stack((up,dn),axis=-1).astype(np.float32)
    return feat,noise

@njit(cache=True)
def day_sim(a,feat,noise,length,kind,atr_mult,target_r,exit_step,cap,stock,
            cash,reserve,fee_bp,fee,borrow_bp,side_mode=0):
    """Ordini causali: segnale su barra completata, ingresso alla successiva apertura.
    Stop/target già attivi: gap a prezzo di apertura se peggiore; stop prima di TP.
    Ricavi intrabar non disponibili per ingressi allo stesso open.
    """
    n=a.shape[0]
    qty=np.zeros(n,np.int64); side=np.zeros(n,np.int64)
    entry=np.zeros(n); ef=np.zeros(n); stop=np.zeros(n); target=np.zeros(n)
    entered=np.zeros(n,np.int64); done=np.zeros(n,np.int64)
    pend=np.zeros(n,np.int64); last=np.zeros(n)
    blocked=np.zeros(n,np.int64); order=np.full(n,-1,np.int64)
    # colonne: trade, vinte, lordo, costi, netto, long, short, minuti, stop, gap/missing,
    # forzate, irrisolte, notional, lordo long, lordo short, netto long, netto short
    stats=np.zeros((n,20),np.float64)
    equity=np.zeros(length,np.float64)
    sel=np.zeros(n,np.uint8)
    if stock:
        # Long/short ranking congelato 9:35. Top 20 in base al RVOL.
        for r in range(min(n,20)):
            best=-1; rank=-1.
            for j in range(n):
                if sel[j] or not np.isfinite(feat[j]).all(): continue
                if feat[j,0]<=5 or feat[j,4]<=.5 or feat[j,5]<1e6 or feat[j,6]<1: continue
                if feat[j,3]==0: continue
                if feat[j,6]>rank:
                    best=j; rank=feat[j,6]
            if best<0: break
            order[r]=best; sel[best]=1
    else:
        order[0]=0
    gross=costs=0.; halted=False; missing=0; overshoot=0
    maxpos=2 if stock else 1
    qty0=cash
    # In assenza di leva si impiega al massimo il capitale operativo all'apertura.
    # Per gli short si accantona il 100% del nozionale come garanzia simulata.
    def close_trade(j,p,m,reason):
        q=qty[j]; s=side[j]
        g=s*q*(p-entry[j])/FX
        outfee=q*p/FX*fee_bp/10000.+fee
        if s<0: outfee+=q*entry[j]/FX*borrow_bp/10000.
        f=ef[j]+outfee; net=g-f
        stats[j,0]+=1; stats[j,1]+=net>0
        stats[j,2]+=g; stats[j,3]+=f; stats[j,4]+=net
        stats[j,5]+=s>0; stats[j,6]+=s<0
        stats[j,7]+=max(1,m-entered[j]); stats[j,8]+=reason==1
        stats[j,9]+=reason==2; stats[j,10]+=reason==3
        stats[j,11]+=reason==4; stats[j,12]+=q*entry[j]/FX
        if s>0:
            stats[j,13]+=g;stats[j,15]+=net
        else:
            stats[j,14]+=g;stats[j,16]+=net
        stats[j,17]+=g/(q*entry[j]/FX)
        stats[j,18]+=max(net,0.)
        stats[j,19]+=max(-net,0.)
        qty[j]=0; pend[j]=0; blocked[j]=m+1
        return g,f
    for m in range(5,length):
        cutoff=(m>=length-5)
        # 1. Uscite a mercato già decise al close precedente, oppure fine seduta.
        for k in range(n):
            j=order[k]
            if j<0: break
            if qty[j]==0: continue
            p=a[j,m,0]
            if not np.isfinite(p):
                missing+=1
                continue
            if halted or cutoff or pend[j]:
                g,f=close_trade(j,p,m,3 if cutoff or halted else 0)
                gross+=g; costs+=f
        # 2. Nuove entrate: guardiamo solo il minuto precedente, non H/L/C del minuto di fill.
        if not halted and not cutoff and cash+gross-costs>0:
            used=0.; count=0
            for k in range(n):
                j=order[k]
                if j<0:break
                if qty[j]>0:
                    used+=qty[j]*entry[j]/FX; count+=1
            for k in range(n):
                j=order[k]
                if j<0 or count>=maxpos:break
                if qty[j] or blocked[j]>m:continue
                p=a[j,m,0]; prev=a[j,m-1,3]
                if not(np.isfinite(p) and np.isfinite(prev)):continue
                s=0; dist=0.
                if kind==2:
                    if m%30!=0 or not np.isfinite(noise[j,m-1,0]) or not np.isfinite(noise[j,m-1,1]):continue
                    if prev>noise[j,m-1,0]:s=1
                    elif prev<noise[j,m-1,1]:s=-1
                    # VWAP già calcolato con le sole barre concluse
                    if not np.isfinite(noise[j,m-1,2]):continue
                    if (s==1 and prev<=noise[j,m-1,2]) or (s==-1 and prev>=noise[j,m-1,2]):continue
                    # Sizing massimo 100%, niente leva; solo segnale dinamico come uscita.
                else:
                    if done[j] or not np.isfinite(feat[j,3]) or feat[j,3]==0:continue
                    s=int(feat[j,3])
                    if kind==0:
                        if m!=5:continue
                    else:
                        if m<=5:continue
                        if s==1 and not (a[j,m-1,1]>feat[j,1]):continue
                        if s==-1 and not (a[j,m-1,2]<feat[j,2]):continue
                    if atr_mult>0:dist=atr_mult*feat[j,4]
                    else:dist=p-feat[j,2] if s==1 else feat[j,1]-p
                    if not np.isfinite(dist) or dist<=0:continue
                if not s or (side_mode!=0 and s!=side_mode):continue
                # Il plafond di rischio 0,5% è per posizione ORB; massimo 50% per titolo azionario.
                budget=min(qty0*(.5 if stock else 1.),qty0-used,cash+gross-costs-used)
                q=int(max(0.,budget-fee)*FX/(p*(1.+fee_bp/10000.+borrow_bp/10000.)))
                if kind!=2:
                    risk=dist+p*(2*fee_bp+borrow_bp)/10000.
                    q=min(q,int(max(0.,qty0*.005-2*fee)*FX/risk))
                if q<1:continue
                qty[j]=q; side[j]=s; entry[j]=p; last[j]=p
                ef[j]=q*p/FX*fee_bp/10000.+fee
                stop[j]=p-s*dist; target[j]=p+s*dist*target_r if target_r else 0.
                entered[j]=m; done[j]=1
                used+=q*p/FX+ef[j]; count+=1
        # 3. Stop/target intrabar già in vigore, poi segnali di uscita al close.
        for k in range(n):
            j=order[k]
            if j<0:break
            if not qty[j]:continue
            op,hi,lo,cl=a[j,m,0],a[j,m,1],a[j,m,2],a[j,m,3]
            if not np.isfinite(cl):continue
            last[j]=cl
            s=side[j]
            if kind!=2:
                hit=(s==1 and lo<=stop[j]) or (s==-1 and hi>=stop[j])
                if hit:
                    p=min(op,stop[j]) if s==1 else max(op,stop[j])
                    reason=2 if p!=stop[j] else 1
                    g,f=close_trade(j,p,m,reason); gross+=g; costs+=f
                elif target[j]>0 and ((s==1 and hi>=target[j]) or (s==-1 and lo<=target[j])):
                    g,f=close_trade(j,target[j],m,0);gross+=g;costs+=f
            elif (m+1)%exit_step==0:
                u,d,w=noise[j,m,0],noise[j,m,1],noise[j,m,2]
                if np.isfinite(u) and np.isfinite(d) and np.isfinite(w):
                    if (s==1 and cl<=max(u,w)) or (s==-1 and cl>=min(d,w)):
                        pend[j]=1
        # 4. Mark-to-market con costi stimati di liquidazione, dati noti a fine minuto.
        floating=0.
        for k in range(n):
            j=order[k]
            if j<0:break
            if qty[j]:
                q=qty[j];p=last[j]
                floating+=side[j]*q*(p-entry[j])/FX-ef[j]-q*p/FX*fee_bp/10000.-fee
                if side[j]<0:floating-=q*entry[j]/FX*borrow_bp/10000.
        mtm=gross-costs+floating
        equity[m]=mtm
        if cap>0 and (mtm>=cap or mtm<=-cap):halted=True
    # Se nessuna barra negoziabile dopo il cutoff: risultato solo indicativo,
    # non si finge un fill certo. Strategia con casi irrisolti non supera il gate.
    for j in range(n):
        if qty[j]:
            g,f=close_trade(j,last[j],length-1,4);gross+=g;costs+=f
    equity[-1]=gross-costs
    if cap>0 and gross-costs < -cap:overshoot=1
    return stats,equity,missing,overshoot

def load_phase(archive,phase,tmp):
    label,start,end,warm=phase
    dates,opens,lengths=calendar(warm,end)
    with zipfile.ZipFile(archive) as z:
        records=metadata(z,end)
        members=list_symbols(z)
        symbols=sorted(k for k in members if k not in {"TQQQ","SQQQ","QQQ","SPY","BTC","ETH"})
        # MSTR resta un'azione; non si acquistano criptovalute direttamente.
        # Non si escludono a posteriori i titoli poco profittevoli.
        symbols+= [s for s in ("QQQ","SPY") if s in members]
        if not all(s in symbols for s in ("QQQ","SPY")):raise ValueError("Mancano QQQ/SPY")
        data=np.memmap(Path(tmp)/"barre.tmp",dtype=np.float32,mode="w+",
                       shape=(len(dates),len(symbols),390,5))
        feat=np.full((len(dates),len(symbols),7),np.nan,np.float64)
        bands={}
        factors_etf={}
        coverage=[]
        for j,s in enumerate(symbols):
            a,cov=read_symbol(z,members[s],opens,lengths)
            f=split_factors(s,dates,records)
            ft,bd=features(a,lengths,f,s in {"QQQ","SPY"})
            feat[:,j]=ft
            data[:,j]=a
            if s in {"QQQ","SPY"}:
                v=a[:,:,4].astype(np.float64); tp=(a[:,:,1].astype(np.float64)+a[:,:,2]+a[:,:,3])/3
                den=np.nancumsum(v,axis=1)
                with np.errstate(divide="ignore",invalid="ignore"):
                    w=np.nancumsum(tp*v,axis=1)/den
                factors_etf[s]=f
                bands[s]=np.concatenate((bd,w[:,:,None].astype(np.float32)),axis=2)
            coverage.append(dict(titolo=s,**cov))
            if (j+1)%10==0 or j+1==len(symbols): print(label,j+1,"/",len(symbols),flush=True)
        data.flush()
    return dates,lengths,symbols,data,feat,bands,coverage,factors_etf

def bootstrap(ret):
    # blocchi di 10 sedute, deterministico; solo in-sample o controllo già congelato.
    if len(ret)<100:return None
    r=np.asarray(ret); n=len(r); rng=np.random.default_rng(2027)
    idx=rng.integers(0,n,size=(1200,math.ceil(n/10)))
    idx=(idx[:,:,None]+np.arange(10))%n
    x=r[idx.reshape(1200,-1)[:,:n]].mean(axis=1)*220*100
    return float(np.percentile(x,2.5))

def summarize(daily,trades,symbols,dd):
    if not daily:return {}
    net=sum(d["netto"] for d in daily); costs=sum(d["costi"] for d in daily)
    final=daily[-1]["patrimonio"]; n=len(daily)
    r=np.array([d["rendimento"] for d in daily])/100
    ntr=int(trades[:,0].sum()); wins=int(trades[:,1].sum())
    # PF tra sedute (non tra singole operazioni)
    gains=sum(max(d["netto"],0) for d in daily); losses=sum(max(-d["netto"],0) for d in daily)
    sdev=r.std(ddof=1) if n>1 else 0.
    effective=(final/CAP)**(220/n)-1 if final>0 else -1.
    return dict(patrimonio=final,capitale_operativo=daily[-1]["operativo"],riserva=daily[-1]["riserva"],
                giorni=n,annuo_220=float(100*effective),drawdown_minuto=float(100*dd),
                lordo=sum(d["lordo"] for d in daily),costi=costs,netto=net,
                trade=ntr,vinte=wins,vinte_pct=100*wins/ntr if ntr else 0.,
                lordo_medio_trade_pct=float(100*trades[:,17].sum()/ntr) if ntr else 0.,
                profit_factor_trade=float(trades[:,18].sum()/trades[:,19].sum()) if trades[:,19].sum()>0 else None,
                durata_media_min=float(trades[:,7].sum()/ntr) if ntr else 0.,
                long=int(trades[:,5].sum()),short=int(trades[:,6].sum()),
                netto_long=float(trades[:,15].sum()),netto_short=float(trades[:,16].sum()),
                sharpe=float(r.mean()/sdev*math.sqrt(220)) if sdev>0 else 0.,
                pf_sedute=float(gains/losses) if losses>0 else None,
                ci95_annuo_aritmetico=bootstrap(r),
                stop=int(trades[:,8].sum()+trades[:,9].sum()),gap_stop=int(trades[:,9].sum()),
                irrisolte=int(trades[:,11].sum()),minuti_mancanti=sum(d["buchi"] for d in daily),
                sedute_trade=sum(d["trade"]>0 for d in daily),
                giorni_plus20=sum(d["netto"]>=20 for d in daily),giorni_minus20=sum(d["netto"]<=-20 for d in daily),
                perdita_max_giorno=min(d["netto"] for d in daily),
                oltre_stop20=sum(d["oltre_stop"] for d in daily))

def run(cfg,cost,loaded,phase,side_mode=0):
    dates,lengths,symbols,data,feat,bands,coverage,_=loaded
    _,start,end,_=phase
    label,bps,fee,borrow,monthly=cost
    stock=cfg["scope"]=="azioni"
    ids=np.array([j for j,s in enumerate(symbols) if s not in {"QQQ","SPY"}] if stock else [symbols.index(cfg["scope"])])
    names=[symbols[j] for j in ids]
    total=np.zeros((len(ids),20)); daily=[]
    cash=CAP; reserve=0.; high=CAP; peak=CAP; dd=0.; month=""
    # ETFs: non si conta il periodo precedente al primo dato disponibile.
    first=min((coverage[j]["first"] for j in ids if coverage[j]["first"]>=0),default=len(dates))
    for i in range(len(dates)):
        date=str(dates[i])
        if date<start or i<first:continue
        L=int(lengths[i])
        fixed=monthly if date[:7]!=month else 0.
        month=date[:7]
        startwealth=cash+reserve
        peak=max(peak,startwealth)
        cash-=fixed
        a=np.ascontiguousarray(data[i,ids,:L,:])
        f=feat[i,ids]
        band=np.ascontiguousarray(bands[cfg["scope"]][i,None,:L,:]) if cfg["kind"]==2 else np.empty((1,1,3),np.float32)
        st,curve,missing,over=day_sim(a,f,band,L,cfg["kind"],cfg["atr"],cfg["target_r"],
                                       cfg["exit_step"],cfg["cap"],stock,max(0.,cash),reserve,bps,fee,borrow,side_mode)
        total+=st
        gross=float(st[:,2].sum()); c=float(st[:,3].sum())+fixed; net=gross-c
        mark=cash+reserve+curve
        maxes=np.maximum.accumulate(np.r_[peak,mark])[1:]
        dd=max(dd,float(np.max((maxes-mark)/np.maximum(maxes,1e-9))))
        peak=max(peak,float(maxes[-1])); cash+=gross-float(st[:,3].sum())
        # 33% dei nuovi massimi patrimoniali realizzati, mai utilizzato per trading.
        wealth=cash+reserve
        if wealth>high:
            transfer=min(max(cash,0.),RESERVE*(wealth-high))
            reserve+=transfer;cash-=transfer;high=wealth
        daily.append(dict(data=date,patrimonio=float(wealth),operativo=float(cash),riserva=float(reserve),
                          lordo=gross,costi=c,netto=net,rendimento=100*net/startwealth if startwealth>0 else 0.,
                          trade=int(st[:,0].sum()),vinte=int(st[:,1].sum()),buchi=int(missing),
                          oltre_stop=int(over),irrisolte=int(st[:,11].sum())))
    stats=summarize(daily,total,names,dd)
    ticker=[]
    for j,s in enumerate(names):
        x=total[j]
        ticker.append(dict(titolo=s,trade=int(x[0]),vinte=int(x[1]),lordo=float(x[2]),costi=float(x[3]),
                           netto=float(x[4]),long=int(x[5]),short=int(x[6]),durata_min=float(x[7]/x[0]) if x[0] else 0.,
                           lordo_pct=float(100*x[2]/x[12]) if x[12] else 0.,irrisolte=int(x[11])))
    return stats,daily,ticker

def period_table(daily,period):
    groups={}
    for d in daily:
        k=d["data"][:4 if period=="anno" else 7]
        groups.setdefault(k,[]).append(d)
    result=[]
    initial=CAP
    for k,ds in groups.items():
        end=ds[-1]["patrimonio"]; net=end-initial
        result.append(dict(periodo=k,rendimento=100*net/initial if initial>0 else 0.,
                           patrimonio=end,riserva=ds[-1]["riserva"],
                           lordo=sum(d["lordo"] for d in ds),costi=sum(d["costi"] for d in ds),
                           netto=net,trade=sum(d["trade"] for d in ds),vinte=sum(d["vinte"] for d in ds)))
        initial=end
    return result

def eligible(s,validation=False):
    return bool(s and s["trade"]>=(300 if validation else 100)
                and s["annuo_220"]>0 and s["lordo_medio_trade_pct"]>=.10
                and s["sharpe"]>=(1. if validation else .5)
                and (s["profit_factor_trade"] or 0.)>=(1.3 if validation else 1.1)
                and s["drawdown_minuto"]<=15 and not s["irrisolte"]
                and (not validation or (s["ci95_annuo_aritmetico"] is not None
                                        and s["ci95_annuo_aritmetico"]>0)))

def score(s):
    if not s or s["trade"]<100 or s["irrisolte"]:
        return -1e6
    return s["annuo_220"]-.5*s["drawdown_minuto"]

def freeze(train,calib):
    all_rows=[]
    for cfg in CONFIGS:
        a=train[cfg["id"]]["metriche"]; b=calib[cfg["id"]]["metriche"]
        passed=eligible(a) and eligible(b)
        all_rows.append(dict(config=cfg,passa_sviluppo_calibrazione=passed,
                             score=min(score(a),score(b))))
    ranked=sorted(all_rows,key=lambda x:(x["passa_sviluppo_calibrazione"],x["score"]),reverse=True)
    frozen=[]
    for family in ("orb_etf","stocks","momentum"):
        row=next(x for x in ranked if x["config"]["family"]==family)
        frozen.append(row)
    best=ranked[0]
    return frozen,best,ranked

def benchmark(loaded,phase,kind,bps=0.):
    dates,lengths,symbols,data,feat,bands,coverage,factors=loaded
    j=symbols.index("QQQ"); f=factors["QQQ"]
    cash=CAP; rows=[]; prev=None; start=None; peak=CAP; dd=0.
    for i,d in enumerate(dates):
        if d<phase[1]:continue
        L=int(lengths[i])
        op=float(data[i,j,0,0]); cl=float(data[i,j,L-1,3])
        if kind=="buy_hold":
            if start is None:
                if not(np.isfinite(op) and np.isfinite(cl)):continue
                start=op/f[i];prev=start
            if np.isfinite(cl):
                adjusted=cl/f[i];gross=cash*(adjusted/prev-1);prev=adjusted
            else:gross=0.
            cost=0.;trade=0
        else:
            # EOD programmata 5 minuti prima, come motore; nessun target/stop.
            # Benchmark diagnostico: nozionale frazionario intero, senza riserva.
            if start is None:
                if not np.isfinite(op):continue
                start=op
            exits=data[i,j,L-5:L,0]
            valid=np.flatnonzero(np.isfinite(exits))
            if np.isfinite(op) and valid.size:
                ex=float(exits[valid[0]])
                notional=cash/(1+bps/10000.)
                gross=notional*(ex/op-1)
                cost=notional*(1+ex/op)*bps/10000.
                trade=1
            else:gross=cost=0.;trade=0
        earlier=cash;cash+=gross-cost;peak=max(peak,cash);dd=max(dd,(peak-cash)/peak)
        rows.append(dict(data=str(d),patrimonio=cash,operativo=cash,riserva=0.,lordo=gross,costi=cost,
                         netto=gross-cost,rendimento=100*(gross-cost)/earlier if earlier else 0.,
                         trade=trade,vinte=int(gross>cost)))
    return dict(patrimonio=cash,annuo_220=100*((cash/CAP)**(220/len(rows))-1) if rows else 0.,
                dd_sedute=100*dd,giorni=len(rows),anno=period_table(rows,"anno"),mese=period_table(rows,"mese"))

def fmt(x,typ="eur"):
    s=f"{x:,.2f}".replace(",","X").replace(".",",").replace("X",".")
    return s+(" €" if typ=="eur" else "%")

def chart(rows):
    if not rows:return "<p>Nessun dato.</p>"
    w=max(640,104*len(rows)); left=65; top=32; bottom=235; base=bottom
    vals=[r["rendimento"] for r in rows]
    low=min(0.,min(vals)); high=max(0.,max(vals)); spread=max(1.,high-low)
    low-=spread*.10;high+=spread*.15
    cy=lambda x: top+(high-x)/(high-low)*(bottom-top)
    bw=(w-left-12)/len(rows); zero=cy(0); body=[]
    for frac in [0,.25,.5,.75,1]:
        v=low+(high-low)*frac;y=cy(v)
        body.append(f'<path d="M {left} {y:.1f} H {w-8}" stroke="#394552" stroke-width=".6"/><text x="{left-8}" y="{y+4:.1f}" text-anchor="end" fill="#9dafc2" font-size="12">{v:.1f}%</text>')
    body.append(f'<path d="M {left} {zero:.1f} H {w-8}" stroke="#8895a4"/>')
    for i,r in enumerate(rows):
        x=left+bw*(i+.5);v=r["rendimento"]; y=cy(v); color="#4591db" if v>=0 else "#e97168"
        body.append(f'<rect x="{x-bw*.34:.1f}" y="{min(y,zero):.1f}" width="{bw*.68:.1f}" height="{max(1.,abs(zero-y)):.1f}" fill="{color}" rx="5"/>')
        # La tabella mostra il valore euro esatto sotto la barra, non soltanto il percentuale.
        ty=max(15.,y-7) if v>=0 else min(251.,y+15)
        body.append(f'<text x="{x:.1f}" y="{ty:.1f}" text-anchor="middle" fill="#e2edf8" font-size="12">{v:+.2f}%</text>')
        body.append(f'<text x="{x:.1f}" y="267" text-anchor="middle" fill="#dde7f3" font-size="12">{r["periodo"]}</text><text x="{x:.1f}" y="285" text-anchor="middle" fill="#dde7f3" font-size="11">{fmt(r["patrimonio"])}</text>')
    # Secondo grafico: valori lordi e costi effettivamente sostenuti, due barre distinte.
    money=[v for r in rows for v in (r["lordo"],-r["costi"])]
    lo=min(0.,min(money));hi=max(0.,max(money));span=max(1.,hi-lo);lo-=span*.1;hi+=span*.1
    yy=lambda v: 325+(hi-v)/(hi-lo)*110
    z=yy(0)
    body.append(f'<path d="M {left} {z:.1f} H {w-8}" stroke="#8895a4"/><text x="10" y="316" fill="#c6d6e5" font-size="12">Lordo / costi (€)</text>')
    for i,r in enumerate(rows):
        x=left+bw*(i+.5)
        for val,dx,c in [(r["lordo"],-.18,"#3cae86"),(-r["costi"],.18,"#e8a34f")]:
            y=yy(val)
            body.append(f'<rect x="{x+bw*dx-bw*.15:.1f}" y="{min(y,z):.1f}" width="{bw*.30:.1f}" height="{max(.5,abs(y-z)):.1f}" fill="{c}" rx="2"><title>{fmt(val)}</title></rect>')
    return f'<div class="scroll"><svg viewBox="0 0 {w} 450" style="min-width:{w}px" role="img" aria-label="Rendimento, patrimonio finale, lordo e costi">{"".join(body)}</svg></div>'

def table(rows):
    cols=[("periodo","Periodo"),("rendimento","Rendimento"),("patrimonio","Patrimonio"),
          ("lordo","Lordo"),("costi","Costi"),("netto","Netto"),("trade","Operazioni"),("vinte","Vinte")]
    out="<div class='scroll'><table><thead><tr>"+''.join(f"<th>{y}</th>" for x,y in cols)+"</tr></thead><tbody>"
    for r in rows:
        out+="<tr>"
        for key,label in cols:
            x=r[key]
            if key=="rendimento":x=fmt(x,"pct")
            elif key in ("patrimonio","lordo","costi","netto"):x=fmt(x)
            out+=f"<td>{html.escape(str(x))}</td>"
        out+="</tr>"
    return out+"</tbody></table></div>"

def render(output,result):
    css="""body{font-family:system-ui,sans-serif;background:#141a20;color:#eef4fb;max-width:1120px;margin:32px auto;padding:0 20px}
    section{background:#222b35;border-radius:16px;padding:24px;margin:24px 0}
    h1,h2,h3{letter-spacing:-.03em}p{color:#b9c9d8;line-height:1.55}.amount{font-size:38px;font-weight:700}
    .scroll{overflow-x:auto}svg{width:100%;display:block}table{border-collapse:collapse;width:100%;font-size:13px;font-variant-numeric:tabular-nums}
    th,td{padding:10px;text-align:right;border-bottom:1px solid #394552;white-space:nowrap}th:first-child,td:first-child{text-align:left}
    details{margin:18px 0}summary{cursor:pointer;font-weight:600}.up{color:#67d2a2}.down{color:#ff8581}"""
    out=['<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Trading 2027 · Controllo storico</title><style>'+css+'</style><body>',
         '<h1>Trading 2027 · Controllo 2019–2023</h1><p>Capitale 10.000 € · No leva · Solo intraday · Riserva 33% dei nuovi massimi realizzati · Nessuna imposta simulata. Risultati esplorativi, non garanzia.</p>',
         '<p>Barre blu/rosse: rendimento netto dopo i costi. Secondo grafico verde/arancio: risultato lordo e costi (non sono una scomposizione percentuale). Patrimonio alla fine del periodo sotto ogni barra.</p>']
    for ident,scenarios in result["verifica"].items():
        for label in ["5bp","0bp","2bp","10bp","5bp+1EUR","flat_1bp","flat_2.5bp"]:
            r=scenarios.get(label)
            if not r or not r["metriche"]:continue
            s=r["metriche"];opening='<section>' if label=="5bp" else '<section><details><summary>'+html.escape(ident+" · "+label)+'</summary>'
            out.append(opening+f'<h2>{html.escape(ident)} · {html.escape(label)}</h2><div class="amount">{fmt(s["patrimonio"])}</div><p>{s["annuo_220"]:+.2f}% su 220 sedute · DD a fine minuto {s["drawdown_minuto"]:.2f}% · {s["trade"]} operazioni · riserva {fmt(s["riserva"])}</p>')
            out.append(chart(r["anno"])+table(r["anno"]))
            for year in sorted(set(x["periodo"][:4] for x in r["mese"])):
                rows=[x for x in r["mese"] if x["periodo"][:4]==year]
                out.append(f'<details><summary>Mensile {year}</summary>'+chart(rows)+table(rows)+'</details>')
            out.append('</section>' if label=="5bp" else '</details></section>')
    for ident,r in result["benchmark"].items():
        out.append(f'<section><h2>{html.escape(ident)}</h2><div class="amount">{fmt(r["patrimonio"])}</div><p>Benchmark diagnostico senza riserva.</p>'+chart(r["anno"])+table(r["anno"])+'</section>')
    output.write_text("".join(out)+"</body></html>",encoding="utf-8")

def selftest():
    # 390 barre artificiali: non sono prezzi del cliente o dati post-2023.
    a=np.full((1,390,5),[100.,100.1,99.9,100.,1000.],np.float32)
    a[0,4]=[100.,101.,99.9,101.,1000.]
    a[0,5:]=[101.,101.1,100.9,101.,1000.]
    f=np.array([[100.,101.,99.9,1.,2.,2e6,2.]])
    z=np.empty((1,1,3),np.float32)
    s,e,b,g=day_sim(a,f,z,390,0,.1,0.,30,0.,False,10000.,0.,0.,0.,0.)
    assert s[0,0]==1 and abs(s[0,2])<1e-8 and s[0,11]==0 and s[0,7]==380
    s,e,b,g=day_sim(a,f,z,390,0,.1,0.,30,0.,False,10000.,0.,5.,0.,2.)
    assert s[0,3]>0 and abs(s[0,4]+s[0,3])<1e-8
    # Inversione post-ingresso: stop eseguito al gap peggiore, non al prezzo teorico.
    a[0,6]=[99.,100.,98.,99.,1000.]
    s,e,b,g=day_sim(a,f,z,390,0,.1,0.,30,0.,False,10000.,0.,0.,0.,0.)
    assert s[0,9]==1 and s[0,2]<-50
    # Breakout osservato in minuto 6; fill non prima del 7.
    a[0,5]=[101.,101.,100.9,101.,1000.]; a[0,6]=[101.,102.,101.,102.,1000.]; a[0,7:]=[102.5,102.6,102.4,102.5,1000.]
    s,e,b,g=day_sim(a,f,z,390,1,.1,0.,30,0.,False,10000.,0.,0.,0.,0.)
    assert s[0,0]==1 and abs(s[0,2])<1e-8 and s[0,7]==378
    # Stop e target nello stesso minuto: non si assegna priorità al profitto.
    a[0,5]=[101.,105.,99.,101.,1000.]
    s,e,b,g=day_sim(a,f,z,390,0,.1,1.,30,0.,False,10000.,0.,0.,0.,0.)
    assert s[0,8]==1 and s[0,2]<0
    # Short e stop corretto (verso opposto).
    a[:]=[100.,100.1,99.9,100.,1000.]; f[0,3]=-1.
    a[0,6]=[99.,99.1,98.9,99.,1000.]
    a[0,7:]=[99.,99.1,98.9,99.,1000.]
    s,e,b,g=day_sim(a,f,z,390,0,.1,0.,30,0.,False,10000.,0.,0.,0.,0.)
    assert s[0,6]==1 and s[0,2]>0
    # Cap giornaliero: non obbliga a simulare un fill esatto a 20.
    s,e,b,g=day_sim(a,f,z,390,0,.1,0.,30,20.,False,10000.,0.,0.,0.,0.)
    assert s[0,10]==1 and s[0,7]<=2
    # Noise band: segnale dopo 30 minuti, uscita su VWAP.
    a[:]=[100.,100.1,99.9,100.,1000.]
    nb=np.full((1,390,3),[99.8,98.,99.7],np.float32)
    a[0,40:]=[99.5,99.6,99.4,99.5,1000.]
    s,e,b,g=day_sim(a,f,nb,390,2,0.,0.,1,0.,False,10000.,0.,0.,0.,0.)
    assert s[0,0]==1 and s[0,7]==11
    # Buco fino a fine seduta: segnalato come caso irrisolto, non supererà il gate.
    a[:]=[100.,100.1,99.9,100.,1000.];f[0,3]=1.; a[0,385:]=np.nan
    s,e,b,g=day_sim(a,f,z,390,0,.1,0.,30,0.,False,10000.,0.,0.,0.,0.)
    assert s[0,11]==1
    # Indicatori storici causali e frazionamenti.
    x=np.arange(30,dtype=float); y=prior14(x)
    assert np.isnan(y[13]) and y[14]==6.5 and y[15]==7.5
    x[14]=1e6; assert prior14(x)[14]==6.5
    assert len(CONFIGS)==26 and len({c["id"] for c in CONFIGS})==26
    print("SELFTEST OK: L/S, minuto successivo, costi, stop, gap, target, uscita momentum, soglia giornaliera, buchi, causalità.",flush=True)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--selftest",action="store_true",help="Solo test sintetici, nessun accesso ai prezzi.")
    args=parser.parse_args()
    selftest()
    if args.selftest:return
    if not HAS_NUMBA:raise SystemExit("Installare numba nell'ambiente Python già predisposto.")
    if not ARCHIVE.is_file():raise SystemExit(f"Archivio mancante: {ARCHIVE}")
    OUT.mkdir(parents=True,exist_ok=True)
    print("26 candidati. 2004–2014 sviluppo, 2015–2018 calibrazione, 2019–2023 controllo esplorativo. Nessuna lettura del 2024+.",flush=True)
    print("Solo prezzi locali, nessun ordine. Capitale 10.000, 33% dei nuovi massimi, esposizione massima 1x.",flush=True)
    research={}
    for phase in PHASES[:2]:
        stage=phase[0]
        with tempfile.TemporaryDirectory(prefix="ricerca_2027_",dir=OUT) as tmp:
            loaded=load_phase(ARCHIVE,phase,tmp); rows={}
            for idx,cfg in enumerate(CONFIGS,1):
                s,d,t=run(cfg,MAIN,loaded,phase)
                rows[cfg["id"]]=dict(config=cfg,metriche=s,titoli=t)
                print(f"{stage} {idx:2}/{len(CONFIGS)} {cfg['id']:27} | {s.get('annuo_220',0):+.2f}% | DD {s.get('drawdown_minuto',0):.2f}% | trade {s.get('trade',0)}",flush=True)
            jsave(OUT/(stage+"_2027.json"),rows)
            write_csv(OUT/("copertura_"+stage+".csv"),loaded[6])
            research[stage]=rows
            del loaded
    frozen,best,ranked=freeze(research["sviluppo"],research["calibrazione"])
    sha=hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    freeze_doc=dict(motore_sha256=sha,configurazioni_provate=len(CONFIGS),costo_selezione=MAIN,
                    primario=best,congelate=frozen,classifica=ranked,
                    nota="Scelta basata esclusivamente su 2004–2018. Il 2019–2023 è già stato esplorato con altri motori.")
    jsave(OUT/"congelate_2027.json",freeze_doc)
    print("CONGELATE PRIMA DEL 2019:",[(x["config"]["id"],x["passa_sviluppo_calibrazione"]) for x in frozen],flush=True)
    # Lista diagnostica solo per il candidato azionario congelato, calcolata prima del 2019.
    cid=next(x["config"]["id"] for x in frozen if x["config"]["family"]=="stocks")
    a={r["titolo"]:r for r in research["sviluppo"][cid]["titoli"]}
    b={r["titolo"]:r for r in research["calibrazione"][cid]["titoli"]}
    watch=[]
    for sym in sorted(a.keys()&b.keys()):
        x,y=a[sym],b[sym]
        watch.append(dict(titolo=sym,trade_sviluppo=x["trade"],netto_sviluppo=x["netto"],
                          trade_calibrazione=y["trade"],netto_calibrazione=y["netto"],
                          positivo_entrambi=bool(x["trade"]>=10 and y["trade"]>=10 and x["netto"]>0 and y["netto"]>0)))
    write_csv(OUT/"titoli_2027_pre2019.csv",watch)
    phase=PHASES[2];results={}; decisions={}
    with tempfile.TemporaryDirectory(prefix="ricerca_2027_",dir=OUT) as tmp:
        loaded=load_phase(ARCHIVE,phase,tmp)
        write_csv(OUT/"copertura_verifica.csv",loaded[6])
        for item in frozen:
            cfg=item["config"];ident=cfg["id"];results[ident]={}
            for cost in COSTS:
                s,d,t=run(cfg,cost,loaded,phase)
                results[ident][cost[0]]=dict(metriche=s,anno=period_table(d,"anno"),mese=period_table(d,"mese"))
                write_csv(OUT/(ident+"_"+cost[0]+"_giornaliero.csv"),d)
                write_csv(OUT/(ident+"_"+cost[0]+"_titoli.csv"),t)
                print(f"VERIFICA {ident:27} {cost[0]:12} | EUR {s.get('patrimonio',CAP):.2f} | 220 sedute {s.get('annuo_220',0):+.2f}% | DD {s.get('drawdown_minuto',0):.2f}% | n={s.get('trade',0)} | lordo/op {s.get('lordo_medio_trade_pct',0):+.3f}%",flush=True)
            # L/S separati: diagnostica, non nuovi candidati.
            direction={}
            for side,name in [(1,"long"),(-1,"short")]:
                s,d,t=run(cfg,MAIN,loaded,phase,side)
                direction[name]=s
            s=results[ident]["5bp"]["metriche"]
            passed=bool(item["passa_sviluppo_calibrazione"] and eligible(s,True))
            decisions[ident]=dict(passa_gate=passed,obiettivo_25=bool(s and s["annuo_220"]>=25),
                                  diagnostica_direzioni=direction)
        bench={"QQQ_buy_hold_lordo":benchmark(loaded,phase,"buy_hold"),
               "QQQ_intraday_lordo":benchmark(loaded,phase,"intraday"),
               "QQQ_intraday_5bp":benchmark(loaded,phase,"intraday",5.)}
        del loaded
    primary=best["config"]["id"]
    result=dict(regole=freeze_doc,verifica=results,benchmark=bench,decisioni=decisions,
                primaria=primary,esito=("CANDIDATA PAPER, serve controllo realmente indipendente" if decisions[primary]["passa_gate"] else "NESSUNA APPROVAZIONE OPERATIVA DEL MODELLO PRIMARIO"),
                note=["Risultati non al netto di imposte; cambio EUR/USD costante 1,10 solo per rendicontare e determinare quantità.",
                      "Il 33% dei nuovi massimi patrimoniali realizzati viene accantonato, non è un'imposta.",
                      "Le 26 configurazioni sono adattamenti senza leva, non riproduzioni numeriche dei paper.",
                      "Dati dell'universo corrente: bias di sopravvivenza sulle azioni. QQQ e SPY sono benchmark distinti.",
                      "Stop soggetti a gap e buchi; DD a fine minuto, non tick-by-tick. Short ipotetici, disponibilità prestito e spread storici non osservati.",
                      "I dati 2019–2023 erano già stati usati in precedenti ricerche. Non rappresentano un holdout vergine.",
                      "Commissioni e prestito short ipotetici, scenari flat non sono offerte reali. Nessun dato dal 2024.",
                      "Watchlist pre2019 informativa, non filtro addizionale del backtest. Per azioni la selezione effettiva è dinamica per RVOL.",
                      "Per eventuale uso operativo serve verifica su holdout indipendente, paper trading, controllo reale costi, prestito e accessibilità degli strumenti."])
    jsave(OUT/"esito_trading_2027.json",result)
    render(OUT/"grafici_2027.html",result)
    print("ESITO:",result["esito"],flush=True)
    print("RISULTATO:",OUT/"esito_trading_2027.json",flush=True)
    print("GRAFICI:",OUT/"grafici_2027.html",flush=True)

if __name__=="__main__":main()
