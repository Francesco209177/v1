/*
 * MONTY HALL - simulazione del gioco con N porte e k porte aperte
 *
 * Compilare:  gcc monty.c -o monty
 * Eseguire:   ./monty        (su Windows: monty.exe)
 *
 * Le porte sono numerate da 0 a N-1 dentro il programma,
 * ma sullo schermo sono mostrate da 1 a N.
 */

#include <stdio.h>
#include <stdlib.h>
#include <time.h>

#define MAX_PORTE 100
#define ANNULLATA -1   /* il conduttore a caso ha scoperto l'auto */

/* Numero intero a caso tra 0 e n-1 */
int casuale(int n)
{
    return rand() % n;
}

/* ---------- LE REGOLE DEL GIOCO ---------- */

/*
 * Il conduttore apre k porte. Non apre mai quella del giocatore.
 * Se sa = 1 evita anche la porta con l'auto.
 * Se sa = 0 apre a caso, quindi puo' scoprire l'auto.
 * Alla fine aperta[i] vale 1 se la porta i e' stata aperta, 0 altrimenti.
 */
void apri_porte(int aperta[], int N, int k, int porta_auto, int scelta, int sa)
{
    int i, p, quante = 0;

    for (i = 0; i < N; i++)
        aperta[i] = 0;

    while (quante < k) {
        p = casuale(N);
        if (p == scelta)             continue;  /* e' la porta del giocatore */
        if (aperta[p])               continue;  /* e' gia' aperta */
        if (sa && p == porta_auto)   continue;  /* sa che li' c'e' l'auto */
        aperta[p] = 1;
        quante++;
    }
}

/* Il giocatore cambia: prende a caso un'altra porta ancora chiusa */
int cambia_porta(int aperta[], int N, int scelta)
{
    int p;

    do {
        p = casuale(N);
    } while (p == scelta || aperta[p]);

    return p;
}

/* Gioca una partita da solo. Restituisce 1 = vinta, 0 = persa, ANNULLATA */
int partita(int N, int k, int sa, int cambia)
{
    int aperta[MAX_PORTE];
    int porta_auto = casuale(N);
    int scelta = casuale(N);

    apri_porte(aperta, N, k, porta_auto, scelta, sa);

    if (aperta[porta_auto])
        return ANNULLATA;

    if (cambia)
        scelta = cambia_porta(aperta, N, scelta);

    return scelta == porta_auto;
}

/* ---------- SIMULAZIONE E TEORIA ---------- */

/* Ripete la partita e restituisce la frequenza di vittorie (tra 0 e 1).
   Le partite annullate non si contano: in *valide mette quante ne restano. */
double frequenza(int N, int k, int sa, int cambia, long partite, long *valide)
{
    long i, vinte = 0;
    int esito;

    *valide = 0;
    for (i = 0; i < partite; i++) {
        esito = partita(N, k, sa, cambia);
        if (esito != ANNULLATA) {
            (*valide)++;
            vinte += esito;
        }
    }

    if (*valide == 0)
        return 0;
    return (double)vinte / *valide;
}

/* Probabilita' calcolata di vincere restando */
double teoria_resta(int N, int k, int sa)
{
    if (sa)
        return 1.0 / N;
    return 1.0 / (N - k);
}

/* Probabilita' calcolata di vincere cambiando */
double teoria_cambia(int N, int k, int sa)
{
    if (sa)
        return (double)(N - 1) / N / (N - k - 1);
    return 1.0 / (N - k);
}

/* Stampa una riga: frequenze ottenute accanto alle probabilita' calcolate */
void riga_confronto(int N, int k, int sa, long partite)
{
    long valide_r, valide_c;
    double fr = frequenza(N, k, sa, 0, partite, &valide_r);
    double fc = frequenza(N, k, sa, 1, partite, &valide_c);

    printf("%4d %4d  %-7s | %7.2f%% %9.2f%% | %7.2f%% %9.2f%% | %ld\n",
           N, k, sa ? "sa" : "a caso",
           100 * fr, 100 * teoria_resta(N, k, sa),
           100 * fc, 100 * teoria_cambia(N, k, sa),
           valide_r + valide_c);
}

void intestazione(void)
{
    printf("\n                   |       RESTA        |       CAMBIA       |\n");
    printf("   N    k  condut. | simulato calcolato | simulato calcolato |");
    printf(" partite valide\n");
    printf("-------------------+--------------------+--------------------+");
    printf("---------------\n");
}

/* ---------- INPUT DA TASTIERA ---------- */

/* Chiede un numero finche' non e' compreso tra min e max */
int leggi_intero(const char *domanda, int min, int max)
{
    int n, letti, c;

    while (1) {
        printf("%s (%d-%d): ", domanda, min, max);
        fflush(stdout);
        letti = scanf("%d", &n);
        if (letti == EOF) {
            printf("\n");
            exit(0);
        }
        /* butta via il resto della riga, cosi' le lettere non bloccano scanf */
        while ((c = getchar()) != '\n' && c != EOF)
            ;
        if (letti == 1 && n >= min && n <= max)
            return n;
        printf("Valore non valido, riprova.\n");
    }
}

/* Chiede N, k e il tipo di conduttore */
void leggi_regole(int *N, int *k, int *sa)
{
    *N = leggi_intero("Quante porte in tutto", 3, MAX_PORTE);
    /* devono restare chiuse la tua porta e almeno un'altra */
    *k = leggi_intero("Quante ne apre il conduttore", 1, *N - 2);
    *sa = leggi_intero("Il conduttore sa dov'e' l'auto? 1 = si', 0 = no", 0, 1);
}

/* ---------- LE VOCI DEL MENU ---------- */

/* Disegna le porte: numero = chiusa, -- = aperta (capra), * = la tua */
void disegna(int aperta[], int N, int scelta)
{
    int i;

    for (i = 0; i < N; i++) {
        if (aperta[i])
            printf("[ -- ]");
        else
            printf("[%3d%c]", i + 1, i == scelta ? '*' : ' ');
        if ((i + 1) % 10 == 0 || i == N - 1)
            printf("\n");
    }
}

void modalita_interattiva(void)
{
    int aperta[MAX_PORTE] = {0};
    int N, k, sa, porta_auto, scelta, finale, ancora;
    int i, cambiato;
    /* [0] = resta, [1] = cambia */
    int giocate[2] = {0, 0}, vinte[2] = {0, 0};

    leggi_regole(&N, &k, &sa);

    do {
        porta_auto = casuale(N);
        for (i = 0; i < N; i++)
            aperta[i] = 0;

        printf("\n");
        disegna(aperta, N, -1);
        scelta = leggi_intero("Scegli una porta", 1, N) - 1;

        apri_porte(aperta, N, k, porta_auto, scelta, sa);

        if (aperta[porta_auto]) {
            printf("\nIl conduttore ha aperto la porta %d: c'era l'auto!\n",
                   porta_auto + 1);
            printf("Partita annullata.\n");
        } else {
            printf("\nPorte aperte dal conduttore: %d. Solo capre.\n", k);
            disegna(aperta, N, scelta);
            printf("La tua porta e' la %d. Scrivi %d per restare,\n",
                   scelta + 1, scelta + 1);
            printf("oppure il numero di un'altra porta chiusa per cambiare.\n");
            finale = leggi_intero("Porta finale", 1, N) - 1;
            while (aperta[finale]) {
                printf("Quella porta e' gia' aperta.\n");
                finale = leggi_intero("Porta finale", 1, N) - 1;
            }

            cambiato = (finale != scelta);
            giocate[cambiato]++;
            if (finale == porta_auto) {
                vinte[cambiato]++;
                printf("\nHAI VINTO L'AUTO!\n");
            } else {
                printf("\nCapra... l'auto era dietro la porta %d.\n",
                       porta_auto + 1);
            }
        }

        printf("Restando:  %d vinte su %d\n", vinte[0], giocate[0]);
        printf("Cambiando: %d vinte su %d\n", vinte[1], giocate[1]);
        ancora = leggi_intero("Un'altra partita? 1 = si', 0 = no", 0, 1);
    } while (ancora);
}

void modalita_automatica(void)
{
    int N, k, sa, partite;

    leggi_regole(&N, &k, &sa);
    partite = leggi_intero("Quante partite per ogni strategia", 1, 1000000);
    intestazione();
    riga_confronto(N, k, sa, partite);
}

void tabella_confronto(void)
{
    long partite = 100000;

    printf("\n%ld partite per ogni strategia, attendi...\n", partite);
    intestazione();
    riga_confronto(3, 1, 1, partite);
    riga_confronto(10, 3, 1, partite);
    riga_confronto(100, 1, 1, partite);
    riga_confronto(100, 98, 1, partite);
    riga_confronto(3, 1, 0, partite);
}

int main(void)
{
    int voce;

    srand((unsigned)time(NULL));   /* numeri diversi a ogni avvio */

    do {
        printf("\n=== MONTY HALL ===\n");
        printf("1) Gioca tu\n");
        printf("2) Simulazione automatica\n");
        printf("3) Tabella di confronto (N = 3, 10, 100)\n");
        printf("0) Esci\n");
        voce = leggi_intero("Scelta", 0, 3);

        if (voce == 1) modalita_interattiva();
        if (voce == 2) modalita_automatica();
        if (voce == 3) tabella_confronto();
    } while (voce != 0);

    return 0;
}
