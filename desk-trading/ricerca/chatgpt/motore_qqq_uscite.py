#!/usr/bin/env python3
"""Studio delle uscite e del capitale della strategia 95. Solo archivio locale fino al 2023."""
import hashlib
import math
from pathlib import Path
import numpy as np
import motore_qqq as q
from motore_2004_2023 import CAPITAL, RESERVE, FX, FEE, archive_stamp, jsave, write_csv

OUT=Path.home()/"risultati-nasdaq-chatgpt-qqq-uscite"
RULE=("banda",28,1.5)
BASE=dict(durata_min=0,max_operazioni=1,confronto=False)
# Comportamento d'ingresso congelato. Uscite dopo almeno 60 minuti.
POLICIES=[("EOD",0.,0.),("prima_chiusura",30.,0.),("prima_chiusura",60.,0.),
          ("VWAP",0.,0.),("banda",0.,0.),("VWAP_e_banda",0.,0.),
          ("segnale_opposto",0.,0.)]
POLICIES += [("stop",x,0.) for x in (.01,.02,.03)]
POLICIES += [("target",x,0.) for x in (.02,.03,.04)]
POLICIES += [("trailing",a,b) for a,b in ((.01,.01),(.02,.01),(.03,.015),(.04,.02))]
POLICIES += [("stop_e_trailing",.02,.01),("stop_e_trailing",.03,.015)]
SIZES=[("fisso",1.),("fisso",.75),("fisso",.5),("volatilita",.01),("volatilita",.015)]
COSTS=(0,2,5,10)

def hashcode():
    return hashlib.sha256(Path(__file__).read_bytes()+q.code_hash().encode()).hexdigest()

def vol_history(f,lengths):
    # Range percentuale QQQ delle 28 sedute PRECEDENTI, senza prezzi futuri.
    day=np.full(len(lengths),np.nan)
    for d,n in enumerate(lengths):
        if not np.isfinite(f["op"][d]) or f["op"][d]<=0:continue
        hi=f["h"][d,:n];lo=f["l"][d,:n]
        if np.isfinite(hi).sum()<.98*n or np.isfinite(lo).sum()<.98*n:continue
        day[d]=(np.nanmax(hi)-np.nanmin(lo))/f["op"][d]
    v=np.full(len(day),np.nan)
    for d in range(28,len(day)):
        a=day[d-28:d]
        if np.isfinite(a).all() and a.mean()>0:v[d]=a.mean()
    return v

def market(arrays,lengths,f,begin,end):
    signal=q.signal(f,RULE)
    base,quality=q.events(BASE,signal[:,q.SLOTS],arrays,lengths,begin,end)
    upper,lower=q.bands(f,28,1.5)
    vw=f["vw"];c=f["c"]
    return base,quality,dict(vwap=((c<=vw),(c>=vw)),
        band=((c<=upper),(c>=lower)),opposite=(signal<0,signal>0))

def exit_events(policy,base,quality,masks,arrays,lengths):
    mode,a,b=policy;out=[];unresolved=late=0;anticipate=0
    for d,s,p,x0,dur in base:
        n=int(lengths[d]);ent=n-dur
        data=arrays["TQQQ" if s>0 else "SQQQ"][d]
        planned=n
        if mode=="prima_chiusura":
            planned=max(ent+60,n-int(a))
        elif mode!="EOD":
            ix=0 if s>0 else 1
            if mode in ("VWAP","banda","VWAP_e_banda","segnale_opposto"):
                for m0 in q.SLOTS:
                    m=int(m0)
                    if m+1<ent+60 or m+1>=n:continue
                    va=bool(masks["vwap"][ix][d,m]);ba=bool(masks["band"][ix][d,m])
                    triggered={"VWAP":va,"banda":ba,"VWAP_e_banda":va and ba,
                        "segnale_opposto":bool(masks["opposite"][ix][d,m])}[mode]
                    if triggered:planned=m+1;break
            else:
                high=0.
                for m in range(ent,n-1):
                    c=float(data[m,3])
                    if not math.isfinite(c):continue
                    r=c/p-1
                    high=max(high,r)
                    if m+1<ent+60:continue
                    trigger=(mode=="stop" and r<=-a) or (mode=="target" and r>=a)
                    if mode=="trailing":trigger=high>=a and high-r>=b
                    if mode=="stop_e_trailing":trigger=r<=-a or (high>=a and high-r>=b)
                    if trigger:planned=m+1;break
        ex=planned
        while ex<n and not math.isfinite(float(data[ex,0])):ex+=1
        late+=int(ex>planned)
        x=float(data[ex,0]) if ex<n else float(data[n-1,3])
        if not math.isfinite(x) or x<=0:
            x=float("nan");unresolved+=1
        anticipate+=int(ex<n)
        out.append((d,s,p,x,ex-ent,ent))
    return out,dict(quality,uscite_irrisolte=unresolved,uscite_ritardate=late,uscite_anticipate=anticipate)

def lordo(ev,quality,days):
    return q.gross([e[:5] for e in ev],quality,days)

def net(ev, dates, begin, end, size, vols, arrays, bp, yearly=False):
    mode,factor=size
    rate=bp/10000.;fee=FEE if bp else 0.
    cash=peak=CAPITAL;reserve=0.;peak_intr=CAPITAL;dd=dd_intr=0.
    trades=wins=skipped=0;gross_pnl=costs=0.;i=0
    long_pnl=short_pnl=fractions=0.;years={};year_start=CAPITAL
    for d in range(begin,end):
        yr=str(dates[d])[:4]
        y=years.setdefault(yr,dict(anno=yr,sedute=0,operazioni=0,vinte=0,capitale_inizio=year_start))
        y["sedute"]+=1
        if i<len(ev) and ev[i][0]==d:
            _,s,p,x,dur,ent=ev[i];i+=1
            frac=factor if mode=="fisso" else (min(1.,factor/vols[d]) if np.isfinite(vols[d]) and vols[d]>0 else 0.)
            qty=math.floor(max(0.,cash*frac-fee)*FX/(p*(1+rate)))
            if qty<1:
                skipped+=1
            else:
                if not math.isfinite(x):x=0. # stress, configurazione comunque inammissibile
                cost=qty*(p+x)*rate/FX+2*fee;g=qty*(x-p)/FX;profit=g-cost
                # Valore patrimoniale minuto per minuto ai close fino all'uscita.
                a=arrays["TQQQ" if s>0 else "SQQQ"][d,ent:ent+dur,3].astype(float)
                a=a[np.isfinite(a)]
                values=np.r_[cash+reserve+qty*(a-p)/FX-qty*(a+p)*rate/FX-2*fee,
                             cash+reserve+profit]
                peaks=np.maximum.accumulate(np.r_[peak_intr,values])[1:]
                dd_intr=max(dd_intr,float(np.max(1-values/peaks)))
                peak_intr=max(peak_intr,float(peaks[-1]))
                cash+=profit;gross_pnl+=g;costs+=cost
                long_pnl+=profit if s>0 else 0.;short_pnl+=profit if s<0 else 0.
                fractions+=frac;trades+=1;wins+=int(profit>0)
                y["operazioni"]+=1;y["vinte"]+=int(profit>0)
        total=cash+reserve
        transfer=max(0.,total-peak)*RESERVE
        reserve+=transfer;cash-=transfer;peak=max(peak,total);dd=max(dd,1-total/peak)
        y.update(patrimonio=round(total,2),operativo=round(cash,2),riserva=round(reserve,2),
                 rendimento_pct=round(100*(total/y["capitale_inizio"]-1),4))
        if d+1==end or str(dates[d+1])[:4]!=yr:year_start=total
    total=cash+reserve
    result=dict(patrimonio=round(total,2),operativo=round(cash,2),riserva=round(reserve,2),
        annuo_220_pct=round(100*((max(total,0)/CAPITAL)**(220/max(1,end-begin))-1),4),
        drawdown_seduta_pct=round(dd*100,4),drawdown_intraday_close_pct=round(dd_intr*100,4),
        operazioni=trades,vinte=wins,vinte_pct=round(100*wins/max(1,trades),4),
        costo_eur=round(costs,2),utile_lordo_eur=round(gross_pnl,2),
        utile_long_eur=round(long_pnl,2),utile_short_eur=round(short_pnl,2),
        quota_media_pct=round(100*fractions/max(1,trades),2),non_eseguite_capitale=skipped)
    if yearly:result["anno_per_anno"]=list(years.values())
    return result

def fmt(c):
    return f"{c['uscita']} | {c['dimensione']}"

def load_period(start,end):
    dates,lengths,arrays,factor,coverage=q.load(start,end)
    f=q.features(arrays["QQQ"],lengths,factor)
    return dates,lengths,arrays,f,vol_history(f,lengths),coverage

def main():
    if not q.ARCHIVE.is_file():raise SystemExit(f"Archivio mancante: {q.ARCHIVE}")
    OUT.mkdir(parents=True,exist_ok=True)
    stamp=archive_stamp(q.ARCHIVE)
    dates,lengths,arrays,f,vols,coverage=load_period("2010-01-01",q.TRAIN_END)
    common=np.ones(len(dates),bool)
    for sym in q.SYMS:common &= np.isfinite(arrays[sym][:,:,0]).any(axis=1)
    start=int(np.flatnonzero(common)[0]);cut=int(np.searchsorted(dates,q.CUT));end=len(dates)
    base1,qual1,masks=market(arrays,lengths,f,start,cut)
    base2,qual2,_=market(arrays,lengths,f,cut,end)
    rows=[]
    for exit_rule in POLICIES:
        ev1,qe1=exit_events(exit_rule,base1,qual1,masks,arrays,lengths)
        ev2,qe2=exit_events(exit_rule,base2,qual2,masks,arrays,lengths)
        g1=lordo(ev1,qe1,cut-start);g2=lordo(ev2,qe2,end-cut)
        for size in SIZES:
            c=dict(id=len(rows)+1,uscita=list(exit_rule),dimensione=list(size))
            row=dict(configurazione=c,sviluppo_lordo=g1,calibrazione_lordo=g2,supera_lordo=q.passes(g1) and q.passes(g2))
            if row["supera_lordo"] or c["id"]==1:
                n1={f"{k}bp":net(ev1,dates,start,cut,size,vols,arrays,k) for k in COSTS}
                n2={f"{k}bp":net(ev2,dates,cut,end,size,vols,arrays,k) for k in COSTS}
                row.update(sviluppo=n1,calibrazione=n2)
                central=[n1["5bp"],n2["5bp"]]
                row["positivo"]=all(v["annuo_220_pct"]>0 for v in central)
                row["stress_positivo"]=all(v["annuo_220_pct"]>0 for v in (n1["10bp"],n2["10bp"]))
                row["ranking"]=min(v["annuo_220_pct"]-.5*v["drawdown_intraday_close_pct"] for v in central)
            rows.append(row)
            print(f"{c['id']:3} | {fmt(c):55} | lordo {q.format_g(g1)}/{q.format_g(g2)} | 5bp: {row.get('sviluppo',{}).get('5bp',{}).get('annuo_220_pct','scarto')} / {row.get('calibrazione',{}).get('5bp',{}).get('annuo_220_pct','scarto')}",flush=True)
    base=rows[0]
    eligible=[r for r in rows[1:] if r["supera_lordo"] and r.get("positivo")]
    # Due obiettivi predefiniti: migliore equilibrio rendimento/rischio e migliore rendimento.
    risk=max(eligible,key=lambda r:(r["stress_positivo"],r["ranking"])) if eligible else None
    ret=max(eligible,key=lambda r:min(r["sviluppo"]["5bp"]["annuo_220_pct"],r["calibrazione"]["5bp"]["annuo_220_pct"])) if eligible else None
    selected=[base]
    for r in (risk,ret):
        if r and r not in selected:selected.append(r)
    state=dict(versione=hashcode(),archivio=stamp,configurazioni=len(rows),
        periodi=dict(sviluppo=[str(dates[start]),str(dates[cut-1])],calibrazione=[str(dates[cut]),str(dates[-1])],
             verifica=[q.TEST_START,q.TEST_END]),passano_lordo=sum(r["supera_lordo"] for r in rows),
        positive_5bp=sum(r.get("positivo",False) for r in rows),selezionate=selected,
        scelta_rischio=risk["configurazione"]["id"] if risk else None,
        scelta_rendimento=ret["configurazione"]["id"] if ret else None,copertura_ricerca=coverage)
    if stamp!=archive_stamp(q.ARCHIVE):raise ValueError("Archivio cambiato.")
    jsave(OUT/"congelate.json",state);jsave(OUT/"tutte_strategie.json",rows)
    print("CONGELATE PRIMA DEL 2019:",[r["configurazione"]["id"] for r in selected],flush=True)
    del arrays,f,vols,rows,masks
    dates,lengths,arrays,f,vols,coverage=load_period("2018-10-01",q.TEST_END)
    start=int(np.searchsorted(dates,q.TEST_START));end=len(dates)
    base_ev,qual,masks=market(arrays,lengths,f,start,end)
    results=[]
    for r in selected:
        c=r["configurazione"];ev,qe=exit_events(tuple(c["uscita"]),base_ev,qual,masks,arrays,lengths)
        g=lordo(ev,qe,end-start)
        result=dict(**r,verifica_lordo=g)
        print(f"VERIFICA {c['id']}: lordo {q.format_g(g)} | {g['operazioni']} trade | {g['durata_media_min']} min",flush=True)
        if q.passes(g) or c["id"]==1:
            vals={f"{k}bp":net(ev,dates,start,end,c["dimensione"],vols,arrays,k,True) for k in COSTS}
            result["verifica_netto"]=vals
            print("  "+", ".join(f"{k}bp: {v['annuo_220_pct']:+.2f}% annuo, DD intraday {v['drawdown_intraday_close_pct']:.2f}%" for k,v in vals.items()),flush=True)
        else:result["scarto"]="Lordo sotto soglia oppure qualità/numerosità insufficiente."
        results.append(result)
    if stamp!=archive_stamp(q.ARCHIVE):raise ValueError("Archivio cambiato.")
    jsave(OUT/"esito_finale.json",dict(**state,risultati=results,copertura_verifica=coverage,
        sedute_verifica=end-start,criteri=dict(regola_ingresso="identica strategia 95",costi_bp_per_lato=list(COSTS),
            min_lordo_pct=q.EDGE,riserva_pct=33,commissione_eur=FEE,imposte="escluse",
            calo_intraday="Valutazione ai close da un minuto, costi ipotetici di liquidazione, non estremi tick.",
            dimensione_adattiva="min(100%, soglia range QQQ / range medio relativo ultime 28 sedute); se manca storico non opera.",
            uscita="Minimo 60 minuti, controllo a fine barra; prezzo al minuto successivo oppure close programmato.",
            limite="2019–2023 noto da ricerche precedenti: confronto diagnostico, NON nuova prova indipendente. Nessun dato dal 2024.")))
    print("RISULTATO:",OUT/"esito_finale.json")
if __name__=="__main__":main()
