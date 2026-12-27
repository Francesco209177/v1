#!/usr/bin/env python3
"""Strategia 95+21: stop dal primo minuto e dimensionamento per perdita obiettivo.
Ricerca fino al 2018, confronto 2019–2023. Non apre archivi di controllo.
"""
import hashlib
import math
from pathlib import Path
import numpy as np
import motore_qqq as q
import motore_qqq_regimi as reg
from motore_2004_2023 import CAPITAL, RESERVE, FX, FEE, archive_stamp, jsave

OUT=Path.home()/"risultati-nasdaq-chatgpt-qqq-perdite"
RULE=("momentum_short",20,.02)
STOPS=(.005,.0075,.01,.015,.02,.03,.04)
BUDGETS=(.01,.015,.02)
COSTS=(0,2,5,10)
CONFIGS=[(0.,0.)]+[(s,b) for s in STOPS for b in BUDGETS]

def code_hash():
    return hashlib.sha256(Path(__file__).read_bytes()+reg.hashcode().encode()).hexdigest()

def stopped_events(base,quality,arrays,lengths,stop):
    # Entry identico alla 95+21. Lo stop è attivo già nella barra di ingresso.
    # Appena la barra chiusa ha avuto low <= soglia, uscita all'open successivo.
    # Nessuna ipotesi ottimistica di fill esattamente sullo stop.
    out=[];unresolved=late=0;hits=0
    for d,s,p,x0,dur in base:
        n=int(lengths[d]);ent=n-dur
        a=arrays["TQQQ" if s>0 else "SQQQ"][d]
        planned=n;hit=False;threshold=p*(1-stop)
        if stop:
            found=np.flatnonzero(np.isfinite(a[ent:n,2])&(a[ent:n,2]<=threshold))
            if len(found):planned=ent+int(found[0])+1;hit=True
        ex=planned
        while ex<n and not np.isfinite(a[ex,0]):ex+=1
        late+=int(ex>planned)
        x=float(a[ex,0]) if ex<n else float(a[n-1,3])
        if not math.isfinite(x) or x<=0:
            unresolved+=1;x=float("nan")
        stressed=min(x,threshold) if hit and math.isfinite(x) else x
        out.append((d,s,p,x,ex-ent,ent,hit,stressed))
        hits+=int(hit)
    return out,dict(quality,uscite_irrisolte=unresolved,uscite_ritardate=late,stop_attivati=hits)

def gross(ev,quality,days,stress=False):
    return q.gross([(d,s,p,z if stress else x,dur) for d,s,p,x,dur,ent,hit,z in ev],quality,days)

def net(ev, dates, begin, end, stop, budget, arrays, bp, yearly=False,stress=False):
    rate=bp/10000.;fee=FEE if bp else 0.
    cash=peak=peak_intr=CAPITAL;reserve=0.;dd=ddi=0.;i=0
    wins=trades=skipped=hit_count=exceed=long_n=short_n=0
    win_sum=loss_sum=costs=gross_eur=0.;worst=worst_pct=0.;durations=[];exposure=0.
    years={};year_start=CAPITAL
    for d in range(begin,end):
        year=str(dates[d])[:4]
        y=years.setdefault(year,dict(anno=year,sedute=0,operazioni=0,vinte=0,
                 perdita_massima_eur=0.,capitale_inizio=year_start))
        y["sedute"]+=1
        if i<len(ev) and ev[i][0]==d:
            _,s,p,x,dur,ent,hit,z=ev[i];i+=1
            if stress:x=z
            if not math.isfinite(x):x=0. # penalità, qualità comunque non valida
            qty=math.floor(max(0.,cash-fee)*FX/(p*(1+rate)))
            # Perdita teorica al prezzo dello stop INCLUDE costi entrata/uscita.
            # Il budget è quota del capitale operativo, non della riserva.
            target=cash*budget
            if stop:
                risk_per_share=p*(stop+rate*(2-stop))/FX
                qty=min(qty,math.floor(max(0.,target-2*fee)/risk_per_share))
            if qty<1:
                skipped+=1
            else:
                g=qty*(x-p)/FX;cost=qty*(p+x)*rate/FX+2*fee;profit=g-cost
                a=arrays["TQQQ" if s>0 else "SQQQ"][d,ent:ent+dur,3].astype(float)
                a=a[np.isfinite(a)]
                values=np.r_[cash+reserve+qty*(a-p)/FX-qty*(a+p)*rate/FX-2*fee,
                             cash+reserve+profit]
                peaks=np.maximum.accumulate(np.r_[peak_intr,values])[1:]
                ddi=max(ddi,float(np.max(1-values/peaks)));peak_intr=max(peak_intr,float(peaks[-1]))
                if profit<0:
                    worst=max(worst,-profit);worst_pct=max(worst_pct,-100*profit/cash)
                    y["perdita_massima_eur"]=max(y["perdita_massima_eur"],-profit)
                    loss_sum-=profit
                    exceed+=int(stop>0 and -profit>target+1.e-6)
                if profit>0:win_sum+=profit
                exposure+=qty*p/FX/cash
                cash+=profit;gross_eur+=g;costs+=cost
                trades+=1;wins+=int(profit>0);hit_count+=int(hit);durations.append(dur)
                long_n+=int(s>0);short_n+=int(s<0)
                y["operazioni"]+=1;y["vinte"]+=int(profit>0)
        total=cash+reserve
        transfer=max(0.,total-peak)*RESERVE
        reserve+=transfer;cash-=transfer;peak=max(peak,total);dd=max(dd,1-total/peak)
        y.update(patrimonio=round(total,2),operativo=round(cash,2),riserva=round(reserve,2),
                 rendimento_pct=round(100*(total/y["capitale_inizio"]-1),4))
        if d+1==end or str(dates[d+1])[:4]!=year:year_start=total
    total=cash+reserve
    result=dict(patrimonio=round(total,2),operativo=round(cash,2),riserva=round(reserve,2),
        annuo_220_pct=round(100*((max(total,0)/CAPITAL)**(220/max(1,end-begin))-1),4),
        drawdown_seduta_pct=round(100*dd,4),drawdown_intraday_close_pct=round(100*ddi,4),
        operazioni=trades,vinte=wins,vinte_pct=round(100*wins/max(1,trades),4),
        long=long_n,short=short_n,stop=hit_count,costi_eur=round(costs,2),utile_lordo_eur=round(gross_eur,2),
        perdita_massima_eur=round(worst,2),perdita_massima_pct_operativo=round(worst_pct,4),
        perdite_oltre_obiettivo=exceed if stop else None,quota_media_pct=round(100*exposure/max(1,trades),2),
        durata_media_min=round(float(np.mean(durations)),2) if durations else None,
        non_eseguite_capitale=skipped,profit_factor=round(win_sum/loss_sum,5) if loss_sum>0 else None)
    if yearly:
        for y in years.values():y["perdita_massima_eur"]=round(y["perdita_massima_eur"],2)
        result["anno_per_anno"]=list(years.values())
    return result

def central(row,p):
    return row[p]["5bp"]

def main():
    if not q.ARCHIVE.is_file():raise SystemExit(f"Archivio mancante: {q.ARCHIVE}")
    OUT.mkdir(parents=True,exist_ok=True)
    stamp=archive_stamp(q.ARCHIVE)
    dates,lens,arrays,trend,sig,cover=reg.market("2010-01-01",q.TRAIN_END)
    common=np.isfinite(trend["ma"][200])
    for sym in q.SYMS:common &= np.isfinite(arrays[sym][:,:,0]).any(axis=1)
    begin=int(np.flatnonzero(common)[0]);cut=int(np.searchsorted(dates,q.CUT));end=len(dates)
    base1,qual1=reg.trades(RULE,sig,trend,arrays,lens,begin,cut)
    base2,qual2=reg.trades(RULE,sig,trend,arrays,lens,cut,end)
    rows=[]
    for j,(stop,budget) in enumerate(CONFIGS,1):
        a,qa=stopped_events(base1,qual1,arrays,lens,stop)
        b,qb=stopped_events(base2,qual2,arrays,lens,stop)
        g1=gross(a,qa,cut-begin);g2=gross(b,qb,end-cut)
        gs1=gross(a,qa,cut-begin,True);gs2=gross(b,qb,end-cut,True)
        ok=all(q.passes(g) for g in (g1,g2,gs1,gs2))
        row=dict(id=j,stop_pct=100*stop,rischio_pct_operativo=100*budget,
            sviluppo_lordo=g1,calibrazione_lordo=g2,sviluppo_lordo_stress=gs1,calibrazione_lordo_stress=gs2,
            supera_lordo=ok)
        if ok or j==1:
            n1={f"{k}bp":net(a,dates,begin,cut,stop,budget,arrays,k) for k in COSTS}
            n2={f"{k}bp":net(b,dates,cut,end,stop,budget,arrays,k) for k in COSTS}
            stress1=net(a,dates,begin,cut,stop,budget,arrays,5,stress=True)
            stress2=net(b,dates,cut,end,stop,budget,arrays,5,stress=True)
            row.update(sviluppo=n1,calibrazione=n2,sviluppo_stress=stress1,calibrazione_stress=stress2)
            v=[n1["5bp"],n2["5bp"],stress1,stress2]
            row["positivo"]=all(x["annuo_220_pct"]>0 for x in v)
            row["stress_10bp_positivo"]=all(x["annuo_220_pct"]>0 for x in (n1["10bp"],n2["10bp"]))
            row["rendimento_min"]=min(x["annuo_220_pct"] for x in v)
            row["ranking"]=min(x["annuo_220_pct"]-.5*x["drawdown_intraday_close_pct"] for x in v)
        rows.append(row)
        print(f"{j:2} stop {100*stop:4.2f}% rischio {100*budget:4.2f}% | LORDO {q.format_g(g1)}/{q.format_g(g2)} | 5bp {row.get('sviluppo',{}).get('5bp',{}).get('annuo_220_pct','scarto')} / {row.get('calibrazione',{}).get('5bp',{}).get('annuo_220_pct','scarto')}",flush=True)
    eligible=[r for r in rows[1:] if r["supera_lordo"] and r.get("positivo")]
    by_risk=max(eligible,key=lambda r:(r["stress_10bp_positivo"],r["ranking"])) if eligible else None
    by_return=max(eligible,key=lambda r:r["rendimento_min"]) if eligible else None
    selected=[rows[0]]
    for r in (by_risk,by_return):
        if r and r not in selected:selected.append(r)
    state=dict(versione=code_hash(),archivio=stamp,configurazioni=len(rows),
        periodi=dict(sviluppo=[str(dates[begin]),str(dates[cut-1])],calibrazione=[str(dates[cut]),str(dates[-1])],
             verifica=[q.TEST_START,q.TEST_END]),passano_lordo=sum(r["supera_lordo"] for r in rows),
        positive_5bp_stress=len(eligible),scelta_rischio=by_risk["id"] if by_risk else None,
        scelta_rendimento=by_return["id"] if by_return else None,selezionate=selected)
    if stamp!=archive_stamp(q.ARCHIVE):raise ValueError("Archivio cambiato.")
    jsave(OUT/"congelate.json",state);jsave(OUT/"tutte_strategie.json",rows)
    print("CONGELATE:",[r["id"] for r in selected],flush=True)
    del arrays,dates,lens,trend,sig,rows,eligible
    dates,lens,arrays,trend,sig,cover=reg.market("2018-10-01",q.TEST_END)
    begin=int(np.searchsorted(dates,q.TEST_START));end=len(dates)
    base,qual=reg.trades(RULE,sig,trend,arrays,lens,begin,end)
    results=[]
    for row in selected:
        stop=row["stop_pct"]/100;budget=row["rischio_pct_operativo"]/100
        ev,qe=stopped_events(base,qual,arrays,lens,stop)
        g=gross(ev,qe,end-begin);gs=gross(ev,qe,end-begin,True)
        result=dict(**row,verifica_lordo=g,verifica_lordo_stress=gs)
        print(f"VERIFICA {row['id']} stop {100*stop:.2f}%, rischio {100*budget:.2f}% | lordo {q.format_g(g)}, n={g['operazioni']}, stop {qe['stop_attivati']}",flush=True)
        if (q.passes(g) and q.passes(gs)) or row["id"]==1:
            vals={f"{k}bp":net(ev,dates,begin,end,stop,budget,arrays,k,True) for k in COSTS}
            stress=net(ev,dates,begin,end,stop,budget,arrays,5,True,True)
            result.update(verifica_netto=vals,verifica_stress_5bp=stress)
            for k,v in vals.items():
                print(f"  {k}: {v['annuo_220_pct']:+.2f}% annuo, DD intraday {v['drawdown_intraday_close_pct']:.2f}%, perdita max EUR {v['perdita_massima_eur']:.2f}, oltre budget {v['perdite_oltre_obiettivo']}",flush=True)
            print(f"  STRESS: {stress['annuo_220_pct']:+.2f}% annuo; perdita max EUR {stress['perdita_massima_eur']:.2f}",flush=True)
        else:result["scarto"]="Lordo sotto soglia oppure qualità/numerosità insufficiente."
        results.append(result)
    if stamp!=archive_stamp(q.ARCHIVE):raise ValueError("Archivio cambiato.")
    jsave(OUT/"esito_finale.json",dict(**state,risultati=results,copertura_verifica=cover,sedute_verifica=end-begin,
        criteri=dict(ingresso="95+21; max un trade/seduta; nessuna riapertura",
            stop="Low ETF sotto soglia in una barra conclusa; uscita all'open seguente o alla chiusura. Attivo dal minuto dell'ingresso.",
            posizione="Quantità intere limitate da cash e perdita obiettivo al prezzo stop, costi inclusi.",
            stress="Se lo stop scatta, min(prezzo stop, prezzo open successivo); non garantisce limite a causa di gap/slippage.",
            riserva_pct=33,costi_bp_per_lato=list(COSTS),imposte="escluse",
            limite="Ipotesi formulata dopo il controllo 2024. Ricerca e confronto solo fino al 2023; nessuna lettura del controllo. 2019–2023 già osservato, non indipendente.")))
    print("RISULTATO:",OUT/"esito_finale.json")
if __name__=="__main__":main()
