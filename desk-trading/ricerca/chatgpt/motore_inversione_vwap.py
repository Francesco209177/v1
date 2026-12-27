#!/usr/bin/env python3
"""Ultimo studio: inversione confermata dopo eccesso intraday, uscita verso VWAP.
Solo archivio 2004–2023. Usa il medesimo motore di capitale/costi/grafici.
"""
import os
for k in ("OMP_NUM_THREADS","OPENBLAS_NUM_THREADS","MKL_NUM_THREADS","NUMBA_NUM_THREADS"):
    os.environ.setdefault(k,"4")
import hashlib,json
from pathlib import Path
import numpy as np
import motore_forza_relativa as r
from motore_2004_2023 import ARCHIVE,CAPITAL,RESERVE,FX,FEE,SHORT_BPS,HAS_NUMBA,njit,archive_stamp,jsave

OUT=Path.home()/"risultati-nasdaq-chatgpt-inversione"
RULES=tuple((w,t,p) for w in (30,60) for t in (.01,.015,.02) for p in (.25,.40))
REFS=tuple(dict(regola=8,hold=1,profilo=i,port=0) for i in (0,3,4))
SLOTS=r.SLOTS.copy()
BASE_HASH=r.code_hash
FINANCIAL_REPORT=r.report_html

def code_hash():
    return hashlib.sha256(Path(__file__).read_bytes()+BASE_HASH().encode()).hexdigest()

def vwap(a):
    # VWAP con prezzi nominali: split non avviene durante la seduta.
    h,l,c,v=(a[:,:,i].astype(np.float64) for i in (1,2,3,4))
    valid=np.isfinite(c)&np.isfinite(v)&(v>0)
    with np.errstate(divide="ignore",invalid="ignore"):
        vw=np.cumsum(np.where(valid,(h+l+c)*v/3.,0.),axis=1)/np.cumsum(np.where(valid,v,0.),axis=1)
    return np.where(valid&(np.cumsum(valid,axis=1)>=.98*np.arange(1,391)[None,:]),vw,np.nan)

def features(a,lengths,factors):
    # Rendimento dalla apertura non attraversa frazionamenti; rettifica
    # comunque tutta la seduta nello stesso modo per il segnale.
    c=a[:,:,3].astype(np.float64)/factors[:,None]
    o=a[:,0,0].astype(np.float64)/factors
    vw=vwap(a)/factors[:,None]
    with np.errstate(divide="ignore",invalid="ignore"):
        ret=c/o[:,None]-1.;gap=c/vw-1.
    return dict(close=c,ret=ret,gap=gap)

def signals(a,f,market,lengths):
    rel=f["ret"]-market["ret"];gap=f["gap"];c=f["close"]
    raw=a[:,:,3].astype(np.float64);vol=a[:,:,4].astype(np.float64)
    good=np.isfinite(raw)&np.isfinite(vol)&(raw>0)&(vol>0)
    dollar=np.c_[np.zeros(len(a)),np.cumsum(np.where(good,raw*vol,0.),axis=1)]
    count=np.c_[np.zeros(len(a)),np.cumsum(good,axis=1)]
    liquid=(dollar[:,SLOTS+1]-dollar[:,SLOTS-29]>=30*100_000)&(count[:,SLOTS+1]-count[:,SLOTS-29]>=29)&(raw[:,SLOTS]>=5.)
    liquid &= lengths[:,None]-(SLOTS[None,:]+1)>=60
    # 20 sedute PRECEDENTI, nessun minuto del giorno corrente per la scala.
    scale=np.maximum(r.prior_scale(rel[:,SLOTS]),.002)
    now=rel[:,SLOTS];g=gap[:,SLOTS]
    with np.errstate(divide="ignore",invalid="ignore"):
        ten=c[:,SLOTS]/c[:,SLOTS-10]-1.
    dr=now-rel[:,SLOTS-10]
    # Conferma: prezzo e relativo si muovono verso VWAP; rimane un margine
    # minimo dello 0,35% fra prezzo del segnale e VWAP.
    longbase=liquid&np.isfinite(scale)&(g<=-.0035)&(now<-.002)&(ten>=.001)&(dr>=.001)
    shortbase=liquid&np.isfinite(scale)&(g>=.0035)&(now>.002)&(ten<=-.001)&(dr<=-.001)
    scores=np.full((len(RULES),len(a),len(SLOTS)),-np.inf,np.float32)
    sides=np.zeros(scores.shape,np.int8)
    peaks={}
    for w in (30,60):
        high=np.full(now.shape,np.nan);low=np.full(now.shape,np.nan)
        for j,m in enumerate(SLOTS):
            if m+1<w:continue
            # Eccesso nelle 30/60 min precedenti; esclusi gli ultimi 10
            # minuti utilizzati per confermare il rientro. Estremo misurato
            # su barre già concluse, non sul massimo/minimo futuro.
            a1=int(m-w+1);b1=int(m-9)
            x=rel[:,a1:b1];vg=gap[:,a1:b1];pr=f["ret"][:,a1:b1]
            obs=np.isfinite(x)&np.isfinite(vg)&np.isfinite(pr)
            enough=obs.sum(axis=1)>=w-11
            hi=np.max(np.where(obs&(vg>=.005)&(pr>0),x,-np.inf),axis=1)
            lo=np.min(np.where(obs&(vg<=-.005)&(pr<0),x,np.inf),axis=1)
            high[:,j]=np.where(enough&np.isfinite(hi),hi,np.nan)
            low[:,j]=np.where(enough&np.isfinite(lo),lo,np.nan)
        peaks[w]=(high,low)
    for i,(w,th,fraction) in enumerate(RULES):
        hi,lo=peaks[w]
        lg=longbase&(lo<=-th)&(-lo>=1.5*scale)&(now-lo>=np.maximum(.0025,-fraction*lo))
        sh=shortbase&(hi>=th)&(hi>=1.5*scale)&(hi-now>=np.maximum(.0025,fraction*hi))
        # Ranking: margine residuo verso VWAP normalizzato per la consueta
        # dispersione relativa; non ordina sulla performance successiva.
        side=np.where(lg,1,np.where(sh,-1,0));sides[i]=side
        scores[i]=np.where((side!=0)&np.isfinite(scale),np.abs(g)/scale,-np.inf)
    return scores,sides

@njit(cache=True)
def _fill(a,vw,lengths,can,slots,stops,holds):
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
                vwap_exit=n+1
                for m in range(ent,n):
                    c=np.float64(a[d,m,3])
                    z=np.float64(a[d,m,2] if s>0 else a[d,m,1])
                    if np.isfinite(z):
                        adverse=s*(p-z)/p
                        while k<P and adverse>=stops[k]:
                            first[k]=m+1;k+=1
                    # Target dinamico, confermato dalla chiusura del minuto.
                    # Non presume un fill ideale al VWAP: esce al prossimo open.
                    if np.isfinite(c) and np.isfinite(vw[d,m]) and s*(c-vw[d,m])>=0:
                        vwap_exit=m+1;break
                for hi in range(H):
                    planned=n if holds[hi]==0 else min(n,ent+holds[hi])
                    planned=min(planned,vwap_exit)
                    for k in range(P):
                        col=hi*P+k;end=min(planned,int(first[k]))
                        if first[k]<=planned:hit[ix,col,d,j]=1
                        while end<n and not np.isfinite(a[d,end,0]):end+=1
                        z=a[d,end,0] if end<n else a[d,n-1,3]
                        if np.isfinite(z) and z>0:px[ix,col,d,j]=z
                        ex[ix,col,d,j]=end
    return entry,px,ex,hit

def fill(a,lengths,can,slots,stops,holds):
    return _fill(a,vwap(a),lengths,can,slots,stops,holds)

def describe(c):
    w,t,p=RULES[c["regola"]];h=r.HOLDS[c["hold"]];s,b=r.PROFILES[c["profilo"]];pos,cap=r.PORTS[c["port"]]
    return (f"inversione {w} min, eccesso relativo {100*t:g}%, rientro {100*p:g}%, "
            f"target VWAP, durata max {'chiusura' if h==0 else str(h)+' min'}, "
            f"stop {100*r.STOPS[s]:g}%, rischio {100*b:g}%, {pos} simultanee/{cap} al giorno")

def configure():
    # I motori condivisi sono importati solo per calcoli in questo processo.
    # Non modifica i file né i risultati di studi precedenti.
    r.OUT=OUT;r.RULES=RULES;r.REFS=REFS
    r.market_features=features;r.relative_signals=signals;r.fill_relative=fill
    r.describe=describe

def main():
    if not HAS_NUMBA:raise SystemExit("Attiva la .venv del progetto con numba installato.")
    if not ARCHIVE.is_file():raise SystemExit(f"Archivio mancante: {ARCHIVE}")
    configure();OUT.mkdir(parents=True,exist_ok=True)
    stamp=archive_stamp(ARCHIVE);frozen=OUT/"congelate.json"
    if (OUT/"esito_finale.json").is_file():print("Risultato gia' presente:",OUT/"esito_finale.json");return
    if frozen.is_file():
        state=json.loads(frozen.read_text())
        if state["versione"]!=code_hash() or state["archivio"]!=stamp:raise SystemExit("Archivio o codice cambiati dopo la ricerca.")
    else:
        state=r.train();state.update(versione=code_hash(),archivio=stamp)
        if stamp!=archive_stamp(ARCHIVE):raise ValueError("Archivio cambiato.")
        jsave(frozen,state)
    val=r.verify(state)
    if stamp!=archive_stamp(ARCHIVE):raise ValueError("Archivio cambiato.")
    report=dict(**state,**val,criteri=dict(capitale=CAPITAL,riserva_pct=33,leva=False,strumenti="Tutte le azioni; QQQ solo confronto.",
        segnale="Eccesso del titolo vs QQQ dall'apertura nelle precedenti 30/60 min, fuori dagli ultimi 10 min. Soglia 1/1.5/2 punti percentuali, almeno 1.5x la dispersione media relativa nelle 20 sedute precedenti; rientro 25/40%, minimo 0.25 punti percentuali, conferma negli ultimi 10 min di prezzo e forza relativa. Margine residuo verso VWAP >=0.35%.",
        entrata="Open minuto successivo, ogni 30 minuti dal 10:00 NY. Short dopo eccesso positivo, long dopo eccesso negativo. Nessun ingresso con meno di 60 minuti alla chiusura.",
        uscita="Primo close che raggiunge VWAP, uscita al prossimo open; oppure stop dal primo minuto, prossimo open; comunque dopo 60/120 min o alla chiusura. Target e stop possono anticipare la durata massima. Nessun overnight.",
        rischio="Budget allo stop teorico 0.75/1/1.5/2%, costi inclusi; nessun limite garantito. Una o due operazioni al giorno, al massimo due simultanee (una per lato); esposizione senza leva aggiuntiva.",
        riserva="33% incremento massimo storico patrimonio a fine seduta, non reinvestito.",costi_per_lato_bp=list(r.COSTS),commissione_eur=FEE,short_extra_bp=SHORT_BPS,
        screening="Lordo >=0.10% standard e stress, >=30 trade, >=10 per verso, zero uscite irrisolte in ciascun periodo; confronti fissi anche se falliscono.",
        limiti="Prezzi con split corretti, costi e FX ipotetici, nessuna garanzia prestito azioni o fill; imposte escluse. Membri attuali: survivorship bias. Fine seduta senza prezzo: invalido, stress prudenziale. 2019–2023 gia' consultato in studi precedenti, non nuovo holdout indipendente. Nessun dato dal 2024.",
        grafici="Lordo e costi misurati sullo stesso percorso patrimoniale, stesso scenario costo. Quote mensili/annuali in EUR; lordo meno costi = netto."),
        conclusione="Almeno una configurazione congelata supera 25% annualizzato a 5bp prima delle imposte." if any(x["obiettivo_25_superato"] for x in val["risultati"]) else "Nessuna configurazione congelata ha dimostrato il 25% annualizzato a 5bp nel confronto 2019–2023.")
    FINANCIAL_REPORT(report)
    htmlfile=OUT/"grafici.html"
    htmlfile.write_text(htmlfile.read_text(encoding="utf-8").replace("Forza relativa Nasdaq","Inversione VWAP Nasdaq").replace("Forza relativa rispetto a QQQ","Inversione confermata verso VWAP"),encoding="utf-8")
    jsave(OUT/"esito_finale.json",report)
    print(report["conclusione"],flush=True);print("RISULTATO:",OUT/"esito_finale.json")
    print("GRAFICI:",OUT/"grafici.html")
if __name__=="__main__":main()
