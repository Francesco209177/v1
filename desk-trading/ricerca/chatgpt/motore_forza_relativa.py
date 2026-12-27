#!/usr/bin/env python3
"""Studio offline: forza relativa azioni vs QQQ, nessun ETF negoziato.
Solo archivio 2004–2023. Selezione congelata prima del 2019.
"""
import os
for k in ("OMP_NUM_THREADS","OPENBLAS_NUM_THREADS","MKL_NUM_THREADS","NUMBA_NUM_THREADS"):
    os.environ.setdefault(k,"4")
import hashlib,json,math,zipfile,html
from pathlib import Path
import numpy as np
import motore_azioni_completo as a0
import motore_qqq as q
from motore_2004_2023 import (ARCHIVE,CAPITAL,RESERVE,FX,FEE,SHORT_BPS,ETF,
    calendar,metadata,list_symbols,read_symbol,split_factors,archive_stamp,jsave,write_csv,HAS_NUMBA,njit)

OUT=Path.home()/"risultati-nasdaq-chatgpt-forza-relativa"
TRAIN=("2010-01-01","2018-12-31") # QQQ disponibile solo da circa 2011 nel file
CUT="2015-01-01"
TEST=("2019-01-01","2023-12-31")
SLOTS=a0.SLOTS.copy()
HORIZONS=(0,30,60) # 0=dall'apertura; altrimenti minuti precedenti
PERSIST=(0,5,20) # rendimento relativo sulle sedute precedenti
RULES=tuple((h,p,t) for h in HORIZONS for p in PERSIST for t in (.003,.006))
HOLDS=(60,120,0) # 0=chiusura
STOPS=np.array([0.,.01,.02],np.float64)
PROFILES=((0,0.),(1,.0075),(1,.01),(2,.015),(2,.02))
PORTS=((1,1),(1,2),(2,2))
COSTS=(0,2,5,10)
K=3;EDGE=.10;MIN_SAMPLE=30
# Confronti fissati indipendentemente dai dati, anche in caso di fallimento lordo.
REFS=(dict(regola=0,hold=1,profilo=0,port=0),
      dict(regola=4,hold=2,profilo=3,port=0),
      dict(regola=16,hold=1,profilo=3,port=2))
def code_hash():
    return hashlib.sha256(Path(__file__).read_bytes()+a0.code_hash().encode()).hexdigest()

def market_features(a,lengths,factors):
    # Le percentuali non dipendono da uno split intraday; rettifica per le serie
    # di chiusure tra giorni. Il VWAP richiede almeno 98% dei minuti trascorsi.
    o,h,l,c=(a[:,:,i].astype(np.float64)/factors[:,None] for i in range(4))
    v=a[:,:,4].astype(np.float64)*factors[:,None]
    valid=np.isfinite(c)&np.isfinite(v)&(v>0)
    count=np.cumsum(valid,axis=1)
    with np.errstate(divide="ignore",invalid="ignore"):
        vw=np.cumsum(np.where(valid,(h+l+c)*v/3.,0.),axis=1)/np.cumsum(np.where(valid,v,0.),axis=1)
        vw=np.where(valid&(count>=.98*np.arange(1,391)[None,:]),vw,np.nan)
        op=o[:,0]
        rs=[]
        for look in HORIZONS:
            ref=np.full((len(a),len(SLOTS)),np.nan)
            if look==0:ref[:]=op[:,None]
            else:
                for j,m in enumerate(SLOTS):
                    if m+1==look:ref[:,j]=op
                    elif m>=look:ref[:,j]=c[:,m-look]
            rs.append(c[:,SLOTS]/ref-1)
        pr=np.full(len(a),np.nan)
        pr[1:]=c[np.arange(len(a)-1),lengths[:-1]-1]
        mom={}
        for p in PERSIST[1:]:
            mom[p]=np.full(len(a),np.nan);mom[p][p:]=pr[p:]/pr[:-p]-1
    return dict(returns=rs,mom=mom,close=c[:,SLOTS],vw=vw[:,SLOTS])

def prior_scale(r,look=20):
    good=np.isfinite(r)
    cum=np.vstack((np.zeros((1,r.shape[1])),np.cumsum(np.where(good,np.abs(r),0.),axis=0)))
    counts=np.vstack((np.zeros((1,r.shape[1]),np.int32),np.cumsum(good,axis=0)))
    out=np.full(r.shape,np.nan)
    if len(r)>look:
        n=counts[look:-1]-counts[:-look-1];d=cum[look:-1]-cum[:-look-1]
        out[look:]=np.where(n>=18,d/np.maximum(n,1),np.nan)
    return out

def relative_signals(a,f,m,lengths):
    raw=a[:,:,3].astype(np.float64);vol=a[:,:,4].astype(np.float64)
    good=np.isfinite(raw)&np.isfinite(vol)&(raw>0)&(vol>0)
    dollars=np.c_[np.zeros(len(a)),np.cumsum(np.where(good,raw*vol,0.),axis=1)]
    count=np.c_[np.zeros(len(a)),np.cumsum(good,axis=1)]
    liquid=(dollars[:,SLOTS+1]-dollars[:,SLOTS-29]>=30*100_000)&(count[:,SLOTS+1]-count[:,SLOTS-29]>=29)&(raw[:,SLOTS]>=5.)
    liquid &= lengths[:,None]-(SLOTS[None,:]+1)>=60
    residual=[u-v for u,v in zip(f["returns"],m["returns"])]
    z=[np.abs(r)/np.maximum(prior_scale(r),.002) for r in residual]
    up=(f["returns"][0]>0)&(f["close"]>f["vw"])&(residual[0]>0)
    dn=(f["returns"][0]<0)&(f["close"]<f["vw"])&(residual[0]<0)
    scores=np.full((len(RULES),len(a),len(SLOTS)),-np.inf,np.float32)
    sides=np.zeros(scores.shape,np.int8)
    for i,(look,p,th) in enumerate(RULES):
        j=HORIZONS.index(look);r=residual[j];scale=z[j]
        ok=liquid&np.isfinite(scale)&(scale>=1.)
        lg=ok&up&(r>=th);sh=ok&dn&(r<=-th)
        if p:
            prior=(f["mom"][p]-m["mom"][p])[:,None]
            lg &= prior>0;sh &= prior<0
        sides[i]=np.where(lg,1,np.where(sh,-1,0))
        scores[i]=np.where(sides[i]!=0,scale,-np.inf)
    return scores,sides

@njit(cache=True)
def fill_relative(a,lengths,can,slots,stops,holds):
    D=len(lengths);S=len(slots);P=len(stops);H=len(holds)
    entry=np.full((D,S),np.nan,np.float32)
    px=np.full((2,H*P,D,S),np.nan,np.float32)
    ex=np.full((2,H*P,D,S),-1,np.int16)
    hit=np.zeros((2,H*P,D,S),np.uint8)
    for d in range(D):
        n=int(lengths[d])
        for j in range(S):
            ent=int(slots[j])+1
            if n-ent<60:continue
            p=np.float64(a[d,ent,0])
            if not np.isfinite(p) or p<=0:continue
            if not can[0,d,j] and not can[1,d,j]:continue
            entry[d,j]=p
            for ix in range(2):
                if not can[ix,d,j]:continue
                s=1 if ix==0 else -1
                first=np.full(P,n+1,np.int16);k=1
                for m in range(ent,n):
                    z=np.float64(a[d,m,2] if s>0 else a[d,m,1])
                    if not np.isfinite(z):continue
                    adverse=s*(p-z)/p
                    while k<P and adverse>=stops[k]:
                        first[k]=m+1;k+=1
                    if k==P:break
                for hi in range(H):
                    planned=n if holds[hi]==0 else min(n,ent+holds[hi])
                    for k in range(P):
                        col=hi*P+k
                        end=min(planned,int(first[k]))
                        if first[k]<=planned:hit[ix,col,d,j]=1
                        while end<n and not np.isfinite(a[d,end,0]):end+=1
                        z=a[d,end,0] if end<n else a[d,n-1,3]
                        if np.isfinite(z) and z>0:px[ix,col,d,j]=z
                        ex[ix,col,d,j]=end
    return entry,px,ex,hit

def load(period,keep_close,syms_frozen=None):
    if period[1]>"2023-12-31":raise ValueError("Periodo vietato.")
    dates,opens,lengths=calendar(*period);D=len(dates);S=len(SLOTS)
    with zipfile.ZipFile(ARCHIVE) as z:
        records=metadata(z,period[1]);members=list_symbols(z)
        syms=sorted(set(members)-ETF)
        if syms_frozen is not None and syms!=syms_frozen:raise ValueError("Paniere cambiato.")
        if not syms or "QQQ" not in members:raise ValueError("Servono azioni e QQQ.")
        a,qq=read_symbol(z,members["QQQ"],opens,lengths)
        market=market_features(a,lengths,split_factors("QQQ",dates,records));del a
        N=len(syms);P=len(STOPS)*len(HOLDS)
        scores=np.full((N,len(RULES),D,S),-np.inf,np.float32);sides=np.zeros(scores.shape,np.int8)
        entry=np.full((N,D,S),np.nan,np.float32)
        px=np.full((N,2,P,D,S),np.nan,np.float32)
        ex=np.full((N,2,P,D,S),-1,np.int16)
        hit=np.zeros((N,2,P,D,S),np.uint8)
        closes=np.full((N,D,390),np.nan,np.float32) if keep_close else np.empty((1,1,1),np.float32)
        quality=[]
        print(f"Azioni: {N}; QQQ solo confronto. {period[0]}–{period[1]}",flush=True)
        for j,sym in enumerate(syms):
            a,cov=read_symbol(z,members[sym],opens,lengths);quality.append(a0.coverage_row(sym,cov,dates))
            if cov["valid"]:
                f=market_features(a,lengths,split_factors(sym,dates,records))
                scores[j],sides[j]=relative_signals(a,f,market,lengths)
                can=np.stack((np.any(sides[j]>0,axis=0),np.any(sides[j]<0,axis=0)))
                entry[j],px[j],ex[j],hit[j]=fill_relative(a,lengths,can,SLOTS,STOPS,np.array(HOLDS,np.int16))
                if keep_close:closes[j]=a[:,:,3]
                del f
            del a
            print(f"{j+1:3}/{N} {sym:8} {cov['sessions']:5} sedute | {quality[-1]['copertura_pct']:6.2f}% barre",flush=True)
        # Esclude il periodo in cui QQQ non esiste nel file, più warm-up 21 sedute.
        first=qq["first"]
        if first<0:raise ValueError("QQQ senza dati.")
    return dict(dates=dates,lengths=lengths,syms=syms,scores=scores,sides=sides,entry=entry,
                exitpx=px,exitmin=ex,hit=hit,closes=closes,quality=quality,
                qqq=a0.coverage_row("QQQ",qq,dates),first=max(0,first+21))

def book(data,r):
    sc=data["scores"][:,r];sd=data["sides"][:,r]
    N,D,S=sc.shape
    best=np.full((2,D,S,K),-np.inf,np.float32);which=np.full(best.shape,-1,np.int16)
    for ix,direction in enumerate((1,-1)):
        work=np.where(sd==direction,sc,-np.inf)
        for i in range(K):
            w=np.argmax(work,axis=0);v=np.take_along_axis(work,w[None,:,:],axis=0)[0]
            best[ix,:,:,i]=v;which[ix,:,:,i]=np.where(np.isfinite(v),w,-1)
            np.put_along_axis(work,w[None,:,:],-np.inf,axis=0)
        del work
    return best,which

@njit(cache=True)
def schedule(best,which,entry,exitpx,exitmin,hit,lengths,slots,p,maxpos,cap,begin,end):
    # Eventi ordinati per ingresso, derivati dai segnali; nessuna selezione sul P&L.
    # d, titolo, dir, ingresso minuto, uscita minuto, prezzo ingresso, prezzo uscita, stop
    events=np.zeros(((end-begin)*cap,8),np.float64)
    n=0;unfilled=0
    for d in range(begin,end):
        today=0
        active_sym=np.full(2,-1,np.int16);active_side=np.zeros(2,np.int8);active_ex=np.zeros(2,np.int16)
        for j in range(len(slots)):
            if today>=cap:break
            ent=int(slots[j])+1
            if int(lengths[d])-ent<60:continue
            for k in range(maxpos):
                if active_sym[k]>=0 and active_ex[k]<=ent:active_sym[k]=-1;active_side[k]=0
            attempted=np.zeros((2,which.shape[3]),np.uint8)
            while today<cap:
                place=-1
                for k in range(maxpos):
                    if active_sym[k]<0:place=k;break
                if place<0:break
                chosen=-1;ix0=-1;r0=-1;value=-np.inf
                for ix in range(2):
                    s=1 if ix==0 else -1
                    # Due simultanee: al massimo una per verso.
                    if maxpos==2 and (active_side[0]==s or active_side[1]==s):continue
                    for r in range(which.shape[3]):
                        j0=int(which[ix,d,j,r])
                        if j0<0 or attempted[ix,r]:continue
                        if active_sym[0]==j0 or active_sym[1]==j0:continue
                        v=best[ix,d,j,r]
                        if v>value:chosen=j0;ix0=ix;r0=r;value=v
                if chosen<0:break
                attempted[ix0,r0]=1
                price=entry[chosen,d,j]
                if not np.isfinite(price) or price<=0:
                    unfilled+=1;continue # mancato fill osservato al minuto di ingresso
                ex=int(exitmin[chosen,ix0,p,d,j])
                if ex<=ent:unfilled+=1;continue
                s=1 if ix0==0 else -1
                events[n,0]=d;events[n,1]=chosen;events[n,2]=s;events[n,3]=ent;events[n,4]=ex
                events[n,5]=price;events[n,6]=exitpx[chosen,ix0,p,d,j];events[n,7]=hit[chosen,ix0,p,d,j]
                n+=1;today+=1;active_sym[place]=chosen;active_side[place]=s;active_ex[place]=ex
    return events[:n],unfilled

@njit(cache=True)
def replay(ev,lengths,closes,begin,end,stop,budget,maxpos,bp,stress,details):
    rate=bp/10000.;fee=FEE if bp>0 else 0.;borrow=SHORT_BPS/10000. if bp>0 else 0.
    cash=peak=peak_trade=peak_intr=CAPITAL;reserve=0.;dd=ddt=ddi=0.
    trades=wins=longs=shorts=active_days=stopped=skipped=over=duration=concurrent=0
    worst=worst_pct=win_sum=loss_sum=costs=gross_eur=longp=shortp=exposure=0.
    daily=np.zeros((end-begin if details else 0,12),np.float64)
    attr=np.zeros((closes.shape[0] if details else 0,6),np.float64)
    i=0
    for d in range(begin,end):
        qty=np.zeros(2,np.float64);locked=np.zeros(2,np.float64);events_idx=np.full(2,-1,np.int32)
        targets=np.zeros(2,np.float64);entry_cash=np.zeros(2,np.float64);last_price=np.zeros(2,np.float64)
        daytr=daywin=daylong=dayshort=daydur=0;dayworst=0.;dayp=0.;dayg=0.;daycost=0.;cursor=0
        while True:
            nxt=391
            if i<len(ev) and int(ev[i,0])==d:nxt=int(ev[i,3])
            for k in range(maxpos):
                if events_idx[k]>=0:nxt=min(nxt,int(ev[events_idx[k],4]))
            if nxt==391:break
            if details:
                # Mark-to-market ai close già trascorsi, includendo costo ipotetico
                # di chiusura. Non si usa per generare o selezionare un segnale.
                if events_idx[0]>=0 or events_idx[1]>=0:
                    for m in range(cursor,nxt):
                        val=cash+reserve
                        for k in range(maxpos):
                            j=events_idx[k]
                            if j<0:continue
                            sym=int(ev[j,1]);s=ev[j,2];p=ev[j,5];x=closes[sym,d,m]
                            if np.isfinite(x):last_price[k]=x
                            else:x=last_price[k]
                            val+=qty[k]*(s*(x-p)-rate*(p+x)-(borrow*p if s<0 else 0.))/FX-2*fee
                        peak_intr=max(peak_intr,val);ddi=max(ddi,1-val/peak_intr)
            cursor=nxt
            # Esce prima di un nuovo ingresso allo stesso minuto.
            for k in range(maxpos):
                j=events_idx[k]
                if j<0 or int(ev[j,4])!=nxt:continue
                sym=int(ev[j,1]);s=ev[j,2];p=ev[j,5];x=ev[j,6];h=ev[j,7]>0
                if not np.isfinite(x):x=0. if s>0 else 2*p # stress, inammissibile
                if stress and h:
                    threshold=p*(1-s*stop)
                    x=min(x,threshold) if s>0 else max(x,threshold)
                g=qty[k]*s*(x-p)/FX
                c=qty[k]*(rate*(p+x)+(borrow*p if s<0 else 0.))/FX+2*fee
                profit=g-c;cash+=profit;gross_eur+=g;costs+=c
                dayp+=profit;dayg+=g;daycost+=c;trades+=1;daytr+=1;duration+=int(ev[j,4]-ev[j,3]);daydur+=int(ev[j,4]-ev[j,3])
                if s>0:longs+=1;daylong+=1;longp+=profit
                else:shorts+=1;dayshort+=1;shortp+=profit
                stopped+=int(h)
                if profit>0:wins+=1;daywin+=1;win_sum+=profit
                else:
                    loss_sum-=profit;worst=max(worst,-profit);dayworst=max(dayworst,-profit)
                    worst_pct=max(worst_pct,-100*profit/max(entry_cash[k],1.e-9))
                    if stop>0 and -profit>targets[k]+1.e-6:over+=1
                if details:
                    attr[sym,0]+=1;attr[sym,1]+=int(profit>0);attr[sym,2]+=profit;attr[sym,3]+=c
                    attr[sym,4]+=int(s>0);attr[sym,5]+=int(s<0)
                events_idx[k]=-1;qty[k]=0.;locked[k]=0.
                total=cash+reserve;peak_trade=max(peak_trade,total);ddt=max(ddt,1-total/peak_trade)
                if details and events_idx[0]<0 and events_idx[1]<0:
                    peak_intr=max(peak_intr,total);ddi=max(ddi,1-total/peak_intr)
            while i<len(ev) and int(ev[i,0])==d and int(ev[i,3])==nxt:
                j=i;i+=1
                p=ev[j,5];s=ev[j,2];free=max(0.,cash-locked[0]-locked[1])
                allocation=min(free,max(0.,cash/maxpos))
                shares=math.floor(max(0.,allocation-fee)*FX/(p*(1+rate)))
                target=max(0.,cash*budget/maxpos)
                if stop>0:
                    # Include i costi all'uscita teorica dello stop, con prezzo
                    # p*(1-stop) long e p*(1+stop) short.
                    cost_stop=p*(stop+rate*(2-s*stop)+(borrow if s<0 else 0.))/FX
                    shares=min(shares,math.floor(max(0.,target-2*fee)/cost_stop))
                if shares<1:skipped+=1;continue
                place=-1
                for k in range(maxpos):
                    if events_idx[k]<0:place=k;break
                if place<0:skipped+=1;continue
                qty[place]=shares;events_idx[place]=j;locked[place]=shares*p*(1+rate)/FX+fee
                targets[place]=target;entry_cash[place]=cash;last_price[place]=p
                exposure+=shares*p/(FX*max(cash,1.e-9))
                concurrent=max(concurrent,int(events_idx[0]>=0)+int(events_idx[1]>=0))
        if daytr:active_days+=1
        total=cash+reserve;transfer=max(0.,total-peak)*RESERVE
        reserve+=transfer;cash-=transfer;peak=max(peak,total);dd=max(dd,1-total/peak)
        if details:
            daily[d-begin,0]=total;daily[d-begin,1]=cash;daily[d-begin,2]=reserve
            daily[d-begin,3]=daytr;daily[d-begin,4]=daywin;daily[d-begin,5]=daylong;daily[d-begin,6]=dayshort
            daily[d-begin,7]=daydur;daily[d-begin,8]=dayworst;daily[d-begin,9]=dayp;daily[d-begin,10]=dayg;daily[d-begin,11]=daycost
    total=cash+reserve
    ann=100*((max(total,0)/CAPITAL)**(220./max(1,end-begin))-1)
    vals=np.array([total,cash,reserve,ann,100*dd,100*ddt,100*ddi,trades,wins,longs,shorts,active_days,stopped,
         worst,worst_pct,over,skipped,costs,gross_eur,longp,shortp,duration/max(1,trades),
         win_sum/loss_sum if loss_sum>0 else -1.,concurrent,100*exposure/max(1,trades)],np.float64)
    return vals,daily,attr

def cid(c):
    return 1+(((c["regola"]*len(HOLDS)+c["hold"])*len(PROFILES)+c["profilo"])*len(PORTS)+c["port"])

def describe(c):
    h,p,t=RULES[c["regola"]];hold=HOLDS[c["hold"]];s,b=PROFILES[c["profilo"]];pos,cap=PORTS[c["port"]]
    return (f"forza relativa {'apertura' if h==0 else str(h)+' min'}, "
        f"persistenza {p} sedute, soglia {t*100:g}%, uscita {'chiusura' if hold==0 else str(hold)+' min'}, "
        f"stop {STOPS[s]*100:g}%, rischio {b*100:g}%, {pos} simultanee/{cap} al giorno")

def schedule_c(data,bk,c,begin,end):
    s,_=PROFILES[c["profilo"]];pos,cap=PORTS[c["port"]]
    ix=c["hold"]*len(STOPS)+s
    return schedule(bk[0],bk[1],data["entry"],data["exitpx"],data["exitmin"],data["hit"],data["lengths"],
        SLOTS,ix,pos,cap,begin,end)

def period_rows(dates,daily,digits):
    rows=[];prev=CAPITAL
    for key in sorted(set(str(d)[:digits] for d in dates)):
        a=daily[np.array([str(d).startswith(key) for d in dates])]
        n=int(a[:,3].sum());end=float(a[-1,0])
        gross=float(a[:,10].sum());cost=float(a[:,11].sum());net=float(a[:,9].sum())
        if abs(gross-cost-net)>1e-5 or abs(end-prev-net)>1e-5:raise ValueError("Riconciliazione P&L non riuscita.")
        rows.append(dict(periodo=key,sedute=len(a),operazioni=n,vinte=int(a[:,4].sum()),long=int(a[:,5].sum()),short=int(a[:,6].sum()),
            durata_media_min=round(float(a[:,7].sum())/max(1,n),2),perdita_massima_eur=round(float(a[:,8].max()),2),
            capitale_inizio=round(prev,2),patrimonio=round(end,2),operativo=round(float(a[-1,1]),2),riserva=round(float(a[-1,2]),2),
            utile_lordo_eur=round(gross,2),costi_eur=round(cost,2),utile_netto_eur=round(net,2),
            lordo_pct=round(100*gross/prev,4) if prev>0 else None,costi_pct=round(100*cost/prev,4) if prev>0 else None,
            rendimento_pct=round(100*net/prev,4) if prev>0 else None))
        prev=end
    return rows

def run_config(data,ev,c,begin,end,bp,details=False,stress=False):
    s,b=PROFILES[c["profilo"]];pos,cap=PORTS[c["port"]]
    v,day,at=replay(ev,data["lengths"],data["closes"],begin,end,float(STOPS[s]),b,pos,bp,stress,details)
    r=a0.metrics(v,details)
    if details:
        r["anno_per_anno"]=period_rows(data["dates"][begin:end],day,4)
        r["mese_per_mese"]=period_rows(data["dates"][begin:end],day,7)
        r["attribuzione_titoli"]=[dict(titolo=sym,operazioni=int(at[i,0]),vinte=int(at[i,1]),utile_netto_eur=round(float(at[i,2]),2),
            costi_eur=round(float(at[i,3]),2),utile_lordo_eur=round(float(at[i,2]+at[i,3]),2),
            long=int(at[i,4]),short=int(at[i,5])) for i,sym in enumerate(data["syms"]) if at[i,0]>0]
    return r

def pass_g(g):
    return (g["operazioni"]>=MIN_SAMPLE and g["long"]>=10 and g["short"]>=10 and g["uscite_irrisolte"]==0
        and g["lordo_medio_pct"] is not None and g["lordo_medio_pct"]>=EDGE)

def stock_diagnostics(data,begin,end,output):
    rows=[]
    for i,c in enumerate(REFS):
        r=c["regola"];p,b=PROFILES[c["profilo"]]
        for j,sym in enumerate(data["syms"]):
            first=data["quality"][j]["dal"]
            start=max(begin,int(np.searchsorted(data["dates"],first))) if first else end
            start=min(start,end);sc=data["scores"][j,r];sd=data["sides"][j,r]
            best=np.full((2,*sc.shape,1),-np.inf,np.float32);which=np.full(best.shape,-1,np.int16)
            for k,side in enumerate((1,-1)):
                mask=(sd==side)&np.isfinite(sc)
                best[k,:,:,0]=np.where(mask,sc,-np.inf);which[k,:,:,0]=np.where(mask,j,-1)
            # Un solo titolo, un trade massimo al giorno per confronto omogeneo.
            cfg=dict(c,port=0)
            ev,u=schedule_c(data,(best,which),cfg,start,end)
            g=a0.gross(ev,end-start,u,float(STOPS[p]))
            v=run_config(data,ev,cfg,start,end,5)
            rows.append(dict(titolo=sym,confronto=i+1,regola=describe(cfg),sedute=end-start,
                copertura_pct=data["quality"][j]["copertura_pct"],operazioni=g["operazioni"],long=g["long"],short=g["short"],
                lordo_medio_pct=g["lordo_medio_pct"],uscite_irrisolte=g["uscite_irrisolte"],
                annuo_220_pct=v["annuo_220_pct"] if start<end else None,patrimonio=v["patrimonio"],vinte=v["vinte"],
                costi_eur=v["costi_eur"],utile_lordo_eur=v["utile_lordo_eur"],perdita_massima_eur=v["perdita_massima_eur"]))
    write_csv(output,rows)
    return len(rows)

def train():
    data=load(TRAIN,False);dates=data["dates"]
    start=data["first"];cut=int(np.searchsorted(dates,CUT));end=len(dates)
    if not start<cut<end:raise ValueError("QQQ insufficiente per i due periodi di ricerca.")
    rows=[];eligible=[];refs={cid(x) for x in REFS};cost_runs=0
    print("DIAGNOSTICA TITOLO PER TITOLO",flush=True)
    diagnostics=stock_diagnostics(data,start,end,OUT/"azioni_ricerca.csv")
    print("RICERCA SUL PORTAFOGLIO",flush=True)
    for r in range(len(RULES)):
        bk=book(data,r)
        for h in range(len(HOLDS)):
            for s in range(len(STOPS)):
                indices=[i for i,(p,b) in enumerate(PROFILES) if p==s]
                for port in range(len(PORTS)):
                    cfg=dict(regola=r,hold=h,profilo=indices[0],port=port)
                    a,ua=schedule_c(data,bk,cfg,start,cut);z,uz=schedule_c(data,bk,cfg,cut,end)
                    st=float(STOPS[s]);ga=a0.gross(a,cut-start,ua,st);gz=a0.gross(z,end-cut,uz,st)
                    gsa=a0.gross(a,cut-start,ua,st,True);gsz=a0.gross(z,end-cut,uz,st,True)
                    good=all(pass_g(g) for g in (ga,gz,gsa,gsz))
                    for i in indices:
                        c=dict(cfg,profilo=i);ident=cid(c)
                        row=dict(id=ident,configurazione=c,descrizione=describe(c),sviluppo_lordo=ga,calibrazione_lordo=gz,
                            sviluppo_lordo_stress=gsa,calibrazione_lordo_stress=gsz,passa_lordo=good,confronto_fisso=ident in refs)
                        if good or ident in refs:
                            na={f"{k}bp":run_config(data,a,c,start,cut,k) for k in COSTS}
                            nz={f"{k}bp":run_config(data,z,c,cut,end,k) for k in COSTS}
                            sa=run_config(data,a,c,start,cut,5,stress=True);sz=run_config(data,z,c,cut,end,5,stress=True);cost_runs+=10
                            central=[na["5bp"],nz["5bp"],sa,sz]
                            row.update(sviluppo=na,calibrazione=nz,sviluppo_stress=sa,calibrazione_stress=sz,
                                positivo=all(v["annuo_220_pct"]>0 for v in central),
                                robusto_10bp=all(v["annuo_220_pct"]>0 for v in (na["10bp"],nz["10bp"])),
                                rendimento_min=min(v["annuo_220_pct"] for v in central),
                                ranking=min(v["annuo_220_pct"]-.5*v["drawdown_trade_pct"] for v in central))
                            if good and row["positivo"]:eligible.append(row)
                        rows.append(row)
        print(f"Regola {r+1}/{len(RULES)} | {len(rows)} configurazioni | {len(eligible)} positive",flush=True)
        del bk
    # Tutta la selezione usa soltanto dati <=2018.
    risk=[x for x in eligible if PROFILES[x["configurazione"]["profilo"]][0]>0]
    no=[x for x in eligible if PROFILES[x["configurazione"]["profilo"]][0]==0]
    best_risk=max(risk,key=lambda x:(x["robusto_10bp"],x["ranking"])) if risk else None
    best_return=max(eligible,key=lambda x:x["rendimento_min"]) if eligible else None
    best_no=max(no,key=lambda x:(x["robusto_10bp"],x["ranking"])) if no else None
    selected=[]
    for x in (best_risk,best_return,best_no,*[r for r in rows if r["confronto_fisso"]]):
        if x and not any(y["id"]==x["id"] for y in selected):selected.append(x)
    print("CONGELATE PRIMA DI APRIRE IL 2019–2023:",[(x["id"],x["descrizione"]) for x in selected],flush=True)
    rows.sort(key=lambda x:x["id"])
    jsave(OUT/"tutte_strategie.json",rows)
    write_csv(OUT/"strategie_lordo.csv",[dict(id=x["id"],regola=x["descrizione"],supera_lordo=x["passa_lordo"],
        lordo_sviluppo_pct=x["sviluppo_lordo"]["lordo_medio_pct"],lordo_calibrazione_pct=x["calibrazione_lordo"]["lordo_medio_pct"],
        netto_sviluppo_5bp=x.get("sviluppo",{}).get("5bp",{}).get("annuo_220_pct"),
        netto_calibrazione_5bp=x.get("calibrazione",{}).get("5bp",{}).get("annuo_220_pct")) for x in rows])
    write_csv(OUT/"copertura_ricerca.csv",data["quality"])
    return dict(periodi=dict(sviluppo=[str(dates[start]),str(dates[cut-1])],calibrazione=[str(dates[cut]),str(dates[-1])],
             verifica=list(TEST)),configurazioni=len(rows),passano_lordo=sum(x["passa_lordo"] for x in rows),
             positive_5bp_stress=len(eligible),backtest_costi_ricerca=cost_runs,
             diagnostiche_titoli_ricerca=diagnostics,panieri=data["syms"],copertura_ricerca=data["quality"],
             copertura_QQQ_ricerca=data["qqq"],selezionate=selected)

def verify(state):
    data=load(("2018-10-01",TEST[1]),True,state["panieri"])
    dates=data["dates"];begin=int(np.searchsorted(dates,TEST[0]));end=len(dates)
    results=[];n_trials=0;annual=[];monthly=[]
    for row in state["selezionate"]:
        c=row["configurazione"];bk=book(data,c["regola"]);p,b=PROFILES[c["profilo"]];st=float(STOPS[p])
        ev,u=schedule_c(data,bk,c,begin,end);g=a0.gross(ev,end-begin,u,st);gs=a0.gross(ev,end-begin,u,st,True)
        res=dict(**row,verifica_lordo=g,verifica_lordo_stress=gs,supera_lordo_verifica=pass_g(g) and pass_g(gs))
        print(f"VERIFICA {row['id']} | {row['descrizione']} | lordo {q.format_g(g)} | {g['operazioni']} trade",flush=True)
        if res["supera_lordo_verifica"] or row["confronto_fisso"]:
            vals={f"{k}bp":run_config(data,ev,c,begin,end,k,True) for k in COSTS}
            stress=run_config(data,ev,c,begin,end,5,True,True)
            v=vals["5bp"];n_trials+=5
            res.update(verifica_netto=vals,verifica_stress_5bp=stress)
            ok=bool(row["passa_lordo"] and row.get("positivo",False) and res["supera_lordo_verifica"] and
                v["annuo_220_pct"]>0 and stress["annuo_220_pct"]>0)
            res["positivo_verifica"]=ok;res["obiettivo_25_superato"]=bool(ok and v["annuo_220_pct"]>=25)
            for key,n in vals.items():
                print(f"  {key}: {n['annuo_220_pct']:+.2f}% annuo, EUR {n['patrimonio']:.2f}, DD intraday {n['drawdown_intraday_close_pct']:.2f}%, {n['vinte']}/{n['operazioni']} vinte",flush=True)
                for x in n["anno_per_anno"]:annual.append(dict(id=row["id"],costo=key,**x))
                for x in n["mese_per_mese"]:monthly.append(dict(id=row["id"],costo=key,**x))
            print(f"  5bp: lordo EUR {v['utile_lordo_eur']:.2f}, costi EUR {v['costi_eur']:.2f}, netto EUR {v['patrimonio']-CAPITAL:.2f}; stress {stress['annuo_220_pct']:+.2f}%",flush=True)
        else:
            res["positivo_verifica"]=False;res["obiettivo_25_superato"]=False
            res["scarto"]="Lordo sotto soglia oppure qualita/numerosita insufficiente."
            print("  SCARTATA prima dei costi.",flush=True)
        results.append(res);del bk
    write_csv(OUT/"annuali.csv",annual);write_csv(OUT/"mensili.csv",monthly)
    diagnostics=stock_diagnostics(data,begin,end,OUT/"azioni_2019_2023.csv")
    write_csv(OUT/"copertura_verifica.csv",data["quality"])
    return dict(risultati=results,copertura_verifica=data["quality"],copertura_QQQ_verifica=data["qqq"],sedute_verifica=end-begin,
        diagnostiche_titoli_verifica=diagnostics,backtest_costi_verifica=n_trials)

def eur(n):
    return f"{n:,.2f}".replace(",","_").replace(".",",").replace("_",".")+" €"

def grafico(rows,title):
    # Barre distinte su una scala comune: blu = P&L lordo (positivo o negativo),
    # arancio = costi (sempre negativi). Il netto e il patrimonio sono numeri.
    scale=max([1.]+[max(abs(x["utile_lordo_eur"]),x["costi_eur"]) for x in rows])
    def bar(value,cl):
        width=48*abs(value)/scale;left=50 if value>=0 else 50-width
        return f'<span class="bar {cl}" style="left:{left:.4f}%;width:{width:.4f}%"></span>'
    s=[f'<h3>{html.escape(title)}</h3><div class="scroll"><table><thead><tr><th>Periodo</th><th>Lordo / costi</th><th>Lordo</th><th>Costi</th><th>Netto</th><th>Patrimonio</th></tr></thead><tbody>']
    for x in rows:
        g=x["utile_lordo_eur"];c=x["costi_eur"];n=x["utile_netto_eur"]
        s.append(f'<tr><td>{x["periodo"]}</td><td class="plotcell"><div class="plot">{bar(g,"lordo")}{bar(-c,"costi")}</div></td><td>{eur(g)}</td><td class="cost">{eur(-c)}</td><td class="{"pos" if n>=0 else "neg"}">{eur(n)}</td><td><strong>{eur(x["patrimonio"])}</strong></td></tr>')
    s.append('</tbody></table></div>')
    return ''.join(s)

def report_html(report):
    s=['<!DOCTYPE html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Forza relativa Nasdaq</title>',
       '<style>body{font:15px system-ui,sans-serif;background:#181b20;color:#e8ebef;margin:0;padding:24px;max-width:1100px;margin:auto} h1{font-size:28px}h2{font-size:22px;margin-top:40px}h3{margin-top:24px}p{color:#bfc7d2} .scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;min-width:690px}th,td{text-align:right;border-bottom:1px solid #333b46;padding:9px 5px;white-space:nowrap}th:first-child,td:first-child{text-align:left}.plotcell{width:35%;min-width:160px}.plot{height:30px;position:relative;background:linear-gradient(90deg,transparent 49.8%,#89939f 49.8%,#89939f 50.2%,transparent 50.2%)}.bar{position:absolute;height:10px;border-radius:2px}.lordo{background:#5097e4;top:3px}.costi{background:#e8a34c;top:17px}.cost{color:#e8a34c}.pos{color:#62ce91}.neg{color:#f18a86}details{margin-top:8px}summary{cursor:pointer;color:#aecaf4}.legend{display:flex;gap:18px;flex-wrap:wrap}</style>',
       '<h1>Forza relativa rispetto a QQQ</h1>',
       '<p>2019–2023 · € 10.000 iniziali · Riserva 33% · Costi 0,05% per lato + commissioni e prestito short ipotetici. Nessun ETF negoziato.</p>',
       '<p class="legend"><span style="color:#5097e4">■ Utile/perdita lorda</span><span style="color:#e8a34c">■ Costi di negoziazione</span></p>',
       '<p>Netto = lordo meno costi. Tutti gli importi sono ricavati dalle stesse operazioni e dallo stesso scenario di costo; non si sottraggono due simulazioni con capitali diversi.</p>',
       '<p>'+html.escape(report["conclusione"])+'</p>']
    for r in report["risultati"]:
        if "verifica_netto" not in r:continue
        n=r["verifica_netto"]["5bp"]
        s.append(f'<h2>Strategia {r["id"]}</h2><p>{html.escape(r["descrizione"])}</p>')
        s.append(f'<p>Patrimonio <strong>{eur(n["patrimonio"])}</strong> · Operativo {eur(n["operativo"])} · Riserva {eur(n["riserva"])} · Annualizzato 220 sedute {n["annuo_220_pct"]:+.2f}% · DD intraday {n["drawdown_intraday_close_pct"]:.2f}%</p>')
        s.append(grafico(n["anno_per_anno"],"Anno per anno"))
        for year in range(2019,2024):
            s.append(f'<details><summary>Mensili {year}</summary>'+grafico([x for x in n["mese_per_mese"] if x["periodo"].startswith(str(year))],f"Mensili {year}")+'</details>')
    s.append('<p>Backtest storico, non rendimento garantito. Paniere dei membri attuali, quindi survivorship bias. Le azioni e gli ETF hanno esposizioni differenti; disponibilità short e costi effettivi non verificati.</p></html>')
    (OUT/"grafici.html").write_text(''.join(s),encoding="utf-8")

def main():
    if not HAS_NUMBA:raise SystemExit("Attiva la .venv del progetto con numba installato.")
    if not ARCHIVE.is_file():raise SystemExit(f"Archivio mancante: {ARCHIVE}")
    OUT.mkdir(parents=True,exist_ok=True)
    stamp=archive_stamp(ARCHIVE);frozen=OUT/"congelate.json"
    if (OUT/"esito_finale.json").is_file():print("Risultato gia' presente:",OUT/"esito_finale.json");return
    if frozen.is_file():
        state=json.loads(frozen.read_text())
        if state["versione"]!=code_hash() or state["archivio"]!=stamp:raise SystemExit("Archivio o codice cambiati dopo la ricerca.")
    else:
        state=train();state.update(versione=code_hash(),archivio=stamp)
        if stamp!=archive_stamp(ARCHIVE):raise ValueError("Archivio cambiato.")
        jsave(frozen,state)
    val=verify(state)
    if stamp!=archive_stamp(ARCHIVE):raise ValueError("Archivio cambiato.")
    report=dict(**state,**val,criteri=dict(capitale=CAPITAL,riserva_pct=33,leva=False,strumenti="Tutte le azioni; QQQ solo confronto.",
        segnale="Differenza rendimento titolo-QQQ dall'apertura/30/60 min; soglia 0.3/0.6 punti percentuali; confronto con media assoluta relativa delle 20 sedute precedenti, conferma direzione dal prezzo e VWAP; eventuale persistenza relativa nelle ultime 5/20 sedute. Selezione per forza normalizzata, non in base al risultato futuro.",
        entrata="Open minuto successivo, ogni 30 minuti dal 10:00 NY. Uscita dopo 60/120 min o chiusura, oppure stop dal primo minuto, prossimo open.",
        rischio="Budget stop teorico 0.75/1/1.5/2%, costi inclusi; nessun limite garantito. Una o due operazioni al giorno, al massimo due simultanee (una per lato); esposizione senza leva aggiuntiva.",
        riserva="33% incremento massimo storico patrimonio a fine seduta, non reinvestito.",costi_per_lato_bp=list(COSTS),commissione_eur=FEE,short_extra_bp=SHORT_BPS,
        screening="Lordo >=0.10% standard e stress, >=30 trade, >=10 per verso, zero uscite irrisolte in ciascun periodo; confronti fissi anche se falliscono.",
        limiti="Prezzi con split corretti, costi e FX ipotetici, nessuna garanzia prestito azioni o fill; imposte escluse. Membri attuali: survivorship bias. Fine seduta senza prezzo: invalido, stress prudenziale. 2019–2023 gia' consultato in studi precedenti, non nuovo holdout indipendente. Nessun dato dal 2024.",
        grafici="Lordo e costi misurati sullo stesso percorso patrimoniale, stesso scenario costo. Quote mensili/annuali in EUR; lordo meno costi = netto."),
        conclusione="Almeno una configurazione congelata supera 25% annualizzato a 5bp prima delle imposte." if any(r["obiettivo_25_superato"] for r in val["risultati"]) else "Nessuna configurazione congelata ha dimostrato il 25% annualizzato a 5bp nel confronto 2019–2023.")
    report_html(report);jsave(OUT/"esito_finale.json",report)
    print(report["conclusione"],flush=True);print("RISULTATO:",OUT/"esito_finale.json")
    print("GRAFICI:",OUT/"grafici.html")
if __name__=="__main__":main()
