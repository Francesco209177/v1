"""Diagnosi abbinata e selezione cronologica offline, solo archivio fino al 2023."""
import hashlib,json,itertools,gc,tempfile,sys
from pathlib import Path
import numpy as np
import motore_obiettivo_20 as t
from motore_2004_2023 import jsave,write_csv
OUT=t.OUT.parent/'inversa_ampia_2004_2023'
S=t.m.SLOTS
H=(5,15,30,60,120,390)
W=((0,390),(30,90),(90,210),(210,375))
BASE=[(i,d,k,w) for i in range(len(t.FAMILIES)) for d in range(3) for k in (1,-1) for w in range(4)]
PARAM=list(itertools.product(H,t.FRACTIONS,t.MAXTRADES))
COUNT=len(BASE)*len(PARAM)
def spec(n):
    a,b=divmod(n,len(PARAM))
    return BASE[a]+PARAM[b]
def title(n):
    f,d,k,w,h,q,m=spec(n);name,trend,vol,strong=t.FAMILIES[f]
    return dict(id=n+1,famiglia=name,tipo=('momentum' if trend==1 else 'reversal')+(' inverso' if k<0 else ' diretto'),
                direzione=(('LS','L','S') if k==1 else ('LS','S','L'))[d],
                filtro_volume=vol,forte=strong,finestra_min_da_apertura=list(W[w]),durata_max=h,frazione=q,max_trade=m)
def signals(b,n):
    f,d,k,w,*_=spec(n);lo,hi=W[w]
    return np.where((S+1>=lo)&(S+1<hi),b[4][f,d]*k,0).astype(np.int16)
def simulate(b,n,bp,s=None):
    if s is None:s=signals(b,n)
    h,q,m=spec(n)[4:]
    return t.run(b[3],s,b[1],S,h,q,m,bp)
def search(b,ids,path):
    rows=[];prev=-1
    for j,n in enumerate(ids):
        if n//len(PARAM)!=prev:
            sig=signals(b,n);prev=n//len(PARAM)
        a=simulate(b,n,5,sig)
        r=dict(**title(n),**t.metrics(a))
        rows.append(r)
        if (j+1)%1000==0:print(j+1,'/',len(ids),flush=True)
    write_csv(path,rows)
    return rows
def forward(b,id):
    f,d,h,q,m=t.GRID[id-1];return BASE.index((f,d,1,0))*len(PARAM)+PARAM.index((h,q,m))
def inverse(n):
    f,d,k,w,h,q,m=spec(n)
    return BASE.index((f,d,-k,w))*len(PARAM)+PARAM.index((h,q,m))
def movement(b,id):
    dates,l,sy,p,books,_,_=b
    sig=signals(b,forward(b,id))
    events=[]
    for d in range(len(l)):
        for j in np.flatnonzero(sig[d]):
            e=int(S[j])+1;symbol=int(sig[d,j])-1
            if e>=l[d]:continue
            px=float(p[symbol,d,e,0])
            if not np.isfinite(px) or px<=0 or int((2500*t.FX)/px)<1:continue
            # Primo ingresso eseguibile su budget fisso. Non si seleziona sull'esito.
            values=[]
            for h in H:
                end=int(l[d])
                if h==390 or e+h==end:x=p[symbol,d,end-1,3]
                elif e+h<end:x=p[symbol,d,e+h,0]
                else:x=np.nan
                values.append(100*(float(x)/px-1))
            events.append((str(dates[d])[:4],values));break
    rows=[]
    for y in ['totale']+sorted(set(z[0] for z in events)):
        mat=np.array([v for yr,v in events if y=='totale' or yr==y]).reshape(-1,len(H))
        for j,h in enumerate(H):
            x=mat[:,j];x=x[np.isfinite(x)]
            rows.append(dict(id=id,anno=y,minuti='chiusura' if h==390 else h,n=len(x),mancanti_o_oltre_chiusura=len(mat)-len(x),
              long_pct=float(x.mean()) if len(x) else None,short_pct=float(-x.mean()) if len(x) else None,
              mediana_long_pct=float(np.median(x)) if len(x) else None))
    return rows
def detail(b,n,bp):
    a=simulate(b,n,bp);r=dict(**title(n),bp_lato=bp,**t.metrics(a))
    if not np.allclose(a[:,0],10000+a[:,5].cumsum(),atol=1e-5,rtol=0):raise ValueError('Saldo')
    r.update(annuali=t.periods(b[0],a,4),mensili=t.periods(b[0],a,7))
    return r
def costcheck(b,n):
    s=signals(b,n);rows=[]
    for bp in [0.,1e-8]+[i/10 for i in range(1,101)]:
        a=simulate(b,n,bp,s);v=t.metrics(a)
        rows.append(dict(id=n+1,bp_lato=bp,netto=v['netto_eur'],trade=v['trade'],costi=v['costi_eur'],valido=v['interpretabile']))
    g=rows[0];good=[x for x in rows[1:] if x['valido'] and x['trade'] and x['netto']>=0]
    return dict(id=n+1,lordo_medio_eur=g['netto']/g['trade'] if g['trade'] and g['valido'] else None,
      netto_soli_fissi_e_prestito=rows[1]['netto'],massimo_bp_lato_non_negativo=good[-1]['bp_lato'] if good else None,
      costo_totale_medio_a_soglia=good[-1]['costi']/good[-1]['trade'] if good else None),rows
def main():
    if t.hcode()!='bd076ca2af7ff9d4c541127a99c8dc9dcc20333be62df76022de89e85670e1f7':raise SystemExit('Motore originale diverso')
    if not t.HAS_NUMBA:raise SystemExit('Attiva la .venv del progetto')
    t.selftest()
    old=json.loads((t.OUT/'esito_obiettivo_20.json').read_text())
    stamp=t.archive_stamp(t.m.ARCHIVE)
    if stamp!=old['archivio']:raise SystemExit('Archivio diverso')
    OUT.mkdir(parents=True,exist_ok=True)
    signature=dict(codice=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),archivio=stamp)
    def read(path):
        z=json.loads(path.read_text())
        if z['firma']!=signature:raise SystemExit('Versione diversa: conservare la cartella precedente con altro nome')
        return z
    def load(stage):
        b=t.make_books(stage)
        if b[2]!=old['sviluppo']['panieri'] or str(b[0][-1])>'2023-12-31':raise ValueError('Universo o periodo errato')
        return b
    done=OUT/'esito_inversa.json';dev=OUT/'sviluppo.json';lock=OUT/'congelate.json'
    if done.exists():read(done);print(done);return
    if not dev.exists():
        print('Configurazioni di sviluppo:',COUNT,flush=True)
        b=load('sviluppo');rows=search(b,range(COUNT),OUT/'sviluppo.csv')
        eligible=[r for r in rows if t.eligible(r) and r['netto_eur']>0]
        shortlist=[];seen=set()
        for r in sorted(eligible,key=t.ranking):
            n=r['id']-1;key=(spec(n)[0],r['direzione'],spec(n)[2])
            if key in seen:continue
            seen.add(key);shortlist.append(r)
            if len(shortlist)==80:break
        jsave(dev,dict(firma=signature,positive_ammissibili=len(eligible),scelte=shortlist))
        del b,rows,eligible;gc.collect()
    dv=read(dev)
    if not lock.exists():
        cal=[];final=[]
        if dv['scelte']:
            b=load('calibrazione')
            cal=search(b,[r['id']-1 for r in dv['scelte']],OUT/'calibrazione.csv')
            for r in sorted(cal,key=t.ranking):
                if t.eligible(r) and r['netto_eur']>0:
                    final.append(r['id']-1)
                    if len(final)==5:break
            del b;gc.collect()
        jsave(lock,dict(firma=signature,calibrazione=cal,finaliste=[n+1 for n in final]))
    frozen=read(lock)
    print('Positive ammissibili sviluppo',dv['positive_ammissibili'],'calibrate',len(frozen['calibrazione']),'finaliste',frozen['finaliste'],flush=True)
    b=load('verifica');ids=[];moves=[];labels={}
    for id in (2089,496):
        n=forward(b,id);inv=inverse(n)
        assert np.array_equal(signals(b,n),-signals(b,inv))
        for bp in t.COSTS:
            r=detail(b,n,bp);ref=next(x for x in old['verifica'] if x['id']==id and x['bp_lato']==bp)
            if any(abs(r[k]-ref[k])>.005 for k in ['patrimonio','trade','lordo_eur','costi_eur']):raise ValueError('Replica fallita '+str(id))
        labels[n]=str(id)+' long';labels[inv]=str(id)+' short inversa'
        ids.extend([n,inv]);moves.extend(movement(b,id))
    ids=list(dict.fromkeys(ids+[x-1 for x in frozen['finaliste']]))
    results=[];costs=[];curves=[]
    for n in ids:
        name=labels.get(n,'variante '+str(n+1))
        for bp in t.COSTS:
            r=detail(b,n,bp);r['id']=name;r['codice_griglia']=n+1;results.append(r)
            print(f"{name} {bp}bp | patrimonio {r['patrimonio']:.2f} lordo {r['lordo_eur']:+.2f} costi {r['costi_eur']:.2f} netto {r['netto_eur']:+.2f} DD {r['drawdown_intraday_pct']:.2f}% trade {r['trade']} irrisolte {r['uscite_irrisolte']}",flush=True)
        c,curve=costcheck(b,n);c['nome']=name;costs.append(c);curves.extend(curve);print(c)
    for x in moves:
        if x['anno']=='totale':print(x)
    benchmark,quality=t.benchmark_rows(b[0],b[5])
    data=dict(firma=signature,configurazioni=COUNT,positive_sviluppo=dv['positive_ammissibili'],calibrate=len(frozen['calibrazione']),
      finaliste=frozen['finaliste'],verifica=results,benchmark=benchmark,qualita_qqq=quality,movimenti=moves,soglie=costs,
      nota='Esplorativo 2019–2023 già osservato. Componenti attuali, prestito short ipotetico. Durata 390 = fino a chiusura salvo barriere. Soglia su griglia 0–10 bp per lato con commissioni e prestito, 1e-8 equivale a zero variabile. Nessun trade non vale pareggio. Movimenti senza stop su primo ingresso a nozionale iniziale fisso, escludendo orizzonti non disponibili. Nessuna garanzia di esecuzione.')
    for key in ('annuali','mensili'):
        write_csv(OUT/(key+'.csv'),[dict(nome=r['id'],bp=r['bp_lato'],**x) for r in results for x in r[key]])
    write_csv(OUT/'movimenti.csv',moves);write_csv(OUT/'curva_costi.csv',curves)
    if stamp!=t.archive_stamp(t.m.ARCHIVE):raise ValueError('Archivio cambiato')
    t.html_report(OUT,data);jsave(done,data);print('RISULTATO',done,'GRAFICI',OUT/'grafici.html')
if __name__=='__main__':main()
