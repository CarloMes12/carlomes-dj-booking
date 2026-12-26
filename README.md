# Carlo.Mes DJ Booking

Sito pubblico e dashboard privata per prenotare eventi DJ.

- `index.html`: prenotazioni in cinque passaggi.
- `dashboard.html`: calendario, blocco e sblocco date, ricerca eventi, contanti da incassare e incassi verificati.
- `logo.png`: carica il tuo logo nella radice del repository; in sua assenza appare il nome Carlo.Mes.
- `supabase/schema.sql`: schema database e funzioni transazionali.
- `supabase/functions/`: API pubblica e amministrativa, integrazione Google Places e Stripe Checkout + webhook.

## Prezzi iniziali (modificabili dalla dashboard)
| Pacchetto | Provincia di Bergamo | Fuori provincia |
|---|---:|---:|
| Solo Musica | €50 | €70 |
| Musica + Karaoke | €100 | €120 |
| Tutto Compreso | €150 | €170 |

Una festa riserva tutta la giornata. Se termina dopo la mezzanotte, riserva anche il giorno successivo; se termina esattamente alle 00:00 no. L'ora non determina il prezzo. Le date sono gestite nel fuso Europe/Rome. Il database rende impossibile occupare contemporaneamente la stessa data per due eventi diversi o per un blocco manuale.

## Configurazione (prima di pubblicare)
1. Nel progetto Supabase indicato in `shared.js`, esegui il file `supabase/schema.sql` nell'SQL Editor, poi `supabase/settings_v2.sql` per prezzi dinamici e impostazioni. Se il progetto è già configurato, NON ripetere queste migrazioni. Il progetto deve essere dedicato a questo sito. Non eseguire su altri progetti.
2. In Authentication → Users crea un utente amministratore con e-mail e password. Disabilita la registrazione pubblica di nuovi utenti se non serve. Nell'SQL Editor, autorizza esclusivamente quell'utente sostituendo l'indirizzo di esempio:
   ```sql
   insert into public.dj_admins(user_id)
   select id from auth.users where email='admin@example.com'
   on conflict do nothing;
   ```
3. Pubblica le Edge Functions `dj-booking` e `dj-stripe-webhook` (cartella `supabase/functions`, con il file condiviso `_shared/db.ts`). Disattiva la verifica JWT a livello gateway per entrambe, come specificato in `supabase/config.toml`: la prima verifica internamente il JWT utente e la lista amministratori sulle operazioni private; la seconda verifica la firma Stripe sul corpo originale. I dati del database non sono accessibili anonimamente. Le funzioni usano soltanto le chiavi server iniettate da Supabase.
4. Abilita Google Maps Platform **Places API (New)** e crea una chiave server limitata a questa API con quote adeguate. Può comportare costi: controlla il listino e i limiti prima di usarla. Salva la chiave soltanto in Supabase → Edge Functions → Secrets come `GOOGLE_MAPS_API_KEY`. Non usare Nominatim pubblico come autocomplete. Il sito rifiuta indirizzi non verificabili; il server verifica nuovamente la provincia e il totale. Prima della pubblicazione, verifica attribuzioni e condizioni di utilizzo Google Maps applicabili alla tua area.
5. Stripe: crea una sandbox di prova, con una chiave segreta a permessi minimi (Checkout Sessions e lettura necessaria alla verifica). Imposta in Supabase Secrets:
   - `STRIPE_MODE` = `test`
   - `STRIPE_SECRET_KEY` = chiave **test** con i permessi necessari
   - `STRIPE_WEBHOOK_SECRET` = segreto del webhook della stessa sandbox

   Configura il webhook Stripe (eventi snapshot) all'indirizzo `https://cnpvpkzjpdwpfdppbjqf.supabase.co/functions/v1/dj-stripe-webhook` per:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`

   Nessuna vendita viene considerata incassata dal ritorno del browser. Il webhook verifica firma, modalità, booking ID, sessione, valuta e totale; usa l'oggetto Checkout corrente per aggiornare lo stato. Il pagamento di prova rimane distinto dall'incasso reale. Una sessione online aperta riserva la data fino a 36 minuti; se il pagamento è asincrono, la data resta riservata finché Stripe comunica l'esito. Se il webhook non è raggiungibile, le date restano bloccate per sicurezza. Non passare alla modalità live prima dei test end-to-end con sandbox e di avere un account abilitato con il titolare/tutore responsabile.
6. In GitHub Settings → Pages, configura Deploy from a branch: `main`, cartella `/ (root)`. Indirizzi previsti:
   - Cliente: https://carlomes12.github.io/carlomes-dj-booking/
   - Dashboard: https://carlomes12.github.io/carlomes-dj-booking/dashboard.html
7. Crea in Shopify un URL redirect da `/prenota` all'indirizzo pubblico (se il percorso è libero).
8. Prima di aprire le prenotazioni al pubblico, completa informativa privacy, termini del servizio (inclusi annullamenti/rimborsi), protezione antispam (il codice include limiti di richiesta, ma serve anche una protezione bot adeguata a un calendario pubblico), configurazione degli indirizzi e test di entrambe le forme di pagamento. Le e-mail automatiche per le prenotazioni in contanti non sono ancora integrate; Stripe può inviare ricevute in base all'impostazione del proprio account. La dashboard non gestisce rimborsi: devono essere gestiti separatamente con verifica manuale.

### Sicurezza
Non caricare mai chiavi segrete o file .env su GitHub. La chiave nel browser è deliberatamente pubblicabile e non ha accesso alle tabelle. L'ID di prenotazione non autorizza la lettura; lo stato cliente richiede anche il token casuale conservato nella sessione del browser. Le statistiche escludono gli incassi di prova; non sono un rendiconto fiscale e non includono rimborsi esterni. Le sessioni in attesa sono visibili separatamente. La dashboard permette l'annullamento solo per prenotazioni in contanti non incassate e registra l'incasso manuale.


## DJ Manager V2
- Panoramica: prossime feste, incassi reali, contanti ancora da incassare, controlli servizi e ripartizione pacchetti.
- Prenotazioni: ricerca, date e stati, scheda completa con contatti, posizione, preferenze, importi e note interne; stato organizzazione separato dal pagamento.
- Calendario: data intera, blocchi manuali e apertura dettagli.
- Impostazioni: modifica prezzo e visibilità dei tre pacchetti, supplemento fuori Bergamo attivo/disattivo, relativo importo, disponibilità nuove prenotazioni, messaggio cliente e metodi di pagamento. Le modifiche sono atomiche; gli importi delle prenotazioni esistenti restano congelati.
- Quando cambi i prezzi, un cliente con un riepilogo vecchio deve riconfermare il nuovo totale. Non viene addebitato un prezzo diverso da quello visualizzato.


## V3 — indirizzi e interfaccia
L'inserimento manuale di via/civico con ricerca del comune funziona anche senza una chiave Google. I 7.894 comuni sono ricavati dal [file ISTAT del 21 febbraio 2026](https://www.istat.it/classificazione/codici-dei-comuni-delle-province-e-delle-regioni/). Il server controlla il codice del comune, non una provincia impostata dal browser, e ricalcola il supplemento. La via dichiarata non è geocodificata: la dashboard la distingue dagli indirizzi Google. Se viene configurata la chiave Google Places, è disponibile anche l'autocompletamento della via e rimane sempre possibile l'inserimento manuale.


## V4 — accesso persistente e layout dashboard
Il DJ Manager usa il client ufficiale Supabase JS 2.121.0 (file vendorizzato da npm, licenza MIT inclusa). La spunta "Resta connesso" conserva soltanto i token della sessione Supabase nella memoria locale del dispositivo, con una chiave dedicata a questo progetto; la password non viene conservata dal sito. Il client rinnova automaticamente il token e l'API verifica sempre il ruolo amministratore. Senza spunta la sessione resta in memoria fino alla chiusura della pagina. Il pulsante Disconnetti rimuove la sessione locale e cerca di revocarla su Supabase senza disconnettere gli altri dispositivi. Usare "Resta connesso" solo su dispositivi personali: le pagine dello stesso dominio GitHub Pages condividono l'origine e lo storage del browser. Un sottodominio dedicato è consigliato per isolare i token dagli altri progetti.
Le impostazioni hanno il salvataggio in fondo alla pagina senza sovrapposizioni e la sezione Collegamenti esterni distingue il percorso via/comune manuale (già attivo) dalle integrazioni Google Places e Stripe che richiedono chiavi server.
