"""Ricerca offline sulle azioni. Esclusivamente archivio storico fino al 2023."""
import motore_obiettivo_20 as t
import numpy as np
import itertools,json,zipfile,hashlib,gc,sys
from pathlib import Path
from motore_2004_2023 import jsave,write_csv,metadata,list_symbols,read_symbol,calendar,split_factors,archive_stamp
OUT=t.OUT.parent/'quattro_analisi_2023'
S=t.m.SLOTS.astype(int);E=S+1
LAGS=(1,3,5,10)
F=('A Ritardi','B Divergenza','C Forza relativa','D Inversione')
WINDOW=((15,375),(30,90),(90,210),(210,375))
RULES=list(itertools.product(range(7),(1.5,2.5),range(4),(5,15,30,60,390),(.25,.5,1.),(1,3,5)))
def family(i):return F[max(0,RULES[i][0]-3)]
def desc(i):
    k,z,w,h,q,m=RULES[i]
    return dict(id=i+1,famiglia=family(i),tipo=f'ritardo {LAGS[k]} min' if k<4 else '15 min',direzione='L/S',
        soglia=z,finestra=list(WINDOW[w]),durata=h,frazione=q,max_trade=m)
def feature(a,l,f):
    c=a[:,:,3].astype(float);v=a[:,:,4].astype(float)
    ok=np.isfinite(c)&(v>0)
    turn=t.m.window_sum(np.where(ok,c*v,0.),5)
    liquid=(turn>=500000)&(c[:,S]>=5)&(t.m.window_sum(ok,5)==5)&(E<l[:,None])
    # I rapporti usano solo barre della stessa seduta. Liquidità su prezzi nominali.
    adj=c/f[:,None];op=a[:,0,0]/f
    r=[t.m.past_return(adj,op,ok,h) for h in (5,15)]
    return (*r,liquid)
def norm(x):
    return x/np.maximum(.0005,t.m.prior_mean(abs(x)))
def corr(x,y):
    # Correlazione su osservazioni comuni, senza sostituire i buchi con rendimenti nulli.
    a=np.isfinite(x).astype(float);b=np.isfinite(y).astype(float)
    x=np.where(a,x,0.);y=np.where(b,y,0.)
    n=a.T@b;den=np.maximum(n,1);u=x.T@b;v=a.T@y
    vx=(x*x).T@b-u*u/den;vy=a.T@(y*y)-v*v/den
    with np.errstate(invalid='ignore',divide='ignore'):
        r=(x.T@y-u*v/den)/np.sqrt(vx*vy)
    r[(n<5000)|(vx<=0)|(vy<=0)]=np.nan
    np.fill_diagonal(r,np.nan)
    return r,n
def learn(x,ys,sy):
    links=[];rows=[]
    for h,y in zip(LAGS,ys):
        r,n=corr(x,y);bank=[]
        for j,s in enumerate(sy):
            valid=np.flatnonzero(np.isfinite(r[:,j]))
            i=int(valid[np.argmax(abs(r[valid,j]))]) if len(valid) else None
            bank.append(None if i is None else [i,float(r[i,j])])
            for k,leader in enumerate(sy):
                if k!=j:rows.append(dict(anticipatore=leader,titolo=s,minuti=h,n=int(n[k,j]),r=float(r[k,j]) if np.isfinite(r[k,j]) else None,scelta=k==i))
        links.append(bank)
        print(h,'minuti, coppie con copertura sufficiente',int(np.isfinite(r).sum()),flush=True)
    write_csv(OUT/'coppie.csv',rows)
    return links
def load(start,end,links=None,universe=None):
    assert end<=2023 and start<=end
    fit=links is None
    d,o,l=calendar(f'{start if fit else start-1}-'+('01' if fit else '10')+'-01',f'{end}-12-31')
    ix=np.flatnonzero(d>=f'{start}-01-01');D=len(ix);J=len(S)
    with zipfile.ZipFile(t.m.ARCHIVE) as z:
        rec=metadata(z,str(d[-1]));members=list_symbols(z);sy=sorted(set(members)-t.m.ETF);N=len(sy)
        if universe is not None and sy!=universe:raise ValueError('Paniere cambiato')
        print(start,end,N,'azioni',D,'sedute',flush=True)
        if fit:
            x=np.full((D*J,N),np.nan);ys=[np.full_like(x,np.nan) for _ in LAGS]
        else:
            p=np.empty((N,D,390,4),np.float32)
            scores=np.full((7,D,J),-np.inf);book=np.zeros((7,D,J),np.int16)
            leaders=np.full((N,D,J),np.nan,np.float32);liq=np.zeros((N,D,J),bool)
            q,_=read_symbol(z,members['QQQ'],o,l);fac=split_factors('QQQ',d,rec)
            market=feature(q,l,fac)[1];bench=t.qqq_benchmark(q,l,fac,ix)
            def add(k,j,v,valid):
                take=valid&np.isfinite(v)&(abs(v)>scores[k])
                scores[k][take]=abs(v[take]);book[k][take]=np.where(v[take]>0,j+1,-j-1)
        cov=[]
        for j,sym in enumerate(sy):
            a,cov1=read_symbol(z,members[sym],o,l);cov.append(dict(titolo=sym,**cov1))
            r5,r15,ok=feature(a,l,split_factors(sym,d,rec))
            if fit:
                x[:,j]=np.where(ok,r5,np.nan).ravel()
                for h,y in zip(LAGS,ys):
                    with np.errstate(invalid='ignore',divide='ignore'):
                        ret=a[:,np.minimum(E+h,389),0].astype(float)/a[:,E,0]-1
                    y[:,j]=np.where(ok&(E+h<l[:,None]),ret,np.nan).ravel()
            else:
                p[j]=a[ix,:,:4];liq[j]=ok[ix];leaders[j]=np.where(ok[ix],norm(r5)[ix],np.nan)
                rel=norm(r15-market)[ix];marketdir=market[ix];stock=r15[ix]
                add(4,j,-rel,liq[j]&(stock*marketdir<0))
                add(5,j,rel,liq[j]&(rel*marketdir>0)&(marketdir*stock>0))
                add(6,j,-norm(r15)[ix],liq[j])
            if (j+1)%10==0 or j+1==N:print(j+1,'/',N,flush=True)
        write_csv(OUT/f'copertura_{start}.csv',cov)
        if fit:return sy,learn(x,ys,sy)
        for k,bank in enumerate(links):
            for j,item in enumerate(bank):
                if item is not None:
                    i,r=item;add(k,j,leaders[i]*np.sign(r),liq[j])
        return d[ix],l[ix],p,scores,book,bench
def signal(b,i):
    k,z,w,*_=RULES[i];lo,hi=WINDOW[w]
    return np.where((b[3][k]>=z)&(E>=lo)&(E<hi),b[4][k],0).astype(np.int16)
def simulate(b,i,bp,s):
    h,q,m=RULES[i][3:]
    a=t.run(b[2],s,b[1],S,h,q,m,bp)
    r=dict(**desc(i),bp_lato=bp,**t.metrics(a))
    for label,mask in [('utile_medio',a[:,5]>.005),('perdita_media',a[:,5]<-.005),('minuti_al_target',a[:,11]>0)]:
        r[label]=float(a[mask,10 if label=='minuti_al_target' else 5].mean()) if mask.any() else None
    r['target_pct_attive']=100*r['target_raggiunto']/max(1,r['giorni_operati'])
    r['stop_pct_attive']=100*r['stop_raggiunto']/max(1,r['giorni_operati'])
    return r,a
def diagnostic(b,s,q):
    # Una singola opportunità per volta, reset del capitale, senza altre operazioni.
    groups={};h=390
    for d,j in zip(*np.nonzero(s)):
        e=int(E[j]);side=int(s[d,j]);key=(e//60,'L' if side>0 else 'S')
        a=t.run(b[2][:,d:d+1],s[d:d+1,j:j+1],b[1][d:d+1],S[j:j+1],h,q,1,5)[0]
        groups.setdefault(key,[]).append(a)
    out=[]
    for (hour,side),rows in sorted(groups.items()):
        a=np.array(rows);x=a[(a[:,6]>0)&(a[:,15]==0)];n=len(x)
        def mean(v):return float(v.mean()) if len(v) else None
        out.append(dict(ora_da_apertura=hour+1,lato=side,segnali=len(a),validi=n,target_pct=mean(100*x[:,11]),
            stop_pct=mean(100*x[:,12]),minuti_target=mean(x[x[:,11]>0,10]),utile_medio=mean(x[x[:,5]>0,5]),
            perdita_media=mean(x[x[:,5]<0,5]),netto_medio=mean(x[:,5]),costi_medi=mean(x[:,4])))
    return out
def screen(b,ids,stage):
    rows=[];prev=None
    for i in ids:
        if RULES[i][:3]!=prev:s=signal(b,i);prev=RULES[i][:3]
        r,a=simulate(b,i,5,s);rows.append(r)
        if len(rows)%250==0:print(stage,len(rows),'/',len(ids),flush=True)
    write_csv(OUT/(stage+'.csv'),rows)
    return sorted(rows,key=lambda x:(not t.eligible(x),-x['media_seduta_eur'],x['drawdown_intraday_pct'],x['id']))
def main():
    if t.hcode()!='bd076ca2af7ff9d4c541127a99c8dc9dcc20333be62df76022de89e85670e1f7':raise SystemExit('Versione del motore diversa')
    if not t.HAS_NUMBA:raise SystemExit('Usa la .venv del progetto')
    t.selftest();OUT.mkdir(exist_ok=True,parents=True)
    stamp=t.archive_stamp(t.m.ARCHIVE)
    sig=[hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),stamp]
    def phase(name,func):
        path=OUT/(name+'.json')
        if path.exists():
            obj=json.loads(path.read_text())
            if obj['firma']!=sig:raise ValueError('Versione o archivio cambiato')
            print('Riprendo da',name);return obj['dati']
        obj=func()
        if t.archive_stamp(t.m.ARCHIVE)!=stamp:raise ValueError('Archivio cambiato')
        jsave(path,dict(firma=sig,dati=obj));gc.collect();return obj
    sy,links=phase('legami',lambda:load(2004,2010))
    def development():
        rows=screen(load(2011,2014,links,sy),range(len(RULES)),'sviluppo')
        # Anche se negative, conservare le migliori per diagnosi senza dichiararle valide.
        return [r for f in F for r in [x for x in rows if x['famiglia']==f and t.eligible(x)][:8]]
    dv=phase('candidate',development)
    def calibrate():
        rows=screen(load(2015,2018,links,sy),[x['id']-1 for x in dv],'calibrazione')
        selected=[];dev={x['id']:x for x in dv}
        for f in F:
            group=[x for x in rows if x['famiglia']==f and t.eligible(x)]
            if not group:continue
            r=max(group,key=lambda x:min(x['media_seduta_eur'],dev[x['id']]['media_seduta_eur']))
            selected.append(dict(id=r['id'],positiva_in_entrambe=min(r['netto_eur'],dev[r['id']]['netto_eur'])>0))
        return dict(risultati=rows,scelte=selected)
    cal=phase('congelate',calibrate)
    print('Configurazioni',len(RULES),'congelate',cal['scelte'],flush=True)
    done=OUT/'esito_quattro.json'
    if done.exists():print(done);return
    b=load(2019,2023,links,sy);results=[];diag=[]
    for sel in cal['scelte']:
        i=sel['id']-1;s=signal(b,i)
        diag.extend(dict(id=i+1,**row) for row in diagnostic(b,s,RULES[i][4]))
        for bp in (0,2,5,10):
            r,a=simulate(b,i,bp,s)
            if not np.allclose(a[:,0],10000+a[:,5].cumsum(),atol=1e-5,rtol=0):raise ValueError('Saldo')
            r.update(annuali=t.periods(b[0],a,4),mensili=t.periods(b[0],a,7),positiva_pre2019=sel['positiva_in_entrambe'])
            results.append(r);t.log(r,'VERIFICA')
    bench,quality=t.benchmark_rows(b[0],b[5])
    data=dict(firma=sig,configurazioni=len(RULES),titoli=len(sy),candidate=dv,calibrazione=cal,verifica=results,
        benchmark=bench,qualita_qqq=quality,diagnosi=diag,nota='Esplorativo. Prima fase 2004–10, selezione 2011–14 e 2015–18. Anche candidati negativi mostrati per diagnosi. Campione attuale e prestito short ipotetico. Durata 390 = chiusura. Diagnosi per segnale isolato fino a chiusura, con sovrapposizioni. Minuti al target = minuti in posizione stimati.')
    for key in ('annuali','mensili'):
        write_csv(OUT/(key+'.csv'),[dict(id=r['id'],bp=r['bp_lato'],**x) for r in results for x in r[key]])
    write_csv(OUT/'diagnosi.csv',diag)
    if t.archive_stamp(t.m.ARCHIVE)!=stamp:raise ValueError('Archivio cambiato')
    t.html_report(OUT,data);jsave(done,data);print('RISULTATO',done,'GRAFICI',OUT/'grafici.html')
if __name__=='__main__':main()
