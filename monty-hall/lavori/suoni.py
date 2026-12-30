"""Suoni del teatro di Monty Hall: da registrazioni libere a dati/suoni/*.mp3, dati/suoni.json e dati/FONTI-suoni.txt
   python3 -I lavori/suoni.py CARTELLA_GREZZI [gruppo o suono ...]      (serve ffmpeg con lame e rubberband; niente gruppi = tutto)
In CARTELLA_GREZZI finiscono i file scaricati (solo quelli che servono): clip CC0 di FSD50K presi a pezzi dall'archivio su Zenodo, campioni
d'orchestra CC0 di VSCO 2 CE, la risposta all'impulso della sala Usina del Arte (OpenAIR, CC BY 4.0).
Ogni mp3 e' una striscia: uno schiocco a 0,1 s per ritrovare lo sfasamento del decodificatore, poi i suoni separati da 90 ms di silenzio.
I giri hanno prima e dopo la propria continuazione, cosi' la giunta non si sente. Nessun oscillatore: tutto quello che suona e' stato registrato."""
import sys,json,subprocess,pathlib,struct,zlib,time,re,urllib.request,urllib.parse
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
        h=np.zeros(n);p=np.sort(r.integers(int(.0006*SR),n,26));h[p]=r.choice([-1,1],26)*np.exp(-p/n*3.2);h/=np.sqrt((h*h).sum());h*=quanto;h[0]=np.sqrt(1-quanto**2)
        o.append(sg.fftconvolve(x,h)[:len(x)])
    return np.stack(o,1)
def giro(x,L,w=1.2,cerca=.25):
    """chiude in tondo L secondi circa di x: la fine si dissolve nell'inizio nel punto in cui si somigliano di piu'"""
    y=due(x);w=int(w*SR);n=int(L*SR);c=int(cerca*SR);m=y.mean(1);r=m[:w];hi=min(len(m)-w,n+c);z=m[n-c:hi+w];k=sg.fftconvolve(z,r[::-1],'valid');s=np.cumsum(np.concatenate([[0],z*z]));k=k/(np.sqrt((s[w:]-s[:-w])[:len(k)]*(r*r).sum())+1e-9);j=int(k.argmax());n=n-c+j;q=max(0,min(.98,float(k[j])))
    f=np.linspace(0,1,w);a=np.sin(f*np.pi/2)**2;g=np.sqrt(a*a+(1-a)**2+2*q*a*(1-a));o=y[:n].copy();o[:w]=(y[:w]*a[:,None]+y[n:n+w]*(1-a)[:,None])/g[:,None];return (o if x.ndim==2 else o[:,0]),q
# ───────── registrazioni ─────────
GR=pathlib.Path(sys.argv[1] if len(sys.argv)>1 and not sys.argv[1].startswith('-') else '/tmp/claude-0/s/348297197493/scratchpad/lavoro/suoni').resolve();MEM={};USATI=set()
UA={'User-Agent':'audio-fetch/1.0 (generic client)'}
def rete(u,a=None,b=None):
    for k in range(6):
        try:
            h=dict(UA);
            if a is not None:h['Range']='bytes=%d-%d'%(a,b-1)
            return urllib.request.urlopen(urllib.request.Request(u,headers=h),timeout=120).read()
        except Exception as e:print('  riprovo',u[-60:],e,flush=True);time.sleep(5+10*k)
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
'fagotto':('Woodwinds/Bassoon/vib/PSBassoon_%s_v2_1.wav',1,'A1 A2 A3 C2 C3 C4 E3 G1 G2 G3',.03),
'clarinetto':('Woodwinds/Clarinet/susLong/DCClar_susLong_%s_v1_rr1_sum.wav',1,'A#2 A#3 A#4 D2 D3 D4 D5 F2',.04),
}
def nota(st,n,dur,lib=0,rel=.25,lp=0,corpo=0):
    """una nota: il campione vero piu' vicino portato all'altezza giusta, livello uguale per tutte, poi lib dB"""
    f,ot,di,ant=STR[st];n=M(n);v=min(di.split(),key=lambda q:(abs(M(q)+12*ot-n),M(q)));x=vsco(f%v);k=('nota',f%v)
    if k not in MEM:
        a=np.abs(x).max(1);i=int(np.argmax(a>a.max()*.02));MEM[k]=(max(0,i-int(.004*SR)),forte(x[i:i+int(1.2*SR)]))
    i,l=MEM[k];x=x[i:];r=2**((n-M(v)-12*ot)/12);m=int((dur+rel)*SR*r)+64;x=velocita(x[:m],r);m=min(len(x),int((dur+rel)*SR));x=sfuma(x[:m],.002,min(rel,m/SR*.9))
    if lp:x=banda(x,0,lp)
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
    """impacchetta un suono: l = sonorita' voluta (LUFS, momento piu' forte), t = picco massimo"""
    if l is not None:x=x*db(l-(media(x) if giro else forte(x)))
    return dict(x=limita(x,t),giro=giro,pre=pre,liv=liv,m=m,**k)
def ritaglio(i,a,b,fi=.003,fo=.05,hp=50,lp=0,r=1,pul=0,quiete=None):
    """un pezzo di registrazione pulito e sfumato"""
    x=fsd(i)
    if pul:x=pulisci(x,quiete,20,pul)
    x=banda(x,hp,lp)[int(a*SR):int(b*SR)];return sfuma(velocita(x,r),fi,fo)
# -- sala --
def accordatura():
    x=banda(fsd('64385'),55)[int(.5*SR):int(16.6*SR)];x=largo(x,5,.035,.75);x=sala(x,-13,.01);return F(sfuma(x[:int(15.6*SR)],.5,3.2),.5,'orchestra che si accorda',l=-19)
def brusio():
    L=13.2;a,_=giro(filtra(banda(fsd('338254'),110,7000),('campana',300,-2,.8)),L,1.6);n=len(a);b,_=giro(banda(fsd('360702'),120,6000),9.6,1.6);b=np.concatenate([b]*2)
    b,_=giro(b,L,1.6);b=np.resize(b,n) if len(b)<n else b[:n];a=norma(a,-20);b=norma(b,-20)
    # tre ascolti dello stesso pubblico in punti diversi della sala, piu' la massa lontana
    x=somma((a,0,.62,-.75),(np.roll(a,n//3),0,.62,.75),(np.roll(a,2*n//3),0,.4,0),(b,0,.75,-.9),(np.roll(b,n//2),0,.75,.9));x=salatonda(x[:n],-9,120,5000);return F(x,.3,'pubblico in attesa; tenerlo appena percepibile',giro=True,l=-21)
def stoffa(durata,verso,seme):
    """velluto pesante che corre sul binario: folate di tela rallentate, sbattimenti, anelli; verso 1 = dal centro ai lati"""
    r=np.random.default_rng(seme);q=[];y=banda(fsd('249809'),45,1900);u=banda(fsd('164475'),60,2600);an=banda(fsd('345102'),900,6500);sc=banda(fsd('14186'),90,3000)
    pz=[(0,.7),(.82,1.65),(1.62,2.62),(2.55,3.35),(3.45,4.25)]
    for lato in(-1,1):
        t=0.05
        for j in range(6):
            a,b=pz[(j+(lato>0)*2)%5];g=velocita(sfuma(y[int(a*SR):int(b*SR)],.1,.2),r.uniform(.42,.55));p=min(1,t/durata*1.15);p=p if verso>0 else 1-p;q.append((norma(g,-23),t,1-.25*abs(p-.5),lato*(.12+.8*p)));t+=durata/6.6*r.uniform(.85,1.15)
        for j in range(4):
            a=r.uniform(.95,1.6);g=velocita(sfuma(u[int(a*SR):int((a+.55)*SR)],.05,.25),r.uniform(.5,.68));t=j*durata/4.3+r.uniform(0,.2);p=min(1,t/durata);p=p if verso>0 else 1-p;q.append((norma(g,-29),t,1,lato*(.15+.75*p)))
        for j in range(5):
            g=velocita(sfuma(an[int(.8*SR):int(1.62*SR)],.12,.25),r.uniform(.62,.85));t=.1+j*durata/6+r.uniform(0,.12);p=min(1,t/durata);p=p if verso>0 else 1-p;q.append((norma(g,-35),t,1,lato*(.2+.75*p)))
        g=velocita(sc[int(.1*SR):int(1.7*SR)],.55);q.append((norma(sfuma(g,.4,.8),-31),.2,1,lato*.5))
    return somma(*q,st=True)
def sipario():
    D=3.7;x=stoffa(D,1,4);k=velocita(banda(fsd('330523'),40,900)[:int(.3*SR)],.6);x=somma((x,.06,1),(norma(k,-27),0,1,0));x=inviluppo(x,(0,.5),(.35,1),(2.6,.95),(D+.2,.5),(D+1.2,.25));x=sala(x,-8,.012,70,5000);return F(sfuma(x[:int(5*SR)],.01,1.3),.9,'si apre dal centro ai lati',l=-18)
def sipario_chiude():
    D=3;x=stoffa(D,-1,9);b=velocita(banda(fsd('244976'),35,1300),.5);b2=velocita(banda(fsd('244977'),35,1300),.46);x=somma((x,0,1),(norma(b,-22),D-.25,1,-.12),(norma(b2,-23),D-.12,1,.15));x=sala(x,-8,.012,70,5000);return F(sfuma(x[:int(4.6*SR)],.05,1.2),.9,'i due teli si incontrano verso 2,9 s',l=-18)
def ronzio(dur):
    x=banda(fsd('262510'),70,3500)[int(2.2*SR):int(3.9*SR)];x,_=giro(x,1.1,.3,.15);n=int(dur*SR);return np.resize(x,n)
def faro(r,seme,dur=2.3):
    """il contattore delle luci di una palestra vera, il corpo di ferro del proiettore e il filamento che si scalda"""
    c=velocita(banda(fsd('262510'),38)[int(7.115*SR):int(9.6*SR)],r);f=velocita(banda(fsd('388553' if seme%2 else '388552'),60,3800)[int((.0 if seme%2 else .245)*SR):][:int(.7*SR)],r*.95);z=velocita(ronzio(dur*r),r)
    z=inviluppo(z,(0,0),(.05,0),(.16,1),(.5,.45),(dur-.1,0));return somma((norma(c,-17),0,1,0),(norma(sfuma(f,.002,.35),-23),.004,1,.1),(norma(z,-31),0,1,-.05),st=True)
def faro1():return F(sfuma(sala(faro(.93,1),-9,.004,60,6000)[:int(2.4*SR)],0,.9),.8,'grande proiettore che si accende',l=-16)
def faro2():return F(sfuma(sala(faro(1.06,2),-9,.004,60,6000)[:int(2.3*SR)],0,.9),.75,l=-16)
def tre_colpi():
    # bastone sul tavolato: legno pieno e palco vuoto sotto
    l=banda(fsd('330523'),45,5200);k=banda(fsd('119833'),45,3000);s=banda(fsd('334228'),28,420);q=[]
    for j,(t,g,r) in enumerate(((0,.86,.70),(1.12,.93,.685),(2.26,1,.665))):
        q+=[(norma(sfuma(velocita(l[int(.0*SR):int(.36*SR)],r),.0015,.2),-17),t,g),(norma(sfuma(velocita(k[int((.335,1.47,.79)[j]*SR):][:int(.32*SR)],r*.92),.002,.2),-20),t+.001,g),(norma(sfuma(s[int((1.66,3.95,6.32)[j]*SR):][:int(.4*SR)],.004,.25),-22),t,g)]
    x=sala(somma(*q),-6,.012,60,4200);return F(sfuma(x[:int(4.5*SR)],0,1.4),1,'colpi a 0, 1,12 e 2,26 s',l=-15)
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
    D=1.6;a=pulisci(fsd('272438'),(0,.35),k=1.5);a=velocita(banda(a,70,7500),.86)[int(.6*SR):][:int(1.62*SR)];b=velocita(banda(fsd('146207'),30,300),.8)[int(.35*SR):][:int(D*SR)];g=velocita(banda(fsd('383828'),120,2600),.8)[int(2.1*SR):][:int(D*SR)]
    v=lambda x,n:inviluppo(x,(0,.25),(.12,.8),(.45,1),(1.05,.95),(1.4,.6),(D,.0))*n
    k=pulisci(fsd('214232'),(0.8,1.2),k=1.5);k=banda(k,150,5000)[int(1.27*SR):int(1.52*SR)]
    x=somma((v(norma(a,-18),1),0,1,-.08),(v(norma(b,-21),1),0,1,0),(v(norma(g,-25),1),0,1,.12),(norma(sfuma(k,.002,.12),-26),0,1,0),st=True);x=sala(x,-14,.004,90,5000);return F(sfuma(x[:int(1.75*SR)],.004,.2),1,'porta pesante su rotaia, 1,6 s',l=-16)
def scorre_fine():
    k=banda(fsd('214232'),45,5200)[int(3.555*SR):int(5.05*SR)];c=banda(fsd('413451'),80,4500)[int(3.33*SR):int(3.75*SR)];t=banda(vsco('Percussion/BDrumNewhit_v4_rr1_Sum.wav'),30,260)[:int(.8*SR)];f=velocita(banda(fsd('388553'),45,1800)[:int(.8*SR)],.8)
    x=somma((norma(sfuma(velocita(k,.88),.001,.9),-19),0,1,.05),(norma(sfuma(c,.004,.15),-25),.0,1,-.1),(norma(sfuma(t,.002,.5),-20),0,1,0),(norma(sfuma(f,.001,.4),-20),.002,1,0),st=True);return F(sfuma(sala(x,-12,.004,70,5000)[:int(2*SR)],0,1.1),1,'battuta in fondo alla corsa',l=-15)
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
    n=fsd('162540');m=banda(fsd('162541'),200);b=lambda a,c:somma((norma(sfuma(banda(n,250,7000)[int(a*SR):int(c*SR)],.004,.1),-20),0,1),(norma(sfuma(m[int(a*SR):int(c*SR)],.004,.12),-17),0,1))
    x=somma((b(1.255,1.6),0,.9),(b(10.12,10.75),.33,1));return F(sfuma(sala(x,-12,.01,200,5000)[:int(1.9*SR)],0,.8),.7,'due colpi',l=-16)
def battimani(q,dur,env,seme):
    """mani di piu' sale vere: a sinistra e a destra registrazioni diverse, al centro la sala piu' grande"""
    x=somma(*[(norma(banda(fsd(i,a,b),140 if g>-3 else 200),-20),t,db(g),p) for i,a,b,t,g,p in q],st=True)[:int(dur*SR)];return inviluppo(x,*env)
def applauso():
    x=battimani([('277022',.62,6.7,0,0,-.85),('277021',.5,6.3,0,0,.85),('134760',6,14.5,0,1,-.2),('134760',12,20.5,0,1,.25),('432330',.35,7.2,.1,-4,-.6),('432333',.2,6.6,.25,-4,.65),('393571',1.6,9.5,0,-3,.05),('393571',17.5,26.4,1.6,1,.1),('196091',.4,8.5,.3,-6,-.35)],9.6,[(0,0),(.05,.35),(.5,.8),(1.1,1),(4.6,1),(6.4,.62),(8.4,.2),(9.6,0)],1);x=sala(x,-7,.012,160,6500);return F(sfuma(x[:int(9.6*SR)],.02,1.6),.9,'sala grande',l=-15)
def applauso_breve():
    x=battimani([('277019',.55,5,0,0,-.85),('277022',1.6,6,0,0,.85),('134760',8,13,0,1,.1),('432329',.4,5,.05,-3,.6),('432332',.35,5,.1,-3,-.6),('393571',20.5,26.4,0,2,0)],4.6,[(0,0),(.04,.5),(.3,1),(1.9,.95),(3,.42),(4,.12),(4.6,0)],2);x=sala(x,-7,.012,160,6500);return F(sfuma(x[:int(4.6*SR)],.012,1),.85,l=-16)
def coro(q,dur,seme):
    """poche decine di voci registrate, sovrapposte con altezze e ritardi diversi fino a riempire una platea"""
    r=np.random.default_rng(seme);o=[]
    for i,a,b,v,g,n in q:
        x=pulisci(fsd(i),None,12,1.4,.05);x=sfuma(banda(x,150,7500)[int(a*SR):int(b*SR)],.04,.25)
        for j in range(n):o.append((norma(velocita(x,v*r.uniform(.93,1.07)),-20),r.uniform(0,.09)*(j>0),db(g)*r.uniform(.7,1),((-1)**j)*r.uniform(.15,.95) if j else 0))
    return somma(*o,st=True)[:int(dur*SR)]
def sorpresa():
    x=coro([('333396',.05,.95,.95,0,4),('333412',.05,2.6,.97,0,6),('333398',.45,2.9,.93,1,6)],2.9,3);return F(sfuma(sala(x,-7,.012,160,5500)[:int(3.4*SR)],.01,1.2),.8,'il pubblico trattiene il fiato, poi un oh',l=-17)
def delusione():
    x=coro([('25281',.12,1.42,.84,2,7),('333399',.62,3.1,.88,-3,4)],2.7,8);return F(sfuma(sala(x,-7,.012,160,5000)[:int(3.2*SR)],.02,1.2),.8,l=-17)
def scelta():
    x=esegui([(0,'arpa','D2',2.6,-3,-.2),(.012,'arpa','A2',2.4,-7,-.1),(.03,'arpa','D3',2.2,-9,.1),(0,'cbp','D2',1.6,-2,.15)]);g=banda(vsco('Percussion/gongHit_p.wav'),35,900)[:int(3.6*SR)];x=somma((x,0,1),(norma(sfuma(g,.004,2),-27),0,1,0),st=True);return F(sfuma(sala(x,-9,.01,80,4500)[:int(3.4*SR)],0,1.8),.8,'arpa e contrabbasso in re, un velo di gong',l=-17)
def leva():
    a=banda(fsd('386204'),180,8000)[int(.0*SR):int(.3*SR)];b=velocita(banda(fsd('386403'),90,2600)[int(.595*SR):int(.8*SR)],.8);c=velocita(banda(fsd('96137'),90,3000)[int(.028*SR):int(.3*SR)],.9);x=somma((norma(velocita(a,.72),-20),0,1),(norma(sfuma(b,.002,.1),-19),.135,1),(norma(sfuma(c,.001,.15),-24),.14,1));return F(sfuma(sala(x,-16,.003,150,5500)[:int(.75*SR)],0,.4),.55,'scatto e fine corsa',l=-18)
def vinto():
    q=[];A=lambda t,d,ns,s,l,p:[q.append((t,s,n,d,l,p)) for n in ns]
    for t,d,bs,mid,top,mel in((0,.16,'Bb1',('Bb2','F3','Bb3'),('D4','F4'),'F5'),(.24,.17,'Bb1',('Bb2','F3','Bb3'),('D4','F4'),'F5'),(.48,.16,'C2',('C3','G3','C4'),('E4','G4'),'G5'),(.72,.18,'C2',('C3','G3','C4'),('E4','G4'),'G5'),(.96,2.1,'D2',('D3','A3','D4'),('F#4','A4'),'A5')):
        A(t,d,[bs],'tuba',-3,.15);A(t,d,[bs],'vcf',-4,.3);A(t,d,mid[:2],'tromboni',-3,.35);A(t,d,mid[1:],'corni',-3,-.35);A(t,d,top,'trombe',-5,.1);A(t,d,[mel],'trombe',-2,.2);A(t,d,[mel],'vnif',-4,-.45);A(t,d,top,'vlef',-6,.2)
    A(.96,2.3,['D5','F#5'],'vnif',-6,-.5)
    for j,n in enumerate(('D3','F#3','A3','D4','F#4','A4','D5','F#5','A5','D6','F#6')):q.append((.5+j*.043,'arpa',n,2,-9+j*.35,-.4+j*.06))
    for j,n in enumerate(('D6','F#6','A6','D7','A6','D7')):q.append((1.02+j*.12,'celesta',n,1.6,-9-j,.3))
    x=esegui(q,seme=5);T='Percussion/Timpani/Timpani%d_Hit_v3_rr1_Sum.wav';tp=lambda k,s:velocita(vsco(T%k)[:int(1.8*SR)],2**(s/12))
    x=somma((x,0,1),(norma(tp(2,0),-20),0,1,.1),(norma(tp(2,2),-20),.48,1,.1),(norma(tp(3,1),-16),.96,1,.1),(norma(sfuma(vsco('Percussion/cymbal-crash1_mf_rr1.wav')[:int(3.4*SR)],.001,2),-20),.96,1,-.1),st=True)
    return F(sfuma(sala(x,-9,.012,110,6500)[:int(4.7*SR)],0,1.7),.9,'si bemolle, do, re maggiore: accordo pieno a 0,96 s',l=-14)
def perso():
    q=[];o=.27
    for j,(n,b) in enumerate((('D4','D3'),('C#4','C#3'),('C4','C3'),('B3','B2'),('Bb3','Bb2'),('A3','A2'))):q+=[(j*o,'fagotto',n,.17,-1-(j%2)*1.5,-.15),(j*o,'vcp',b,.6,-2,.3),(j*o,'vlep',n,.5,-6,.1)]
    t=6*o+.12
    q+=[(t,'cbp','D2',1.8,0,.2),(t,'fagotto','D3',1.5,-5,-.15),(t,'vcp','D3',1.4,-3,.3),(t+.02,'arpa','D2',2,-4,-.3)]
    for n,p in(('F3',-.3),('A3',-.1),('C#4',.15),('E4',.3)):q.append((t+.05,'sordina' if n in('C#4','E4') else 'cornip',n,1.35,-9,p,dict(rel=.6)))
    x=esegui(q,seme=6);x=somma((x,0,1),(norma(sfuma(banda(vsco('Percussion/gongHit_mf.wav'),35,1500)[:int(3*SR)],.003,2),-25),t,1,0),st=True);return F(sfuma(sala(x,-9,.012,100,5000)[:int(4.6*SR)],0,1.7),.85,"scende per semitoni e resta sull'accordo a 1,74 s",l=-16)
# -- macchine --
def lampada(j):
    i,a,b,r,lp=(('386206',.755,.83,.8,4200),('386206',.985,1.06,.74,3800),('386203',.228,.3,.8,4000),('386206',.565,.64,.7,3600),('386204',.105,.19,.62,3000))[j];x=ritaglio(i,a,b,.001,.04,180,lp,r);k=ritaglio('96137',.028,.12,.001,.06,120,900,1.25+.06*j);x=somma((norma(x,-27),0,1),(norma(k,-34),.001,1));return F(sfuma(sala(x,-20,.002,200,4000)[:int(.3*SR)],0,.18),.4,l=-26)
def tendina(j):
    r=np.random.default_rng(40+j);v=(.9,1,1.12,.95,1.06,.86,1.18,1.02)[j];an=banda(fsd('345102'),700,8000);a=(.93,1.0,1.17,1.28,.86,1.33,1.07,.9)[j];d=.34+.05*r.random()
    s=sfuma(velocita(an[int(a*SR):int((a+d*v)*SR)],v),.02,.1);f=velocita(banda(fsd(('244976','244977','244978','389170')[j%4]),70,2600),(.85,.8,.75,1)[j%4]*v);c=ritaglio('386173',(.04,.14,.24,.34,.45)[j%5],(.13,.23,.33,.43,.6)[j%5],.001,.05,500,6000,.8*v)
    x=somma((norma(s,-22),0,1),(norma(sfuma(f[:int(.4*SR)],.01,.2),-25),.02,1),(norma(c,-31),d-.03,1));return F(sfuma(sala(x,-15,.004,150,5500)[:int(.72*SR)],.001,.35),.5,l=-20)
def tasto(j):
    a=(2.35,8.27,10.6,11.58,5.58,6.37,.95,9.72)[j];x=banda(fsd('360603'),90,9000)[int(a*SR):int((a+.3)*SR)];i=int(np.argmax(np.abs(x)>np.abs(x).max()*.06));x=x[max(0,i-60):][:int(.21*SR)];return F(sfuma(sala(sfuma(x,.0008,.07),-19,.002,200,5000)[:int(.32*SR)],0,.18),.5,l=-20)
# -- risposte --
def ir_teatro():
    h=risposta();return F(h/np.abs(h).max()*.8,1,"solo i muri, senza suono diretto: va in parallelo al suono asciutto, guadagno 0,15-0,35; riverbero 2,0 s a 1 kHz")
# -- musica --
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
    # respiro: i tempi si allargano appena alla fine delle frasi
    al=[1]*Z
    for b,v in((6,1.02),(7,1.07),(14,1.02),(15,1.08),(22,1.03),(23,1.08),(27,1.05)):al[b]=v
    ini=np.concatenate([[0],np.cumsum([B*v for v in al])]);L=ini[-1];at=lambda b,k:ini[b]+k*T*al[b]
    din=lambda b:np.interp(b,[0,5,8,12,14,16,22,25,28],[-1,0,1,3,2,0,0,-2,-1])
    for b,(cb,vc,vl,ar) in enumerate(ACC):
        g=din(b);d=B*al[b]
        q.append((at(b,0),'cbp',cb,1.5,-9+g,.12));q.append((at(b,0),'vc',vc,d*.98,-14+g,.35,dict(rel=.7,lp=2600)))
        for j,n in enumerate(vl):q.append((at(b,0),'vle',n,d*.98,-17+g-j,(.18,-.1)[j],dict(rel=.7,lp=3200)))
        for j,n in enumerate(ar):
            if b>=24 and b!=27 and j>3:pass
            q.append((at(b,.5+j*.5),'arpa',n,1.6,-17+g-(j%2)*1.6+(1.5 if j==2 else 0),-.38+j*.03,dict(rel=.5,lp=5000)))
        if b%8==0:q.append((at(b,0),'arpa',cb,2.8,-12+g,-.3,dict(lp=2500)))
    for v,s,l,o,p in((A,'violino',-10.5,0,-.18),(C,'violino',-9.5,0,-.18),(E,'violino',-12.5,0,-.18)):
        for b,k,n,d in v:q.append((at(b,k),s,n,d*T*al[b]*1.02,l+din(b),p,dict(rel=.4,lp=5200)))
    for v,l in((A,-19),(E,-15.5)):
        for b,k,n,d in v:q.append((at(b,k),'celesta',M(n)+12,1.8,l+din(b),.28,dict(lp=4200)))
    for b,k,n,l in((25,0,'G5',-18),(25,1,'Eb6',-19),(25,2,'D6',-20),(26,1,'A5',-19),(26,2,'D6',-20),(27,0,'C#6',-19),(27,1.5,'Bb5',-20)):q.append((at(b,k),'celesta',n,2,l,.28,dict(lp=4200)))
    for a,z,n in((16,20,'A5'),(20,23.7,'A5')):q.append((at(a,0),'vni',n,at(int(z),0)-at(a,0) if z==int(z) else at(23,2)-at(a,0),-25,-.45,dict(rel=1.4,lp=4500)))
    x=esegui(q,L,11);x=salatonda(x,-7,130,4800);x=filtra(x,('basso',120,-1.5,.7),('alto',5000,-2,.7));return F(x,.35,'giro di %.1f s in re minore, tenerlo basso sotto la voce'%L,giro=True,l=-21,t=.8)
def tensione():
    L=24;q=[]
    for j,(n,l) in enumerate((('D2',-9),('D2',-9),('Eb2',-11),('D2',-9))):q.append((j*6-.2,'cb',n,6.1,l,.15,dict(rel=1.3,lp=900)))
    for t,n,d,l,p in((0,'A2',7,-15,.35),(6.5,'Bb2',6,-15,.35),(12,'A2',7,-14,.35),(18.3,'G#2',5.8,-16,.35),(3,'D3',8,-19,.2),(14,'Eb3',7,-18,.2)):q.append((t,'vctr',n,min(d,6.2),l,p,dict(rel=1.6,lp=2200)))
    for t,n,l in((1,'A4',-25),(7.5,'Bb4',-26),(13,'A4',-25),(18.8,'G#4',-27)):q.append((t,'vnitr',n,5.6,l,-.4,dict(rel=2.2,lp=3400)))
    x=esegui(q,L,4);n=len(x);C='Percussion/susCymb1-bow-%d.wav'
    def agg(y,t,l,p,fi,fo,lp,r=1):
        nonlocal x
        y=sfuma(banda(velocita(y,r),120,lp),fi,fo);y=somma((norma(y,l),0,1,p),st=True);i=int(t*SR);o=np.zeros((-(-(i+len(y))//n)*n,2));o[i:i+len(y)]=y;x=x+o.reshape(-1,n,2).sum(0)
    agg(vsco(C%1)[:int(9*SR)],2,-38,-.5,2,3,5200,.8);agg(vsco(C%3)[:int(9*SR)],13.5,-39,.5,2.5,3,5000,.72);agg(vsco('Percussion/gongscrape_pp.wav')[:int(6*SR)],8.5,-37,0,1.5,2.5,2600,.7);agg(vsco('Percussion/bassdrum_rub2_v1.wav'),19.2,-37,.1,.3,.8,900,.7)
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
def scrivi_fonti(tab):
    S=json.loads((GR/'schede.json').read_text()) if (GR/'schede.json').exists() else {}
    L=['Suoni del teatro di Monty Hall: da dove vengono','','Preparati con lavori/suoni.py (tagliati, ripuliti, livellati, sovrapposti, messi in sala). Nessun suono e\' sintetizzato.','',
     'Quasi tutte le registrazioni sono CC0 1.0 (dedicate al pubblico dominio dai loro autori, https://creativecommons.org/publicdomain/zero/1.0/).','Le clip numerate vengono dalla raccolta FSD50K (https://zenodo.org/records/4060432), che riporta la licenza di ogni clip di freesound.org: qui ci sono solo clip CC0.','',
     'DA CITARE (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/)','  Risposta all\'impulso della Usina del Arte Symphony Hall, Buenos Aires, di Leandro Rodino, Alejandro Bidondo e Nahuel Cacavelos (UNTREF), dalla raccolta OpenAIR, Audiolab, University of York,','  www.openairlib.net, https://webfiles.york.ac.uk/OPENAIR/IRs/usina-del-arte-symphony-hall/ . Modificata: due microfoni virtuali ricavati dal Soundfield, tolto il suono diretto, coda accorciata.',
     '  Si sente come riverbero in quasi tutti i suoni ed e\' la risposta "ir_teatro".','','ORCHESTRA (CC0 1.0)','  Versilian Studios Chamber Orchestra 2, Community Edition, di Versilian Studios / Sam Gossner e collaboratori, https://github.com/sgossner/VSCO-2-CE','  Note singole registrate, usate per: '+', '.join(k for k,q in tab.items() if any(f[0]=='vsco' for f in q['_fonti']))+'.','  Musiche ("tema", "tensione", "vinto", "perso", "scelta") scritte per questa pagina.','','CLIP CC0 1.0']
    chi={}
    for k,q in tab.items():
        for f,i in q['_fonti']:
            if f=='fsd':chi.setdefault(i,[]).append(re.sub(r'\d+$','',k))
    for i in sorted(chi,key=int):
        c=S.get(i,{});L.append('  "%s", di %s, https://freesound.org/s/%s/  ->  %s'%(re.sub(r'\s+',' ',c.get('t','')).strip(),c.get('u','?'),i,', '.join(dict.fromkeys(chi[i]))))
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
