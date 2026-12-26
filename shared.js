"use strict";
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
function calendar(month,selected,states,{admin=false}={}){
 const d=localDate(month);const offset=(d.getUTCDay()+6)%7;const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
 let html='<div class="calendar-header"><button class="cal-nav" type="button" data-month="-1" aria-label="Mese precedente" '+(!admin&&month<=monthOf()?"disabled":"")+'>‹</button><strong>'+esc(new Intl.DateTimeFormat("it-IT",{month:"long",year:"numeric",timeZone:"UTC"}).format(d))+'</strong><button class="cal-nav" type="button" data-month="1" aria-label="Mese successivo">›</button></div><div class="calendar-grid">'+["Lun","Mar","Mer","Gio","Ven","Sab","Dom"].map(x=>'<span class="weekday">'+x+'</span>').join("");
 for(let i=0;i<offset;i++)html+='<span></span>';
 for(let day=1;day<=last;day++){const date=month.slice(0,8)+String(day).padStart(2,"0");const state=states[date]||"";const unavailable=date<today()||!!state;
 let cls=["day",date===today()?"today":"",date===selected?"selected":"",date<today()?"past":"",admin?state:state?"unavailable":""].filter(Boolean).join(" ");
 html+='<button type="button" class="'+cls+'" data-date="'+date+'" aria-label="'+esc(dateLabel(date)+(state?", "+(admin?({reserved:"prenotato",blocked:"bloccato",pending:"in verifica"}[state]||"non disponibile"):"non disponibile"):""))+'" aria-pressed="'+(date===selected)+'" '+(!admin&&unavailable?"disabled":"")+'>'+day+'</button>'}
 return html+"</div>";
}
async function api(action,payload={},token=""){
 let response;try{response=await fetch(CONFIG.url+"/functions/v1/dj-booking",{method:"POST",headers:{"Content-Type":"application/json","apikey":CONFIG.key,...(token?{"Authorization":"Bearer "+token}:{})},body:JSON.stringify({action,...payload})})}catch{throw new Error("Connessione non disponibile. Riprova tra poco.")}
 const body=await response.json().catch(()=>({}));if(!response.ok||body.error){const e=new Error(body.error||body.message||"Servizio non ancora disponibile ("+response.status+").");e.status=response.status;throw e;}return body;
}
function showError(el,message){el.textContent=message||"";el.hidden=!message}

