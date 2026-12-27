"use strict";
const CUSTOMER_NOTICE="Contattami per informazioni su tutti gli eventi.";
const CONFIG = Object.freeze({url:"https://cnpvpkzjpdwpfdppbjqf.supabase.co",key:"sb_publishable_uzVJuEcelI21uRxmdqdnKQ_jLj2c13P",shop:"https://carlomes.shop"});
const PACKAGES = [
{id:"music",name:"Solo Musica",cents:5000,color:"#35a1ff",desc:"La musica giusta dall'inizio alla fine.",features:["DJ set completo","Impianto audio","Scaletta su misura"]},
{id:"karaoke",name:"Musica + Karaoke",cents:10000,color:"#f6ca40",desc:"La formula più richiesta per cantare e ballare.",popular:true,features:["Tutto di Solo Musica","Karaoke con ampio repertorio","Pista da ballo"]},
{id:"full",name:"Tutto Compreso",cents:15000,color:"#fa4ca5",desc:"L'esperienza completa, musica e luci.",features:["Tutto di Musica + Karaoke","Gioco di luci completo","Setup premium"]}];
const $=s=>document.querySelector(s);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=c=>new Intl.NumberFormat("it-IT",{style:"currency",currency:"EUR",maximumFractionDigits:2,minimumFractionDigits:0}).format(Number(c||0)/100);
const DAY_FMT=new Intl.DateTimeFormat("it-IT",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"});
function today(){const p=Object.fromEntries(DAY_FMT.formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+"-"+p.month+"-"+p.day}
function localDate(s){return new Date(s+"T12:00:00Z")}
function iso(d){return d.toISOString().slice(0,10)}
function dateLabel(s){return s?new Intl.DateTimeFormat("it-IT",{dateStyle:"full",timeZone:"UTC"}).format(localDate(s)):"Seleziona una data"}
function timeLabel(b){return String(b.start_time||b.start||"").slice(0,5)+" – "+String(b.end_time||b.end||"").slice(0,5)+(b.end_next_day?" (giorno dopo)":"")}
function monthOf(s=today()){return s.slice(0,7)+"-01"}
function monthShift(s,delta){const d=localDate(s);d.setUTCMonth(d.getUTCMonth()+delta);return iso(d)}
function nextDay(s){const d=localDate(s);d.setUTCDate(d.getUTCDate()+1);return iso(d)}
function calendar(month,selected,states,{admin=false,multi=null,continuation=""}={}){
 const d=localDate(month);const offset=(d.getUTCDay()+6)%7;const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
 let html='<div class="calendar-header"><button class="cal-nav" type="button" data-month="-1" aria-label="Mese precedente" '+(!admin&&month<=monthOf()?"disabled":"")+'>‹</button><strong>'+esc(new Intl.DateTimeFormat("it-IT",{month:"long",year:"numeric",timeZone:"UTC"}).format(d))+'</strong><button class="cal-nav" type="button" data-month="1" aria-label="Mese successivo">›</button></div><div class="calendar-grid">'+["Lun","Mar","Mer","Gio","Ven","Sab","Dom"].map(x=>'<span class="weekday">'+x+'</span>').join("");
 for(let i=0;i<offset;i++)html+='<span></span>';
 for(let day=1;day<=last;day++){const date=month.slice(0,8)+String(day).padStart(2,"0");const state=states[date]||"";const unavailable=date<today()||!!state;
 const chosen=multi?multi.has(date):date===selected;
 const secondDay=!admin&&continuation===date&&!unavailable&&!chosen;
 let cls=["day",date===today()?"today":"",chosen?(multi?"bulk-selected":"selected"):"",multi&&date===selected&&!chosen?"day-inspected":"",date<today()?"past":"",secondDay?"day-continuation":"",admin?state:state?"unavailable":""].filter(Boolean).join(" ");
 html+='<button type="button" class="'+cls+'" data-date="'+date+'" aria-label="'+esc(dateLabel(date)+(secondDay?", fine evento":"")+(state?", "+(admin?({reserved:"prenotato",blocked:"bloccato",pending:"in verifica"}[state]||"non disponibile"):"non disponibile"):""))+'" aria-pressed="'+chosen+'" '+(!admin&&unavailable?"disabled":"")+'><span>'+day+'</span>'+(multi&&chosen?'<span class="day-check" aria-hidden="true">✓</span>':"")+'</button>'}
 return html+"</div>";
}
async function api(action,payload={},token=""){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
 try{
 const response=await fetch(CONFIG.url+"/functions/v1/dj-booking",{method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json","apikey":CONFIG.key,...(token?{"Authorization":"Bearer "+token}:{})},body:JSON.stringify({action,...payload})});
 const body=await response.json().catch(()=>({}));if(!response.ok||body.error){const e=new Error(body.error||body.message||"Servizio non ancora disponibile ("+response.status+").");e.status=response.status;throw e;}return body;
 }catch(e){if(e.name==="AbortError")throw new Error("La richiesta ha impiegato troppo tempo. Riprova.");if(e instanceof TypeError)throw new Error("Connessione non disponibile. Riprova tra poco.");throw e}finally{clearTimeout(timer)}
}
function showError(el,message){el.textContent=message||"";el.hidden=!message}



/* Consistent, site-owned confirmations and notifications. No browser alert dialogs. */
let confirmPending=null;
function dismissAppDialog(){if(confirmPending)confirmPending(false)}
function askConfirm({title,message,detail="",label="Conferma",cancelLabel="Annulla",tone="default"}){
 if(confirmPending)return Promise.resolve(false);
 let dialog=$("#cm-confirm");
 if(!dialog){
  dialog=document.createElement("dialog");dialog.id="cm-confirm";dialog.className="cm-dialog";
  dialog.setAttribute("aria-labelledby","cm-confirm-title");dialog.setAttribute("aria-describedby","cm-confirm-message");
  dialog.innerHTML='<div class="cm-dialog-inner"><button type="button" class="cm-dialog-close" aria-label="Chiudi">×</button><div class="cm-dialog-icon" aria-hidden="true"></div><h2 id="cm-confirm-title"></h2><p id="cm-confirm-message"></p><div class="cm-dialog-detail" hidden></div><div class="cm-dialog-actions"><button type="button" class="button secondary cm-dialog-cancel"></button><button type="button" class="button primary cm-dialog-confirm"></button></div></div>';
  document.body.append(dialog);
 }
 const opener=document.activeElement, cancel=dialog.querySelector(".cm-dialog-cancel"), ok=dialog.querySelector(".cm-dialog-confirm"), extra=dialog.querySelector(".cm-dialog-detail");
 dialog.dataset.tone=tone;dialog.querySelector(".cm-dialog-icon").textContent=tone==="danger"?"!":tone==="success"?"✓":"?";
 dialog.querySelector("#cm-confirm-title").textContent=title;dialog.querySelector("#cm-confirm-message").textContent=message;
 extra.textContent=detail;extra.hidden=!detail;cancel.textContent=cancelLabel;ok.textContent=label;
 ok.className="button "+(tone==="danger"?"danger":"primary")+" cm-dialog-confirm";
 return new Promise(resolve=>{
  function finish(result){if(confirmPending!==finish)return;confirmPending=null;if(dialog.open)dialog.close();document.documentElement.classList.remove("cm-modal-open");if(opener?.isConnected&&!opener.disabled)opener.focus({preventScroll:true});resolve(result)}
  confirmPending=finish;
  cancel.onclick=()=>finish(false);ok.onclick=()=>finish(true);dialog.querySelector(".cm-dialog-close").onclick=()=>finish(false);
  dialog.oncancel=e=>{e.preventDefault();finish(false)};
  dialog.onclose=()=>{if(!dialog.open)finish(false)};
  dialog.onclick=e=>{if(e.target===dialog){const rect=dialog.getBoundingClientRect();if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)finish(false)}};
  try{dialog.showModal();document.documentElement.classList.add("cm-modal-open");cancel.focus({preventScroll:true})}catch{finish(false);notifyToast("Impossibile aprire la conferma. Riprova.","error")}
 });
}
let toastTimer;
function clearToast(){clearTimeout(toastTimer);const box=$("#cm-toast-region");if(box)box.replaceChildren()}
function notifyToast(message,tone="success"){
 clearToast();
 let region=$("#cm-toast-region");if(!region){region=document.createElement("div");region.id="cm-toast-region";region.className="cm-toast-region";document.body.append(region)}
 const toast=document.createElement("div");toast.className="cm-toast";toast.dataset.tone=tone;toast.setAttribute("role",tone==="error"?"alert":"status");
 const icon=document.createElement("span");icon.className="cm-toast-icon";icon.setAttribute("aria-hidden","true");icon.textContent=tone==="error"?"!":tone==="success"?"✓":"i";
 const body=document.createElement("div");const heading=document.createElement("strong");heading.textContent=tone==="error"?"Attenzione":tone==="success"?"Completato":"Informazione";const copy=document.createElement("p");copy.textContent=String(message);body.append(heading,copy);
 const close=document.createElement("button");close.type="button";close.className="cm-toast-close";close.textContent="×";close.setAttribute("aria-label","Chiudi notifica");close.onclick=clearToast;
 toast.append(icon,body,close);region.append(toast);
 if(tone!=="error")toastTimer=setTimeout(clearToast,4500);
}
/* Form validation stays inside the interface, even when a built-in constraint fails. */
function formIssue(form){const field=Array.from(form.elements).find(el=>el.willValidate&&!el.validity.valid);if(!field)return null;const label=field.closest("label")?.querySelector(".field-label")?.textContent||field.closest("label")?.textContent?.trim()||field.name||"Campo";let message=field.validity.valueMissing?"Compila questo campo.":field.validity.typeMismatch?"Inserisci un valore valido.":field.validity.rangeUnderflow||field.validity.rangeOverflow?"Il valore è fuori dai limiti consentiti.":field.validity.stepMismatch?"Inserisci un valore valido.":"Controlla il valore inserito.";field.focus();return label+": "+message}

