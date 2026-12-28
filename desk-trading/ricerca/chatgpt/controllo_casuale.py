"""Audit offline 2019-2023. Nessuna ottimizzazione o connessione al broker."""
import json, hashlib, zipfile, tempfile
from pathlib import Path
import numpy as np
import motore_obiettivo_20 as t
from motore_2004_2023 import write_csv, jsave
ROOT=Path.home()/'PROGETTO TRADING'
OUT=ROOT/'controllo_casuale_2019_2023'
N=1000
SEED=719231
IDS=(496,2089,2224)
S=t.m.SLOTS
K=('lordo','costi','netto','trade','vinte','target','stop','oltre_stop','buchi','irrisolte','ingressi_mancanti','doppi_tocchi','patrimonio','riserva','dd_intraday_pct')
def eligible(a):
    c=a[:,:,3].astype(float);v=a[:,:,4].astype(float)
    ok=np.isfinite(c)&(c>0)&np.isfinite(v)&(v>0)
    return (t.m.window_sum(np.where(ok,c*v,0.),5).astype(np.float32)>=500000)&(t.m.window_sum(ok,5)>=5)&(c[:,S]>=5)
def scan():
    original=t.read_symbol
    flags={}
    def capture(z,member,opens,lengths):
        a,c=original(z,member,opens,lengths)
        sym=Path(member).name[:-7].upper().removesuffix('.US')
        if sym not in t.m.ETF:flags[sym]=eligible(a)
        return a,c
    t.read_symbol=capture
    try:b=t.make_books('verifica')
    finally:t.read_symbol=original
    dates,l,sy,p,books,_,_=b
    mask=np.stack([flags[x][-len(dates):] for x in sy],axis=2)
    mask&=(S[None,:,None]+1<l[:,None,None])
    return b,mask
def choose(mask,slot,rng):
    # slot noto prima della scelta. Solo liquidità dei cinque minuti conclusi.
    d=np.arange(len(slot));valid=slot>=0
    pool=mask[d,np.maximum(slot,0)]
    count=pool.sum(1)
    rank=(rng.random(len(d))*count).astype(int)
    ix=(pool.cumsum(axis=1)>rank[:,None]).argmax(1)+1
    signals=np.zeros(mask.shape[:2],np.int16)
    use=valid&(count>0)
    signals[d[use],slot[use]]=ix[use]
    return signals
def first(signal):
    return np.where((signal!=0).any(1),(signal!=0).argmax(1),-1)
def pack(a):
    z=a[:,[3,4,5,6,7,11,12,13,14,15,16,17]]
    return np.r_[z.sum(0),a[-1,[0,2,19]]]
def check(a):
    if not (np.allclose(a[:,3]-a[:,4],a[:,5],atol=1e-6) and
            np.allclose(10000+np.cumsum(a[:,5]),a[:,0],rtol=0,atol=1e-5) and
            np.allclose(a[:,1]+a[:,2],a[:,0]) and np.all(a[:,6]<=1)
            and np.all(np.diff(a[:,2])>=-1e-7)):
        raise ValueError('Errore di riconciliazione')
def audit(b,mask,old,n=N):
    dates,l,sy,p,books,_,_=b
    if str(dates[-1])>'2023-12-31' or str(dates[0])<'2019-01-01':raise ValueError('Periodo errato')
    rng=np.random.default_rng(SEED);days=len(dates)
    periods=[('totale',slice(None))]
    for size in (4,7):
        lab=np.array([str(d)[:size] for d in dates])
        for label in np.unique(lab):
            ix=np.flatnonzero(lab==label);periods.append((str(label),slice(ix[0],ix[-1]+1)))
    bounds=np.array([x.start or 0 for s,x in periods if len(s)==4 and s!='totale'],int)
    reference={};times={}
    for id in IDS:
        f,m,h,frac,nt=t.GRID[id-1]
        times[id]=first(books[f,m])
        for bp in t.COSTS:
            r,a=t.execute(b,id-1,bp);check(a)
            if old:
                v=next(x for x in old['verifica'] if x['id']==id and x['bp_lato']==bp)
                for key in ('patrimonio','trade','lordo_eur','costi_eur','target_raggiunto','stop_raggiunto'):
                    if abs(v[key]-r[key])>.005:raise ValueError(f'Replica fallita {id} {bp} {key}')
            reference[id,bp]=pack(a)
    print('Replica bilanciata su 12 scenari. Confronto JSON:',bool(old),flush=True)
    stats={};mirror={5:[0,0],60:[0,0]}
    maxslot=(S[None,:]+1<l[:,None]).sum(1)
    for rep in range(n):
        slots=(rng.random(days)*maxslot).astype(int)
        random=choose(mask,slots,rng)
        sign=np.where(rng.random((days,1))<.5,1,-1).astype(np.int16)
        experiments=[('casuale',h,side,random*factor) for h in (5,60)
                     for side,factor in [('L',1),('S',-1),('LS',sign)]]
        for id in IDS:
            experiments.append((str(id),t.describe(id-1)['durata_max_min'],'L',choose(mask,times[id],rng)))
        for name,h,side,sig in experiments:
            for bp in t.COSTS:
                a=t.run(p,sig,l,S,h,.25,1,bp)
                if rep<3:check(a)
                key=(name,h,side,bp)
                if key not in stats:stats[key]=np.empty((n,len(periods),len(K)))
                # Totale, anni e mesi in un'unica somma cumulativa.
                if rep==0 and key==('casuale',5,'L',0):
                    start=np.array([sl.start or 0 for _,sl in periods])
                    end=np.array([sl.stop or days for _,sl in periods])
                c=np.vstack((np.zeros((1,12)),a[:,[3,4,5,6,7,11,12,13,14,15,16,17]].cumsum(0)))
                stats[key][rep,:,:12]=c[end]-c[start]
                stats[key][rep,:,12:]=a[end-1][:,[0,2,19]]
        # Controllo indipendente della simmetria a quantità identica e costo nullo.
        # Una seduta estratta a rotazione, capitale resettato; doppio tocco escluso.
        d=rep%days
        for h in mirror:
            pair=[t.run(p[:,d:d+1],random[d:d+1]*side,l[d:d+1],S,h,.25,1,0)[0] for side in (1,-1)]
            if all(x[6]==1 and x[15]==0 and x[17]==0 for x in pair):
                # Stop in gap al prezzo di open e target al limite sono asimmetrici per costruzione.
                if max(abs(x[5]) for x in pair)<=20.000001:
                    mirror[h][0]+=1;mirror[h][1]+=int(abs(pair[0][5]+pair[1][5])>1e-5)
        if (rep+1)%100==0:print('Estrazioni completate',rep+1,'/',n,flush=True)
    rows=[]
    for (name,h,side,bp),arr in stats.items():
        valid=arr[:,0,9]==0
        if not valid.any():raise RuntimeError('Tutte le repliche hanno uscite irrisolte: '+str((name,h,side,bp)))
        x=arr[valid];avg=x.mean(0);q=np.percentile(x[:,:,2],[5,50,95],axis=0)
        for i,(label,_) in enumerate(periods):
            row=dict(test=name,minuti=h,lato=side,bp=bp,periodo=label,repliche_valide=int(valid.sum()),
                escluse_irrisolte=int((~valid).sum()),**dict(zip(K,map(float,avg[i]))),
                netto_p05=float(q[0,i]),netto_mediano=float(q[1,i]),netto_p95=float(q[2,i]),
                positive_pct=float(100*np.mean(x[:,i,2]>0)))
            if name!='casuale' and i==0:
                v=reference[int(name),bp]
                row.update(originale_netto=float(v[2]),originale_lordo=float(v[0]),originale_trade=int(v[3]),
                    scarto_dalla_media=float(v[2]-avg[i,2]),percentile_originale=float(100*np.mean(x[:,i,2]<=v[2])))
            rows.append(row)
    return rows,mirror
def render(rows,out):
    s=['<!doctype html><meta charset="utf-8"><title>Controllo casuale</title><style>body{background:#18191b;color:#eee;font:15px system-ui;max-width:1020px;margin:auto;padding:20px}table{width:100%;text-align:right;border-collapse:collapse}td,th{padding:7px;border-bottom:1px solid #444}summary{cursor:pointer;padding:12px}b{display:block;height:8px;position:relative}section{overflow:auto}td:nth-child(2){min-width:170px}</style><h1>Ingressi casuali · 2019–2023</h1><p>Medie in euro su percorsi simulati validi. Blu = risultato lordo, arancio = costi a debito. Patrimonio a fine periodo, riserva inclusa. Intervallo dal 5° al 95° percentile del risultato netto.</p>']
    for r in rows:
        if r['periodo']!='totale':continue
        group=[x for x in rows if all(x[k]==r[k] for k in ('test','lato','minuti','bp'))]
        s.append(f'<details><summary>{r["test"]} · {r["lato"]} · {r["minuti"]} min · {r["bp"]} bp/lato · patrimonio {r["patrimonio"]:.2f} € · {r["repliche_valide"]} valide</summary>')
        for size in (4,7):
            a=[x for x in group if len(x["periodo"])==size]
            scale=max([1]+[max(abs(x["lordo"]),x["costi"]) for x in a])
            s.append('<section><table><tr><th>Periodo</th><th>Lordo e costi</th><th>Lordo</th><th>Costi</th><th>Netto</th><th>5° / 95°</th><th>Patrimonio</th></tr>')
            for x in a:
                s.append(f'<tr><td>{x["periodo"]}</td><td style="background:linear-gradient(90deg,transparent 49.7%,#666 50%,transparent 50.3%)">')
                for v,col in [(x['lordo'],'#579bea'),(-x['costi'],'#ef9b41')]:
                    s.append(f'<b style="left:{50+min(v,0)*49/scale}%;width:{abs(v)*49/scale}%;background:{col}"></b>')
                s.append(f'</td><td>{x["lordo"]:.2f}</td><td>{x["costi"]:.2f}</td><td>{x["netto"]:.2f}</td><td>{x["netto_p05"]:.0f} / {x["netto_p95"]:.0f}</td><td>{x["patrimonio"]:.2f}</td></tr>')
            s.append('</table></section>')
        s.append('</details>')
    (out/'grafici.html').write_text(''.join(s),encoding='utf8')
def main():
    if t.hcode()!='bd076ca2af7ff9d4c541127a99c8dc9dcc20333be62df76022de89e85670e1f7':raise SystemExit('Versione del motore diversa dal test originale')
    if not t.HAS_NUMBA:raise SystemExit('Usa la .venv del progetto')
    t.selftest()
    old=json.loads((t.OUT/'esito_obiettivo_20.json').read_text())
    if old['archivio']!=t.archive_stamp(t.m.ARCHIVE):raise SystemExit('Archivio diverso')
    OUT.mkdir(exist_ok=True,parents=True)
    done=OUT/'controllo.json'
    if done.exists():print('Già disponibile',done);return
    b,mask=scan()
    rows,mirror=audit(b,mask,old)
    totals=[x for x in rows if x['periodo']=='totale']
    for x in totals:
        if x['bp'] in (0,5):
            print(f"{x['test']:8} {x['minuti']:2}m {x['lato']:2} {x['bp']}bp | lordo {x['lordo']:+.2f} costi {x['costi']:.2f} netto {x['netto']:+.2f} | P5/P95 {x['netto_p05']:.0f}/{x['netto_p95']:.0f} | valide {x['repliche_valide']}",end=' ')
            print(f"originale {x['originale_netto']:+.2f} percentile {x['percentile_originale']:.1f}" if 'originale_netto' in x else '')
    print('Simmetria [controlli, anomalie]',mirror)
    for name,size in [('annuali',4),('mensili',7)]:write_csv(OUT/(name+'.csv'),[x for x in rows if len(x['periodo'])==size])
    write_csv(OUT/'riepilogo.csv',totals);render(rows,OUT)
    jsave(done,dict(seed=SEED,repliche=N,titoli=len(b[2]),sedute=len(b[0]),simmetria=mirror,
        nota='2019-2023, griglia 5 minuti, prezzi al minuto. Stesse date e primo orario per confronti abbinati, un solo tentativo anche se manca open. Ogni traiettoria con uscite irrisolte esclusa interamente. DD cumulativo. Percentili descrittivi. Campione attuale, prestito ipotetico.',risultati=rows))
    print('RISULTATO',done)
if __name__=='__main__':main()
