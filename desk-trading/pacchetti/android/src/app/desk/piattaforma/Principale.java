package app.desk.piattaforma;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.SharedPreferences;
import android.graphics.Typeface;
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
    private static final int FONDO = 0xff0b0f1a, TESTO = 0xffe6e9f2, TESTO2 = 0xff9aa3b8, VERDE = 0xff1fa99b, GIALLO = 0xfff5b942;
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
        c.addView(testo("08/18/28", 30, TESTO, true));
        c.addView(testo("SIMULAZIONE · la piattaforma del computer di casa, in diretta. Non dà ordini.", 14, GIALLO, false));
        c.addView(testo("1. Sul computer apri dal menu «Desk · anche sul telefono».\n"
                + "    Oppure, nel terminale: cd ~/v1/desk-trading && bun run piattaforma-telefono\n"
                + "2. Il computer ti dice l'indirizzo da scrivere, per esempio 192.168.1.20\n"
                + "3. Scrivilo qui sotto. Telefono e computer devono essere sulla stessa Wi-Fi.", 15, TESTO2, false));
        final EditText campo = new EditText(this);
        campo.setText(prima);
        campo.setHint("192.168.1.20");
        campo.setHintTextColor(0xff5b6478);
        campo.setTextColor(TESTO);
        campo.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        campo.setSingleLine(true);
        campo.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        campo.setImeOptions(EditorInfo.IME_ACTION_GO);
        c.addView(campo);
        if (problema != null) c.addView(testo(problema, 14, 0xfff0544a, false));
        Button vai = new Button(this);
        vai.setText("Collegati");
        vai.setTextColor(0xffffffff);
        vai.setBackgroundColor(VERDE);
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
        c.addView(testo("Non trovo la piattaforma", 24, TESTO, true));
        c.addView(testo("Indirizzo: " + indirizzo + "\n(" + perche + ")", 14, TESTO2, false));
        c.addView(testo("Controlla che:\n"
                + "• il computer sia acceso e la piattaforma aperta con «Desk · anche sul telefono» (oppure, nel terminale: bun run piattaforma-telefono);\n"
                + "• il telefono sia sulla stessa Wi-Fi del computer;\n"
                + "• l'indirizzo sia quello che il computer ti ha scritto.\n\n"
                + "Riprovo da solo ogni 10 secondi.", 15, TESTO2, false));
        Button ancora = new Button(this);
        ancora.setText("Riprova adesso");
        ancora.setTextColor(0xffffffff);
        ancora.setBackgroundColor(VERDE);
        ancora.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                orologio.removeCallbacks(riprova);
                if (pagina != null) pagina.loadUrl(base() + "/");
            }
        });
        Button cambia = new Button(this);
        cambia.setText("Cambia indirizzo");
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
