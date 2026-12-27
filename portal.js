"use strict";
const portalContent=$("#portal-content");
const TOKEN=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Keep the capability in the fragment (not a server URL or referrer).
let portalToken=location.hash.slice(1);
function field(l,v){return '<div class="detail-field"><span>'+esc(l)+'</span><strong>'+esc(v||"—")+'</strong></div>'}
function portalError(message){portalContent.innerHTML='<div class="confirm-view"><div class="return-status warning">!</div><h2>Impossibile aprire la prenotazione</h2><p class="muted">'+esc(message)+'</p><button class="button secondary" id="portal-retry">Riprova</button><a class="button shop-return" href="https://carlomes.shop">← Torna allo shop</a></div>';$("#portal-retry").onclick=loadPortal;}
function showBooking(b,whatsapp){
 const confirmed=b.status==="confirmed",paid=b.payment_state==="paid",gross=paid?(b.paid_cents??0):0,refund=b.refunded_cents||0;
 const payment=b.payment==="cash"?"Contanti alla festa":"Online con Stripe";
 const state=confirmed?"Prenotazione confermata":"Prenotazione annullata";
 const data={...b,date:b.event_date};
 portalContent.innerHTML='<div class="portal-heading"><div><span class="reference">'+esc(b.code)+'</span><h2>'+esc(state)+'</h2><p class="muted">Ciao '+esc(b.first_name)+'!</p></div><span class="pill '+(confirmed?"paid":"cancelled")+'">'+(confirmed?"Confermata":"Annullata")+'</span></div><div class="summary-grid"><div class="summary-card"><h3>La tua festa</h3>'+field("Data",dateLabel(b.event_date))+field("Orario",timeLabel(b))+(b.end_next_day?field("Data di fine",dateLabel(nextDay(b.event_date))):"")+field("Cliente",b.first_name+" "+b.last_name)+field("Tipo",b.event_type)+field("Indirizzo",b.address)+(b.venue?field("Locale",b.venue):"")+(b.guests?field("Invitati",String(b.guests)):"")+field("Pacchetto",bookingPackage(b))+'</div><div class="summary-card"><h3>Pagamento</h3>'+field("Metodo",payment)+field("Prezzo pacchetto",money(b.total_cents))+(b.discount_cents?field("Sconto",money(b.discount_cents)):"")+field("Stato",paid?"Pagamento approvato":confirmed?"Da pagare alla festa":"Annullato")+field("Importo pagato",money(gross))+(refund?field("Rimborsato",money(refund)):"")+(b.refund_pending_cents?field("Rimborso in elaborazione",money(b.refund_pending_cents)):"")+'<div class="total">'+(paid?"Importo netto pagato":"Da pagare")+' <strong>'+money(paid?Math.max(0,gross-refund):confirmed?b.total_cents-b.discount_cents:0)+'</strong></div></div></div>'+(b.accepted_terms?'<section class="summary-card cancellation-terms"><h3>Condizioni di annullamento accettate</h3><p class="terms-copy">'+esc(b.accepted_terms)+'</p></section>':"")+'<div class="portal-actions">'+(confirmed?'<button class="button primary" id="portal-pdf">↓ Scarica conferma PDF</button><button class="button secondary" id="portal-calendar">＋ Aggiungi al calendario</button>':"")+'<button class="button secondary" id="portal-refresh">↻ Aggiorna</button><a class="button secondary" href="https://carlomes.shop">Contattaci tramite lo shop</a></div><p class="muted portal-private">Questo link è personale: non condividerlo. Per modifiche, annullamenti o informazioni sui rimborsi contatta Carlo.Mes.</p>';
 if(confirmed){$("#portal-pdf").onclick=async()=>{try{await saveBookingPdf(data)}catch{notifyToast("Impossibile generare il PDF.","error")}};$("#portal-calendar").onclick=()=>saveBookingCalendar(data);}
 $("#portal-refresh").onclick=loadPortal;
 if(whatsapp&&/^\d{8,15}$/.test(whatsapp)){
  const a=document.createElement("a");a.className="button secondary";a.target="_blank";a.rel="noopener noreferrer";a.href="https://wa.me/"+whatsapp+"?text="+encodeURIComponent("Ciao! Vorrei informazioni sulla prenotazione "+b.code+".");a.textContent="Contattaci su WhatsApp";document.querySelector(".portal-actions").append(a);
 }
}
async function loadPortal(){
 if(!TOKEN.test(portalToken)){portalError("Apri il link personale ricevuto nell’e-mail di conferma.");return;}
 portalContent.innerHTML='<div class="loading-view"><span class="spinner"></span> Caricamento…</div>';
 try{const r=await api("portal",{token:portalToken});showBooking(r.booking,r.whatsapp);}catch(e){portalError(e.message||"Riprova tra poco.");}
}
loadPortal();
