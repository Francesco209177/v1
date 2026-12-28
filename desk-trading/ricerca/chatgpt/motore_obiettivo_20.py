#!/usr/bin/env python3
"""Ricerca offline: obiettivo giornaliero +20 EUR, limite -20 EUR.
Sviluppo 2004-14, calibrazione 2015-18, verifica esplorativa 2019-23.
Usa unicamente l'archivio 2004-2023; nessun accesso al broker o al desk.
"""
import argparse, csv, hashlib, html, itertools, json, math, zipfile
from pathlib import Path
import numpy as np
import motore_statistico_nasdaq as m
from motore_2004_2023 import (calendar, metadata, list_symbols, read_symbol, split_factors,
    archive_stamp, jsave, write_csv, njit, HAS_NUMBA)

CAPITAL=10000.
TARGET=20.
LOSS=20.
RESERVE=.33
FX=1.10
FEE=1.
SHORT=2./10000.
BASE_BP=5
COSTS=(0,2,5,10)
OUT=Path.home()/"PROGETTO TRADING"/"obiettivo_20_euro"
PERIODS={"sviluppo":("2004-01-01","2014-12-31","2004-01-01"),
         "calibrazione":("2015-01-01","2018-12-31","2014-09-01"),
         "verifica":("2019-01-01","2023-12-31","2018-09-01")}
# Famiglie fissate PRIMA della ricerca. Bins costruiti con le 20 sedute precedenti.
# f, modalità +1 momentum/-1 reversal, volume alto obbligatorio, soglia forte.
FAMILIES=[]
for f in ("movimento_5min","movimento_15min","movimento_30min","distanza_VWAP",
          "gap_apertura","relativo_QQQ_30min"):
    for trend in (1,-1):
        for strong in (False,True):
            FAMILIES.append((f,trend,False,strong))
for trend in (1,-1):
    for strong in (False,True):
        FAMILIES.append(("movimento_15min",trend,True,strong))
# 28 x 3 x 4 x 3 x 3 = 3024 ipotesi distinte.
HOLDS=(5,15,30,60)
FRACTIONS=(.25,.50,1.)
MAXTRADES=(1,3,5)
MODES=("LS","L","S")
GRID=list(itertools.product(range(len(FAMILIES)),range(len(MODES)),HOLDS,FRACTIONS,MAXTRADES))
# Indici del report giornaliero.
COLS=("patrimonio","operativo","riserva","lordo","costi","netto","trade","vinte","long","short",
      "durata_min_totale","target_raggiunto","stop_raggiunto","oltre_limite","buchi",
      "uscite_irrisolte","entrate_mancanti","doppi_tocchi","minimo_intraday","drawdown_intraday")
POLICY=("Target giornaliero fisso +20 EUR e stop giornaliero fisso -20 EUR sul P/L netto "
        "inclusi costi ipotizzati; massimo 1/3/5 operazioni sequenziali, una posizione alla volta. "
        "Ingresso al prossimo open del minuto dopo il segnale ogni 5 minuti, selezione per turnover "
        "ultimi 5 minuti osservabili, spareggio ticker alfabetico. Uscita a barriera giornaliera, "
        "limite di durata o fine seduta. Se entrambe le barriere sono toccate nello stesso minuto, "
        "stop prima; gap contro la posizione al prezzo di open, take profit a prezzo limite prudente. "
        "Nessun ordine quando il costo stimato di apertura+chiusura supera il budget residuo di perdita. "
        "Quantità intere; esposizione lorda <= capitale operativo disponibile, nessuna leva nozionale. "
        "Vendita short ipotetica: disponibilità del prestito e margini del broker non verificati. "
        "Riserva al 33% dei nuovi massimi patrimoniali a fine seduta; cambio fisso 1.10 USD/EUR. "
        "0bp ideale senza costi, 2/5/10bp per lato oltre 1 EUR per ordine e 2bp extra su short. "
        "Nessun dato 2024+; nessuna notizia. Non è una validazione indipendente nuova, gli anni sono già stati consultati.")
def hcode():
    return hashlib.sha256(Path(__file__).read_bytes()+m.code_hash().encode()).hexdigest()

def describe(ix):
    a,d,h,frac,n=GRID[ix]
    f,trend,vol,strong=FAMILIES[a]
    return dict(id=int(ix+1),famiglia=f,tipo="momentum" if trend==1 else "reversal",
                volume_alto=vol,segnale_forte=strong,direzione=MODES[d],durata_max_min=h,
                frazione_capitale=frac,max_trade_giorno=n)

def make_books(stage):
    begin,end,warm=PERIODS[stage];assert end<="2023-12-31"
    dates,opens,lengths=calendar(warm,end)
    use=np.flatnonzero(dates>=begin);D=len(use);J=len(m.SLOTS);R=len(FAMILIES)
    with zipfile.ZipFile(m.ARCHIVE) as z:
        records=metadata(z,end);members=list_symbols(z);syms=sorted(set(members)-m.ETF)
        if not syms:raise ValueError("Nessuna azione.")
        # Prezzi in RAM per UNA fase, mai tutti gli anni insieme. Nessun prezzo esportato.
        prices=np.empty((len(syms),D,390,4),np.float32)
        book=np.zeros((R,2,D,J),np.int16)
        scores=np.full(book.shape,-1.,np.float32)
        market=None;benchmark=None
        if "QQQ" in members:
            a,q=read_symbol(z,members["QQQ"],opens,lengths)
            factors=split_factors("QQQ",dates,records)
            market=m.market_features(a,lengths,factors)
            benchmark=qqq_benchmark(a,lengths,factors,use)
            del a
        feature={name:i for i,(name,_) in enumerate(m.FEATURES)}
        qual=[]
        print(f"{stage.upper()} {begin}–{end}: {len(syms)} AZIONI, {D} sedute, QQQ solo confronto.",flush=True)
        for i,sym in enumerate(syms):
            a,cov=read_symbol(z,members[sym],opens,lengths)
            prices[i]=a[use,:,:4]
            qual.append(dict(titolo=sym,**cov))
            if cov["valid"]:
                states,ret,vg,lg,dr,mr,fills=m.extract(a,lengths,split_factors(sym,dates,records),market)
                # Ret è calcolato dall'estrattore storico ma NON entra in nessun segnale, filtro o ranking.
                del ret,vg,lg,dr,mr,fills
                states=states[use]
                raw=a[use,:,3].astype(np.float64);vol=a[use,:,4].astype(np.float64)
                valid=np.isfinite(raw)&np.isfinite(vol)&(raw>0)&(vol>0)
                turn=m.window_sum(np.where(valid,raw*vol,0.),5).astype(np.float32)
                liq=(turn>=500_000)&(m.window_sum(valid,5)>=5)&(raw[:,m.SLOTS]>=5.)
                liq &= np.isfinite(raw[:,m.SLOTS])&(m.SLOTS[None,:]+1<lengths[use,None])
                for k,(f,trend,high,strong) in enumerate(FAMILIES):
                    state=states[:,:,feature[f]]
                    positive=state>= (4 if strong else 3)
                    negative=(state>=0)&(state<= (0 if strong else 1))
                    eligible=liq if not high else liq&(states[:,:,feature["volume_5min"]]==2)
                    signals=(positive,negative) if trend==1 else (negative,positive)
                    for di,mask in enumerate(signals):
                        choice=eligible&mask&(turn>scores[k,di])
                        scores[k,di][choice]=turn[choice]
                        book[k,di][choice]=(i+1) if di==0 else -(i+1)
                del states,raw,vol,valid,turn,liq
            del a
            print(f"{i+1:3}/{len(syms)} {sym:8} | barre valide {cov['valid']:9}",flush=True)
        # Trasforma i ranking long e short separati in tre modalità. Nessun esito futuro.
        allbook=np.empty((R,3,D,J),np.int16)
        allbook[:,1]=book[:,0];allbook[:,2]=book[:,1]
        choose_long=(scores[:,0]>scores[:,1])|((scores[:,0]==scores[:,1])&
            (np.abs(book[:,0])<=np.abs(book[:,1])))
        allbook[:,0]=np.where(choose_long,book[:,0],book[:,1])
    return dates[use],lengths[use],syms,prices,allbook,benchmark,qual

@njit(cache=True)
def run(prices,signals,lengths,slots,hold,fraction,maxtrades,bp,target=TARGET,loss=LOSS):
    D=len(lengths);out=np.zeros((D,20),np.float64)
    cash=CAPITAL;reserve=0.;peak=CAPITAL;intrapeak=CAPITAL;intradd=0.
    rate=bp/10000.;fee=FEE if bp>0 else 0.;borrow=SHORT if bp>0 else 0.
    for d in range(D):
        day_start=cash+reserve;dailymin=day_start;gross=0.;cost=0.;net=0.
        trades=0;wins=0;longs=0;shorts=0;duration=0;missing=0;unresolved=0;gaps=0;both=0
        targethit=0;stophit=0;last_exit=-1
        for j in range(len(slots)):
            if trades>=maxtrades or cash<=fee or net>=target-1e-8 or net<=-loss+1e-8:
                break
            slot=int(slots[j]);e=slot+1
            if slot<last_exit or e>=lengths[d]:continue
            sig=int(signals[d,j])
            if sig==0:continue
            side=1 if sig>0 else -1;sym=abs(sig)-1
            p=np.float64(prices[sym,d,e,0])
            if not np.isfinite(p) or p<=0:
                missing+=1;continue
            # Copertura monetaria dell'esposizione short; prestito/margini non garantiti.
            n=math.floor(max(cash*fraction-fee,0.)*FX/(p*(1+rate)))
            # Evita che le sole commissioni di andata/ritorno consumino la perdita residua.
            # Non si aumenta mai il rischio dopo una perdita.
            if n<=0:continue
            b=borrow if side<0 else 0.
            flatcost=n*p*(2*rate+b)/FX+2*fee
            if flatcost>=loss+net-1e-8:continue
            # P/L netto a prezzo x = n/FX * ((side-rate)*x-(side+rate+b)*p) - 2*fee.
            coef=side-rate
            tp=((target-net+2*fee)*FX/n+(side+rate+b)*p)/coef
            sl=((-loss-net+2*fee)*FX/n+(side+rate+b)*p)/coef
            x=np.nan;exitmin=e;reason=0
            limit=min(e+hold,int(lengths[d])-1)
            # Pessimista sui massimi/minimi intrabar; non conosciamo il loro ordine.
            marked=day_start+net-flatcost
            dailymin=min(dailymin,marked);intrapeak=max(intrapeak,marked)
            intradd=max(intradd,1-marked/intrapeak)
            for k in range(e,int(lengths[d])):
                o=np.float64(prices[sym,d,k,0]);h=np.float64(prices[sym,d,k,1])
                l=np.float64(prices[sym,d,k,2]);c=np.float64(prices[sym,d,k,3])
                if not(np.isfinite(o) and np.isfinite(h) and np.isfinite(l) and np.isfinite(c)):
                    gaps+=1;continue
                # A gap contro posizione si vende/ricompra all'open, non allo stop teorico.
                adverse_open=(side==1 and o<=sl) or (side==-1 and o>=sl)
                favorable_open=(side==1 and o>=tp) or (side==-1 and o<=tp)
                if adverse_open:
                    x=o;reason=2;exitmin=k
                elif favorable_open:
                    x=tp;reason=1;exitmin=k
                elif k>=limit and limit<int(lengths[d])-1:
                    # Timeout = open del minuto previsto, o primo open osservabile successivo.
                    x=o;exitmin=k;reason=3
                else:
                    adverse=(side==1 and l<=sl) or (side==-1 and h>=sl)
                    favorable=(side==1 and h>=tp) or (side==-1 and l<=tp)
                    if adverse and favorable:both+=1
                    if adverse:x=sl;reason=2;exitmin=k
                    elif favorable:x=tp;reason=1;exitmin=k
                    elif k==int(lengths[d])-1:x=c;reason=3;exitmin=k
                    # Escursione subita plausibile, troncata alle barriere.
                    best=h if side==1 else l;worst=l if side==1 else h
                    if side==1:best=min(best,tp);worst=max(worst,sl)
                    else:best=max(best,tp);worst=min(worst,sl)
                    if adverse and favorable:
                        # Se ordine ignoto, scegliamo stop prima; non accreditiamo il target.
                        best=o
                    highval=day_start+net+n/FX*(coef*best-(side+rate+b)*p)-2*fee
                    lowval=day_start+net+n/FX*(coef*worst-(side+rate+b)*p)-2*fee
                    intrapeak=max(intrapeak,highval)
                    intradd=max(intradd,1-lowval/intrapeak)
                    dailymin=min(dailymin,lowval)
                if not np.isnan(x):
                    break
            if np.isnan(x):
                # Nessun prezzo d'uscita osservabile: scenario stress, non un fill reale.
                # Long perde nozionale; short assume prezzo raddoppiato. Esito non validabile.
                x=0. if side==1 else p*2
                unresolved+=1;reason=4;exitmin=int(lengths[d])-1
            g=n*side*(x-p)/FX;co=n*(rate*(p+x)+b*p)/FX+2*fee;pn=g-co
            trades+=1;wins+=int(pn>0);longs+=int(side==1);shorts+=int(side==-1)
            duration+=max(1,exitmin-e+int(reason==1 or reason==2 or exitmin==int(lengths[d])-1))
            cash+=pn;net+=pn;gross+=g;cost+=co
            marked=day_start+net;dailymin=min(dailymin,marked)
            intrapeak=max(intrapeak,marked);intradd=max(intradd,1-marked/intrapeak)
            last_exit=exitmin+1 # un nuovo segnale deve essere successivo al minuto d'uscita
            if net>=target-1e-8:targethit=1;break
            if net<=-loss+1e-8:stophit=1;break
            if unresolved:break
        total=cash+reserve
        newres=RESERVE*max(total-peak,0.);cash-=newres;reserve+=newres
        peak=max(peak,total);intrapeak=max(intrapeak,total)
        out[d,0]=total;out[d,1]=cash;out[d,2]=reserve
        out[d,3]=gross;out[d,4]=cost;out[d,5]=net;out[d,6]=trades;out[d,7]=wins
        out[d,8]=longs;out[d,9]=shorts;out[d,10]=duration;out[d,11]=targethit;out[d,12]=stophit
        out[d,13]=int(net < -loss-.01);out[d,14]=gaps;out[d,15]=unresolved;out[d,16]=missing
        out[d,17]=both;out[d,18]=dailymin;out[d,19]=100*intradd
    return out

def metrics(a):
    end=float(a[-1,0]);pk=np.maximum.accumulate(np.r_[CAPITAL,a[:,0]])[1:]
    tr=int(a[:,6].sum());active=int(np.sum(a[:,6]>0))
    positive=int(np.sum(a[:,5]>.005));negative=int(np.sum(a[:,5]<-.005))
    return dict(patrimonio=end,operativo=float(a[-1,1]),riserva=float(a[-1,2]),
      rendimento_pct=100*(end/CAPITAL-1),annuo_220_pct=100*((max(end,0)/CAPITAL)**(220/len(a))-1),
      drawdown_sedute_pct=float(100*np.max(1-a[:,0]/pk)),drawdown_intraday_pct=float(a[-1,19]),
      lordo_eur=float(a[:,3].sum()),costi_eur=float(a[:,4].sum()),netto_eur=float(a[:,5].sum()),
      media_seduta_eur=float(a[:,5].mean()),media_5_sedute_eur=float(a[:,5].mean()*5),
      sedute=len(a),giorni_operati=active,giorni_positivi=positive,giorni_negativi=negative,
      giorni_zero=len(a)-positive-negative,positivi_pct=100*positive/len(a),
      target_raggiunto=int(a[:,11].sum()),stop_raggiunto=int(a[:,12].sum()),
      oltre_limite=int(a[:,13].sum()),perdita_max_giorno_eur=float(max(0.,-np.min(a[:,5]))),
      trade=tr,vinte=int(a[:,7].sum()),vinte_pct=100*float(a[:,7].sum())/tr if tr else None,
      long=int(a[:,8].sum()),short=int(a[:,9].sum()),durata_media_min=float(a[:,10].sum()/tr) if tr else None,
      buchi=int(a[:,14].sum()),uscite_irrisolte=int(a[:,15].sum()),entrate_mancanti=int(a[:,16].sum()),
      doppi_tocchi=int(a[:,17].sum()),interpretabile=bool(a[:,15].sum()==0))

def execute(bundle,ix,bp):
    d,l,sy,p,b,_,_=bundle
    fam,mode,h,frac,n=GRID[ix]
    a=run(p,b[fam,mode],l,m.SLOTS,h,frac,n,bp)
    return dict(**describe(ix),bp_lato=bp,**metrics(a)),a

def eligible(row):
    # Soglia di copertura SOLO per selezione; mai obbligo di entrare.
    return row["interpretabile"] and row["giorni_operati"]>=max(80,.20*row["sedute"])

def ranking(row):
    # Preferenza a risultato economico medio per seduta; stesse soglie di target e stop.
    # Non selezionare un profilo non interpretabile come valido.
    return (not eligible(row),-row["media_seduta_eur"],row["drawdown_intraday_pct"],row["id"])

def select_development(rows,maxn=24):
    selected=[];counts={}
    for r in sorted(rows,key=ranking):
        if not eligible(r):continue
        family=(r["famiglia"],r["tipo"])
        if counts.get(family,0)>=2:continue
        selected.append(r["id"]-1);counts[family]=counts.get(family,0)+1
        if len(selected)>=maxn:break
    return selected

def periods(dates,a,chars):
    result=[];prev=CAPITAL
    for label in sorted(set(str(d)[:chars] for d in dates)):
        mask=np.array([str(d).startswith(label) for d in dates]);x=a[mask];value=float(x[-1,0])
        pk=np.maximum.accumulate(np.r_[prev,x[:,0]])[1:]
        result.append(dict(periodo=label,sedute=len(x),patrimonio=value,operativo=float(x[-1,1]),
            riserva=float(x[-1,2]),rendimento_pct=100*(value/prev-1) if prev>0 else None,
            drawdown_sedute_pct=float(100*np.max(1-x[:,0]/pk)),lordo_eur=float(x[:,3].sum()),
            costi_eur=float(x[:,4].sum()),netto_eur=float(x[:,5].sum()),trade=int(x[:,6].sum()),
            vinte=int(x[:,7].sum()),long=int(x[:,8].sum()),short=int(x[:,9].sum()),
            giorni_positivi=int(np.sum(x[:,5]>.005)),giorni_negativi=int(np.sum(x[:,5]<-.005)),
            giorni_operati=int(np.sum(x[:,6]>0)),target_raggiunto=int(x[:,11].sum()),
            stop_raggiunto=int(x[:,12].sum()),oltre_limite=int(x[:,13].sum()),
            uscite_irrisolte=int(x[:,15].sum())))
        prev=value
    return result

def qqq_benchmark(a,lengths,factors,use):
    # Solo confronto lordo. Nessun dato/ordine del QQQ usato per il portafoglio.
    op=a[use,0,0].astype(float)/factors[use]
    end=a[use,lengths[use]-1,3].astype(float)/factors[use]
    good_o=np.isfinite(op)&(op>0);good_c=np.isfinite(end)&(end>0);good=good_o&good_c
    book={}
    if good_o[0] and good_c[-1]:
        cl=end.copy();prev=op[0]
        for j in range(len(cl)):
            if good_c[j]:prev=cl[j]
            else:cl[j]=prev
        book["QQQ_buy_hold"]=(CAPITAL*cl/op[0],None,None)
    ratio=np.ones(len(use));ratio[good]=end[good]/op[good]
    if good.any():book["QQQ_intraday_lordo"]=(CAPITAL*np.cumprod(ratio),None,None)
    # Benchmark intraday netto con capitale non accantonato, partecipazione giornaliera, stesso scenario 5bp.
    if good.all():
        values=[];gross=[];costs=[];cash=CAPITAL;rate=BASE_BP/10000.
        # Prezzi nominali per quantità intere, rettificati solo per buy-hold.
        for j in range(len(use)):
            p=float(a[use[j],0,0]);x=float(a[use[j],lengths[use[j]]-1,3])
            n=math.floor(max(cash-FEE,0.)*FX/(p*(1+rate)))
            g=n*(x-p)/FX if n>0 else 0.
            co=n*rate*(p+x)/FX+2*FEE if n>0 else 0.
            cash+=g-co;values.append(cash);gross.append(g);costs.append(co)
        book["QQQ_intraday_5bp"]=(np.array(values),np.array(gross),np.array(costs))
    return book,dict(sedute=len(use),open_mancanti=int((~good_o).sum()),close_mancanti=int((~good_c).sum()),
                     nota="QQQ lordo senza dividendi; intraday lordo con giorni mancanti esclusi. Netto 5bp solo se estremi completi, senza riserva.")

def benchmark_rows(dates,benchmark):
    if benchmark is None:return [],{}
    book,qual=benchmark;result=[]
    for name,(v,g,co) in book.items():
        a=np.zeros((len(v),len(COLS)),np.float64);a[:,0]=a[:,1]=v
        a[:,5]=np.diff(np.r_[CAPITAL,v]);a[:,3]=a[:,5] if g is None else g
        if co is not None:
            a[:,4]=co;a[:,6]=co>0;a[:,7]=(a[:,5]>0)&(a[:,6]>0);a[:,8]=a[:,6]
        pk=np.maximum.accumulate(np.r_[CAPITAL,v])[1:]
        result.append(dict(nome=name,patrimonio=float(v[-1]),rendimento_pct=100*(float(v[-1])/CAPITAL-1),
          annuo_220_pct=100*((float(v[-1])/CAPITAL)**(220/len(v))-1),drawdown_sedute_pct=float(100*np.max(1-v/pk)),
          annuali=periods(dates,a,4),mensili=periods(dates,a,7)))
    return result,qual

def log(r,stage):
    print(f'{stage} #{r["id"]:04} {r["famiglia"]} {r["tipo"]} {r["direzione"]} '
          f'| {r["bp_lato"]}bp | EUR {r["patrimonio"]:.2f} | 220 sed. {r["annuo_220_pct"]:+.2f}% '
          f'| media 5 sedute EUR {r["media_5_sedute_eur"]:+.2f} | DD {r["drawdown_intraday_pct"]:.2f}% '
          f'| +20: {r["target_raggiunto"]}, -20: {r["stop_raggiunto"]}, trade {r["trade"]}, '
          f'oltre stop {r["oltre_limite"]}, irrisolte {r["uscite_irrisolte"]}',flush=True)

def html_report(out,data):
    def eur(v):return f'{v:,.2f} €'.replace(',','@').replace('.',',').replace('@','.')
    def pct(v):return '—' if v is None else f'{v:+.2f}%'.replace('.',',')
    def table(rows):
        keys=("periodo","rendimento_pct","patrimonio","lordo_eur","costi_eur","netto_eur","trade","giorni_positivi","target_raggiunto","stop_raggiunto")
        names=("Periodo","Risultato %","Patrimonio","Lordo","Costi","Netto","Trade","Giorni +","Target +20","Stop -20")
        def value(k,v):
            if k=="rendimento_pct":return pct(v)
            if k.endswith("_eur") or k=="patrimonio":return eur(v)
            return str(v)
        return "<div class='scroll'><table><thead><tr>"+''.join(f'<th>{x}</th>' for x in names)+"</tr></thead><tbody>"+''.join(
            "<tr>"+''.join(f'<td>{value(k,r[k])}</td>' for k in keys)+"</tr>" for r in rows)+"</tbody></table></div>"
    def bars(rows):
        scale=max([1.]+[abs(r["rendimento_pct"] or 0.) for r in rows]);s=['<svg viewBox="0 0 760 278" width="100%" role="img"><line x1="30" x2="730" y1="130" y2="130" stroke="#66717b"/>']
        step=700/len(rows);bw=min(76.,step*.62)
        for i,r in enumerate(rows):
            x=30+(i+.5)*step;v=r["rendimento_pct"] or 0.;h=90*abs(v)/scale;c="#3885d4" if v>=0 else "#e86d65"
            s.append(f'<rect x="{x-bw/2}" y="{130-h if v>=0 else 130}" width="{bw}" height="{h}" rx="5" fill="{c}"/><text x="{x}" y="{122-h if v>=0 else 145+h}" text-anchor="middle" fill="#eee" font-size="{13 if len(rows)<=5 else 10}">{pct(v)}</text><text x="{x}" y="253" text-anchor="middle" fill="#eee" font-size="13">{r["periodo"] if len(rows)<=5 else r["periodo"][-2:]}</text><text x="{x}" y="273" text-anchor="middle" fill="#eee" font-size="{12 if len(rows)<=5 else 9}">{eur(r["patrimonio"])}</text>')
        return "".join(s)+"</svg>"
    def costbars(rows):
        if not rows:return ""
        maximum=max([1.]+[max(abs(r["lordo_eur"]),abs(r["costi_eur"])) for r in rows])
        step=680/len(rows);bw=min(35.,step*.32)
        s=['<svg viewBox="0 0 760 220" width="100%" role="img" aria-label="Lordo e costi"><text x="30" y="16" fill="#5097e4" font-size="13">■ Lordo</text><text x="120" y="16" fill="#e8a34c" font-size="13">■ Costi</text><line x1="30" x2="730" y1="110" y2="110" stroke="#66717b"/>']
        for i,r in enumerate(rows):
            x=40+(i+.5)*step;g=r["lordo_eur"];c=-r["costi_eur"]
            for dx,v,col in ((-bw-2,g,"#5097e4"),(2,c,"#e8a34c")):
                h=76*abs(v)/maximum;y=110-h if v>=0 else 110
                s.append(f'<rect x="{x+dx}" y="{y}" width="{bw}" height="{h}" rx="3" fill="{col}"/>')
            s.append(f'<text x="{x}" y="205" font-size="11" fill="#eee" text-anchor="middle">{r["periodo"] if len(rows)<=5 else r["periodo"][-2:]}</text>')
        return "".join(s)+"</svg>"
    s=['<!DOCTYPE html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Obiettivo giornaliero 20 euro</title><style>body{background:#181b20;color:#e8ebef;font:15px system-ui;margin:0 auto;padding:24px;max-width:1100px}article{background:#242931;padding:18px;border-radius:12px;margin:14px 0}.money{font-size:35px;font-weight:700;color:#5ed395}table{width:100%;border-collapse:collapse}th,td{text-align:right;border-bottom:1px solid #424852;padding:8px;white-space:nowrap}th:first-child,td:first-child{text-align:left}.scroll{overflow:auto}p{line-height:1.55;color:#bbc4cf}summary{cursor:pointer;margin:12px 0}</style><h1>Obiettivo giornaliero +20 / −20 € · 2019–2023</h1>',
       '<p>'+html.escape(POLICY)+'</p><p>'+html.escape(data["nota"])+'</p>']
    for r in data["verifica"]:
        if r["bp_lato"]!=BASE_BP:continue
        s += [f'<article><h2>#{r["id"]} · {r["famiglia"]} {r["tipo"]} {r["direzione"]}</h2><div class="money">{eur(r["patrimonio"])}</div><p>220 sedute {pct(r["annuo_220_pct"])} · media 5 sedute {eur(r["media_5_sedute_eur"])} · DD intraday {r["drawdown_intraday_pct"]:.2f}% · Riserva {eur(r["riserva"])} · trade {r["trade"]} · uscite irrisolte {r["uscite_irrisolte"]}</p>',bars(r["annuali"]),costbars(r["annuali"]),table(r["annuali"])]
        for y in range(2019,2024):
            months=[v for v in r["mensili"] if v["periodo"].startswith(str(y))]
            if months:s += [f'<details><summary>Mensili {y}</summary>',bars(months),costbars(months),table(months),'</details>']
        s.append("</article>")
    for r in data["benchmark"]:
        s += [f'<article><h2>{r["nome"]}</h2><div class="money">{eur(r["patrimonio"])}</div>',bars(r["annuali"]),table(r["annuali"]),"</article>"]
    s.append("</html>");(out/"grafici.html").write_text("".join(s),encoding="utf-8")

def selftest():
    # Due giorni 12 minuti, test con slot artificiali. Un solo titolo, deterministic fill.
    p=np.full((1,2,12,4),100.,np.float32);length=np.array([12,12]);slots=np.array([0,5])
    sig=np.array([[1,1],[1,1]],np.int16)
    p[0,0,1]=[100,102,100,101];p[0,1,1]=[100,100,98,99]
    r=run(p,sig,length,slots,5,1.,5,5)
    assert np.allclose(r[:,5],[20,-20]),r
    assert np.all(r[:,6]==1) and r[0,11]==1 and r[1,12]==1
    assert abs(r[0,2]-6.6)<1e-6 and abs(r[-1,0]-CAPITAL)<1e-6
    # Short e stop prima se entrambi toccati.
    p[0,0,1]=[100,102,98,100];p[0,1,1]=[100,100,98,99]
    r=run(p,-sig,length,slots,5,.5,5,5)
    assert r[0,17]==1 and abs(r[0,5]+20)<1e-6 and r[1,11]==1
    # Gap successivo alla prima barra e perdita oltre limite.
    p[:]=100.;p[0,0,2]=[97,98,96,97]
    r=run(p,sig,length,slots,5,.5,5,5)
    assert r[0,5]<-20 and r[0,13]==1
    # Timeout e più trade, niente nuove entrate dopo target.
    p[:]=100.;r=run(p,sig,length,slots,1,.25,5,2)
    assert r[0,6]==2 and r[0,5]<0 and r[0,5]>-20
    p[:]=100.;p[0,0,2]=[99.95,100,99.9,100];p[0,0,6]=[100,103,100,102]
    r=run(p,sig,length,slots,1,.25,5,5)
    assert r[0,6]==2 and abs(r[0,5]-20)<1e-6 and r[0,11]==1
    # Benchmark netto attribuisce davvero i costi.
    q=np.tile(np.array([100.,102.,99.,101.,1000.]),(2,12,1))
    v,quality=qqq_benchmark(q,length,np.ones(2),np.arange(2))
    test_dates=np.array(["2019-01-02","2019-01-03"])
    rr,_=benchmark_rows(test_dates,(v,quality));bb=next(x for x in rr if x["nome"]=="QQQ_intraday_5bp")
    yy=bb["annuali"][0]
    assert yy["costi_eur"]>0 and abs(yy["lordo_eur"]-yy["costi_eur"]-yy["netto_eur"])<1e-6
    # Mancanza del prezzo di entrata: non eseguito. Uscita irrisolta segnalata.
    p[:]=100.;p[0,0,1]=np.nan
    r=run(p,sig,length,slots,1,.25,5,2)
    assert r[0,16]==1
    p[:]=100.;p[0,0,2:]=np.nan
    r=run(p,sig,length,slots,1,.25,5,2)
    assert r[0,15]==1
    print("SELFTEST OK: L/S, soglie giornaliere, gap, costi, accantonamento, timeout, buchi.",flush=True)

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("--out",type=Path,default=OUT)
    parser.add_argument("--selftest",action="store_true");args=parser.parse_args()
    selftest()
    if args.selftest:return
    if not HAS_NUMBA:raise SystemExit("Serve numba: usa la .venv del progetto.")
    if not m.ARCHIVE.is_file():raise SystemExit(f"Archivio mancante: {m.ARCHIVE}")
    from gc import collect
    stamp=archive_stamp(m.ARCHIVE);h=hcode();out=args.out.expanduser();out.mkdir(parents=True,exist_ok=True)
    file=out/"esito_obiettivo_20.json";freeze=out/"congelate_prima_del_2019.json"
    before=out/"candidati_sviluppo.json"
    if file.exists():raise SystemExit(f"Risultato già presente: {file}")
    def check(s):
        if s["versione"]!=h or s["archivio"]!=stamp:raise SystemExit("Archivio o codice cambiato; usa una cartella --out nuova.")
    def unchanged():
        if archive_stamp(m.ARCHIVE)!=stamp:raise ValueError("Archivio cambiato durante il test.")
    print(f"GRIGLIA PREDEFINITA: {len(GRID)} configurazioni. Target +20, limite -20 EUR. 5bp per lato nella selezione.",flush=True)
    if freeze.exists():
        state=json.loads(freeze.read_text());check(state)
    else:
        if before.exists():
            dev=json.loads(before.read_text());check(dev)
        else:
            b=make_books("sviluppo");rows=[]
            for ix in range(len(GRID)):
                r,_=execute(b,ix,BASE_BP);rows.append(r)
                if (ix+1)%100==0 or ix+1==len(GRID):print(f"SVILUPPO {ix+1}/{len(GRID)}",flush=True)
            selected=select_development(rows)
            print("Candidati allo sviluppo:",len(selected),flush=True)
            write_csv(out/"sviluppo_tutte_configurazioni.csv",rows)
            annual_dev=[];monthly_dev=[]
            for i in selected:
                log(rows[i],"SVILUPPO")
                _,a=execute(b,i,BASE_BP)
                rows[i]["annuali"]=periods(b[0],a,4);rows[i]["mensili"]=periods(b[0],a,7)
                annual_dev.extend(dict(id=i+1,bp_lato=BASE_BP,**x) for x in rows[i]["annuali"])
                monthly_dev.extend(dict(id=i+1,bp_lato=BASE_BP,**x) for x in rows[i]["mensili"])
            write_csv(out/"annuali_sviluppo.csv",annual_dev);write_csv(out/"mensili_sviluppo.csv",monthly_dev)
            unchanged()
            dev=dict(versione=h,archivio=stamp,panieri=b[2],numero_configurazioni=len(rows),
                     eleggibili=sum(eligible(r) for r in rows),positive=sum(eligible(r) and r["netto_eur"]>0 for r in rows),
                     candidati=selected,risultati=[rows[i] for i in selected])
            jsave(before,dev);del b,rows;collect()
        if not dev["candidati"]:raise SystemExit("Nessun candidato con copertura e qualità sufficienti. Non apro il 2019–2023.")
        b=make_books("calibrazione")
        if b[2]!=dev["panieri"]:raise ValueError("Universo cambiato.")
        cal=[];annual_cal=[];monthly_cal=[]
        for ix in dev["candidati"]:
            r,a=execute(b,ix,BASE_BP);cal.append(r);log(r,"CALIBRAZIONE")
            r["annuali"]=periods(b[0],a,4);r["mensili"]=periods(b[0],a,7)
            annual_cal.extend(dict(id=r["id"],bp_lato=BASE_BP,**x) for x in r["annuali"])
            monthly_cal.extend(dict(id=r["id"],bp_lato=BASE_BP,**x) for x in r["mensili"])
        write_csv(out/"calibrazione.csv",[{k:v for k,v in x.items() if k not in ("annuali","mensili")} for x in cal])
        write_csv(out/"annuali_calibrazione.csv",annual_cal);write_csv(out/"mensili_calibrazione.csv",monthly_cal)
        dmap={r["id"]:r for r in dev["risultati"]}
        # Passa prima chi è positivo in entrambi i periodi e con qualità sufficiente.
        # Se nessuno passa, i migliori rimangono esplorativi senza essere chiamati validati.
        def calrank(r):
            both=eligible(r) and r["netto_eur"]>0 and dmap[r["id"]]["netto_eur"]>0
            return (not both,not eligible(r),-min(r["media_seduta_eur"],dmap[r["id"]]["media_seduta_eur"]),
                    r["drawdown_intraday_pct"],r["id"])
        finalists=[r for r in sorted(cal,key=calrank) if eligible(r)][:3]
        if not finalists:raise SystemExit("Nessun candidato con qualità sufficiente in calibrazione; non apro il 2019–2023.")
        unchanged()
        state=dict(versione=h,archivio=stamp,panieri=dev["panieri"],sviluppo=dev,calibrazione=cal,
                   ids=[r["id"]-1 for r in finalists],positivi_due_periodi=[
                    r["id"] for r in finalists if r["netto_eur"]>0 and dmap[r["id"]]["netto_eur"]>0])
        jsave(freeze,state);del b;collect()
    print("CONGELATE PRIMA DEL CONTROLLO 2019-2023:",[i+1 for i in state["ids"]],flush=True)
    b=make_books("verifica")
    if b[2]!=state["panieri"]:raise ValueError("Universo cambiato.")
    results=[];annual=[];monthly=[]
    for ix in state["ids"]:
        for bp in COSTS:
            r,a=execute(b,ix,bp);log(r,"VERIFICA")
            r["annuali"]=periods(b[0],a,4);r["mensili"]=periods(b[0],a,7);results.append(r)
            for x in r["annuali"]:annual.append(dict(id=r["id"],bp_lato=bp,**x))
            for x in r["mensili"]:monthly.append(dict(id=r["id"],bp_lato=bp,**x))
            # Solo aggregati di P/L, nessun prezzo grezzo esportato.
            write_csv(out/f"giornaliero_{r['id']}_{bp}bp.csv",
                      [dict(data=str(d),**{k:float(v) for k,v in zip(COLS,x)}) for d,x in zip(b[0],a)])
    benchmarks,bq=benchmark_rows(b[0],b[5])
    for r in benchmarks:
        print(f'{r["nome"]} | EUR {r["patrimonio"]:.2f} | 220 sedute {r["annuo_220_pct"]:+.2f}% | DD sedute {r["drawdown_sedute_pct"]:.2f}%',flush=True)
        for x in r["annuali"]:annual.append(dict(id=r["nome"],bp_lato="benchmark",**x))
        for x in r["mensili"]:monthly.append(dict(id=r["nome"],bp_lato="benchmark",**x))
    unchanged()
    data=dict(versione=h,archivio=stamp,periodo=list(PERIODS["verifica"][:2]),politica=POLICY,
      nota="Ricerca esplorativa su universo dei componenti attuali (survivorship bias) e anni già visti; "
           "nessuna correzione statistica per data mining sufficiente a dichiarare una strategia provata. "
           "Barre OHLC: tocco non garantisce esecuzione, costi e prestito short ipotetici, gap possono superare "
           "lo stop. Uscite irrisolte sono stress convenzionale, non risultati validi. Nessun dato 2024+. "
           "Risultati al netto dei costi di scenario, prima delle imposte. QQQ buy-hold comprende overnight.",
      configurazioni_testate=len(GRID),configurazioni_calibrate=len(state["calibrazione"]),
      configurazioni_verificate=len(state["ids"]),scenari_verifica=len(results),
      sviluppo=state["sviluppo"],calibrazione=state["calibrazione"],congelate=state["ids"],
      positive_sviluppo_calibrazione=state["positivi_due_periodi"],verifica=results,benchmark=benchmarks,
      benchmark_qualita=bq,qualita_verifica=b[6])
    write_csv(out/"annuali.csv",annual);write_csv(out/"mensili.csv",monthly)
    write_csv(out/"riepilogo.csv",[{k:v for k,v in r.items() if k not in ("annuali","mensili")} for r in results+benchmarks])
    html_report(out,data);jsave(file,data)
    print("RISULTATO:",file,flush=True);print("GRAFICI:",out/"grafici.html",flush=True)
if __name__=="__main__":main()
