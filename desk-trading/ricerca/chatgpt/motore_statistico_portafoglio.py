#!/usr/bin/env python3
"""Backtest esplorativo I013, I011 e combinazione, solo 2019–2023.
Nessuna ottimizzazione, ordine reale, accesso a desk o dati di controllo.
"""
import argparse, csv, hashlib, html, json, math, zipfile
from pathlib import Path
import numpy as np
import motore_statistico_nasdaq as m
import motore_statistico_controllo_2019_2023 as verify
from motore_2004_2023 import calendar,metadata,list_symbols,read_symbol,split_factors,archive_stamp,jsave,write_csv

ROOT=Path.home()/"PROGETTO TRADING"
OUT=ROOT/"portafoglio_statistico_2019_2023"
IDS=("I013","I011")
MODES=IDS+("COMBINATA",)
BPS=(0,2,5,10)
CAPITAL=10000.
RESERVE=.33
STOP_EUR=500.
FX=1.10
FEE=1.
PERIOD=("2019-01-01","2023-12-31","2018-09-01")
POLICY=("Un trade al giorno per scenario, primo segnale dalle 10:00 alle 10:59 NY; "
        "a parità di orario priorità al turnover monetario degli ultimi cinque minuti, "
        "poi ticker alfabetico e I013 prima di I011 a parità di ticker. "
        "Nessun filtro su esiti futuri. Quantità intera con tutto il capitale operativo "
        "disponibile inclusi costi d'entrata, senza leva. Acquisto all'open del minuto seguente. "
        "Stop monetario 500 EUR incluse commissioni stimate, gap eseguiti all'open peggiore; "
        "altrimenti uscita al close di seduta. Nessun secondo ingresso, nessun acquisto forzato. "
        "Riserva del 33% dei nuovi massimi patrimoniali a fine seduta. Cambio USD/EUR fisso 1,10. "
        "Costi di scenario, non verifica del broker. Solo L: entrambe le ipotesi congelate sono long.")

def locate(name,exact=None):
    if exact:
        p=Path(exact).expanduser()
        if p.is_file():return p
        raise SystemExit(f"File mancante: {p}")
    result=sorted(ROOT.rglob(name)) if ROOT.is_dir() else []
    if len(result)!=1:raise SystemExit(f"Serve un solo {name} in {ROOT}; trovati {result}. Specifica il percorso con l'opzione relativa.")
    return result[0]

def rank(slot,turnover,symbol,ident):
    return int(slot),-float(turnover),symbol,ident

def scan(report,control,archive):
    begin,end,warm=PERIOD
    dates,opens,lengths=calendar(warm,end)
    use=np.flatnonzero(dates>=begin)
    if len(use)!=control["sedute"]:raise ValueError("Sedute discordanti dal controllo originale.")
    selected=verify.candidates(report)[:2]
    cells=verify.decoded_cells(selected)
    books={k:{} for k in MODES}
    obs={k:0 for k in IDS};potential={k:0 for k in IDS}
    by_year={k:{} for k in IDS};quality=[]
    with zipfile.ZipFile(archive) as z:
        records=metadata(z,end);members=list_symbols(z);syms=sorted(set(members)-m.ETF)
        if syms!=report["panieri"] or len(syms)!=control["azioni"]:raise ValueError("Universo diverso da quello congelato.")
        if "QQQ" not in members:raise ValueError("QQQ assente.")
        q,qqual=read_symbol(z,members["QQQ"],opens,lengths)
        factors=split_factors("QQQ",dates,records)
        market=m.market_features(q,lengths,factors)
        benchmark,bench_quality=benchmark_series(q,lengths,factors,use)
        for i,sym in enumerate(syms,1):
            a,cov=read_symbol(z,members[sym],opens,lengths)
            quality.append(dict(titolo=sym,**cov))
            if cov["valid"]:
                states,ret,vg,lg,_,_,_=m.extract(a,lengths,split_factors(sym,dates,records),market)
                raw=a[:,:,3].astype(np.float64);vol=a[:,:,4].astype(np.float64)
                valid=np.isfinite(raw)&np.isfinite(vol)&(raw>0)&(vol>0)
                turn=m.window_sum(np.where(valid,raw*vol,0.),5)
                liq=(turn>=500_000)&(m.window_sum(valid,5)>=5)&(raw[:,m.SLOTS]>=5.)
                liq &= np.isfinite(raw[:,m.SLOTS])&(m.SLOTS[None,:]+1<lengths[:,None])
                for ident,cell in zip(IDS,cells):
                    _,block,h,f,b,g=map(int,cell)
                    assert g==3 and m.HORIZONS[h]==0
                    signal=liq&(states[:,:,f]==b)&(vg[:,None]==g)&(m.CLOCK[None,:]==block)
                    signal[:use[0]]=False
                    # Solo diagnostica: replica la statistica precedente, che richiedeva anche un esito osservato.
                    with_exit=signal&np.isfinite(ret[:,:,h])
                    obs[ident]+=int(with_exit.sum())
                    potential[ident]+=int(signal.sum())
                    for y in range(2019,2024):
                        key=str(y);by_year[ident][key]=by_year[ident].get(key,0)+int(with_exit[np.char.startswith(dates,key)].sum())
                    for d in np.flatnonzero(signal.any(axis=1)):
                        j=int(np.flatnonzero(signal[d])[0])
                        slot=int(m.SLOTS[j]);r=rank(slot,turn[d,j],sym,ident)
                        # Esito futuro MAI utilizzato nel confronto tra candidati.
                        keys=[k for k in (ident,"COMBINATA") if d not in books[k] or r<books[k][d][0]]
                        if keys:
                            event=(r,a[d,:lengths[d],:4].copy())
                            for k in keys:books[k][int(d)]=event
            print(f"{i:3}/{len(syms)} {sym:8} | I013 {len(books['I013']):4} sedute | I011 {len(books['I011']):4} | comb. {len(books['COMBINATA']):4}",flush=True)
    for k in IDS:
        expected=next(r["verifica"] for r in control["risultati"] if r["id"]==k)
        if obs[k]!=expected["osservazioni"] or any(by_year[k][x["periodo"]]!=x["osservazioni"] for x in expected["annuali"]):
            raise ValueError(f"{k}: replica dei conteggi non riuscita ({obs[k]} vs {expected['osservazioni']}).")
    print("Conteggi statistici replicati:",obs,flush=True)
    return dates,use,books,benchmark,dict(osservazioni_replicate=obs,segnali_causali=potential,qualita=quality,qqq=qqual,benchmark_copertura=bench_quality)

def benchmark_series(a,lengths,factors,use):
    # Prezzi split-adjusted; non total return, senza dividendi o costi.
    op=a[use,0,0].astype(float)/factors[use]
    end=a[use,lengths[use]-1,3].astype(float)/factors[use]
    goodopen=np.isfinite(op)&(op>0)
    goodclose=np.isfinite(end)&(end>0)
    good=goodopen&goodclose
    info=dict(sedute=len(use),open_mancanti=int((~goodopen).sum()),
              close_mancanti=int((~goodclose).sum()),sedute_intraday_con_estremi_validi=int(good.sum()),
              nota="QQQ intraday: giorni senza almeno uno dei due estremi esclusi (fattore 1); "
                   "buy-hold: nessun benchmark se manca il primo open o l'ultimo close, altrimenti ultimo close disponibile "
                   "per valorizzazioni intermedie mancanti, DD su sedute potenzialmente sottostimato.")
    # Non bloccare l'intero backtest se un prezzo del benchmark manca.
    benchmark={}
    if goodopen[0] and goodclose[-1]:
        close=end.copy();prev=op[0]
        for j in range(len(close)):
            if goodclose[j]:prev=close[j]
            else:close[j]=prev
        benchmark["QQQ_buy_hold"]=CAPITAL*close/op[0]
    ratio=np.ones(len(use))
    ratio[good]=end[good]/op[good]
    if good.any():benchmark["QQQ_intraday_lordo"]=CAPITAL*np.cumprod(ratio)
    return benchmark,info

def execution(path,slot,cash,bp):
    """Stop market intraday. Gap: open, altrimenti stop; costo simmetrico al fill."""
    fee=FEE if bp else 0.
    rate=bp/10000.
    entry=slot+1
    if entry>=len(path) or not np.isfinite(path[entry,0]) or path[entry,0]<=0:
        return None,"entrata_mancante"
    p=float(path[entry,0]);n=math.floor(max(0.,cash-fee)*FX/(p*(1+rate)))
    if n<=0:return None,"capitale_insufficiente"
    while n>0 and n*p*(1+rate)/FX+fee>cash+1e-8:n-=1
    if not n:return None,"capitale_insufficiente"
    def pnl(px):
        gross=n*(px-p)/FX;cost=n*(px+p)*rate/FX+2*fee
        return gross,cost,gross-cost
    stop=max(0.,((2*fee-STOP_EUR)*FX/n+p*(1+rate))/(1-rate))
    points=[pnl(p)[2]];missing=0
    x=None;reason="chiusura";when=len(path)-1
    for j in range(entry,len(path)):
        o,h,l,c=map(float,path[j])
        if not all(math.isfinite(v) and v>0 for v in (o,h,l,c)):
            missing+=1;continue
        if o<=stop:
            x=o;when=j;reason="stop_gap";points.append(pnl(x)[2]);break
        if l<=stop:
            # Sequenza high->stop prudenziale per drawdown (OHLC non ordina gli eventi).
            x=stop;when=j;reason="stop";points += [pnl(o)[2],pnl(h)[2],pnl(x)[2]];break
        points += [pnl(o)[2],pnl(h)[2],pnl(l)[2],pnl(c)[2]]
        if j==len(path)-1:x=c
    if x is None:
        # Non inventare un fill al close né retrodatare l'uscita a un prezzo precedente.
        # Scenario stress convenzionale, non trade realizzato; rende inaffidabile l'esito.
        x=0.;reason="uscita_irrisolta_stress";points.append(pnl(x)[2])
    gross,cost,net=pnl(x)
    return dict(qta=n,nozionale=n*p/FX,lordo=gross,costi=cost,netto=net,
                durata_min=when-entry+(1 if reason=="chiusura" else 0),motivo=reason,
                buchi=missing,punti=points),"ok"

def simulate(dates,use,book,mode,bp):
    cash=peak=intrapeak=CAPITAL;reserve=dd=ddi=0.;trades=[];daily=[]
    for d in use:
        before=cash+reserve
        gross=cost=net=0.;status="nessun_segnale";t=None
        if d in book:
            (slot,_,sym,ident),path=book[d]
            t,status=execution(path,slot,cash,bp)
            if t is not None:
                gross,cost,net=t["lordo"],t["costi"],t["netto"]
                for move in t.pop("punti"):
                    value=before+move;intrapeak=max(intrapeak,value);ddi=max(ddi,1-value/intrapeak)
                cash+=net
                trades.append(dict(data=str(dates[d]),strategia=ident,titolo=sym,
                                   minuto_entrata_NY=f"{(570+slot+1)//60:02}:{(570+slot+1)%60:02}",**t))
        total=cash+reserve
        newres=RESERVE*max(0.,total-peak);cash-=newres;reserve+=newres
        peak=max(peak,total);dd=max(dd,1-total/peak)
        intrapeak=max(intrapeak,total)
        daily.append(dict(data=str(dates[d]),patrimonio=total,operativo=cash,riserva=reserve,
                          lordo=gross,costi=cost,netto=net,trade=int(t is not None),
                          vinte=int(t is not None and net>0),stato=status,
                          strategia=t and ident,stop=int(t is not None and t["motivo"].startswith("stop")),
                          irrisolte=int(t is not None and t["motivo"]=="uscita_irrisolta_stress"),
                          buchi=t["buchi"] if t else 0))
    n=len(trades);equity=daily[-1]["patrimonio"]
    unresolved=sum(t["motivo"]=="uscita_irrisolta_stress" for t in trades)
    return dict(modalita=mode,bp_lato=bp,patrimonio=equity,operativo=cash,riserva=reserve,
        rendimento_pct=(equity/CAPITAL-1)*100,annuo_220_pct=((max(equity,0)/CAPITAL)**(220/len(use))-1)*100,
        drawdown_sedute_pct=100*dd,drawdown_intraday_stima_prudente_pct=100*ddi,
        operazioni=n,vinte=sum(t["netto"]>0 for t in trades),
        vinte_pct=100*sum(t["netto"]>0 for t in trades)/n if n else None,
        durata_media_min=sum(t["durata_min"] for t in trades)/n if n else None,
        giorni_segnale=len(book),giorni_operati=n,sedute=len(use),
        lordo_eur=sum(t["lordo"] for t in trades),costi_eur=sum(t["costi"] for t in trades),
        perdita_massima_trade_eur=max([0.]+[-t["netto"] for t in trades]),
        perdite_oltre_500=sum(t["netto"] < -STOP_EUR-.01 for t in trades),
        stop=sum(t["motivo"].startswith("stop") for t in trades),uscite_irrisolte=unresolved,
        entrate_mancanti=sum(r["stato"]=="entrata_mancante" for r in daily),
        trade_con_buchi=sum(t["buchi"]>0 for t in trades),esito_interpretabile=unresolved==0,
        annuali=periods(daily,4),mensili=periods(daily,7)),daily,trades

def periods(daily,chars):
    result=[];prev=CAPITAL
    for period in sorted({r["data"][:chars] for r in daily}):
        rows=[r for r in daily if r["data"].startswith(period)]
        last=rows[-1];value=last["patrimonio"]
        eq=np.array([prev]+[r["patrimonio"] for r in rows]);pk=np.maximum.accumulate(eq)
        dd=float(np.max(1-eq/pk))*100
        result.append(dict(periodo=period,sedute=len(rows),patrimonio=value,operativo=last["operativo"],
                           riserva=last["riserva"],rendimento_pct=(value/prev-1)*100 if prev>0 else None,
                           drawdown_sedute_pct=dd,lordo_eur=sum(r["lordo"] for r in rows),
                           costi_eur=sum(r["costi"] for r in rows),netto_eur=value-prev,
                           operazioni=sum(r["trade"] for r in rows),vinte=sum(r["vinte"] for r in rows)))
        prev=value
    return result

def bench_summary(name,values,dates,use):
    daily=[];prev=CAPITAL
    for d,p in zip(use,values):
        daily.append(dict(data=str(dates[d]),patrimonio=float(p),operativo=float(p),riserva=0.,
                          lordo=float(p)-prev,costi=0.,trade=0,vinte=0));prev=float(p)
    eq=np.r_[CAPITAL,values]
    return dict(nome=name,patrimonio=float(values[-1]),rendimento_pct=(float(values[-1])/CAPITAL-1)*100,
        annuo_220_pct=((float(values[-1])/CAPITAL)**(220/len(values))-1)*100,
        drawdown_sedute_pct=float(np.max(1-eq/np.maximum.accumulate(eq)))*100,
        annuali=periods(daily,4),mensili=periods(daily,7)),daily

def render(out,report):
    def eur(v):return f"{v:,.2f} €".replace(",","@").replace(".",",").replace("@",".")
    def pct(v):return "—" if v is None else f"{v:+.2f}%".replace(".",",")
    def rows_html(rows):
        return "".join("<tr>"+ "".join(f"<td>{x}</td>" for x in (r["periodo"],pct(r["rendimento_pct"]),eur(r["patrimonio"]),eur(r["lordo_eur"]),eur(r["costi_eur"]),r["operazioni"]))+"</tr>" for r in rows)
    def table(rows):return "<table><tr><th>Periodo</th><th>Rendimento</th><th>Patrimonio</th><th>P/L lordo</th><th>Costi</th><th>Trade</th></tr>"+rows_html(rows)+"</table>"
    def bars(rows):
        scale=max([1.]+[abs(r["rendimento_pct"] or 0) for r in rows])
        s=['<svg viewBox="0 0 760 280" width="100%" role="img" aria-label="Rendimento anno per anno e patrimonio finale">','<line x1="30" x2="730" y1="130" y2="130" stroke="#66717b"/>']
        step=700/len(rows)
        for i,r in enumerate(rows):
            x=30+(i+.5)*step;v=r["rendimento_pct"] or 0;h=94*abs(v)/scale;c="#3885d4" if v>=0 else "#e86d65"
            s.append(f'<rect x="{x-38}" y="{130-h if v>=0 else 130}" width="76" height="{h}" rx="5" fill="{c}"/><text x="{x}" y="{max(13,122-h) if v>=0 else min(240,145+h)}" text-anchor="middle" fill="#eee" font-size="13">{pct(v)}</text><text x="{x}" y="253" text-anchor="middle" fill="#eee" font-size="13">{r["periodo"]}</text><text x="{x}" y="273" text-anchor="middle" fill="#eee" font-size="12">{eur(r["patrimonio"])}</text>')
        return "".join(s)+"</svg>"
    s=['<!DOCTYPE html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Portafoglio statistico Nasdaq</title><style>body{background:#181b20;color:#e8ebef;font:15px system-ui;margin:0 auto;padding:24px;max-width:1100px}h1{font-size:28px}h2{margin-top:32px}article{background:#242931;padding:18px;border-radius:12px;margin:14px 0}.money{font-size:35px;font-weight:700;color:#5ed395}table{width:100%;border-collapse:collapse}th,td{text-align:right;border-bottom:1px solid #424852;padding:8px;white-space:nowrap}td:first-child,th:first-child{text-align:left}.scroll{overflow:auto}p{line-height:1.55;color:#bbc4cf}summary{cursor:pointer;margin:12px 0}</style><h1>Portafoglio statistico · 2019–2023</h1>',
       '<p>'+html.escape(POLICY)+'</p><p>Studio esplorativo, non validazione indipendente. Benchmark lordi senza dividendi/costi.</p>']
    for r in report["scenari"]:
        if r["bp_lato"]!=5:continue
        s += [f'<article><h2>{r["modalita"]} · 5 bp per lato</h2><div class="money">{eur(r["patrimonio"])}</div><p>Rendimento su 220 sedute {pct(r["annuo_220_pct"])} · DD intraday {r["drawdown_intraday_stima_prudente_pct"]:.2f}% · Riserva {eur(r["riserva"])} · {r["operazioni"]} trade · Uscite irrisolte {r["uscite_irrisolte"]}</p>',bars(r["annuali"]),'<div class="scroll">',table(r["annuali"]),'</div>']
        for y in range(2019,2024):s += [f'<details><summary>Mensili {y}</summary><div class="scroll">',table([v for v in r["mensili"] if v["periodo"].startswith(str(y))]),'</div></details>']
        s.append('</article>')
    for r in report["benchmark"]:s += [f'<article><h2>{r["nome"]}</h2><div class="money">{eur(r["patrimonio"])}</div>',bars(r["annuali"]),'<div class="scroll">',table(r["annuali"]),'</div></article>']
    s.append('</html>');(out/"grafici.html").write_text("".join(s),encoding="utf-8")

def selftest():
    path=np.tile([100.,101.,99.,100.5],(390,1))
    path[-1]=[100.,102.,99.,102.]
    t,_=execution(path,29,CAPITAL,5)
    assert t["motivo"]=="chiusura" and t["netto"]>0 and t["nozionale"]<=CAPITAL
    stopped=path.copy();stopped[40]=[100.,101.,70.,80.]
    t,_=execution(stopped,29,CAPITAL,5)
    assert t["motivo"]=="stop" and abs(t["netto"]+500)<1e-6
    stopped[40]=[70.,75.,65.,70.]
    t,_=execution(stopped,29,CAPITAL,5)
    assert t["motivo"]=="stop_gap" and t["netto"]<-500
    missing=path.copy();missing[30]=np.nan
    assert execution(missing,29,CAPITAL,5)[1]=="entrata_mancante"
    missing=path.copy();missing[-1]=np.nan
    assert execution(missing,29,CAPITAL,5)[0]["motivo"]=="uscita_irrisolta_stress"
    dates=np.array(["2019-01-02","2019-01-03","2019-01-04"])
    book={0:((29,-1.,"TEST","I013"),path),2:((29,-1.,"TEST","I011"),path)}
    r,d,t=simulate(dates,np.arange(3),book,"COMBINATA",5)
    assert r["operazioni"]==2 and r["riserva"]>0 and abs(r["patrimonio"]-r["operativo"]-r["riserva"])<1e-6
    assert r["annuali"][0]["netto_eur"]==r["patrimonio"]-CAPITAL
    assert rank(29,1000,"B","I011")<rank(34,99999,"A","I013")
    benchbars=np.tile(path[None,:,:],(3,1,1))
    v,q=benchmark_series(benchbars,np.array([390]*3),np.ones(3),np.arange(3))
    assert abs(v["QQQ_buy_hold"][-1]-10200)<1e-8
    assert abs(v["QQQ_intraday_lordo"][-1]-CAPITAL*1.02**3)<1e-6
    benchbars[1,-1]=np.nan
    v,q=benchmark_series(benchbars,np.array([390]*3),np.ones(3),np.arange(3))
    assert q["close_mancanti"]==1 and abs(v["QQQ_intraday_lordo"][-1]-CAPITAL*1.02**2)<1e-6
    print("SELFTEST OK: costi, quantità, stop, gap, dati mancanti, riserva, ranking.",flush=True)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--esito",type=Path);p.add_argument("--verifica",type=Path);p.add_argument("--out",type=Path,default=OUT)
    p.add_argument("--selftest",action="store_true");args=p.parse_args()
    selftest()
    if args.selftest:return
    if not m.ARCHIVE.is_file():raise SystemExit(f"Archivio mancante: {m.ARCHIVE}")
    src=locate("esito_statistico.json",args.esito);ctrl=locate("esito_verifica_esplorativa.json",args.verifica)
    report=json.loads(src.read_text());control=json.loads(ctrl.read_text())
    stamp=archive_stamp(m.ARCHIVE)
    h=hashlib.sha256(Path(__file__).read_bytes()+verify.code_hash().encode()).hexdigest()
    if (m.code_hash()!=report["versione"] or verify.code_hash()!=control["versione"]
        or stamp!=report["archivio"] or stamp!=control["archivio"]
        or hashlib.sha256(src.read_bytes()).hexdigest()!=control["ricerca_sha256"]
        or list(PERIOD[:2])!=control["periodo"]):
        raise SystemExit("Codice, archivio o report precedenti diversi: non eseguo la simulazione.")
    out=args.out.expanduser();out.mkdir(parents=True,exist_ok=True)
    done=out/"esito_portafoglio.json"
    if done.exists():raise SystemExit(f"Risultati già presenti: {done}. Nessuna sovrascrittura.")
    print("SIMULAZIONE PATRIMONIALE ESPLORATIVA | SOLO 2019–2023.",flush=True)
    dates,use,books,bench,info=scan(report,control,m.ARCHIVE)
    if archive_stamp(m.ARCHIVE)!=stamp:raise ValueError("Archivio cambiato durante la scansione.")
    scenarios=[];annual=[];monthly=[]
    for mode in MODES:
        for bp in BPS:
            r,days,trades=simulate(dates,use,books[mode],mode,bp);scenarios.append(r)
            write_csv(out/f"giornaliero_{mode}_{bp}bp.csv",days)
            write_csv(out/f"operazioni_{mode}_{bp}bp.csv",trades)
            for x in r["annuali"]:annual.append(dict(modalita=mode,bp_lato=bp,**x))
            for x in r["mensili"]:monthly.append(dict(modalita=mode,bp_lato=bp,**x))
            print(f'{mode:10} {bp:2}bp | EUR {r["patrimonio"]:.2f} | 220 sedute {r["annuo_220_pct"]:+.2f}% | DD intraday {r["drawdown_intraday_stima_prudente_pct"]:.2f}% | trade {r["operazioni"]}, vinte {r["vinte"]}, stop {r["stop"]}, oltre 500 {r["perdite_oltre_500"]}, irrisolte {r["uscite_irrisolte"]}',flush=True)
    benchmarks=[]
    for name,v in bench.items():
        r,days=bench_summary(name,v,dates,use);benchmarks.append(r)
        write_csv(out/f"giornaliero_{name}.csv",days)
        for x in r["annuali"]:annual.append(dict(modalita=name,bp_lato="lordo",**x))
        for x in r["mensili"]:monthly.append(dict(modalita=name,bp_lato="lordo",**x))
        print(f'{name} | EUR {r["patrimonio"]:.2f} | 220 sedute {r["annuo_220_pct"]:+.2f}% | DD sedute {r["drawdown_sedute_pct"]:.2f}%',flush=True)
    data=dict(versione=h,archivio=stamp,periodo=list(PERIOD[:2]),sedute=len(use),politica=POLICY,
              nota="Esplorativo su anni già consultati; bias di sopravvivenza; nessuna indipendenza statistica. "
              "Gap e buchi possono superare lo stop. Drawdown OHLC prudenziale, non tick-by-tick. "
              "Non incluse imposte/dividendi/interessi; benchmark lordi e cambio fisso. "
              "Uscita finale mancante: stress nozionale perso, non fill eseguito; scenario non interpretabile.",
              **info,scenari=scenarios,benchmark=benchmarks)
    write_csv(out/"annuali.csv",annual);write_csv(out/"mensili.csv",monthly)
    write_csv(out/"riepilogo.csv",[{k:v for k,v in r.items() if k not in ("annuali","mensili")} for r in scenarios+benchmarks])
    render(out,data);jsave(done,data)
    print("RISULTATO:",done,flush=True);print("GRAFICI:",out/"grafici.html",flush=True)

if __name__=="__main__":main()
