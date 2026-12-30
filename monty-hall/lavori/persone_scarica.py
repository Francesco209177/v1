"""Scarica una volta sola i dati liberi usati dalle persone: MakeHuman e MPFB (CC0), sette capi della sua comunita' (CC0 e CC BY), movimenti Mesh2Motion (CC0).
Uso: python3 persone_scarica.py CARTELLA_DI_LAVORO CARTELLA_ATTREZZI   (servono curl, 7z e node)"""
import sys,os,json,subprocess
D,A=sys.argv[1:3];QUI=os.path.dirname(os.path.abspath(__file__));os.makedirs(D+'/scarichi',exist_ok=True)
def prendi(u,f,tempo=1500):
    if os.path.exists(f) and os.path.getsize(f)>0:return
    os.makedirs(os.path.dirname(f),exist_ok=True);print('scarico',u.split('/')[-1],flush=True);subprocess.run(['curl','-sSL','--fail','--retry','3','-A','asset-fetch','-m',str(tempo),'-o',f,u],check=True)
T='https://download.tuxfamily.org/makehuman'
if not os.path.isdir(D+'/mh/mh120/x/makehuman/data/clothes'):
    prendi(T+'/releases/makehuman-community-1.2.0-windows.zip',D+'/scarichi/mh120.zip');subprocess.run(['7z','x','-y','-o'+D+'/mh/mh120',D+'/scarichi/mh120.zip'],check=True,stdout=subprocess.DEVNULL);subprocess.run(['7z','x','-y','-o'+D+'/mh/mh120/x',D+'/mh/mh120/makehuman-community-1.2.0-windows.exe','makehuman/data/*','makehuman/license*'],check=True,stdout=subprocess.DEVNULL)
if not os.path.isdir(D+'/mh/mpfb/mpfb/data'):prendi(T+'/plugins/mpfb2-latest.zip',D+'/scarichi/mpfb2.zip');subprocess.run(['7z','x','-y','-o'+D+'/mh/mpfb',D+'/scarichi/mpfb2.zip'],check=True,stdout=subprocess.DEVNULL)
prendi('https://www.makehumancommunity.org/sites/default/files/assets.json',D+'/scarichi/assets.json');J=json.load(open(D+'/scarichi/assets.json'))
for i in('390','620','1852','2001','3542','806','379'):
    for k,v in J[i]['files'].items():
        if k not in('render','thumb'):prendi(v.replace('http://','https://').replace(' ','%20'),f'{D}/comunita/{i}/'+v.split('/')[-1])
for a in('rest-pose','walk-formal'):prendi(f'https://app.mesh2motion.org/assets/human/animations/{a}.glb',f'{D}/moti/{a}.glb')
subprocess.run(['node',QUI+'/persone_apri.mjs',A,D+'/moti',D+'/moti_aperti'],check=True);print('dati pronti')
