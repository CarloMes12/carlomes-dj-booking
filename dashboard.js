"use strict";
let accessToken="",bookings=[],days={},settings=null,month=monthOf(),selected=today(),working=false,view="overview",selectedBooking="",settingsDirty=false;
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
 accessToken="";bookings=[];days={};settings=null;settingsDirty=false;selectedBooking="";working=false;
 $("#manager").hidden=true;$("#logout").hidden=true;$("#session-loading").hidden=true;$("#login").hidden=false;
 for(const id of ["#bookings","#booking-detail","#day-detail","#settings-form","#upcoming","#metrics","#services","#package-chart","#admin-calendar"])$(id)?.replaceChildren();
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

function fail(e){showError(adminSuccess,"");showError(adminError,e?.message||String(e))}
function success(m){showError(adminError,"");showError(adminSuccess,m);setTimeout(()=>{if(adminSuccess.textContent===m)showError(adminSuccess,"")},4500)}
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
const VIEWS={overview:["Regia eventi","Organizza le tue feste, controlla prenotazioni e incassi."],bookings:["Prenotazioni","Tutti i clienti e ogni dettaglio dei tuoi eventi."],calendar:["Calendario","Gestisci le giornate disponibili e quelle bloccate."],settings:["Impostazioni","Personalizza pacchetti, prezzi e pagamenti."]};
function switchView(name,force=false){if(!VIEWS[name])return;if(!force&&view==="settings"&&settingsDirty&&name!==view&&!confirm("Hai modifiche alle impostazioni non salvate. Uscire senza salvarle?"))return;view=name;if(name!=="settings")settingsDirty=false;document.querySelectorAll(".manager-view").forEach(s=>s.hidden=s.id!=="view-"+name);document.querySelectorAll("[data-view]").forEach(b=>{b.classList.toggle("active",b.dataset.view===name);b.setAttribute("aria-current",b.dataset.view===name?"page":"false")});$("#view-title").textContent=VIEWS[name][0];$("#view-description").textContent=VIEWS[name][1];if(name==="overview")renderOverview();if(name==="bookings"){renderBookings();renderDetails()}if(name==="calendar")renderCalendar();if(name==="settings"&&!settingsDirty)renderSettings();enhanceSelects();if(!force)window.scrollTo({top:0,behavior:"instant"})}
document.querySelector(".manager-nav").onclick=e=>{const b=e.target.closest("[data-view]");if(b)switchView(b.dataset.view)};
$("#login-form").addEventListener("submit",async e=>{
 e.preventDefault();showError(adminError,"");const btn=e.target.querySelector('button[type="submit"]');btn.disabled=true;btn.textContent="Accesso…";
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
 sessionGeneration++;clearPrivateView();showError(adminError,"");showError(adminSuccess,"");
 try{const {error}=await authClient.auth.signOut({scope:"local"});if(error)throw error;}catch{authStorage.removeItem(AUTH_KEY);fail("Sei disconnesso da questo browser. Non è stato possibile confermare la revoca della sessione sul server.");}
};
async function refresh(first=false,generation=sessionGeneration){if(!first)showError(adminError,"");const data=await admin("list");if(generation!==sessionGeneration)throw new Error("Sessione terminata.");bookings=data.bookings;days=Object.fromEntries(data.days.map(d=>[d.day,d]));settings=data.settings;$("#total-count").textContent=bookings.length;$("#sync-label").textContent="Aggiornato alle "+new Intl.DateTimeFormat("it-IT",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Rome"}).format(new Date());if(!first)switchView(view,true);return data}
$("#refresh").onclick=async()=>{if(settingsDirty&&!confirm("Aggiornare e perdere le modifiche non salvate?"))return;settingsDirty=false;try{await refresh()}catch(e){fail(e)}};
function packageName(b){return PACKAGES.find(p=>p.id===b.package_id)?.name||b.package_id}
function status(b){if(b.status==="cancelled"||b.status==="payment_failed")return ["Annullata / non pagata","cancelled"];if(b.payment_state==="test_paid")return ["TEST – non incassato","pending"];if(b.payment_state==="paid")return ["Pagata","paid"];if(b.payment==="cash"&&b.status==="confirmed")return ["Contanti da incassare","cash"];return ["In verifica","pending"]}
function badge(b){const [label,cls]=status(b);return '<span class="pill '+cls+'">'+label+'</span>'}
function eventState(b){return {new:"Da organizzare",ready:"Organizzato",completed:"Completato"}[b.event_state]||"Da organizzare"}
function duration(b){let a=String(b.start_time).split(":").map(Number),z=String(b.end_time).split(":").map(Number);let n=z[0]*60+z[1]-a[0]*60-a[1];if(n<0)n+=1440;return Math.floor(n/60)+" h"+(n%60?" "+n%60+" min":"")}
function overviewItem(b){return '<button type="button" class="upcoming-item" data-open="'+esc(b.id)+'"><div class="event-date"><strong>'+esc(b.event_date.slice(8))+'</strong><span>'+esc(new Intl.DateTimeFormat("it-IT",{month:"short",timeZone:"UTC"}).format(localDate(b.event_date)))+'</span></div><div class="event-info"><strong>'+esc(b.first_name+" "+b.last_name)+'</strong><span>'+esc(b.event_type+" · "+timeLabel(b))+'</span></div><div class="event-cost"><strong>'+esc(money(b.total_cents))+'</strong>'+badge(b)+'</div><span class="item-arrow">›</span></button>'}
function renderOverview(){if(!settings)return;
 const active=bookings.filter(b=>b.status==="confirmed"&&b.payment_state!=="test_paid");
 const paid=active.filter(b=>b.payment_state==="paid"),cash=active.filter(b=>b.payment==="cash"&&b.payment_state==="due"),upcoming=active.filter(b=>b.event_date>=today()).sort((a,b)=>a.event_date.localeCompare(b.event_date)),pending=bookings.filter(b=>["awaiting_payment","processing"].includes(b.status));
 $("#metrics").innerHTML=[["Prossimi eventi",upcoming.length,"#66c7ff"],["Incassato",money(paid.reduce((a,b)=>a+b.total_cents,0)),"#37dfac"],["Da incassare",money(cash.reduce((a,b)=>a+b.total_cents,0)),"#ffc85e"],["In verifica",pending.length,"#a5b9ff"]].map(([label,val,color])=>'<div class="metric" style="--metric-accent:'+color+'"><div class="metric-top">'+esc(label)+'<span></span></div><strong>'+esc(val)+'</strong></div>').join("");
 $("#upcoming").innerHTML=upcoming.length?upcoming.slice(0,7).map(overviewItem).join(""):'<div class="empty empty-large"><div class="empty-symbol">▣</div><h3>Nessuna festa in programma</h3><span class="muted">Le prossime prenotazioni appariranno qui.</span></div>';
 const service=(label,state,positive)=>'<div class="service-line"><span>'+label+'</span><span class="pill '+(positive?"paid":"pending")+'">'+state+'</span></div>';
 $("#services").innerHTML=service("Prenotazioni",settings.accepting_bookings?"Aperte":"Sospese",settings.accepting_bookings)+service("Contanti",settings.cash_enabled?"Attivo":"Disattivato",settings.cash_enabled)+service("Pagamento online",settings.stripe_ready&&settings.stripe_enabled?"Attivo":settings.stripe_enabled?"Stripe da collegare":"Disattivato",settings.stripe_ready&&settings.stripe_enabled)+service("Indirizzo festa","Inserimento manuale",true);
 $("#services").insertAdjacentHTML("beforeend",'<div class="service-help">'+(!settings.stripe_ready?'<p><strong>Stripe:</strong> pagamento online non ancora configurato; '+(settings.cash_enabled?'i contanti sono attivi.':'i contanti sono disattivati.')+'</p>':"")+'<button type="button" class="button secondary small" data-integration>Gestisci collegamenti →</button></div>');
 const total=active.length;$("#package-chart").innerHTML='<div class="chart-heading"><h3>Pacchetti prenotati</h3></div>'+PACKAGES.map(p=>{const count=active.filter(b=>b.package_id===p.id).length;return '<div class="package-chart-row"><div><span>'+esc(p.name)+'</span><strong>'+count+'</strong></div><div class="chart-track"><div style="width:'+(total?count/total*100:0)+'%;background:'+p.color+'"></div></div></div>'}).join("");
}
function filteredBookings(){const q=$("#search").value.trim().toLowerCase(),f=$("#filter").value,period=$("#period").value;return bookings.filter(b=>{
 if(period==="upcoming"&&b.event_date<today()||period==="past"&&b.event_date>=today())return false;
 if(q&&![b.first_name,b.last_name,b.email,b.phone,b.code,b.address,b.venue,b.event_type,b.province].join(" ").toLowerCase().includes(q))return false;
 return f==="all"||f==="cash"&&b.payment==="cash"&&b.payment_state==="due"&&b.status==="confirmed"||f==="paid"&&b.payment_state==="paid"||f==="pending"&&["awaiting_payment","processing"].includes(b.status)||f==="cancelled"&&["cancelled","payment_failed"].includes(b.status)
 }).sort((a,b)=>period==="upcoming"?a.event_date.localeCompare(b.event_date):b.event_date.localeCompare(a.event_date))}
function renderBookings(){if(!accessToken)return;const filtered=filteredBookings();$("#results-count").textContent=filtered.length+" "+(filtered.length===1?"prenotazione":"prenotazioni");$("#bookings").innerHTML=filtered.length?filtered.map(b=>'<button type="button" data-open="'+esc(b.id)+'" class="booking-item '+(selectedBooking===b.id?"active":"")+'"><div class="booking-item-top"><div><strong>'+esc(b.first_name+" "+b.last_name)+'</strong><small>'+esc(b.code+" · "+b.event_type)+'</small></div><strong>'+esc(money(b.total_cents))+'</strong></div><div class="booking-item-bottom"><span>'+esc(dateLabel(b.event_date))+'</span>'+badge(b)+'</div></button>').join(""):'<div class="empty empty-large"><div class="empty-symbol">☷</div><h3>Nessuna prenotazione</h3><span class="muted">Non ci sono risultati con questi filtri.</span></div>'}
$("#filter").onchange=renderBookings;$("#period").onchange=renderBookings;$("#search").oninput=renderBookings;
function info(label,value){return '<div class="detail-field"><span>'+esc(label)+'</span><strong>'+esc(value||"—")+'</strong></div>'}
function fmtTimestamp(v){return v?new Intl.DateTimeFormat("it-IT",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Rome"}).format(new Date(v)):"—"}
function renderDetails(){const b=bookings.find(x=>x.id===selectedBooking),el=$("#booking-detail");if(!b){el.innerHTML='<div class="empty empty-large"><div class="empty-symbol">♫</div><h3>Dettagli della festa</h3><span class="muted">Seleziona una prenotazione dall’archivio.</span></div>';return}
 const cancelled=["cancelled","payment_failed"].includes(b.status);el.innerHTML='<div class="detail-header"><div><span class="eyebrow">'+esc(b.code)+'</span><h2>'+esc(b.first_name+" "+b.last_name)+'</h2><p class="muted">'+esc(packageName(b))+'</p></div>'+badge(b)+'</div><div class="event-banner"><span>'+esc(dateLabel(b.event_date))+'</span><strong>'+esc(timeLabel(b))+'</strong><small>'+esc(duration(b)+" · "+eventState(b))+'</small></div><h3>Evento</h3><div class="detail-grid">'+info("Tipologia",b.event_type)+info("Invitati",b.guests?String(b.guests):"Non indicati")+info("Locale",b.venue)+info("Indirizzo",b.address)+info("Prenotazione ricevuta",fmtTimestamp(b.created_at))+'</div><div class="card-actions"><button type="button" class="button secondary small" data-copy="'+esc(b.address)+'">Copia indirizzo</button></div><h3>Contatti</h3><div class="detail-grid">'+info("E-mail",b.email)+info("Telefono",b.phone)+'</div><div class="card-actions"><a class="button secondary small" href="mailto:'+encodeURIComponent(b.email)+'">Scrivi e-mail</a><a class="button secondary small" href="tel:'+esc(b.phone.replace(/[^+\d]/g,""))+'">Chiama cliente</a><button class="button secondary small" data-copy="'+esc(b.email+" · "+b.phone)+'" type="button">Copia contatti</button></div><h3>Pagamenti</h3><div class="summary-card">'+info("Pacchetto",money(b.base_cents))+(b.travel_cents>0?info("Supplemento storico",money(b.travel_cents)):"")+info("Metodo",b.payment==="cash"?"Contanti alla festa":"Stripe online")+info("Incassato il",fmtTimestamp(b.paid_at))+'<div class="total">Totale <strong>'+esc(money(b.total_cents))+'</strong></div></div>'+(b.payment==="cash"&&b.status==="confirmed"&&b.payment_state==="due"?'<div class="card-actions"><button class="button primary small" data-op="paid">Segna incassato</button><button class="button danger small" data-op="cancel">Annulla prenotazione</button></div>':"")+'<h3>Richieste del cliente</h3><div class="detail-note"><span>Preferenze musicali</span><p>'+esc(b.songs||"Nessuna preferenza")+'</p></div><div class="detail-note"><span>Note aggiuntive</span><p>'+esc(b.notes||"Nessuna nota")+'</p></div><h3>Organizzazione interna</h3><form id="internal-form"><label>Stato evento<select name="event_state"><option value="new" '+(b.event_state==="new"?"selected":"")+'>Da organizzare</option><option value="ready" '+(b.event_state==="ready"?"selected":"")+'>Organizzato</option><option value="completed" '+(b.event_state==="completed"?"selected":"")+'>Completato</option></select></label><label>Note private<textarea name="admin_note" maxlength="2000" placeholder="Attrezzatura, contatti del locale, accordi…">'+esc(b.admin_note||"")+'</textarea></label><button type="submit" class="button secondary small">Salva organizzazione</button></form>';
}
function openBooking(id){if(view==="settings"&&settingsDirty&&!confirm("Uscire senza salvare le impostazioni?"))return;settingsDirty=false;selectedBooking=id;$("#search").value="";$("#filter").value="all";$("#period").value="all";switchView("bookings",true);if(innerWidth<900)$("#booking-detail").scrollIntoView({behavior:"smooth",block:"start"})}
$("#manager").addEventListener("click",e=>{const b=e.target.closest("[data-open]");if(b)openBooking(b.dataset.open);if(e.target.closest("[data-integration]")){switchView("settings");$("#integrations")?.scrollIntoView({block:"start",behavior:"smooth"})}});
$("#booking-detail").onclick=async e=>{const b=e.target.closest("[data-op]"),copy=e.target.closest("[data-copy]");if(copy){try{await navigator.clipboard.writeText(copy.dataset.copy);success("Contatti copiati.")}catch{fail("Non riesco a copiare i contatti.")}}if(!b)return;const msg=b.dataset.op==="paid"?"Confermi di aver ricevuto il pagamento in contanti?":"Annullare questa prenotazione e liberare la giornata?";if(confirm(msg))await operation(b.dataset.op,{id:selectedBooking},"Prenotazione aggiornata.")};
$("#booking-detail").addEventListener("submit",async e=>{if(e.target.id!=="internal-form")return;e.preventDefault();const f=new FormData(e.target);await operation("details",{id:selectedBooking,event_state:f.get("event_state"),admin_note:f.get("admin_note")},"Organizzazione salvata.")});
function renderCalendar(){const states=Object.fromEntries(Object.entries(days).map(([k,d])=>[k,d.kind==="manual"?"blocked":bookings.some(b=>b.id===d.booking_id&&["awaiting_payment","processing"].includes(b.status))?"pending":"reserved"]));$("#admin-calendar").innerHTML=calendar(month,selected,states,{admin:true});const el=$("#day-detail"),d=days[selected];
 let h='<p class="eyebrow">GIORNATA SELEZIONATA</p><h2>'+esc(dateLabel(selected))+'</h2>';
 if(d?.kind==="manual"){h+='<div class="notice">Blocco manuale</div><p class="muted">'+esc(d.reason||"Nessun motivo indicato")+'</p><button class="button secondary" data-do="unblock">Sblocca giornata</button>'}
 else if(d){const b=bookings.find(x=>x.id===d.booking_id);h+='<div class="notice">Giornata riservata</div>'+(b?'<div class="day-event"><strong>'+esc(b.first_name+" "+b.last_name)+'</strong><p>'+esc(timeLabel(b))+'</p>'+badge(b)+'</div><button class="button primary" data-open="'+esc(b.id)+'">Apri prenotazione →</button>':"")}
 else if(selected<today()){h+='<p class="muted">Data passata.</p>'}
 else h+='<div class="notice success">Giornata disponibile</div><form id="block-form"><label>Motivo del blocco (privato)<input name="reason" maxlength="150" placeholder="Es. vacanza o impegno personale"></label><button class="button secondary" type="submit">Blocca tutta la giornata</button></form>';el.innerHTML=h;
}
$("#admin-calendar").onclick=e=>{const m=e.target.closest("[data-month]"),d=e.target.closest("[data-date]");if(m){month=monthShift(month,Number(m.dataset.month));selected=month===monthOf()?today():month;renderCalendar()}if(d){selected=d.dataset.date;renderCalendar()}};
$("#day-detail").addEventListener("submit",async e=>{e.preventDefault();await operation("block",{date:selected,reason:new FormData(e.target).get("reason")},"Giornata bloccata.")});
$("#day-detail").onclick=async e=>{if(e.target.closest("[data-do=unblock]"))await operation("unblock",{date:selected},"Giornata sbloccata.")};
function toggle(label,description,name,checked){return '<label class="toggle-row"><span><strong>'+esc(label)+'</strong><small>'+esc(description)+'</small></span><input class="switch-input" name="'+esc(name)+'" type="checkbox" '+(checked?"checked":"")+'><span class="switch-track" aria-hidden="true"></span></label>'}
function integrationCard(s){
 const secretUrl="https://supabase.com/dashboard/project/cnpvpkzjpdwpfdppbjqf/functions/secrets";
 return '<section class="wizard-panel settings-section" id="integrations"><div class="section-title"><h2>Collegamento Stripe</h2></div><div class="integration-item"><div><h3>Pagamento online</h3><span class="pill '+(s.stripe_ready?"paid":"pending")+'">'+(s.stripe_ready?"Attivo":"Da collegare")+'</span></div><p class="muted">'+(s.stripe_ready?"I pagamenti vengono confermati soltanto dopo la verifica di Stripe.":"Per accettare pagamenti reali servono la chiave live dell’account Stripe autorizzato e il segreto del webhook di questo progetto. Nel frattempo i contanti funzionano.")+'</p><div class="card-actions"><a class="button secondary small" target="_blank" rel="noopener noreferrer" href="https://dashboard.stripe.com/">Apri Stripe ↗</a><a class="button secondary small" href="'+secretUrl+'" target="_blank" rel="noopener noreferrer">Apri Secrets su Supabase ↗</a></div></div></section>' 
}
function renderSettings(){if(!settings)return;const s=settings;settingsDirty=false;$("#settings-form").innerHTML='<div class="wizard-panel settings-section"><div class="section-title"><h2>Disponibilità del servizio</h2><p class="muted">Sospendi o riapri le nuove prenotazioni senza perdere gli eventi esistenti.</p></div>'+toggle("Accetta prenotazioni","Quando è disattivato, i clienti non possono confermare nuovi eventi.","accepting_bookings",s.accepting_bookings)+'<label>Messaggio per i clienti (facoltativo)<input name="booking_notice" maxlength="240" value="'+esc(s.booking_notice||"")+'" placeholder="Es. Contattami per informazioni sugli eventi estivi."></label></div><div class="wizard-panel settings-section"><div class="section-title"><h2>Pacchetti e prezzi</h2><p class="muted">Tutti i prezzi si aggiornano sul sito cliente. Le prenotazioni esistenti non vengono modificate.</p></div><div class="settings-packages">'+PACKAGES.map(p=>{const x=s.packages.find(y=>y.id===p.id);return '<div class="settings-package" style="--accent:'+p.color+'"><h3>'+esc(p.name)+'</h3><p class="muted">'+esc(p.desc)+'</p><label>Prezzo (€)<input name="price_'+p.id+'" type="number" step="0.01" min="1" max="10000" required value="'+(x.price_cents/100).toFixed(2)+'"></label>'+toggle("Pacchetto attivo","Mostralo ai clienti","enabled_"+p.id,x.enabled)+'</div>'}).join("")+'</div></div><section class="wizard-panel settings-section"><div class="section-title"><h2>Metodi di pagamento</h2><p class="muted">Scegli quali opzioni vengono offerte al cliente.</p></div>'+toggle("Contanti alla festa","Conferma immediata, incasso manuale.","cash_enabled",s.cash_enabled)+toggle("Pagamento online",s.stripe_ready?"Pagamento sicuro Stripe":"Stripe da configurare: non disponibile fino all’attivazione.","stripe_enabled",s.stripe_enabled)+'</section>'+integrationCard(s)+'<div class="settings-save"><div><strong id="settings-status">Impostazioni sincronizzate</strong><small>Le modifiche valgono per le nuove prenotazioni.</small></div><button type="submit" class="button primary" id="save-settings" disabled>Salva impostazioni</button></div>'}
$("#settings-form").oninput=()=>{settingsDirty=true;$("#settings-status").textContent="Modifiche da salvare";$("#save-settings").disabled=false};
$("#settings-form").onsubmit=async e=>{e.preventDefault();if(working)return;const f=new FormData(e.target);const val=n=>Math.round(Number(f.get(n))*100);const payload={revision:settings.revision,accepting_bookings:f.has("accepting_bookings"),cash_enabled:f.has("cash_enabled"),stripe_enabled:f.has("stripe_enabled"),booking_notice:f.get("booking_notice"),packages:PACKAGES.map(p=>({id:p.id,enabled:f.has("enabled_"+p.id),price_cents:val("price_"+p.id)}))};if(payload.accepting_bookings&&(!payload.packages.some(p=>p.enabled)||!payload.cash_enabled&&(!payload.stripe_enabled||!settings.stripe_ready)))return fail("Lascia almeno un pacchetto e un metodo di pagamento disponibile, oppure sospendi le prenotazioni.");working=true;const btn=$("#save-settings");btn.disabled=true;btn.textContent="Salvataggio…";try{const r=await admin("settings",{settings:payload});settings=r.settings;settingsDirty=false;renderSettings();success("Impostazioni salvate. Il sito cliente è aggiornato.")}catch(e){fail(e);btn.disabled=false;btn.textContent="Salva impostazioni"}finally{working=false}};
async function operation(action,payload,message){if(working)return;working=true;showError(adminError,"");try{await admin(action,payload);await refresh();success(message)}catch(e){fail(e)}finally{working=false}}


function enhanceSelects(){
 document.querySelectorAll("select").forEach(select=>{
  if(select.closest(".custom-select")){const btn=select.parentElement.querySelector(".select-trigger span:first-child");if(btn)btn.textContent=select.selectedOptions[0]?.textContent;return}
  const wrapper=document.createElement("div");wrapper.className="custom-select";select.before(wrapper);wrapper.append(select);select.classList.add("select-original");select.tabIndex=-1;select.setAttribute("aria-hidden","true");
  const trigger=document.createElement("button");trigger.type="button";trigger.className="select-trigger";trigger.setAttribute("aria-haspopup","listbox");trigger.setAttribute("aria-expanded","false");trigger.innerHTML="<span></span><span>⌄</span>";wrapper.append(trigger);
  const list=document.createElement("div");list.className="select-options";list.setAttribute("role","listbox");list.hidden=true;wrapper.append(list);
  const update=()=>{trigger.firstElementChild.textContent=select.selectedOptions[0]?.textContent||"Seleziona";list.innerHTML=Array.from(select.options).map(o=>'<button type="button" role="option" aria-selected="'+o.selected+'" data-value="'+esc(o.value)+'">'+esc(o.textContent)+'<span>'+(o.selected?"✓":"")+'</span></button>').join("")};
  const close=()=>{list.hidden=true;trigger.setAttribute("aria-expanded","false")};
  update();trigger.onclick=()=>{document.querySelectorAll(".select-options").forEach(x=>{if(x!==list){x.hidden=true;x.previousElementSibling.setAttribute("aria-expanded","false")}});update();list.hidden=!list.hidden;trigger.setAttribute("aria-expanded",String(!list.hidden))};
  list.onclick=e=>{const b=e.target.closest("[data-value]");if(!b)return;select.value=b.dataset.value;update();close();trigger.focus();select.dispatchEvent(new Event("change",{bubbles:true}))};
  wrapper.onkeydown=e=>{if(e.key==="Escape"){close();trigger.focus()}if(e.key==="ArrowDown"){e.preventDefault();if(list.hidden){trigger.click();list.querySelector("button")?.focus()}else (document.activeElement?.nextElementSibling||list.querySelector("button"))?.focus()}if(e.key==="ArrowUp"&&!list.hidden){e.preventDefault();document.activeElement?.previousElementSibling?.focus()}};
 });
}
document.addEventListener("pointerdown",e=>document.querySelectorAll(".custom-select").forEach(w=>{if(!w.contains(e.target)){w.querySelector(".select-options").hidden=true;w.querySelector(".select-trigger").setAttribute("aria-expanded","false")}}));


openSession();
