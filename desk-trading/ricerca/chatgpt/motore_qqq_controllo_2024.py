#!/usr/bin/env python3
"""Un solo holdout, 2024, strategia 95 + filtro short 21. Nessuna ricerca parametri."""
import argparse
import csv
import gzip
import hashlib
import json
import math
import zipfile
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import motore_qqq as q
from motore_2004_2023 import (CAPITAL, RESERVE, FX, FEE, calendar, metadata,
    list_symbols, read_symbol, split_factors, archive_stamp, jsave, write_csv)

OUT=Path.home()/"risultati-nasdaq-chatgpt-controllo-2024"
START="2024-01-01"
END="2024-12-31"
WARM="2023-10-01"
SYMS=("QQQ","TQQQ","SQQQ")
COSTS=(0,2,5,10)
RULE=("banda",28,1.5)
BASE=dict(durata_min=0,max_operazioni=1,confronto=False)
LIMIT=.02
CUT_UTC=int(datetime(2025,1,1,tzinfo=timezone.utc).timestamp())
BEGIN_UTC=int(datetime(2024,1,1,tzinfo=timezone.utc).timestamp())

def source_hash():
    return hashlib.sha256(Path(__file__).read_bytes()+q.code_hash().encode()).hexdigest()

def select_archive(arg):
    allowed=(Path.home()/"Scaricati",Path.home()/"Downloads")
    if arg:
        selected=Path(arg).expanduser().resolve()
        # Il proprietario ha indicato esplicitamente questo unico archivio di controllo.
        named_control=(Path.home()/"controllo-nasdaq"/"nasdaq-minuti-controllo-2024-2026.zip").absolute()
        if selected.parent not in tuple(p.resolve() for p in allowed) and selected!=named_control:
            raise SystemExit("Percorso non autorizzato: usa soltanto l'archivio di controllo indicato.")
        files=[selected] if selected.is_file() else []
    else:
        files=sorted(set(p.resolve() for d in allowed for p in d.glob("nasdaq-minuti-controllo-2024*.zip") if p.is_file() and p.resolve().parent==d.resolve()))
    if len(files)!=1:
        raise SystemExit("Serve un solo ZIP di controllo in Scaricati/Downloads. Se ce ne sono più, usa --archivio PATH.")
    return files[0]

def manifest(path):
    # La strategia viene registrata prima di aprire qualsiasi bytes del controllo.
    return dict(versione=source_hash(),strategia="95+21",
        regola=list(RULE),filtro_short=dict(lookback_sedute=20,blocco_crescita_superiore_a=LIMIT),
        capitale=CAPITAL,riserva=RESERVE,usd_per_eur=FX,costi_bp_per_lato=list(COSTS),
        commissione=FEE,commissione_scenario_zero=0.,max_trade_giorno=1,
        minimo_minuti_alla_chiusura=60,esposizione=1.,uscita="fine seduta regolare",
        warmup=WARM,dal=START,al=END,archivio_ricerca=archive_stamp(q.ARCHIVE),
        archivio_controllo_nome=path.name,archivio_controllo=archive_stamp(path))

def member(z,name):
    matches=[n for n in z.namelist() if Path(n).name==name]
    if len(matches)!=1:raise ValueError(f"Serve un solo {name} in archivio.")
    return matches[0]

def control_splits(z):
    # Legge il LEGGIMI prima dei prezzi; applica soltanto frazionamenti <= 2024.
    print(z.read(member(z,"LEGGIMI.txt")).decode("utf-8-sig"),flush=True)
    records={}
    import io
    with z.open(member(z,"splits.csv")) as stream, io.TextIOWrapper(stream,encoding="utf-8-sig") as file:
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

def read_2024(z,name,opens,lengths):
    # Ogni gzip contiene i pezzi in ordine di data. Si ferma al PRIMO timestamp
    # del 2025, senza interpretare prezzi/volumi di quella riga né leggere le successive.
    dates={int(t)//86400:i for i,t in enumerate(opens)}
    a=np.full((len(opens),390,5),np.nan,np.float32)
    seen=np.zeros(a.shape[:2],dtype=bool)
    raw=invalid=duplicate=outside=0;last=0;stopped=False
    with z.open(name) as stream,gzip.GzipFile(fileobj=stream) as f:
        header=f.readline().strip().lstrip(b"\xef\xbb\xbf")
        if header!=b"t,o,h,l,c,v":raise ValueError("CSV minuti non riconosciuto.")
        for line in f:
            if not line.strip():continue
            first,sep,rest=line.partition(b",")
            try:t=int(first)
            except ValueError:raise ValueError("Timestamp non valido.")
            if t>=CUT_UTC:stopped=True;break
            if t<BEGIN_UTC:raise ValueError("L'archivio di controllo contiene barre precedenti al 2024.")
            if t<last:raise ValueError("CSV non in ordine temporale: non posso assicurare un taglio 2024 corretto.")
            last=t;raw+=1
            d=dates.get(t//86400)
            if d is None:outside+=1;continue
            offset=t-int(opens[d])
            if offset%60!=0 or not 0<=offset//60<int(lengths[d]):
                outside+=1;continue
            m=offset//60
            if seen[d,m]:
                duplicate+=1;a[d,m]=np.nan;continue
            seen[d,m]=True
            try:x=np.array([float(c) for c in rest.split(b",")],dtype=np.float32)
            except ValueError:invalid+=1;continue
            if len(x)!=5:invalid+=1;continue
            o,h,l,c,v=x
            if not np.isfinite(x).all() or not (l>0 and h>=l and l<=o<=h and l<=c<=h and v>0):
                invalid+=1;continue
            a[d,m]=x
    valid=np.isfinite(a[:,:,0]);n=int(valid.sum());expected=int(lengths.sum())
    quality=dict(lette_2024=raw,barre_valide=n,barre_attese=expected,copertura_pct=round(100*n/expected,5),
                  sedute_con_barre=int(valid.any(axis=1).sum()),sedute_attese=len(opens),duplicati=duplicate,
                  non_valide=invalid,fuori_seduta=outside,interrotto_al_confine_2025=stopped)
    return a,quality

def load(path):
    dates,opens,lengths=calendar(WARM,END)
    begin=int(np.searchsorted(dates,START))
    arrays={}
    # Warmup relativo ai 20/28 giorni, non si simula alcuna operazione prima del 2024.
    with zipfile.ZipFile(q.ARCHIVE) as z:
        records=metadata(z,"2023-12-31");members=list_symbols(z)
        old,qo=read_symbol(z,members["QQQ"],opens[:begin],lengths[:begin])
    quality={}
    with zipfile.ZipFile(path) as z:
        extra=control_splits(z)
        for k,r in extra.items():
            if k in records and records[k]!=r:raise ValueError("Split QQQ discordante nei due archivi.")
            records[k]=r
        members=list_symbols(z)
        for sym in SYMS:
            if sym not in members:raise ValueError(f"Manca {sym} nel controllo.")
            new,quality[sym]=read_2024(z,members[sym],opens[begin:],lengths[begin:])
            a=np.full((len(dates),390,5),np.nan,np.float32)
            if sym=="QQQ":a[:begin]=old
            a[begin:]=new;arrays[sym]=a
            print(f"{sym}: {quality[sym]['sedute_con_barre']}/{len(dates)-begin} sedute, copertura {quality[sym]['copertura_pct']:.2f}%",flush=True)
    factor=split_factors("QQQ",dates,records)
    return dates,lengths,arrays,factor,begin,quality

def signal_frozen(a,lengths,factor):
    f=q.features(a,lengths,factor)
    s=q.signal(f,RULE)[:,q.SLOTS]
    c=f["c"][np.arange(len(lengths)),lengths-1]
    prev=np.r_[np.nan,c[:-1]]
    mom=np.full(len(c),np.nan)
    with np.errstate(divide="ignore",invalid="ignore"):
        mom[21:]=prev[21:]/c[:-21]-1.
    keep=(s>0)|((s<0)&(np.isfinite(mom)&(mom<=LIMIT))[:,None])
    return np.where(keep,s,0).astype(np.int8),s,mom

def daily_replay(ev,dates,lengths,arrays,begin,bp):
    rate=bp/10000.;fee=FEE if bp else 0.
    cash=peak=peak_intr=CAPITAL;reserve=0.;dd_intr=0.;i=0
    rows=[];months={};long_net=short_net=0.;durations=[]
    for d in range(begin,len(dates)):
        day=str(dates[d]);month=day[:7];start_total=cash+reserve
        mm=months.setdefault(month,dict(mese=month,capitale_inizio=round(start_total,2),
            inizio_esatto=start_total,sedute=0,operazioni=0,vinte=0,utile_netto=0.))
        mm["sedute"]+=1
        profit=cost=0.;side="nessuna";minutes=0;entry=None;ret=None
        if i<len(ev) and ev[i][0]==d:
            _,s,p,x,dur=ev[i];i+=1
            if not math.isfinite(x):x=0.
            qty=math.floor(max(0.,cash-fee)*FX/(p*(1+rate)))
            if qty>0:
                minutes=dur;ent=int(lengths[d])-dur;entry=f"{(570+ent)//60:02}:{(570+ent)%60:02}"
                side="long" if s>0 else "short";ret=100*(x/p-1)
                cost=qty*(x+p)*rate/FX+2*fee;profit=qty*(x-p)/FX-cost
                a=arrays["TQQQ" if s>0 else "SQQQ"][d,ent:ent+dur,3].astype(float)
                a=a[np.isfinite(a)]
                values=np.r_[cash+reserve+qty*(a-p)/FX-qty*(a+p)*rate/FX-2*fee,cash+reserve+profit]
                peaks=np.maximum.accumulate(np.r_[peak_intr,values])[1:]
                dd_intr=max(dd_intr,float(np.max(1-values/peaks)));peak_intr=max(peak_intr,float(peaks[-1]))
                cash+=profit
                if s>0:long_net+=profit
                else:short_net+=profit
                durations.append(dur)
                mm["operazioni"]+=1;mm["vinte"]+=int(profit>0);mm["utile_netto"]+=profit
        total=cash+reserve;transfer=max(0.,total-peak)*RESERVE
        reserve+=transfer;cash-=transfer;peak=max(peak,total)
        rows.append(dict(data=day,direzione=side,ingresso_NY=entry,durata_min=minutes,
             rendimento_lordo_pct=round(ret,6) if ret is not None else None,
             utile_netto_eur=round(profit,2),costi_eur=round(cost,2),
             patrimonio=round(total,2),operativo=round(cash,2),riserva=round(reserve,2),
             drawdown_seduta_pct=round(100*(1-total/peak),4)))
        mm.update(patrimonio=round(total,2),operativo=round(cash,2),riserva=round(reserve,2),
                   rendimento_pct=round(100*(total/mm["inizio_esatto"]-1),4) if mm["inizio_esatto"]>0 else None)
    for mm in months.values():
        mm.pop("inizio_esatto");mm["utile_netto"]=round(mm["utile_netto"],2)
    return dict(patrimonio=round(cash+reserve,2),drawdown_intraday_close_pct=round(100*dd_intr,4),
        utile_long_eur=round(long_net,2),utile_short_eur=round(short_net,2),
        durata_media_min=round(float(np.mean(durations)),2) if durations else None,
        mensile=list(months.values())),rows

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("--archivio")
    args=parser.parse_args()
    OUT.mkdir(parents=True,exist_ok=True)
    if (OUT/"esito_finale.json").is_file():
        print("Il controllo è già stato completato; non riapro i dati. Risultato:",OUT/"esito_finale.json");return
    path=select_archive(args.archivio)
    if not q.ARCHIVE.is_file():raise SystemExit("Manca archivio 2004–2023 per warmup.")
    state=manifest(path)
    frozen=OUT/"congelata.json"
    if frozen.exists():
        if json.loads(frozen.read_text())!=state:raise SystemExit("Strategia o archivio diversi dopo il congelamento: mi fermo.")
    else:jsave(frozen,state)
    print("STRATEGIA 95+21 CONGELATA. SOLO 2024. Nessuna ottimizzazione.",flush=True)
    dates,lengths,arrays,factor,begin,quality=load(path)
    sig,unfiltered,mom=signal_frozen(arrays["QQQ"],lengths,factor)
    ev,qe=q.events(BASE,sig,arrays,lengths,begin,len(dates))
    g=q.gross(ev,qe,len(dates)-begin)
    result={f"{k}bp":q.net(ev,dates,begin,len(dates),k,True) for k in COSTS}
    audit,rows=daily_replay(ev,dates,lengths,arrays,begin,5)
    if abs(audit["patrimonio"]-result["5bp"]["patrimonio"])>.011:raise ValueError("Riconciliazione non riuscita.")
    if state!=manifest(path):raise ValueError("Archivio o strategia cambiati durante verifica.")
    valid_data=all(qc["copertura_pct"]>=98 and qc["sedute_con_barre"]==len(dates)-begin for qc in quality.values()) and qe["uscite_irrisolte"]==0
    jsave(OUT/"esito_finale.json",dict(**state,sedute=len(dates)-begin,copertura=quality,
        qualita_sufficiente=valid_data,lordo=g,risultati=result,diagnosi_5bp=audit,
        giornate_con_short_filtrato=int(np.any((unfiltered[begin:]<0)&(sig[begin:]==0),axis=1).sum()),
        conclusione=("Test completato su strategia congelata, senza riottimizzazione." if valid_data else "Qualita dati insufficiente o uscite irrisolte: non interpretare come validazione."),
        limite="Costi e FX ipotetici, imposte escluse. Uscita a close come proxy MOC. Drawdown intraday ai close di un minuto. Nessun prezzo dal 2025 interpretato; nessun ordine reale."))
    write_csv(OUT/"sedute_2024.csv",rows)
    print(f"2024: {len(dates)-begin} sedute, {g['operazioni']} trade, long {g['long']}, short {g['short']}, lordo medio {q.format_g(g)}",flush=True)
    for k,v in result.items():
        print(f"{k}: patrimonio EUR {v['patrimonio']:.2f}, rendimento effettivo 2024 {v['rendimento_totale_pct']:+.2f}%, annualizzato 220 sedute {v['annuo_220_pct']:+.2f}%, DD sedute {v['drawdown_seduta_pct']:.2f}%, vinte {v['vinte']}",flush=True)
    print(f"5bp: DD intraday {audit['drawdown_intraday_close_pct']:.2f}%, long EUR {audit['utile_long_eur']:.2f}, short EUR {audit['utile_short_eur']:.2f}",flush=True)
    print("QUALITA:", "OK" if valid_data else "ATTENZIONE - INSUFFICIENTE",flush=True)
    print("RISULTATO:",OUT/"esito_finale.json")
if __name__=="__main__":main()
