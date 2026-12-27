#!/usr/bin/env python3
"""Holdout 2025, varianti 15 e 16 gia' fissate. Nessuna ottimizzazione, no 2026."""
import csv
import gzip
import hashlib
import io
import json
import math
import zipfile
from datetime import datetime,timezone
from pathlib import Path
import numpy as np
import motore_qqq as q
import motore_qqq_perdite as risk
import motore_qqq_controllo_2024 as ctrl
import motore_qqq_controllo_2024_perdite as old
from motore_2004_2023 import CAPITAL, RESERVE, FX, FEE, calendar, list_symbols, split_factors, archive_stamp, jsave, write_csv

OUT=Path.home()/"risultati-nasdaq-chatgpt-controllo-2025-perdite"
ARCH=Path.home()/"Scaricati"/"nasdaq-minuti-2025.zip"
WARM_ARCH=Path.home()/"controllo-nasdaq"/"nasdaq-minuti-controllo-2024-2026.zip"
START="2025-01-01";END="2025-12-31";WARM="2024-10-01"
BEGIN_UTC=int(datetime(2025,1,1,tzinfo=timezone.utc).timestamp())
CUT_UTC=int(datetime(2026,1,1,tzinfo=timezone.utc).timestamp())
RULES=((15,.02,.015),(16,.02,.02))
COSTS=(0,2,5,10)

def fingerprint():
    return hashlib.sha256(Path(__file__).read_bytes()+ctrl.source_hash().encode()+risk.code_hash().encode()+old.fingerprint().encode()).hexdigest()

def splits(z):
    print(z.read(ctrl.member(z,"LEGGIMI.txt")).decode("utf-8-sig"),flush=True)
    records={}
    with z.open(ctrl.member(z,"splits.csv")) as stream,io.TextIOWrapper(stream,encoding="utf-8-sig") as file:
        reader=csv.DictReader(file)
        if not reader.fieldnames or set(("titolo","data","rapporto"))-set(reader.fieldnames):raise ValueError("splits.csv non riconosciuto.")
        for row in reader:
            day=row["data"]
            if day>END:continue
            sym=row["titolo"].strip().upper().removesuffix(".US")
            if sym!="QQQ":continue
            ratio=float(row["rapporto"])
            if not math.isfinite(ratio) or ratio<=0:raise ValueError("Split non valido.")
            key=(sym,day)
            if key in records and records[key]!=ratio:raise ValueError("Split discordante.")
            records[key]=ratio
    return records

def read_2025(z,name,opens,lengths):
    # Legge soltanto le barre del 2025. Al primo timestamp 2026 si ferma
    # prima di interpretare i campi di prezzo/volume.
    lookup={int(t)//86400:i for i,t in enumerate(opens)}
    a=np.full((len(opens),390,5),np.nan,np.float32);seen=np.zeros(a.shape[:2],bool)
    raw=invalid=dups=outside=0;last=0;stopped=False
    with z.open(name) as stream,gzip.GzipFile(fileobj=stream) as f:
        header=f.readline().strip().lstrip(b"\xef\xbb\xbf")
        if header!=b"t,o,h,l,c,v":raise ValueError("CSV minuti non riconosciuto.")
        for line in f:
            if not line.strip():continue
            first,sep,rest=line.partition(b",")
            try:t=int(first)
            except ValueError:raise ValueError("Timestamp non valido.")
            if t>=CUT_UTC:stopped=True;break
            if t<last:raise ValueError("CSV non in ordine temporale.")
            last=t
            if t<BEGIN_UTC:continue
            raw+=1;d=lookup.get(t//86400)
            if d is None:outside+=1;continue
            offset=t-int(opens[d])
            if offset%60 or not 0<=offset//60<int(lengths[d]):
                outside+=1;continue
            m=offset//60
            if seen[d,m]:dups+=1;a[d,m]=np.nan;continue
            seen[d,m]=True
            try:x=np.array([float(c) for c in rest.split(b",")],dtype=np.float32)
            except ValueError:invalid+=1;continue
            if len(x)!=5:invalid+=1;continue
            o,h,l,c,v=x
            if not np.isfinite(x).all() or not (l>0 and h>=l and l<=o<=h and l<=c<=h and v>0):
                invalid+=1;continue
            a[d,m]=x
    valid=np.isfinite(a[:,:,0]);n=int(valid.sum());expected=int(lengths.sum())
    return a,dict(lette_2025=raw,barre_valide=n,barre_attese=expected,copertura_pct=round(100*n/expected,5),
                  sedute_con_barre=int(valid.any(axis=1).sum()),sedute_attese=len(opens),duplicati=dups,
                  non_valide=invalid,fuori_seduta=outside,interrotto_al_confine_2026=stopped)

def load():
    dates,opens,lengths=calendar(WARM,END);begin=int(np.searchsorted(dates,START))
    arrays={};quality={}
    # Sono necessarie soltanto le barre QQQ delle sedute precedenti per il warmup.
    # Il lettore 2024 non interpreta prezzi dal 2025 in avanti.
    with zipfile.ZipFile(WARM_ARCH) as z:
        records=ctrl.control_splits(z);members=list_symbols(z)
        warm,wqual=ctrl.read_2024(z,members["QQQ"],opens[:begin],lengths[:begin])
    print(f"Warmup QQQ fino al 2024: {wqual['sedute_con_barre']}/{begin} sedute, copertura {wqual['copertura_pct']:.2f}%",flush=True)
    # Unico archivio ammesso per i prezzi 2025: quello indicato dal proprietario.
    with zipfile.ZipFile(ARCH) as z:
        extra=splits(z)
        for k,r in extra.items():
            if k in records and records[k]!=r:raise ValueError("Split QQQ discordante.")
            records[k]=r
        members=list_symbols(z)
        for sym in q.SYMS:
            if sym not in members:raise ValueError(f"Manca {sym} nel controllo 2025.")
            new,quality[sym]=read_2025(z,members[sym],opens[begin:],lengths[begin:])
            a=np.full((len(dates),390,5),np.nan,np.float32)
            if sym=="QQQ":a[:begin]=warm
            a[begin:]=new;arrays[sym]=a
            print(f"{sym}: {quality[sym]['sedute_con_barre']}/{len(dates)-begin} sedute, copertura {quality[sym]['copertura_pct']:.2f}%",flush=True)
    return dates,lengths,arrays,split_factors("QQQ",dates,records),begin,quality,wqual

def main():
    OUT.mkdir(parents=True,exist_ok=True)
    if (OUT/"esito_finale.json").is_file():
        print("Holdout gia' concluso, non riapro i dati:",OUT/"esito_finale.json");return
    if not ARCH.is_file() or not WARM_ARCH.is_file():
        raise SystemExit(f"Archivio mancante: {ARCH if not ARCH.is_file() else WARM_ARCH}")
    state=dict(versione=fingerprint(),archivio_2025_nome=ARCH.name,archivio_2025=archive_stamp(ARCH),
        archivio_warmup=archive_stamp(WARM_ARCH),dal=START,al=END,
        configurazioni=[dict(id=i,stop_pct=100*s,rischio_pct=100*b) for i,s,b in RULES],
        ingresso="95+21; max un trade/seduta; chiusura serale, stop dal primo minuto",
        capitale=CAPITAL,riserva=RESERVE,usd_per_eur=FX,commissione=FEE,costi_bp_per_lato=list(COSTS),
        criterio="Positivo a 5bp, positivo con stress di esecuzione 5bp, lordo >=0,10%, almeno 30 operazioni e qualità dati sufficiente. Se passano entrambe, preferenza alla variante 15 per minore rischio obiettivo. Nessuna modifica.")
    frozen=OUT/"congelate.json"
    if frozen.exists():
        if json.loads(frozen.read_text())!=state:raise SystemExit("Codice o archivio cambiato dopo congelamento.")
    else:jsave(frozen,state)
    print("VARIANTI 15 E 16 CONGELATE PRIMA DI APRIRE IL 2025. NO 2026.",flush=True)
    dates,lens,arrays,factor,begin,quality,wqual=load()
    sig,_,_=ctrl.signal_frozen(arrays["QQQ"],lens,factor)
    base,qual=q.events(ctrl.BASE,sig,arrays,lens,begin,len(dates))
    results=[]
    for i,stop,budget in RULES:
        ev,qe=risk.stopped_events(base,qual,arrays,lens,stop)
        g=risk.gross(ev,qe,len(dates)-begin)
        vals={f"{k}bp":risk.net(ev,dates,begin,len(dates),stop,budget,arrays,k,True) for k in COSTS}
        stress=risk.net(ev,dates,begin,len(dates),stop,budget,arrays,5,True,True)
        audit,rows=old.monthly(ev,dates,begin,stop,budget)
        if abs(audit["patrimonio"]-vals["5bp"]["patrimonio"])>.011:raise ValueError("Riconciliazione mensile non riuscita.")
        passed=qe["uscite_irrisolte"]==0 and q.passes(g) and vals["5bp"]["annuo_220_pct"]>0 and stress["annuo_220_pct"]>0
        results.append(dict(id=i,stop_pct=100*stop,rischio_pct=100*budget,lordo=g,
            lordo_stress=risk.gross(ev,qe,len(dates)-begin,True),risultati=vals,
            stress_5bp=stress,diagnosi_5bp=audit,supera_criteri=passed))
        write_csv(OUT/f"sedute_{i}.csv",rows)
        print(f"VARIANTE {i} | {g['operazioni']} trade, {qe['stop_attivati']} stop, lordo {q.format_g(g)}",flush=True)
        for k,v in vals.items():
            ret=100*(v["patrimonio"]/CAPITAL-1)
            print(f"  {k}: patrimonio EUR {v['patrimonio']:.2f}, 2025 {ret:+.2f}%, 220 sedute {v['annuo_220_pct']:+.2f}%, DD intraday {v['drawdown_intraday_close_pct']:.2f}%, perdita max EUR {v['perdita_massima_eur']:.2f}, vinte {v['vinte']}",flush=True)
        print(f"  STRESS: EUR {stress['patrimonio']:.2f}, perdita max EUR {stress['perdita_massima_eur']:.2f}; criterio {'OK' if passed else 'NO'}",flush=True)
    valid=wqual["copertura_pct"]>=98 and wqual["sedute_con_barre"]==begin and all(v["copertura_pct"]>=98 and v["sedute_con_barre"]==len(dates)-begin for v in quality.values()) and all(r["lordo"]["uscite_irrisolte"]==0 for r in results)
    choice=next((r["id"] for r in results if r["supera_criteri"]),None) if valid else None
    if state["archivio_2025"]!=archive_stamp(ARCH) or state["archivio_warmup"]!=archive_stamp(WARM_ARCH):raise ValueError("Archivio cambiato.")
    jsave(OUT/"esito_finale.json",dict(**state,risultati=results,copertura=quality,copertura_warmup=wqual,
        qualita_sufficiente=valid,sedute=len(dates)-begin,preferenza_paper=choice,
        limite="Test su 2025 non utilizzato in precedenti ricerche; due varianti fissate. Stop osservato a fine barra, fill al minuto seguente. Rischio obiettivo non garantito. Imposte escluse. 2026 escluso."))
    print("QUALITA:", "OK" if valid else "INSUFFICIENTE",flush=True)
    print("PREFERENZA PAPER (criterio prefissato):",choice,flush=True)
    print("RISULTATO:",OUT/"esito_finale.json")
if __name__=="__main__":main()
