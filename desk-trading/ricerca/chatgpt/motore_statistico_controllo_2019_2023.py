#!/usr/bin/env python3
"""Verifica ESPLORATIVA 2019-2023 dei tre candidati statistici scelti.
Non modifica la ricerca 2004–2018, non ottimizza, non simula ordini né capitale.
"""
import argparse,hashlib,html,json,math
from pathlib import Path
import numpy as np
import motore_statistico_nasdaq as m
from motore_statistico_nasdaq import update
from motore_2004_2023 import archive_stamp,jsave,write_csv,njit,HAS_NUMBA

ROOT=Path.home()/"PROGETTO TRADING"
OUT=ROOT/"verifica_statistica_2019_2023"
IDS=("I013","I011","I007")
EXPECTED={"I013":("gruppo:VOL_ALTA",1700,"L"),"I011":("gruppo:VOL_ALTA",2834,"L"),"I007":("azione:PCAR",1126,"L")}
PERIOD=("2019-01-01","2023-12-31","2018-09-01")
ORIGINAL_AGGREGATE=m.aggregate
ORIGINAL_ANNUAL=m.annual_stats

def code_hash():
    return hashlib.sha256(Path(__file__).read_bytes()+m.code_hash().encode()).hexdigest()

def locate_report(path=None):
    if path:
        p=Path(path).expanduser()
        if not p.is_file():raise SystemExit(f"File mancante: {p}")
        return p
    if not ROOT.is_dir():raise SystemExit(f"Cartella mancante: {ROOT}")
    choices=sorted(p for p in ROOT.rglob("esito_statistico.json") if ".backup" not in p.parts)
    if len(choices)!=1:
        raise SystemExit("Serve un solo esito_statistico.json nel PROGETTO TRADING. Usa --esito PATH. Trovati: "+str(choices))
    return choices[0]

def candidates(report):
    got={r["id"]:r for r in report["candidati"]}
    result=[]
    for ident in IDS:
        if ident not in got:raise ValueError("Ipotesi mancante: "+ident)
        a=got[ident]["sviluppo"]
        if (a["ambito"],a["cella"],a["direzione"])!=EXPECTED[ident]:raise ValueError("Identità ipotesi cambiata: "+ident)
        if a["id"]!=ident or any(a[k]!=v for k,v in m.describe(a["cella"]).items()):raise ValueError("Descrizione ipotesi cambiata: "+ident)
        result.append(a)
    return result

def decoded_cells(selected):
    # Una sola cella dell'aggregatore originale per ipotesi: niente nuova ricerca.
    C=len(m.BLOCKS);H=len(m.HORIZONS)
    rows=[]
    for x in selected:
        cell=int(x["cella"]);category=cell//(C*H);block=(cell//H)%C;h=cell%H
        f=int(np.searchsorted(m.OFFSETS,category,side="right")-1);b=category-int(m.OFFSETS[f])
        scope=x["ambito"]
        group=m.NGROUPS.index(scope.split(":",1)[1]) if scope.startswith("gruppo:") else -1
        rows.append([cell,block,h,f,b,group])
    return np.asarray(rows,np.int32)

@njit(cache=True)
def aggregate_focused(states,ret,vg,lg,mon,bits,clock,local,pooled,cells):
    D,J,F=states.shape
    for d in range(D):
        month=mon[d]
        if month<0:continue
        for k in range(len(cells)):
            cell,block,h,f,b,g=cells[k]
            if 1<=g<=3 and vg[d]!=g:continue
            if 4<=g<=5 and lg[d]!=g:continue
            for j in range(J):
                if block!=0 and clock[j]!=block:continue
                if states[d,j,f]!=b:continue
                value=np.float64(ret[d,j,h])
                if not np.isfinite(value):continue
                if g<0:update(local,0,month,cell,value,bits[d])
                else:update(pooled,g,month,cell,value,bits[d])

def period_detail(s,cell,direction,months):
    rows=[];i=int(cell)
    def row(label,mask):
        n=int(s["nmonth"][mask,i].sum())
        if not n:
            return dict(periodo=label,osservazioni=0,lordo_medio_pct=None,costi_medi_5bp_pct=None,
                        netto_stimato_2bp_pct=None,netto_stimato_5bp_pct=None,netto_stimato_10bp_pct=None)
        mu=float(s["smonth"][mask,i].sum())/n;gross=direction*mu;net=m.cost_net(mu,direction,5)
        return dict(periodo=label,osservazioni=n,lordo_medio_pct=round(gross,8),
                    costi_medi_5bp_pct=round(gross-net,8),netto_stimato_2bp_pct=round(m.cost_net(mu,direction,2),8),
                    netto_stimato_5bp_pct=round(net,8),netto_stimato_10bp_pct=round(m.cost_net(mu,direction,10),8))
    for label in sorted(set(str(x)[:4] for x in months)):
        rows.append(row(label,np.array([str(x).startswith(label) for x in months])))
    mm=[row(str(x),months==x) for x in months]
    return dict(annuali=rows,mensili=mm)

def attach_counts(period,mask):
    ms=period["mensili"]
    if len(ms)!=len(mask):raise ValueError("Calendario mensile incoerente")
    for x,b in zip(ms,mask):x["sedute_con_segnale"]=int(b).bit_count()
    for x in period["annuali"]:
        x["sedute_con_segnale"]=sum(q["sedute_con_segnale"] for q in ms if q["periodo"].startswith(x["periodo"]))

def fmt(v):
    return "—" if v is None else f"{v:+.3f}%".replace(".",",")

def graph(rows,title):
    scale=max([.001]+[max(abs(x["lordo_medio_pct"]),x["costi_medi_5bp_pct"]) for x in rows if x["lordo_medio_pct"] is not None])
    def bar(v,cl):
        if v is None:return ""
        w=48*abs(v)/scale;left=50 if v>=0 else 50-w
        return f'<span class="b {cl}" style="width:{w:.5f}%;left:{left:.5f}%"></span>'
    s=[f'<h3>{html.escape(title)}</h3><div class="scroll"><table><thead><tr><th>Periodo</th><th>Lordo / costi</th><th>Lordo</th><th>Costi</th><th>Netto</th><th>Segnali (sedute)</th><th>Osservazioni</th></tr></thead><tbody>']
    for x in rows:
        a=x["lordo_medio_pct"];b=x["costi_medi_5bp_pct"];n=x["netto_stimato_5bp_pct"]
        c=-b if b is not None else None
        s.append(f'<tr><td>{x["periodo"]}</td><td class="plotcell"><div class="plot">{bar(a,"lordo")}{bar(c,"costi")}</div></td><td>{fmt(a)}</td><td>{fmt(c)}</td><td class="{"pos" if n is not None and n>=0 else "neg"}">{fmt(n)}</td><td>{x["sedute_con_segnale"]}</td><td>{x["osservazioni"]}</td></tr>')
    s.append('</tbody></table></div>')
    return ''.join(s)

def html_report(report,out):
    s=['<!DOCTYPE html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Controllo statistico Nasdaq 2019–2023</title>',
       '<style>body{font:15px system-ui,sans-serif;background:#181b20;color:#e8ebef;margin:0;padding:24px;max-width:1100px;margin:auto} h1{font-size:28px}h2{font-size:22px;margin-top:35px}h3{margin-top:24px}p{color:#bfc7d2} .scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;min-width:660px}th,td{text-align:right;border-bottom:1px solid #333b46;padding:9px 5px;white-space:nowrap}th:first-child,td:first-child{text-align:left}.plotcell{width:35%;min-width:140px}.plot{height:30px;position:relative;background:linear-gradient(90deg,transparent 49.8%,#89939f 49.8%,#89939f 50.2%,transparent 50.2%)}.b{position:absolute;height:10px;border-radius:2px}.lordo{background:#5097e4;top:3px}.costi{background:#e8a34c;top:17px}.pos{color:#62ce91}.neg{color:#f18a86}details{margin-top:8px}summary{cursor:pointer;color:#aecaf4}</style>',
       '<h1>Controllo statistico esplorativo 2019–2023</h1>',
       '<p>Tre ipotesi definite prima del controllo. Risultato medio per osservazione, non patrimonio. Costi 0,05% per lato + commissioni ipotetiche.</p>',
       '<p><span style="color:#5097e4">■ Utile/perdita lorda</span> &nbsp; <span style="color:#e8a34c">■ Costi</span></p>',
       '<p>'+html.escape(report["nota"])+'</p>']
    for x in report["risultati"]:
        a=x["ipotesi"];b=x["verifica"]
        s.append(f'<h2>{x["id"]} · {html.escape(a["ambito"])}</h2><p>{html.escape(a["famiglia"])} / {html.escape(a["condizione"])} · {html.escape(a["fascia_NY"])} · {a["direzione"]}</p>')
        s.append(f'<p>Lordo {fmt(b["lordo_medio_pct"])} · Netto {fmt(b["netto_stimato_5bp_pct"])} · {b["sedute"]} sedute / {report["sedute"]} · {b["osservazioni"]} osservazioni</p>')
        s.append(graph(b["annuali"],"Anno per anno"))
        for year in range(2019,2024):
            s.append(f'<details><summary>Mensili {year}</summary>'+graph([v for v in b["mensili"] if v["periodo"].startswith(str(year))],str(year))+'</details>')
    s.append('</html>')
    (out/"grafici.html").write_text(''.join(s),encoding="utf-8")

def main(argv=None):
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--esito",type=Path);p.add_argument("--out",type=Path,default=OUT)
    args=p.parse_args(argv);out=args.out
    if not HAS_NUMBA:raise SystemExit("Serve numba: usa la .venv del progetto.")
    if not m.ARCHIVE.is_file():raise SystemExit(f"Archivio mancante: {m.ARCHIVE}")
    source=locate_report(args.esito);report=json.loads(source.read_text())
    selected=candidates(report)
    stamp=archive_stamp(m.ARCHIVE)
    if stamp!=report["archivio"] or m.code_hash()!=report["versione"]:
        raise SystemExit("Archivio o codice di ricerca non combaciano con esito_statistico.json.")
    source_hash=hashlib.sha256(source.read_bytes()).hexdigest()
    out.mkdir(parents=True,exist_ok=True);done=out/"esito_verifica_esplorativa.json";h=code_hash()
    if done.is_file():
        old=json.loads(done.read_text())
        if old.get("versione")!=h or old.get("archivio")!=stamp or old.get("ricerca_sha256")!=source_hash:
            raise SystemExit("Risultati gia' presenti con diversa versione. Usa --out nuova_cartella.")
        print("Risultato gia' presente:",done);return
    if m.PERIODS["verifica"]!=PERIOD:raise ValueError("Finestra verifica cambiata.")
    m.OUT=out
    cells=decoded_cells(selected)
    # Stessi stati, prezzi e costi dell'analisi precedente; omette tutte le
    # celle non richieste, con identico accumulatore per le tre selezionate.
    def fast(states,ret,vg,lg,mon,bits,clock,offsets,local,pooled,nblocks):
        aggregate_focused(states,ret,vg,lg,mon,bits,clock,local,pooled,cells)
    m.aggregate=fast;m.annual_stats=period_detail
    print("CONTROLLO ESPLORATIVO: I013, I011, I007. Nessuna modifica alle ipotesi. Solo 2019–2023.",flush=True)
    _,info,results,masks=m.scan("verifica",selected,report["panieri"])
    if stamp!=archive_stamp(m.ARCHIVE):raise ValueError("Archivio cambiato.")
    rows=[];annual=[];monthly=[]
    for a in selected:
        ident=a["id"];v=results[ident];period=v.pop("anni");attach_counts(period,masks[ident])
        v.update(period)
        # Indicatore di esito esplorativo, non conferma della ricerca originaria.
        positive=bool(v["campione_sufficiente"] and v["lordo_medio_pct"] is not None and v["lordo_medio_pct"]>=m.GROSS_EDGE
                      and v["netto_stimato_5bp_pct"]>0 and v["mesi_positivi_pct"]>=55. and v["p_Holm"]<=m.QLEVEL)
        rows.append(dict(id=ident,ipotesi=a,verifica=v,supera_criteri_nel_solo_2019_2023=positive))
        for x in v["annuali"]:annual.append(dict(id=ident,**x))
        for x in v["mensili"]:monthly.append(dict(id=ident,**x))
        print(f'{ident} | lordo {fmt(v["lordo_medio_pct"])} | 2bp {fmt(v["netto_stimato_2bp_pct"])} | 5bp {fmt(v["netto_stimato_5bp_pct"])} | 10bp {fmt(v["netto_stimato_10bp_pct"])} | sedute {v["sedute"]}/{info["sedute"]} | {v["osservazioni"]} osservazioni',flush=True)
    data=dict(versione=h,archivio=stamp,ricerca_sha256=source_hash,**info,risultati=rows,
        nota="Controllo esplorativo: nessuna delle tre aveva superato l'intero protocollo 2004–2018; 2019–2023 gia' consultato in studi precedenti. Nessuna ottimizzazione, nessun dato 2024+, nessun P&L di portafoglio. Le osservazioni possono sovrapporsi; non equivalgono a operazioni.",
        ipotesi_verificate=len(rows))
    write_csv(out/"annuali.csv",annual);write_csv(out/"mensili.csv",monthly)
    html_report(data,out);jsave(done,data)
    print("RISULTATO:",done,flush=True);print("GRAFICI:",out/"grafici.html",flush=True)
if __name__=="__main__":main()
