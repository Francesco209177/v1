#!/usr/bin/env python3
"""Strategia 95: diagnosi direzionale e filtri di trend causali. Archivio fino al 2023."""
import hashlib
import math
from pathlib import Path
import numpy as np
import motore_qqq as q
from motore_2004_2023 import CAPITAL, RESERVE, FX, FEE, archive_stamp, jsave

OUT=Path.home()/"risultati-nasdaq-chatgpt-qqq-regimi"
BASE=dict(durata_min=0,max_operazioni=1,confronto=False)
RULE=("banda",28,1.5)
# Il filtro si applica al segnale, prima del fill. Si usano esclusivamente close QQQ
# di sedute già terminate. Tutti i filtri fissati prima di aprire il 2019–2023.
CONFIGS=[("base",0,0.)]
CONFIGS += [("media_short",n,t) for n in (20,50,100,200) for t in (0.,.01,.02)]
CONFIGS += [("media_simmetrica",n,0.) for n in (20,50,100,200)]
CONFIGS += [("momentum_short",n,t) for n in (10,20,60) for t in (0.,.02)]
CONFIGS += [("momentum_simmetrico",n,0.) for n in (10,20,60)]
CONFIGS += [("doppia_media_short",n,0.) for n in (50,200)]
CONFIGS += [("solo_long_confronto",0,0.)]
COSTS=(0,2,5,10)

def hashcode():
    return hashlib.sha256(Path(__file__).read_bytes()+q.code_hash().encode()).hexdigest()

def market(start,end):
    dates,lengths,arrays,factor,cover=q.load(start,end)
    f=q.features(arrays["QQQ"],lengths,factor)
    c=f["c"][np.arange(len(dates)),lengths-1]
    prev=np.r_[np.nan,c[:-1]]
    means={}
    for n in (20,50,100,200):
        means[n]=np.full(len(c),np.nan)
        for d in range(n,len(c)):
            x=c[d-n:d];finite=np.isfinite(x)
            if np.isfinite(prev[d]) and finite.sum()>=math.ceil(.95*n):
                means[n][d]=np.mean(x[finite])
    ratios={}
    for n in (10,20,60):
        x=np.full(len(c),np.nan)
        with np.errstate(divide="ignore",invalid="ignore"):
            x[n+1:]=prev[n+1:]/c[:-n-1]-1
        ratios[n]=x
    ratio_ma={n:prev/avg-1 for n,avg in means.items()}
    trend=dict(close=c,prev=prev,means=means,mom=ratios,ma=ratio_ma)
    sig=q.signal(f,RULE)[:,q.SLOTS]
    return dates,lengths,arrays,trend,sig,cover

def filter_signals(sig,trend,rule):
    kind,n,t=rule
    if kind=="base":return sig
    if kind=="solo_long_confronto":return np.where(sig>0,sig,0).astype(np.int8)
    if kind.startswith("media"):
        v=trend["ma"][n]
    elif kind.startswith("momentum"):
        v=trend["mom"][n]
    else:
        # Segnale short bloccato soltanto se prezzo sopra media lenta e
        # media rapida (20 o 50) sopra media lenta: un trend rialzista confermato.
        fast=trend["means"][20 if n==50 else 50];slow=trend["means"][n]
        p=trend["prev"]
        valid=np.isfinite(fast)&np.isfinite(slow)&np.isfinite(p)
        bullish=(p>slow)&(fast>slow)
        return np.where((sig>0)|((sig<0)&(valid&~bullish)[:,None]),sig,0).astype(np.int8)
    valid=np.isfinite(v)
    # Le long restano invariate nei filtri short. Si rivaluta al checkpoint
    # successivo se un ingresso è bloccato, sempre max 1 trade/seduta.
    if kind.endswith("short"):
        keep=(sig>0)|((sig<0)&(valid&(v<=t))[:,None])
    else:
        keep=((sig>0)&(valid&(v>=0))[:,None])|((sig<0)&(valid&(v<=0))[:,None])
    return np.where(keep,sig,0).astype(np.int8)

def trades(rule,sig,trend,arrays,lengths,b,e):
    return q.events(BASE,filter_signals(sig,trend,rule),arrays,lengths,b,e)

def valid(g,rule):
    if not q.passes(g):return False
    if rule[0]=="solo_long_confronto":return True
    return g["long"]>=10 and g["short"]>=10

def diag(ev,dates,trend,begin,end):
    """Aggregati annuali e per regime, nessun prezzo o trade individuale esportato.
    P&L in EUR a 5bp con capitale e riserva simulati in modo identico alla strategia 95.
    """
    rate=.0005;cash=peak=CAPITAL;reserve=0.;i=0
    years={};groups={};by_hours={};long_short={}
    def add(acc,r,pnl,cost):
        acc["operazioni"]+=1;acc["vinte_lorde"]+=int(r>0);acc["vinte_nette"]+=int(pnl>0)
        acc["somma_rendimenti_lordi_pct"]+=r;acc["utile_netto_eur"]+=pnl;acc["costi_eur"]+=cost
    def empty():
        return dict(operazioni=0,vinte_lorde=0,vinte_nette=0,somma_rendimenti_lordi_pct=0.,
                    utile_netto_eur=0.,costi_eur=0.)
    def regime(v):
        return "sopra" if v>0 else "sotto" if v<=0 else "n.d."
    for d in range(begin,end):
        year=str(dates[d])[:4]
        if year not in years:
            years[year]=dict(anno=year,inizio=trend["prev"][d],fine=None,long=empty(),short=empty(),sedute=0)
        yr=years[year];yr["sedute"]+=1
        c=trend["close"][d]
        if np.isfinite(c):yr["fine"]=float(c)
        while i<len(ev) and ev[i][0]==d:
            _,s,p,x,dur=ev[i];i+=1
            if not math.isfinite(x):continue
            qty=math.floor(max(0.,cash-FEE)*FX/(p*(1+rate)))
            if qty<1:continue
            cost=qty*(x+p)*rate/FX+2*FEE
            pnl=qty*(x-p)/FX-cost;ret=100*(x/p-1);cash+=pnl
            side="long" if s>0 else "short"
            add(yr[side],ret,pnl,cost)
            add(long_short.setdefault(side,empty()),ret,pnl,cost)
            for n in (20,50,100,200):
                key=f"{year}|{side}|SMA{n}|{regime(trend['ma'][n][d])}"
                add(groups.setdefault(key,empty()),ret,pnl,cost)
            # La strategia base chiude a fine seduta, durata lunga = ingresso precoce.
            # Classi per tempo residuo, valide anche nelle sedute corte.
            key=f"{year}|{side}|{'oltre_4h' if dur>=240 else 'entro_4h'}"
            add(by_hours.setdefault(key,empty()),ret,pnl,cost)
        total=cash+reserve;transfer=max(0.,total-peak)*RESERVE
        reserve+=transfer;cash-=transfer;peak=max(peak,total)
    def finish(v):
        n=v["operazioni"];r=v.pop("somma_rendimenti_lordi_pct")
        v["lordo_medio_pct"]=round(r/n,6) if n else None
        v["utile_netto_eur"]=round(v["utile_netto_eur"],2);v["costi_eur"]=round(v["costi_eur"],2)
        return v
    for yr in years.values():
        a,b=yr.pop("inizio"),yr.pop("fine")
        yr["QQQ_rendimento_prezzo_pct"]=round(100*(b/a-1),4) if b is not None and np.isfinite(a) and a>0 else None
        finish(yr["long"]);finish(yr["short"])
    return dict(annuale=list(years.values()),per_regime={k:finish(v) for k,v in groups.items()},
                per_durata={k:finish(v) for k,v in by_hours.items()},
                direzioni={k:finish(v) for k,v in long_short.items()},patrimonio_ricostruito=round(cash+reserve,2))

def main():
    if not q.ARCHIVE.is_file():raise SystemExit(f"Archivio mancante: {q.ARCHIVE}")
    OUT.mkdir(parents=True,exist_ok=True)
    stamp=archive_stamp(q.ARCHIVE)
    dates,lengths,arrays,trend,sig,cover=market("2010-01-01",q.TRAIN_END)
    common=np.isfinite(trend["ma"][200])
    for sym in q.SYMS:common &= np.isfinite(arrays[sym][:,:,0]).any(axis=1)
    first=np.flatnonzero(common);cut=int(np.searchsorted(dates,q.CUT));end=len(dates)
    if not len(first) or first[0]>=cut:raise ValueError("Periodo comune insufficiente per SMA200.")
    begin=int(first[0])
    rows=[]
    for j,c in enumerate(CONFIGS,1):
        a,qa=trades(c,sig,trend,arrays,lengths,begin,cut)
        b,qb=trades(c,sig,trend,arrays,lengths,cut,end)
        g1=q.gross(a,qa,cut-begin);g2=q.gross(b,qb,end-cut)
        ok=valid(g1,c) and valid(g2,c)
        row=dict(id=j,filtro=list(c),sviluppo_lordo=g1,calibrazione_lordo=g2,passa_lordo=ok)
        if ok or j==1:
            n1={f"{k}bp":q.net(a,dates,begin,cut,k) for k in COSTS}
            n2={f"{k}bp":q.net(b,dates,cut,end,k) for k in COSTS}
            central=[n1["5bp"],n2["5bp"]]
            row.update(sviluppo=n1,calibrazione=n2,positivo=all(v["annuo_220_pct"]>0 for v in central),
                 ranking=min(v["annuo_220_pct"]-.5*v["drawdown_trade_pct"] for v in central),
                 stress_positivo=all(v["annuo_220_pct"]>0 for v in (n1["10bp"],n2["10bp"])))
        rows.append(row)
        print(f"{j:2} {str(c):42} LORDO {q.format_g(g1)}/{q.format_g(g2)} | 5bp {row.get('sviluppo',{}).get('5bp',{}).get('annuo_220_pct','scarto')} / {row.get('calibrazione',{}).get('5bp',{}).get('annuo_220_pct','scarto')}",flush=True)
    eligible=[r for r in rows[1:-1] if r["passa_lordo"] and r.get("positivo")]
    best_ret=max(eligible,key=lambda r:min(r["sviluppo"]["5bp"]["annuo_220_pct"],r["calibrazione"]["5bp"]["annuo_220_pct"])) if eligible else None
    best_risk=max(eligible,key=lambda r:(r["stress_positivo"],r["ranking"])) if eligible else None
    selected=[rows[0]]
    for r in (best_ret,best_risk,rows[-1]):
        if r and r not in selected:selected.append(r)
    state=dict(versione=hashcode(),archivio=stamp,configurazioni=len(rows),
        periodi=dict(sviluppo=[str(dates[begin]),str(dates[cut-1])],calibrazione=[str(dates[cut]),str(dates[-1])],
             verifica=[q.TEST_START,q.TEST_END]),passano_lordo=sum(r["passa_lordo"] for r in rows),
        positive_5bp=len(eligible),scelta_rendimento=best_ret["id"] if best_ret else None,
        scelta_rischio=best_risk["id"] if best_risk else None,selezionate=selected)
    if stamp!=archive_stamp(q.ARCHIVE):raise ValueError("Archivio cambiato.")
    jsave(OUT/"congelate.json",state);jsave(OUT/"tutte_strategie.json",rows)
    print("CONGELATE:",[r["id"] for r in selected],flush=True)
    del arrays,dates,lengths,trend,sig,rows,eligible
    dates,lengths,arrays,trend,sig,cover=market("2017-10-01",q.TEST_END)
    begin=int(np.searchsorted(dates,q.TEST_START));end=len(dates);results=[]
    for r in selected:
        c=tuple(r["filtro"]);ev,qe=trades(c,sig,trend,arrays,lengths,begin,end)
        g=q.gross(ev,qe,end-begin);result=dict(**r,verifica_lordo=g)
        print(f"VERIFICA {r['id']} {c}: LORDO {q.format_g(g)}, n={g['operazioni']}, long={g['long']}, short={g['short']}",flush=True)
        if valid(g,c) or r["id"]==1:
            vals={f"{k}bp":q.net(ev,dates,begin,end,k,True) for k in COSTS};result["verifica_netto"]=vals
            d=diag(ev,dates,trend,begin,end)
            if qe["uscite_irrisolte"]==0 and abs(d["patrimonio_ricostruito"]-vals["5bp"]["patrimonio"])>.011:
                raise ValueError("Riconciliazione diagnostica non riuscita.")
            result["diagnosi"]=d
            print("  "+", ".join(f"{k}bp {v['annuo_220_pct']:+.2f}% annuo, DD {v['drawdown_trade_pct']:.2f}%" for k,v in vals.items()),flush=True)
            for y in d["annuale"]:
                lg,sh=y["long"],y["short"]
                print(f"  {y['anno']} QQQ {y['QQQ_rendimento_prezzo_pct']}% | long {lg['operazioni']} op, lordo {lg['lordo_medio_pct']}%, netto EUR {lg['utile_netto_eur']} | short {sh['operazioni']} op, lordo {sh['lordo_medio_pct']}%, netto EUR {sh['utile_netto_eur']}",flush=True)
        else:result["scarto"]="Filtro lordo o numerosità non superato."
        results.append(result)
    if stamp!=archive_stamp(q.ARCHIVE):raise ValueError("Archivio cambiato.")
    jsave(OUT/"esito_finale.json",dict(**state,risultati=results,copertura_verifica=cover,sedute_verifica=end-begin,
        criteri=dict(ingresso="95, stesso EOD, 100% capitale, 1 trade al giorno, riserva 33%",
         filtro="Trend QQQ da close fino al giorno precedente; SMA con >=95% osservazioni. Nessun uso del giorno in corso.",
         confronto="Solo long è diagnostico, NON selezionabile come nuova strategia principale.",
         costi_bp=list(COSTS),imposte="escluse",
         limite="Ipotesi formulata DOPO aver visto 2019-2023, perciò la verifica è retrospettiva e non indipendente. Nessun dato dal 2024.")))
    print("RISULTATO:",OUT/"esito_finale.json")
if __name__=="__main__":main()
