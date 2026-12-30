"""Suoni del teatro di Monty Hall: da registrazioni libere a dati/suoni/*.mp3, dati/suoni.json e dati/FONTI-suoni.txt
   python3 -I lavori/suoni.py CARTELLA_GREZZI [gruppo o suono ...]      (serve ffmpeg con lame e rubberband; niente gruppi = tutto)
In CARTELLA_GREZZI finiscono i file scaricati (solo quelli che servono): clip CC0 di FSD50K presi a pezzi dall'archivio su Zenodo, campioni
d'orchestra CC0 di VSCO 2 CE, la risposta all'impulso della sala Usina del Arte (OpenAIR, CC BY 4.0).
Ogni mp3 e' una striscia: uno schiocco a 0,1 s per ritrovare lo sfasamento del decodificatore, poi i suoni separati da 90 ms di silenzio.
I giri hanno prima e dopo la propria continuazione, cosi' la giunta non si sente. Nessun oscillatore: tutto quello che suona e' stato registrato."""
import sys,json,subprocess,pathlib,struct,zlib,zipfile,time,re,urllib.request,urllib.parse
import numpy as np,scipy.signal as sg
from scipy.ndimage import minimum_filter1d
SR=44100;db=lambda v:10**(v/20)
# ───────── misure ─────────
def _bi(t,f,g,q):
    A=10**(g/40);w=2*np.pi*f/SR;a=np.sin(w)/(2*q);c=np.cos(w)
    if t=='hp':b=[(1+c)/2,-(1+c),(1+c)/2];d=[1+a,-2*c,1-a]
    elif t=='lp':b=[(1-c)/2,1-c,(1-c)/2];d=[1+a,-2*c,1-a]
    elif t=='alto':s=2*np.sqrt(A)*a;b=[A*((A+1)+(A-1)*c+s),-2*A*((A-1)+(A+1)*c),A*((A+1)+(A-1)*c-s)];d=[(A+1)-(A-1)*c+s,2*((A-1)-(A+1)*c),(A+1)-(A-1)*c-s]
    elif t=='basso':s=2*np.sqrt(A)*a;b=[A*((A+1)-(A-1)*c+s),2*A*((A-1)-(A+1)*c),A*((A+1)-(A-1)*c-s)];d=[(A+1)+(A-1)*c+s,-2*((A-1)+(A+1)*c),(A+1)+(A-1)*c-s]
    else:b=[1+a*A,-2*c,1-a*A];d=[1+a/A,-2*c,1-a/A]
    return np.array(b+d)/d[0]
def filtra(x,*f):
    """filtri in cascata: ('hp',freq,0,q) ('lp',..) ('alto',freq,dB,q) ('basso',..) ('campana',freq,dB,q)"""
    return sg.sosfilt(np.array([_bi(*q) for q in f]),x,axis=0)
due=lambda x:np.stack([x,x],1) if x.ndim==1 else x
def momento(x,fin=.4,passo=.01):
    """sonorita' percepita (BS.1770, pesatura K) in finestre di fin secondi; il mono conta come due altoparlanti"""
    z=filtra(due(x),('alto',1500,4,.7071),('hp',38,0,.5));n=int(fin*SR);z=np.concatenate([np.zeros((n,2)),z,np.zeros((n,2))]);c=np.cumsum(np.concatenate([[0],(z*z).sum(1)]));i=np.arange(0,len(z)-n,int(passo*SR));return -.691+10*np.log10((c[i+n]-c[i])/n+1e-12)
def forte(x):return momento(x).max()
def media(x):
    m=momento(x,.4,.1);m=m[m>-70]
    if not len(m):return -70
    e=lambda v:10*np.log10((10**(v/10)).mean());return e(m[m>e(m)-10])
# ───────── mattoni ─────────
def banda(x,hp=0,lp=0,o=2):
    if hp:x=sg.sosfilt(sg.butter(o,hp,'hp',fs=SR,output='sos'),x,axis=0)
    if lp:x=sg.sosfilt(sg.butter(o,min(lp,SR*.49),'lp',fs=SR,output='sos'),x,axis=0)
    return x
def pulisci(x,quiete=None,q=20,k=1.6,giu=.06):
    """toglie il fondo costante: la soglia per banda viene da un tratto di quiete (a,b in secondi) o dai momenti piu' quieti"""
    if x.ndim==2:return np.stack([pulisci(x[:,c],quiete,q,k,giu) for c in range(x.shape[1])],1)
    N=2048;H=512;w=np.hanning(N+1)[:-1];y=np.pad(x,(N,N+H));m=(len(y)-N)//H;F=np.fft.rfft(np.stack([y[i*H:i*H+N]*w for i in range(m)]),axis=1);A=np.abs(F)
    if quiete:i,j=[int((t*SR+N)/H) for t in quiete];s=np.sqrt((A[i:max(i+3,j-3)]**2).mean(0))*1.25
    else:s=np.percentile(A[3:-4],q,axis=0)
    s=np.convolve(np.pad(s,2,'edge'),np.ones(5)/5,'valid');G=np.clip((A-k*s)/np.maximum(A,1e-9),giu,1)
    for _ in range(2):G[1:-1]=(G[:-2]+2*G[1:-1]+G[2:])/4
    G[:,1:-1]=(G[:,:-2]+2*G[:,1:-1]+G[:,2:])/4
    f=np.fft.irfft(F*G,N,axis=1)*w;o=np.zeros(len(y));d=np.zeros(len(y))
    for i in range(m):o[i*H:i*H+N]+=f[i];d[i*H:i*H+N]+=w*w
    return (o/np.maximum(d,1e-3))[N:N+len(x)]
def velocita(x,r):
    """come cambiare i giri a un nastro: r>1 piu' corto e piu' acuto"""
    if abs(r-1)<1e-6:return x.copy()
    y=sg.resample_poly(x,4,1,axis=0);n=int(len(x)/r);t=np.arange(n)*r*4;i=np.minimum(t.astype(int),len(y)-2);f=t-i
    if r>1:y=banda(y,0,SR*.45/r/4,4)
    return y[i]*(1-f)+y[i+1]*f if y.ndim==1 else y[i]*(1-f)[:,None]+y[i+1]*f[:,None]
def allunga(x,r,semi=0):
    """cambia la durata (r>1 piu' lungo) e l'altezza separatamente, con Rubber Band"""
    c=1 if x.ndim==1 else 2;p=subprocess.run(['ffmpeg','-v','error','-f','f32le','-ar',str(SR),'-ac',str(c),'-i','-','-af','rubberband=tempo=%.5f:pitch=%.5f:pitchq=quality'%(1/r,2**(semi/12)),'-f','f32le','-'],input=np.concatenate([x,np.zeros((int(.2*SR),)+x.shape[1:])]).astype(np.float32).tobytes(),capture_output=True,check=True).stdout
    y=np.frombuffer(p,np.float32).astype(float);y=y.reshape(-1,2) if c==2 else y;return y[:int(len(x)*r)]
def sfuma(x,fi,fo):
    a=int(fi*SR);b=min(int(fo*SR),len(x));x=x.copy();k=(lambda v:v) if x.ndim==1 else (lambda v:v[:,None])
    if a:x[:a]*=k(np.sin(np.linspace(0,np.pi/2,a))**2)
    if b:x[-b:]*=k(np.cos(np.linspace(0,np.pi/2,b))**2)
    return x
def inviluppo(x,*p):
    """guadagno a tratti: (secondo, valore) uniti da linee"""
    t=np.arange(len(x))/SR;g=np.interp(t,[q[0] for q in p],[q[1] for q in p]);return x*g if x.ndim==1 else x*g[:,None]
def limita(x,t=.84,avanti=.003,rilascio=.09):
    """limitatore che guarda avanti: nessun picco oltre t, nessuna onda spianata"""
    y=due(x);p=np.abs(y).max(1)
    if p.max()<=t:return x
    H=16;m=len(p)//H+1;q=np.pad(p,(0,m*H-len(p))).reshape(m,H).max(1);g=np.minimum(1,t/np.maximum(q,1e-9));L=max(1,int(avanti*SR/H));g=minimum_filter1d(g,2*L+1);k=1-np.exp(-H/SR/rilascio);r=1.
    o=np.empty(m)
    for i in range(m):r=min(g[i],r+(1-r)*k);o[i]=r
    w=np.hanning(2*L+3)[1:-1];o=np.convolve(np.pad(o,L,'edge'),w/w.sum(),'valid');G=np.interp(np.arange(len(p)),np.arange(m)*H+H/2,o);z=y*G[:,None];z=np.clip(z,-t*1.02,t*1.02);return z if x.ndim==2 else z[:,0]
def somma(*q,st=None):
    """q = (segnale, ritardo s, guadagno[, pan -1..1])"""
    q=[(a+(0,))[:4] for a in q];s=st if st is not None else any(a[0].ndim==2 or a[3] for a in q);n=max(int(round(a[1]*SR))+len(a[0]) for a in q);o=np.zeros((n,2)) if s else np.zeros(n)
    for x,t,g,p in q:
        i=int(round(t*SR))
        if s:x=due(x)*np.array([np.cos((p+1)*np.pi/4),np.sin((p+1)*np.pi/4)])*2**.5
        o[i:i+len(x)]+=x*g
    return o
def norma(x,l=0):
    """porta il momento piu' forte a l LUFS"""
    return x*db(l-forte(x))
def largo(x,seme=1,dur=.028,quanto=.8):
    """da un canale a due: code brevissime e diverse a destra e a sinistra (rumore di velluto), stesso colore, ampiezza naturale"""
    r=np.random.default_rng(seme);n=int(dur*SR);o=[]
    for c in range(2):
        h=np.zeros(n);m=int(dur*2400);p=np.sort(r.integers(int(.0006*SR),n,m));h[p]=r.choice([-1,1],m)*np.exp(-p/n*3.2);h/=np.sqrt((h*h).sum());h*=quanto;h[0]=np.sqrt(1-quanto**2)
        o.append(sg.fftconvolve(x,h)[:len(x)])
    return np.stack(o,1)
def giro(x,L,w=1.2,cerca=.25):
    """chiude in tondo L secondi circa di x: la fine si dissolve nell'inizio nel punto in cui si somigliano di piu'"""
    y=due(x);w=int(w*SR);n=int(L*SR);c=int(cerca*SR);m=y.mean(1);r=m[:w];hi=min(len(m)-w,n+c);z=m[n-c:hi+w];k=sg.fftconvolve(z,r[::-1],'valid');s=np.cumsum(np.concatenate([[0],z*z]));k=k/(np.sqrt((s[w:]-s[:-w])[:len(k)]*(r*r).sum())+1e-9);j=int(k.argmax());n=n-c+j;q=max(0,min(.98,float(k[j])))
    f=np.linspace(0,1,w);a=np.sin(f*np.pi/2)**2;g=np.sqrt(a*a+(1-a)**2+2*q*a*(1-a));o=y[:n].copy();o[:w]=(y[:w]*a[:,None]+y[n:n+w]*(1-a)[:,None])/g[:,None];return (o if x.ndim==2 else o[:,0]),q
# ───────── registrazioni ─────────
GR=pathlib.Path(sys.argv[1] if len(sys.argv)>1 and not sys.argv[1].startswith('-') else '/tmp/monty/lavoro/suoni').resolve();MEM={};USATI=set()
UA={'User-Agent':'audio-fetch/1.0 (generic client)'}
def rete(u,a=None,b=None):
    for k in range(6):
        try:
            h=dict(UA);
            if a is not None:h['Range']='bytes=%d-%d'%(a,b-1)
            return urllib.request.urlopen(urllib.request.Request(u,headers=h),timeout=120).read()
        except Exception as e:
            a_=getattr(e,'headers',None) and e.headers.get('Retry-After');a_=int(a_) if a_ and a_.isdigit() else 0;print('  riprovo',u[-60:],e,'fra',max(a_+5,5+10*k),'s',flush=True);time.sleep(max(a_+5,5+10*k))
    raise RuntimeError('non arriva '+u)
ZE='https://zenodo.org/api/records/4060432/files/FSD50K.%s/content';PARTI={'eval':(3221225472,1,3037675767),'dev':(3221225472,5,2306663327)}
def pezzi(p,d,a,n):
    """n byte dell'archivio a volumi p, dal disco d in posizione a"""
    o=b'';g,u,z=PARTI[p]
    while n>0:
        m=z if d==u else g;q=min(n,m-a)
        if q>0:o+=rete(ZE%(p+'_audio.'+('zip' if d==u else 'z%02d'%(d+1))),a,a+q);n-=q
        d+=1;a=0
    return o
def indice():
    f=GR/'indice.json'
    if f.exists():return json.loads(f.read_text())
    t={}
    for p,(g,u,z) in PARTI.items():
        c=pezzi(p,u,z-66000,66000);k=c.rfind(b'PK\5\6');_,_,dc,_,n,s,o,_=struct.unpack('<IHHHHIIH',c[k:k+22]);c=pezzi(p,dc,o,s);i=0
        while c[i:i+4]==b'PK\1\2':
            h=struct.unpack('<IHHHHHHIIIHHHHHII',c[i:i+46]);nm=c[i+46:i+46+h[10]].decode()
            if nm.endswith('.wav'):t[nm.split('/')[-1][:-4]]=['FSD50K.%s_audio'%p,h[13],h[16],h[8],h[9],h[4],h[7],h[10]]
            i+=46+h[10]+h[11]+h[12]
    GR.mkdir(parents=True,exist_ok=True);f.write_text(json.dumps(t));return t
def leggi(f):
    c=int(subprocess.run(['ffprobe','-v','error','-show_entries','stream=channels','-of','csv=p=0',str(f)],capture_output=True,check=True).stdout.split()[0])
    x=np.frombuffer(subprocess.run(['ffmpeg','-v','error','-i',str(f),'-af','aresample=resampler=soxr','-ar',str(SR),'-f','f32le','-'],capture_output=True,check=True).stdout,np.float32).astype(float)
    return x if c==1 else x.reshape(-1,c)
def fsd(i,a=0,b=None):
    """una registrazione CC0 di FSD50K, tagliata fra a e b secondi"""
    i=str(i);USATI.add(('fsd',i))
    if i not in MEM:
        f=GR/'fsd/wav'/(i+'.wav')
        if not f.exists():
            p,d,o,cs,us,m,crc,ln=indice()[i];p=p[7:-6];z=pezzi(p,d,o,30+ln+80+cs);h=struct.unpack('<HH',z[26:30]);k=30+h[0]+h[1]
            if len(z)<k+cs:z+=pezzi(p,d,o+len(z),k+cs-len(z))
            w=z[k:k+cs];w=zlib.decompress(w,-15) if m==8 else w;assert zlib.crc32(w)==crc;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(w)
        x=leggi(f);MEM[i]=x-x.mean(0)
    return MEM[i][int(a*SR):int(b*SR) if b else None].copy()
def vsco(p):
    """un campione stereo di VSCO 2 Community Edition (CC0)"""
    USATI.add(('vsco',p))
    if p not in MEM:
        f=GR/'vsco/repo'/p
        if not f.exists():f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(rete('https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/'+urllib.parse.quote(p)))
        x=leggi(f);MEM[p]=due(x-x.mean(0))
    return MEM[p].copy()
def altro(nome,u):
    """un file libero preso da un indirizzo qualsiasi (Wikimedia a volte fa aspettare dieci minuti)"""
    USATI.add(('altro',nome))
    if nome not in MEM:
        f=GR/'grezzi'/nome
        if not f.exists():f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(rete(u))
        x=leggi(f);MEM[nome]=x-x.mean(0)
    return MEM[nome].copy()
def usina(c):
    """risposta all'impulso della sala sinfonica Usina del Arte, canale W, X o Y del microfono Soundfield (OpenAIR, CC BY 4.0)"""
    USATI.add(('ir','usina'));f=GR/'ir'/('usina_b_%s.wav'%c)
    if not f.exists():f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(rete('https://webfiles.york.ac.uk/OPENAIR/IRs/usina-del-arte-symphony-hall/b-format/ir_%s_m5.s1.wav'%c))
    return leggi(f)
_S={}
def risposta(diretto=False):
    """due cardioidi incrociati ricavati dal Soundfield; senza diretto restano solo i muri della sala"""
    if diretto not in _S:
        w,x,y=(usina(c) for c in 'wxy');k=int(np.argmax(np.abs(w)>np.abs(w).max()*.3));k=max(0,k-int(.001*SR));a=np.radians(55);n=int(2.45*SR)
        h=np.stack([.5*(2**.5*w+np.cos(a)*x+s*np.sin(a)*y) for s in(1,-1)],1)[k:k+n];h=banda(h,32)
        if not diretto:h=h*np.interp(np.arange(len(h))/SR,[0,.0035,.008],[0,0,1])[:,None]
        h=sfuma(h,0,.7);_S[diretto]=h/np.sqrt((h*h).sum()/2)
    return _S[diretto]
def sala(x,quanto=-12,pre=0,hp=90,lp=7500,coda=2.4,secco=1):
    """mette un suono nella sala: quanto = riverbero in dB rispetto al suono asciutto"""
    y=due(x);h=banda(risposta(),hp,lp);h=h/np.sqrt((h*h).sum()/2);h=sfuma(h[:int(coda*SR)],0,min(.5,coda*.5));r=np.stack([sg.fftconvolve(y[:,c],h[:,c]) for c in(0,1)],1);p=int(pre*SR);o=np.zeros((len(r)+p,2));o[:len(y)]+=y*secco;o[p:]+=r*db(quanto);return o
def salatonda(x,quanto=-12,hp=90,lp=7500,secco=1):
    """come sala, ma per un giro: la coda rientra dall'inizio"""
    y=due(x);n=len(y);r=sala(y,quanto,0,hp,lp,2.4,0);m=-(-len(r)//n)*n;r=np.pad(r,((0,m-len(r)),(0,0))).reshape(-1,n,2).sum(0);return y*secco+r
# ───────── orchestra di campioni veri (VSCO 2 CE) ─────────
NOTE={'C':0,'C#':1,'D':2,'D#':3,'E':4,'F':5,'F#':6,'G':7,'G#':8,'A':9,'A#':10,'B':11}
def M(s):
    """'A#3' o 'Bb3' -> numero midi (La4 = 69)"""
    if isinstance(s,(int,float)):return s
    g=re.match(r'([A-G])([#b]?)(-?\d)$',s);return 12*(int(g[3])+1)+NOTE[g[1]]+(g[2]=='#')-(g[2]=='b')
Sz='Strings/Solo Contrabass/'
# nome: (file, ottave da aggiungere al nome scritto nel file, note campionate, anticipo dell'attacco in secondi)
STR={
'arpa':('Strings/Harp/KSHarp_%s_mf.wav',0,'A2 A4 A6 B1 B3 B5 B6 C3 C5 D2 D4 D6 E3 E5 F2 F4 F6 G3 G5',0),
'celesta':('Percussion/Glock/glock_medium_%s.wav',1,'C5 C6 C7 G4 G5 G6',0),
'vc':('Strings/Cello Section/susvib/susvib_%s_v1_1.wav',1,'A2 B1 B3 C1 C3 D2 D4 E1 E3 F2 F4 G1 G3',.09),
'vcf':('Strings/Cello Section/susvib/susvib_%s_v3_1.wav',1,'A2 B1 B3 C1 C3 D2 D4 E1 E3 F2 F4 G1 G3',.05),
'vle':('Strings/Viola Section/susvib/ViolaEns_susvib_%s_v1_1.wav',1,'A3 B2 B4 C2 C4 D2 D3 D5 E2 E4 F3 G2 G4',.09),
'vlef':('Strings/Viola Section/susvib/ViolaEns_susvib_%s_v2_1.wav',1,'A3 B2 B4 C2 C4 D2 D3 D5 E2 E4 F3 G2 G4',.05),
'vni':('Strings/Violin Section/susVib/VlnEns_susVib_%s_v1.wav',1,'A2 A3 B2 B4 C4 D3 D5 E4 F#3 G2 G4',.09),
'vnif':('Strings/Violin Section/susVib/VlnEns_susVib_%s_v2.wav',1,'A2 A3 B2 B4 C4 D3 D5 E4 F#3 G2 G4',.05),
'violino':('Strings/Solo Violin/Arco Vib/LLVln_ArcoVib_%s_p.wav',0,'A3 A4 A5 A6 C4 C5 C6 C7 E4 E5 E6 G3 G4 G5 G6',.08),
'cb':(Sz+'SusVib/BKCtbss_SusVib_%s_v1_rr1.wav',1,'A#0 A1 B2 C#2 C1 D1 E1 E2 F#0 F#1 G#1 G#2 G0',.09),
'cbp':(Sz+'Pizz/BKCtbss_Pizz_%s_v1_rr1.wav',1,'A#0 A1 B2 C#2 C1 D1 E1 E2 F#0 F#1 G#1 G0',0),
'vctr':('Strings/Cello Section/trem/trem_%s_v1_1.wav',1,'A2 B1 B3 C3 D2 D4 E1 E3 F2 F4 G1 G3',.05),
'vnitr':('Strings/Violin Section/Trem/VlnEns_Trem_%s_v1.wav',1,'A2 A3 B2 B4 C4 D3 D5 E4 F#3 G2 G4',.05),
'vcp':('Strings/Cello Section/pizzT/pizzT_%s_v2_RR1.wav',1,'A2 B1 B3 C1 C3 D2 D4 E1 E3 F2 F4 G1 G3',0),
'vlep':('Strings/Viola Section/pizz/ViolaEns_pizz_%s_v2_rr1.wav',1,'A3 B2 B4 C2 C4 D3 E2 E4 F3 G2 G4',0),
'vnip':('Strings/Violin Section/Pizz/VlnEns_Pizz_%s_v2_rr1.wav',1,'A2 A3 B2 B4 C4 D3 D5 E4 F#3 G2 G4',0),
'vnis':('Strings/Violin Section/Spic/VlnEns_Spic_%s_v2_rr1.wav',1,'A2 A3 B2 B4 C4 D3 D5 E4 F#3 G2 G4',.01),
'corni':('Brass/F Horn/sus/MOHorn_sus_%s_v3_1.wav',1,'A#1 A2 C1 C3 D#1 D2 F2 G1',.03),
'cornip':('Brass/F Horn/sus/MOHorn_sus_%s_v1_1.wav',1,'A#1 A2 C1 C3 D#1 D2 F2 G1',.03),
'trombe':('Brass/Trumpet/sus/Sum_SHTrumpet_sus_%s_v3_rr1.wav',1,'A#3 A2 A4 C3 C5 D#3 D4 F2 F4 G3',.02),
'sordina':('Brass/Trumpet/harmonM-sus/Sum_SHTrumpet_harmonM-sus_%s_v3_rr1.wav',1,'A#2 A#3 A4 C3 D#3 D4 F4 G#3',.02),
'tromboni':('Brass/Tenor Trombone/sus/tenortbn_sus_%s_v3_1.wav',1,'A#1 C#3 C3 D#1 D#3 D2 F1 F2 F3',.03),
'tuba':('Brass/Tuba/sus/Tuba3_sus_%s_v2_rr1_Mid.wav',1,'A#0 A#1 A#2 D#1 D2 F1 F2',.03),
'cornist':('Brass/F Horn/stac/MOHorn_stac_%s_v2_rr1.wav',1,'A#1 A2 C1 C3 D#1 D2 D4 F2 F4 G1',.01),
'trombest':('Brass/Trumpet/stac/Sum_SHTrumpet_stac_%s_v3_rr1.wav',1,'A#3 A2 A4 C3 C5 D#3 D4 F2 F3 F4 G3',.01),
'trombonist':('Brass/Tenor Trombone/stac/tenortbn_stac_%s_v3_rr1.wav',1,'A#0 A#1 A#2 D3 F1 F2 F3',.01),
'tubast':('Brass/Tuba/stac/Tuba3_stac_%s_v2_rr1_Sum.wav',1,'A#0 A#1 A#2 D#1 D2 D3 F1 F2',.01),
'fagottost':('Woodwinds/Bassoon/stac/PSBassoon_%s_v2_rr1.wav',1,'A#0 A1 A2 C2 C3 C4 D#2 D1 E2 E3 F1 G2 G3',.01),
'clarinettost':('Woodwinds/Clarinet/stac/DCClar_stac_%s_v2_rr1_sum.wav',1,'A#2 A#3 A#4 D2 D3 D4 D5 F2 F3 F4 F5',.01),
'fagotto':('Woodwinds/Bassoon/vib/PSBassoon_%s_v2_1.wav',1,'A1 A2 A3 C2 C3 C4 E3 G1 G2 G3',.03),
'flauto':('Woodwinds/Flute/expvib/LDFlute_expvib_%s_v1_1.wav',1,'A3 A4 A5 C3 C4 C5 E3 E4 E5',.05),
'oboe':('Woodwinds/Oboe/Vib/Oboe_Vib_%s_v1_Main.wav',1,'A#2 A#3 A#4 D3 D4 D5 F3 F4 F5',.04),
'piano':('Keys/Upright Piano/Player_dyn1_rr1_%s.wav',0,{21+k:'%03d'%k for k in range(0,44,2)},0),
'pianof':('Keys/Upright Piano/Player_dyn2_rr1_%s.wav',0,{21+k:'%03d'%k for k in range(0,44,2)},0),
'clarinetto':('Woodwinds/Clarinet/susLong/DCClar_susLong_%s_v1_rr1_sum.wav',1,'A#2 A#3 A#4 D2 D3 D4 D5 F2',.04),
}
def stona(x,m,solo1=False):
    """di quanti centesimi il campione e' lontano dalla nota m (media pesata delle prime armoniche)"""
    y=x[int(.08*SR):int(1.3*SR)].mean(1);y=y*np.hanning(len(y));N=1<<18;S=np.abs(np.fft.rfft(y,N));F=440*2**((m-69)/12);o=[]
    for h in range(1,2 if solo1 else 7):
        a,b=[int(F*h*2**(c/1200)*N/SR) for c in(-45,45)]
        if b>len(S)-2 or b-a<3:continue
        i=a+int(S[a:b+1].argmax())
        if a<i<b:
            q,w,e=np.log(S[i-1:i+2]+1e-12);i=i+.5*(q-e)/(q-2*w+e);o.append((1200*np.log2(i*SR/N/(F*h)),S[int(i)]))
    if not o:return 0
    c,w=np.array(o).T;return float((c*w).sum()/w.sum())
def nota(st,n,dur,lib=0,rel=.25,lp=0,arco=None):
    """una nota: il campione vero piu' vicino portato all'altezza giusta (e intonato), livello uguale per tutte, poi lib dB"""
    f,ot,di,ant=STR[st];n=M(n);di=di if isinstance(di,dict) else {M(q)+12*ot:q for q in di.split()};b=min(di,key=lambda q:(abs(q-n),q));x=vsco(f%di[b]);k=('nota',f%di[b])
    if k not in MEM:
        a=np.abs(x).max(1);i=int(np.argmax(a>a.max()*.02));MEM[k]=(max(0,i-int(.004*SR)),forte(x[i:i+int(1.2*SR)]),stona(x[i:],b,st=='celesta'))
    i,l,c=MEM[k];x=x[i:];r=2**((n-b-c/100)/12);m=int((dur+rel)*SR*r)+64;x=velocita(x[:m],r);m=min(len(x),int((dur+rel)*SR));x=sfuma(x[:m],.002,min(rel,m/SR*.9))
    if lp:x=banda(x,0,lp)
    if arco:x=x*np.interp(np.arange(len(x))/SR,[0,dur*.45,dur],arco)[:,None]      # l'arcata: come nasce, come si gonfia, come si spegne
    return x*db(-20-l+lib)
def esegui(parte,L=None,seme=3):
    """parte = [(secondo, strumento, nota, durata, dB, pan[, opzioni])]; L = lunghezza del giro: quello che avanza rientra dall'inizio"""
    r=np.random.default_rng(seme);q=[]
    for p in parte:
        t,s,n,d,l,pan=p[:6];o=p[6] if len(p)>6 else {};q.append((nota(s,n,d,l+r.normal(0,.7),**o),max(0,t-STR[s][3]+r.normal(0,.007)) if not L else (t-STR[s][3]+r.normal(0,.007))%L,1,pan))
    x=somma(*q,st=True)
    if L:n=int(round(L*SR));m=-(-len(x)//n)*n;x=np.pad(x,((0,m-len(x)),(0,0))).reshape(-1,n,2).sum(0)
    return x
# ───────── i suoni ─────────
def F(x,liv=1,m='',giro=False,pre=0,l=None,t=.84,**k):
    """impacchetta un suono: l = sonorita' voluta (LUFS, momento piu' forte), t = picco massimo; toglie il vuoto prima dell'attacco"""
    if not giro:
        a=np.abs(due(x)).max(1);i=int(np.argmax(a>a.max()*.006))-int(.004*SR)
        x=sfuma(x[i:],.003,0) if i>int(.006*SR) else sfuma(x,.0008,0)
    if l is not None:x=x*db(l-(media(x) if giro else forte(x)))
    return dict(x=limita(x,t),giro=giro,pre=pre,liv=liv,m=m,**k)
def ritaglio(i,a,b,fi=.003,fo=.05,hp=50,lp=0,r=1,pul=0,quiete=None):
    """un pezzo di registrazione pulito e sfumato"""
    x=fsd(i)
    if pul:x=pulisci(x,quiete,20,pul)
    x=banda(x,hp,lp)[int(a*SR):int(b*SR)];return sfuma(velocita(x,r),fi,fo)
# -- sala --
def curva(x,*p):
    """nastro a velocita' variabile: (secondo d'uscita, giri)"""
    y=sg.resample_poly(x,4,1);n=int(p[-1][0]*SR);v=np.interp(np.arange(n)/SR,[q[0] for q in p],[q[1] for q in p]);t=np.concatenate([[0],np.cumsum(v)[:-1]])*4;i=np.minimum(t.astype(int),len(y)-2);return y[i]*(1-(t-i))+y[i+1]*(t-i)
def accordatura():
    x=banda(fsd('64385'),55)[int(.5*SR):int(16.6*SR)];x=largo(x,5,.035,.75);x=sala(x,-13,.01);return F(sfuma(x[:int(15.6*SR)],.5,3.2),.5,'orchestra che si accorda',l=-19)
def mosaico(a,giri,w=1.4):
    """giro lungo fatto con lo stesso giro ripreso ogni volta da un punto diverso, cosi' l'orecchio non lo riconosce"""
    n=len(a);w=int(w*SR);f=np.linspace(0,1,w);u,d=np.sin(f*np.pi/2),np.cos(f*np.pi/2);o=np.zeros(n*len(giri))
    for k,g in enumerate(giri):
        y=np.roll(a,-int(g*n));y=np.concatenate([y,y[:w]]);y[:w]*=u;y[-w:]*=d;i=k*n;m=min(len(y),len(o)-i);o[i:i+m]+=y[:m];o[:len(y)-m]+=y[m:]
    return o
def ammorbidisci(x,f=1800,k=1.9):
    """abbassa solo gli scatti acuti isolati (una sedia, un accendino) che in un giro si riconoscerebbero"""
    h=sg.sosfiltfilt(sg.butter(2,f,'hp',fs=SR,output='sos'),x);n=int(.012*SR);e=np.sqrt(np.convolve(h*h,np.hanning(n)/np.hanning(n).sum(),'same'));return x-h+h*np.minimum(1,k*np.median(e)/np.maximum(e,1e-9))
def brusio():
    a,_=giro(filtra(banda(ammorbidisci(fsd('338254')),190,6500),('campana',350,-2,.7),('campana',2200,2,.8)),13.2,1.6);b,_=giro(banda(fsd('360702'),300,4500),9.6,1.6);a=norma(a,-20);b=norma(b,-20)
    # lo stesso pubblico ascoltato da due punti della sala in momenti diversi, e molto piu' piano la massa lontana
    s,d=mosaico(a,(0,.62)),mosaico(a,(.45,.17));n=len(s);l=lambda q:np.resize(mosaico(b,(0,.4,.7,.2)),n) if q else np.resize(mosaico(b,(.5,.1,.3,.8)),n)
    t=int(1.5*SR);k=np.linspace(0,1,t);b1,b2=l(1),l(0)
    for y in(b1,b2):y[-t:]=y[-t:]*np.cos(k*np.pi/2)+y[:t][::-1]*np.sin(k*np.pi/2)
    x=somma((s,0,.8,-.7),(d,0,.72,.75),(b1,0,.22,-.9),(b2,0,.22,.9));x=salatonda(x[:n],-13,250,5000);return F(x,.3,'pubblico in attesa; tenerlo appena percepibile',giro=True,l=-21)
def stoffa(durata,verso,seme,lento=(.4,.6),hp=150,carrelli=-27,pieghe=-27,anelli=-25,passo=(.25,.4)):
    """velluto pesante che corre sul binario: la tela struscia, i carrelli rotolano, gli anelli tintinnano, ogni tanto una piega sbatte; verso 1 = dal centro ai lati, -1 = dai lati al centro"""
    r=np.random.default_rng(seme);q=[];pan=lambda t,lato,lo=.08,hi=.92:lato*(lo+(hi-lo)*(min(1,max(0,t/durata)) if verso>0 else 1-min(1,max(0,t/durata))))
    st=banda(fsd('398608'),120,12000);bi=pulisci(banda(fsd('347790'),260,5000),(.1,.8),k=1.4)[int(1.2*SR):int(3.75*SR)];pi=banda(fsd('389999'),90,5000)[int(.42*SR):int(.8*SR)];om=banda(fsd('164475'),90,5000);an=banda(fsd('345102'),1500,8500)
    str_=[(0,.53),(1.41,1.9),(2.9,3.36)]
    for lato in(-1,1):
        # tela: strusciate larghe che si accavallano, mai due uguali
        t=-.2
        while t<durata-.3:
            a,b=str_[r.integers(3)];v=r.uniform(*lento);g=velocita(sfuma(st[int(a*SR):int(b*SR)],.1,.16),v);q.append((norma(g,-24+r.normal(0,1.5)),max(0,t),1,pan(t+.4,lato)));t+=r.uniform(*passo)
        # carrelli sul binario
        g=allunga(bi,durata/2.55,-2-(lato>0));m=len(g)//6
        for j in range(6):q.append((norma(sfuma(g[max(0,j*m-m//3):(j+1)*m+m//3],m/3/SR*(j>0)+.12*(j==0),m/3/SR),carrelli),max(0,j*m-m//3)/SR,1,pan(j*durata/6,lato)))
        for j in range(3):
            y,a,b,v=((pi,0,.38,.7),(om,.95,1.35,.8),(pi,0,.38,.6))[j];t=.1+j*durata/3.1+r.uniform(0,.3);q.append((norma(velocita(sfuma(y[int(a*SR):int(b*SR)],.08,.15),v*r.uniform(.9,1.1)),pieghe),t,1,pan(t,lato)))
        for j in range(5):
            g=velocita(sfuma(an[int(.8*SR):int(1.62*SR)],.1,.2),r.uniform(.75,1));t=.1+j*durata/5.6+r.uniform(0,.15);q.append((norma(g,anelli),t,1,pan(t,lato,.2)))
    return banda(somma(*q,st=True),hp)
def sipario():
    D=3.6;x=stoffa(D,1,12);k=pulisci(banda(fsd('347790'),90,3000),(.1,.8),k=1.4)[int(.99*SR):int(1.17*SR)];x=somma((x,.1,1),(norma(sfuma(velocita(k,.6),.002,.12),-25),0,1,-.05),(norma(sfuma(velocita(k,.52),.002,.12),-26),.06,1,.08));x=inviluppo(x,(0,.7),(.5,1),(2.4,1),(D,.6),(D+1,.2));x=sala(x,-12,.01,110,6000);return F(sfuma(x[:int(4.9*SR)],.002,1.2),.9,'si apre dal centro ai lati in 3,6 s',l=-18)
def sipario_chiude():
    D=2.9;x=stoffa(D,-1,9);t=banda(fsd('389999'),50,3200)[int(.8*SR):int(1.6*SR)];x=inviluppo(x,(0,.5),(.4,1),(D,1),(D+.3,.6),(D+1.2,.2));x=somma((x,0,1),(norma(sfuma(velocita(t,.62),.01,.5),-20),D-.2,1,-.12),(norma(sfuma(velocita(t,.55),.01,.5),-21),D-.08,1,.14));x=sala(x,-12,.01,90,6000);return F(sfuma(x[:int(4.4*SR)],.03,1.1),.9,'i due teli si incontrano verso 2,8 s',l=-18)
def ronzio(dur):
    x=banda(fsd('262510'),70,3500)[int(2.2*SR):int(3.9*SR)];x,_=giro(x,1.1,.3,.15);n=int(dur*SR);return np.resize(x,n)
def faro(r,seme,dur=2.3):
    """il contattore delle luci di una palestra vera, il corpo di ferro del proiettore e il filamento che si scalda"""
    c=velocita(banda(fsd('262510'),38)[int(7.115*SR):int(9.6*SR)],r);f=velocita(banda(fsd('388553' if seme%2 else '388552'),60,3800)[int((.0 if seme%2 else .245)*SR):][:int(.7*SR)],r*.95);z=velocita(ronzio(dur*r),r)
    z=inviluppo(z,(0,0),(.05,0),(.16,1),(.5,.45),(dur-.1,0));return somma((norma(c,-17),0,1,0),(norma(sfuma(f,.002,.35),-23),.004,1,.1),(norma(z,-31),0,1,-.05),st=True)
def faro1():return F(sfuma(sala(faro(.93,1),-9,.004,60,6000)[:int(2.4*SR)],0,.9),.8,'grande proiettore che si accende',l=-16)
def faro2():return F(sfuma(sala(faro(1.06,2),-9,.004,60,6000)[:int(2.3*SR)],0,.9),.75,l=-16)
def tre_colpi():
    # bastone sul tavolato: nocche su legno pieno portate giu' di una sesta, e il palco vuoto sotto
    l=banda(fsd('103998'),45,7000);k=banda(fsd('119833'),45,4000);s=banda(fsd('400997'),30,140)[int(.05*SR):int(.9*SR)];q=[]
    for j,(t,g,r) in enumerate(((0,.86,.60),(1.12,.93,.575),(2.26,1,.555))):
        a=(1.385,.735,1.06)[j];y=l[int(a*SR):int((a+.27)*SR)];i=int(np.argmax(np.abs(y)>np.abs(y).max()*.08));y=y[max(0,i-40):];b=(1.465,.33,1.69)[j];z=k[int(b*SR):int((b+.2)*SR)];i=int(np.argmax(np.abs(z)>np.abs(z).max()*.1));z=z[max(0,i-40):]
        q+=[(norma(sfuma(velocita(y,r),.0008,.2),-17),t,g),(norma(sfuma(velocita(z,r*1.15),.001,.15),-19),t+.0005,g),(norma(sfuma(s,.003,.5),-28),t,g)]
    x=sala(somma(*q),-9,.012,80,5200);return F(sfuma(x[:int(4.4*SR)],0,1.4),1,'colpi a 0, 1,12 e 2,26 s',l=-15)
# -- gioco --
RU='Percussion/Snare2-rollSN_v%d_rr1_Sum.wav'
def rullo():
    x=banda(vsco(RU%5),70);x=x*db(-20-media(x[SR:5*SR]));p=int(.62*SR);y,q=giro(x[p:],3.6,.28,.2);y=salatonda(y,-15);a=sala(x[:p+int(.5*SR)],-15)[:p]
    a=sfuma(inviluppo(a,(0,.35),(.62,1)),.002,0);w=int(.03*SR);k=np.linspace(0,1,w)[:,None];a[-w:]=a[-w:]*(1-k)+y[-w:]*k;return F(np.concatenate([a,y]),.75,"l'attacco sta nei 0,62 s prima di a: si parte da a-pre, poi si gira fra a e a+d",giro=True,pre=p/SR,l=None)
def rullo_fine():
    c=banda(vsco(RU%5),70)[int(.6*SR):int(.98*SR)];c=inviluppo(c*db(-19-media(c)),(0,.7),(.36,1.35));t=.36
    q=[(sfuma(c,.004,.03),0,1),(norma(vsco('Percussion/Snare2-HitSN_v9_rr1_Sum.wav')[:int(.6*SR)],-14),t,1),(norma(banda(vsco('Percussion/BDrumNewhit_v5_rr1_Sum.wav'),32)[:int(1.6*SR)],-17),t,1),(norma(sfuma(vsco('Percussion/cymbal-crash1_ff_rr1.wav')[:int(3.6*SR)],.001,2.2),-16),t+.004,1)]
    return F(sfuma(sala(somma(*q,st=True),-13)[:int(4.1*SR)],.002,1.6),.9,'il colpo col piatto cade a 0,36 s',l=-14)
def scorre():
    # la porta di un ascensore vecchio, un'anta scorrevole e il carroponte di una fabbrica: prende velocita' e rallenta
    D=1.36;a=pulisci(banda(fsd('347790'),75,9000),(.1,.8),k=1.4);c=pulisci(banda(fsd('272438'),70,9000),(0,.35),k=1.3,giu=.1);g=banda(fsd('340634'),32,330)
    A=curva(a[int(1.19*SR):],(0,.75),(.32,1.22),(.95,1.12),(1.24,.8),(D,.62));C=velocita(c[int(.56*SR):int(1.85*SR)],.88)[:int(D*SR)];G=curva(g[int(1.15*SR):],(0,.6),(.32,.95),(.95,.9),(D,.5))
    v=lambda x:inviluppo(x,(0,.4),(.13,.9),(.36,1),(.95,.95),(1.24,.6),(D,.0));k=a[int(1.012*SR):int(1.16*SR)]
    x=somma((v(norma(A,-23)),0,1,-.06),(v(norma(C,-17)),0,1,.1),(v(norma(G,-24)),0,1,0),(norma(sfuma(velocita(k,.8),.0015,.07),-23),0,1,.03),st=True);x=sala(x,-17,.004,120,6000);return F(sfuma(x[:int((D+.14)*SR)],.0015,.16),1,'porta pesante su rotaia: corre per 1,3 s, la battuta va a 1,25',l=-16)
def scorre_fine():
    b=banda(fsd('340632'),40,4200)[int(.243*SR):int(1.65*SR)];k=banda(fsd('214232'),110,6500)[int(3.556*SR):int(4.7*SR)];r=pulisci(banda(fsd('214232'),200,6000),(.8,1.2),k=1.4)[int(1.275*SR):int(1.4*SR)];t=banda(vsco('Percussion/BDrumNewhit_v4_rr1_Sum.wav'),30,170)[:int(.7*SR)]
    x=somma((norma(inviluppo(sfuma(velocita(b,.9),.001,.9),(0,1),(.25,.6),(1.4,.25)),-18),0,1,0),(norma(inviluppo(sfuma(k,.0008,.8),(0,1),(.12,.45),(1.1,.12)),-19),0,1,.06),(norma(sfuma(velocita(r,.85),.002,.05),-27),.135,1,-.12),(norma(sfuma(t,.002,.45),-23),0,1,0),st=True);return F(sfuma(sala(x,-15,.004,90,5500)[:int(1.9*SR)],0,1),1,'battuta in fondo alla corsa',l=-14.5)
def capra(i,a,b,r=1,q=None,l=-16,fo=.12):
    x=fsd(i);x=pulisci(x,q,20,1.7,.03) if q else x;x=banda(x,170,9500)[int(a*SR):int(b*SR)];return F(sala(sfuma(velocita(x,r),.02,fo),-17,.006,200,6000)[:int(((b-a)/r+.55)*SR)],.9,l=l) 
def chiudi(d,fo=.3):d['x']=sfuma(d['x'],0,fo);return d
def capra1():return chiudi(capra('273911',.36,1.72,.94,(1.9,3.1)))
def capra2():return chiudi(capra('200333',1.32,2.28,.97,(2.35,3)))
def capra3():return chiudi(capra('188182',0,.86,.92,None))
def capra4():return chiudi(capra('273911',5.42,6.72,.85,(4.4,5.3)))
def avvio():
    a,b=.12,6.4;x=somma((norma(banda(fsd('162525',a,b),32,6000),-18),0,1,-.12),(norma(banda(fsd('162524',a,b),45),-18),0,.9,.15),(norma(banda(fsd('162526',a,b),70),-22),0,1,.05),st=True);x=filtra(x,('campana',2500,3,.7));return F(sfuma(sala(x,-14,.008,90,5000)[:int(6*SR)],.004,1.8),.9,'motorino, scoppio a 1 s, colpo di gas fino a 2,6 s, poi al minimo',l=-14)
def minimo():
    x=somma((norma(banda(fsd('162515'),32,3000),-20),0,1,-.1),(norma(banda(fsd('162514'),50),-22),0,1,.1),st=True);y,q=giro(x,4.4,.5,.2);return F(y,.4,'motore al minimo',giro=True,l=-20)
def clacson():
    # la stessa auto dell'avviamento, due microfoni insieme; il secondo colpo e' tenuto cucendo il suono fermo su se stesso
    n=banda(fsd('162540'),220,6500);m=banda(fsd('162541'),180,7000);x=norma(n[int(1.2*SR):int(10.9*SR)],-20)*.8+norma(m[int(1.2*SR):int(10.9*SR)],-17)
    a=int((10.2-1.2)*SR);z=x[a:a+int(.62*SR)];i=int(np.argmax(np.abs(z)>np.abs(z).max()*.1));z=z[max(0,i-60):];w=int(.05*SR);p,e=int(.05*SR),int(.135*SR);f=np.linspace(0,1,w);y=z[:e].copy()
    for _ in range(3):
        rif=y[-w:];c=sg.fftconvolve(z[p:e],rif[::-1],'valid');j=p+int(c.argmax());y=np.concatenate([y[:-w],y[-w:]*(1-f)+z[j:j+w]*f,z[j+w:e]])
    rif=y[-w:];c=sg.fftconvolve(z[p:e],rif[::-1],'valid');j=p+int(c.argmax());y=np.concatenate([y[:-w],y[-w:]*(1-f)+z[j:j+w]*f,z[j+w:]])
    b=x[int(.04*SR):int(.42*SR)];i=int(np.argmax(np.abs(b)>np.abs(b).max()*.1));b=b[max(0,i-60):];x=somma((sfuma(b,.001,.15),0,.9),(sfuma(y,.001,.25),.29,1));return F(sfuma(sala(x,-13,.01,220,5000)[:int((.29+len(y)/SR+.7)*SR)],0,.8),.6,'due colpi, il secondo tenuto',l=-16)
def battimani(q,dur,env):
    """mani di piu' sale vere: a sinistra e a destra registrazioni diverse"""
    x=somma(*[(norma(sfuma(banda(y[int(a*SR):int(b*SR)],150),fi,.05),-20),t,db(g),p) for y,a,b,t,g,p,fi in q],st=True)[:int(dur*SR)];return inviluppo(x,*env)
def concerto():
    """applauso dopo un concerto, vicino e nitido (Amada44, CC0)"""
    x=altro('Applause_after_a_concert.ogg','https://upload.wikimedia.org/wikipedia/commons/3/32/Sound_Effects_-_Applause_after_a_concert.ogg');return x if x.ndim==1 else x.mean(1)
def platea():
    """applauso di un teatro medio-grande preso con due microfoni distanti (RHumphries, CC BY 3.0), allargato"""
    x=altro('Applause-2.ogg','https://upload.wikimedia.org/wikipedia/commons/5/5b/Applause-2.ogg');m=x.mean(1);s=(x[:,0]-x[:,1])/2*1.7;return np.stack([m+s,m-s],1)
def applauso():
    p=platea();c=concerto();n=int(1.6*SR);f=np.sin(np.linspace(0,np.pi/2,n))**2;i,j=int(.02*SR),int(18.9*SR);k=int(4.2*SR);t=np.concatenate([p[i:i+k],p[i+k:i+k+n]*(1-f)[:,None]**.5+p[j:j+n]*f[:,None]**.5,p[j+n:]])
    x=battimani([(t,0,12,0,0,0,0),(c,3,9.6,.18,-6,-.85,.4),(c,30.2,36.8,.22,-6,.85,.4),(fsd('277022'),.8,6.7,.2,-14,.2,.3),(fsd('393571'),18.4,26.3,1.5,-6,.25,.4)],9.4,[(0,1),(5.2,1),(7.6,.75),(9.4,.5)]);x=sala(x,-16,.012,180,6500);return F(sfuma(x[:int(9.4*SR)],.004,1.8),.9,'teatro pieno: parte subito, cala da 6 s',l=-15)
def applauso_breve():
    p=platea();c=concerto();x=battimani([(p,21.3,25.1,.0,0,0,.02),(p,.02,3.4,0,1,0,0),(c,12,15.6,.12,-7,.8,.25),(c,44,47.6,.15,-7,-.8,.25),(fsd('393571'),21.4,26.3,.2,-4,-.2,.3)],4.6,[(0,1),(1.7,1),(2.9,.45),(4,.16),(4.6,.05)]);x=sala(x,-16,.012,180,6500);return F(sfuma(x[:int(4.4*SR)],.004,1),.85,l=-16)
def voce(i,a,b,hp,lp,g,*giri):
    """un pubblico vero registrato in coro; la curva dei giri fa salire o cadere l'intonazione di tutta la platea"""
    x=banda(fsd(i),hp,lp)[int(a*SR):int(b*SR)];return norma(sfuma(curva(np.concatenate([x,np.zeros(SR//4)]),*giri),.01,.3),g)
def sorpresa():
    g=somma((voce('333396',.06,.8,200,9000,-20,(0,1),(.7,1)),0,1,-.4),(voce('353924',.1,1,200,9000,-22,(0,1),(.8,1)),.02,1,.5),(voce('333402',.05,.8,200,9000,-23,(0,1),(.7,1)),.04,1,.8),st=True)
    o=inviluppo(voce('25274',.12,2.35,140,5000,-20,(0,.92),(.3,1.03),(.8,1),(1.6,.9)),(0,.6),(.2,1),(.7,.75),(1.6,.15))
    x=somma((g,0,1),(largo(o,4,.02,.6),.22,.8),(voce('333412',.05,2.7,150,8000,-22,(0,1),(2.5,1)),.05,1,.1),st=True);return F(sfuma(sala(x,-13,.01,160,5500)[:int(3.3*SR)],.004,1),.8,'il pubblico trattiene il fiato, poi un oh che si spegne',l=-17)
def delusione():
    a=voce('25274',.12,2.35,140,6000,-20,(0,1),(.4,1),(1,.9),(1.7,.76),(2.3,.7));b=voce('50295',.18,1.75,140,6000,-26,(0,1),(.5,.97),(1.7,.78))
    x=inviluppo(somma((largo(a,3,.02,.6),0,1),(b,.05,1,-.5),st=True),(0,1),(1.2,.9),(2.3,.35));return F(sfuma(sala(x,-13,.01,160,5500)[:int(3.3*SR)],.004,1),.8,'aaah che cade',l=-17)
def scelta():
    x=esegui([(0,'pianof','D1',2.4,-4,-.12,dict(lp=1800)),(.004,'pianof','D2',2.4,-3,-.05,dict(lp=2600)),(.012,'piano','A2',2,-11,.05,dict(lp=2600)),(0,'cbp','D2',1.4,-5,.15)]);g=sfuma(banda(vsco('Percussion/gongHit_p.wav'),35,1100)[:int(3*SR)],.004,2);x=somma((inviluppo(x,(0,1),(.5,.8),(2.4,.3)),0,1),(norma(g,-28),0,1,0),st=True);return F(sfuma(sala(x,-9,.01,80,4500)[:int(3.1*SR)],0,1.7),.8,'re grave di pianoforte e contrabbasso, un velo di gong',l=-17)
def leva():
    # la manovella di una calcolatrice degli anni venti: scatto, corsa breve, fine corsa
    a=velocita(banda(fsd('396467'),110,8500)[int(.362*SR):int(.98*SR)],.94);c=velocita(banda(fsd('96137'),90,2500)[int(.028*SR):int(.3*SR)],.85);x=somma((norma(sfuma(a,.002,.2),-19),0,1),(norma(sfuma(c,.001,.15),-27),.187,1));return F(sfuma(sala(x,-17,.003,150,6000)[:int(.85*SR)],0,.4),.55,'scatto e fine corsa a 0,19 s',l=-18)
TI='Percussion/Timpani/Timpani%d_Hit_v3_rr1_Sum.wav'
def timpano(n,dur=1.6):
    k=min(((1,41),(2,46),(3,49),(4,52),(5,53)),key=lambda q:abs(q[1]-M(n)));return sfuma(velocita(vsco(TI%k[0]),2**((M(n)-k[1])/12))[:int(dur*SR)],.001,dur*.6)
def vinto():
    """la cadenza con cui finisce un'ouverture: dominante, tonica, sottodominante, dominante e re maggiore pieno"""
    q=[];u=.215
    #      tempo  durata basso  tromboni        corni          trombe               violini
    P=[(0,.13,'A1',('E3','A3'),('C#4','E4'),('A4','C#5','E5'),('E5','A5')),(u,.13,'A1',('E3','A3'),('C#4','E4'),('A4','C#5','E5'),('E5','A5')),(2*u,.3,'D2',('D3','A3'),('D4','F#4'),('A4','D5','F#5'),('F#5','A5')),
       (4*u,.14,'G1',('D3','G3'),('B3','D4'),('B4','D5','G5'),('G5','B5')),(5*u,.14,'A1',('D3','F#3'),('A3','D4'),('A4','D5','F#5'),('F#5','A5')),(6*u,.34,'A1',('C#3','G3'),('A3','E4'),('A4','C#5','E5'),('E5','A5'))]
    for t,d,b,tb,co,tr,vn in P:
        a=1.5 if t==2*u else 0;q+=[(t,'tubast',b,d+.05,-5+a,.2),(t,'cbp',b,.4,-6,.3),(t,'vcp',M(b)+12,.4,-9,.35)]
        q+=[(t,'trombonist',n,d+.04,-6+a,.35,dict(rel=.09)) for n in tb]+[(t,'cornist',n,d+.04,-6+a,-.4,dict(rel=.09)) for n in co]+[(t,'trombest',n,d+.04,(-8,-7,-3)[j]+a,.1+.05*j,dict(rel=.08)) for j,n in enumerate(tr)]+[(t,'vnis',n,d+.1,-9+a,-.5,dict(rel=.12)) for n in vn]
    T=8*u;D=1.75;c=dict(rel=.16)
    q+=[(T,'tuba','D2',D,-6,.2,c),(T,'cb','D2',D,-7,.3,c),(T,'vcf','D3',D,-8,.35,c)]+[(T,'tromboni',n,D,-6,.35,c) for n in('D3','A3')]+[(T,'corni',n,D,-5,-.4,c) for n in('D4','F#4')]+[(T,'trombe',n,D,l,.15,c) for n,l in(('A4',-8),('D5',-7),('F#5',-4))]+[(T,'vnitr',n,D,-7,-.5,c) for n in('D6','F#6','A5')]+[(T,'vlef',n,D,-10,.1,c) for n in('A3','F#4')]
    for j,n in enumerate(('A4','B4','C#5','D5','E5','F#5','G5','A5','B5','C#6')):q.append((6.1*u+j*.04,'vnis',n,.09,-11+j*.4,-.5,dict(rel=.08)))
    for j,n in enumerate(('A2','C#3','E3','G3','A3','C#4','E4','G4','A4','C#5','E5','G5','A5')):q.append((6*u+j*.033,'arpa',n,1.2,-10+j*.25,-.35+j*.05))
    for j,n in enumerate(('D6','F#6','A6','D7')):q.append((T+.03+j*.09,'celesta',n,1.5,-8-j,.3))
    x=esegui(q,seme=5);z=lambda f,d,h=30:sfuma(banda(vsco(f),h)[:int(d*SR)],.001,d*.6)
    # l'ultimo accordo respira: forte, un passo indietro e poi cresce fino allo stacco
    x=inviluppo(x,(0,1),(T+.12,1),(T+.5,.74),(T+D-.05,1.12),(T+D+.2,1.12));tr=banda(vsco('Percussion/Timpani/Rolls/Timpani3_Roll_v5_rr1_Sum.wav'),30)[int(1*SR):int(4*SR)];tr=velocita(tr,2**(1/12))[:int(D*SR)]
    ru=banda(vsco(RU%5),90)[int(.7*SR):int((.7+T-3*u)*SR)];cr=banda(vsco('Percussion/susCymb1-cresc-Short_v1.wav'),300);m=int(np.argmax(np.convolve(np.abs(cr).max(1),np.ones(2000)/2000,'same')));cr=cr[max(0,m-int(1.1*SR)):m]
    x=somma((x,0,1),(norma(timpano('A2',.5),-22),0,1,.15),(norma(timpano('D3'),-20),2*u,1,.15),(norma(timpano('A2'),-20),6*u,1,.15),(norma(timpano('D3',1.4),-17),T,1,.15),(norma(inviluppo(sfuma(tr,.05,.12),(0,.3),(D,1)),-22),T,1,.15),
     (norma(inviluppo(sfuma(ru,.02,.02),(0,.06),(T-3*u,1)),-27),3*u,1,-.1),(norma(inviluppo(sfuma(cr,.3,.02),(0,.2),(len(cr)/SR,1)),-25),T-len(cr)/SR,1,-.2),(norma(z('Percussion/cymbal-crash1_ff_rr1.wav',3.2,200),-18.5),T,1,-.15),(norma(z('Percussion/BDrumNewhit_v5_rr1_Sum.wav',1.2),-21),T,1,0),st=True)
    x=filtra(x,('basso',140,-2.5,.7),('alto',3500,2.5,.7));return F(sfuma(sala(x,-12,.012,150,7500)[:int(4.9*SR)],0,1.4),.9,"accordo pieno a 1,72 s, stacco a 3,5 s",l=-14)
def perso():
    """il basso del tema che scende le scale zoppicando, un accordo da film noir in sordina e, in ritardo, l'ultima nota"""
    q=[];o=.155
    for t,n,b,l in((0,'D4','D3',0),(2,'C#4','C#3',-3),(3,'C4','C3',-1.5),(5,'B3','B2',0),(7,'Bb3','Bb2',-3),(8,'A3','A2',-1.5)):q+=[(t*o,'fagottost',n,.13,-3+l,-.15,dict(rel=.1)),(t*o,'vcp',b,.45,-3+l,.3),(t*o,'cbp',M(b)-12 if M(b)>45 else b,.5,-7+l,.15),(t*o,'vlep',n,.35,-10+l,.05)]
    T=10.6*o
    for n,st,l,p in(('F3','cornip',-8,-.35),('A3','cornip',-8,-.2),('C#4','sordina',-9,.15),('E4','sordina',-7,.3)):q.append((T,st,n,.95,l,p,dict(rel=.45)))
    q+=[(T,'arpa',n,1.6,-6-j*2,-.3) for j,n in enumerate(('D2','A2','F3'))]+[(T,'cb','D2',1,-9,.2,dict(rel=.4))]
    U_=T+1.42;q+=[(U_,'cbp','D2',1,0,.15),(U_,'fagottost','D3',.14,-6,-.15,dict(rel=.1)),(U_,'vcp','D3',.5,-7,.3)]
    x=esegui(q,seme=6);g=sfuma(banda(vsco('Percussion/gongHit_p.wav'),35,1200)[:int(2.4*SR)],.003,1.6);x=somma((x,0,1),(norma(g,-28),T,1,0),(norma(timpano('D3',.9),-28),U_,1,.1),st=True);return F(sfuma(sala(x,-13,.012,110,5500)[:int((U_+1.5)*SR)],0,1),.85,"accordo in sordina a 1,64 s, ultimo pizzicato a 3,06 s",l=-16)
# -- macchine --
def lampada(j):
    i,a,b,r,lp=(('386206',.755,.83,.8,4200),('386206',.985,1.06,.74,3800),('386203',.228,.3,.8,4000),('386206',.565,.64,.7,3600),('386204',.105,.19,.62,3000))[j];x=ritaglio(i,a,b,.001,.04,180,lp,r);k=ritaglio('96137',.028,.12,.001,.06,120,900,1.25+.06*j);x=somma((norma(x,-27),0,1),(norma(k,-34),.001,1));return F(sfuma(sala(x,-20,.002,200,4000)[:int(.3*SR)],0,.18),.4,l=-26)
def tendina(j):
    """tendina di un palco tirata di scatto: anelli sul bastone, un fruscio di tela, l'ultimo anello che batte"""
    r=np.random.default_rng(40+j);v=(.92,1.04,1.16,.98,1.1,.88,1.22,1.0)[j];an=banda(fsd('345102'),900,9500);a=(.93,1.0,1.17,1.28,.86,1.24,1.07,.97)[j];d=.27+.05*r.random();st=banda(fsd('398608'),160,9000);c,e=((0,.53),(1.41,1.9),(2.9,3.36))[j%3]
    s=velocita(an[int(a*SR):int((a+d*v)*SR)],v);s=inviluppo(sfuma(s,.012,.06),(0,.55),(d*.35,1),(d,.8));f=velocita(sfuma(st[int(c*SR):int(e*SR)],.02,.1),.95*v);k=ritaglio('386173',(.04,.14,.24,.34,.45)[j%5],(.13,.23,.33,.43,.6)[j%5],.001,.05,700,7000,.9*v);w=banda(fsd(('244976','244977','244978','389170')[j%4]),90,1800)
    x=somma((norma(s,-25),.01,1),(norma(f,-19),0,1),(norma(k,-32),d-.01,1),(norma(sfuma(velocita(w,.95*v)[:int(.35*SR)],.01,.2),-33),.02,1));return F(sfuma(sala(x,-16,.004,160,6500)[:int(.66*SR)],.001,.34),.5,l=-20)
def tasto(j):
    a=(2.405,5.627,18.174,10.187,10.681,11.653,16.557,19.965)[j];x=banda(fsd('360603'),90,9500)[int(a*SR):int((a+.26)*SR)];i=int(np.argmax(np.abs(x)>np.abs(x).max()*.06));x=x[max(0,i-60):][:int(.23*SR)];return F(sfuma(sala(sfuma(x,.0008,.09),-19,.002,200,5500)[:int(.34*SR)],0,.18),.7,l=-24.5,t=.8)
# -- risposte --
def ir_teatro():
    h=risposta();return F(h/np.abs(h).max()*.8,1,"solo i muri, senza suono diretto: va in parallelo al suono asciutto, guadagno 0,15-0,35; riverbero 2,0 s a 1 kHz")
# -- musica --
def vela(x,y,t,l,p,fi,fo,lp,r=1):
    """posa su un giro un suono lungo e lontano; quello che avanza rientra dall'inizio"""
    n=len(x);y=somma((norma(sfuma(banda(velocita(y,r),110,lp),fi,fo),l),0,1,p),st=True);i=int(t*SR);o=np.zeros((-(-(i+len(y))//n)*n,2));o[i:i+len(y)]=y;return x+o.reshape(-1,n,2).sum(0)
def tema():
    """valzer lento in re minore, scritto per questa pagina: il basso scende per semitoni (re, do#, do, si, sib) sotto una melodia che torna sempre sullo stesso la"""
    T=.78;B=3*T;q=[];Z=28
    #      basso contrabb.  violoncelli  viole (due voci)      arpeggio dell'arpa (dal secondo ottavo)
    ACC=[('D2','D3',('F3','A3'),('A3','D4','F4','D4','A3')),('C#2','C#3',('F3','A3'),('A3','C#4','F4','C#4','A3')),('C2','C3',('F3','A3'),('A3','C4','F4','C4','A3')),('B1','B2',('F3','A3'),('A3','B3','F4','D4','A3')),
     ('Bb1','Bb2',('F3','A3'),('F3','A3','D4','A3','F3')),('G1','G2',('Eb3','Bb3'),('Eb3','Bb3','D4','Bb3','G3')),('A1','A2',('E3','G3'),('E3','A3','C#4','G3','E3')),('A1','A2',('C#3','G3'),('G3','Bb3','C#4','E4','G4')),
     ('G1','G2',('D3','Bb3'),('G3','Bb3','D4','Bb3','G3')),('F#1','F#2',('D3','Bb3'),('F#3','Bb3','D4','Bb3','F#3')),('F1','F2',('D3','Bb3'),('F3','Bb3','D4','Bb3','F3')),('E1','E2',('D3','Bb3'),('G3','Bb3','D4','Bb3','G3')),
     ('Eb2','Eb3',('G3','Bb3'),('G3','Bb3','D4','Bb3','G3')),('G#1','G#2',('F3','B3'),('F3','B3','D4','B3','F3')),('A1','A2',('D3','G3'),('G3','A3','D4','E4','D4')),('A1','A2',('C#3','G3'),('G3','Bb3','C#4','E4','G4')),
     ('D2','D3',('F3','A3'),('A3','D4','F4','D4','A3')),('C#2','C#3',('F3','A3'),('A3','C#4','F4','C#4','A3')),('C2','C3',('F3','A3'),('A3','C4','F4','C4','A3')),('B1','B2',('F3','A3'),('A3','B3','F4','D4','A3')),
     ('Bb1','Bb2',('F3','A3'),('F3','A3','D4','A3','F3')),('G1','G2',('Eb3','Bb3'),('Eb3','Bb3','D4','Bb3','G3')),('A1','A2',('E3','G3'),('E3','A3','C#4','G3','E3')),('A1','A2',('C#3','G3'),('E3','G3','C#4','G3','E3')),
     ('D2','D3',('F3','A3'),('A3','D4','F4','A4','D5')),('D2','D3',('G3','Bb3'),('G3','Bb3','Eb4','G4','Bb4')),('D2','D3',('F3','A3'),('A3','D4','F4','A4','D5')),('A1','A2',('E3','G3'),('G3','Bb3','C#4','E4','G4'))]
    # melodia: (battuta, quarto, nota, quarti)
    A=[(0,0,'A4',2),(0,2,'F5',1),(1,0,'E5',3),(2,0,'A4',2),(2,2,'E5',1),(3,0,'D5',3),(4,0,'A4',2),(4,2,'D5',1),(5,0,'Eb5',1.5),(5,1.5,'D5',.5),(5,2,'Bb4',1),(6,0,'A4',2),(6,2,'C#5',1),(7,0,'E5',2.6)]
    C=[(8,0,'D5',2),(8,2,'Bb5',1),(9,0,'A5',3),(10,0,'D5',2),(10,2,'A5',1),(11,0,'G5',3),(12,0,'D5',2),(12,2,'G5',1),(13,0,'F5',1.5),(13,1.5,'E5',.5),(13,2,'D5',1),(14,0,'E5',2),(14,2,'D5',1),(15,0,'C#5',2.5)]
    E=[(16,0,'A4',1),(16,1,'D5',1),(16,2,'F5',1),(17,0,'E5',3),(18,0,'A4',1),(18,1,'C5',1),(18,2,'E5',1),(19,0,'D5',3),(20,0,'A4',2),(20,2,'D5',1),(21,0,'Eb5',1.5),(21,1.5,'D5',.5),(21,2,'Bb4',1),(22,0,'A4',2),(22,2,'G4',1),(23,0,'E4',2),(23,2,'C#4',1),(24,0,'D4',3)]
    # respiro: i tempi si allargano appena alla fine delle frasi e non sono mai due uguali
    al=[1+.012*np.sin(b*1.7)+.008*np.sin(b*.61+1) for b in range(Z)]
    for b,v in((6,.02),(7,.08),(14,.02),(15,.09),(22,.03),(23,.09),(24,.03),(27,.06)):al[b]+=v
    ini=np.concatenate([[0],np.cumsum([B*v for v in al])]);L=ini[-1];at=lambda b,k:ini[b]+k*T*al[b]
    din=lambda b:np.interp(b,[0,3,7,8,12,14,15.5,16,19,22,25,28],[-1.5,-.5,-1,0,1.6,1.2,-.5,-1,0,-1,-2.5,-1.5])
    for b,(cb,vc,vl,ar) in enumerate(ACC):
        g=din(b);d=B*al[b];fr=b%8;zampe=16<=b<24
        q.append((at(b,0),'cbp',cb,1.4,-10.5+g,.12))
        # archi: ogni accordo nasce piano e si gonfia, le arcate non cambiano mai tutte insieme; all'inizio solo la linea dei violoncelli
        for st,n,l,p,e in[('vc',vc,-13.5,.35,0)]+[('vle',n,-17.5-j,(.18,-.1)[j],.05+.06*j) for j,n in enumerate(vl) if 5<=b<16 or b>=24]:q.append((at(b,0)+e,st,n,d*(1.02+e),l+g,p,dict(rel=.7,lp=6500,arco=(.62,1,.78) if fr!=7 else (.7,.9,.45))))
        if zampe:      # il ritorno: valzer in punta di dita, pizzicati sul secondo e sul terzo quarto e un tremolo lontano
            for k in(1,2):
                for j,n in enumerate(vl+(ar[2],)):q.append((at(b,k)+.006*j,('vcp','vlep','vnip')[j],n,.6,(-15,-14.5,-16)[j]+g-(k==2)*1.8,(.3,.1,-.35)[j],dict(rel=.25)))
            if b%2==0:q.append((at(b,0),'vnitr',('D5','C5','D5','E5')[(b-16)//2],B*2*.98,-24+g,-.45,dict(rel=1.2,lp=5200,arco=(.35,1,.5))))
        else:
            for j,n in enumerate(ar):
                if (fr==7 and b!=27 and j>2) or (fr in(3,5) and j==4) or (b in(9,11) and j==0):continue      # l'arpa non riempie tutto
                q.append((at(b,.5+j*.5)+(0,.012,.018,.006,0)[j],'arpa',n,1.7,-16.5+g+(0,-1.8,1.5,-1.4,-.6)[j],-.38+j*.03,dict(rel=.6,lp=6500)))
        if fr in(0,4):q+=[(at(b,0)-.01,'piano',M(cb)-(12 if M(cb)>=36 else 0),2.6,-14.5+g,-.2,dict(lp=1600)),(at(b,0),'arpa',cb,2.8,-14+g,-.3,dict(lp=2500))]
    # il violino solo comincia sulla quarta corda, scuro come un violoncello; sale nella parte centrale; al ritorno il clarinetto lo segue un'ottava sotto
    for v,s,o_,l,p,k in((A,'violino',-12,-10,-.2,dict(rel=.45,lp=5500,arco=(.7,1,.75))),(C,'violino',0,-11.5,-.2,dict(rel=.45,lp=6500,arco=(.75,1,.8))),(E,'violino',0,-13.5,-.25,dict(rel=.45,lp=6000,arco=(.7,1,.7))),(E,'clarinetto',-12,-16,.12,dict(rel=.3,lp=4000,arco=(.8,1,.7)))):
        for b,o,n,d in v:q.append((at(b,o),s,M(n)+o_,d*T*al[b]*1.03,l+din(b)-(1.5 if d<1 else 0),p,k))
    for b,o,n,l in((25,0,'G5',-17),(25,1,'Eb5',-18.5),(25,2,'D5',-20),(26,1,'A5',-18),(26,2,'D5',-19.5),(27,0,'C#5',-18.5),(27,1.5,'Bb4',-20)):q.append((at(b,o),'vnip',n,.8,l,.05,dict(rel=.4)))
    for a,z,n in((12,14,'D5'),(14,15.9,'E5')):q.append((at(a,0),'vni',n,at(int(z),(z-int(z))*3)-at(a,0),-25,-.45,dict(rel=1.4,lp=6000,arco=(.5,1,.5))))
    x=esegui(q,L,11);x=vela(x,vsco('Percussion/susCymb1-bow-1.wav')[:int(6*SR)],at(23,0),-41,-.5,1.8,2.5,5200,.75);x=vela(x,vsco('Percussion/gongHit_p.wav')[:int(6*SR)],at(24,0),-38,.1,.02,4,900,.8);x=vela(x,vsco('Percussion/susCymb1-bow-3.wav')[:int(5*SR)],at(7,0),-43,.5,1.5,2.2,5000,.7);x=salatonda(x,-8,130,5200);x=filtra(x,('basso',130,-2.5,.7),('campana',420,-1.5,.8),('alto',6000,-1.5,.7))
    # appena un filo di compressione lenta: deve restare sotto a chi parla
    m=np.repeat(np.sqrt((x**2).mean(1)[:len(x)//441*441].reshape(-1,441).mean(1)),441);m=np.pad(m,(0,len(x)-len(m)),'edge');w=np.hanning(int(2.2*SR));N=len(x);m=np.real(np.fft.ifft(np.fft.fft(m)*np.fft.fft(np.roll(np.pad(w/w.sum(),(0,N-len(w))),-len(w)//2))));x=x*((m/m.mean())**-.38)[:,None]
    return F(x,.35,'giro di %.1f s in re minore, tenerlo basso sotto la voce'%L,giro=True,l=-21,t=.8)
def tensione():
    L=24;q=[]
    for j,(n,l) in enumerate((('D2',-9),('D2',-9),('Eb2',-11),('D2',-9))):q.append((j*6-.2,'cb',n,6.1,l,.15,dict(rel=1.3,lp=900)))
    for t,n,d,l,p in((0,'A2',7,-15,.35),(6.5,'Bb2',6,-15,.35),(12,'A2',7,-14,.35),(18.3,'G#2',5.8,-16,.35),(3,'D3',8,-19,.2),(14,'Eb3',7,-18,.2)):q.append((t,'vctr',n,min(d,6.2),l,p,dict(rel=1.6,lp=2200)))
    for t,n,l in((1,'A4',-25),(7.5,'Bb4',-26),(13,'A4',-25),(18.8,'G#4',-27)):q.append((t,'vnitr',n,5.6,l,-.4,dict(rel=2.2,lp=3400)))
    x=esegui(q,L,4);C='Percussion/susCymb1-bow-%d.wav'
    x=vela(x,vsco(C%1)[:int(9*SR)],2,-38,-.5,2,3,5200,.8);x=vela(x,vsco(C%3)[:int(9*SR)],13.5,-39,.5,2.5,3,5000,.72);x=vela(x,vsco('Percussion/gongscrape_pp.wav')[:int(6*SR)],8.5,-37,0,1.5,2.5,2600,.7);x=vela(x,vsco('Percussion/bassdrum_rub2_v1.wav'),19.2,-37,.1,.3,.8,900,.7)
    return F(salatonda(x,-6,90,4500),.4,'sospensione bassa, giro di 24 s',giro=True,l=-21)
# ───────── strisce ─────────
FA=lambda f,n:{'%s%d'%(f.__name__,j+1):(lambda j=j:f(j)) for j in range(n)}
U=lambda *f:{g.__name__:g for g in f}
GRUPPI={ # canali, qualita' lame (VBR), suoni
'sala':(2,4,U(accordatura,brusio,sipario,sipario_chiude,faro1,faro2,tre_colpi)),
'gioco':(2,4,U(rullo,rullo_fine,scorre,scorre_fine,capra1,capra2,capra3,capra4,avvio,minimo,clacson,applauso,applauso_breve,sorpresa,delusione,scelta,leva,vinto,perso)),
'macchine':(1,4,{**FA(lampada,5),**FA(tendina,8),**FA(tasto,8)}),
'musica':(2,4,U(tema,tensione)),
'risposte':(2,2,U(ir_teatro))}
def striscia(g,out):
    can,qv,voci=GRUPPI[g];z=np.zeros((int(.25*SR),2));z[int(.1*SR)]=.95;st=[z];pos=len(z);tab={};vuoto=np.zeros((int(.09*SR),2))
    for k,f in voci.items():
        USATI.clear();t0=time.time();d=f();x=due(d['x']);n=len(x);pre=int(round(d['pre']*SR)) if d['pre'] else 0
        if d['giro']:
            c=int(.12*SR);corpo=x[pre:];r=np.linspace(0,1,c)[:,None]
            if pre:testa=x[:pre]
            else:testa=corpo[-c:]*r**.5
            coda=corpo[:c]*(1-r)**.5;st+=[testa,corpo,coda];a=pos+len(testa);dd=len(corpo);pos+=len(testa)+dd+c
        else:st.append(x);a=pos;dd=n;pos+=n
        st.append(vuoto);pos+=len(vuoto);tab[k]=dict(f=g,a=round(a/SR,5),d=round(dd/SR,5),giro=bool(d['giro']),liv=d['liv'],**({'pre':round(pre/SR,5)} if pre else {}),**({'m':d['m']} if d['m'] else {}),_fonti=sorted(map(list,USATI)))
        print('  %-16s %6.2f s  forte %6.1f media %6.1f LUFS  picco %.2f  (%.1fs)'%(k,dd/SR,forte(x),media(x),np.abs(x).max(),time.time()-t0),flush=True)
    x=np.concatenate(st).astype(np.float32);out.parent.mkdir(parents=True,exist_ok=True);prova=GR/'out';prova.mkdir(exist_ok=True);np.save(prova/(g+'.npy'),x);x=x if can==2 else x[:,:1]
    subprocess.run(['ffmpeg','-v','error','-y','-f','f32le','-ar',str(SR),'-ac',str(can),'-i','-','-map_metadata','-1','-c:a','libmp3lame','-q:a',str(qv),'-compression_level','0','-joint_stereo','1',str(out)],input=x.tobytes(),check=True)
    print(g,'%.1f s'%(len(x)/SR),out.stat().st_size//1024,'KB',flush=True);return tab
# ───────── programma ─────────
QUI=pathlib.Path(__file__).resolve().parent.parent;DATI=QUI/'dati'
def schede(ids):
    """titolo e autore delle clip dai metadati di FSD50K; si ferma se una non e' CC0"""
    f=GR/'FSD50K.metadata.zip'
    if not f.exists():f.write_bytes(rete('https://zenodo.org/api/records/4060432/files/FSD50K.metadata.zip/content'))
    z=zipfile.ZipFile(f);d={}
    for p in('dev','eval'):d.update(json.loads(z.read('FSD50K.metadata/%s_clips_info_FSD50K.json'%p)))
    for i in ids:assert 'publicdomain/zero' in d[i]['license'],(i,d[i]['license'])
    return {i:d[i] for i in ids}
def scrivi_fonti(tab):
    S=schede({f[1] for q in tab.values() for f in q['_fonti'] if f[0]=='fsd'});usa=lambda t,n='':[k for k,q in tab.items() if any(f[0]==t and (not n or f[1]==n) for f in q['_fonti'])]
    L=['Suoni del teatro di Monty Hall: da dove vengono','','Preparati con lavori/suoni.py: registrazioni vere tagliate, ripulite, livellate, sovrapposte e messe in sala. Nessun suono sintetizzato.','',
     'DA CITARE','  Risposta all\'impulso della Usina del Arte Symphony Hall (Buenos Aires), di Leandro Rodi\u00f1o, Alejandro Bidondo e Nahuel Cacavelos (UNTREF, www.untref.edu.ar),','    raccolta OpenAIR, Audiolab, University of York, www.openairlib.net . Licenza CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).','    File: https://webfiles.york.ac.uk/OPENAIR/IRs/usina-del-arte-symphony-hall/b-format/ . Modificata: due microfoni virtuali ricavati dal Soundfield, tolto il suono diretto, coda accorciata.','    E\' il riverbero di quasi tutti i suoni e la risposta "ir_teatro".',
     '  "Applause", di RHumphries, http://www.freesound.org/people/RHumphries/sounds/1921/ , da https://commons.wikimedia.org/wiki/File:Applause-2.ogg','    Licenza CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/). Modificato: tagliato, allargato, mescolato con altri. Usato per: '+', '.join(usa('altro','Applause-2.ogg'))+'.','',
     'SENZA OBBLIGHI (CC0 1.0, dedicati al pubblico dominio dai loro autori, https://creativecommons.org/publicdomain/zero/1.0/)','  "Sound Effects - Applause after a concert", di Amada44, https://commons.wikimedia.org/wiki/File:Sound_Effects_-_Applause_after_a_concert.ogg  ->  '+', '.join(usa('altro','Applause_after_a_concert.ogg')),
     '  Versilian Studios Chamber Orchestra 2, Community Edition, di Versilian Studios (Sam Gossner e collaboratori; pianoforte verticale di Simon Dalzell, Ivy Audio), https://github.com/sgossner/VSCO-2-CE','    Note singole registrate  ->  '+', '.join(usa('vsco')),'    Le musiche (tema, tensione, vinto, perso, scelta) sono scritte per questa pagina ed eseguite con quei campioni.','',
     '  Clip dalla raccolta FSD50K (https://zenodo.org/records/4060432), che riporta la licenza di ogni clip di freesound.org; qui ci sono solo clip CC0:']
    chi={}
    for k,q in tab.items():
        for f,i in q['_fonti']:
            if f=='fsd':chi.setdefault(i,[]).append(re.sub(r'\d+$','',k))
    for i in sorted(chi,key=int):
        c=S[i];L.append('    "%s", di %s, https://freesound.org/s/%s/  ->  %s'%(re.sub(r'\s+',' ',c['title']).strip(),c['uploader'],i,', '.join(dict.fromkeys(chi[i]))))
    (DATI/'FONTI-suoni.txt').write_text('\n'.join(L)+'\n')
def main():
    chiesti=[a for a in sys.argv[2:] if not a.startswith('-')] or list(GRUPPI);T=GR/'tabella.json';tab=json.loads(T.read_text()) if T.exists() else {}
    for g in GRUPPI:
        if g in chiesti:
            n=striscia(g,DATI/'suoni'/(g+'.mp3'));tab={k:v for k,v in tab.items() if v['f']!=g};tab.update(n);T.write_text(json.dumps(tab))
    ordine=[k for g in GRUPPI for k in GRUPPI[g][2]];tab={k:tab[k] for k in ordine if k in tab};scrivi_fonti(tab)
    spiega="Non e' un suono: da saltare. f = striscia in dati/suoni/f.mp3; a = inizio e d = durata in secondi dentro la striscia decodificata; giro = si ripete (loopStart a, loopEnd a+d); liv = guadagno consigliato; pre = secondi di attacco subito prima di a (partire da a-pre). Per allinearsi con ogni browser: dopo decodeAudioData cercare il campione piu' alto nei primi 0,24 s (uno schiocco che sta a 0,1 s); se cade a s secondi, sommare s-0,1 a tutti i tempi della striscia."
    righe=['"_leggimi": '+json.dumps({'m':spiega},ensure_ascii=False)]+['%s: %s'%(json.dumps(k),json.dumps({a:b for a,b in v.items() if a!='_fonti'},ensure_ascii=False)) for k,v in tab.items()]
    (DATI/'suoni.json').write_text('{\n'+',\n'.join(righe)+'\n}\n');print('totale',sum(f.stat().st_size for f in (DATI/'suoni').glob('*.mp3'))//1024,'KB,',len(tab),'suoni')
if __name__=='__main__':main()
