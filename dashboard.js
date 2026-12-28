"use strict";
let accessToken="",bookings=[],days={},settings=null,month=monthOf(),selected="",working=false,view="overview",selectedBooking="",settingsDirty=false;
let bulkMode="block",bulkReason="";const bulkDates=new Set();const MAX_BULK_DAYS=730;
const adminError=$("#admin-error"),adminSuccess=$("#admin-success");
const AUTH_KEY="carlomes-dj-booking-cnpvpkzjpdwpfdppbjqf-admin-v1";
const ephemeral=new Map();
let rememberSession=true,sessionUnavailable=false,sessionGeneration=0;
function readStorage(k){try{return localStorage.getItem(k)}catch{return null}}
function writeStorage(k,v){try{localStorage.setItem(k,v);return true}catch{return false}}
function removeStorage(k){try{localStorage.removeItem(k)}catch{}}
const authStorage={
 getItem(k){return ephemeral.get(k)??readStorage(k)},
 setItem(k,v){if(rememberSession){if(writeStorage(k,v)){ephemeral.delete(k);return}sessionUnavailable=true}ephemeral.set(k,v);if(!rememberSession)removeStorage(k)},
 removeItem(k){ephemeral.delete(k);removeStorage(k)}
};
const authClient = window.supabase.createClient(CONFIG.url,CONFIG.key,{auth:{storageKey:AUTH_KEY,storage:authStorage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
function clearPrivateView(){
 dismissAppDialog();closeBookingEditor();clearToast();bulkDates.clear();bulkReason="";bulkMode="block";selected="";month=monthOf();
 accessToken="";bookings=[];days={};settings=null;settingsDirty=false;selectedBooking="";working=false;
 $("#manager").hidden=true;$("#logout").hidden=true;$("#session-loading").hidden=true;$("#login").hidden=false;
 for(const id of ["#bookings","#booking-detail","#day-detail","#bulk-panel","#settings-form","#upcoming","#metrics","#services","#package-chart","#admin-calendar","#week-reminders","#monthly-stats","#email-console","#reviews-console"])$(id)?.replaceChildren();
 $("#total-count").textContent="0";$("#search").value="";$("#resume-session").hidden=true;
}
function showManager(){ $("#session-loading").hidden=true;$("#login").hidden=true;$("#manager").hidden=false;$("#logout").hidden=false;$("#resume-session").hidden=true;switchView("overview",true) }
async function openSession(){
 const generation=++sessionGeneration;$("#session-loading").hidden=false;$("#login").hidden=true;$("#manager").hidden=true;showError(adminError,"");
 try{
  const {data,error}=await authClient.auth.getSession();if(generation!==sessionGeneration)return;
  if(error)throw error;
  if(!data.session){clearPrivateView();return;}
  accessToken=data.session.access_token;await refresh(true,generation);if(generation!==sessionGeneration)return;showManager();
  if(sessionUnavailable)fail("Il browser non permette di salvare la sessione: l’accesso durerà fino alla chiusura della pagina.");
 }catch(e){if(generation!==sessionGeneration)return;clearPrivateView();if(e.status===401||e.status===403){await authClient.auth.signOut({scope:"local"}).catch(()=>{});fail("Accesso scaduto o non autorizzato. Accedi nuovamente.");}else{fail(e.message||"Impossibile collegarsi. Riprova.");$("#resume-session").hidden=false;}}
}
authClient.auth.onAuthStateChange((event,session)=>{
 if(event==="SIGNED_OUT"){sessionGeneration++;clearPrivateView();}
 else if(session){accessToken=session.access_token;}
});
window.addEventListener("storage",e=>{if(e.key===AUTH_KEY&&e.newValue===null&&rememberSession){sessionGeneration++;clearPrivateView()}});

function fail(e){showError(adminSuccess,"");showError(adminError,"");notifyToast(e?.message||String(e),"error")}
function success(m){showError(adminError,"");showError(adminSuccess,"");notifyToast(m,"success")}
async function admin(action,payload={}){
 const generation=sessionGeneration;const {data,error}=await authClient.auth.getSession();
 if(generation!==sessionGeneration)throw new Error("Sessione terminata.");
 if(error||!data.session){sessionGeneration++;clearPrivateView();throw new Error("Sessione scaduta. Accedi nuovamente.");}
 accessToken=data.session.access_token;
 try{const result=await api("admin_"+action,payload,accessToken);if(generation!==sessionGeneration)throw new Error("Sessione terminata.");return result;}
 catch(e){if(e.status===401||e.status===403){
   // If the server refuses an already refreshed token, never show private data.
   if(!$("#manager").hidden){sessionGeneration++;clearPrivateView();await authClient.auth.signOut({scope:"local"}).catch(()=>{});}
 }throw e;}
}
const VIEWS={overview:["Regia eventi","Organizza le tue feste, controlla prenotazioni e incassi."],bookings:["Prenotazioni","Tutti i clienti e ogni dettaglio dei tuoi eventi."],calendar:["Calendario","Organizza la tua disponibilità, anche per più mesi."],emails:["E-mail automatiche","Controlla le conferme, i promemoria e lo stato degli invii."],reviews:["Recensioni","Ascolta le opinioni dei tuoi clienti e controlla le valutazioni."],settings:["Impostazioni","Personalizza pacchetti, prezzi e pagamenti."]};
async function switchView(name,force=false){if(!VIEWS[name])return false;if(!force&&view==="settings"&&settingsDirty&&name!==view){const generation=sessionGeneration;if(!await askConfirm({title:"Modifiche non salvate",message:"Se cambi sezione, le modifiche alle impostazioni andranno perse.",label:"Esci senza salvare",cancelLabel:"Resta qui",tone:"danger"})||generation!==sessionGeneration)return false;}view=name;if(name!=="settings")settingsDirty=false;document.querySelectorAll(".manager-view").forEach(s=>s.hidden=s.id!=="view-"+name);document.querySelectorAll("[data-view]").forEach(b=>{b.classList.toggle("active",b.dataset.view===name);b.setAttribute("aria-current",b.dataset.view===name?"page":"false")});$("#view-title").textContent=VIEWS[name][0];$("#view-description").textContent=VIEWS[name][1];if(name==="overview")renderOverview();if(name==="bookings"){renderBookings();renderDetails()}if(name==="calendar")renderCalendar();if(name==="emails")renderEmails();if(name==="reviews")renderReviews(0);if(name==="settings"&&!settingsDirty)renderSettings();enhanceSelects();if(!force)window.scrollTo({top:0,behavior:"instant"});return true}
document.querySelector(".manager-nav").onclick=e=>{const b=e.target.closest("[data-view]");if(b)switchView(b.dataset.view)};
$("#login-form").addEventListener("submit",async e=>{
 e.preventDefault();clearToast();const issue=formIssue(e.target);if(issue)return fail(issue);showError(adminError,"");const btn=e.target.querySelector('button[type="submit"]');btn.disabled=true;btn.textContent="Accesso…";
 try{
  const f=new FormData(e.target);rememberSession=f.has("remember");sessionUnavailable=false;
  const {data,error}=await authClient.auth.signInWithPassword({email:String(f.get("email")).trim(),password:String(f.get("password"))});
  if(error||!data.session)throw new Error("Accesso non riuscito. Verifica e-mail e password.");
  // Password stays in the input only until the sign-in request completes.
  e.target.elements.password.value="";await openSession();
 }catch(err){fail(err)}finally{e.target.elements.password.value="";btn.disabled=false;btn.textContent="Accedi alla regia →"}
});
$("#resume-session").onclick=openSession;
$("#logout").onclick=async()=>{
 const generation=sessionGeneration;if(settingsDirty&&!await askConfirm({title:"Disconnetterti?",message:"Le modifiche non salvate andranno perse.",label:"Disconnetti",cancelLabel:"Resta qui",tone:"danger"}))return;if(generation!==sessionGeneration)return;sessionGeneration++;clearPrivateView();showError(adminError,"");showError(adminSuccess,"");
 try{const {error}=await authClient.auth.signOut({scope:"local"});if(error)throw error;}catch{authStorage.removeItem(AUTH_KEY);fail("Sei disconnesso da questo browser. Non è stato possibile confermare la revoca della sessione sul server.");}
};
async function refresh(first=false,generation=sessionGeneration){if(!first)showError(adminError,"");const data=await admin("list");if(generation!==sessionGeneration)throw new Error("Sessione terminata.");bookings=data.bookings;days=Object.fromEntries(data.days.map(d=>[d.day,d]));settings=data.settings;$("#total-count").textContent=bookings.length;$("#sync-label").textContent="Aggiornato alle "+new Intl.DateTimeFormat("it-IT",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Rome"}).format(new Date());if(!first)switchView(view,true);return data}
$("#refresh").onclick=async()=>{const generation=sessionGeneration;if(settingsDirty&&!await askConfirm({title:"Aggiornare la dashboard?",message:"Le modifiche non salvate alle impostazioni andranno perse.",label:"Aggiorna",cancelLabel:"Annulla",tone:"danger"}))return;if(generation!==sessionGeneration)return;settingsDirty=false;try{await refresh()}catch(e){fail(e)}};
function packageName(b){return PACKAGES.find(p=>p.id===b.package_id)?.name||b.package_id}
function actualPaid(b){return b.payment_state==="paid"?(b.paid_cents??b.total_cents-(b.discount_cents||0)):0}
function netPaid(b){return Math.max(0,actualPaid(b)-(b.refunded_cents||0))}
function shownAmount(b){return b.payment_state==="paid"?netPaid(b):b.total_cents}
function status(b){if(b.refunded_cents>0)return [(b.status==="cancelled"?"Annullata · ":"")+(b.refunded_cents>=actualPaid(b)?"Rimborsata":"Rimborso parziale"),"cancelled"];if(b.refund_pending_cents>0)return ["Rimborso in corso","pending"];if(b.status==="cancelled")return [b.payment_state==="paid"?(actualPaid(b)>0?"Annullata · incasso registrato":"Annullata · 0 €"):"Annullata","cancelled"];if(b.status==="payment_failed")return ["Pagamento non riuscito","cancelled"];if(b.payment_state==="test_paid")return ["TEST – non incassato","pending"];if(b.payment_state==="paid")return [actualPaid(b)===0?"Approvata · 0 €":"Pagamento approvato","paid"];if(b.payment==="cash"&&b.status==="confirmed")return ["Contanti da incassare","cash"];return ["In verifica","pending"]}
function badge(b){const [label,cls]=status(b);return '<span class="pill '+cls+'">'+label+'</span>'}
function eventState(b){return {new:"Da organizzare",ready:"Organizzato",completed:"Completato"}[b.event_state]||"Da organizzare"}
function duration(b){let a=String(b.start_time).split(":").map(Number),z=String(b.end_time).split(":").map(Number);let n=z[0]*60+z[1]-a[0]*60-a[1];if(n<0)n+=1440;return Math.floor(n/60)+" h"+(n%60?" "+n%60+" min":"")}
function overviewItem(b){return '<button type="button" class="upcoming-item" data-open="'+esc(b.id)+'"><div class="event-date"><strong>'+esc(b.event_date.slice(8))+'</strong><span>'+esc(new Intl.DateTimeFormat("it-IT",{month:"short",timeZone:"UTC"}).format(localDate(b.event_date)))+'</span></div><div class="event-info"><strong>'+esc(b.first_name+" "+b.last_name)+'</strong><span>'+esc(b.event_type+" · "+timeLabel(b))+'</span></div><div class="event-cost"><strong>'+esc(money(shownAmount(b)))+'</strong>'+badge(b)+'</div><span class="item-arrow">›</span></button>'}
function renderOverview(){if(!settings)return;
 const active=bookings.filter(b=>b.status==="confirmed"&&b.payment_state!=="test_paid");
 const paid=bookings.filter(b=>b.payment_state==="paid"),cash=active.filter(b=>b.payment==="cash"&&b.payment_state==="due"),upcoming=active.filter(b=>b.event_date>=today()).sort((a,b)=>a.event_date.localeCompare(b.event_date)),pending=bookings.filter(b=>["awaiting_payment","processing"].includes(b.status));
 $("#metrics").innerHTML=[["Prossimi eventi",upcoming.length,"#66c7ff"],["Incassato netto",money(paid.reduce((a,b)=>a+netPaid(b),0)),"#37dfac"],["Da incassare",money(cash.reduce((a,b)=>a+bookingDue(b),0)),"#ffc85e"],["In verifica",pending.length,"#a5b9ff"]].map(([label,val,color])=>'<div class="metric" style="--metric-accent:'+color+'"><div class="metric-top">'+esc(label)+'<span></span></div><strong>'+esc(val)+'</strong></div>').join("");
 $("#upcoming").innerHTML=upcoming.length?upcoming.slice(0,7).map(overviewItem).join(""):'<div class="empty empty-large"><div class="empty-symbol">▣</div><h3>Nessuna festa in programma</h3><span class="muted">Le prossime prenotazioni appariranno qui.</span></div>';
 const service=(label,state,positive)=>'<div class="service-line"><span>'+label+'</span><span class="pill '+(positive?"paid":"pending")+'">'+state+'</span></div>';
 $("#services").innerHTML=service("Prenotazioni",settings.accepting_bookings?"Aperte":"Sospese",settings.accepting_bookings)+service("Contanti",settings.cash_enabled?"Attivo":"Disattivato",settings.cash_enabled)+service("Pagamento online",settings.stripe_ready&&settings.stripe_enabled?"Attivo":settings.stripe_enabled?"Stripe da collegare":"Disattivato",settings.stripe_ready&&settings.stripe_enabled)+service("Indirizzo festa","Inserimento manuale",true)+'<div class="service-line"><span>E-mail automatiche</span><button type="button" class="button secondary small" data-email-view>Storico →</button></div>';
 $("#services").insertAdjacentHTML("beforeend",'<div class="service-help">'+(!settings.stripe_ready?'<p><strong>Stripe:</strong> pagamento online non ancora configurato; '+(settings.cash_enabled?'i contanti sono attivi.':'i contanti sono disattivati.')+'</p>':"")+'<button type="button" class="button secondary small" data-integration>Gestisci collegamenti →</button></div>');
 renderEventStats(active,upcoming,paid,cash);
 const total=active.length;$("#package-chart").innerHTML='<div class="chart-heading"><h3>Pacchetti prenotati</h3></div>'+PACKAGES.map(p=>{const count=active.filter(b=>b.package_id===p.id).length;return '<div class="package-chart-row"><div><span>'+esc(p.name)+'</span><strong>'+count+'</strong></div><div class="chart-track"><div style="width:'+(total?count/total*100:0)+'%;background:'+p.color+'"></div></div></div>'}).join("");
}
function filteredBookings(){const q=$("#search").value.trim().toLowerCase(),f=$("#filter").value,period=$("#period").value;return bookings.filter(b=>{
 if(period==="upcoming"&&b.event_date<today()||period==="past"&&b.event_date>=today())return false;
 if(q&&![b.first_name,b.last_name,b.email,b.phone,b.code,b.address,b.venue,b.event_type,b.province].join(" ").toLowerCase().includes(q))return false;
 return f==="all"||f==="cash"&&b.payment==="cash"&&b.payment_state==="due"&&b.status==="confirmed"||f==="paid"&&b.payment_state==="paid"||f==="pending"&&["awaiting_payment","processing"].includes(b.status)||f==="refunded"&&(b.refunded_cents>0||b.refund_pending_cents>0)||f==="cancelled"&&["cancelled","payment_failed"].includes(b.status)
 }).sort((a,b)=>period==="upcoming"?a.event_date.localeCompare(b.event_date):b.event_date.localeCompare(a.event_date))}
function renderBookings(){if(!accessToken)return;const filtered=filteredBookings();$("#results-count").textContent=filtered.length+" "+(filtered.length===1?"prenotazione":"prenotazioni");$("#bookings").innerHTML=filtered.length?filtered.map(b=>'<button type="button" data-open="'+esc(b.id)+'" class="booking-item '+(selectedBooking===b.id?"active":"")+'"><div class="booking-item-top"><div><strong>'+esc(b.first_name+" "+b.last_name)+'</strong><small>'+esc(b.code+" · "+b.event_type)+'</small></div><strong>'+esc(money(shownAmount(b)))+'</strong></div><div class="booking-item-bottom"><span>'+esc(dateLabel(b.event_date))+'</span>'+badge(b)+'</div></button>').join(""):'<div class="empty empty-large"><div class="empty-symbol">☷</div><h3>Nessuna prenotazione</h3><span class="muted">Non ci sono risultati con questi filtri.</span></div>'}
$("#filter").onchange=renderBookings;$("#period").onchange=renderBookings;$("#search").oninput=renderBookings;
function info(label,value){return '<div class="detail-field"><span>'+esc(label)+'</span><strong>'+esc(value||"—")+'</strong></div>'}
function fmtTimestamp(v){return v?new Intl.DateTimeFormat("it-IT",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Rome"}).format(new Date(v)):"—"}
function renderDetails(){const b=bookings.find(x=>x.id===selectedBooking),el=$("#booking-detail");if(!b){el.innerHTML='<div class="empty empty-large"><div class="empty-symbol">♫</div><h3>Dettagli della festa</h3><span class="muted">Seleziona una prenotazione dall’archivio.</span></div>';return}
 const cancelled=["cancelled","payment_failed"].includes(b.status);el.innerHTML='<div class="detail-header"><div><span class="eyebrow">'+esc(b.code)+'</span><h2>'+esc(b.first_name+" "+b.last_name)+'</h2><p class="muted">'+esc(packageName(b))+'</p></div>'+badge(b)+'</div><div class="event-banner"><span>'+esc(dateLabel(b.event_date))+'</span><strong>'+esc(timeLabel(b))+'</strong><small>'+esc(duration(b)+" · "+(cancelled?"Annullata":eventState(b)))+'</small></div><h3>Evento</h3><div class="detail-grid">'+info("Tipologia",b.event_type)+info("Invitati",b.guests?String(b.guests):"Non indicati")+info("Locale",b.venue)+info("Indirizzo",b.address)+info("Prenotazione ricevuta",fmtTimestamp(b.created_at))+'</div><div class="card-actions"><button type="button" class="button secondary small" data-copy="'+esc(b.address)+'">Copia indirizzo</button></div><h3>Contatti</h3><div class="detail-grid">'+info("E-mail",b.email)+info("Telefono",b.phone)+'</div><div class="card-actions"><a class="button secondary small" href="mailto:'+encodeURIComponent(b.email)+'">Scrivi e-mail</a><a class="button secondary small" href="tel:'+esc(b.phone.replace(/[^+\d]/g,""))+'">Chiama cliente</a><button class="button secondary small" data-copy="'+esc(b.email+" · "+b.phone)+'" type="button">Copia contatti</button></div><h3>Pagamenti</h3><div class="summary-card">'+info("Pacchetto",money(b.base_cents))+(b.travel_cents>0?info("Supplemento storico",money(b.travel_cents)):"")+info("Metodo",b.payment==="cash"?"Contanti alla festa":"Stripe online")+info("Prezzo originale",money(b.total_cents))+(b.discount_cents?info("Sconto applicato","− "+money(b.discount_cents)):"")+info("Incassato il",fmtTimestamp(b.paid_at))+info("Da incassare",money(bookingDue(b)))+'<div class="total">Incassato <strong>'+esc(money(actualPaid(b)))+'</strong></div></div>'+(b.status==="confirmed"&&["paid","due"].includes(b.payment_state)?'<div class="card-actions">'+(b.payment==="cash"&&b.payment_state==="due"?'<button class="button primary small" data-op="paid">Segna incassato</button>':"")+'<button class="button danger small" data-op="cancel">Annulla prenotazione</button></div>':"")+'<h3>Richieste del cliente</h3><div class="detail-note"><span>Preferenze musicali</span><p>'+esc(b.songs||"Nessuna preferenza")+'</p></div><div class="detail-note"><span>Note aggiuntive</span><p>'+esc(b.notes||"Nessuna nota")+'</p></div><h3>Organizzazione interna</h3><form id="internal-form" novalidate><label>Stato evento<select name="event_state"><option value="new" '+(b.event_state==="new"?"selected":"")+'>Da organizzare</option><option value="ready" '+(b.event_state==="ready"?"selected":"")+'>Organizzato</option><option value="completed" '+(b.event_state==="completed"?"selected":"")+'>Completato</option></select></label><label>Note private<textarea name="admin_note" maxlength="2000" placeholder="Attrezzatura, contatti del locale, accordi…">'+esc(b.admin_note||"")+'</textarea></label><button type="submit" class="button secondary small">Salva organizzazione</button></form>';
 if(b.status==="confirmed"&&["paid","due"].includes(b.payment_state)){
  el.querySelector(".detail-header").insertAdjacentHTML("afterend",'<div class="detail-tools"><button type="button" class="button primary small" data-edit-booking>Modifica prenotazione</button><button type="button" class="button secondary small" data-single-pdf>↓ Conferma PDF</button><button type="button" class="button secondary small" data-email-resend>✉ Reinvia conferma</button></div>');
 }
 el.insertAdjacentHTML("beforeend",'<section class="booking-mail-log"><div class="mail-section-heading"><h3>E-mail della prenotazione</h3><button type="button" class="button secondary small" data-email-booking-refresh>↻ Aggiorna</button></div><div id="booking-email-history" aria-live="polite"></div></section>');
 const pay=el.querySelector(".summary-card");
 if(b.payment_state==="paid"&&pay){
  pay.insertAdjacentHTML("afterend",'<section class="refund-section summary-card"><div class="mail-section-heading"><h3>Rimborsi</h3><span class="pill '+(b.refunded_cents?"paid":"pending")+'">'+(b.refunded_cents>=actualPaid(b)&&actualPaid(b)>0?"Totale":b.refunded_cents>0?"Parziale":"Nessun rimborso registrato")+'</span></div>'+info("Importo originario incassato",money(actualPaid(b)))+info("Rimborsato",money(b.refunded_cents||0))+info("In elaborazione",money(b.refund_pending_cents||0))+info("Incasso netto",money(netPaid(b)))+(b.payment==="stripe"?'<p class="muted">Ultima verifica Stripe: '+esc(fmtTimestamp(b.refund_checked_at))+'</p><div class="card-actions"><button type="button" class="button secondary small" data-refund-sync>↻ Verifica rimborsi Stripe</button><a class="button secondary small" href="https://dashboard.stripe.com/payments" target="_blank" rel="noopener noreferrer">Apri Stripe ↗</a></div><p class="muted">Questa funzione legge i rimborsi già eseguiti su Stripe; non sposta denaro.</p>':netPaid(b)>0?'<button type="button" class="button secondary small" data-refund-cash>Registra rimborso in contanti</button><p class="muted">Solo dopo aver restituito effettivamente i soldi.</p>':'')+'<div id="refund-history" aria-live="polite"></div></section>');
  loadRefundHistory(b.id);
 }
 if(b.terms_accepted_at)el.insertAdjacentHTML("beforeend",'<section class="summary-card cancellation-terms"><h3>Condizioni accettate dal cliente</h3><p class="muted">'+esc(fmtTimestamp(b.terms_accepted_at))+'</p><p class="terms-copy">'+esc(b.accepted_terms)+'</p></section>');
 loadBookingEmails(b.id);
}
async function openBooking(id){const generation=sessionGeneration;if(view==="settings"&&settingsDirty&&!await askConfirm({title:"Modifiche non salvate",message:"Aprendo la prenotazione, perderai le modifiche non salvate.",label:"Apri prenotazione",cancelLabel:"Resta qui",tone:"danger"}))return;if(generation!==sessionGeneration)return;settingsDirty=false;selectedBooking=id;$("#search").value="";$("#filter").value="all";$("#period").value="all";switchView("bookings",true);if(innerWidth<900)$("#booking-detail").scrollIntoView({behavior:"smooth",block:"start"})}
$("#manager").addEventListener("click",async e=>{const b=e.target.closest("[data-open]");if(b)openBooking(b.dataset.open);if(e.target.closest("[data-integration]")&&await switchView("settings")){$("#integrations")?.scrollIntoView({block:"start",behavior:"smooth"})}});
$("#booking-detail").onclick=async e=>{const b=e.target.closest("[data-op]"),copy=e.target.closest("[data-copy]");if(copy){try{await navigator.clipboard.writeText(copy.dataset.copy);success(copy.textContent.includes("indirizzo")?"Indirizzo copiato.":"Contatti copiati.")}catch{fail("Non riesco a copiare i contatti.")}}if(!b||working)return;const booking=bookings.find(x=>x.id===selectedBooking);if(!booking)return;const generation=sessionGeneration,action=b.dataset.op,paid=action==="paid";if(await askConfirm({title:paid?"Conferma incasso":"Annullare la prenotazione?",message:paid?"Conferma soltanto se hai già ricevuto il pagamento in contanti.":booking.payment_state==="paid"?"La prenotazione sarà annullata, tutte le giornate saranno liberate e il cliente sarà avvisato. L’incasso resta registrato: non verrà emesso alcun rimborso automatico. Se un rimborso è dovuto, gestiscilo separatamente.":"La prenotazione verrà annullata, tutte le giornate torneranno disponibili e il cliente riceverà un’e-mail.",detail:booking.first_name+" "+booking.last_name+" · "+dateLabel(booking.event_date)+" · "+(booking.payment_state==="paid"?"Incassato: "+money(actualPaid(booking)):money(booking.total_cents)),label:paid?"Segna incassato":"Annulla prenotazione",cancelLabel:paid?"Non ancora":"Mantieni prenotazione",tone:paid?"success":"danger"})&&generation===sessionGeneration)await operation(action,{id:booking.id},paid?"Pagamento registrato.":"Prenotazione annullata. Giornate liberate.")};
$("#booking-detail").addEventListener("submit",async e=>{if(e.target.id!=="internal-form")return;e.preventDefault();const f=new FormData(e.target);await operation("details",{id:selectedBooking,event_state:f.get("event_state"),admin_note:f.get("admin_note")},"Organizzazione salvata.")});
function calendarEligible(date,mode=bulkMode){return mode==="block"?date>=today()&&!days[date]:days[date]?.kind==="manual"}
function monthDays(){const next=monthShift(month,1),dates=[];for(let date=month;date<next;date=nextDay(date))dates.push(date);return dates}
function monthName(date){return new Intl.DateTimeFormat("it-IT",{month:"long",year:"numeric",timeZone:"UTC"}).format(localDate(date))}
function renderCalendar(){
 if(!settings)return;
 const states=Object.fromEntries(Object.entries(days).map(([k,d])=>[k,d.kind==="manual"?"blocked":bookings.some(b=>b.id===d.booking_id&&["awaiting_payment","processing"].includes(b.status))?"pending":"reserved"]));
 $("#admin-calendar").innerHTML=calendar(month,selected,states,{admin:true,multi:bulkDates});
 document.querySelectorAll("[data-cal-mode]").forEach(b=>{b.classList.toggle("active",b.dataset.calMode===bulkMode);b.setAttribute("aria-pressed",b.dataset.calMode===bulkMode)});
 const eligible=monthDays().filter(d=>calendarEligible(d));const count=eligible.filter(d=>bulkDates.has(d)).length;
 $("#month-total").textContent=eligible.length+" "+(bulkMode==="block"?"giorni liberi":"blocchi manuali")+" nel mese";
 const all=$("#view-calendar [data-cal-all]");all.textContent=count===eligible.length&&count>0?"Deseleziona mese":"Seleziona "+(bulkMode==="block"?"giorni liberi":"blocchi del mese");all.disabled=working||eligible.length===0;
 renderBulkPanel();renderDayDetail();
}
function renderBulkPanel(){
 const list=[...bulkDates].sort(),n=list.length,monthCount=new Set(list.map(monthOf)).size,blocking=bulkMode==="block";
 const invalid=list.filter(d=>!calendarEligible(d));
 const groups={};for(const day of list)(groups[monthOf(day)]??=[]).push(day);
 const selectedList=n?'<div class="selected-days">'+Object.entries(groups).map(([m,dates])=>'<div class="selected-month"><h3>'+esc(monthName(m))+'</h3><div class="selected-chips">'+dates.map(d=>'<button type="button" class="selected-chip '+(!calendarEligible(d)?"conflict":"")+'" data-remove-date="'+d+'" aria-label="Rimuovi '+esc(dateLabel(d))+'"><span>'+esc(d.slice(-2))+'</span><span aria-hidden="true">×</span></button>').join("")+'</div></div>').join("")+'</div>':'<div class="selection-empty"><div class="selection-symbol">▣</div><p>Tocca i giorni '+(blocking?"liberi":"bloccati")+' sul calendario.</p><small>La selezione resta anche quando cambi mese.</small></div>';
 $("#bulk-panel").innerHTML='<div class="selection-head"><div><h2>Giorni selezionati</h2><p class="muted">'+(blocking?"Blocchi da creare":"Blocchi da rimuovere")+'</p></div><strong class="selection-count">'+n+'</strong></div>'+(n?'<div class="selection-meta"><span>'+monthCount+' '+(monthCount===1?"mese":"mesi")+' · '+n+' '+(n===1?"giorno":"giorni")+'</span><button type="button" class="text-button" data-clear-days>Deseleziona tutti</button></div>':"")+selectedList+(invalid.length?'<div class="notice error">Alcune giornate non sono più selezionabili. Rimuovi quelle evidenziate prima di continuare.</div>':"")+'<form id="bulk-form" novalidate>'+(blocking?'<label><span class="field-label">Motivo del blocco <span class="optional">Facoltativo</span></span><input name="reason" maxlength="150" value="'+esc(bulkReason)+'" placeholder="Es. Vacanza, impegno personale"></label>':"")+'<button type="submit" class="button '+(blocking?"primary":"secondary")+' bulk-apply" '+(!n||invalid.length||working?"disabled":"")+'>'+(blocking?"Blocca":"Sblocca")+(n?" "+n+" "+(n===1?"giorno":"giorni"):" i giorni selezionati")+' →</button></form>';
}
function renderDayDetail(){
 const el=$("#day-detail"),d=days[selected];
 el.hidden=!selected||!d;if(el.hidden){el.replaceChildren();return;}
 let h='<p class="eyebrow">DETTAGLIO GIORNATA</p><h2>'+esc(dateLabel(selected))+'</h2>';
 if(d.kind==="manual"){h+='<div class="notice">Blocco manuale</div><p class="muted">'+esc(d.reason||"Nessun motivo indicato")+'</p><button class="button secondary" type="button" data-do="unblock">Sblocca questa giornata</button>'}
 else{const b=bookings.find(x=>x.id===d.booking_id);h+='<div class="notice">Giornata riservata</div>'+(b?'<div class="day-event"><strong>'+esc(b.first_name+" "+b.last_name)+'</strong><p>'+esc(timeLabel(b))+'</p>'+badge(b)+'</div><button class="button primary" type="button" data-open="'+esc(b.id)+'">Apri prenotazione →</button>':"")}
 el.innerHTML=h;
}
$("#admin-calendar").onclick=e=>{
 if(working)return;
 const m=e.target.closest("[data-month]"),d=e.target.closest("[data-date]");
 if(m){month=monthShift(month,Number(m.dataset.month));selected="";renderCalendar();return}
 if(d){const date=d.dataset.date;selected=date;
  if(bulkDates.has(date))bulkDates.delete(date);
  else if(calendarEligible(date)){if(bulkDates.size>=MAX_BULK_DAYS)return fail("Puoi selezionare fino a "+MAX_BULK_DAYS+" giorni per operazione.");bulkDates.add(date)}
  else if(!days[date]&&date<today())return notifyToast("Non puoi bloccare una data passata.","info");
  renderCalendar();
 }
};
$("#view-calendar").addEventListener("click",async e=>{
 const mode=e.target.closest("[data-cal-mode]"),all=e.target.closest("[data-cal-all]"),remove=e.target.closest("[data-remove-date]"),clear=e.target.closest("[data-clear-days]");if(working)return;
 if(mode&&mode.dataset.calMode!==bulkMode){const generation=sessionGeneration;if(bulkDates.size&&!await askConfirm({title:"Cambiare operazione?",message:"La selezione attuale verrà azzerata.",label:"Cambia operazione",cancelLabel:"Mantieni selezione"}))return;if(generation!==sessionGeneration)return;bulkDates.clear();selected="";bulkMode=mode.dataset.calMode;renderCalendar();}
 if(all){const eligible=monthDays().filter(d=>calendarEligible(d)),allChosen=eligible.every(d=>bulkDates.has(d));if(!allChosen&&new Set([...bulkDates,...eligible]).size>MAX_BULK_DAYS)return fail("Puoi selezionare fino a "+MAX_BULK_DAYS+" giorni per operazione.");for(const day of eligible){if(allChosen)bulkDates.delete(day);else bulkDates.add(day)}renderCalendar()}
 if(remove){bulkDates.delete(remove.dataset.removeDate);renderCalendar()}
 if(clear){bulkDates.clear();selected="";renderCalendar()}
});
$("#bulk-panel").addEventListener("input",e=>{if(e.target.name==="reason")bulkReason=e.target.value});
$("#bulk-panel").addEventListener("submit",async e=>{
 if(e.target.id!=="bulk-form")return;e.preventDefault();if(working||!bulkDates.size)return;
 if([...bulkDates].some(d=>!calendarEligible(d)))return fail("Rimuovi le date non più disponibili dalla selezione.");
 const dates=[...bulkDates].sort(),mode=bulkMode,reason=bulkReason.trim(),generation=sessionGeneration,n=dates.length,blocking=mode==="block";
 if(!await askConfirm({title:(blocking?"Bloccare ":"Sbloccare ")+n+" "+(n===1?"giorno?":"giorni?"),message:blocking?"Le giornate selezionate diventeranno tutte non prenotabili.":"Le giornate selezionate torneranno prenotabili. Le prenotazioni esistenti non vengono toccate.",detail:dateLabel(dates[0])+(n>1?" → "+dateLabel(dates[n-1]):"")+(blocking&&reason?"\nMotivo: "+reason:""),label:blocking?"Blocca giorni":"Sblocca giorni",cancelLabel:"Annulla",tone:blocking?"danger":"success"})||generation!==sessionGeneration||working)return;
 working=true;renderCalendar();try{await admin("bulk_days",{mode,dates,reason:blocking?reason:""});for(const d of dates)bulkDates.delete(d);bulkReason="";selected="";await refresh();success(n+" "+(n===1?(blocking?"giornata bloccata.":"giornata sbloccata."):(blocking?"giornate bloccate.":"giornate sbloccate.")))}catch(err){fail(err);try{await refresh()}catch{/* Keep the original error */}}finally{working=false;if(view==="calendar")renderCalendar()}
});
$("#day-detail").onclick=async e=>{
 if(!e.target.closest("[data-do=unblock]")||working||days[selected]?.kind!=="manual")return;
 const day=selected,generation=sessionGeneration;
 if(await askConfirm({title:"Sbloccare la giornata?",message:"La data tornerà disponibile per le prenotazioni.",detail:dateLabel(day),label:"Sblocca giornata",cancelLabel:"Mantieni blocco",tone:"success"})&&generation===sessionGeneration){if(await operation("unblock",{date:day},"Giornata sbloccata."))bulkDates.delete(day);renderCalendar()}
};
function toggle(label,description,name,checked){return '<label class="toggle-row"><span><strong>'+esc(label)+'</strong><small>'+esc(description)+'</small></span><input class="switch-input" name="'+esc(name)+'" type="checkbox" '+(checked?"checked":"")+'><span class="switch-track" aria-hidden="true"></span></label>'}
function integrationCard(s){
 const secretUrl="https://supabase.com/dashboard/project/cnpvpkzjpdwpfdppbjqf/functions/secrets";
 return '<section class="wizard-panel settings-section" id="integrations"><div class="section-title"><h2>Collegamento Stripe</h2></div><div class="integration-item"><div><h3>Pagamento online</h3><span class="pill '+(s.stripe_ready?"paid":"pending")+'">'+(s.stripe_ready?"Attivo":"Da collegare")+'</span></div><p class="muted">'+(s.stripe_ready?"I pagamenti vengono confermati soltanto dopo la verifica di Stripe.":"Per accettare pagamenti reali servono la chiave live dell’account Stripe autorizzato e il segreto del webhook di questo progetto. Nel frattempo i contanti funzionano.")+'</p><div class="card-actions"><a class="button secondary small" target="_blank" rel="noopener noreferrer" href="https://dashboard.stripe.com/">Apri Stripe ↗</a><a class="button secondary small" href="'+secretUrl+'" target="_blank" rel="noopener noreferrer">Apri Secrets su Supabase ↗</a></div></div></section>' 
}
function renderSettings(){if(!settings)return;const s=settings;settingsDirty=false;$("#settings-form").innerHTML='<div class="wizard-panel settings-section"><div class="section-title"><h2>Disponibilità del servizio</h2><p class="muted">Sospendi o riapri le nuove prenotazioni senza perdere gli eventi esistenti.</p></div>'+toggle("Accetta prenotazioni","Quando è disattivato, i clienti non possono confermare nuovi eventi.","accepting_bookings",s.accepting_bookings)+'<div class="settings-fixed-notice"><span>Messaggio sul sito</span><strong>'+esc(CUSTOMER_NOTICE)+'</strong></div><div class="settings-quick"><button class="button secondary small" type="button" data-settings-calendar>Gestisci disponibilità →</button><a class="button secondary small" href="./" target="_blank" rel="noopener">Apri sito cliente ↗</a></div></div><div class="wizard-panel settings-section"><div class="section-title"><h2>Pacchetti e prezzi</h2><p class="muted">Tutti i prezzi si aggiornano sul sito cliente. Le prenotazioni esistenti non vengono modificate.</p></div><div class="settings-packages">'+PACKAGES.map(p=>{const x=s.packages.find(y=>y.id===p.id);return '<div class="settings-package" style="--accent:'+p.color+'"><h3>'+esc(p.name)+'</h3><p class="muted">'+esc(p.desc)+'</p><label>Prezzo (€)<input name="price_'+p.id+'" type="number" step="0.01" min="1" max="10000" required value="'+(x.price_cents/100).toFixed(2)+'"></label>'+toggle("Pacchetto attivo","Mostralo ai clienti","enabled_"+p.id,x.enabled)+'</div>'}).join("")+'</div></div><section class="wizard-panel settings-section"><div class="section-title"><h2>Metodi di pagamento</h2><p class="muted">Scegli quali opzioni vengono offerte al cliente.</p></div>'+toggle("Contanti alla festa","Conferma immediata, incasso manuale.","cash_enabled",s.cash_enabled)+toggle("Pagamento online",s.stripe_ready?"Pagamento sicuro Stripe":"Stripe da configurare: non disponibile fino all’attivazione.","stripe_enabled",s.stripe_enabled)+'</section><section class="wizard-panel settings-section"><div class="section-title"><h2>Contatti cliente</h2><p class="muted">Il numero WhatsApp viene mostrato solo dopo la conferma della prenotazione.</p></div><label>Numero WhatsApp aziendale <span class="optional">Facoltativo</span><input name="whatsapp" type="tel" placeholder="+39 333 1234567" maxlength="24" value="'+esc(s.whatsapp?'+'+s.whatsapp:'')+'"></label><p class="muted">Lascia vuoto per non mostrare il pulsante.</p></section><section class="wizard-panel settings-section"><div class="section-title"><h2>Condizioni di annullamento</h2><p class="muted">Il cliente deve accettarle prima della prenotazione. Le condizioni già accettate rimangono nello storico.</p></div><label>Testo delle condizioni<textarea name="cancellation_terms" rows="7" maxlength="2500" minlength="20" required>'+esc(s.cancellation_terms||"")+'</textarea></label></section>'+integrationCard(s)+'<div class="settings-save"><div><strong id="settings-status">Impostazioni sincronizzate</strong><small>Le modifiche valgono per le nuove prenotazioni.</small></div><button type="submit" class="button primary" id="save-settings" disabled>Salva impostazioni</button></div>'}
$("#settings-form").addEventListener("click",e=>{if(e.target.closest("[data-settings-calendar]"))switchView("calendar")});
$("#settings-form").oninput=()=>{settingsDirty=true;$("#settings-status").textContent="Modifiche da salvare";$("#save-settings").disabled=false};
$("#settings-form").onsubmit=async e=>{e.preventDefault();if(working)return;const issue=formIssue(e.target);if(issue)return fail(issue);const f=new FormData(e.target);const val=n=>Math.round(Number(f.get(n))*100);const whatsapp=String(f.get("whatsapp")||"").replace(/[+\s().-]/g,"");if(whatsapp&&!/^[1-9]\d{7,14}$/.test(whatsapp))return fail("Inserisci il numero WhatsApp con prefisso internazionale.");const payload={whatsapp,cancellation_terms:String(f.get("cancellation_terms")||"").trim(),revision:settings.revision,accepting_bookings:f.has("accepting_bookings"),cash_enabled:f.has("cash_enabled"),stripe_enabled:f.has("stripe_enabled"),packages:PACKAGES.map(p=>({id:p.id,enabled:f.has("enabled_"+p.id),price_cents:val("price_"+p.id)}))};if(payload.accepting_bookings&&(!payload.packages.some(p=>p.enabled)||!payload.cash_enabled&&(!payload.stripe_enabled||!settings.stripe_ready)))return fail("Lascia almeno un pacchetto e un metodo di pagamento disponibile, oppure sospendi le prenotazioni.");working=true;const btn=$("#save-settings");btn.disabled=true;btn.textContent="Salvataggio…";try{const r=await admin("settings",{settings:payload});settings=r.settings;settingsDirty=false;renderSettings();success("Impostazioni salvate. Il sito cliente è aggiornato.")}catch(e){fail(e);btn.disabled=false;btn.textContent="Salva impostazioni"}finally{working=false}};
async function operation(action,payload,message){if(working)return false;working=true;showError(adminError,"");try{await admin(action,payload);await refresh();success(message);return true}catch(e){fail(e);return false}finally{working=false}}


function enhanceSelects(){
 document.querySelectorAll("select").forEach(select=>{
  if(select.closest(".custom-select")){const btn=select.parentElement.querySelector(".select-trigger span:first-child");if(btn)btn.textContent=select.selectedOptions[0]?.textContent;return}
  const wrapper=document.createElement("div");wrapper.className="custom-select";select.before(wrapper);wrapper.append(select);select.classList.add("select-original");select.tabIndex=-1;select.setAttribute("aria-hidden","true");
  const trigger=document.createElement("button");trigger.type="button";trigger.disabled=select.disabled;trigger.className="select-trigger";trigger.setAttribute("aria-haspopup","listbox");trigger.setAttribute("aria-expanded","false");trigger.innerHTML="<span></span><span>⌄</span>";wrapper.append(trigger);
  const list=document.createElement("div");list.className="select-options";list.setAttribute("role","listbox");list.hidden=true;wrapper.append(list);
  const update=()=>{trigger.firstElementChild.textContent=select.selectedOptions[0]?.textContent||"Seleziona";list.innerHTML=Array.from(select.options).map(o=>'<button type="button" role="option" aria-selected="'+o.selected+'" data-value="'+esc(o.value)+'">'+esc(o.textContent)+'<span>'+(o.selected?"✓":"")+'</span></button>').join("")};
  const close=()=>{list.hidden=true;trigger.setAttribute("aria-expanded","false")};
  update();trigger.onclick=()=>{document.querySelectorAll(".select-options").forEach(x=>{if(x!==list){x.hidden=true;x.previousElementSibling.setAttribute("aria-expanded","false")}});update();list.hidden=!list.hidden;trigger.setAttribute("aria-expanded",String(!list.hidden))};
  list.onclick=e=>{const b=e.target.closest("[data-value]");if(!b)return;select.value=b.dataset.value;update();close();trigger.focus();select.dispatchEvent(new Event("change",{bubbles:true}))};
  wrapper.onkeydown=e=>{if(e.key==="Escape"){close();trigger.focus()}if(e.key==="ArrowDown"){e.preventDefault();if(list.hidden){trigger.click();list.querySelector("button")?.focus()}else (document.activeElement?.nextElementSibling||list.querySelector("button"))?.focus()}if(e.key==="ArrowUp"&&!list.hidden){e.preventDefault();document.activeElement?.previousElementSibling?.focus()}};
 });
}
document.addEventListener("pointerdown",e=>document.querySelectorAll(".custom-select").forEach(w=>{if(!w.contains(e.target)){w.querySelector(".select-options").hidden=true;w.querySelector(".select-trigger").setAttribute("aria-expanded","false")}}));


// V10 enhanced operator tools
let editorSession=null;
function closeBookingEditor(){const d=$("#booking-editor");if(d?.open)d.close();if(d)d.replaceChildren();if(editorSession)editorSession=null;document.documentElement.classList.remove("cm-modal-open")}
function editorField(name,label,value="",opts=""){return '<label><span class="field-label">'+esc(label)+'</span><input name="'+esc(name)+'" value="'+esc(value??"")+'" '+opts+'></label>'}
function editorArea(name,label,value=""){return '<label><span class="field-label">'+esc(label)+'</span><textarea name="'+name+'" maxlength="1000" rows="2">'+esc(value||"")+'</textarea></label>'}
function openBookingEditor(b=null){
 if(working||!settings||!accessToken)return;
 let d=$("#booking-editor");if(!d){d=document.createElement("dialog");d.id="booking-editor";d.className="cm-dialog booking-editor";document.body.append(d)}
 const paid=b?.payment_state==="paid",id=b?.id||crypto.randomUUID(),generation=sessionGeneration,selectedPackage=b?.package_id||"music",pack=settings.packages.find(p=>p.id===selectedPackage);
 editorSession={id,generation,editing:!!b};
 d.innerHTML='<div class="editor-inner"><div class="editor-heading"><div><p class="eyebrow">'+(b?esc(b.code):"NUOVO EVENTO")+'</p><h2>'+(b?"Modifica prenotazione":"Nuova prenotazione")+'</h2><p class="muted">'+(b?"Le date verranno aggiornate insieme.":"Registra una festa concordata direttamente.")+'</p></div><button type="button" class="cm-dialog-close" aria-label="Chiudi">×</button></div><form id="booking-editor-form" novalidate><h3>Evento</h3><div class="editor-grid">'+editorField("date","Data di inizio",b?.event_date||today(),'type="date" required')+editorField("type","Tipo di festa",b?.event_type||"",'required maxlength="100" placeholder="Compleanno, matrimonio…"')+editorField("start","Ora di inizio",String(b?.start_time||"18:00").slice(0,5),'type="text" inputmode="numeric" maxlength="5" pattern="([01][0-9]|2[0-3]):[0-5][0-9]" placeholder="18:00" required')+editorField("end","Ora di fine",String(b?.end_time||"23:00").slice(0,5),'type="text" inputmode="numeric" maxlength="5" pattern="([01][0-9]|2[0-3]):[0-5][0-9]" placeholder="18:00" required')+'</div><div class="notice editor-overnight" id="editor-days"></div><div class="editor-grid">'+editorField("address","Indirizzo",b?.address||"",'required minlength="3" maxlength="220"')+editorField("venue","Nome locale (facoltativo)",b?.venue||"",'maxlength="120"')+editorField("guests","Invitati (facoltativo)",b?.guests??"",'type="number" min="1" max="10000" step="1"')+'</div><h3>Cliente</h3><div class="editor-grid">'+editorField("first","Nome",b?.first_name||"",'required maxlength="70"')+editorField("last","Cognome",b?.last_name||"",'required maxlength="70"')+editorField("email","E-mail",b?.email||"",'type="email" required maxlength="254"')+editorField("phone","Telefono",b?.phone||"",'type="tel" required maxlength="32"')+'</div><h3>Pacchetto e prezzo</h3><div class="editor-grid"><label><span class="field-label">Pacchetto</span><select name="package_id" '+(paid?"disabled":"")+'>'+PACKAGES.map(p=>'<option value="'+p.id+'" '+(selectedPackage===p.id?"selected":"")+'>'+esc(p.name)+'</option>').join("")+'</select></label>'+editorField("price","Prezzo pacchetto (€)",((b?.base_cents??pack?.price_cents??5000)/100).toFixed(2),'type="number" min="1" max="10000" step="0.01" required '+(paid?"readonly":""))+'</div>'+(paid?'<p class="muted">Pagamento già incassato: prezzo e pacchetto restano quelli registrati. Puoi cambiare gli altri dati.</p>':b?.travel_cents?'<p class="muted">Il supplemento storico di '+esc(money(b.travel_cents))+' resta invariato.</p>':!b?'<div class="notice">Pagamento: contanti alla festa. Potrai segnare l’incasso dopo averlo ricevuto.</div>':"")+'<h3>Richieste del cliente</h3>'+editorArea("songs","Preferenze musicali",b?.songs)+editorArea("notes","Note aggiuntive",b?.notes)+'<div class="notice error" id="editor-error" role="alert" hidden></div><div class="editor-actions"><button type="button" class="button secondary" data-editor-cancel>Annulla</button><button type="submit" class="button primary">'+(b?"Salva modifiche":"Conferma prenotazione")+'</button></div></form></div>';
 const f=$("#booking-editor-form"),e=f.elements,dialogError=$("#editor-error");
 const updateDates=()=>{const date=e.date.value,start=e.start.value,end=e.end.value,el=$("#editor-days");let dates=date?[date]:[];if(date&&end<start)dates.push(nextDay(date));const conflict=dates.some(day=>days[day]&&days[day].booking_id!==b?.id);el.textContent=conflict?"Una giornata risulta già occupata. Scegli un'altra data.":dates.length===2?"Riserva anche "+dateLabel(dates[1])+".":"Riserva tutta la giornata selezionata.";el.classList.toggle("error",conflict);return conflict};
 f.addEventListener("input",updateDates);f.addEventListener("change",ev=>{if(ev.target.name==="package_id"&&!paid){const p=settings.packages.find(x=>x.id===e.package_id.value);if(p)e.price.value=(p.price_cents/100).toFixed(2)}updateDates()});
 d.querySelector(".cm-dialog-close").onclick=closeBookingEditor;d.querySelector("[data-editor-cancel]").onclick=closeBookingEditor;d.oncancel=ev=>{ev.preventDefault();if(!working)closeBookingEditor()};
 f.onsubmit=async ev=>{ev.preventDefault();if(working||generation!==sessionGeneration)return;const issue=formIssue(f);if(issue)return showError(dialogError,issue);if(e.start.value===e.end.value)return showError(dialogError,"Scegli due orari differenti.");if(updateDates())return showError(dialogError,"Una giornata risulta già occupata.");const payload={id,create:!b,date:e.date.value,start:e.start.value,end:e.end.value,first:e.first.value.trim(),last:e.last.value.trim(),email:e.email.value.trim(),phone:e.phone.value.trim(),type:e.type.value.trim(),address:e.address.value.trim(),venue:e.venue.value.trim(),guests:e.guests.value?Number(e.guests.value):null,songs:e.songs.value,notes:e.notes.value,package_id:e.package_id.value,base_cents:Math.round(Number(e.price.value)*100)};
   const btn=f.querySelector("[type=submit]");working=true;btn.disabled=true;d.querySelector("[data-editor-cancel]").disabled=true;d.querySelector(".cm-dialog-close").disabled=true;btn.textContent="Salvataggio…";showError(dialogError,"");
   try{const result=await admin("save_booking",payload);if(generation!==sessionGeneration)return;closeBookingEditor();selectedBooking=result.id;$("#search").value="";$("#filter").value="all";$("#period").value="all";view="bookings";await refresh();success(b?"Prenotazione modificata.":"Prenotazione registrata.")}
   catch(err){if(dialogError.isConnected)showError(dialogError,err.message);else fail(err)}
   finally{working=false;if(btn.isConnected){btn.disabled=false;d.querySelector("[data-editor-cancel]").disabled=false;d.querySelector(".cm-dialog-close").disabled=false;btn.textContent=b?"Salva modifiche":"Conferma prenotazione"}}
 };
 updateDates();d.showModal();document.documentElement.classList.add("cm-modal-open");enhanceSelects();
}
document.querySelector("#manager").addEventListener("click",async ev=>{
 if(ev.target.closest("[data-new-booking]")){if(settingsDirty){notifyToast("Salva prima le modifiche alle impostazioni.","info");return;}openBookingEditor()}
 if(ev.target.closest("[data-edit-booking]")){const b=bookings.find(x=>x.id===selectedBooking);if(b)openBookingEditor(b)}
 if(ev.target.closest("[data-single-pdf]")){const b=bookings.find(x=>x.id===selectedBooking);if(b)try{await saveBookingPdf(b)}catch(e){fail("Non riesco a creare il PDF.")}}
 const exportBtn=ev.target.closest("[data-export-pdf]");if(exportBtn&&!exportBtn.disabled){const rows=filteredBookings();exportBtn.disabled=true;try{await saveArchivePdf(rows);success("Report PDF generato.")}catch{fail("Non riesco a creare il PDF.")}finally{exportBtn.disabled=false}}
});
function romeMonth(instant){if(!instant)return "";const p=Object.fromEntries(new Intl.DateTimeFormat("it-IT",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit"}).formatToParts(new Date(instant)).map(x=>[x.type,x.value]));return p.year+"-"+p.month+"-01"}
function renderEventStats(active,upcoming,paid,cash){
 const first=today(),last=Array.from({length:6}).reduce(d=>nextDay(d),first),week=active.filter(b=>b.event_date<=last&&(b.event_date>=first||b.end_next_day&&nextDay(b.event_date)>=first)).sort((a,b)=>a.event_date.localeCompare(b.event_date)),weekEl=$("#week-reminders");
 weekEl.innerHTML='<div class="week-heading"><div><h2>Prossimi 7 giorni</h2><p class="muted">'+esc(dateLabel(first))+' – '+esc(dateLabel(last))+'</p></div><span class="week-count">'+week.length+'</span></div>'+(week.length?'<div class="week-events">'+week.map(overviewItem).join("")+'</div>':'<p class="muted week-empty">Nessun evento nei prossimi sette giorni.</p>');
 const months=Array.from({length:6},(_,i)=>monthShift(monthOf(),i-5)),vals=months.map(m=>paid.filter(b=>romeMonth(b.paid_at)===m).reduce((n,b)=>n+netPaid(b),0)),max=Math.max(1,...vals),current=months.at(-1),due=cash.reduce((n,b)=>n+b.total_cents-(b.discount_cents||0),0);
 $("#monthly-stats").innerHTML='<div class="stats-heading"><div><h2>Andamento degli incassi</h2><p class="muted">Incassi meno rimborsi per mese di pagamento · ultimi 6 mesi</p></div><div class="stats-total"><small>Questo mese</small><strong>'+esc(money(vals.at(-1)))+'</strong></div></div><div class="monthly-bars">'+months.map((m,i)=>'<div class="month-bar"><strong>'+esc(money(vals[i]))+'</strong><div class="month-track"><div style="height:'+(vals[i]/max*100)+'%"></div></div><span>'+esc(new Intl.DateTimeFormat("it-IT",{month:"short",year:"2-digit",timeZone:"UTC"}).format(localDate(m)))+'</span></div>').join("")+'</div><div class="stats-foot"><span>Da incassare (tutti gli eventi)</span><strong>'+esc(money(due))+'</strong></div>';
}
openSession();


// V12: Resend history, scheduled event notifications and manual re-send.
const MAIL_NAMES={confirmation:"Conferma prenotazione",payment:"Pagamento approvato",modified:"Modifica prenotazione",cancelled:"Annullamento",reminder7:"Promemoria 7 giorni",reminder48:"Promemoria DJ · 48 ore",reminder24:"Promemoria 24 ore",resend:"Conferma reinviata",test:"Verifica collegamento",review:"Richiesta recensione"};
const MAIL_STATES={queued:["In coda","pending"],sending:["Invio in corso","pending"],sent:["Inviata a Resend","paid"],failed:["Errore","cancelled"],skipped:["Non inviata","cancelled"]};
async function mailApi(action,payload={}){
 const generation=sessionGeneration;
 const {data,error}=await authClient.auth.getSession();
 if(error||!data.session||generation!==sessionGeneration)throw new Error("Sessione terminata.");
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 try{
 const r=await fetch(CONFIG.url+"/functions/v1/dj-email",{method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json","apikey":CONFIG.key,Authorization:"Bearer "+data.session.access_token},body:JSON.stringify({action,...payload})});
 const result=await r.json().catch(()=>({}));
 if(generation!==sessionGeneration)throw new Error("Sessione terminata.");
 if(!r.ok||result.error)throw new Error(result.error||"Servizio e-mail non disponibile.");
 return result;
 }finally{clearTimeout(timer)}
}
const DELIVERY_STATES={sent:["Inviata · non verificata","pending"],delivered:["Consegnata","paid"],delivery_delayed:["In ritardo","pending"],bounced:["Respinta","cancelled"],failed:["Non consegnata","cancelled"],suppressed:["Soppressa","cancelled"],complained:["Segnalata","cancelled"]};
function emailRows(rows,global=false){
 if(!rows.length)return '<div class="mail-empty"><strong>Nessun invio registrato</strong><small>Le nuove notifiche appariranno qui.</small></div>';
 return '<div class="mail-list">'+rows.map(j=>{
   const b=bookings.find(x=>x.id===j.booking_id),[label,cls]=(j.delivery_status&&DELIVERY_STATES[j.delivery_status])||MAIL_STATES[j.status]||["In attesa","pending"];
   const target=j.audience==="admin"?"Tu":"Cliente",when=j.sent_at||j.created_at;
   return '<div class="mail-row"><div class="mail-row-icon">✉</div><div class="mail-row-copy"><strong>'+esc(MAIL_NAMES[j.kind]||j.kind)+'</strong><span>'+esc(target+(global&&b?" · "+b.code+" · "+b.first_name+" "+b.last_name:""))+'</span><small>'+esc(fmtTimestamp(when))+(j.last_error?" · "+esc(j.last_error):"")+'</small></div><span class="pill '+cls+'">'+esc(label)+'</span>'+(global&&b?'<button type="button" class="button secondary small mail-open" data-open="'+esc(b.id)+'">Apri →</button>':"")+'</div>';
 }).join("")+'</div>';
}
let mailLoad=0,bookingMailLoad=0;
async function renderEmails(){
 const el=$("#email-console"),load=++mailLoad,generation=sessionGeneration;
 if(!el||!accessToken)return;
 el.innerHTML='<div class="mail-section-heading"><div><h2>Storico delle e-mail</h2><p class="muted">Ultimi 100 invii e notifiche pianificate.</p></div><button type="button" class="button secondary small" data-email-refresh>↻ Aggiorna</button></div><p class="muted">Caricamento…</p>';
 try{
   const data=await mailApi("history");
   if(load!==mailLoad||generation!==sessionGeneration||view!=="emails")return;
   const rows=data.rows||[],sent=rows.filter(x=>x.delivery_status==="delivered").length,pending=rows.filter(x=>["queued","sending"].includes(x.status)||x.status==="sent"&&!["delivered","bounced","failed","suppressed","complained"].includes(x.delivery_status)).length,failed=rows.filter(x=>x.status==="failed"||["bounced","failed","suppressed","complained"].includes(x.delivery_status)).length;
   el.innerHTML='<div class="mail-section-heading"><div><h2>Storico delle e-mail</h2><p class="muted">Ultimi 100 invii e notifiche pianificate.</p></div><button type="button" class="button secondary small" data-email-refresh>↻ Aggiorna</button></div><div class="mail-status"><div><strong>Resend</strong><p>'+ (data.configured?"Collegamento configurato · invio automatico":"Configurazione incompleta")+'</p></div><span class="pill '+(data.configured?"paid":"pending")+'">'+(data.configured?"Configurato":"Da verificare")+'</span></div><div class="mail-stats"><div><small>Consegnate</small><strong>'+sent+'</strong></div><div><small>In attesa</small><strong>'+pending+'</strong></div><div><small>Errori</small><strong>'+failed+'</strong></div></div><div class="mail-schedule"><h3>Promemoria programmati</h3><div><span>7 giorni prima</span><strong>Cliente</strong></div><div><span>48 ore prima</span><strong>Tu</strong></div><div><span>24 ore prima</span><strong>Cliente</strong></div><div><span>Giorno dopo l’evento</span><strong>Recensione al cliente</strong></div></div><div class="mail-section-heading"><h3>Attività</h3><small class="muted">Consegnata = accettata dal server di posta; non indica la lettura.</small></div>'+'<div class="notice">'+(data.delivery_mode==="polling"?"Controllo automatico della consegna attivo.":data.delivery_mode==="webhook"?"Webhook Resend attivo.":data.webhook_secret_ready?"Webhook configurato: in attesa di eventi.":data.delivery_mode==="webhook_required"?"Per verificare le consegne devi collegare il webhook Resend.":"Verifica del collegamento alle consegne in corso.")+'</div>'+emailRows(rows,true);
 }catch(e){if(load===mailLoad&&generation===sessionGeneration&&view==="emails")el.innerHTML='<div class="mail-section-heading"><h2>Storico delle e-mail</h2><button type="button" class="button secondary small" data-email-refresh>Riprova</button></div><div class="notice error">'+esc(e.message)+'</div>'}
}
async function loadBookingEmails(id){
 const load=++bookingMailLoad,generation=sessionGeneration,el=$("#booking-email-history");
 if(!el)return;
 el.innerHTML='<p class="muted">Caricamento…</p>';
 try{
   const data=await mailApi("history",{booking_id:id});
   if(load!==bookingMailLoad||generation!==sessionGeneration||selectedBooking!==id||el!==$("#booking-email-history"))return;
   el.innerHTML=emailRows(data.rows||[]);
 }catch(e){if(load===bookingMailLoad&&generation===sessionGeneration&&el===$("#booking-email-history"))el.innerHTML='<p class="muted">'+esc(e.message)+'</p>'}
}
$("#manager").addEventListener("click",async e=>{
 if(e.target.closest("[data-email-view]")){await switchView("emails");return;}
 if(e.target.closest("[data-email-refresh]")){renderEmails();return;}
 if(e.target.closest("[data-email-booking-refresh]")){if(selectedBooking)loadBookingEmails(selectedBooking);return;}
 const button=e.target.closest("[data-email-resend]");
 if(!button||working)return;
 const b=bookings.find(x=>x.id===selectedBooking),generation=sessionGeneration;
 if(!b)return;
 if(!await askConfirm({title:"Reinviare la conferma?",message:"Il cliente riceverà una nuova e-mail con i dati aggiornati della festa.",detail:b.email,label:"Reinvia e-mail",cancelLabel:"Annulla"})||generation!==sessionGeneration)return;
 working=true;button.disabled=true;
 try{await mailApi("resend",{booking_id:b.id});success("Conferma in coda. Verrà inviata automaticamente.");if(selectedBooking===b.id)loadBookingEmails(b.id)}catch(err){fail(err)}finally{working=false;button.disabled=false}
});



// V14 refund history and explicit recording of already executed refunds.
let refundLoad=0;
async function loadRefundHistory(id){
 const el=$("#refund-history"),seq=++refundLoad,generation=sessionGeneration;
 if(!el)return;el.innerHTML='<p class="muted">Caricamento rimborsi…</p>';
 try{const r=await admin("refund_history",{id});if(seq!==refundLoad||generation!==sessionGeneration||selectedBooking!==id||el!==$("#refund-history"))return;
 const labels={succeeded:"Eseguito",pending:"In elaborazione",requires_action:"In attesa",failed:"Non riuscito",canceled:"Annullato"};
 el.innerHTML=r.rows?.length?'<div class="mail-list">'+r.rows.map(x=>'<div class="mail-row"><div class="mail-row-copy"><strong>'+esc(money(x.amount_cents))+' · '+esc(labels[x.status]||x.status)+'</strong><small>'+esc(fmtTimestamp(x.occurred_at)+(x.note?" · "+x.note:""))+'</small></div></div>').join("")+'</div>':'<p class="muted">Nessun movimento registrato.</p>';
 }catch(e){if(el.isConnected&&generation===sessionGeneration)el.textContent=e.message}
}
$("#manager").addEventListener("click",async e=>{
 const sync=e.target.closest("[data-refund-sync]"),cash=e.target.closest("[data-refund-cash]");
 if(!sync&&!cash||working)return;
 const b=bookings.find(x=>x.id===selectedBooking);if(!b)return;
 if(sync){await operation("refund_sync",{id:b.id},"Rimborsi sincronizzati da Stripe.");return;}
 let dialog=$("#cash-refund-dialog");
 if(!dialog){dialog=document.createElement("dialog");dialog.id="cash-refund-dialog";dialog.className="cm-dialog booking-editor";document.body.append(dialog);}
 const max=netPaid(b);
 dialog.innerHTML='<div class="editor-inner"><div class="editor-heading"><div><h2>Registra rimborso</h2><p class="muted">Contanti già restituiti al cliente. Non verrà effettuato alcun pagamento.</p></div><button class="cm-dialog-close" type="button" aria-label="Chiudi">×</button></div><form><label>Importo restituito (€)<input type="number" step="0.01" min="0.01" max="'+(max/100).toFixed(2)+'" required name="amount"></label><label>Nota (facoltativa)<textarea name="note" maxlength="300"></textarea></label><div class="editor-actions"><button type="button" class="button secondary" data-close>Chiudi</button><button type="submit" class="button primary">Registra rimborso</button></div></form></div>';
 const close=()=>{dialog.close();document.documentElement.classList.remove("cm-modal-open")};
 dialog.querySelector(".cm-dialog-close").onclick=close;dialog.querySelector("[data-close]").onclick=close;dialog.oncancel=()=>document.documentElement.classList.remove("cm-modal-open");
 const ref=crypto.randomUUID(),g=sessionGeneration;
 dialog.querySelector("form").onsubmit=async ev=>{ev.preventDefault();if(working||g!==sessionGeneration)return;const f=new FormData(ev.target),amount=Math.round(Number(f.get("amount"))*100);if(!Number.isInteger(amount)||amount<1||amount>max)return;const btn=ev.target.querySelector("[type=submit]");btn.disabled=true;const ok=await operation("refund_cash",{id:b.id,ref,amount_cents:amount,note:String(f.get("note")||"")},"Rimborso in contanti registrato.");if(ok)close();else btn.disabled=false;};
 dialog.showModal();document.documentElement.classList.add("cm-modal-open");
});

// V16 – private review dashboard. Tokens and recipient version never leave the server.
const REVIEW_CATEGORIES=[["reliability","Affidabilità"],["punctuality","Puntualità"],["entertainment","Intrattenimento"],["music","Musica"],["audio","Qualità audio"]];
let reviewLoad=0;
function reviewNumber(n){return n==null?"—":Number(n).toLocaleString("it-IT",{minimumFractionDigits:1,maximumFractionDigits:2});}
function reviewStars(n){const count=Math.max(0,Math.min(5,Math.round(Number(n)||0)));return '<span class="review-display-stars" aria-label="'+count+' su 5">'+'★'.repeat(count)+'<span class="faded">'+'★'.repeat(5-count)+'</span></span>';}
async function renderReviews(offset=0){
 const el=$("#reviews-console"),seq=++reviewLoad,generation=sessionGeneration;if(!el||!accessToken)return;
 const head='<div class="mail-section-heading"><div><h2>Le opinioni dei tuoi clienti</h2><p class="muted">Recensioni private, richieste automaticamente il giorno dopo la festa.</p></div><button type="button" class="button secondary small" data-review-page="0">↻ Aggiorna</button></div>';
 el.innerHTML=head+'<div class="loading-view"><span class="spinner"></span> Caricamento recensioni…</div>';
 try{const d=await mailApi("review_admin",{offset});if(seq!==reviewLoad||generation!==sessionGeneration||view!=="reviews")return;
 const rows=d.rows||[],total=Number(d.count)||0,requested=Number(d.requested)||0,avg=d.averages||{};
 el.innerHTML=head+'<div class="review-summary"><div class="review-stat"><span>Valutazione media</span><strong>'+esc(reviewNumber(avg.overall))+(total?' <small>/ 5 ★</small>':'')+'</strong></div><div class="review-stat"><span>Recensioni ricevute</span><strong>'+total+'</strong></div><div class="review-stat"><span>Inviti inviati</span><strong>'+requested+'</strong></div></div><h3>Valutazioni per categoria</h3><div class="review-averages">'+REVIEW_CATEGORIES.map(([key,label])=>'<div class="review-average"><span>'+esc(label)+'</span><strong>'+esc(reviewNumber(avg[key]))+(total?' / 5 ★':'')+'</strong></div>').join("")+'</div><div class="mail-section-heading"><h3>Recensioni ricevute</h3><span class="muted">'+total+' totali</span></div>'+(rows.length?'<div class="review-entries">'+rows.map(r=>{
 const mean=REVIEW_CATEGORIES.reduce((sum,[key])=>sum+Number(r[key]),0)/REVIEW_CATEGORIES.length;
 return '<article class="review-entry"><div class="review-entry-head"><div><h3>'+esc(r.first_name+" "+r.last_name)+'</h3><p class="muted">'+esc(dateLabel(r.event_date)+" · "+r.event_type+" · "+packageName(r))+'</p></div><span class="review-entry-score">★ '+esc(reviewNumber(mean))+' / 5</span></div><div class="review-entry-categories">'+REVIEW_CATEGORIES.map(([key,label])=>'<div class="review-entry-category"><span>'+esc(label)+'</span>'+reviewStars(r[key])+'</div>').join("")+'</div>'+(r.comment?'<div class="review-entry-comment">'+esc(r.comment)+'</div>':'<p class="muted">Nessun commento aggiuntivo.</p>')+'<div class="review-entry-footer"><small class="muted">Ricevuta: '+esc(fmtTimestamp(r.submitted_at))+'</small><button type="button" class="button secondary small" data-open="'+esc(r.booking_id)+'">Apri prenotazione →</button></div></article>';
 }).join("")+'</div>':'<div class="review-empty"><div class="review-empty-mark" aria-hidden="true">☆</div><h3>Non hai ancora ricevuto recensioni</h3><p class="muted">Qui troverai le stelle e i commenti dei clienti dopo le loro feste.</p></div>')+(total>50?'<div class="review-paging"><button type="button" class="button secondary small" data-review-page="'+Math.max(0,offset-50)+'" '+(offset===0?'disabled':'')+'>← Precedenti</button><span class="muted">'+(offset+1)+'–'+Math.min(offset+50,total)+' di '+total+'</span><button type="button" class="button secondary small" data-review-page="'+(offset+50)+'" '+(offset+50>=total?'disabled':'')+'>Successive →</button></div>':'');
 }catch(e){if(seq===reviewLoad&&generation===sessionGeneration&&view==="reviews")el.innerHTML=head+'<div class="notice error">'+esc(e.message)+'</div>';}
}
$("#reviews-console").addEventListener("click",e=>{const btn=e.target.closest("[data-review-page]");if(btn&&!btn.disabled)renderReviews(Number(btn.dataset.reviewPage)||0);});
