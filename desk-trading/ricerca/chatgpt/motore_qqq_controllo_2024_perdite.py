#!/usr/bin/env python3
"""Confronto retrospettivo 2024 delle due varianti 95+21 con stop, gia' selezionate.
Nessuna ottimizzazione; nessun dato 2025+."""
import hashlib
import json
import math
from pathlib import Path
import numpy as np
import motore_qqq as q
import motore_qqq_perdite as risk
import motore_qqq_controllo_2024 as ctrl
from motore_2004_2023 import CAPITAL, RESERVE, FX, FEE, archive_stamp, jsave, write_csv

OUT=Path.home()/"risultati-nasdaq-chatgpt-controllo-2024-perdite"
ARCH=Path.home()/"controllo-nasdaq"/"nasdaq-minuti-controllo-2024-2026.zip"
RULES=((15,.02,.015),(16,.02,.02))
COSTS=(0,2,5,10)

def fingerprint():
    return hashlib.sha256(Path(__file__).read_bytes()+ctrl.source_hash().encode()+risk.code_hash().encode()).hexdigest()

def monthly(ev,dates,begin,stop,budget):
    rate=.0005;cash=peak=CAPITAL;reserve=0.;i=0
    rows=[];months={};long_net=short_net=0.
    for d in range(begin,len(dates)):
        day=str(dates[d]);month=day[:7];start=cash+reserve
        mm=months.setdefault(month,dict(mese=month,inizio_esatto=start,capitale_inizio=round(start,2),
            sedute=0,operazioni=0,vinte=0,stop=0,perdita_massima_eur=0.,utile_netto=0.))
        mm["sedute"]+=1
        profit=cost=0.;direction="nessuna";dur=0;hit=False;target=0.
        if i<len(ev) and ev[i][0]==d:
            _,s,p,x,duration,ent,triggered,z=ev[i];i+=1
            if not math.isfinite(x):x=0.
            target=cash*budget
            qty=math.floor(max(0.,cash-FEE)*FX/(p*(1+rate)))
            risk_per_share=p*(stop+rate*(2-stop))/FX
            qty=min(qty,math.floor(max(0.,target-2*FEE)/risk_per_share))
            if qty>0:
                direction="long" if s>0 else "short";dur=duration;hit=bool(triggered)
                cost=qty*(x+p)*rate/FX+2*FEE;profit=qty*(x-p)/FX-cost;cash+=profit
                if s>0:long_net+=profit
                else:short_net+=profit
                mm["operazioni"]+=1;mm["vinte"]+=int(profit>0);mm["stop"]+=int(hit)
                mm["perdita_massima_eur"]=max(mm["perdita_massima_eur"],-profit)
                mm["utile_netto"]+=profit
        total=cash+reserve;transfer=max(0.,total-peak)*RESERVE
        reserve+=transfer;cash-=transfer;peak=max(peak,total)
        rows.append(dict(data=day,direzione=direction,durata_min=dur,stop=hit,
            perdita_obiettivo_eur=round(target,2),utile_netto_eur=round(profit,2),costi_eur=round(cost,2),
            patrimonio=round(total,2),operativo=round(cash,2),riserva=round(reserve,2)))
        mm.update(patrimonio=round(total,2),operativo=round(cash,2),riserva=round(reserve,2),
            rendimento_pct=round(100*(total/mm["inizio_esatto"]-1),4))
    for mm in months.values():
        mm.pop("inizio_esatto");mm["utile_netto"]=round(mm["utile_netto"],2)
        mm["perdita_massima_eur"]=round(mm["perdita_massima_eur"],2)
    return dict(patrimonio=round(cash+reserve,2),utile_long_eur=round(long_net,2),
        utile_short_eur=round(short_net,2),mensile=list(months.values())),rows

def main():
    OUT.mkdir(parents=True,exist_ok=True)
    if (OUT/"esito_finale.json").is_file():
        print("Confronto gia' completato:",OUT/"esito_finale.json");return
    if not ARCH.is_file() or not q.ARCHIVE.is_file():
        raise SystemExit("Manca lo ZIP di controllo indicato o lo storico 2004–2023.")
    state=dict(versione=fingerprint(),archivio_controllo=archive_stamp(ARCH),archivio_ricerca=archive_stamp(q.ARCHIVE),
        dal=ctrl.START,al=ctrl.END,configurazioni=[dict(id=i,stop_pct=100*s,rischio_pct=100*b) for i,s,b in RULES],
        ingresso="95+21",capitale=CAPITAL,riserva=RESERVE,costi_bp_per_lato=list(COSTS))
    frozen=OUT/"congelate.json"
    if frozen.exists():
        if json.loads(frozen.read_text())!=state:raise SystemExit("Codice o archivio cambiato dopo congelamento.")
    else:jsave(frozen,state)
    print("VARIANTI 15 E 16 CONGELATE. SOLO 2024, RETROSPETTIVO.",flush=True)
    dates,lens,arrays,factor,begin,quality=ctrl.load(ARCH);begin=int(begin)
    sig,_,_=ctrl.signal_frozen(arrays["QQQ"],lens,factor)
    base,qual=q.events(ctrl.BASE,sig,arrays,lens,begin,len(dates))
    results=[]
    for i,stop,budget in RULES:
        ev,qe=risk.stopped_events(base,qual,arrays,lens,stop)
        g=risk.gross(ev,qe,len(dates)-begin)
        vals={f"{k}bp":risk.net(ev,dates,begin,len(dates),stop,budget,arrays,k,True) for k in COSTS}
        stress=risk.net(ev,dates,begin,len(dates),stop,budget,arrays,5,True,True)
        audit,rows=monthly(ev,dates,begin,stop,budget)
        if abs(audit["patrimonio"]-vals["5bp"]["patrimonio"])>.011:
            raise ValueError("Riconciliazione mensile non riuscita.")
        results.append(dict(id=i,stop_pct=100*stop,rischio_pct=100*budget,lordo=g,
            lordo_stress=risk.gross(ev,qe,len(dates)-begin,True),risultati=vals,
            stress_5bp=stress,diagnosi_5bp=audit))
        write_csv(OUT/f"sedute_{i}.csv",rows)
        print(f"VARIANTE {i} | stop {100*stop:.2f}%, rischio {100*budget:.2f}% | {g['operazioni']} trade, {qe['stop_attivati']} stop, lordo {q.format_g(g)}",flush=True)
        for k,v in vals.items():
            ret=100*(v["patrimonio"]/CAPITAL-1)
            print(f"  {k}: patrimonio EUR {v['patrimonio']:.2f}, 2024 {ret:+.2f}%, 220 sedute {v['annuo_220_pct']:+.2f}%, DD intraday {v['drawdown_intraday_close_pct']:.2f}%, perdita max EUR {v['perdita_massima_eur']:.2f}, vinte {v['vinte']}",flush=True)
        print(f"  STRESS: EUR {stress['patrimonio']:.2f}, perdita max EUR {stress['perdita_massima_eur']:.2f}",flush=True)
    valid=all(v["copertura_pct"]>=98 and v["sedute_con_barre"]==len(dates)-begin for v in quality.values()) and all(r["lordo"]["uscite_irrisolte"]==0 for r in results)
    if state["archivio_controllo"]!=archive_stamp(ARCH) or state["archivio_ricerca"]!=archive_stamp(q.ARCHIVE):
        raise ValueError("Archivio cambiato.")
    jsave(OUT/"esito_finale.json",dict(**state,risultati=results,copertura=quality,qualita_sufficiente=valid,
        sedute=len(dates)-begin,limite="2024 gia' osservato; retrospettivo, non validazione indipendente. Stop su barra chiusa, fill al minuto seguente, rischio obiettivo non garantito. Imposte escluse. Dati 2025+ esclusi."))
    print("QUALITA:", "OK" if valid else "INSUFFICIENTE",flush=True)
    print("RISULTATO:",OUT/"esito_finale.json")
if __name__=="__main__":main()
