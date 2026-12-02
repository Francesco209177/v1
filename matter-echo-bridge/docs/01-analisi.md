# 1. Analisi e causa del problema

Ricerca svolta il 2 dicembre 2026 su fonti correnti. Dove la fonte è Amazon o la documentazione di un progetto lo
indico; dove è una segnalazione di utenti lo dico, perché ha un peso diverso. La seconda passata di verifica
indipendente che avevo previsto non è stata completata, e nemmeno il censimento delle prese in commercio: le
affermazioni sul comportamento di Alexa prese da segnalazioni vanno lette come indicazioni, non come certezze.

## 1.1 Che cosa sa fare l'Echo Show 5 di prima generazione

| Domanda | Risposta | Fonte |
| --- | --- | --- |
| È un controller Matter? | Sì. Amazon elenca «Echo Show 5 (1st Gen and newer)» tra i dispositivi Matter; l'Echo è l'amministratore Matter che scopre e collega i dispositivi in locale. | [Amazon, Matter support](https://developer.amazon.com/docs/alexaplus/smarthome/matter-support) (4 nov 2026) |
| Ha un Thread border router? | No. Nessuna generazione di Echo Show 5 compare nell'elenco dei border router. | [Amazon, Thread support](https://developer.amazon.com/docs/alexaplus/smarthome/thread-support) |
| Supporta le prese on/off? | Sì: On/Off Plug-in Unit (0x010A) con il cluster On/Off. | [Amazon, categorie supportate](https://developer.amazon.com/docs/alexaplus/smarthome/supported-matter-device-categories) |
| Supporta i bridge Matter? | Sì: Aggregator (0x000E) con dispositivi Bridged Node (0x0013) e cluster Bridged Device Basic Information. | stessa pagina |
| Misura di potenza/energia? | Non è tra i tipi documentati. | stessa pagina |
| Riceve ancora aggiornamenti? | Amazon garantisce aggiornamenti di sicurezza almeno fino al 31 dicembre 2029. | [Amazon, aggiornamenti software](https://www.amazon.com/gp/help/customer/display.html?nodeId=GMZQWNQRVENX4GTQ) |
| Versione di Matter | Amazon dichiara l'SDK Matter 1.5.1 per gli Echo compatibili, senza indicazioni per singolo modello. | Amazon, Matter support |

Conclusione: **l'Echo non è incompatibile con Matter**. È un controller Matter su rete IP, senza Thread.

Due cose non sono documentate per questo modello: se il controllo vocale funzioni senza Internet (l'Echo Show 5
non è nell'elenco Amazon dei dispositivi con controllo vocale locale, quindi è prudente presumere di no) e se soffra
dei problemi che gli utenti segnalano per altri Echo datati (vedi 1.4).

## 1.2 Matter su Wi-Fi e Matter su Thread

Matter è un protocollo applicativo su IPv6. Cambia il mezzo che porta i pacchetti.

- **Wi-Fi o Ethernet.** La presa è un normale nodo della rete di casa. Il controller la raggiunge direttamente.
  Un Echo Show 5 può farlo.
- **Thread.** La presa è su una rete radio a parte (802.15.4). Per parlarle dalla rete di casa serve un
  **Thread border router**, che inoltra IPv6 tra le due reti e annuncia la rotta. L'Echo Show 5 non ne ha uno.
  Amazon stessa indica la via d'uscita: configurare il dispositivo con un altro ecosistema dotato di Thread e poi
  collegarlo ad Alexa ([guida Amazon](https://www.amazon.com/gp/help/customer/display.html?nodeId=TSWevY1sX8ADH2LC20)).
  Le segnalazioni su quanto regga poi il controllo da un Echo senza Thread sono poche e contrastanti (in un caso
  del 2023 il dispositivo spariva da Alexa dopo 12-24 ore).

### Il ruolo di IPv6, mDNS e DNS-SD

- **IPv6** è obbligatorio per Matter. Sulla stessa rete locale bastano gli indirizzi link-local (`fe80::`): non
  serve IPv6 verso Internet né DHCPv6. Serve però che host e rete non lo blocchino. Per una presa Thread dietro un
  border router servono in più le rotte annunciate dal border router (opzione RIO dei Router Advertisement).
- **mDNS/DNS-SD** è il modo in cui i nodi si trovano. Un dispositivo in attesa di abbinamento si annuncia come
  `_matterc._udp`; uno già abbinato come `_matter._tcp`, con un nome formato da identificativo della rete logica
  (fabric) e del nodo. I border router Thread si annunciano come `_meshcop._udp`. È traffico multicast: reti
  ospiti, isolamento dei client Wi-Fi, VLAN separate e alcuni filtri multicast lo fermano, e allora il controller
  non vede più il dispositivo anche se entrambi sono accesi.
- **Commissioning** (abbinamento). Un dispositivo nuovo riceve le credenziali di rete via Bluetooth e poi viene
  inserito nel fabric del controller. Un dispositivo già in rete può essere abbinato solo via IP. Un dispositivo
  già abbinato a un ecosistema può accettarne altri (multi-admin): il primo apre una finestra di abbinamento e
  fornisce un codice a 11 cifre valido pochi minuti. È il meccanismo che il bridge usa in entrambe le direzioni.

## 1.3 Controller, rete o prese? Come distinguere

`meb diagnose` raccoglie i dati per rispondere. L'albero di decisione è questo.

1. **Le prese sono Thread?** Se sì e in rete non c'è un border router, la causa è questa: l'Echo Show 5 non può
   raggiungerle. `meb diagnose` elenca i border router presenti e segnala i nodi Matter che sembrano essere su
   Thread. Dopo l'abbinamento al bridge, `meb nodes` mostra il tipo di rete di ogni presa.
2. **La presa Wi-Fi non si abbina nemmeno.** Controlla nell'ordine: presa in modalità di abbinamento; rete a
   2,4 GHz; Echo e presa sulla stessa rete (non una rete ospiti); IPv6 non disattivato sul router; multicast non
   filtrato. Se il bridge riesce ad abbinarla e Alexa no, il problema è lato Alexa o nel percorso Echo-presa.
3. **La presa si abbina ma poi risulta «non risponde».** Di solito è la rete (mDNS che smette di passare, presa che
   cambia indirizzo, access point che filtrano il multicast) o il firmware della presa. Abbinala al bridge:
   `meb status` e `meb events` mostrano quando e quanto spesso il bridge la perde. Se il bridge la tiene e Alexa la
   perdeva, il bridge è la soluzione; se la perde anche il bridge, il problema è della presa o del Wi-Fi.
4. **Per isolare il lato Echo** aggiungi una presa virtuale (`virtualDevices` nella configurazione) e abbina il
   bridge ad Alexa. Se Alexa comanda la presa virtuale, il percorso Echo-bridge funziona e resta da guardare il
   percorso bridge-presa. Se non riesce nemmeno ad abbinare il bridge, il problema è tra Echo e rete.

## 1.4 Limiti e particolarità di Alexa che il bridge deve rispettare

Dalla documentazione di matter.js e dai progetti che espongono bridge ad Alexa.

| Vincolo | Come lo rispetta il bridge | Fonte |
| --- | --- | --- |
| Alexa trova i dispositivi Matter solo sulla porta UDP 5540: un solo nodo per host. | Il bridge è l'unico nodo sulla 5540; il controller usa la 5541. | [matter.js, problemi noti](https://github.com/matter-js/matter.js/blob/main/docs/KNOWN_ISSUES.md) |
| Deve esistere l'endpoint 1 (dispositivo principale o aggregatore). | L'aggregatore è creato per primo e prende l'endpoint 1. | [matter.js, ecosistemi](https://github.com/matter-js/matter.js/blob/main/docs/ECOSYSTEMS.md) |
| Alexa identifica un dispositivo dal suo UniqueID e lo nomina dal NodeLabel; identità o numeri di endpoint che cambiano lo fanno apparire come nuovo. | Identità, nome e numero di endpoint derivano dal registro e non cambiano mai, nemmeno ri-abbinando la presa. | Amazon, requisiti di connessione; documentazione del fork di Home Assistant Matter Hub |
| I bridge non certificati si abbinano dopo l'avviso «non certificato Matter». | Il bridge usa gli identificativi di test previsti dallo standard. | matter.js, ecosistemi |
| Un servizio in ascolto sulla porta TCP 80 dell'host del bridge fa fallire l'abbinamento (errore GS014). La causa non è nota; è un rimedio empirico confermato in due casi. | Il bridge non usa la porta 80; `meb diagnose` avvisa se è occupata. | [segnalazione](https://github.com/RiDDiX/home-assistant-matter-hub/issues/449) |
| Aggiungere o togliere dispositivi dopo l'abbinamento può far reimportare tutto ad Alexa, perdendo stanze e routine. | Una presa spenta resta nell'elenco come «non raggiungibile»; l'elenco cambia solo su richiesta. | segnalazioni sugli stessi progetti |
| Alcuni Echo datati lasciano cadere la sottoscrizione ogni 30 minuti circa e la riaprono; i problemi crescono oltre 10-20 dispositivi. | Il bridge accetta le nuove sottoscrizioni senza interventi; resta piccolo per natura. | [segnalazione](https://github.com/RiDDiX/home-assistant-matter-hub/issues/543) |
| Coppie rapide acceso-spento nei rapporti di stato disturbano alcuni Echo. | Lo stato cambia una sola volta, dopo la conferma della presa. | stessa documentazione |

Non ho trovato alcuna fonte su come Alexa tratti l'attributo Reachable di un dispositivo dietro un bridge: è una
delle cose da osservare con l'Echo reale.

## 1.5 Tecnologie valutate

| Opzione | Valutazione |
| --- | --- |
| **matter.js** (scelta) | Libreria TypeScript che implementa sia il controller sia il bridge, la stessa su cui si basano Home Assistant Matter Server, Matterbridge, ioBroker e openHAB. Versione 0.18.1 del 25 novembre 2026, licenza Apache-2.0. Permette un servizio unico e leggero. |
| **Home Assistant + Matter Server + Home Assistant Matter Hub** | È la strada già pronta più collaudata. Il progetto originale di t0bst4r è stato archiviato l'11 marzo 2026; il fork mantenuto è [RiDDiX/home-assistant-matter-hub](https://github.com/RiDDiX/home-assistant-matter-hub) (2.1.0 del 25 novembre 2026). Il vecchio python-matter-server è stato archiviato il 23 giugno 2026 e sostituito da un server basato su matter.js. Richiede di gestire un'intera installazione di Home Assistant. Resta un ottimo confronto: se il suo bridge si abbina all'Echo e le prese no, il difetto è lato prese. |
| **Matterbridge** | Gestore di plugin su matter.js, mantenuto. Nessun plugin ripropone i dispositivi di un controller Matter: il plugin dedicato è uno scheletro vuoto. |
| **SDK ufficiale (connectedhomeip, chip-tool)** | Riferimento dello standard, utile per analisi a basso livello. In C++, pesante da compilare e senza un bridge pronto all'uso per questo scopo. Non serve: matter.js copre entrambi i ruoli. |
| **MQTT** | Non è necessario: nel percorso presa-bridge-Alexa tutti parlano Matter. L'architettura permette di aggiungerlo come ulteriore sorgente (vedi architettura), ma non l'ho implementato per non allargare la superficie d'attacco senza un bisogno concreto. |
| **Skill Alexa, Home Assistant Cloud** | Passano dal cloud: escluse dal requisito di funzionamento locale. |
| **Emulazione Philips Hue** | Scartata. Dall'agosto 2025 i firmware Echo interrogano la porta 443 prima della 80 e la scoperta è diventata irregolare; Home Assistant ha chiuso la segnalazione come «non pianificata». Occupa inoltre la porta 80, che è meglio lasciare libera. |
| **Emulazione Belkin WeMo** (ripiego implementato) | Ancora segnalata funzionante a metà 2026 (anche con un Echo Show 8), locale, senza porta 80, e i dispositivi compaiono come prese. Non è confermata sull'Echo Show 5 di prima generazione. |

Non ho trovato uno strumento autonomo e mantenuto che faccia insieme da controller e da bridge Matter senza una
piattaforma domotica attorno: è lo spazio che questo progetto occupa.

## 1.6 Reverse engineering

Non è servito modificare né aggirare nulla. Il bridge parla Matter standard in entrambe le direzioni e non tocca
il firmware dell'Echo. Per indagare una presa che si comporta in modo anomalo:

- `meb nodes` mostra versione della specifica, firmware e tipo di rete che la presa dichiara;
- con `logging.matterLevel` a `debug` il bridge registra ogni scambio Matter (i contenuti cifrati dei messaggi
  restano esclusi dal log, perché possono contenere credenziali);
- Wireshark ha un dissettore Matter per analizzare mDNS e i messaggi non cifrati dell'abbinamento.
