package app.desk.piattaforma;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.TypedValue;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.Locale;

/**
 * Desk sul telefono: la stessa piattaforma che gira sul computer di casa, con gli stessi dati in diretta.
 * SIMULAZIONE: non dà ordini. L'unico tasto che arriva ai desk è «Chiudi posizioni aperte» della pagina, che chiede al
 * desk acceso di chiuderle coi suoi controlli di sempre. L'app apre soltanto l'indirizzo del computer
 * scritto qui, e nessun altro sito.
 */
public class Principale extends Activity {
    static final int PORTA = 4180;
    /** gli stessi colori della pagina (src/telefono.html): fondo quasi nero, vetro scuro, ciano e verde acqua, giallo SIMULAZIONE */
    private static final int FONDO = 0xff05070b, SUPERFICIE = 0xff0b0f19, BORDO = 0x24ffffff, TESTO = 0xffe6edf7, TESTO2 = 0xff9aa7bb,
            TESTO3 = 0xff64748b, CIANO = 0xff00f0ff, VERDE = 0xff2dd4bf, GIALLO = 0xfffbbf24, ROSSO = 0xfffb7185;
    private static final long RIPROVA_MS = 10_000;

    private SharedPreferences preferenze;
    private WebView pagina;
    private String indirizzo = "";
    private boolean fallito;
    private boolean inErrore;
    /** true mentre si scrive l'indirizzo: la pagina non deve tornare davanti da sola */
    private boolean suIndirizzo;
    private final Handler orologio = new Handler(Looper.getMainLooper());
    private final Runnable riprova = new Runnable() {
        @Override
        public void run() {
            if (pagina != null && inErrore) pagina.loadUrl(base() + "/");
        }
    };

    @Override
    protected void onCreate(Bundle salvato) {
        super.onCreate(salvato);
        getWindow().setStatusBarColor(FONDO);
        getWindow().setNavigationBarColor(FONDO);
        preferenze = getSharedPreferences("desk", MODE_PRIVATE);
        String visto = preferenze.getString("indirizzo", "");
        if (visto.isEmpty()) mostraIndirizzo("", null);
        else apri(visto);
    }

    /** «192.168.1.20», «192.168.1.20:4180» o «http://192.168.1.20:4180/» diventano «192.168.1.20:4180»; altro no. */
    static String normalizza(String testo) {
        String s = testo.trim().toLowerCase(Locale.ROOT);
        if (s.startsWith("http://")) s = s.substring(7);
        else if (s.startsWith("https://")) s = s.substring(8);
        int barra = s.indexOf('/');
        if (barra >= 0) s = s.substring(0, barra);
        if (s.isEmpty() || !s.matches("[a-z0-9.\\-]+(:[0-9]{1,5})?")) return null;
        if (!s.contains(":")) s = s + ":" + PORTA;
        return s;
    }

    private String base() {
        return "http://" + indirizzo;
    }

    /** La pagina può muoversi solo dentro la piattaforma: qualunque altro indirizzo non si apre. */
    private boolean diCasa(String url) {
        Uri u = Uri.parse(url);
        int porta = u.getPort() == -1 ? 80 : u.getPort();
        return "http".equals(u.getScheme()) && u.getHost() != null && indirizzo.equals(u.getHost() + ":" + porta);
    }

    private void apri(String nuovo) {
        indirizzo = nuovo;
        inErrore = false;
        suIndirizzo = false;
        if (pagina == null) {
            pagina = new WebView(this);
            pagina.setBackgroundColor(FONDO);
            WebSettings w = pagina.getSettings();
            w.setJavaScriptEnabled(true);
            w.setDomStorageEnabled(true);
            w.setAllowFileAccess(false);
            w.setAllowContentAccess(false);
            w.setCacheMode(WebSettings.LOAD_NO_CACHE);
            pagina.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView v, String url) {
                    return !diCasa(url);
                }

                @Override
                public void onPageStarted(WebView v, String url, android.graphics.Bitmap icona) {
                    fallito = false;
                }

                @Override
                public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                    if (r.isForMainFrame() && !suIndirizzo) {
                        fallito = true;
                        mostraErrore(String.valueOf(e.getDescription()));
                    }
                }

                @Override
                public void onPageFinished(WebView v, String url) {
                    if (fallito || suIndirizzo) return;
                    inErrore = false;
                    orologio.removeCallbacks(riprova);
                    if (pagina.getParent() == null) setContentView(pagina);
                }
            });
        }
        if (pagina.getParent() == null) setContentView(pagina);
        pagina.loadUrl(base() + "/");
    }

    private TextView testo(String s, float dimensione, int colore, boolean grassetto) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, dimensione);
        t.setTextColor(colore);
        t.setLineSpacing(0, 1.2f);
        if (grassetto) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, 0, 0, dp(14));
        return t;
    }

    private int dp(int x) {
        return Math.round(x * getResources().getDisplayMetrics().density);
    }

    /** un rettangolo arrotondato: il «vetro» delle carte e dei tasti della pagina */
    private GradientDrawable forma(int fondo, int bordo, int raggio) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(fondo);
        if (bordo != 0) g.setStroke(dp(1), bordo);
        g.setCornerRadius(dp(raggio));
        return g;
    }

    /** il tasto principale: pieno, dal ciano al verde acqua, come il tasto acceso della barra della pagina */
    private Button tastoPieno(String scritta) {
        Button b = new Button(this);
        b.setText(scritta);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(FONDO);
        GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, new int[] {CIANO, VERDE});
        g.setCornerRadius(dp(14));
        b.setBackground(g);
        b.setMinHeight(dp(52));
        return b;
    }

    /** il tasto secondario: vetro scuro con il bordo sottile */
    private Button tastoVetro(String scritta) {
        Button b = new Button(this);
        b.setText(scritta);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTextColor(TESTO);
        b.setBackground(forma(SUPERFICIE, 0x3dffffff, 14));
        b.setMinHeight(dp(52));
        return b;
    }

    /** la pastiglia gialla «● SIMULAZIONE», come in alto nella pagina */
    private TextView pastiglia() {
        TextView t = new TextView(this);
        t.setText("●  SIMULAZIONE");
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLetterSpacing(0.16f);
        t.setTextColor(GIALLO);
        t.setPadding(dp(14), dp(6), dp(14), dp(6));
        t.setBackground(forma(0x1ffbbf24, 0x8cfbbf24, 999));
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        p.bottomMargin = dp(18);
        t.setLayoutParams(p);
        return t;
    }

    /** una carta di vetro, con dentro i testi */
    private LinearLayout carta() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setPadding(dp(18), dp(18), dp(18), dp(6));
        c.setBackground(forma(SUPERFICIE, BORDO, 18));
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        p.bottomMargin = dp(16);
        c.setLayoutParams(p);
        return c;
    }

    private LinearLayout colonna() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setPadding(dp(24), dp(40), dp(24), dp(24));
        c.setBackgroundColor(FONDO);
        return c;
    }

    private void mostra(LinearLayout c) {
        ScrollView s = new ScrollView(this);
        s.setBackgroundColor(FONDO);
        s.setFillViewport(true);
        s.addView(c);
        setContentView(s);
    }

    private void mostraIndirizzo(String prima, String problema) {
        inErrore = false;
        suIndirizzo = true;
        orologio.removeCallbacks(riprova);
        if (pagina != null) pagina.stopLoading();
        LinearLayout c = colonna();
        c.addView(testo("08/18/28", 32, TESTO, true));
        c.addView(pastiglia());
        c.addView(testo("La piattaforma del computer di casa, in diretta. Non dà ordini.", 15, TESTO2, false));
        LinearLayout passi = carta();
        passi.addView(testo("COME COLLEGARSI", 12, TESTO3, true));
        passi.addView(testo("1. Sul computer apri dal menu «Desk · anche sul telefono».\n"
                + "    Oppure, nel terminale: cd ~/v1/desk-trading && bun run piattaforma-telefono\n"
                + "2. Il computer ti dice l'indirizzo da scrivere, per esempio 192.168.1.20\n"
                + "3. Scrivilo qui sotto. Telefono e computer devono essere sulla stessa Wi-Fi.", 15, TESTO2, false));
        c.addView(passi);
        final EditText campo = new EditText(this);
        campo.setText(prima);
        campo.setHint("192.168.1.20");
        campo.setHintTextColor(TESTO3);
        campo.setTextColor(TESTO);
        campo.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        campo.setTypeface(Typeface.MONOSPACE);
        campo.setPadding(dp(16), dp(14), dp(16), dp(14));
        campo.setBackground(forma(SUPERFICIE, 0x8000f0ff, 14));
        campo.setSingleLine(true);
        campo.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        campo.setImeOptions(EditorInfo.IME_ACTION_GO);
        c.addView(campo);
        if (problema != null) {
            TextView t = testo(problema, 14, ROSSO, false);
            t.setPadding(0, dp(10), 0, 0);
            c.addView(t);
        }
        Button vai = tastoPieno("Collegati");
        final Runnable collega = new Runnable() {
            @Override
            public void run() {
                String n = normalizza(campo.getText().toString());
                if (n == null) {
                    mostraIndirizzo(campo.getText().toString(), "Scrivi solo l'indirizzo del computer, per esempio 192.168.1.20");
                    return;
                }
                preferenze.edit().putString("indirizzo", n).apply();
                apri(n);
            }
        };
        vai.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                collega.run();
            }
        });
        campo.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override
            public boolean onEditorAction(TextView v, int azione, KeyEvent e) {
                collega.run();
                return true;
            }
        });
        LinearLayout.LayoutParams spazio = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        spazio.topMargin = dp(16);
        c.addView(vai, spazio);
        mostra(c);
    }

    private void mostraErrore(String perche) {
        boolean giaQui = inErrore;
        inErrore = true;
        orologio.removeCallbacks(riprova);
        orologio.postDelayed(riprova, RIPROVA_MS);
        if (giaQui) return;
        LinearLayout c = colonna();
        c.addView(testo("08/18/28", 18, TESTO3, true));
        c.addView(testo("Non trovo la piattaforma", 26, TESTO, true));
        c.addView(pastiglia());
        LinearLayout dove = carta();
        dove.addView(testo("INDIRIZZO", 12, TESTO3, true));
        TextView scritto = testo(indirizzo, 18, CIANO, false);
        scritto.setTypeface(Typeface.MONOSPACE);
        dove.addView(scritto);
        dove.addView(testo("(" + perche + ")", 13, ROSSO, false));
        c.addView(dove);
        LinearLayout controlla = carta();
        controlla.addView(testo("CONTROLLA CHE", 12, TESTO3, true));
        controlla.addView(testo("• il computer sia acceso e la piattaforma aperta con «Desk · anche sul telefono» (oppure, nel terminale: bun run piattaforma-telefono);\n"
                + "• il telefono sia sulla stessa Wi-Fi del computer;\n"
                + "• l'indirizzo sia quello che il computer ti ha scritto.", 15, TESTO2, false));
        c.addView(controlla);
        c.addView(testo("Riprovo da solo ogni 10 secondi.", 14, TESTO3, false));
        Button ancora = tastoPieno("Riprova adesso");
        ancora.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                orologio.removeCallbacks(riprova);
                if (pagina != null) pagina.loadUrl(base() + "/");
            }
        });
        Button cambia = tastoVetro("Cambia indirizzo");
        cambia.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                mostraIndirizzo(indirizzo.endsWith(":" + PORTA) ? indirizzo.substring(0, indirizzo.length() - (":" + PORTA).length()) : indirizzo, null);
            }
        });
        LinearLayout.LayoutParams spazio = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        spazio.topMargin = dp(12);
        c.addView(ancora, spazio);
        c.addView(cambia, new LinearLayout.LayoutParams(spazio));
        mostra(c);
    }

    @Override
    public void onBackPressed() {
        if (pagina == null || pagina.getParent() == null || inErrore) {
            super.onBackPressed();
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("08/18/28")
                .setItems(new String[] {"Cambia indirizzo del computer", "Esci"}, new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int quale) {
                        if (quale == 0) {
                            String senzaPorta = indirizzo.endsWith(":" + PORTA) ? indirizzo.substring(0, indirizzo.length() - (":" + PORTA).length()) : indirizzo;
                            mostraIndirizzo(senzaPorta, null);
                        } else finish();
                    }
                })
                .setNegativeButton("Annulla", null)
                .show();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (pagina != null) {
            pagina.onPause();
            pagina.pauseTimers();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pagina != null) {
            pagina.onResume();
            pagina.resumeTimers();
        }
    }

    @Override
    protected void onDestroy() {
        orologio.removeCallbacks(riprova);
        if (pagina != null) pagina.destroy();
        super.onDestroy();
    }
}
