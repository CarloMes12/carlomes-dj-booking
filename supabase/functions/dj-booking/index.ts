import Stripe from "npm:stripe@23.4.0";
import { db, rpc, eq, adminUser, DBError, serverKey } from "../_shared/db.ts";
import { validSession, reconcile } from "../_shared/stripe-booking.ts";
const SITE = "https://carlomes12.github.io/carlomes-dj-booking/";
const ORIGIN = new URL(SITE).origin;
const CUSTOMER_NOTICE="Contattami per informazioni su tutti gli eventi.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PACKAGE_NAMES: Record<string,string> = {music:"Solo Musica",karaoke:"Musica + Karaoke",full:"Tutto Compreso"};
function stripeStatus(){
 const key=(Deno.env.get("STRIPE_SECRET_KEY")||"").trim(), mode=(Deno.env.get("STRIPE_MODE")||"live").trim(), webhook=(Deno.env.get("STRIPE_WEBHOOK_SECRET")||"").trim();
 if(mode!=="live")return "mode_not_live";
 if(!key)return "missing_api_key";
 if(!(key.startsWith("rk_live_")||key.startsWith("sk_live_")))return "api_key_not_live";
 if(!webhook)return "missing_webhook_secret";
 if(!webhook.startsWith("whsec_"))return "invalid_webhook_prefix";
 return "configured";
}
function stripeReady(){return stripeStatus()==="configured"}
async function config(){const c=await rpc("dj_get_config",{});if(!c||!Array.isArray(c.packages))err("Impostazioni non disponibili.",503);return {...c,booking_notice:CUSTOMER_NOTICE,travel_enabled:false,travel_cents:0,stripe_ready:stripeReady(),stripe_config_status:stripeStatus(),stripe_mode:"live",addresses_ready:false,manual_addresses_ready:true,address_mode:"manual"}}
class AppError extends Error{constructor(message:string,public status=400){super(message)}}
const err=(m:string,s=400):never=>{throw new AppError(m,s)};
function json(data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store","Vary":"Origin"}})}
function text(v:unknown,max:number,required=true){if(typeof v!=="string")return err("Controlla i dati inseriti.");const s=v.trim();if((required&&!s)||s.length>max)return err("Controlla i dati inseriti.");return s}
function uid(v:unknown){if(typeof v!=="string"||!UUID.test(v))return err("Identificativo non valido.");return v}
function date(v:unknown){if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)return err("Data non valida.");return v}
function time(v:unknown){if(typeof v!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(v))return err("Orario non valido.");return v}
function romeToday(){const p=Object.fromEntries(new Intl.DateTimeFormat("it-IT",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+"-"+p.month+"-"+p.day}
function shift(d:string,n:number){const x=new Date(d+"T12:00:00Z");x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)}
function validateDate(d:string,start:string,end:string){const today=romeToday(),now=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Rome",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date());if(d<today||d>shift(today,730)||start===end||d===today&&start<=now)err("Scegli una data e un orario futuri validi.")}
// Network fingerprint (not persisted as raw address). Rate controls are defense in depth.
async function throttle(req:Request,action:string,limit:number,seconds:number){
 const ip=(req.headers.get("cf-connecting-ip")||req.headers.get("x-forwarded-for")?.split(",")[0]||"unknown").trim().slice(0,100);
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(serverKey()+"|"+ip));
 const fingerprint=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
 const allowed=await rpc("dj_rate",{p_fingerprint:fingerprint,p_action:action,p_limit:limit,p_seconds:seconds});
 if(allowed!==true)err("Troppe richieste. Attendi prima di riprovare.",429);
}
function stripeClient(){
 const key=(Deno.env.get("STRIPE_SECRET_KEY")||"").trim();
 const mode="live";
 if(!stripeReady())err("Pagamento online non ancora configurato. Puoi scegliere i contanti.",503);
 return {stripe:new Stripe(key,{apiVersion:"2026-12-16.endive",httpClient:Stripe.createFetchHttpClient(),timeout:10000,maxNetworkRetries:1}),mode};
}
function publicBooking(b:any){return {id:b.id,code:b.code,date:b.event_date,start_time:b.start_time,end_time:b.end_time,end_next_day:b.end_next_day,total_cents:b.total_cents,discount_cents:b.discount_cents??0,paid_cents:b.paid_cents??null,status:b.status,payment:b.payment,payment_state:b.payment_state,...(b.status==="confirmed"?{first_name:b.first_name,last_name:b.last_name,email:b.email,phone:b.phone,event_type:b.event_type,venue:b.venue,address:b.address,package_id:b.package_id,base_cents:b.base_cents,travel_cents:b.travel_cents}: {})}}
async function existing(token:string){const rows=await db("dj_bookings?select=*&token="+eq(token)+"&limit=1");return rows[0]||null}
async function existingResponse(b:any){
 if(b.payment==="stripe"&&b.status==="awaiting_payment"&&b.stripe_session_id){const {stripe}=stripeClient();const s=await stripe.checkout.sessions.retrieve(b.stripe_session_id);if(validSession(s,b.id)&&s.status==="open"&&s.url)return {...publicBooking(b),checkout_url:s.url};}
 return publicBooking(b);
}
async function book(req:Request,p:any){
 const token=uid(p.token),id=uid(p.id);
 const stored=await existing(token);if(stored)return existingResponse(stored);
 await throttle(req,"book",12,3600);
 if(p.privacy!==true||p.accept_terms!==true)err("Conferma i dati e le condizioni di annullamento. Se non compaiono, aggiorna la pagina.");
 const eventDate=date(p.date),start=time(p.start),end=time(p.end);validateDate(eventDate,start,end);
 const first=text(p.first,70),last=text(p.last,70),email=text(p.email,254),phone=text(p.phone,32),type=text(p.type,100),freeAddress=text(p.address,220);
 if(freeAddress.length<3)err("Inserisci l’indirizzo della festa.");
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!/^[+\d][\d\s().-]{5,31}$/.test(phone))err("Indirizzo email o numero di telefono non valido.");
 const guests=p.guests==null?null:Number(p.guests);if(guests!==null&&(!Number.isInteger(guests)||guests<1||guests>10000))err("Numero invitati non valido.");
 const c=await config();
 if(!c.accepting_bookings)err("Le prenotazioni sono temporaneamente sospese.",409);
 if(Number(p.price_revision)!==Number(c.revision))err("Le impostazioni o i prezzi sono cambiati. Controlla nuovamente il riepilogo.",409);
 const offer=c.packages.find((x:any)=>x.id===p.package_id&&x.enabled);
 const pack=offer&&Object.hasOwn(PACKAGE_NAMES,p.package_id)?{name:PACKAGE_NAMES[p.package_id],cents:offer.price_cents}:null;
 if(!pack||!["cash","stripe"].includes(p.payment))err("Pacchetto o metodo di pagamento non disponibile.");
 if(p.payment==="cash"&&!c.cash_enabled||p.payment==="stripe"&&(!c.stripe_enabled||!c.stripe_ready))err("Metodo di pagamento non disponibile.",409);
 const venue=text(p.venue||"",120,false),songs=text(p.songs||"",1000,false),notes=text(p.notes||"",1000,false);
 const isOnline=p.payment==="stripe";
 const dates=[eventDate,...(end<start?[shift(eventDate,1)]:[])];
 const holds=await db("dj_days?select=day&day=in.("+dates.join(",")+")");if(holds.length)err("Questa giornata non è più disponibile. Scegline un'altra.",409);
 const total=pack.cents;
 if(p.expected_total_cents!==total)err("Le impostazioni o i prezzi sono cambiati. Controlla nuovamente il riepilogo.",409);
 let mode:string|null=null,session:any=null,stripe:Stripe|null=null;
 if(isOnline){
  const c=stripeClient();stripe=c.stripe;mode=c.mode;
  const started=Number(p.checkout_started);
  if(!Number.isSafeInteger(started)||started>Date.now()+60000||started<Date.now()-240000)err("La sessione è scaduta. Ricarica la pagina e riprova.");
  try {
   // Do not expose a checkout URL before the date is reserved in Postgres.
   // Fixed input and idempotency key make retries safe.
   const checkoutParams={
    mode:"payment",ui_mode:"hosted_page",integration_identifier:"hosted_web_0002-qzmrwpta",
    customer_email:email,client_reference_id:id,metadata:{booking_id:id,application:"carlomes-dj-booking"},
    adaptive_pricing:{enabled:false},
    allow_promotion_codes:true,name_collection:{individual:{enabled:true,optional:false}},
    line_items:[{quantity:1,price_data:{currency:"eur",unit_amount:pack.cents,product_data:{name:"Carlo.Mes DJ - "+pack.name}}}],
    expires_at:Math.floor(started/1000)+2160,
    success_url:SITE+"?booking="+id+"&return=success",
    cancel_url:SITE+"?booking="+id+"&return=cancel"
   };
   const saved=await rpc("dj_checkout_prepare",{p_token:token,p_id:id,p_params:checkoutParams});
   const attempt=Array.isArray(saved)?saved[0]:saved;
   session=attempt.stripe_session_id?await stripe.checkout.sessions.retrieve(attempt.stripe_session_id):await stripe.checkout.sessions.create(attempt.checkout_params as Stripe.Checkout.SessionCreateParams,{idempotencyKey:"dj-booking-"+token});
   if(!attempt.stripe_session_id)await db("dj_checkout_attempts?token="+eq(token),"PATCH",{stripe_session_id:session.id});
  }catch{err("Impossibile iniziare il pagamento online. Riprova tra poco o scegli i contanti.",503)}
  if(session.status!=="open"||!session.url||session.amount_subtotal!==total||session.livemode!==(mode==="live"))err("La sessione di pagamento non risulta valida.",503);
 }
 let b:any;
 try{
  const result=await rpc("dj_reserve",{p:{id,token,date:eventDate,start,end,first,last,email,phone,type,guests,venue,address:freeAddress,province:"Non indicata",in_bergamo:false,place_id:"manual:free",songs,notes,package_id:p.package_id,payment:p.payment,accept_terms:true,price_revision:c.revision,expected_total_cents:total,stripe_mode:mode,stripe_session_id:session?.id||null}});
  b=Array.isArray(result)?result[0]:result;
 }catch(e){
  // If the database explicitly rejects this date, this checkout was never shared.
  if(e instanceof DBError&&/DATE_UNAVAILABLE|PRICE_CHANGED|BOOKING_DISABLED/.test(e.message)){
   if(stripe&&session?.id){try{await stripe.checkout.sessions.expire(session.id)}catch{/* Later reconciliation; checkout URL unshared. */}}
   if(e.message.includes("PRICE_CHANGED")||e.message.includes("BOOKING_DISABLED"))err("Le impostazioni o i prezzi sono cambiati. Controlla nuovamente il riepilogo.",409);
   err("Questa giornata è appena stata prenotata o bloccata. Scegline un'altra.",409);
  }
  throw e;
 }
 if(!b||b.token!==token||b.total_cents!==total)err("Non riesco a verificare la prenotazione. Riprova.",503);
 if(isOnline&&b.status==="awaiting_payment"&&b.stripe_session_id===session.id)return {...publicBooking(b),checkout_url:session.url};
 return publicBooking(b);
}
async function checkoutStatus(req:Request,p:any,cancel:boolean){
 await throttle(req,cancel?"cancel_checkout":"status",cancel?60:300,3600);
 const id=uid(p.id),token=uid(p.token);
 let b=await existing(token);
 if(!b||b.id!==id)err("Prenotazione non trovata.",404);
 if(b.payment!=="stripe"||!["awaiting_payment","processing"].includes(b.status))return publicBooking(b);
 const {stripe}=stripeClient();
 let s=await stripe.checkout.sessions.retrieve(b.stripe_session_id);
 if(!validSession(s,id))err("Impossibile verificare il pagamento.",503);
 if(cancel&&s.status==="open"&&s.payment_status==="unpaid"){
  try{s=await stripe.checkout.sessions.expire(s.id)}catch{
   s=await stripe.checkout.sessions.retrieve(s.id);
   if(s.status==="open")err("Non riesco ad annullare il pagamento. Riprova.",503);
  }
 }
 if(s.status==="complete"||s.status==="expired"){
  await reconcile(s,id,"return:"+s.id+":"+s.status+":"+s.payment_status,"return");
  b=await existing(token);
 }
 return {...publicBooking(b),checkout_status:s.status};
}
// A missed webhook must never cause us to release a paid reservation. Only Stripe's
// authenticated session state may resolve a stale hold; errors leave the hold intact.
async function reconcileStale(from?:string,to?:string){
 if(!stripeReady())return;
 try{
  const cutoff=new Date(Date.now()-40*60*1000).toISOString();
  let query="dj_bookings?select=id,stripe_session_id&payment=eq.stripe&status=eq.awaiting_payment&created_at=lt."+encodeURIComponent(cutoff)+"&stripe_session_id=not.is.null&order=created_at.asc&limit=5";
  if(from&&to){query+="&id=in.("+((await db("dj_days?select=booking_id&kind=eq.booking&day=gte."+from+"&day=lt."+to)).map((r:any)=>r.booking_id).filter(Boolean).join(",")||"00000000-0000-0000-0000-000000000000")+")"}
  const rows=await db(query);if(!rows.length)return;
  const stripe=new Stripe((Deno.env.get("STRIPE_SECRET_KEY")||"").trim(),{apiVersion:"2026-12-16.endive",httpClient:Stripe.createFetchHttpClient(),timeout:4000,maxNetworkRetries:0});
  await Promise.allSettled(rows.map(async(b:any)=>{
   const s=await stripe.checkout.sessions.retrieve(b.stripe_session_id);
   if(validSession(s,b.id)&&(s.status==="expired"||s.status==="complete"))await reconcile(s,b.id,"recovery:"+s.id+":"+s.status+":"+s.payment_status,"return");
  }));
 }catch{/* Webhook remains the primary path. Never release without verification. */}
}
async function adminSave(p:any){
 const id=uid(p.id),d=date(p.date),start=time(p.start),end=time(p.end);
 if(start===end||typeof p.create!=="boolean")err("Controlla data e orari.");
 const first=text(p.first,70),last=text(p.last,70),email=text(p.email,254),phone=text(p.phone,32),address=text(p.address,220),type=text(p.type,100);
 if(address.length<3||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!/^[+\d][\d\s().-]{5,31}$/.test(phone))err("Controlla indirizzo, email e telefono.");
 const guests=p.guests==null?null:Number(p.guests),price=Number(p.base_cents);
 if(guests!==null&&(!Number.isInteger(guests)||guests<1||guests>10000)||!Number.isInteger(price)||price<100||price>1000000||!Object.hasOwn(PACKAGE_NAMES,p.package_id))err("Controlla pacchetto, prezzo e invitati.");
 const result=await rpc("dj_admin_save_booking",{p:{id,create:p.create,date:d,start,end,first,last,email,phone,address,type,guests,venue:text(p.venue||"",120,false),songs:text(p.songs||"",1000,false),notes:text(p.notes||"",1000,false),package_id:p.package_id,base_cents:price}});
 const b=Array.isArray(result)?result[0]:result;return {id:b.id,code:b.code};
}
// Customer access is read-only and uses a separate random capability, not a checkout token.
async function portal(req:Request,p:any){
 await throttle(req,"customer_portal",60,3600);
 const token=uid(p.token);
 const rows=await db("dj_bookings?select=code,event_date,start_time,end_time,end_next_day,first_name,last_name,email,phone,event_type,guests,venue,address,package_id,base_cents,travel_cents,total_cents,discount_cents,paid_cents,payment,payment_state,status,accepted_terms,terms_accepted_at,refunded_cents,refund_pending_cents,refund_checked_at&portal_token="+eq(token)+"&status=in.(confirmed,cancelled)&limit=1");
 const b=rows[0];if(!b)err("Link non valido o non più disponibile.",404);
 const c=await config();
 return {booking:b,whatsapp:c.whatsapp||""};
}
async function refundHistory(id:string){
 return await db("dj_booking_refunds?select=id,source,amount_cents,status,occurred_at,note&booking_id="+eq(id)+"&order=occurred_at.desc&limit=500");
}
async function syncRefunds(id:string){
 const rows=await db("dj_bookings?select=id,stripe_session_id,payment,payment_state,paid_cents&payment=eq.stripe&id="+eq(id)+"&limit=1");
 const b=rows[0];if(!b||b.payment_state!=="paid"||!b.stripe_session_id)err("Non c’è un pagamento Stripe registrato.",409);
 if(b.paid_cents===0)return {rows:[],refunded_cents:0};
 const {stripe}=stripeClient();const session=await stripe.checkout.sessions.retrieve(b.stripe_session_id);
 if(!validSession(session,id)||session.status!=="complete"||session.amount_total!==b.paid_cents||session.payment_status!=="paid")err("Il pagamento non coincide con la prenotazione. Controlla Stripe.",409);
 const pi=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;
 if(!pi)err("Pagamento non disponibile.",409);
 const items=[];
 for await (const r of stripe.refunds.list({payment_intent:pi,limit:100})){
  if(r.currency!=="eur"||!Number.isInteger(r.amount)||!["succeeded","pending","requires_action","failed","canceled"].includes(r.status||"")||items.length>=500)err("Verifica i rimborsi direttamente su Stripe.",409);
  items.push({id:r.id,amount_cents:r.amount,status:r.status,occurred_at:new Date(r.created*1000).toISOString()});
 }
 await rpc("dj_refund_record",{p_id:id,p_source:"stripe",p_items:items});
 return {rows:await refundHistory(id)};
}
async function recordCashRefund(p:any){
 const id=uid(p.id),ref=uid(p.ref),amount=Number(p.amount_cents);
 if(!Number.isSafeInteger(amount)||amount<1||amount>1000000)err("Importo non valido.");
 await rpc("dj_refund_record",{p_id:id,p_source:"cash",p_items:[{id:"cash-"+ref,amount_cents:amount,status:"succeeded",occurred_at:new Date().toISOString(),note:text(p.note||"",300,false)}]});
 return {rows:await refundHistory(id)};
}
async function allRows(path:string){const rows:any[]=[];for(let i=0;i<100;i++){const a=await db(path+"&limit=500&offset="+(i*500));rows.push(...a);if(a.length<500)return rows}return rows}
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return json({});
 if(req.method!=="POST")return json({error:"Metodo non consentito."},405);
 const origin=req.headers.get("Origin");if(origin&&origin!==ORIGIN)return json({error:"Origine non consentita."},403);
 try{
  const raw=await req.text();if(raw.length>16000)err("Richiesta troppo grande.",413);
  let p:any;try{p=JSON.parse(raw)}catch{return json({error:"Richiesta non valida."},400)}
  if(!p||typeof p.action!=="string")err("Richiesta non valida.");
  switch(p.action){
   case "config": {await throttle(req,"config",240,3600);return json(await config());}
   case "availability":{await throttle(req,"availability",150,3600);const from=date(p.from),to=date(p.to);if(to<from||to>shift(from,100))err("Periodo non valido.");await reconcileStale(from,to);const rows=await db("dj_days?select=day&day=gte."+from+"&day=lt."+to);return json({dates:rows.map((d:any)=>d.day)});}
   case "book":return json(await book(req,p));
   case "status":return json(await checkoutStatus(req,p,false));
   case "portal":return json(await portal(req,p));
   case "cancel_checkout":return json(await checkoutStatus(req,p,true));
   default:{
    if(!p.action.startsWith("admin_"))err("Operazione non valida.",404);
    if(!await adminUser(req))err("Accesso riservato. Controlla che il tuo utente sia autorizzato nel database.",403);
    if(p.action==="admin_save_booking")return json(await adminSave(p));
    if(p.action==="admin_refund_history")return json({rows:await refundHistory(uid(p.id))});
    if(p.action==="admin_refund_sync"){await throttle(req,"refund_sync",60,3600);return json(await syncRefunds(uid(p.id)));}
    if(p.action==="admin_refund_cash")return json(await recordCashRefund(p));
    if(p.action==="admin_list"){
     await reconcileStale();
     // Token and payment session are deliberately excluded from dashboard responses.
     const fields="id,code,place_id,event_date,start_time,end_time,end_next_day,first_name,last_name,email,phone,event_type,guests,venue,address,province,songs,notes,package_id,base_cents,travel_cents,total_cents,discount_cents,paid_cents,payment,payment_state,status,created_at,paid_at,admin_note,event_state,price_revision,source,accepted_terms,terms_accepted_at,refunded_cents,refund_pending_cents,refund_checked_at";
     const [bookings,days,settings]=await Promise.all([allRows("dj_bookings?select="+fields+"&order=event_date.desc,id.desc"),allRows("dj_days?select=day,kind,booking_id,reason&order=day.asc"),config()]);return json({bookings,days,settings});
    }
    if(p.action==="admin_settings"){if(!Array.isArray(p.settings?.packages))err("Impostazioni non valide.");if(p.settings.cancellation_terms!==undefined&&text(p.settings.cancellation_terms,2500).length<20)err("Inserisci condizioni di annullamento complete.");if(p.settings.accepting_bookings&&!p.settings.cash_enabled&&(!p.settings.stripe_enabled||!stripeReady()))err("Lascia attivi i contanti finché Stripe non è configurato, oppure sospendi le prenotazioni.");if(p.settings.whatsapp!==undefined&&(typeof p.settings.whatsapp!=="string"||!/^([1-9]\d{7,14})?$/.test(p.settings.whatsapp)))err("Numero WhatsApp non valido. Usa il prefisso internazionale.");await rpc("dj_update_config",{p:{...p.settings,booking_notice:CUSTOMER_NOTICE,travel_enabled:false,travel_cents:0}});return json({settings:await config()});}
    if(p.action==="admin_details"){await rpc("dj_admin_details",{p_id:uid(p.id),p_state:text(p.event_state,20),p_note:text(p.admin_note||"",2000,false)});return json({ok:true});}
    if(p.action==="admin_bulk_days"){
     if(!["block","unblock"].includes(p.mode)||!Array.isArray(p.dates)||p.dates.length<1||p.dates.length>730)err("Seleziona da 1 a 730 giornate.");
     const dates=[...new Set<string>(p.dates.map((d:unknown)=>date(d)))].sort();
     const reason=text(p.reason||"",150,false);
     try{const count=await rpc("dj_admin_days",{p_action:p.mode,p_days:dates,p_reason:p.mode==="block"?reason:""});return json({count});}
     catch(e){if(e instanceof DBError&&e.message.includes("DATE_UNAVAILABLE"))err("Una o più giornate non sono più disponibili. Nessuna modifica applicata: controlla la selezione.",409);throw e;}
    }
    const action=p.action.slice(6);if(!["block","unblock","paid","cancel"].includes(action))err("Operazione non valida.",404);
    await rpc("dj_admin_action",{p_action:action,p_day:["block","unblock"].includes(action)?date(p.date):null,p_reason:text(p.reason||"",150,false),p_id:["paid","cancel"].includes(action)?uid(p.id):null});return json({ok:true});
   }
  }
 }catch(e){
  if(e instanceof AppError)return json({error:e.message},e.status);
  if(e instanceof DBError){
   if(e.message.includes("DATE_UNAVAILABLE")||e.detail?.code==="23505")return json({error:"Giornata già occupata."},409);
   if(e.message.includes("PAID_LOCKED"))return json({error:"Il prezzo e il pacchetto di un pagamento già registrato non possono essere modificati."},409);
   if(e.message.includes("CONFIG_CHANGED"))return json({error:"Le impostazioni sono cambiate. Aggiorna la dashboard e riprova."},409);
   if(e.message.includes("INVALID_SETTINGS")||e.detail?.code==="23514")return json({error:"Controlla i prezzi e lascia almeno un pacchetto e un metodo di pagamento attivi."},400);
   if(e.message.includes("INVALID_REFUND"))return json({error:"Importo non disponibile o rimborso già registrato. Controlla l’incasso."},409);
   if(e.message.includes("TERMS_REQUIRED"))return json({error:"Aggiorna la pagina e accetta le condizioni di annullamento."},409);
   if(e.message.includes("INVALID_DATE")||e.message.includes("INVALID_STATE"))return json({error:"Operazione non disponibile. Aggiorna i dati e riprova."},409);
  }
  console.error("DJ booking request failed", e instanceof DBError?e.status:e instanceof Error?e.name:"unknown");
  return json({error:"Servizio momentaneamente non disponibile. Riprova più tardi."},503);
 }
});


