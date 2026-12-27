#!/usr/bin/env python3
"""Nasdaq azioni: bande, filtro trend e stop dal primo minuto, long/short.
Solo ZIP 2004–2023, ricerca <=2018 e confronto 2019–2023. Nessun broker.
"""
import os
for k in ("OMP_NUM_THREADS","OPENBLAS_NUM_THREADS","MKL_NUM_THREADS","NUMBA_NUM_THREADS"):
    os.environ.setdefault(k,"4")
import hashlib, json, math, zipfile
from pathlib import Path
import numpy as np
import motore_qqq as q
from motore_2004_2023 import (ARCHIVE, CAPITAL, RESERVE, FX, FEE, SHORT_BPS, ETF,
    TRAIN, TEST, calendar, metadata, list_symbols, read_symbol, split_factors,
    archive_stamp, jsave, write_csv, HAS_NUMBA, njit)

OUT=Path.home()/"risultati-nasdaq-chatgpt-azioni"
CUT="2015-01-01"
BANDS=tuple((n,k) for n in (14,28) for k in (1.,1.25,1.5))
FILTERS=("nessuno","short_titolo","short_QQQ","short_entrambi")
STOPS=np.array([0.,.005,.01,.015,.02,.03,.04],np.float64)
PROFILES=((0,0.),(1,.01),(2,.01),(2,.015),(3,.01),(3,.015),
          (4,.015),(4,.02),(5,.015),(5,.02),(6,.015))
PORTS=((1,1),(1,2),(2,2)) # (posizioni simultanee, max operazioni giornaliere)
SLOTS=np.array([m for m in q.SLOTS if m<=329],np.int16)
K=3;COSTS=(0,2,5,10);EDGE=.10;MIN_SAMPLE=30
# tre comparazioni fissate: stessa famiglia delle strategie ETF, applicata al titolo;
# il filtro dello short usa QQQ, come nella 95+21. Un trade al giorno.
REFS=(dict(banda=5,filtro=2,profilo=0,port=0),
      dict(banda=5,filtro=2,profilo=6,port=0),
      dict(banda=5,filtro=2,profilo=7,port=0))

def code_hash():
    return hashlib.sha256(Path(__file__).read_bytes()+q.code_hash().encode()).hexdigest()

def mom20(f,lengths):
    c=f["c"][np.arange(len(lengths)),lengths-1]
    result=np.full(len(c),np.nan)
    with np.errstate(divide="ignore",invalid="ignore"):
        result[21:]=c[20:-1]/c[:-21]-1
    return result

def stock_signals(a,f,lengths):
    # Banda in punti corretti per gli split. Ranking adimensionale rispetto
    # alla distanza storica, non in funzione di prezzi o rendimenti futuri.
    raw=a[:,:,3].astype(np.float64);vol=a[:,:,4].astype(np.float64)
    good=np.isfinite(raw)&np.isfinite(vol)&(raw>0)&(vol>0)
    dollar=np.cumsum(np.where(good,raw*vol,0.),axis=1)
    count=np.cumsum(good,axis=1)
    dollar=np.c_[np.zeros(len(a)),dollar];count=np.c_[np.zeros(len(a)),count]
    liquid=(dollar[:,SLOTS+1]-dollar[:,SLOTS-29]>=30*100_000)&(count[:,SLOTS+1]-count[:,SLOTS-29]>=29)&(raw[:,SLOTS]>=5.)
    liquid &= lengths[:,None]-(SLOTS[None,:]+1)>=60
    c=f["c"][:,SLOTS];vw=f["vw"][:,SLOTS]
    top=np.maximum(f["op"],f["prev"])[:,None]
    bottom=np.minimum(f["op"],f["prev"])[:,None]
    scores=np.full((len(BANDS),len(a),len(SLOTS)),-np.inf,np.float32)
    sides=np.zeros(scores.shape,np.int8)
    with np.errstate(divide="ignore",invalid="ignore"):
        for b,(n,mult) in enumerate(BANDS):
            width=f["means"][n][:,SLOTS]
            lg=(c>top+mult*width)&(c>vw);sh=(c<bottom-mult*width)&(c<vw)
            valid=liquid&np.isfinite(width)&(width>0)
            side=np.where(valid&lg,1,np.where(valid&sh,-1,0))
            value=np.where(side>0,(c-top)/width,(bottom-c)/width)
            scores[b]=np.where((side!=0)&np.isfinite(value),value,-np.inf)
            sides[b]=side
    return scores,sides

@njit(cache=True)
def fill_stock(a,lengths,dirs,slots,stops):
    D=len(lengths);S=len(slots);P=len(stops)
    entry=np.full((D,S),np.nan,np.float32)
    px=np.full((P,D,S),np.nan,np.float32)
    ex=np.full((P,D,S),-1,np.int16)
    hit=np.zeros((P,D,S),np.uint8)
    for d in range(D):
        n=int(lengths[d])
        for j in range(S):
            s=int(dirs[d,j]);ent=int(slots[j])+1
            if s==0 or n-ent<60:continue
            p=np.float64(a[d,ent,0])
            if not np.isfinite(p) or p<=0:continue
            entry[d,j]=p
            plans=np.full(P,n,np.int16);k=1
            # Tutti gli stop in ordine crescente, una sola scansione dei minuti.
            for m in range(ent,n):
                z=np.float64(a[d,m,2] if s>0 else a[d,m,1])
                if not np.isfinite(z):continue
                adverse=s*(p-z)/p
                while k<P and adverse>=stops[k]:
                    plans[k]=m+1;hit[k,d,j]=1;k+=1
                if k==P:break
            for k in range(P):
                end=int(plans[k])
                while end<n and not np.isfinite(a[d,end,0]):end+=1
                z=a[d,end,0] if end<n else a[d,n-1,3]
                if np.isfinite(z) and z>0: px[k,d,j]=z
                ex[k,d,j]=end
    return entry,px,ex,hit

def coverage_row(sym,q0,dates):
    return dict(titolo=sym,sedute=q0["sessions"],copertura_pct=round(100*q0["valid"]/max(1,q0["expected"]),3),
         dal=str(dates[q0["first"]]) if q0["first"]>=0 else None,al=str(dates[q0["last"]]) if q0["last"]>=0 else None,
         barre_valide=q0["valid"],barre_attese=q0["expected"],duplicati=q0["duplicate"],non_valide=q0["invalid"])

def load(period,keep_close,syms_frozen=None):
    if period[1]>"2023-12-31":raise ValueError("Periodo vietato.")
    dates,opens,lengths=calendar(*period);D=len(dates);S=len(SLOTS)
    with zipfile.ZipFile(ARCHIVE) as z:
        records=metadata(z,period[1]);members=list_symbols(z)
        syms=sorted(set(members)-ETF)
        if syms_frozen is not None and syms!=syms_frozen:raise ValueError("Paniere cambiato.")
        if not syms:raise ValueError("Nessuna azione.")
        if "QQQ" not in members:raise ValueError("Manca QQQ come indicatore, non strumento negoziato.")
        a,qq=read_symbol(z,members["QQQ"],opens,lengths)
        market_mom=mom20(q.features(a,lengths,split_factors("QQQ",dates,records)),lengths)
        del a
        N=len(syms);P=len(STOPS)
        scores=np.full((N,len(BANDS),D,S),-np.inf,np.float32);sides=np.zeros(scores.shape,np.int8)
        local=np.full((N,D),np.nan,np.float32)
        entry=np.full((N,D,S),np.nan,np.float32)
        exitpx=np.full((N,P,D,S),np.nan,np.float32)
        exitmin=np.full((N,P,D,S),-1,np.int16)
        hit=np.zeros((N,P,D,S),np.uint8)
        closes=np.full((N,D,390),np.nan,np.float32) if keep_close else np.empty((1,1,1),np.float32)
        quality=[]
        print(f"Azioni nell'archivio: {N}; QQQ solo contesto. Periodo {period[0]}–{period[1]}",flush=True)
        for j,sym in enumerate(syms):
            a,cov=read_symbol(z,members[sym],opens,lengths);quality.append(coverage_row(sym,cov,dates))
            if cov["valid"]:
                f=q.features(a,lengths,split_factors(sym,dates,records))
                local[j]=mom20(f,lengths)
                scores[j],sides[j]=stock_signals(a,f,lengths)
                # Il verso di una rottura non cambia al variare della larghezza della banda.
                dr=np.sign(sides[j].sum(axis=0)).astype(np.int8)
                entry[j],exitpx[j],exitmin[j],hit[j]=fill_stock(a,lengths,dr,SLOTS,STOPS)
                if keep_close:closes[j]=a[:,:,3]
                del f
            del a
            print(f"{j+1:3}/{N} {sym:8} {cov['sessions']:5} sedute | {quality[-1]['copertura_pct']:6.2f}% barre",flush=True)
    return dict(dates=dates,lengths=lengths,syms=syms,scores=scores,sides=sides,local=local,market=market_mom,
                entry=entry,exitpx=exitpx,exitmin=exitmin,hit=hit,closes=closes,quality=quality,
                qqq=coverage_row("QQQ",qq,dates))

def allowed_short(data,f):
    local=np.isfinite(data["local"])&(data["local"]<=.02)
    market=np.isfinite(data["market"])&(data["market"]<=.02)
    if f==0:return np.ones(local.shape,bool)
    if f==1:return local
    if f==2:return np.broadcast_to(market[None,:],local.shape)
    return local&market[None,:]

def book(data,b,f):
    sc=data["scores"][:,b];sd=data["sides"][:,b]
    N,D,S=sc.shape
    best=np.full((2,D,S,K),-np.inf,np.float32);which=np.full((2,D,S,K),-1,np.int16)
    sh=allowed_short(data,f)
    for ix,direction in enumerate((1,-1)):
        mask=sd==direction
        if direction<0:mask &= sh[:,:,None]
        work=np.where(mask,sc,-np.inf)
        for i in range(K):
            w=np.argmax(work,axis=0)
            v=np.take_along_axis(work,w[None,:,:],axis=0)[0]
            best[ix,:,:,i]=v
            which[ix,:,:,i]=np.where(np.isfinite(v),w,-1)
            np.put_along_axis(work,w[None,:,:],-np.inf,axis=0)
        del mask,work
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
                ex=int(exitmin[chosen,p,d,j])
                if ex<=ent:unfilled+=1;continue
                s=1 if ix0==0 else -1
                events[n,0]=d;events[n,1]=chosen;events[n,2]=s;events[n,3]=ent;events[n,4]=ex
                events[n,5]=price;events[n,6]=exitpx[chosen,p,d,j];events[n,7]=hit[chosen,p,d,j]
                n+=1;today+=1;active_sym[place]=chosen;active_side[place]=s;active_ex[place]=ex
    return events[:n],unfilled

def gross(ev,days,unfilled,stop=0.,stress=False):
    valid=np.isfinite(ev[:,6]);r=ev[valid];px=r[:,6].copy()
    if stress and len(r):
        target=r[:,5]*(1-r[:,2]*stop);h=r[:,7]>0
        px=np.where(h,np.where(r[:,2]>0,np.minimum(px,target),np.maximum(px,target)),px)
    rr=100*r[:,2]*(px/r[:,5]-1) if len(r) else np.array([])
    def avg(a):return round(float(np.mean(a)),6) if len(a) else None
    return dict(operazioni=len(ev),sedute=days,sedute_operate=len(np.unique(ev[:,0])),
        lordo_medio_pct=avg(rr),lordo_medio_long_pct=avg(rr[r[:,2]>0]),lordo_medio_short_pct=avg(rr[r[:,2]<0]),
        long=int(np.sum(ev[:,2]>0)),short=int(np.sum(ev[:,2]<0)),vinte_lorde=int(np.sum(rr>0)),
        stop=int(np.sum(ev[:,7]>0)),durata_media_min=avg(ev[:,4]-ev[:,3]),
        ingressi_non_eseguiti=int(unfilled),uscite_irrisolte=int((~valid).sum()))

# Metriche realizzate, poi rischio minuto per minuto solo sulle configurazioni congelate.
NAMES=("patrimonio","operativo","riserva","annuo_220_pct","drawdown_seduta_pct","drawdown_trade_pct",
       "drawdown_intraday_close_pct","operazioni","vinte","long","short","sedute_operate","stop",
       "perdita_massima_eur","perdita_massima_pct_operativo","oltre_budget","non_eseguite_capitale",
       "costi_eur","utile_lordo_eur","utile_long_eur","utile_short_eur","durata_media_min","profit_factor",
       "max_contemporanee","quota_media_pct")
@njit(cache=True)
def replay(ev,lengths,closes,begin,end,stop,budget,maxpos,bp,stress,details):
    rate=bp/10000.;fee=FEE if bp>0 else 0.;borrow=SHORT_BPS/10000. if bp>0 else 0.
    cash=peak=peak_trade=peak_intr=CAPITAL;reserve=0.;dd=ddt=ddi=0.
    trades=wins=longs=shorts=active_days=stopped=skipped=over=duration=concurrent=0
    worst=worst_pct=win_sum=loss_sum=costs=gross_eur=longp=shortp=exposure=0.
    daily=np.zeros((end-begin if details else 0,10),np.float64)
    attr=np.zeros((closes.shape[0] if details else 0,6),np.float64)
    i=0
    for d in range(begin,end):
        qty=np.zeros(2,np.float64);locked=np.zeros(2,np.float64);events_idx=np.full(2,-1,np.int32)
        targets=np.zeros(2,np.float64);entry_cash=np.zeros(2,np.float64);last_price=np.zeros(2,np.float64)
        daytr=daywin=daylong=dayshort=daydur=0;dayworst=0.;dayp=0.;cursor=0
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
                dayp+=profit;trades+=1;daytr+=1;duration+=int(ev[j,4]-ev[j,3]);daydur+=int(ev[j,4]-ev[j,3])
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
            daily[d-begin,7]=daydur;daily[d-begin,8]=dayworst;daily[d-begin,9]=dayp
    total=cash+reserve
    ann=100*((max(total,0)/CAPITAL)**(220./max(1,end-begin))-1)
    vals=np.array([total,cash,reserve,ann,100*dd,100*ddt,100*ddi,trades,wins,longs,shorts,active_days,stopped,
         worst,worst_pct,over,skipped,costs,gross_eur,longp,shortp,duration/max(1,trades),
         win_sum/loss_sum if loss_sum>0 else -1.,concurrent,100*exposure/max(1,trades)],np.float64)
    return vals,daily,attr

def metrics(v,details=False):
    d={k:round(float(x),6) for k,x in zip(NAMES,v)}
    for k in ("operazioni","vinte","long","short","sedute_operate","stop","oltre_budget","non_eseguite_capitale","max_contemporanee"):
        d[k]=int(d[k])
    d["vinte_pct"]=round(100*d["vinte"]/max(1,d["operazioni"]),4)
    if not details:d["drawdown_intraday_close_pct"]=None
    if d["profit_factor"]<0:d["profit_factor"]=None
    return d

def years(dates,daily):
    rows=[];prev=CAPITAL
    for yr in sorted(set(str(d)[:4] for d in dates)):
        a=daily[np.array([str(d).startswith(yr) for d in dates])];n=int(a[:,3].sum())
        rows.append(dict(anno=yr,sedute=len(a),operazioni=n,vinte=int(a[:,4].sum()),long=int(a[:,5].sum()),short=int(a[:,6].sum()),
            durata_media_min=round(float(a[:,7].sum())/max(1,n),2),perdita_massima_eur=round(float(a[:,8].max()),2),
            patrimonio=round(float(a[-1,0]),2),operativo=round(float(a[-1,1]),2),riserva=round(float(a[-1,2]),2),
            rendimento_pct=round(100*(a[-1,0]/prev-1),4) if prev>0 else None))
        prev=float(a[-1,0])
    return rows

def pass_g(g):
    return g["operazioni"]>=MIN_SAMPLE and g["long"]>=10 and g["short"]>=10 and g["uscite_irrisolte"]==0 and g["lordo_medio_pct"] is not None and g["lordo_medio_pct"]>=EDGE

def describe(c):
    k,m=BANDS[c["banda"]];p,b=PROFILES[c["profilo"]];pos,cap=PORTS[c["port"]]
    return f"banda {k}x{m:g}, {FILTERS[c['filtro']]}, stop {100*STOPS[p]:g}%, rischio {100*b:g}%, {pos} simultanee/{cap} al giorno"

def run_config(data,ev,c,begin,end,details=False,cost=None,stress=False):
    p,b=PROFILES[c["profilo"]];pos,cap=PORTS[c["port"]];stop=float(STOPS[p])
    v,day,at=replay(ev,data["lengths"],data["closes"],begin,end,stop,b,pos,cost,stress,details)
    r=metrics(v,details)
    if details:
        r["anno_per_anno"]=years(data["dates"][begin:end],day)
        r["attribuzione_titoli"]=[dict(titolo=sym,operazioni=int(at[i,0]),vinte=int(at[i,1]),utile_netto_eur=round(float(at[i,2]),2),
            costi_eur=round(float(at[i,3]),2),long=int(at[i,4]),short=int(at[i,5])) for i,sym in enumerate(data["syms"]) if at[i,0]>0]
    return r

def schedule_c(data,bk,c,begin,end):
    p,_=PROFILES[c["profilo"]];pos,cap=PORTS[c["port"]]
    return schedule(bk[0],bk[1],data["entry"],data["exitpx"],data["exitmin"],data["hit"],data["lengths"],SLOTS,p,pos,cap,begin,end)

def key(c):return (c["banda"],c["filtro"],c["profilo"],c["port"])
def cid(c):
    b,f,p,o=key(c)
    return 1+((b*len(FILTERS)+f)*len(PROFILES)+p)*len(PORTS)+o

def isolated_book(data,j,b,f):
    sc=data["scores"][j,b];sd=data["sides"][j,b]
    best=np.full((2,*sc.shape,1),-np.inf,np.float32);which=np.full(best.shape,-1,np.int16)
    sh=allowed_short(data,f)[j]
    for ix,s in enumerate((1,-1)):
        mask=(sd==s)&np.isfinite(sc)
        if s<0:mask &= sh[:,None]
        best[ix,:,:,0]=np.where(mask,sc,-np.inf)
        which[ix,:,:,0]=np.where(mask,j,-1)
    return best,which

def isolated(data,begin,end,output):
    # Diagnostica indipendente titolo per titolo sulle stesse tre regole fisse.
    # Non seleziona i titoli né usa questi risultati per costruire il paniere.
    rows=[]
    for j,sym in enumerate(data["syms"]):
        first=data["quality"][j]["dal"]
        start=max(begin,int(np.searchsorted(data["dates"],first))) if first else end
        start=min(start,end)
        bk=isolated_book(data,j,5,2)
        for c in REFS:
            ev,u=schedule_c(data,bk,c,start,end)
            g=gross(ev,end-start,u)
            n=run_config(data,ev,c,start,end,cost=5)
            p,bu=PROFILES[c["profilo"]]
            rows.append(dict(titolo=sym,dal=str(data["dates"][start]) if start<end else None,
                al=str(data["dates"][end-1]),sedute=end-start,stop_pct=100*STOPS[p],rischio_pct=100*bu,
                trade=g["operazioni"],long=g["long"],short=g["short"],lordo_medio_pct=g["lordo_medio_pct"],
                annuo_220_pct=n["annuo_220_pct"] if start<end else None,patrimonio=n["patrimonio"],
                drawdown_trade_pct=n["drawdown_trade_pct"],vinte=n["vinte"],perdita_massima_eur=n["perdita_massima_eur"],
                uscite_irrisolte=g["uscite_irrisolte"],copertura_pct=data["quality"][j]["copertura_pct"]))
    write_csv(output,rows)
    return len(rows)

def train():
    data=load(TRAIN,False);dates=data["dates"]
    start=0;cut=int(np.searchsorted(dates,CUT));end=len(dates)
    rows=[];cost_runs=0;refs={cid(x) for x in REFS};eligible=[]
    print("DIAGNOSTICA TITOLO PER TITOLO FINO AL 2018",flush=True)
    count_iso=isolated(data,start,end,OUT/"azioni_ricerca.csv")
    print("RICERCA SUL PORTAFOGLIO",flush=True)
    for b in range(len(BANDS)):
        for f in range(len(FILTERS)):
            bk=book(data,b,f)
            for p in range(len(STOPS)):
                for port in range(len(PORTS)):
                    indices=[i for i,(z,_) in enumerate(PROFILES) if z==p]
                    if not indices:continue
                    template=dict(banda=b,filtro=f,profilo=indices[0],port=port)
                    a,ua=schedule_c(data,bk,template,start,cut)
                    z,uz=schedule_c(data,bk,template,cut,end)
                    st=float(STOPS[p])
                    ga=gross(a,cut-start,ua,st);gz=gross(z,end-cut,uz,st)
                    gsa=gross(a,cut-start,ua,st,True);gsz=gross(z,end-cut,uz,st,True)
                    good=all(pass_g(g) for g in (ga,gz,gsa,gsz))
                    for i in indices:
                        c=dict(banda=b,filtro=f,profilo=i,port=port)
                        ident=cid(c);row=dict(id=ident,configurazione=c,descrizione=describe(c),
                            sviluppo_lordo=ga,calibrazione_lordo=gz,sviluppo_lordo_stress=gsa,
                            calibrazione_lordo_stress=gsz,passa_lordo=good,confronto_fisso=ident in refs)
                        if good or ident in refs:
                            na={f"{k}bp":run_config(data,a,c,start,cut,cost=k) for k in COSTS}
                            nz={f"{k}bp":run_config(data,z,c,cut,end,cost=k) for k in COSTS}
                            sa=run_config(data,a,c,start,cut,cost=5,stress=True)
                            sz=run_config(data,z,c,cut,end,cost=5,stress=True)
                            cost_runs+=10
                            central=[na["5bp"],nz["5bp"],sa,sz]
                            row.update(sviluppo=na,calibrazione=nz,sviluppo_stress=sa,calibrazione_stress=sz,
                                positivo=all(v["annuo_220_pct"]>0 for v in central),
                                robusto_10bp=all(v["annuo_220_pct"]>0 for v in (na["10bp"],nz["10bp"])),
                                rendimento_min=min(v["annuo_220_pct"] for v in central),
                                ranking=min(v["annuo_220_pct"]-.5*v["drawdown_trade_pct"] for v in central))
                            if good and row["positivo"]:eligible.append(row)
                        rows.append(row)
            print(f"Banda {BANDS[b]} filtro {FILTERS[f]} | {len(rows)} configurazioni analizzate | {len(eligible)} positive",flush=True)
            del bk
    # Due obiettivi predefiniti e un confronto senza stop. La validazione
    # NON determina quali strategie vengono selezionate.
    risk=[r for r in eligible if PROFILES[r["configurazione"]["profilo"]][0]>0]
    nostop=[r for r in eligible if PROFILES[r["configurazione"]["profilo"]][0]==0]
    best_risk=max(risk,key=lambda r:(r["robusto_10bp"],r["ranking"])) if risk else None
    best_return=max(risk,key=lambda r:r["rendimento_min"]) if risk else None
    best_base=max(nostop,key=lambda r:(r["robusto_10bp"],r["ranking"])) if nostop else None
    selected=[]
    for r in (best_risk,best_return,best_base,*[x for x in rows if x["confronto_fisso"]]):
        if r and not any(x["id"]==r["id"] for x in selected):selected.append(r)
    print("CONGELATE PRIMA DI APRIRE IL 2019–2023:",[(r["id"],r["descrizione"]) for r in selected],flush=True)
    rows.sort(key=lambda r:r["id"])
    csvrows=[]
    for r in rows:
        a,z=r["sviluppo_lordo"],r["calibrazione_lordo"]
        csvrows.append(dict(id=r["id"],regola=r["descrizione"],
            lordo_sviluppo_pct=a["lordo_medio_pct"],lordo_calibrazione_pct=z["lordo_medio_pct"],
            operazioni_sviluppo=a["operazioni"],operazioni_calibrazione=z["operazioni"],
            supera_lordo=r["passa_lordo"],netto_sviluppo_5bp=r.get("sviluppo",{}).get("5bp",{}).get("annuo_220_pct"),
            netto_calibrazione_5bp=r.get("calibrazione",{}).get("5bp",{}).get("annuo_220_pct")))
    jsave(OUT/"tutte_strategie.json",rows);write_csv(OUT/"strategie_lordo.csv",csvrows)
    write_csv(OUT/"copertura_ricerca.csv",data["quality"])
    return dict(periodi=dict(sviluppo=[str(dates[start]),str(dates[cut-1])],calibrazione=[str(dates[cut]),str(dates[-1])],
             verifica=list(TEST)),configurazioni=len(rows),passano_lordo=sum(r["passa_lordo"] for r in rows),
             positive_5bp_stress=len(eligible),backtest_costi_ricerca=cost_runs,
             diagnostiche_titoli_ricerca=count_iso,scelta_rischio=best_risk["id"] if best_risk else None,
             scelta_rendimento=best_return["id"] if best_return else None,scelta_senza_stop=best_base["id"] if best_base else None,
             panieri=data["syms"],copertura_ricerca=data["quality"],copertura_QQQ_ricerca=data["qqq"],selezionate=selected)

def verify(state):
    data=load(("2018-10-01",TEST[1]),True,state["panieri"])
    dates=data["dates"];begin=int(np.searchsorted(dates,TEST[0]));end=len(dates)
    results=[];n_trials=0
    for row in state["selezionate"]:
        c=row["configurazione"];bk=book(data,c["banda"],c["filtro"]);p,b=PROFILES[c["profilo"]]
        ev,u=schedule_c(data,bk,c,begin,end);g=gross(ev,end-begin,u,float(STOPS[p]))
        gs=gross(ev,end-begin,u,float(STOPS[p]),True)
        result=dict(**row,verifica_lordo=g,verifica_lordo_stress=gs,supera_lordo_verifica=pass_g(g) and pass_g(gs))
        # Il confronto delle strategie fisse viene mostrato anche in caso di
        # fallimento, ma non può essere promosso a strategia validata.
        if result["supera_lordo_verifica"] or row["confronto_fisso"]:
            vals={f"{k}bp":run_config(data,ev,c,begin,end,True,k) for k in COSTS}
            stress=run_config(data,ev,c,begin,end,True,5,True)
            result.update(verifica_netto=vals,verifica_stress_5bp=stress)
            v=vals["5bp"];n_trials+=5
            qualified=bool(row["passa_lordo"] and row.get("positivo",False) and result["supera_lordo_verifica"] and
                v["annuo_220_pct"]>0 and stress["annuo_220_pct"]>0)
            result["positivo_verifica"]=qualified
            result["obiettivo_25_superato"]=bool(qualified and v["annuo_220_pct"]>=25)
            print(f"VERIFICA {row['id']} | {row['descrizione']} | lordo {q.format_g(g)} | {g['operazioni']} trade",flush=True)
            for k,n in vals.items():
                print(f"  {k}: {n['annuo_220_pct']:+.2f}% annuo, EUR {n['patrimonio']:.2f}, DD intraday {n['drawdown_intraday_close_pct']:.2f}%, perdita max EUR {n['perdita_massima_eur']:.2f}, {n['vinte']}/{n['operazioni']} vinte",flush=True)
            print(f"  STRESS: {stress['annuo_220_pct']:+.2f}% annuo, max {stress['perdita_massima_eur']:.2f} EUR",flush=True)
        else:
            result["positivo_verifica"]=False;result["obiettivo_25_superato"]=False
            result["scarto"]="Filtro lordo o numerosita/qualita insufficiente."
            print(f"VERIFICA {row['id']} | lordo {q.format_g(g)}, n={g['operazioni']} | SCARTATA",flush=True)
        results.append(result);del bk
    count_iso=isolated(data,begin,end,OUT/"azioni_2019_2023.csv")
    write_csv(OUT/"copertura_verifica.csv",data["quality"])
    return dict(risultati=results,copertura_verifica=data["quality"],copertura_QQQ_verifica=data["qqq"],sedute_verifica=end-begin,
        diagnostiche_titoli_verifica=count_iso,backtest_costi_verifica=n_trials)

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
    report=dict(**state,**val,criteri=dict(capitale=CAPITAL,riserva_pct=33,leva_aggiuntiva=False,
        strumenti="Tutte le azioni presenti nello ZIP. QQQ solo contesto, nessun ETF negoziato.",
        segnale="Banda 14/28 sedute, soglie 1/1.25/1.5, conferma VWAP, ranking per forza normalizzata; dati noti alla chiusura del minuto.",
        liquidita="Prezzo storico >=5 USD e turnover medio 30 minuti >=100000 USD/min, almeno 29 minuti validi; VWAP >=98% copertura durante la seduta.",
        filtro="Momentum 20 sedute sul titolo, su QQQ o entrambi, blocca gli short oltre +2%; se manca indicatore blocca short solo per il filtro corrispondente.",
        ingresso="Open minuto successivo, ogni 30 minuti dal 10:00, minimo 60 minuti prima della chiusura.",
        uscita="Fine seduta o stop dal primo minuto: low long/high short, uscita all'open successivo o close; nessuna posizione overnight.",
        dimensione="Somma nozionale all'ingresso <= capitale operativo disponibile, quote 100%/50%; per 2 simultanee metà budget rischio per trade, una per lato; non si opera con leva aggiuntiva.",
        costo_bp_per_lato=list(COSTS),commissione_eur=FEE,short_extra_bp=SHORT_BPS,usd_per_eur=FX,
        scenario_zero="0bp esclude commissioni e prestito; altri scenari includono 1 EUR ordine e ipotesi prestito short.",
        rischio="Rischio obiettivo al prezzo dello stop costi inclusi, non limite garantito. Stress: peggior prezzo tra stop e open osservato dopo il trigger.",
        screening="Lordo medio >=0.10% standard e stress, >=30 trade e >=10 per verso in ciascun periodo; riferimenti fissi mostrati anche se falliscono.",
        limiti="Survivorship bias: solo membri del Nasdaq 100 di oggi nel file; storico incompleto. Short con disponibilita prestito ipotetica; nessuna garanzia di fill o margine. FX e costi ipotetici, imposte escluse. Drawdown intraday ai close di minuto (ultimo prezzo noto nei buchi), non tick. Uscite senza prezzo finale invalide: simulazione prudenziale, non rendimento osservato. 2019–2023 gia' consultato in ricerche precedenti. Nessuna lettura dal 2024.",
        confronto_ETF="Risultati ETF separati gia' calcolati: 95+21 senza stop 12.20%, variante 15 6.08%, variante 16 8.21%, a 5bp, 2019–2023. Non comparabili perfettamente per leva incorporata."),
        conclusione="Almeno una configurazione congelata supera 25% annualizzato a 5bp prima delle imposte." if any(r["obiettivo_25_superato"] for r in val["risultati"]) else "Nessuna configurazione congelata ha dimostrato il 25% annualizzato a 5bp nel confronto 2019–2023.")
    jsave(OUT/"esito_finale.json",report)
    print(report["conclusione"],flush=True);print("RISULTATO:",OUT/"esito_finale.json")
    print("TUTTE LE AZIONI:",OUT/"azioni_2019_2023.csv")
if __name__=="__main__":main()
