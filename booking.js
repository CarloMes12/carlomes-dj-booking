"use strict";
const steps=["Data e ora","Dettagli","Pacchetto","Pagamento","Riepilogo"];
const content=$("#step-content"),nav=$("#nav"),next=$("#next"),back=$("#back"),error=$("#error");
const state={step:0,date:"",month:monthOf(),start:"18:00",end:"23:00",first:"",last:"",email:"",phone:"",type:"",custom:"",guests:"",venue:"",address:"",songs:"",notes:"",privacy:false,accept_terms:false,package:"",payment:"",token:crypto.randomUUID(),bookingId:crypto.randomUUID(),checkoutStarted:null};
const PENDING_KEY="carlomes.dj.checkout.v8";
let returnGeneration=0;
let clockSession=null;
let settings=null,blocked={},availabilityOK=false,loadingDays=false,requestSerial=0,busy=false;
const types=["Compleanno","Matrimonio","Festa privata","Festa scolastica","Festa di laurea","Evento aziendale","Sagra / evento pubblico","Altro"];
function currentPackage(){return PACKAGES.find(p=>p.id===state.package&&p.enabled!==false)}
function availablePayment(p){return p==="cash"?settings?.cash_enabled:p==="stripe"?settings?.stripe_enabled&&settings?.stripe_ready:false}
function fmt(c){return new Intl.NumberFormat("it-IT",{maximumFractionDigits:2}).format(c/100)}
function setSettings(c){if(settings&&settings.revision!==c.revision){state.accept_terms=false;state.privacy=false;}settings=c;for(const p of PACKAGES){const data=c.packages.find(x=>x.id===p.id);p.cents=data?.price_cents??p.cents;p.enabled=data?.enabled===true}if(state.package&&!currentPackage())state.package="";if(state.payment&&!availablePayment(state.payment))state.payment="";const open=c.accepting_bookings;$("#site-status").classList.toggle("closed",!open);$("#site-status").innerHTML='<span class="status-orb"></span><span>'+ (open?"Prenotazioni aperte":"Prenotazioni sospese")+'</span>';const msg=[!c.accepting_bookings?"Al momento le nuove prenotazioni sono sospese.":"",CUSTOMER_NOTICE].filter(Boolean).join(" ");showError($("#site-notice"),msg)}
async function loadSettings(){const c=await api("config");setSettings(c);return c}
function updateSide(){const aside=$("#live-summary");if(!aside)return;const p=currentPackage();aside.innerHTML='<div class="aside-head"><div class="summary-icon">♫</div><div><h3>La tua festa</h3><span class="muted">Riepilogo in tempo reale</span></div></div><div class="aside-line"><span>Data</span><strong>'+esc(state.date?dateLabel(state.date):"Da scegliere")+'</strong></div>'+(state.date?'<div class="aside-line"><span>Orario</span><strong>'+esc(state.start+" – "+state.end)+'</strong></div>'+(alternateDay()?'<div class="aside-line"><span>Fine evento</span><strong>'+esc(dateLabel(nextDay(state.date)))+'</strong></div>':""):"")+'<div class="aside-line"><span>Luogo</span><strong>'+esc(state.address.trim()||"Da scegliere")+'</strong></div><div class="aside-line"><span>Pacchetto</span><strong>'+esc(p?p.name:"Da scegliere")+'</strong></div><div class="live-total"><span>Totale</span><strong>'+esc(p?money(p.cents):"—")+'</strong></div>'; }
function paymentOption(method,total){
 const cash=method==="cash",enabled=availablePayment(method),selected=state.payment===method;
 const methods='<span class="pay-brands">'+[["card","Carte di credito / debito"],["apple","Apple Pay"],["google","Google Pay"],["paypal","PayPal"],["klarna","Klarna"],["satispay","Satispay"],["link","Link"]].map(([cls,label])=>'<span class="pay-brand '+cls+'">'+label+'</span>').join("")+'</span>';
 return '<button type="button" data-payment="'+method+'" class="payment-option '+(cash?"cash ":"")+(selected?"selected":"")+'" aria-pressed="'+selected+'" '+(!enabled?"disabled":"")+'><span class="payment-icon">'+(cash?"€":"▰")+'</span><span class="pay-body"><strong>'+(cash?"Contanti alla festa":"Pagamento online con Stripe")+'</strong><small>'+(enabled?cash?"Porta l’importo esatto: "+money(total):"Pagamento sicuro · scegli il metodo su Stripe":"Temporaneamente non disponibile")+'</small>'+(!cash&&enabled?methods+'<small class="pay-hint">I metodi effettivi dipendono da dispositivo e importo. Puoi inserire un codice sconto su Stripe.</small>':"")+'</span><span class="mark">✓</span></button>';
}

function alternateDay(){return state.end<state.start}
const timePattern=/^([01]\d|2[0-3]):[0-5]\d$/;
function calendarMarkup(){return calendar(state.month,state.date,blocked,{continuation:state.date&&alternateDay()?nextDay(state.date):""})}
function dateIssue(){
 if(!availabilityOK)return "Attendi la verifica del calendario.";
 if(!state.date)return "Seleziona la data di inizio della festa.";
 if(state.date<today()||blocked[state.date])return "La data selezionata non è disponibile. Scegline un'altra.";
 if(!timePattern.test(state.start)||!timePattern.test(state.end)||state.start===state.end)return "Scegli due orari diversi e validi.";
 if(alternateDay()&&blocked[nextDay(state.date)])return "La festa termina il giorno successivo, che non è disponibile. Modifica l'orario o scegli un'altra data.";
 return "";
}
const padTime=n=>String(n).padStart(2,"0");
function clockField(key,label){
 return '<div class="clock-field"><span id="clock-label-'+key+'" class="field-label">'+label+'</span><button type="button" class="clock-trigger" data-clock="'+key+'" aria-labelledby="clock-label-'+key+' clock-value-'+key+'" aria-expanded="false" aria-controls="clock-picker"><span id="clock-value-'+key+'" class="clock-value">'+esc(state[key])+'</span><span class="clock-chevron" aria-hidden="true">⌄</span></button></div>';
}
function clockMarkup(key){
 const title=key==="start"?"Ora di inizio":"Ora di fine";
 const wheel=(unit,num,label)=>'<div class="clock-wheel-group"><span class="clock-unit-label" id="clock-unit-'+unit+'">'+label+'</span><div class="clock-track"><div class="clock-wheel" id="clock-wheel-'+unit+'" data-unit="'+unit+'" role="listbox" aria-labelledby="clock-unit-'+unit+'" tabindex="0">'+Array.from({length:num},(_,i)=>'<button type="button" role="option" aria-selected="false" id="clock-'+unit+'-'+i+'" data-number="'+i+'" tabindex="-1">'+padTime(i)+'</button>').join("")+'</div></div></div>';
 return '<div class="clock-picker-head"><div><strong id="clock-picker-title">'+title+'</strong><span>Scorri o tocca i numeri</span></div><div class="clock-preview" id="clock-preview">'+esc(state[key])+'</div></div><div class="clock-wheels">'+wheel("hour",24,"Ore")+'<div class="clock-colon" aria-hidden="true">:</div>'+wheel("minute",60,"Minuti")+'</div><div class="clock-picker-actions"><button type="button" class="button secondary" id="clock-cancel">Annulla</button><button type="button" class="button primary" id="clock-apply">Conferma</button></div>';
}
function wheelIndex(el){
 const row=el.querySelector("[data-number]");return Math.max(0,Math.min(el.children.length-1,Math.round(el.scrollTop/(row?.offsetHeight||1))));
}
function syncClockWidget(){
 if(!clockSession)return;
 const picker=$("#clock-picker");if(!picker||picker.hidden)return;
 const parts=["hour","minute"].map(unit=>{
  const el=$("#clock-wheel-"+unit),value=wheelIndex(el);
  clockSession[unit]=value;
  el.setAttribute("aria-activedescendant","clock-"+unit+"-"+value);
  for(const item of el.children){const selected=Number(item.dataset.number)===value;item.classList.toggle("clock-selected",selected);item.setAttribute("aria-selected",String(selected))}
  return padTime(value);
 });
 $("#clock-preview").textContent=parts.join(":");
}
function setWheel(el,value){const row=el.querySelector("[data-number]");el.scrollTop=Math.max(0,Math.min(el.children.length-1,value))*(row?.offsetHeight||1);syncClockWidget()}
function openClock(key){
 if(clockSession?.key===key){closeClock(false,true);return}
 closeClock(false);
 const picker=$("#clock-picker"),trigger=content.querySelector('[data-clock="'+key+'"]');
 if(!picker||!trigger)return;
 const [hour,minute]=state[key].split(":").map(Number);
 clockSession={key,hour,minute};
 picker.innerHTML=clockMarkup(key);picker.hidden=false;trigger.setAttribute("aria-expanded","true");
 for(const unit of ["hour","minute"]){
  const el=$("#clock-wheel-"+unit);
  el.addEventListener("scroll",syncClockWidget,{passive:true});
  el.addEventListener("click",e=>{const btn=e.target.closest("[data-number]");if(btn)setWheel(el,Number(btn.dataset.number))});
  el.addEventListener("keydown",e=>{
   const cur=wheelIndex(el),delta={ArrowUp:-1,ArrowDown:1,PageUp:-5,PageDown:5}[e.key];
   if(delta!==undefined||e.key==="Home"||e.key==="End"){e.preventDefault();setWheel(el,e.key==="Home"?0:e.key==="End"?el.children.length-1:cur+delta);return}
   if(e.key==="Enter"||e.key===" "){e.preventDefault();closeClock(true,true)}
  });
 }
 // Reset both scrollers after layout; store the original values before sync events.
 $("#clock-wheel-hour").scrollTop=hour*($("#clock-wheel-hour [data-number]").offsetHeight);
 $("#clock-wheel-minute").scrollTop=minute*($("#clock-wheel-minute [data-number]").offsetHeight);
 syncClockWidget();
 $("#clock-cancel").onclick=()=>closeClock(false,true);
 $("#clock-apply").onclick=()=>closeClock(true,true);
 $("#clock-wheel-hour").focus({preventScroll:true});
}
function closeClock(apply=false,focus=false){
 if(!clockSession)return;
 const session=clockSession,picker=$("#clock-picker"),trigger=content.querySelector('[data-clock="'+session.key+'"]');
 if(apply&&picker&&!picker.hidden){syncClockWidget();state[session.key]=padTime(session.hour)+":"+padTime(session.minute)}
 clockSession=null;
 if(picker){picker.hidden=true;picker.innerHTML=""}
 if(trigger){trigger.setAttribute("aria-expanded","false");if(focus)trigger.focus({preventScroll:true})}
 if(apply){displayErr("");updateDateTime();renderCalendar()}
}
function renderCalendar(){const wrap=$("#calendar-wrap");if(wrap)wrap.innerHTML=calendarMarkup()}
function updateDateTime(){
 const display=$("#date-display"),overnight=$("#overnight"),reserved=$("#reserve-detail"),conflict=$("#time-conflict");
 if(!display)return;
 display.textContent=dateLabel(state.date);
 for(const key of ["start","end"]){const v=$("#clock-value-"+key);if(v)v.textContent=state[key]}
 const across=alternateDay(),endDate=state.date&&across?nextDay(state.date):"";
 overnight.hidden=!across;
 if(across)overnight.textContent=endDate?"Termina "+dateLabel(endDate)+" alle "+state.end+". Saranno riservate entrambe le giornate.":"La festa termina il giorno successivo. Saranno riservate entrambe le giornate.";
 reserved.textContent=across?"Riserviamo le due giornate per la tua festa.":"L’intera giornata è riservata alla tua festa.";
 const unavailable=availabilityOK&&state.date&&across&&blocked[endDate];
 conflict.hidden=!unavailable;
 if(unavailable)conflict.textContent="Il "+dateLabel(endDate)+" non è disponibile. Cambia l’orario di fine o la data.";
 updateDuration();updateSide();
}
document.addEventListener("pointerdown",e=>{if(clockSession&&!e.target.closest("#clock-picker,[data-clock],#next"))closeClock(false)});
document.addEventListener("keydown",e=>{if(clockSession&&e.key==="Escape"){e.preventDefault();closeClock(false,true)}});

function displayErr(v){showError(error,v)}
function progress(){ $("#progress").innerHTML=steps.map((x,i)=>'<div class="progress-item '+(i<state.step?"done":i===state.step?"current":"")+'" '+(i===state.step?'aria-current="step"':'')+'><span class="step-circle">'+(i<state.step?"✓":i+1)+'</span><span>'+x+'</span></div>').join("") }
function title(h,p){return '<div class="section-title"><h2>'+h+'</h2><p class="muted">'+p+'</p></div>'}
function field(name,label,options={}){return '<label class="'+(options.full?"full":"")+'"><span class="field-label">'+label+'</span><input name="'+name+'" type="'+(options.type||"text")+'" value="'+esc(state[name])+'" '+(options.required?"required":"")+' '+(options.max?'maxlength="'+options.max+'"':"")+' '+(options.autocomplete?'autocomplete="'+options.autocomplete+'"':"")+' '+(options.type==="number"?'min="1" max="10000" inputmode="numeric"':"")+' placeholder="'+esc(options.placeholder||"")+'"></label>'}
function textarea(name,label,placeholder){return '<label><span class="field-label">'+label+'</span><textarea name="'+name+'" maxlength="1000" placeholder="'+esc(placeholder)+'">'+esc(state[name])+'</textarea></label>'}
const opt='<span class="optional">Facoltativo</span>';
const typeIcons=["✦","♡","♪","▦","★","▣","☼","＋"];
function heading(icon,label){return '<h3 class="group-title"><span>'+icon+'</span>'+label+'</h3>'}
function addressMarkup(){return '<div class="address-block">'+field("address","Indirizzo della festa",{required:true,max:220,autocomplete:"street-address",placeholder:"Via, numero civico e comune"})+'</div>';}
function detailsMarkup(){return title("La tua festa, a modo tuo","Organizziamo ogni dettaglio.")+
 '<form id="details" novalidate><section class="form-section">'+heading("◉","I tuoi contatti")+'<div class="form-grid">'+field("first","Nome",{required:true,max:70,autocomplete:"given-name",placeholder:"Mario"})+field("last","Cognome",{required:true,max:70,autocomplete:"family-name",placeholder:"Rossi"})+field("email","E-mail",{required:true,type:"email",max:254,autocomplete:"email",placeholder:"nome@esempio.it"})+field("phone","Telefono",{required:true,type:"tel",max:32,autocomplete:"tel",placeholder:"+39 333 1234567"})+'</div></section>'+
 '<section class="form-section">'+heading("⌖","Dove si festeggia?")+addressMarkup()+'<div class="form-grid">'+field("venue","Nome del locale "+opt,{max:120,placeholder:"Ristorante, sala, abitazione…"})+field("guests","Numero invitati "+opt,{type:"number",placeholder:"Es. 50"})+'</div></section>'+
 '<section class="form-section">'+heading("✦","Che tipo di festa?")+'<div class="type-grid" role="group" aria-label="Tipo di festa">'+types.map((t,i)=>'<button type="button" class="type-choice" data-type="'+esc(t)+'" aria-pressed="'+(state.type===t)+'"><span class="type-icon">'+typeIcons[i]+'</span><span>'+esc(t)+'</span><span class="type-check">✓</span></button>').join("")+'</div><label id="custom-wrap" '+(state.type==="Altro"?"":"hidden")+'><span class="field-label">Descrivi il tuo evento</span><input name="custom" maxlength="100" value="'+esc(state.custom)+'" placeholder="Tipo di festa"></label></section>'+
 '<details class="extras" '+(state.songs||state.notes?"open":"")+'><summary><span class="extras-icon">♪</span><span><strong>Musica e richieste speciali</strong><small>Preferenze e note (facoltative)</small></span><span class="extras-arrow">＋</span></summary><div class="extras-body form-grid">'+textarea("songs","Preferenze musicali", "Brani, generi, artisti…")+textarea("notes","Note aggiuntive","Richieste particolari, informazioni utili…")+'</div></details></form>';
}
function syncDetails(){const f=$("#details");if(!f)return;for(const [k,v] of new FormData(f))state[k]=String(v)}
function detailIssue(){if(!state.first.trim()||!state.last.trim())return "Inserisci nome e cognome.";if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(state.email.trim()))return "Inserisci un indirizzo e-mail valido.";if(!/^[+\d][\d\s().-]{5,31}$/.test(state.phone.trim()))return "Inserisci un numero di telefono valido.";if(state.address.trim().length<3)return "Inserisci l’indirizzo della festa.";if(!state.type)return "Scegli il tipo di festa.";if(state.type==="Altro"&&!state.custom.trim())return "Scrivi il tipo di festa.";if(state.guests&&(!Number.isInteger(Number(state.guests))||Number(state.guests)<1||Number(state.guests)>10000))return "Inserisci un numero di invitati valido.";return ""}
function row(k,v){return '<div class="summary-line"><span>'+esc(k)+'</span><span>'+esc(v)+'</span></div>'}
function draw(){
 closeClock(false);
 progress();displayErr("");nav.hidden=false;$("#progress").hidden=false;$(".hero").hidden=false;back.disabled=false;updateSide();back.hidden=state.step===0;next.textContent=state.step===4?(state.payment==="cash"?"Conferma prenotazione":"Vai al pagamento →"):"Continua →";next.disabled=busy;
 if(state.step===0){
 content.innerHTML=title("Quando sarà la festa?","Scegli una giornata disponibile e imposta l'orario.")+'<div class="date-layout"><div id="calendar-wrap">'+calendarMarkup()+'</div><div class="time-panel"><p class="muted">Data di inizio</p><div class="date-display" id="date-display">'+esc(dateLabel(state.date))+'</div><div class="clock-fields">'+clockField("start","Ora di inizio")+clockField("end","Ora di fine")+'</div><div class="clock-picker" id="clock-picker" role="dialog" aria-labelledby="clock-picker-title" hidden></div><div id="overnight" class="notice overnight-note" hidden></div><div id="time-conflict" class="notice error" role="alert" hidden></div><div class="duration-box"><span>Durata evento</span><strong id="duration">—</strong></div><p id="reserve-detail" class="address-help"></p></div></div><div class="legend"><span><i class="legend-free"></i>Disponibile</span><span><i class="legend-reserved"></i>Non disponibile</span></div><div id="calendar-message" class="notice" '+(availabilityOK?"hidden":"")+'>'+(loadingDays?"Caricamento disponibilità…":"Calendario non ancora verificato.")+'</div>';
 bindCalendar();content.querySelectorAll("[data-clock]").forEach(b=>b.onclick=()=>openClock(b.dataset.clock));updateDateTime();loadCalendar();
 } else if(state.step===1){
 content.innerHTML=detailsMarkup();
 $("#details input[name=address]").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();next.click()}});
 content.querySelectorAll("[data-type]").forEach(b=>b.onclick=()=>{state.type=b.dataset.type;content.querySelectorAll("[data-type]").forEach(x=>x.setAttribute("aria-pressed",x===b));$("#custom-wrap").hidden=state.type!=="Altro";displayErr("");updateSide()});
 } else if(state.step===2){
 content.innerHTML=title("Scegli il tuo pacchetto","Scegli il servizio che preferisci. Il prezzo vale per l’intero evento.")+'<div class="packages">'+PACKAGES.filter(p=>p.enabled).map(p=>'<button type="button" class="package '+(state.package===p.id?"selected":"")+'" data-package="'+p.id+'" style="--accent:'+p.color+'" aria-pressed="'+(state.package===p.id)+'">'+'<div class="package-top"><span class="package-symbol">'+({music:"♫",karaoke:"♩",full:"✦"}[p.id])+'</span>'+(p.popular?'<span class="tag">PIÙ RICHIESTO</span>':"")+'</div><div class="price">'+fmt(p.cents)+'<small> €</small></div><h3>'+p.name+'</h3><p>'+esc(p.desc)+'</p><ul>'+p.features.map(x=>'<li>'+esc(x)+'</li>').join("")+'</ul><span class="choose">'+(state.package===p.id?"✓ Selezionato":"Scegli pacchetto →")+'</span></button>').join("")+'</div>';
 content.querySelectorAll("[data-package]").forEach(b=>b.onclick=()=>{state.package=b.dataset.package;draw()})
 } else if(state.step===3){
 const total=currentPackage().cents;
 content.innerHTML=title("Come vuoi pagare?","Totale della tua festa: "+money(total))+'<div class="payment-list">'+paymentOption("stripe",total)+paymentOption("cash",total)+'</div>';
 content.querySelectorAll("[data-payment]").forEach(b=>b.onclick=()=>{state.payment=b.dataset.payment;draw()})
 } else{
 const p=currentPackage(),total=p.cents;
 content.innerHTML=title("È tutto pronto?","Controlla i dettagli prima di confermare la tua prenotazione.")+'<div class="summary-grid"><div class="summary-card"><h3>La tua festa</h3>'+row("Data",dateLabel(state.date))+row("Orario",state.start+" – "+state.end)+(alternateDay()?row("Data di fine",dateLabel(nextDay(state.date))):"")+row("Tipo",state.type==="Altro"?state.custom:state.type)+row("Luogo",state.address)+(state.venue?row("Locale",state.venue):"")+(state.guests?row("Invitati",state.guests):"")+row("Cliente",state.first+" "+state.last)+row("E-mail",state.email)+row("Telefono",state.phone)+(state.songs?row("Musica",state.songs):"")+(state.notes?row("Note",state.notes):"")+'</div><div class="summary-card"><h3>Riepilogo costi</h3>'+row(p.name,money(p.cents))+row("Pagamento",state.payment==="cash"?"Contanti alla festa":"Online con Stripe")+'<div class="total">Totale <strong>'+money(total)+'</strong></div><div class="notice">'+(state.payment==="cash"?"Porta "+money(total)+" esatti. La prenotazione sarà confermata, il pagamento resta da incassare.":"Hai un codice sconto? Inseriscilo su Stripe. La data sarà confermata solo dopo la verifica del pagamento.")+'</div></div></div><section class="summary-card cancellation-terms"><h3>Condizioni di annullamento</h3><p class="terms-copy">'+esc(settings.cancellation_terms||"Aggiorna la pagina per visualizzare le condizioni.")+'</p><label class="checkline"><input type="checkbox" name="accept_terms" '+(state.accept_terms?"checked":"")+'><span>Ho letto e accetto le condizioni di annullamento.</span></label></section><label class="checkline" style="margin-top:20px"><input type="checkbox" name="privacy" '+(state.privacy?"checked":"")+'><span>Ho verificato i dati e accetto che vengano utilizzati per organizzare l’evento e comunicare in merito alla prenotazione.</span></label>';
 }
 next.disabled=busy||!settings?.accepting_bookings||(state.step===0&&!availabilityOK);
}
function canContinue(){if(!settings?.accepting_bookings)return false;if(state.step===0)return !dateIssue();if(state.step===1)return !detailIssue();if(state.step===2)return !!currentPackage();if(state.step===3)return !!availablePayment(state.payment);return state.privacy&&state.accept_terms&&!!settings.cancellation_terms}
function bindCalendar(){
 const wrap=$("#calendar-wrap");
 wrap.onclick=e=>{
  const m=e.target.closest("[data-month]"),d=e.target.closest("[data-date]");
  if(m){state.month=monthShift(state.month,Number(m.dataset.month));availabilityOK=false;draw()}
  if(d&&!d.disabled&&availabilityOK){state.date=d.dataset.date;displayErr("");renderCalendar();updateDateTime()}
 }
}
async function loadCalendar(){
 const serial=++requestSerial;loadingDays=true;availabilityOK=false;next.disabled=true;
 const m=state.month,to=monthShift(m,2),ranges=[{from:m,to}];
 // Keep a selected date verified even when the customer browses a different month.
 if(state.date&&(state.date<m||nextDay(state.date)>=to)){const selectedMonth=monthOf(state.date);ranges.push({from:selectedMonth,to:monthShift(selectedMonth,2)})}
 try{
 const results=await Promise.all(ranges.map(range=>api("availability",range)));
 if(serial!==requestSerial||state.step!==0)return;
 blocked=Object.fromEntries(results.flatMap(result=>result.dates.map(d=>[d,"unavailable"])));availabilityOK=true;
 renderCalendar();updateDateTime();$("#calendar-message").hidden=true;
 if(state.date&&blocked[state.date])displayErr("La data selezionata non è più disponibile. Scegline un'altra.");
 next.disabled=busy||!settings?.accepting_bookings||!availabilityOK;
 }
 catch(e){if(serial!==requestSerial||state.step!==0)return;const msg=$("#calendar-message");msg.hidden=false;msg.textContent="Impossibile verificare il calendario. Riprova.";displayErr(e.message);next.disabled=true}
 finally{if(serial===requestSerial)loadingDays=false}
}
function onField(e){const f=e.target;if(!f.name)return;if(f.name==="privacy"||f.name==="accept_terms")state[f.name]=f.checked;else state[f.name]=f.value;updateSide();displayErr("")}
content.addEventListener("input",onField);content.addEventListener("change",onField);
content.addEventListener("submit",e=>{e.preventDefault();next.click()});
function updateDuration(){const el=$("#duration");if(!el)return;const a=state.start.split(":").map(Number),b=state.end.split(":").map(Number);let n=b[0]*60+b[1]-a[0]*60-a[1];if(n<0)n+=1440;el.textContent=Number.isFinite(n)?Math.floor(n/60)+" h"+(n%60?" "+(n%60)+" min":""):"—"}
back.onclick=()=>{if(busy)return;requestSerial++;state.step=Math.max(0,state.step-1);draw();$("#wizard").scrollIntoView({behavior:"smooth",block:"start"})};
next.onclick=async()=>{if(busy||!settings?.accepting_bookings)return;closeClock(true);displayErr("");if(state.step===1)syncDetails();if(!canContinue()){displayErr(state.step===0?dateIssue():state.step===1?detailIssue():state.step===2?"Scegli un pacchetto.":state.step===3?"Scegli un metodo di pagamento disponibile.":"Conferma di aver verificato i dati.");error.scrollIntoView({block:"nearest",behavior:"smooth"});return;}if(state.step===0&&state.date===today()){const now=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Rome",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date());if(state.start<=now)return displayErr("Scegli un orario futuro.")}
 if(state.step===1){const f=$("#details");const issue=formIssue(f);if(issue){displayErr(issue);error.scrollIntoView({block:"nearest",behavior:"smooth"});return;}if(!/^[+\d][\d\s().-]{5,31}$/.test(state.phone.trim()))return displayErr("Inserisci un numero di telefono valido.");if(state.guests&&(!Number.isInteger(Number(state.guests))||Number(state.guests)<1||Number(state.guests)>10000))return displayErr("Inserisci un numero di invitati valido.")}
 if(state.step<4){requestSerial++;state.step++;draw();$("#wizard").scrollIntoView({behavior:"smooth",block:"start"});return}
 busy=true;next.disabled=true;back.disabled=true;next.innerHTML='<span class="spinner"></span> Verifica…';
 try{state.checkoutStarted??=Date.now();const result=await api("book",{id:state.bookingId,checkout_started:state.checkoutStarted,token:state.token,date:state.date,start:state.start,end:state.end,first:state.first.trim(),last:state.last.trim(),email:state.email.trim(),phone:state.phone.trim(),type:state.type==="Altro"?state.custom.trim():state.type,guests:state.guests?Number(state.guests):null,venue:state.venue.trim(),address:state.address.trim(),songs:state.songs.trim(),notes:state.notes.trim(),package_id:state.package,payment:state.payment,price_revision:settings.revision,expected_total_cents:currentPackage().cents,privacy:state.privacy,accept_terms:state.accept_terms});
 if(result.checkout_url){
  sessionStorage.setItem("dj_token_"+result.id,state.token);
  sessionStorage.setItem(PENDING_KEY,JSON.stringify({id:result.id,token:state.token,draft:{...state},saved:Date.now()}));
  busy=false;back.disabled=false;next.disabled=false;next.textContent="Vai al pagamento →";
  location.assign(result.checkout_url);return
 }
 busy=false;back.disabled=false;
 if(["awaiting_payment","processing"].includes(result.status)){statusReturn(result.id,state.token,"success");return}
 confirmView(result);
 }catch(e){busy=false;back.disabled=false;
 if(/impostazioni o i prezzi|non disponibile|temporaneamente sospese/i.test(e.message)){try{await loadSettings();state.token=crypto.randomUUID();state.bookingId=crypto.randomUUID();state.checkoutStarted=null;state.step=settings.accepting_bookings&&!/giornata|data/i.test(e.message)?2:0;state.privacy=false;state.accept_terms=false;draw()}catch{/* show original error */}}
 displayErr(e.message);next.disabled=busy||!settings?.accepting_bookings||(state.step===0&&!availabilityOK);next.textContent=state.step===4?(state.payment==="cash"?"Conferma prenotazione":"Vai al pagamento →"):"Continua →"}
};
function pendingCheckout(){
 try{const p=JSON.parse(sessionStorage.getItem(PENDING_KEY)||"null");return p&&p.id&&p.token?p:null}catch{return null}
}
function clearPending(id){const p=pendingCheckout();if(!id||p?.id===id)sessionStorage.removeItem(PENDING_KEY)}
function returnView(){busy=false;back.disabled=false;next.disabled=false;nav.hidden=true;$("#progress").hidden=true;$(".hero").hidden=true;$("#live-summary").hidden=true;$(".booking-layout").classList.add("single");displayErr("");window.scrollTo(0,0)}
function confirmView(b){
 returnView();
 if(b.status==="cancelled"){return cancelledView(b)}
 if(b.status!=="confirmed"){return returnMessage("failed",b.id,null)}
 clearPending(b.id);
 const cash=b.payment==="cash",test=b.payment_state==="test_paid",paid=b.paid_cents??b.total_cents,discount=b.discount_cents||0;
 content.innerHTML='<div class="confirm-view"><div class="confirm-icon">✓</div><h2>'+(test?"Pagamento non valido":cash?"Prenotazione confermata!":"Pagamento approvato!")+'</h2><p class="muted">'+(test?"Questa transazione non corrisponde a un incasso reale.":cash?(b.end_next_day?"Le due giornate sono riservate per la tua festa.":"La giornata è riservata per la tua festa."):"La tua festa è prenotata! Il pagamento è stato verificato da Stripe.")+'</p><div class="reference">'+esc(b.code)+'</div><p>'+esc(dateLabel(b.date))+'</p>'+(b.start_time&&b.end_time?'<p>'+esc(String(b.start_time).slice(0,5)+' – '+String(b.end_time).slice(0,5)+(b.end_next_day?' · Fine '+dateLabel(nextDay(b.date)):'') )+'</p>':'')+(!cash&&!test?'<div class="receipt-box">'+row("Prezzo pacchetto",money(b.total_cents))+(discount?row("Sconto applicato","− "+money(discount)):"")+'<div class="total">Pagato <strong>'+esc(money(paid))+'</strong></div></div>':"")+(cash?'<div class="notice success">Ricordati di portare l’importo esatto di '+esc(money(b.total_cents))+' il giorno della festa.</div>':"")+'<div class="confirmation-actions"><button type="button" class="button primary" id="confirmation-pdf">↓ Scarica conferma PDF</button><button type="button" class="button secondary" id="confirmation-calendar">＋ Aggiungi al calendario</button><a class="button secondary" id="confirmation-whatsapp" href="#" target="_blank" rel="noopener noreferrer" hidden>Contattami su WhatsApp ↗</a></div><a class="button shop-return" href="https://carlomes.shop">← Torna allo shop</a></div>';
 if(!test){
  $("#confirmation-pdf").onclick=async()=>{const btn=$("#confirmation-pdf");btn.disabled=true;try{await saveBookingPdf(b)}catch{notifyToast("Impossibile generare il PDF. Riprova.","error")}finally{btn.disabled=false}};
  $("#confirmation-calendar").onclick=()=>saveBookingCalendar(b);
  const showWhatsApp=(number)=>{const a=$("#confirmation-whatsapp"),link=businessWhatsApp(number,b);if(a&&link){a.href=link;a.hidden=false}};
  if(settings)showWhatsApp(settings.whatsapp);else api("config").then(c=>showWhatsApp(c.whatsapp)).catch(()=>{});
 }else document.querySelector(".confirmation-actions").hidden=true;
}
function cancelledView(b){
 returnView();clearPending(b.id);
 const paid=b.payment_state==="paid",amount=paid?money(b.paid_cents??b.total_cents-(b.discount_cents||0)):"";
 content.innerHTML='<div class="confirm-view return-panel"><div class="return-status warning">×</div><h2>Prenotazione annullata</h2><p class="muted">La prenotazione non è più attiva.'+(paid?" Il pagamento registrato è di "+esc(amount)+". Per informazioni sul pagamento o eventuali rimborsi contatta Carlo.Mes.":" Per informazioni contatta Carlo.Mes.")+'</p><div class="reference">'+esc(b.code)+'</div><a class="button shop-return" href="https://carlomes.shop">← Torna allo shop</a></div>';
}
async function restartCheckout(id,keepDraft){
 ++returnGeneration;
 const p=pendingCheckout(),draft=p?.id===id?p.draft:null;
 clearPending(id);sessionStorage.removeItem("dj_token_"+id);
 history.replaceState(null,"",location.pathname);
 if(!keepDraft||!draft){location.replace(location.pathname);return}
 Object.assign(state,draft,{token:crypto.randomUUID(),bookingId:crypto.randomUUID(),checkoutStarted:null,step:4,privacy:false,accept_terms:false});
 try{await loadSettings();if(!currentPackage())state.step=2;else if(!availablePayment(state.payment))state.step=3;
 $("#progress").hidden=false;$(".hero").hidden=false;draw();$("#wizard").scrollIntoView({block:"start"});displayErr("Controlla i dati e riprova il pagamento.");
 }catch(e){returnView();content.innerHTML='<div class="confirm-view"><h2>Servizio non disponibile</h2><p class="muted">Riprova tra poco.</p><a class="button primary" href="./">Torna alle prenotazioni</a></div>'}
}
function returnMessage(kind,id,token){
 returnView();
 const failed=kind==="failed",pending=kind==="pending",cancel=kind==="cancel",checking=kind==="checking",unknown=kind==="unknown";
 const heading=failed?"Pagamento annullato":pending?"Pagamento in elaborazione":cancel?"Pagamento interrotto":unknown?"Impossibile verificare il pagamento":"Verifica del pagamento";
 const message=failed?"Non è stato registrato alcun incasso. Puoi riprovare o annullare la prenotazione.":pending?"Stripe non ha ancora confermato il pagamento. Non effettuare un secondo pagamento: puoi controllare di nuovo lo stato.":cancel?"Chiudiamo la sessione Stripe per liberare la tua data.":unknown?"Non possiamo confermare lo stato da questo browser. Contatta Carlo.Mes.":"Attendiamo la risposta di Stripe. Se necessario, puoi controllare di nuovo.";
 content.innerHTML='<div class="confirm-view return-panel"><div class="return-status '+(failed?"warning":"")+'">'+(checking?'<span class="spinner"></span>':failed?"↶":"↗")+'</div><h2>'+heading+'</h2><p class="muted">'+message+'</p><div class="return-actions">'+(failed?'<button type="button" class="button primary" id="retry-payment">Riprova il pagamento</button><button type="button" class="button secondary" id="leave-payment">Annulla prenotazione</button>':(token?'<button type="button" class="button primary" id="check-payment">'+(cancel?"Riprova annullamento":"Controlla stato")+'</button>':"")+'<a class="button secondary" href="https://carlomes.shop">Torna allo shop</a>')+'</div></div>';
 if(failed){$("#retry-payment").onclick=()=>restartCheckout(id,true);$("#leave-payment").onclick=()=>restartCheckout(id,false)}
 else if(token)$("#check-payment").onclick=()=>statusReturn(id,token,cancel?"cancel":"success");
}
async function statusReturn(id,token,returned){
 const generation=++returnGeneration;
 if(!token){returnMessage("unknown",id,token);return}
 const cancelling=returned==="cancel";returnMessage(cancelling?"cancel":"checking",id,token);
 try{
 const b=await api(cancelling?"cancel_checkout":"status",{id,token});
 if(generation!==returnGeneration)return;
 if(b.status==="confirmed"){confirmView(b);return}
 if(b.status==="cancelled"){cancelledView(b);return}
 if(b.status==="payment_failed"){returnMessage("failed",id,token);return}
 if(b.checkout_status==="open"&&!cancelling){returnMessage("pending",id,token);const button=$("#check-payment");if(button){button.textContent="Annulla pagamento";button.onclick=()=>statusReturn(id,token,"cancel")}return}
 returnMessage("pending",id,token);
 }catch(e){if(generation!==returnGeneration)return;returnMessage(cancelling?"cancel":"pending",id,token);displayErr(e.message)}
}
const params=new URLSearchParams(location.search);
async function init(){
 const p=pendingCheckout();
 if(params.has("booking")){const id=params.get("booking");statusReturn(id,sessionStorage.getItem("dj_token_"+id)||(p?.id===id?p.token:null),params.get("return"));return}
 if(p){statusReturn(p.id,p.token,"cancel");return}
 try{await loadSettings();draw()}catch(e){$("#site-status").innerHTML='<span class="status-orb"></span><span>Servizio non disponibile</span>';$("#site-status").classList.add("closed");content.innerHTML='<div class="confirm-view"><h2>Servizio momentaneamente non disponibile</h2><p class="muted">Riprova tra poco.</p><button class="button secondary" id="retry">Riprova</button></div>';$("#retry").onclick=()=>location.reload();displayErr(e.message)}
}
window.addEventListener("pageshow",e=>{if(e.persisted){busy=false;back.disabled=false;next.disabled=false;const p=pendingCheckout();if(p)statusReturn(p.id,p.token,"cancel");else if(!nav.hidden)draw()}});
init();


