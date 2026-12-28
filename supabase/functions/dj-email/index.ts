// Server-only transactional booking email worker. No Stripe changes.
import { db, rpc, eq, adminUser, DBError, serverKey } from "../_shared/db.ts";
const SITE = "https://carlomes12.github.io/carlomes-dj-booking/";
const ORIGIN = new URL(SITE).origin;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PACKAGE: Record<string,string> = {music:"Solo Musica",karaoke:"Musica + Karaoke",full:"Tutto Compreso"};
const titles: Record<string,string> = {confirmation:"Prenotazione confermata",payment:"Pagamento approvato",modified:"Prenotazione aggiornata",cancelled:"Prenotazione annullata",reminder7:"La festa è tra 7 giorni!",reminder48:"Promemoria: festa tra 48 ore",reminder24:"Ci siamo: la festa è domani!",resend:"Conferma della prenotazione",test:"E-mail configurate correttamente",review:"Com’è andata la festa?"};
const esc=(x:unknown)=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));
const money=(n:unknown)=>new Intl.NumberFormat("it-IT",{style:"currency",currency:"EUR"}).format(Number(n||0)/100);
const date=(v:string)=>new Intl.DateTimeFormat("it-IT",{dateStyle:"full",timeZone:"UTC"}).format(new Date(v+"T12:00:00Z"));
const time=(v:string)=>String(v||"").slice(0,5);
const val=(v:any)=>String(v??"").trim()||"—";
const emailOk=(v:string)=>v.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
function config(){
 const key=(Deno.env.get("RESEND_API_KEY")||"").trim(),from=(Deno.env.get("EMAIL_FROM")||"").trim(),admin=(Deno.env.get("BOOKING_ADMIN_EMAIL")||"").trim();
 const ready=key.startsWith("re_")&&/^Carlo\.Mes DJ\s*<prenotazioni@notifiche\.carlomes\.shop>$/.test(from.replace(/\s+/g," "))&&emailOk(admin);
 return {key,from,admin,ready};
}
function json(data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store","Vary":"Origin"}})}
function render(j:any,c:ReturnType<typeof config>){
 const b=j.payload||{},admin=j.audience==="admin",test=j.kind==="test";
 const title=titles[j.kind]||"Aggiornamento prenotazione";
 const name=[b.first_name,b.last_name].filter(Boolean).join(" ");
 const subject=test?"Carlo.Mes DJ • E-mail attive":(admin&&j.kind==="confirmation"?"Nuova festa prenotata":title)+" · "+b.code;
 const intro=j.kind==="review"?"Grazie per aver festeggiato con Carlo.Mes! Ti va di lasciare una recensione? Bastano pochi secondi: le tue valutazioni saranno visibili soltanto al gestore del servizio.":test?"Il collegamento a Resend funziona. Le e-mail automatiche e i promemoria delle feste sono pronti.":admin?
 (j.kind==="reminder48"?"Tra 48 ore hai questa festa in programma. Ecco tutti i dettagli.":j.kind==="confirmation"?"Hai ricevuto una nuova prenotazione confermata.":j.kind==="payment"?"Il pagamento è stato registrato.":j.kind==="cancelled"?"La prenotazione è stata annullata.":"Ecco i dati aggiornati della festa."):
 (j.kind==="confirmation"||j.kind==="resend"?"La tua festa è prenotata! Trovi qui tutti i dettagli della conferma.":j.kind==="payment"?"Il pagamento della tua festa è stato approvato.":j.kind==="cancelled"?"La tua prenotazione è stata annullata. Se hai bisogno di informazioni, contattaci.":j.kind==="modified"?"I dettagli della tua prenotazione sono stati aggiornati. Controlla il riepilogo.":j.kind==="reminder7"?"Manca una settimana alla tua festa! Ecco il tuo riepilogo.":"Manca solo un giorno alla tua festa! Ecco il tuo riepilogo.");
 let fields:[string,string][]=[];
 if(j.kind==="review"){fields=[["Data della festa",date(b.event_date)],["Pacchetto",PACKAGE[b.package_id]||val(b.package_id)]];}
 if(!test&&j.kind!=="review"){
 const total=Number(b.total_cents||0),discount=Number(b.discount_cents||0),paid=b.payment_state==="paid"?Number(b.paid_cents??total-discount):0;
 fields=[["Codice prenotazione",val(b.code)],["Cliente",val(name)],["Data",date(b.event_date)],["Orario",time(b.start_time)+" – "+time(b.end_time)+(b.end_next_day?" (giorno seguente)":"")],["Tipo di festa",val(b.event_type)],["Indirizzo",val(b.address)]];
 if(b.venue)fields.push(["Locale",val(b.venue)]);
 if(b.guests)fields.push(["Invitati",val(b.guests)]);
 fields.push(["Pacchetto",PACKAGE[b.package_id]||val(b.package_id)],["Valore pacchetto",money(b.base_cents)]);
 if(Number(b.travel_cents)>0)fields.push(["Supplemento",money(b.travel_cents)]);
 if(discount>0)fields.push(["Sconto applicato","− "+money(discount)]);
 fields.push(["Metodo",b.payment==="cash"?"Contanti alla festa":"Online con Stripe"],["Totale",money(total-discount)]);
 if(j.kind==="cancelled"){fields.push(["Stato","Annullata"]);if(b.payment_state==="paid")fields.push(["Pagamento registrato",money(paid)]);}
 else {fields.push(["Pagamento",b.payment_state==="paid"?"Approvato · "+money(paid):"Da incassare · "+money(total-discount)]);}
 if(admin){fields.push(["E-mail cliente",val(b.email)],["Telefono",val(b.phone)]);}
 if(b.songs)fields.push(["Preferenze musicali",val(b.songs)]);
 if(b.notes)fields.push(["Richieste speciali",val(b.notes)]);
 }
 const rows=fields.map(([l,v])=>'<tr><td style="padding:10px 0;border-bottom:1px solid #d5cdec;color:#625b72;font-size:13px;width:40%;vertical-align:top">'+esc(l)+'</td><td style="padding:10px 0 10px 12px;border-bottom:1px solid #d5cdec;color:#202832;font-weight:600;white-space:pre-wrap;overflow-wrap:anywhere;vertical-align:top">'+esc(v)+'</td></tr>').join("");
 // The processor's receipt documents payment, not fiscal certification.
 let receiptTitle="",receiptText="";
 if(!admin&&!test&&["confirmation","resend"].includes(j.kind)){
  if(b.payment==="cash"){
   receiptTitle="Scontrino cartaceo";
   receiptText=b.payment_state==="paid"?"Conserva lo scontrino cartaceo ricevuto al momento del pagamento.":"Il giorno della festa ti consegneremo lo scontrino cartaceo al momento del pagamento in contanti.";
  }else if(Number(b.paid_cents??(b.total_cents-(b.discount_cents||0)))>0){
   receiptTitle="Ricevuta del pagamento online";
   receiptText="Dovresti ricevere una seconda e-mail da Stripe con la ricevuta del pagamento, all’indirizzo usato per pagare. Se non l’hai ancora ricevuta, controlla anche la cartella spam e contattaci se necessario.";
  }else{
   receiptTitle="Pagamento confermato senza addebito";
   receiptText="Il codice sconto ha coperto l’intero importo. Non è stato effettuato alcun addebito e non è prevista una ricevuta di pagamento Stripe.";
  }
 }
 if(!admin&&j.kind==="cancelled"&&b.payment_state==="paid"&&Number(b.paid_cents??(b.total_cents-(b.discount_cents||0)))>0){
  receiptTitle="Pagamento già registrato";
  receiptText="L’annullamento della prenotazione non comporta un rimborso automatico. Per informazioni su eventuali rimborsi, contattaci.";
 }
 const receiptBox=receiptTitle?'<div style="background:#fff;border:1px solid #c8bdf3;border-radius:12px;padding:16px;margin:22px 0 0"><strong style="font-size:15px;color:#202832">'+esc(receiptTitle)+'</strong><p style="font-size:14px;line-height:1.55;margin:7px 0 0;color:#363047">'+esc(receiptText)+'</p></div>':"";
 const url=j.kind==="review"?SITE+"recensione.html#"+j.payload.review_token:admin?SITE+"dashboard.html":j.portal_url||"https://carlomes.shop/";
 const action=j.kind==="review"?"Lascia la tua recensione":admin?"Apri DJ Manager":j.portal_url?"Consulta la tua prenotazione":"Torna allo shop";
 const termsBox=!admin&&["confirmation","resend"].includes(j.kind)&&j.accepted_terms?'<div style="background:#fff;border:1px solid #c8bdf3;border-radius:12px;padding:14px;margin:15px 0 0"><strong>Condizioni di annullamento accettate</strong><p style="font-size:13px;line-height:1.55;white-space:pre-line">'+esc(j.accepted_terms)+'</p></div>':"";
 const html='<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#ffffff;color:#202832;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#ffffff"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" style="max-width:620px;background:#e5e0fc;border-radius:20px;overflow:hidden" cellspacing="0" cellpadding="0"><tr><td align="center" style="background:#ffe29a;padding:20px"><img src="'+SITE+'logo.png" width="58" height="58" alt="Carlo.Mes" style="display:block;border-radius:8px"><div style="font-size:15px;font-weight:bold;margin-top:8px">Carlo.Mes DJ</div></td></tr><tr><td style="background:#ef898e;text-align:center;padding:11px 15px;font-size:13px;font-weight:bold">'+esc(test?"Notifiche attive":j.kind==="cancelled"?"Aggiornamento evento":"Prenotazioni eventi")+'</td></tr><tr><td style="padding:28px 24px"><h1 style="font-size:28px;line-height:1.15;margin:0 0 18px;font-weight:800;color:#202832">'+esc(title)+'</h1><p style="font-size:16px;line-height:1.5;margin:0 0 20px">'+(test?"Ciao Carlo!":admin?"Ciao Carlo!":"Ciao "+esc(b.first_name)+"!")+' '+esc(intro)+'</p>'+(rows?'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;border-collapse:collapse;font-size:14px">'+rows+'</table>':'')+receiptBox+termsBox+'<p style="margin:26px 0 10px"><a href="'+url+'" style="display:inline-block;background:#202832;color:#fff;text-decoration:none;padding:14px 23px;border-radius:30px;font-weight:bold;font-size:15px">'+action+'</a></p><p style="font-size:12px;color:#625b72;line-height:1.5;margin:20px 0 0">'+(admin?"Notifica di servizio Carlo.Mes DJ.":"Per informazioni su tutti gli eventi, visita carlomes.shop. Questa è una notifica automatica relativa alla tua prenotazione, non una fattura.")+'</p></td></tr><tr><td align="center" style="padding:16px 12px;background:#fff0c8;font-size:12px;color:#625b72">Carlo.Mes DJ · carlomes.shop</td></tr></table></td></tr></table></body></html>';
 const text=title+"\n\n"+intro+"\n\n"+fields.map(([l,v])=>l+": "+v).join("\n")+(receiptTitle?"\n\n"+receiptTitle+"\n"+receiptText:"")+(j.accepted_terms&&!admin&&["confirmation","resend"].includes(j.kind)?"\n\nCondizioni di annullamento: "+j.accepted_terms:"")+"\n\n"+action+": "+url;
 return {subject,html,text,to:admin?c.admin:String(b.email||"")};
}
async function finish(j:any,patch:any){
 await db("dj_email_jobs?id="+eq(j.id)+"&claim_token="+eq(j.claim_token)+"&status=eq.sending","PATCH",{...patch,claim_token:null,lease_until:null});
}
const DELIVERY=new Set(["sent","delivered","delivery_delayed","bounced","failed","suppressed","complained"]);
function normalizeDelivery(v:unknown){const type=String(v||"").replace(/^email\./,"");return DELIVERY.has(type)?type:type==="opened"||type==="clicked"?"delivered":null;}
async function deliveryMode(){const a=await db("dj_email_config?select=delivery_mode&singleton=eq.true");return a[0]?.delivery_mode||"unknown";}
async function recordDelivery(id:string,status:string,at:string){await rpc("dj_delivery_event",{p_id:id,p_status:status,p_at:at});}
async function pollDelivery(c:ReturnType<typeof config>){
 if(!c.ready)return;
 const mode=await deliveryMode();
 if(mode==="webhook_required"||mode==="webhook")return;
 const since=new Date(Date.now()-7*86400000).toISOString(),before=new Date(Date.now()-120000).toISOString();
 const jobs=await db("dj_email_jobs?select=id,provider_id&status=eq.sent&provider_id=not.is.null&sent_at=gte."+encodeURIComponent(since)+"&or=(delivery_status.is.null,delivery_status.in.(sent,delivery_delayed))&and=(or(delivery_checked_at.is.null,delivery_checked_at.lt."+encodeURIComponent(before)+"))&order=delivery_checked_at.asc.nullsfirst,sent_at.asc&limit=5");
 for(const j of jobs){
  if(!UUID.test(j.provider_id))continue;
  const r=await fetch("https://api.resend.com/emails/"+j.provider_id,{headers:{Authorization:"Bearer "+c.key},signal:AbortSignal.timeout(7000)});
  if(r.status===401||r.status===403){await db("dj_email_config?singleton=eq.true","PATCH",{delivery_mode:"webhook_required"});return;}
  if(r.status===429||r.status>=500)return;
  if(r.ok){
   const data=await r.json();const state=normalizeDelivery(data.last_event);
   if(state)await recordDelivery(j.provider_id,state,new Date().toISOString());
   if(mode!=="polling")await db("dj_email_config?singleton=eq.true","PATCH",{delivery_mode:"polling"});
  }
  await db("dj_email_jobs?id="+eq(j.id),"PATCH",{delivery_checked_at:new Date().toISOString()});
  await new Promise(resolve=>setTimeout(resolve,550));
 }
}
// Svix signature: verify the exact raw body and timestamp, never accept unsigned provider events.
async function resendWebhook(req:Request){
 const secret=(Deno.env.get("RESEND_WEBHOOK_SECRET")||"").trim();
 if(!secret.startsWith("whsec_"))return json({error:"Webhook non configurato."},503);
 const id=req.headers.get("svix-id")||"",ts=req.headers.get("svix-timestamp")||"",sigs=req.headers.get("svix-signature")||"";
 if(!id||!/^\d+$/.test(ts)||Math.abs(Date.now()/1000-Number(ts))>300||!sigs)return json({error:"Firma non valida."},401);
 const raw=await req.text();if(raw.length>150000)return json({error:"Richiesta troppo grande."},413);
 let ok=false;
 try{
  const k=await crypto.subtle.importKey("raw",Uint8Array.from(atob(secret.slice(6)),x=>x.charCodeAt(0)),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  for(const s of sigs.split(" ")){if(!s.startsWith("v1,"))continue;const bytes=Uint8Array.from(atob(s.slice(3)),x=>x.charCodeAt(0));if(await crypto.subtle.verify("HMAC",k,bytes,new TextEncoder().encode(id+"."+ts+"."+raw))){ok=true;break;}}
 }catch{return json({error:"Firma non valida."},401);}
 if(!ok)return json({error:"Firma non valida."},401);
 const data=JSON.parse(raw),provider=data.data?.email_id,status=normalizeDelivery(data.type),at=new Date(data.created_at);
 // Ignore engagement tracking and events from other applications.
 if(status&&UUID.test(provider||"")&&Number.isFinite(at.getTime())&&data.type!=="email.opened"&&data.type!=="email.clicked"){
  const exists=await db("dj_email_jobs?select=id&provider_id="+eq(provider)+"&limit=1");
  // Race-safe: a webhook may arrive before the send result is saved. Accept only the verified project sender.
  if(exists.length||String(data.data?.from||"").toLowerCase().includes("prenotazioni@notifiche.carlomes.shop")){
   await recordDelivery(provider,status,at.toISOString());
   await db("dj_email_config?singleton=eq.true","PATCH",{delivery_mode:"webhook"});
  }
 }
 return json({ok:true});
}
async function worker(req:Request){
 const key=req.headers.get("x-dj-worker")||"";
 if(key.length<50||key.length>100)return json({error:"Non autorizzato."},403);
 const jobs=await rpc("dj_email_claim",{p_key:key});
 if(!Array.isArray(jobs))return json({error:"Non autorizzato."},403);
 // A review scheduling failure must not block other transactional messages. New jobs are picked on the next minute.
 try{await rpc("dj_review_schedule",{});}catch{console.error("Review scheduling failed");}
 const c=config();
 let sent=0,failed=0,retried=0;
 for(const j of jobs){
  let transient=false,reason="",provider="";
  try{
   if(!c.ready){reason="Configurazione e-mail incompleta";transient=false;}
   else{
    if(j.kind==="review"){
      const token=j.payload?.review_token;
      if(j.audience!=="customer"||!UUID.test(j.booking_id||"")||!UUID.test(token||"")||await rpc("dj_review_mail_valid",{p_id:j.booking_id,p_token:token})!==true){await finish(j,{status:"skipped",last_error:"Recensione non più richiesta"});continue;}
    }else if(j.audience==="customer"&&j.booking_id){
      const rows=await db("dj_bookings?select=portal_token,email,accepted_terms&status=in.(confirmed,cancelled)&id="+eq(j.booking_id)+"&limit=1");
      const b=rows[0];if(!b||b.email!==j.payload?.email){await finish(j,{status:"skipped",last_error:"Contatto cambiato"});continue;}
      if(UUID.test(b.portal_token)){j.portal_url=SITE+"prenotazione.html#"+b.portal_token;j.accepted_terms=b.accepted_terms;}
     }
     const msg=render(j,c);
    if(!emailOk(msg.to))reason="Indirizzo e-mail non valido";
    else {
     const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{"Authorization":"Bearer "+c.key,"Content-Type":"application/json","Idempotency-Key":"dj-mail-"+j.id},body:JSON.stringify({from:c.from,to:[msg.to],subject:msg.subject,html:msg.html,text:msg.text}),signal:AbortSignal.timeout(12000)});
     const res=await r.json().catch(()=>({}));
     if(r.ok&&typeof res.id==="string")provider=res.id;
     else{reason="Resend HTTP "+r.status+(typeof res.name==="string"&&/^[a-z0-9_]{1,60}$/i.test(res.name)?" · "+res.name:"");transient=r.status===429||r.status>=500||r.status===409;}
    }
   }
  }catch{reason="Connessione con Resend non disponibile";transient=true;}
  try{
   if(provider){await finish(j,{status:"sent",sent_at:new Date().toISOString(),provider_id:provider,last_error:null});sent++;}
   else if(transient&&j.attempts<4){await finish(j,{status:"queued",available_at:new Date(Date.now()+Math.min(3600,120*2**(j.attempts-1))*1000).toISOString(),last_error:reason});retried++;}
   else{await finish(j,{status:"failed",last_error:reason||"Invio non riuscito"});failed++;}
  }catch{console.error("Email job state update failed");}
  // Stay below Resend's per-second API limit even when many jobs become due.
  await new Promise(resolve=>setTimeout(resolve,550));
 }
 try{await pollDelivery(c);}catch{/* Delivery lookup never interrupts transactional mail. */}
 return json({processed:jobs.length,sent,failed,retried});
}
async function reviewRequest(req:Request,p:any){
 const ip=(req.headers.get("cf-connecting-ip")||req.headers.get("x-forwarded-for")?.split(",")[0]||"unknown").trim().slice(0,100);
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(serverKey()+"|"+ip));
 const fp=Array.from(new Uint8Array(hash)).map(x=>x.toString(16).padStart(2,"0")).join("");
 const submit=p.action==="review_submit";
 if(await rpc("dj_rate",{p_fingerprint:fp,p_action:p.action,p_limit:submit?30:120,p_seconds:3600})!==true)return json({error:"Troppe richieste. Riprova tra poco."},429);
 if(typeof p.token!=="string"||!UUID.test(p.token))return json({error:"Questo link di recensione non è valido."},404);
 if(!submit){const view=await rpc("dj_review_read",{p_token:p.token});return view?json(view):json({error:"Questo link non è più disponibile."},404);}
 const keys=["reliability","punctuality","entertainment","music","audio"];
 if(!keys.every(k=>Number.isInteger(p[k])&&p[k]>=1&&p[k]<=5)||typeof p.comment!=="string"||p.comment.length>1000)return json({error:"Seleziona da 1 a 5 stelle per ogni categoria e inserisci al massimo 1000 caratteri."},400);
 const result=await rpc("dj_review_submit",{p_token:p.token,p_reliability:p.reliability,p_punctuality:p.punctuality,p_entertainment:p.entertainment,p_music:p.music,p_audio:p.audio,p_comment:p.comment});
 return !result?json({error:"Questo link non è più disponibile."},404):result.invalid?json({error:"Controlla i dati inseriti."},400):json(result);
}
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return json({});
 if(req.method!=="POST")return json({error:"Metodo non consentito."},405);
 try{
  if(new URL(req.url).pathname.endsWith("/resend"))return await resendWebhook(req);
  if(req.headers.has("x-dj-worker"))return await worker(req);
  const p=await req.json().catch(()=>({}));
  if(p&&["review_get","review_submit"].includes(p.action))return await reviewRequest(req,p);
  if(!await adminUser(req))return json({error:"Accesso riservato."},403);
  if(p?.action==="review_admin"){const offset=p.offset??0;if(!Number.isInteger(offset)||offset<0||offset>100000)return json({error:"Pagina non valida."},400);return json(await rpc("dj_review_admin",{p_offset:offset}));}
  if(p.action==="history"){
   let query="dj_email_jobs?select=id,booking_id,kind,audience,status,attempts,created_at,available_at,sent_at,last_error,delivery_status,delivery_checked_at,delivery_event_at&order=created_at.desc&limit=100";
   if(p.booking_id){if(!UUID.test(p.booking_id))return json({error:"Prenotazione non valida."},400);query+="&booking_id="+eq(p.booking_id);}
   const rows=await db(query);
   return json({configured:config().ready,delivery_mode:await deliveryMode(),webhook_secret_ready:(Deno.env.get("RESEND_WEBHOOK_SECRET")||"").startsWith("whsec_"),rows});
  }
  if(p.action==="resend"){
   if(!config().ready)return json({error:"Configurazione e-mail incompleta."},409);
   if(!UUID.test(p.booking_id||""))return json({error:"Prenotazione non valida."},400);
   const id=await rpc("dj_email_resend",{p_id:p.booking_id});
   return json({ok:true,id});
  }
  return json({error:"Operazione non valida."},400);
 }catch(e){
  const msg=e instanceof DBError?e.message:"";
  if(msg.includes("WAIT_1_MINUTE"))return json({error:"Attendi un minuto prima di reinviare la conferma."},429);
  if(msg.includes("NOT_CONFIRMED"))return json({error:"La prenotazione non è confermata."},409);
  console.error("DJ email request failed",e instanceof DBError?e.status:"internal");
  return json({error:"Servizio e-mail temporaneamente non disponibile."},500);
 }
});


