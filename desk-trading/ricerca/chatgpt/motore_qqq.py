#!/usr/bin/env python3
"""Studio offline QQQ -> acquisto TQQQ/SQQQ, esclusivamente archivio 2004-2023."""
import hashlib
import json
import math
import zipfile
from pathlib import Path
import numpy as np
from motore_2004_2023 import (ARCHIVE, CAPITAL, RESERVE, FX, FEE, metadata,
    list_symbols, calendar, read_symbol, split_factors, archive_stamp, jsave, write_csv)

OUT = Path.home() / "risultati-nasdaq-chatgpt-qqq"
SYMS = ("QQQ", "TQQQ", "SQQQ")
COSTS = (0, 2, 5, 10)
EDGE = .10                    # percentuale aritmetica per operazione, prima dei costi
MIN_SAMPLE = 30               # per ciascun periodo, non una frequenza minima
CUT = "2016-01-01"
TRAIN_END = "2018-12-31"
TEST_START = "2019-01-01"
TEST_END = "2023-12-31"
SLOTS = np.arange(29, 360, 30) # 10:00,10:30,...15:30 NY: ultima barra conclusa
BASE = ("banda", 14, 1.0)

def code_hash():
    h=hashlib.sha256()
    for name in ("motore_qqq.py", "motore_2004_2023.py"):
        h.update(Path(__file__).with_name(name).read_bytes())
    return h.hexdigest()

def load(start, end):
    assert end <= TEST_END
    dates, opens, lengths = calendar(start, end)
    with zipfile.ZipFile(ARCHIVE) as z:
        records = metadata(z, end)
        members = list_symbols(z)
        missing = set(SYMS)-set(members)
        if missing: raise ValueError(f"ETF mancanti: {missing}")
        arrays, quality = {}, {}
        for sym in SYMS:
            a, q = read_symbol(z, members[sym], opens, lengths)
            coverage = 100*q["valid"]/max(1,q["expected"])
            q.update(dal=str(dates[q["first"]]) if q["first"]>=0 else None,
                     al=str(dates[q["last"]]) if q["last"]>=0 else None,
                     copertura_pct=coverage)
            arrays[sym], quality[sym] = a, q
            print(f"{sym}: {q['sessions']} sedute, copertura {coverage:.2f}%", flush=True)
        factor = split_factors("QQQ", dates, records)
    return dates, lengths, arrays, factor, quality

def features(a, lengths, factor):
    # Split rettificati per il segnale: fill ETF a prezzi storici effettivi.
    o,h,l,c = (a[:,:,i].astype(np.float64)/factor[:,None] for i in range(4))
    v = a[:,:,4].astype(np.float64)*factor[:,None]
    valid = np.isfinite(c)&np.isfinite(v)&(v>0)
    vol = np.cumsum(np.where(valid,v,0),axis=1)
    weighted = np.cumsum(np.where(valid,(h+l+c)/3*v,0),axis=1)
    count = np.cumsum(valid,axis=1)
    with np.errstate(divide="ignore", invalid="ignore"):
        vw = weighted/vol
        vw = np.where(valid&(count >= .98*np.arange(1,391)[None,:]),vw,np.nan)
    op = o[:,0].copy()
    prev = np.full(len(a),np.nan)
    if len(a)>1:
        prev[1:] = c[np.arange(len(a)-1),lengths[:-1]-1]
    delta = np.abs(c-op[:,None])
    good = np.isfinite(delta)
    cum = np.vstack((np.zeros((1,390)),np.cumsum(np.where(good,delta,0.),axis=0)))
    counts = np.vstack((np.zeros((1,390),int),np.cumsum(good,axis=0)))
    means = {}
    for n in (7,14,28):
        x=np.full(c.shape,np.nan)
        sums=cum[n:-1]-cum[:-n-1]
        cnt=counts[n:-1]-counts[:-n-1]
        # Soltanto le n sedute immediatamente PRECEDENTI; non si inventano i minuti mancanti.
        if len(a)>n: x[n:]=np.where(cnt==n,sums/n,np.nan)
        means[n]=x
    return dict(c=c,h=h,l=l,op=op,prev=prev,vw=vw,means=means)

def bands(f,k,mult):
    width=f["means"][k]*mult
    return np.maximum(f["op"],f["prev"])[:,None]+width, np.minimum(f["op"],f["prev"])[:,None]-width

def signal(f, rule):
    typ,k,x=rule
    c,vw=f["c"],f["vw"]
    above=c>vw;below=c<vw
    if typ=="banda":
        u,l=bands(f,k,x)
        lg=(c>u)&above;sh=(c<l)&below
    elif typ=="momentum":
        ref=np.full(c.shape,np.nan)
        # Al checkpoint di k minuti dall'apertura, riferimento = apertura.
        ref[:,k-1]=f["op"]
        if k<390:
            ref[:,k:]=c[:,:-k]
        with np.errstate(divide="ignore",invalid="ignore"):
            r=c/ref-1
        lg=(r>x)&above;sh=(r<-x)&below
    elif typ=="opening_range":
        # Range iniziale noto solo DOPO la sua conclusione, nessun prezzo futuro.
        high=np.max(f["h"][:,:k],axis=1)
        low=np.min(f["l"][:,:k],axis=1)
        lg=(c>high[:,None]*(1+x))&above
        sh=(c<low[:,None]*(1-x))&below
        lg[:,:k]=False;sh[:,:k]=False
    elif typ=="rientro":
        u,l=bands(f,k,x)
        # Rientro dal movimento estremo rispetto al checkpoint precedente (30 min).
        lg=np.zeros(c.shape,bool);sh=lg.copy()
        lg[:,30:]=(c[:,:-30]<l[:,:-30])&(c[:,30:]>l[:,30:])&(c[:,30:]>c[:,:-30])
        sh[:,30:]=(c[:,:-30]>u[:,:-30])&(c[:,30:]<u[:,30:])&(c[:,30:]<c[:,:-30])
        lg &= np.isfinite(vw); sh &= np.isfinite(vw)
    else: raise ValueError(typ)
    return np.where(lg,1,np.where(sh,-1,0)).astype(np.int8)

def configurations():
    rules = [("banda",n,m) for n in (7,14,28) for m in (.75,1.,1.25,1.5)]
    rules += [("momentum",n,t) for n in (30,60,90) for t in (.001,.002,.003)]
    rules += [("opening_range",n,t) for n in (30,60) for t in (0.,.001,.002)]
    rules += [("rientro",14,m) for m in (.75,1.,1.5)]
    result=[]
    for rule in rules:
        for hold in (60,120,180,0):
            for cap in (1,2):
                result.append(dict(regola=list(rule),durata_min=hold,max_operazioni=cap,
                                   uscita="tempo" if hold else "chiusura",confronto=False))
    for cap in (1,2):
        for check in (30,1):
            result.append(dict(regola=list(BASE),durata_min=0,max_operazioni=cap,
                               uscita=f"rientro_vwap_{check}min",confronto=True))
    for i,c in enumerate(result,1):c["id"]=i
    return result

def description(c):
    kind,n,k=c["regola"]
    val=f"{100*k:.2f}%" if kind in ("momentum","opening_range") else f"x{k:g}"
    return f"{kind} {n} {val} | {c['uscita']} {c['durata_min'] or 'EOD'} | max {c['max_operazioni']}/giorno"

def prepared(f,configs):
    return {rule:signal(f,rule)[:,SLOTS] for rule in dict.fromkeys(tuple(c["regola"]) for c in configs)}

def exits(f, check):
    # La banda viene aggiornata all'orario di uscita usando solo le sedute precedenti.
    u,l=bands(f,14,1.)
    c,vw=f["c"],f["vw"]
    long=(c<=u)|(c<=vw);short=(c>=l)|(c>=vw)
    if check==30:
        keep=np.zeros(390,bool);keep[SLOTS]=True
        long &= keep;short &= keep
    return long,short

def events(config, sig, arrays, lengths, begin, end, exit_masks=None):
    """Genera operazioni indipendentemente da capitale e costi.
    Record interni: (giorno,direzione,prezzo ingresso,prezzo uscita,durata).
    Nessun prezzo viene esportato.
    """
    fills=(arrays["TQQQ"],arrays["SQQQ"])
    out=[];unfilled=0;late=0;unresolved=0
    hold=config["durata_min"];benchmark=config["confronto"]
    cap=config["max_operazioni"]
    for d in range(begin,end):
        size=int(lengths[d]);not_before=0;count=0
        for slot,m0 in enumerate(SLOTS):
            m=int(m0);ent=m+1
            if count>=cap or ent>=size or m<not_before:continue
            if not benchmark and size-ent<(hold or 60):continue
            s=int(sig[d,slot])
            if not s:continue
            a=fills[0 if s>0 else 1]
            p=float(a[d,ent,0])
            if not math.isfinite(p) or p<=0:
                unfilled+=1;continue   # ordine al minuto dopo, non inseguire
            planned=size
            if benchmark:
                mask=exit_masks[0 if s>0 else 1][d,ent:size-1]
                triggered=np.flatnonzero(mask)
                if len(triggered):planned=ent+int(triggered[0])+1
            elif hold:
                planned=ent+hold
            # Se manca l'open di uscita, tentativo ai minuti successivi, poi chiusura programmata.
            ex=planned
            while ex<size and not np.isfinite(a[d,ex,0]):ex+=1
            if ex<size:
                x=float(a[d,ex,0]);late+=int(ex>planned)
            else:
                x=float(a[d,size-1,3]);ex=size
            if not math.isfinite(x) or x<=0:
                unresolved+=1;x=float("nan")
            out.append((d,s,p,x,ex-ent));count+=1;not_before=ex
            if not math.isfinite(x):break
    return out,dict(ingressi_non_eseguiti=unfilled,uscite_ritardate=late,uscite_irrisolte=unresolved)

def gross(ev,quality,days):
    r=np.array([100*(x/p-1) for _,_,p,x,_ in ev if math.isfinite(x)])
    def avg(rs):return round(float(np.mean(rs)),6) if len(rs) else None
    d={**quality,"operazioni":len(ev),"sedute":days,
       "sedute_operate":len({e[0] for e in ev}),
       "durata_media_min":avg([e[4] for e in ev]),
       "lordo_medio_pct":avg(r),"vinte_lorde":int(np.sum(r>0)),
       "long":sum(e[1]>0 for e in ev),"short":sum(e[1]<0 for e in ev)}
    for side,key in ((1,"long"),(-1,"short")):
        d[f"lordo_medio_{key}_pct"]=avg([100*(x/p-1) for _,s,p,x,_ in ev if s==side and math.isfinite(x)])
    return d

def passes(m,minimum=MIN_SAMPLE):
    return (m["operazioni"]>=minimum and m["uscite_irrisolte"]==0 and
            m["lordo_medio_pct"] is not None and m["lordo_medio_pct"]>=EDGE)

def net(ev, dates, begin, end, bp, yearly=False, zero_edge=False):
    # SQQQ e TQQQ sono sempre ACQUISTATI: nessuna vendita allo scoperto/fee borrow.
    rate=bp/10000.;fee=FEE if bp else 0.
    cash=peak=CAPITAL;reserve=0.;peak_trade=CAPITAL;dd=dd_trade=0.
    trades=wins=skipped=0;gross_pnl=cost_eur=0.;i=0
    direction={1:[0,0,0.],-1:[0,0,0.]}
    years={};year_start=CAPITAL
    for d in range(begin,end):
        year=str(dates[d])[:4]
        y=years.setdefault(year,{"anno":year,"sedute":0,"sedute_operate":0,"operazioni":0,"vinte":0,
                                "long":0,"short":0,"minuti_totali":0,"capitale_inizio":year_start})
        y["sedute"]+=1;today=0
        while i<len(ev) and ev[i][0]==d:
            _,s,p,x,dur=ev[i];i+=1
            if not math.isfinite(x):
                # Non inventare un fill: inammissibile. Stress conservativo soltanto.
                x=0.
            if zero_edge:x=p
            qty=math.floor(max(0.,cash-fee)*FX/(p*(1+rate)))
            if qty<1:
                skipped+=1;continue
            g=qty*(x-p)/FX;cost=qty*(x+p)*rate/FX+2*fee
            profit=g-cost;cash+=profit
            gross_pnl+=g;cost_eur+=cost
            trades+=1;today+=1;wins+=int(profit>0)
            dr=direction[s];dr[0]+=1;dr[1]+=int(profit>0);dr[2]+=profit
            y["operazioni"]+=1;y["vinte"]+=int(profit>0);y["long"]+=int(s>0);y["short"]+=int(s<0);y["minuti_totali"]+=dur
            total=cash+reserve;peak_trade=max(peak_trade,total);dd_trade=max(dd_trade,1-total/peak_trade)
        total=cash+reserve
        transfer=max(0.,total-peak)*RESERVE
        reserve+=transfer;cash-=transfer;peak=max(peak,total);dd=max(dd,1-total/peak)
        y["sedute_operate"]+=int(today>0)
        y["patrimonio"]=round(total,2);y["operativo"]=round(cash,2);y["riserva"]=round(reserve,2)
        y["rendimento_pct"]=round(100*(total/y["capitale_inizio"]-1),4) if y["capitale_inizio"]>0 else None
        if d+1==end or str(dates[d+1])[:4]!=year:year_start=total
    total=cash+reserve
    result=dict(patrimonio=round(total,2),operativo=round(cash,2),riserva=round(reserve,2),
         annuo_220_pct=round(100*((max(total,0)/CAPITAL)**(220/max(1,end-begin))-1),4),
         rendimento_totale_pct=round(100*(total/CAPITAL-1),4),
         drawdown_seduta_pct=round(100*dd,4),drawdown_trade_pct=round(100*dd_trade,4),
         operazioni=trades,vinte=wins,vinte_pct=round(100*wins/max(1,trades),4),
         non_eseguite_capitale=skipped,profitto_lordo_eur=round(gross_pnl,2),costi_eur=round(cost_eur,2),
         long=dict(operazioni=direction[1][0],vinte=direction[1][1],utile_netto=round(direction[1][2],2)),
         short=dict(operazioni=direction[-1][0],vinte=direction[-1][1],utile_netto=round(direction[-1][2],2)))
    if yearly:
        for y in years.values():
            y["durata_media_min"]=round(y.pop("minuti_totali")/max(1,y["operazioni"]),2)
            y["capitale_inizio"]=round(y["capitale_inizio"],2)
        result["anno_per_anno"]=list(years.values())
    return result

def format_g(g):
    return "n.d." if g["lordo_medio_pct"] is None else f"{g['lordo_medio_pct']:+.4f}%"

def main():
    if not ARCHIVE.is_file():raise SystemExit(f"Archivio mancante: {ARCHIVE}")
    OUT.mkdir(parents=True,exist_ok=True)
    stamp=archive_stamp(ARCHIVE)
    configs=configurations()
    dates,lengths,arrays,factor,q=load("2010-01-01",TRAIN_END)
    f=features(arrays["QQQ"],lengths,factor);signals=prepared(f,configs)
    masks={k:exits(f,k) for k in (1,30)}
    common=np.ones(len(dates),bool)
    for sym in SYMS:common &= np.isfinite(arrays[sym][:,:,0]).any(axis=1)
    avail=np.flatnonzero(common)
    cut=int(np.searchsorted(dates,CUT))
    if not len(avail) or avail[0]>=cut:raise ValueError("Periodo comune insufficiente prima del 2016.")
    start=int(avail[0])
    rows=[];cost_runs=0;comparisons=[]
    for c in configs:
        s=signals[tuple(c["regola"])]
        mask=masks[int(c["uscita"].split("_")[-1][:-3])] if c["confronto"] else None
        dev,qd=events(c,s,arrays,lengths,start,cut,mask)
        cal,qc=events(c,s,arrays,lengths,cut,len(dates),mask)
        gd=gross(dev,qd,cut-start);gc=gross(cal,qc,len(dates)-cut)
        row=dict(configurazione=c,descrizione=description(c),sviluppo_lordo=gd,calibrazione_lordo=gc,
                 supera_filtro_lordo=passes(gd) and passes(gc))
        print(f"{c['id']:3} | {row['descrizione']:55} | lordo {format_g(gd)} / {format_g(gc)} | n {len(dev)}/{len(cal)}",flush=True)
        if row["supera_filtro_lordo"]:
            dn={f"{k}bp":net(dev,dates,start,cut,k) for k in COSTS}
            cn={f"{k}bp":net(cal,dates,cut,len(dates),k) for k in COSTS};cost_runs+=2*len(COSTS)
            row.update(sviluppo_netto=dn,calibrazione_netto=cn)
            central=[dn["5bp"],cn["5bp"]]
            row["regge_5bp"]=all(m["annuo_220_pct"]>0 for m in central)
            row["regge_10bp"]=all(m["annuo_220_pct"]>0 for m in [dn["10bp"],cn["10bp"]])
            row["ranking"]=min(m["annuo_220_pct"]-.5*m["drawdown_trade_pct"] for m in central)
        rows.append(row)
        if c["confronto"]:comparisons.append(row)
    # I confronti sono predefiniti e riportati anche se non superano il filtro.
    eligible=[r for r in rows if r["supera_filtro_lordo"] and r["regge_5bp"]]
    eligible.sort(key=lambda r:(r["regge_10bp"],r["ranking"]),reverse=True)
    # Un solo candidato principale; quattro confronti fissati prima di aprire la verifica.
    best=eligible[0] if eligible else None
    chosen=([best] if best else []) + [r for r in comparisons if not best or r["configurazione"]["id"]!=best["configurazione"]["id"]]
    periods=dict(sviluppo=[str(dates[start]),str(dates[cut-1])],calibrazione=[str(dates[cut]),str(dates[-1])],
                 verifica=[TEST_START,TEST_END])
    if stamp!=archive_stamp(ARCHIVE):raise ValueError("Archivio cambiato.")
    state=dict(versione=code_hash(),archivio=stamp,periodi=periods,scelta_principale=best["configurazione"]["id"] if best else None,
               selezionate=chosen,configurazioni=len(rows),superano_filtro_lordo=sum(r["supera_filtro_lordo"] for r in rows),
               positive_5bp=len(eligible),backtest_costi_ricerca=cost_runs,copertura_ricerca=q)
    jsave(OUT/"congelate.json",state);jsave(OUT/"tutte_strategie.json",rows)
    csvrows=[]
    for row in rows:
        a,b=row["sviluppo_lordo"],row["calibrazione_lordo"]
        csvrows.append(dict(id=row["configurazione"]["id"],strategia=row["descrizione"],
            lordo_sviluppo_pct=a["lordo_medio_pct"],lordo_calibrazione_pct=b["lordo_medio_pct"],
            trade_sviluppo=a["operazioni"],trade_calibrazione=b["operazioni"],supera_filtro=row["supera_filtro_lordo"],
            netto_sviluppo_5bp=row.get("sviluppo_netto",{}).get("5bp",{}).get("annuo_220_pct"),
            netto_calibrazione_5bp=row.get("calibrazione_netto",{}).get("5bp",{}).get("annuo_220_pct")))
    write_csv(OUT/"strategie_lordo.csv",csvrows)
    print(f"CONGELATE: {len(rows)} strategie, {state['superano_filtro_lordo']} sopra filtro, {len(eligible)} positive a 5bp in entrambi i periodi. Principale: {state['scelta_principale']}",flush=True)
    del arrays,f,signals,masks,rows,eligible,comparisons
    # Verifica: storico dicembre 2018 e novembre solo per inizializzare le finestre, non per operare.
    dates,lengths,arrays,factor,qtest=load("2018-10-01",TEST_END)
    begin=int(np.searchsorted(dates,TEST_START));end=len(dates)
    f=features(arrays["QQQ"],lengths,factor)
    configs=[r["configurazione"] for r in chosen];signals=prepared(f,configs)
    masks={k:exits(f,k) for k in (1,30)}
    results=[]
    for row in chosen:
        c=row["configurazione"];s=signals[tuple(c["regola"])]
        mask=masks[int(c["uscita"].split("_")[-1][:-3])] if c["confronto"] else None
        ev,qe=events(c,s,arrays,lengths,begin,end,mask);g=gross(ev,qe,end-begin)
        by_year=[]
        for year in sorted(set(str(day)[:4] for day in dates[begin:end])):
            start_year=int(np.searchsorted(dates,year+"-01-01"))
            end_year=int(np.searchsorted(dates,str(int(year)+1)+"-01-01"))
            yearly_ev=[e for e in ev if start_year<=e[0]<end_year]
            by_year.append(dict(anno=year,**gross(yearly_ev,dict(uscite_irrisolte=sum(not math.isfinite(e[3]) for e in yearly_ev)),end_year-start_year)))
        result=dict(**row,verifica_lordo=g,verifica_lordo_anno_per_anno=by_year,supera_filtro_verifica=passes(g))
        print(f"VERIFICA {c['id']}: lordo {format_g(g)}, {g['operazioni']} operazioni, {g['durata_media_min']} min",flush=True)
        if passes(g) and (row["supera_filtro_lordo"] or c["confronto"]):
            vals={f"{k}bp":net(ev,dates,begin,end,k,True) for k in COSTS}
            result["verifica_netto"]=vals
            result["vantaggio_zero_5bp"]=net(ev,dates,begin,end,5,zero_edge=True)
            result["obiettivo_25_superato"]=bool(row.get("regge_5bp",False) and vals["5bp"]["annuo_220_pct"]>=25)
            result["positivo_a_tutti_costi"]=all(vals[f"{k}bp"]["annuo_220_pct"]>0 for k in (2,5,10))
            print("  netto annualizzato: "+", ".join(f"{k}bp {vals[f'{k}bp']['annuo_220_pct']:+.2f}%" for k in COSTS),flush=True)
        else:
            result["obiettivo_25_superato"]=False
            result["scarto"]="Filtro lordo o numerosità non superato in ricerca/verifica, oppure uscite irrisolte."
        results.append(result)
    if stamp!=archive_stamp(ARCHIVE):raise ValueError("Archivio cambiato.")
    primary=next((x for x in results if x["configurazione"]["id"]==state["scelta_principale"]),None)
    report=dict(**state,copertura_verifica=qtest,sedute_verifica=end-begin,risultati=results,
        criteri=dict(lordo_min_pct=EDGE,min_operazioni_per_periodo=MIN_SAMPLE,max_operazioni_giorno=2,
             costi_bp_per_lato=list(COSTS),commissione_eur_per_ordine=FEE,commissione_scenario_0bp=0,
             capitale_eur=CAPITAL,riserva_pct=33,usd_per_eur=FX,imposte="escluse",
             segnale="QQQ",strumenti=["TQQQ acquisto long", "SQQQ acquisto per segnale short"],
             esposizione="100% capitale operativo, senza margine; ETF a leva incorporata",
             orari="10:00–15:30 NY ogni 30 minuti, usa close precedente e open successivo; uscita temporale all'open, chiusura programmata all'ultimo close",
             banda="max/min(apertura, chiusura precedente) +/- media assoluta distanza da apertura in punti, split-adjusted, precedenti N sedute tutte disponibili al minuto; niente imputazione",
             confronto="uscite al rientro nella banda dinamica o attraversamento VWAP, senza minimo di 60min; versione checkpoint 30min e versione 1min",
             limite="2019–2023 già consultati in precedenti ricerche; non holdout completamente indipendente. Close finale proxy ordine MOC; se mancante l'uscita è irrisolta. Nessuna quotazione esportata. Costi e FX ipotetici."),
        conclusione=("La strategia principale congelata raggiunge il 25% annualizzato a 5bp, al netto dei costi ipotizzati ma prima delle imposte." if primary and primary["obiettivo_25_superato"] else "Nessuna strategia principale congelata ha dimostrato il 25% annualizzato a 5bp. I confronti sono diagnostici, non selezione a posteriori."))
    jsave(OUT/"esito_finale.json",report)
    print(report["conclusione"]);print("RISULTATO:",OUT/"esito_finale.json")
    print("TUTTE LE STRATEGIE:",OUT/"strategie_lordo.csv")

if __name__=="__main__":main()
