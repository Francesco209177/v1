#!/usr/bin/env python3
"""Ricerca statistica intraday, senza ordini né P&L di portafoglio.
Archivio autorizzato 2004–2023. Nessun dato esterno, rete, broker o desk.
Sviluppo fino al 2014; calibrazione 2015–2018; verifica 2019–2023 separata.
"""
import os
for k in ("OMP_NUM_THREADS","OPENBLAS_NUM_THREADS","MKL_NUM_THREADS","NUMBA_NUM_THREADS"):
    os.environ.setdefault(k,"4")
import argparse,csv,gzip,hashlib,html,json,math,zipfile
from pathlib import Path
import numpy as np
import motore_2004_2023 as base
from motore_2004_2023 import (ARCHIVE,ETF,CAPITAL,FEE,SHORT_BPS,FX,RESERVE,
    calendar,metadata,list_symbols,read_symbol,split_factors,archive_stamp,jsave,write_csv,HAS_NUMBA,njit)

OUT=Path.home()/"risultati-nasdaq-chatgpt-statistica"
PERIODS={"sviluppo":("2004-01-01","2014-12-31","2004-01-01"),
         "calibrazione":("2015-01-01","2018-12-31","2014-09-01"),
         "verifica":("2019-01-01","2023-12-31","2018-09-01")}
# Campionamento ogni 5 minuti, con barre da un minuto per tutti gli indicatori.
# Il segnale alle 9:35 è la barra delle 9:34 appena conclusa; fill successivo.
SLOTS=np.arange(4,385,5,dtype=np.int16)
HORIZONS=(1,5,15,30,60,120,0) # 0 = fino alla chiusura
LOOK=(1,5,15,30,60,120)
BLOCKS=("intera seduta","09:35–09:59","10:00–10:59","11:00–12:59","13:00–14:59","15:00–15:55")
CLOCK=np.searchsorted(np.array([30,90,210,330]),SLOTS+1,side="right").astype(np.int16)+1
SIGNED=("forte negativo","negativo","neutro","positivo","forte positivo")
RATIO=("basso","normale","alto")
FEATURES=[("base",("tutti",))]+[(f"movimento_{h}min",SIGNED) for h in LOOK]+[
    ("distanza_VWAP",SIGNED),("gap_apertura",SIGNED),("relativo_QQQ_apertura",SIGNED),
    ("relativo_QQQ_30min",SIGNED),("trend_5sedute",SIGNED),
    ("volatilita_15min",RATIO),("volume_5min",RATIO),("volume_30min",RATIO),
    ("movimento_15min_x_volume_5min",tuple(f"{a} / volume {b}" for a in SIGNED for b in RATIO))]
OFFSETS=np.cumsum([0]+[len(v) for _,v in FEATURES[:-1]]).astype(np.int16)
CATEGORIES=[(n,v) for n,vals in FEATURES for v in vals]
NGROUPS=("NASDAQ_AZIONI","VOL_BASSA","VOL_MEDIA","VOL_ALTA","LIQ_MEDIA","LIQ_ALTA")
NCELLS=len(CATEGORIES)*len(BLOCKS)*len(HORIZONS)
NSIDE=2
COSTS=(0,2,5,10)
NOTIONAL=10000.0
# Queste soglie valgono per la ricerca descrittiva, non obbligano a negoziare.
LIMIT=100;MIN_EVENTS=300;MIN_DAYS=80;MIN_MONTHS=24
CAL_EVENTS=150;CAL_DAYS=50;CAL_MONTHS=12
GROSS_EDGE=.10
QLEVEL=.05

def code_hash():
    return hashlib.sha256(Path(__file__).read_bytes()+base.source_hash().encode()).hexdigest()

def cid(category,block,h):
    return ((category*len(BLOCKS))+block)*len(HORIZONS)+h

def describe(cell):
    c,b,h=int(cell)//(len(BLOCKS)*len(HORIZONS)),(int(cell)//len(HORIZONS))%len(BLOCKS),int(cell)%len(HORIZONS)
    n,v=CATEGORIES[c]
    return dict(famiglia=n,condizione=v,fascia_NY=BLOCKS[b],durata_min=HORIZONS[h] if HORIZONS[h] else "chiusura")

def prior_mean(x,n=20,min_valid=18):
    """Media solo delle n sedute immediatamente PRECEDENTI, a ogni colonna."""
    good=np.isfinite(x);z=np.where(good,x,0.)
    cs=np.concatenate((np.zeros((1,)+x.shape[1:],np.float64),np.cumsum(z,axis=0)),axis=0)
    cn=np.concatenate((np.zeros((1,)+x.shape[1:],np.int32),np.cumsum(good,axis=0)),axis=0)
    y=np.full(x.shape,np.nan)
    if len(x)>n:
        nobs=cn[n:-1]-cn[:-n-1];vals=cs[n:-1]-cs[:-n-1]
        y[n:]=np.where(nobs>=min_valid,vals/np.maximum(nobs,1),np.nan)
    return y

def window_sum(x,l,slots=SLOTS):
    """Somma delle ultime l barre concluse; non attraversa la seduta."""
    s=np.asarray(slots,dtype=int);a=np.maximum(0,s+1-l)
    cum=np.c_[np.zeros(len(x)),np.cumsum(x,axis=1)]
    out=cum[:,s+1]-cum[:,a]
    out[:,s+1<l]=np.nan
    return out

def past_return(c,opening,count,h,slots=SLOTS):
    """Rendimento da h minuti prima al close del segnale, in proporzione."""
    s=np.asarray(slots,dtype=int)
    anchor=np.full((len(c),len(s)),np.nan)
    gt=s>=h;eq=s+1==h
    anchor[:,gt]=c[:,s[gt]-h];anchor[:,eq]=opening[:,None]
    with np.errstate(divide="ignore",invalid="ignore"):
        ret=c[:,s]/anchor-1
    n=window_sum(count,h,slots)
    return np.where(n>=math.ceil(.98*h),ret,np.nan)

def signed_bin(x,scale,floor):
    with np.errstate(divide="ignore",invalid="ignore"):
        y=x/np.maximum(scale,floor)
    b=np.searchsorted(np.array([-2.,-.75,.75,2.]),y,side="right").astype(np.int8)
    return np.where(np.isfinite(y),b,-1).astype(np.int8)

def ratio_bin(x,prior):
    with np.errstate(divide="ignore",invalid="ignore"):
        z=x/prior
    return np.where(np.isfinite(z)&(prior>0),np.searchsorted(np.array([.7,1.5]),z,side="right"),-1).astype(np.int8)

def market_features(a,lengths,factors):
    c=a[:,:,3].astype(np.float64)/factors[:,None]
    opening=a[:,0,0].astype(np.float64)/factors
    valid=np.isfinite(c)
    with np.errstate(divide="ignore",invalid="ignore"):
        intr=c[:,SLOTS]/opening[:,None]-1.
    return dict(intr=intr,m30=past_return(c,opening,valid,30))

def extract(a,lengths,factors,market):
    """Costruisce stati osservabili e rendimenti futuri distinti.
    I rendimenti futuri NON sono usati per definire o classificare gli stati."""
    D=len(a);J=len(SLOTS);c=a[:,:,3].astype(np.float64)/factors[:,None]
    op=a[:,0,0].astype(np.float64)/factors
    last=c[np.arange(D),lengths-1]
    raw=a[:,:,3].astype(np.float64);vol=a[:,:,4].astype(np.float64)
    valid=np.isfinite(raw)&np.isfinite(vol)&(raw>0)&(vol>0)
    cumcnt=np.cumsum(valid,axis=1)
    dol=np.where(valid,raw*vol,0.)
    liquid=(window_sum(dol,5)>=5*100_000)&(window_sum(valid,5)>=5)&(raw[:,SLOTS]>=5.)
    liquid &= np.isfinite(raw[:,SLOTS])&(SLOTS[None,:]+1<lengths[:,None])
    # Stati settimanali/mensili non usano la seduta corrente per i gruppi.
    with np.errstate(divide="ignore",invalid="ignore"):
        enough=cumcnt[np.arange(D),lengths-1]>=.98*lengths
        highs=np.max(np.where(valid,a[:,:,1],-np.inf),axis=1)
        lows=np.min(np.where(valid,a[:,:,2],np.inf),axis=1)
        drange=(highs-lows)/raw[np.arange(D),lengths-1]
        avgdol=dol.sum(axis=1)/lengths
        drange=np.where(enough&np.isfinite(drange),drange,np.nan)
        avgdol=np.where(enough&np.isfinite(avgdol),avgdol,np.nan)
        trailrange=prior_mean(drange)
        traildol=prior_mean(avgdol)
        # Disgiunti per famiglia: volatilità bassa/media/alta, liquidità media/alta.
        vg=np.where(np.isfinite(trailrange),1+np.searchsorted(np.array([.02,.04]),trailrange),-1)
        lg=np.where(np.isfinite(traildol),4+(traildol>=1_000_000),-1)
        lg=np.where(traildol>=100_000,lg,-1)
    states=np.full((D,J,len(FEATURES)),-1,np.int8);states[:,:,0]=0
    mom={}
    for i,h in enumerate(LOOK,1):
        m=past_return(c,op,valid,h);mom[h]=m
        # Scala per ora e orizzonte dalle 20 sedute precedenti.
        states[:,:,i]=signed_bin(m,prior_mean(np.abs(m)),.0002)
    f=1+len(LOOK)
    with np.errstate(divide="ignore",invalid="ignore"):
        tp=(a[:,:,1].astype(np.float64)+a[:,:,2].astype(np.float64)+raw)/3.
        vw=np.cumsum(np.where(valid,tp*vol,0.),axis=1)/np.cumsum(np.where(valid,vol,0.),axis=1)
        vw=np.where(valid&(cumcnt>=.98*np.arange(1,391)[None,:]),vw,np.nan)
        gap_vw=raw[:,SLOTS]/vw[:,SLOTS]-1.
        prev=np.full(D,np.nan);prev[1:]=last[:-1]
        gap=op/prev-1.
        gap=np.broadcast_to(gap[:,None],(D,J))
        intr=c[:,SLOTS]/op[:,None]-1.
        rel=intr-market["intr"] if market is not None else np.full((D,J),np.nan)
        rel30=mom[30]-market["m30"] if market is not None else np.full((D,J),np.nan)
        trend=np.full(D,np.nan);trend[6:]=last[5:-1]/last[:-6]-1.
        trend=np.broadcast_to(trend[:,None],(D,J))
        log=np.log(c);changes=np.full(c.shape,np.nan);changes[:,1:]=log[:,1:]-log[:,:-1]
        changes[:,0]=np.log(c[:,0]/op)
        ok=np.isfinite(changes)
        vv=np.sqrt(window_sum(np.where(ok,changes**2,0.),15))
        vv=np.where(window_sum(ok,15)>=15,vv,np.nan)
        v5=window_sum(dol,5);v5=np.where(window_sum(valid,5)>=5,v5,np.nan)
        v30=window_sum(dol,30);v30=np.where(window_sum(valid,30)>=29,v30,np.nan)
    for x,floor in ((gap_vw,.0005),(gap,.0005),(rel,.0005),(rel30,.0005),(trend,.001)):
        states[:,:,f]=signed_bin(x,prior_mean(np.abs(x)),floor);f+=1
    for x in (vv,v5,v30):
        states[:,:,f]=ratio_bin(x,prior_mean(x));f+=1
    m15=states[:,:,3];vb=states[:,:,f-2]
    states[:,:,f]=np.where((m15>=0)&(vb>=0),3*m15+vb,-1)
    # INVALIDO se non si dispone del prezzo del minuto successivo.
    ent=SLOTS.astype(int)+1;entry=a[:,ent,0].astype(np.float64)
    ret=np.full((D,J,len(HORIZONS)),np.nan,np.float32)
    fills=np.zeros((D,len(HORIZONS),3),np.int32)
    for k,h in enumerate(HORIZONS):
        ix=np.broadcast_to(ent[None,:]+h,(D,J)) if h else np.broadcast_to(lengths[:,None],(D,J))
        potential=liquid&(ix<=lengths[:,None])&(ix>ent[None,:])
        ok=potential&np.isfinite(entry)&(entry>0)
        safe=np.minimum(ix,389)
        px=a[np.arange(D)[:,None],safe,0]
        px=np.where(ix==lengths[:,None],raw[np.arange(D),lengths-1][:,None],px)
        with np.errstate(divide="ignore",invalid="ignore"):
            rr=100*(px/entry-1.)
        ret[:,:,k]=np.where(ok&np.isfinite(rr),rr,np.nan)
        fills[:,k,0]=potential.sum(axis=1);fills[:,k,1]=ok.sum(axis=1);fills[:,k,2]=np.isfinite(ret[:,:,k]).sum(axis=1)
    # Correlazioni diagnostiche: ritorni open-close e 30 min, senza overnight.
    with np.errstate(divide="ignore",invalid="ignore"):
        dayret=np.where(enough,last/op-1.,np.nan)
        blockret=past_return(c,op,valid,30,np.arange(29,390,30))
    return states,ret,vg.astype(np.int8),lg.astype(np.int8),dayret,blockret,fills

def arrays(scopes,months):
    shape=(scopes,months,NCELLS)
    return (np.zeros(shape,np.int32),np.zeros(shape,np.float64),np.zeros(shape,np.float64),
            np.zeros(shape,np.int32),np.zeros(shape,np.int32),np.zeros(shape,np.uint32))

@njit(inline="always")
def update(a,g,m,idx,value,bit):
    a[0][g,m,idx]+=1;a[1][g,m,idx]+=value;a[2][g,m,idx]+=value*value
    if value>0:a[3][g,m,idx]+=1
    elif value<0:a[4][g,m,idx]+=1
    a[5][g,m,idx]|=bit

@njit(cache=True)
def aggregate(states,ret,vg,lg,mon,bits,clock,offsets,local,pooled,nblocks):
    D,J,F=states.shape;H=ret.shape[2]
    for d in range(D):
        m=mon[d]
        if m<0:continue
        groups=np.empty(3,np.int8);groups[0]=0;groups[1]=vg[d];groups[2]=lg[d]
        bit=bits[d]
        for j in range(J):
            b=clock[j]
            for h in range(H):
                v=np.float64(ret[d,j,h])
                if not np.isfinite(v):continue
                for f in range(F):
                    bin=states[d,j,f]
                    if bin<0:continue
                    i=((offsets[f]+bin)*nblocks)*H+h
                    i2=i+b*H
                    update(local,0,m,i,v,bit);update(local,0,m,i2,v,bit)
                    for k in range(3):
                        g=groups[k]
                        if g<0:continue
                        update(pooled,g,m,i,v,bit);update(pooled,g,m,i2,v,bit)

def month_ids(dates,start):
    keep=dates>=start
    months=np.unique(np.array([d[:7] for d in dates[keep]]))
    idx=np.full(len(dates),-1,np.int16)
    idx[keep]=np.searchsorted(months,np.array([d[:7] for d in dates[keep]]))
    # Una bitmask per mese: numero di giornate uniche (anche nel paniere).
    bits=np.array([1<<(int(d[-2:])-1) for d in dates],np.uint32)
    return months,idx,bits

def cost_net(mean,direction,bp):
    # Return percentuale su nozionale ipotetico fisso di 10000 EUR, senza
    # capitalizzazione/quantità intere; non è il risultato di un backtest.
    if bp==0:return direction*mean
    c=(bp/100.)*(2+mean/100.)+2*FEE/NOTIONAL*100.+(SHORT_BPS/100. if direction<0 else 0.)
    return direction*mean-c

# NumPy vectorized, una colonna per ipotesi, aggregazioni mensili.
def summaries(data,g):
    n=data[0][g].astype(np.float64);s=data[1][g];q=data[2][g]
    N=n.sum(axis=0);S=s.sum(axis=0);M=(n>0).sum(axis=0)
    mean=S/np.maximum(N,1)
    std=np.sqrt(np.maximum(0.,q.sum(axis=0)/np.maximum(N,1)-mean**2))
    dev=s-n*mean
    var=np.sum(dev**2,axis=0)
    # Errori standard clusterizzati per mese, HAC fino a 3 mesi.
    for lag in (1,2,3):
        if len(dev)>lag:var+=2*(1-lag/4.)*np.sum(dev[lag:]*dev[:-lag],axis=0)
    se=np.sqrt(np.maximum(0.,var)*M/np.maximum(1,M-1))/np.maximum(N,1)
    pc=np.array([i.bit_count() for i in range(256)],np.uint8)
    mask=data[5][g];days=np.zeros(mask.shape[1],np.int32)
    for shift in (0,8,16,24):days+=pc[(mask>>shift)&255].sum(axis=0).astype(np.int32)
    return dict(n=N.astype(np.int64),mean=mean,std=std,se=se,months=M,days=days,
        pos=data[3][g].sum(axis=0),neg=data[4][g].sum(axis=0),nmonth=n,smonth=s)

def one_summary(s,cell,direction,stage):
    i=int(cell);N=int(s["n"][i]);M=int(s["months"][i]);D=int(s["days"][i])
    mean=float(s["mean"][i]);se=float(s["se"][i])
    good=(N>=MIN_EVENTS and D>=MIN_DAYS and M>=MIN_MONTHS) if stage=="sviluppo" else (
        N>=CAL_EVENTS and D>=CAL_DAYS and M>=CAL_MONTHS)
    net=cost_net(mean,direction,5);gross=direction*mean
    netse=abs(direction-.0005)*se
    # Non assegnare certezza artificiale quando SE nullo/non stimabile.
    z=net/netse if netse>1.e-12 else 0.
    p=.5*math.erfc(z/math.sqrt(2.)) if good and netse>1.e-12 else 1.
    nm=s["nmonth"][:,i];sm=s["smonth"][:,i]
    actual=nm>0;monthly=np.divide(sm,nm,out=np.zeros_like(sm),where=actual)
    netmonths=cost_net(monthly,direction,5)
    return dict(osservazioni=N,sedute=D,mesi=M,lordo_medio_pct=round(gross,8) if N else None,
        deviazione_std_pct=round(float(s["std"][i]),8) if N else None,
        errore_standard_pct=round(netse,8) if N else None,
        probabilita_lordo_positivo_pct=round(100*int(s["pos" if direction>0 else "neg"][i])/N,4) if N else None,
        netto_stimato_0bp_pct=round(cost_net(mean,direction,0),8) if N else None,
        netto_stimato_2bp_pct=round(cost_net(mean,direction,2),8) if N else None,
        netto_stimato_5bp_pct=round(net,8) if N else None,netto_stimato_10bp_pct=round(cost_net(mean,direction,10),8) if N else None,
        mesi_positivi_pct=round(100*float(np.sum(actual&(netmonths>0)))/M,2) if M else None,
        limite_inferiore_95_pct=round(net-1.96*netse,8) if N else None,
        p_grezzo=float(p),campione_sufficiente=bool(good and netse>1.e-12))

def corr_matrix(x):
    # Correlazioni pairwise con copertura comune, senza imputare buchi.
    ok=np.isfinite(x);mask=ok.astype(np.float64);z=np.where(ok,x,0.)
    n=mask.T@mask;sz=z.T@mask;ss=(z*z).T@mask;prod=z.T@z
    den=np.maximum(n,1.)
    cov=prod-sz*sz.T/den
    var=np.maximum(0.,ss-sz*sz/den)
    with np.errstate(divide="ignore",invalid="ignore"):
        v=cov/np.sqrt(var*var.T)
    return np.where(n>=100,np.clip(v,-1,1),np.nan),n.astype(np.int32)

def adjusted(p,method):
    """BY: controllo FDR sotto dipendenze arbitrarie; Holm: FWER."""
    p=np.asarray(p,dtype=float);m=len(p)
    if m==0:return p
    idx=np.argsort(p,kind="stable");a=p[idx]
    if method=="BY":
        harmonic=float(np.sum(1/np.arange(1,m+1,dtype=float)))
        b=np.minimum.accumulate((a*m*harmonic/np.arange(1,m+1))[::-1])[::-1]
    elif method=="Holm":
        b=np.maximum.accumulate(a*np.arange(m,0,-1))
    else:raise ValueError(method)
    out=np.empty(m);out[idx]=np.minimum(1.,b);return out

def scope_key(name,is_group):
    return ("gruppo:" if is_group else "azione:")+name

def annual_stats(s,cell,direction,months):
    rows=[];i=int(cell)
    for yr in sorted(set(m[:4] for m in months)):
        z=np.array([m.startswith(yr) for m in months]);n=int(s["nmonth"][z,i].sum())
        if not n:continue
        mu=float(s["smonth"][z,i].sum())/n
        rows.append(dict(anno=yr,osservazioni=n,lordo_medio_pct=round(direction*mu,6),
                         netto_stimato_5bp_pct=round(cost_net(mu,direction,5),6)))
    return rows

def coverage_mask(mask):
    return sum(int(x).bit_count() for x in mask)

def correlation_csv(day,minute,syms,path):
    d,dn=corr_matrix(day);m,mn=corr_matrix(minute)
    with path.open("w",newline="",encoding="utf-8") as f:
        writer=csv.writer(f);writer.writerow(["titolo_1","titolo_2","correlazione_open_close","sedute_comuni","correlazione_30min","intervalli_comuni"])
        for i,sym in enumerate(syms):
            for j in range(i+1,len(syms)):
                writer.writerow([sym,syms[j],round(float(d[i,j]),6) if np.isfinite(d[i,j]) else None,int(dn[i,j]),
                     round(float(m[i,j]),6) if np.isfinite(m[i,j]) else None,int(mn[i,j])])

def scan(stage,requested=None,syms_frozen=None):
    """Legge solo prezzi nella finestra assegnata (+ warmup causale).
    In calibrazione/verifica valuta esclusivamente celle selezionate in precedenza.
    """
    begin,end,warm=PERIODS[stage]
    if end>"2023-12-31":raise ValueError("Periodo vietato.")
    dates,opens,lengths=calendar(warm,end);months,mon,bits=month_ids(dates,begin)
    days=int(np.sum(mon>=0));M=len(months)
    pooled=arrays(len(NGROUPS),M)
    tested_p=[];prospects=[];results={};masks={};qual=[];fill_qual=[];qqquality=None
    wanted={}
    if requested is not None:
        for x in requested:wanted.setdefault(x["ambito"],[]).append(x)
    detail_path=OUT/f"dettaglio_{stage}.csv.gz"
    detail_tmp=OUT/f"dettaglio_{stage}.csv.gz.tmp"
    fields=["ambito","cella","direzione","famiglia","condizione","fascia_NY","durata_min",
           "osservazioni","sedute","mesi","lordo_medio_pct","deviazione_std_pct","errore_standard_pct",
           "probabilita_lordo_positivo_pct","netto_stimato_0bp_pct","netto_stimato_2bp_pct","netto_stimato_5bp_pct",
           "netto_stimato_10bp_pct","mesi_positivi_pct","limite_inferiore_95_pct","p_grezzo","campione_sufficiente"]
    def collect(data,g,scope,writer):
        s=summaries(data,g)
        if requested is None:
            # Una riga per ciascun verso, anche se il valore è negativo.
            # Celle senza osservazioni sono implicitamente assenti.
            for i in np.flatnonzero(s["n"]>0):
                for direction in (1,-1):
                    v=one_summary(s,i,direction,stage)
                    row=dict(ambito=scope,cella=int(i),direzione="L" if direction>0 else "S",**describe(i),**v)
                    writer.writerow(row)
                    if v["campione_sufficiente"]:
                        j=len(tested_p);tested_p.append(v["p_grezzo"])
                        if (v["lordo_medio_pct"]>=GROSS_EDGE and v["netto_stimato_5bp_pct"]>0):
                            row.update(indice_p=j,anni=annual_stats(s,i,direction,months),
                                       maschera_sedute=[int(a) for a in data[5][g,:,i]])
                            prospects.append(row)
        else:
            for x in wanted.get(scope,[]):
                i=int(x["cella"]);direction=1 if x["direzione"]=="L" else -1
                v=one_summary(s,i,direction,stage)
                ident=x["id"]
                row=dict(ambito=scope,cella=i,direzione=x["direzione"],**describe(i),**v)
                writer.writerow(row)
                v["anni"]=annual_stats(s,i,direction,months);results[ident]=v
                masks[ident]=data[5][g,:,i].copy()
    with zipfile.ZipFile(ARCHIVE) as z, gzip.open(detail_tmp,"wt",newline="",encoding="utf-8",compresslevel=3) as f:
        records=metadata(z,end);members=list_symbols(z);syms=sorted(set(members)-ETF)
        if syms_frozen is not None and syms!=syms_frozen:raise ValueError("Paniere cambiato.")
        if not syms:raise ValueError("Nessuna azione nell'archivio.")
        market=None
        if "QQQ" in members:
            a,q=read_symbol(z,members["QQQ"],opens,lengths)
            market=market_features(a,lengths,split_factors("QQQ",dates,records))
            qqquality={k:int(v) for k,v in q.items()};del a
        writer=csv.DictWriter(f,fieldnames=fields);writer.writeheader()
        day=np.full((days,len(syms)),np.nan,np.float64)
        minute=np.full((days*13,len(syms)),np.nan,np.float64)
        print(f"{stage.upper()} {begin}–{end}: {len(syms)} azioni, {days} sedute, QQQ solo confronto.",flush=True)
        for j,sym in enumerate(syms):
            a,cov=read_symbol(z,members[sym],opens,lengths)
            valid=np.isfinite(a[mon>=0,:,0]);sess=np.flatnonzero(valid.any(axis=1))
            L=lengths[mon>=0]
            expected=int(L[sess[0]:sess[-1]+1].sum()) if len(sess) else 0
            actual=int(valid.sum())
            qual.append(dict(titolo=sym,sedute_con_dati=len(sess),barre_valide=actual,barre_attese=expected,
                copertura_pct=round(100*actual/max(1,expected),3),prima_seduta=str(dates[mon>=0][sess[0]]) if len(sess) else None,
                ultima_seduta=str(dates[mon>=0][sess[-1]]) if len(sess) else None,
                duplicati_periodo_e_warmup=cov["duplicate"],barre_non_valide_periodo_e_warmup=cov["invalid"]))
            del valid
            if cov["valid"]:
                states,ret,vg,lg,dr,mr,fills=extract(a,lengths,split_factors(sym,dates,records),market)
                for k,h in enumerate(HORIZONS):
                    f0,f1,f2=(int(v) for v in fills[mon>=0,k,:].sum(axis=0))
                    fill_qual.append(dict(titolo=sym,durata_min=h if h else "chiusura",segnali_liquidi=f0,entrate_con_prezzo=f1,uscite_con_prezzo=f2,entrate_mancanti=f0-f1,uscite_mancanti=f1-f2))
                local=arrays(1,M)
                aggregate(states,ret,vg,lg,mon,bits,CLOCK,OFFSETS,local,pooled,len(BLOCKS))
                day[:,j]=dr[mon>=0];minute[:,j]=mr[mon>=0].reshape(-1)
                collect(local,0,scope_key(sym,False),writer)
                del local,states,ret,vg,lg,dr,mr,fills
            elif requested is not None:
                # Copertura mancante non equivale a risultato zero.
                local=arrays(1,M);collect(local,0,scope_key(sym,False),writer);del local
            del a
            print(f"{j+1:3}/{len(syms)} {sym:8} {actual:8} barre | {qual[-1]['copertura_pct']:6.2f}% | ipotesi eleggibili {len(tested_p)}",flush=True)
        for g,name in enumerate(NGROUPS):collect(pooled,g,scope_key(name,True),writer)
    detail_tmp.replace(detail_path)
    write_csv(OUT/f"copertura_{stage}.csv",qual)
    write_csv(OUT/f"copertura_esiti_{stage}.csv",fill_qual)
    correlation_csv(day,minute,syms,OUT/f"correlazioni_{stage}.csv")
    info=dict(periodo=[begin,end],warmup=warm,sedute=days,mesi=len(months),azioni=len(syms),
              copertura=qual,qqq=qqquality,numero_celle_teoriche=NCELLS*(len(syms)+len(NGROUPS)),
              numero_ipotesi_teoriche=2*NCELLS*(len(syms)+len(NGROUPS)))
    if requested is None:
        adj=adjusted(tested_p,"BY")
        for x in prospects:x["q_BY"]=float(adj[x.pop("indice_p")])
        prospects.sort(key=lambda x:(x["q_BY"]>QLEVEL,x["p_grezzo"],-x["netto_stimato_5bp_pct"],x["ambito"],x["cella"],x["direzione"]))
        # Limite di complessità, fissato prima di osservare la calibrazione:
        # max 10 per ambito, max 3 per famiglia/ambito.
        chosen=[];per_scope={};per_family={}
        for x in prospects:
            scope=x["ambito"];key=(scope,x["famiglia"])
            if per_scope.get(scope,0)>=10 or per_family.get(key,0)>=3:continue
            if len(chosen)>=LIMIT:break
            x["id"]=f"I{len(chosen)+1:03}"
            x["BY_superato"]=bool(x["q_BY"]<=QLEVEL)
            chosen.append(x);per_scope[scope]=per_scope.get(scope,0)+1;per_family[key]=per_family.get(key,0)+1
        mask=np.zeros(M,np.uint32)
        for x in chosen:mask|=np.asarray(x.pop("maschera_sedute"),np.uint32)
        info.update(ipotesi_eleggibili=len(tested_p),ipotesi_positive_lordo_e_netto=len(prospects),
                    ipotesi_BY_superato=int(sum(v<=QLEVEL for v in adj)),
                    positive_e_BY_superato=sum(x["q_BY"]<=QLEVEL for x in prospects),
                    congelate=len(chosen),giorni_con_almeno_un_segnale_candidati=coverage_mask(mask))
        return syms,info,chosen
    for x in requested:
        if x["id"] not in results:raise ValueError("Candidato non valutato: "+x["id"])
    p=adjusted([results[x["id"]]["p_grezzo"] for x in requested],"Holm")
    for x,qval in zip(requested,p):results[x["id"]]["p_Holm"]=float(qval)
    allmask=np.zeros(M,np.uint32)
    for mask in masks.values():allmask|=mask
    info["giorni_con_almeno_un_segnale_candidati"]=coverage_mask(allmask)
    return syms,info,results,masks

def criteria():
    return dict(capitale_futuro=CAPITAL,leva=False,riserva_futura_pct=33,limite_perdita_giornaliera_futuro_eur=500,
        obiettivo="Rendimento sostenibile; nessuna soglia minima imposta; confronto futuro con 25% su 220 sedute.",
        frequenza_futura="Obiettivo almeno una operazione ogni seduta compatibile con dati e rischio; qui si misura solo copertura potenziale.",
        universo="Tutte le azioni presenti nello ZIP. QQQ solo indicatore di confronto. Nessuna cripto, valuta o ETF negoziato.",
        stati="Prezzo e volume delle barre da un minuto; campionamento segnali ogni 5 minuti dalle 09:35 alle 15:55 NY. Liquidità ultimi 5 minuti: >=100000 USD/min e prezzo >=5 USD.",
        soglie_fisse="Movimenti normalizzati per media del valore assoluto nelle 20 sedute precedenti allo stesso orario (minimo 18): -2,-0.75,0.75,2. Volume monetario e volatilita: 0.7 e 1.5 della media precedente. Un'interazione movimento 15min x volume 5min.",
        gruppi="Volatilita: escursione high-low/close media nelle 20 sedute precedenti, soglie 2% e 4%; liquidita: turnover medio per minuto precedente >=100000 USD, alto >=1000000 USD. Gruppi dinamici, non selezionati a posteriori.",
        futuro="Open del minuto dopo il segnale; exit all'open dopo 1/5/15/30/60/120 min o al close se coincide con fine seduta. Anche uscita a chiusura. Mai dati overnight.",
        costi="0/2/5/10 bp per lato; negli scenari non zero 1 EUR ordine, 2 bp extra short, nozionale fisso ipotetico 10000 EUR. Costi di slippage/spread inclusi nell'ipotesi bp. Non sono commissioni verificate, non sono rendimenti di portafoglio.",
        statistica="Media per osservazione, segni L/S simmetrici; SE su cluster mensili con HAC 3 mesi; p unilaterale approssimato verso netto >0 a 5bp. BY su tutte le ipotesi con campione sufficiente, Holm sui candidati congelati nel periodo successivo. Soglia 5%. Campione sviluppo >=300 eventi,80 sedute,24 mesi; calibrazione/verifica >=150,50,12. Lordo >=0.10%, netto >0, mesi positivi >=55%.",
        selezione="Max 100 candidati, max 10 per ambito e 3 per famiglia/ambito; precedenza a BY significativo, poi p grezzo e netto. Candidati non significativi restano esplorativi.",
        limiti="Le osservazioni si sovrappongono e non sono operazioni eseguibili simultaneamente. Non simuliamo capitale, drawdown, stop, riserva, limite giornaliero, prestito azioni o ordine reale in questa fase. Bias di sopravvivenza dei membri attuali, copertura variabile, possibili buchi. Osservazioni con prezzo di ingresso/uscita assente escluse: copertura degli esiti riportata, possibile distorsione da dati mancanti. Correlazioni diagnostiche, non causa. P-value approssimati e correzione limitata a questa ricerca, non una garanzia. Lo storico 2004–2023 e' gia' stato consultato in precedenti studi: il 2019–2023 non e' un controllo indipendente nuovo. Nessun dato dal 2024.")

def qualified(dev,cal):
    return bool(dev["BY_superato"] and dev["campione_sufficiente"] and cal["campione_sufficiente"]
        and cal["p_Holm"]<=QLEVEL and dev["lordo_medio_pct"]>=GROSS_EDGE
        and cal["lordo_medio_pct"] is not None and cal["lordo_medio_pct"]>=GROSS_EDGE
        and dev["netto_stimato_5bp_pct"]>0 and cal["netto_stimato_5bp_pct"]>0
        and dev["mesi_positivi_pct"]>=55. and cal["mesi_positivi_pct"]>=55.)

def make_report(report):
    """HTML autonomo con risultati aggregati; nessuna libreria online."""
    def fnum(v,n=3):return "—" if v is None else f"{v:+.{n}f}%"
    esc=lambda x:html.escape(str(x))
    d=report["sviluppo"];c=report["calibrazione"]
    s=['<!DOCTYPE html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ricerca statistica Nasdaq</title>',
       '<style>body{font:15px system-ui,sans-serif;background:#15191f;color:#e8ebef;margin:28px auto;padding:0 20px;max-width:1250px}h1{font-size:30px}h2{font-size:22px}.grid{display:flex;flex-wrap:wrap;gap:12px}.card{background:#242b33;border:1px solid #3b4653;border-radius:12px;padding:14px;min-width:170px}.big{font-size:26px;font-weight:650}p{color:#bac5d2}.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;min-width:850px}th,td{text-align:right;border-bottom:1px solid #39414b;padding:9px 5px}th:first-child,td:first-child{text-align:left}.yes{color:#62ce91}.no{color:#f18a86}.plot{height:20px;position:relative;background:linear-gradient(90deg,transparent 49.8%,#89939f 49.8%,#89939f 50.2%,transparent 50.2%);min-width:120px}.b{position:absolute;height:7px;border-radius:2px}.dev{background:#5097e4;top:2px}.cal{background:#e8a34c;top:11px}footer{margin-top:30px;color:#aab7c6}</style>',
       '<h1>Ricerca statistica intraday Nasdaq</h1>',
       '<p>Osservazioni condizionate, non profitti realizzati. Sviluppo 2004–2014; calibrazione 2015–2018. Nessuna notizia, nessun ordine.</p><div class="grid">']
    for label,v in (("Azioni",d["azioni"]),("Ipotesi con campione sufficiente",d["ipotesi_eleggibili"]),("Candidati congelati",d["congelate"]),("Confermati statisticamente",report["confermate"])):
        s.append(f'<div class="card"><div>{esc(label)}</div><div class="big">{esc(v)}</div></div>')
    s.append('</div><p>'+esc(report["conclusione"])+'</p>')
    s.append('<h2>Confronto sviluppo/calibrazione</h2><p><span style="color:#5097e4">■ Sviluppo</span> &nbsp; <span style="color:#e8a34c">■ Calibrazione</span> · Rendimento medio per osservazione stimato al netto dei costi 5bp/lato (non capitale).</p>')
    s.append('<div class="scroll"><table><thead><tr><th>Ipotesi</th><th>Ambito / direzione</th><th>Condizione</th><th>Orario</th><th>Durata</th><th>Grafico</th><th>Sviluppo</th><th>Calibrazione</th><th>Campione cal.</th><th>Conferma</th></tr></thead><tbody>')
    scale=max([.001]+[abs(v) for x in report["candidati"] for v in (x["sviluppo"]["netto_stimato_5bp_pct"],x["calibrazione"]["netto_stimato_5bp_pct"]) if v is not None])
    def bar(v,cl):
        if v is None:return ""
        w=48*abs(v)/scale;left=50 if v>=0 else 50-w
        return f'<span class="b {cl}" style="width:{w:.5f}%;left:{left:.5f}%"></span>'
    for x in report["candidati"]:
        a=x["sviluppo"];b=x["calibrazione"];av=a["netto_stimato_5bp_pct"];bv=b["netto_stimato_5bp_pct"];ok=x["confermata"]
        s.append(f'<tr><td>{esc(x["id"])}</td><td>{esc(a["ambito"])} {a["direzione"]}</td><td>{esc(a["famiglia"])} / {esc(a["condizione"])}</td><td>{esc(a["fascia_NY"])}</td><td>{esc(a["durata_min"])}</td><td><div class="plot">{bar(av,"dev")}{bar(bv,"cal")}</div></td><td>{fnum(av)}</td><td>{fnum(bv)}</td><td>{b["osservazioni"]}</td><td class="{"yes" if ok else "no"}">{"Sì" if ok else "No"}</td></tr>')
    s.append('</tbody></table></div><footer>Il numero di osservazioni non equivale al numero di operazioni. Mancano ancora simulazione di portafoglio, capitale, stop e drawdown. L’universo dei membri attuali introduce survivorship bias. Risultati non validati non devono essere usati per trading reale.</footer></html>')
    (OUT/"rapporto_statistico.html").write_text("".join(s),encoding="utf-8")

def main(argv=None):
    global OUT
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--fase",choices=("ricerca","verifica"),default="ricerca")
    p.add_argument("--out",type=Path,default=OUT)
    args=p.parse_args(argv);OUT=args.out
    if not HAS_NUMBA:raise SystemExit("Attiva la .venv del progetto (serve numba).")
    if not ARCHIVE.is_file():raise SystemExit(f"Archivio mancante: {ARCHIVE}")
    OUT.mkdir(parents=True,exist_ok=True)
    stamp=archive_stamp(ARCHIVE);h=code_hash();frozen=OUT/"ipotesi_congelate.json";done=OUT/"esito_statistico.json"
    def check(x):
        if x["archivio"]!=stamp or x["versione"]!=h:raise SystemExit("Archivio o codice cambiato dopo il congelamento; usa una nuova cartella --out.")
    if args.fase=="verifica":
        if not done.is_file():raise SystemExit("Completa prima la ricerca e la calibrazione.")
        state=json.loads(done.read_text());check(state)
        if (OUT/"verifica_2019_2023.json").is_file():print("Verifica gia' presente; non ricalcolo.");return
        selected=[x["sviluppo"] for x in state["candidati"] if x["confermata"]]
        if not selected:
            print("Nessuna ipotesi confermata: non uso il 2019–2023.");return
        _,info,results,masks=scan("verifica",selected,state["panieri"])
        rows=[]
        for x in selected:
            r=results[x["id"]]
            ok=bool(r["campione_sufficiente"] and r["p_Holm"]<=QLEVEL and r["lordo_medio_pct"] is not None
                    and r["lordo_medio_pct"]>=GROSS_EDGE and r["netto_stimato_5bp_pct"]>0 and r["mesi_positivi_pct"]>=55.)
            rows.append(dict(id=x["id"],verifica=r,confermata=ok))
        if stamp!=archive_stamp(ARCHIVE):raise ValueError("Archivio cambiato.")
        jsave(OUT/"verifica_2019_2023.json",dict(versione=h,archivio=stamp,**info,risultati=rows,
            nota="Periodo gia' consultato in precedenti studi: non nuovo holdout indipendente. Nessuna simulazione operativa."))
        print("VERIFICA COMPLETATA:",OUT/"verifica_2019_2023.json");return
    if done.is_file():
        state=json.loads(done.read_text());check(state);print("Risultati gia' presenti:",done);return
    if frozen.is_file():
        state=json.loads(frozen.read_text());check(state)
    else:
        syms,info,chosen=scan("sviluppo")
        if stamp!=archive_stamp(ARCHIVE):raise ValueError("Archivio cambiato.")
        state=dict(versione=h,archivio=stamp,panieri=syms,sviluppo=info,ipotesi=chosen)
        jsave(frozen,state)
        print("CONGELATE PRIMA DELLA CALIBRAZIONE:",len(chosen),"| BY significative:",sum(x["BY_superato"] for x in chosen),flush=True)
    candidates=state["ipotesi"]
    # Anche se nessuna ipotesi supera BY, la calibrazione dei migliori
    # candidati esplorativi resta informativa. Non può renderli confermati.
    _,cal,results,masks=scan("calibrazione",candidates,state["panieri"])
    if stamp!=archive_stamp(ARCHIVE):raise ValueError("Archivio cambiato.")
    rows=[];confirmed=None
    for x in candidates:
        v=results[x["id"]];ok=qualified(x,v)
        robust=bool(ok and x["netto_stimato_10bp_pct"]>0 and v["netto_stimato_10bp_pct"]>0)
        rows.append(dict(id=x["id"],sviluppo=x,calibrazione=v,confermata=ok,positiva_10bp=robust))
        if ok:confirmed=masks[x["id"]].copy() if confirmed is None else confirmed|masks[x["id"]]
    n=sum(x["confermata"] for x in rows)
    cal["giorni_con_almeno_un_segnale_confermato"]=coverage_mask(confirmed) if confirmed is not None else 0
    report=dict(versione=h,archivio=stamp,panieri=state["panieri"],sviluppo=state["sviluppo"],calibrazione=cal,
        candidati=rows,confermate=n,confermate_10bp=sum(x["positiva_10bp"] for x in rows),criteri=criteria(),
        conclusione=(f"{n} ipotesi mostrano evidenza statistica nei due periodi; devono ancora superare il backtest di portafoglio."
            if n else "Nessuna ipotesi ha superato congiuntamente i criteri statistici di sviluppo e calibrazione. Nessun rendimento di portafoglio dimostrato."))
    make_report(report);jsave(done,report)
    print(report["conclusione"],flush=True)
    print("RISULTATO:",done,flush=True)
    print("RAPPORTO:",OUT/"rapporto_statistico.html",flush=True)
if __name__=="__main__":main()
