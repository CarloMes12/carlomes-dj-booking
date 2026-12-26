# Carlo.Mes DJ Booking

Sito pubblico e dashboard privata per prenotare eventi DJ.

- `index.html`: prenotazioni in cinque passaggi.
- `dashboard.html`: calendario, blocco e sblocco date, ricerca eventi, contanti da incassare e incassi verificati.
- `logo.png`: carica il tuo logo nella radice del repository; in sua assenza appare il nome Carlo.Mes.
- `supabase/schema.sql`: schema database e funzioni transazionali.
- `supabase/functions/`: API pubblica e amministrativa, Stripe Checkout + webhook.

## Prezzi iniziali (modificabili dalla dashboard)
| Pacchetto | Prezzo fisso |
|---|---:|
| Solo Musica | €50 |
| Musica + Karaoke | €100 |
| Tutto Compreso | €150 |

Indirizzo inserito liberamente dal cliente (via, civico e comune). Nessuna geocodifica e nessun supplemento.

Una festa riserva tutta la giornata. Se termina dopo la mezzanotte, riserva anche il giorno successivo; se termina esattamente alle 00:00 no. L'ora non determina il prezzo. Le date sono gestite nel fuso Europe/Rome. Il database rende impossibile occupare contemporaneamente la stessa data per due eventi diversi o per un blocco manuale.

## Configurazione (prima di pubblicare)
1. Nel progetto Supabase indicato in `shared.js`, esegui il file `supabase/schema.sql` nell'SQL Editor, poi `supabase/settings_v2.sql` per prezzi dinamici e impostazioni, poi `supabase/settings_v5.sql` per disattivare definitivamente i supplementi. Se il progetto è già configurato, NON ripetere queste migrazioni. Il progetto deve essere dedicato a questo sito. Non eseguire su altri progetti.
2. In Authentication → Users crea un utente amministratore con e-mail e password. Disabilita la registrazione pubblica di nuovi utenti se non serve. Nell'SQL Editor, autorizza esclusivamente quell'utente sostituendo l'indirizzo di esempio:
   ```sql
   insert into public.dj_admins(user_id)
   select id from auth.users where email='admin@example.com'
   on conflict do nothing;
   ```
3. Pubblica le Edge Functions `dj-booking` e `dj-stripe-webhook` (cartella `supabase/functions`, con il file condiviso `_shared/db.ts`). Disattiva la verifica JWT a livello gateway per entrambe, come specificato in `supabase/config.toml`: la prima verifica internamente il JWT utente e la lista amministratori sulle operazioni private; la seconda verifica la firma Stripe sul corpo originale. I dati del database non sono accessibili anonimamente. Le funzioni usano soltanto le chiavi server iniettate da Supabase.
4. Gli indirizzi si inseriscono a mano. Non serve alcuna chiave di geolocalizzazione.
5. Stripe: il progetto accetta soltanto pagamenti reali. Il titolare adulto autorizzato dell'account Stripe deve configurare in Supabase Secrets:
   - `STRIPE_MODE` = `live`
   - `STRIPE_SECRET_KEY` = chiave live autorizzata, con permessi Checkout Sessions
   - `STRIPE_WEBHOOK_SECRET` = segreto del webhook live specifico di questo progetto

   Configura il webhook Stripe (eventi snapshot) all'indirizzo `https://cnpvpkzjpdwpfdppbjqf.supabase.co/functions/v1/dj-stripe-webhook` per:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`

   Nessuna vendita viene considerata incassata dal ritorno del browser. Il webhook verifica firma, modalità, booking ID, sessione, valuta e totale; usa l'oggetto Checkout corrente per aggiornare lo stato. Una sessione online aperta riserva la data fino a 36 minuti; se il pagamento è asincrono, la data resta riservata finché Stripe comunica l'esito. Se il webhook non è raggiungibile, le date restano bloccate per sicurezza. L'attivazione richiede un account live abilitato con il titolare/tutore responsabile e la verifica della configurazione.
6. In GitHub Settings → Pages, configura Deploy from a branch: `main`, cartella `/ (root)`. Indirizzi previsti:
   - Cliente: https://carlomes12.github.io/carlomes-dj-booking/
   - Dashboard: https://carlomes12.github.io/carlomes-dj-booking/dashboard.html
7. Crea in Shopify un URL redirect da `/prenota` all'indirizzo pubblico (se il percorso è libero).
8. Prima di aprire le prenotazioni al pubblico, completa informativa privacy, termini del servizio (inclusi annullamenti/rimborsi), protezione antispam (il codice include limiti di richiesta, ma serve anche una protezione bot adeguata a un calendario pubblico), verifica delle forme di pagamento. Le e-mail automatiche per le prenotazioni in contanti non sono ancora integrate; Stripe può inviare ricevute in base all'impostazione del proprio account. La dashboard non gestisce rimborsi: devono essere gestiti separatamente con verifica manuale.

### Sicurezza
Non caricare mai chiavi segrete o file .env su GitHub. La chiave nel browser è deliberatamente pubblicabile e non ha accesso alle tabelle. L'ID di prenotazione non autorizza la lettura; lo stato cliente richiede anche il token casuale conservato nella sessione del browser. Le statistiche escludono gli incassi di prova; non sono un rendiconto fiscale e non includono rimborsi esterni. Le sessioni in attesa sono visibili separatamente. La dashboard permette l'annullamento solo per prenotazioni in contanti non incassate e registra l'incasso manuale.


## DJ Manager V2
- Panoramica: prossime feste, incassi reali, contanti ancora da incassare, controlli servizi e ripartizione pacchetti.
- Prenotazioni: ricerca, date e stati, scheda completa con contatti, posizione, preferenze, importi e note interne; stato organizzazione separato dal pagamento.
- Calendario: data intera, blocchi manuali e apertura dettagli.
- Impostazioni: modifica prezzo e visibilità dei tre pacchetti, disponibilità nuove prenotazioni, messaggio cliente e metodi di pagamento. Le modifiche sono atomiche; gli importi delle prenotazioni esistenti restano congelati.
- Quando cambi i prezzi, un cliente con un riepilogo vecchio deve riconfermare il nuovo totale. Non viene addebitato un prezzo diverso da quello visualizzato.


## V4 — accesso persistente e layout dashboard
Il DJ Manager usa il client ufficiale Supabase JS 2.121.0 (file vendorizzato da npm, licenza MIT inclusa). La spunta "Resta connesso" conserva soltanto i token della sessione Supabase nella memoria locale del dispositivo, con una chiave dedicata a questo progetto; la password non viene conservata dal sito. Il client rinnova automaticamente il token e l'API verifica sempre il ruolo amministratore. Senza spunta la sessione resta in memoria fino alla chiusura della pagina. Il pulsante Disconnetti rimuove la sessione locale e cerca di revocarla su Supabase senza disconnettere gli altri dispositivi. Usare "Resta connesso" solo su dispositivi personali: le pagine dello stesso dominio GitHub Pages condividono l'origine e lo storage del browser. Un sottodominio dedicato è consigliato per isolare i token dagli altri progetti.
Le impostazioni hanno il salvataggio in fondo alla pagina senza sovrapposizioni.

## V5 — indirizzo libero e prezzo fisso
Un unico campo indirizzo, nessun servizio geografico, nessun supplemento per le nuove prenotazioni. Gli importi storici restano invariati. Contanti e Stripe restano visibili nel flusso cliente; il pagamento online si attiva solo con credenziali live e webhook configurati. Nessuna modalità di prova per nuove prenotazioni.


## V7 — calendario multi-selezione
Nasconde le barre di scorrimento preservando la navigazione. Seleziona date anche in più mesi e blocca o sblocca in una transazione unica; i blocchi da prenotazione non sono modificabili in gruppo. Applica la migrazione `supabase/settings_v7.sql` ai progetti esistenti. Il messaggio cliente è fisso.
