import { towns, townById, normalize } from "../_shared/municipalities.ts";
import Stripe from "npm:stripe@23.4.0";
import { db, rpc, eq, adminUser, DBError, serverKey } from "../_shared/db.ts";
const SITE = "https://carlomes12.github.io/carlomes-dj-booking/";
const ORIGIN = new URL(SITE).origin;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PACKAGE_NAMES: Record<string,string> = {music:"Solo Musica",karaoke:"Musica + Karaoke",full:"Tutto Compreso"};
function stripeReady(){const key=Deno.env.get("STRIPE_SECRET_KEY")||"",mode=Deno.env.get("STRIPE_MODE")||"test";return ["test","live"].includes(mode)&&(key.startsWith("rk_"+mode+"_")||key.startsWith("sk_"+mode+"_"))&&!!Deno.env.get("STRIPE_WEBHOOK_SECRET")}
async function config(){const c=await rpc("dj_get_config",{});if(!c||!Array.isArray(c.packages))err("Impostazioni non disponibili.",503);return {...c,stripe_ready:stripeReady(),stripe_mode:Deno.env.get("STRIPE_MODE")||"test",addresses_ready:!!Deno.env.get("GOOGLE_MAPS_API_KEY"),manual_addresses_ready:true}}
const tripFor=(a:any,c:any)=>c.travel_enabled&&!a.in_bergamo?Number(c.travel_cents):0;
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
async function places(path:string,fields:string,body?:Record<string,unknown>){
 const key=Deno.env.get("GOOGLE_MAPS_API_KEY");
 if(!key)err("Ricerca indirizzi non ancora configurata.",503);
 const r=await fetch("https://places.googleapis.com/v1/"+path,{method:body?"POST":"GET",headers:{"X-Goog-Api-Key":key,"X-Goog-FieldMask":fields,"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
 if(!r.ok)err("Ricerca indirizzi temporaneamente non disponibile.",503);
 return await r.json();
}
async function address(placeId:string,session?:string){
 const a=await places("places/"+encodeURIComponent(placeId)+"?languageCode=it&regionCode=IT"+(session?"&sessionToken="+encodeURIComponent(session):""),"id,formattedAddress,addressComponents");
 const comps=Array.isArray(a.addressComponents)?a.addressComponents:[];
 const get=(type:string)=>comps.find((c:any)=>c.types?.includes(type));
 const country=get("country"),province=get("administrative_area_level_2");
 if(country?.shortText!=="IT"||!province||!a.formattedAddress)err("Non riesco a verificare la provincia. Seleziona un indirizzo completo in Italia.");
 if(!get("street_number")&&!get("route")&&!get("premise"))err("Seleziona una via o un locale preciso, non soltanto il comune.");
 const short=String(province.shortText||"").trim().toUpperCase(),long=String(province.longText||"").trim();
 const inBergamo=short==="BG"||/^(provincia di |province of )?bergamo$/i.test(long);
 return {place_id:placeId,address:String(a.formattedAddress).slice(0,300),province:(long||short).slice(0,120),in_bergamo:inBergamo};
}
function manualAddress(placeId:string,street:unknown){
 const town=townById.get(placeId.slice(7));
 if(!town)err("Seleziona un comune dall’elenco.");
 const line=text(street,220);
 if(line.length<3)err("Inserisci via e numero civico.");
 return {place_id:placeId,address:(line+", "+town.name+" ("+town.code+"), Italia").slice(0,300),province:town.province,in_bergamo:town.code==="BG"};
}
function stripeClient(){
 const key=Deno.env.get("STRIPE_SECRET_KEY")||"";
 const mode=Deno.env.get("STRIPE_MODE")||"test";
 if(!["test","live"].includes(mode)||!key||!(key.startsWith("rk_"+mode+"_")||key.startsWith("sk_"+mode+"_"))||!Deno.env.get("STRIPE_WEBHOOK_SECRET"))err("Pagamento online non ancora configurato. Puoi scegliere i contanti.",503);
 return {stripe:new Stripe(key,{apiVersion:"2026-12-16.endive",httpClient:Stripe.createFetchHttpClient()}),mode};
}
function publicBooking(b:any){return {id:b.id,code:b.code,date:b.event_date,total_cents:b.total_cents,status:b.status,payment:b.payment,payment_state:b.payment_state}}
async function existing(token:string){const rows=await db("dj_bookings?select=*&token="+eq(token)+"&limit=1");return rows[0]||null}
async function existingResponse(b:any){
 if(b.payment==="stripe"&&b.status==="awaiting_payment"&&b.stripe_session_id){const {stripe}=stripeClient();const s=await stripe.checkout.sessions.retrieve(b.stripe_session_id);if(s.status==="open"&&s.url)return {...publicBooking(b),checkout_url:s.url};}
 return publicBooking(b);
}
async function book(req:Request,p:any){
 const token=uid(p.token),id=uid(p.id);
 const stored=await existing(token);if(stored)return existingResponse(stored);
 await throttle(req,"book",12,3600);
 if(p.privacy!==true)err("Conferma i dati prima di continuare.");
 const eventDate=date(p.date),start=time(p.start),end=time(p.end);validateDate(eventDate,start,end);
 const first=text(p.first,70),last=text(p.last,70),email=text(p.email,254),phone=text(p.phone,32),type=text(p.type,100),placeId=text(p.place_id,250);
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
 const dates=[eventDate,...(end<start&&end!=="00:00"?[shift(eventDate,1)]:[])];
 const holds=await db("dj_days?select=day&day=in.("+dates.join(",")+")");if(holds.length)err("Questa giornata non è più disponibile. Scegline un'altra.",409);
 const found=placeId.startsWith("manual:")?manualAddress(placeId,p.street):await address(placeId);
 const a={...found,travel_cents:tripFor(found,c)};
 const total=pack.cents+a.travel_cents;
 if(p.expected_total_cents!==total)err("Il costo della trasferta è cambiato. Torna indietro e verifica nuovamente l’indirizzo.",409);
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
    line_items:[{quantity:1,price_data:{currency:"eur",unit_amount:pack.cents,product_data:{name:"Carlo.Mes DJ - "+pack.name}}},...(a.travel_cents?[{quantity:1,price_data:{currency:"eur",unit_amount:a.travel_cents,product_data:{name:"Trasferta fuori provincia di Bergamo"}}}]:[])],
    expires_at:Math.floor(started/1000)+2160,
    success_url:SITE+"?booking="+id+"&return=success",
    cancel_url:SITE+"?booking="+id+"&return=cancel"
   };
   const saved=await rpc("dj_checkout_prepare",{p_token:token,p_id:id,p_params:checkoutParams});
   const attempt=Array.isArray(saved)?saved[0]:saved;
   session=attempt.stripe_session_id?await stripe.checkout.sessions.retrieve(attempt.stripe_session_id):await stripe.checkout.sessions.create(attempt.checkout_params as Stripe.Checkout.SessionCreateParams,{idempotencyKey:"dj-booking-"+token});
   if(!attempt.stripe_session_id)await db("dj_checkout_attempts?token="+eq(token),"PATCH",{stripe_session_id:session.id});
  }catch{err("Impossibile iniziare il pagamento online. Riprova tra poco o scegli i contanti.",503)}
  if(session.status!=="open"||!session.url||session.amount_total!==total||session.livemode!==(mode==="live"))err("La sessione di pagamento non risulta valida.",503);
 }
 let b:any;
 try{
  const result=await rpc("dj_reserve",{p:{id,token,date:eventDate,start,end,first,last,email,phone,type,guests,venue,address:a.address,province:a.province,in_bergamo:a.in_bergamo,place_id:placeId,songs,notes,package_id:p.package_id,payment:p.payment,price_revision:c.revision,expected_total_cents:total,stripe_mode:mode,stripe_session_id:session?.id||null}});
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
   case "availability":{await throttle(req,"availability",150,3600);const from=date(p.from),to=date(p.to);if(to<from||to>shift(from,100))err("Periodo non valido.");const rows=await db("dj_days?select=day&day=gte."+from+"&day=lt."+to);return json({dates:rows.map((d:any)=>d.day)});}
   case "municipalities":{
     await throttle(req,"municipalities",300,3600);
     const query=normalize(text(p.query,120));
     if(query.length<2)return json({suggestions:[]});
     const matches=towns.filter(t=>normalize(t.name+" "+t.code).includes(query)).sort((a,b)=>Number(!normalize(a.name).startsWith(query))-Number(!normalize(b.name).startsWith(query))||Number(b.code==="BG")-Number(a.code==="BG")||a.name.localeCompare(b.name,"it")).slice(0,12);
     return json({suggestions:matches.map(t=>({...t,in_bergamo:t.code==="BG"}))});
   }
   case "suggest":{await throttle(req,"suggest",180,3600);const input=text(p.query,220);if(input.length<4)return json({suggestions:[]});const session=uid(p.session);
     const r=await places("places:autocomplete","suggestions.placePrediction.placeId,suggestions.placePrediction.text.text",{input,languageCode:"it",includedRegionCodes:["it"],sessionToken:session});
     return json({suggestions:(r.suggestions||[]).filter((x:any)=>x.placePrediction?.placeId).slice(0,6).map((x:any)=>({id:x.placePrediction.placeId,label:x.placePrediction.text.text}))});}
   case "address":{await throttle(req,"address",60,3600);const a=await address(text(p.place_id,250),uid(p.session));const c=await config();return json({...a,travel_cents:tripFor(a,c),price_revision:c.revision});}
   case "book":return json(await book(req,p));
   case "status":{await throttle(req,"status",300,3600);const b=await existing(uid(p.token));if(!b||b.id!==uid(p.id))err("Prenotazione non trovata.",404);return json(publicBooking(b));}
   default:{
    if(!p.action.startsWith("admin_"))err("Operazione non valida.",404);
    if(!await adminUser(req))err("Accesso riservato. Controlla che il tuo utente sia autorizzato nel database.",403);
    if(p.action==="admin_list"){
     // Token and payment session are deliberately excluded from dashboard responses.
     const fields="id,code,place_id,event_date,start_time,end_time,end_next_day,first_name,last_name,email,phone,event_type,guests,venue,address,province,songs,notes,package_id,base_cents,travel_cents,total_cents,payment,payment_state,status,created_at,paid_at,admin_note,event_state,price_revision";
     const [bookings,days,settings]=await Promise.all([allRows("dj_bookings?select="+fields+"&order=event_date.desc,id.desc"),allRows("dj_days?select=day,kind,booking_id,reason&order=day.asc"),config()]);return json({bookings,days,settings});
    }
    if(p.action==="admin_settings"){if(!Array.isArray(p.settings?.packages))err("Impostazioni non valide.");if(p.settings.accepting_bookings&&!p.settings.cash_enabled&&(!p.settings.stripe_enabled||!stripeReady()))err("Lascia attivi i contanti finché Stripe non è configurato, oppure sospendi le prenotazioni.");await rpc("dj_update_config",{p:p.settings});return json({settings:await config()});}
    if(p.action==="admin_details"){await rpc("dj_admin_details",{p_id:uid(p.id),p_state:text(p.event_state,20),p_note:text(p.admin_note||"",2000,false)});return json({ok:true});}
    const action=p.action.slice(6);if(!["block","unblock","paid","cancel"].includes(action))err("Operazione non valida.",404);
    await rpc("dj_admin_action",{p_action:action,p_day:["block","unblock"].includes(action)?date(p.date):null,p_reason:text(p.reason||"",150,false),p_id:["paid","cancel"].includes(action)?uid(p.id):null});return json({ok:true});
   }
  }
 }catch(e){
  if(e instanceof AppError)return json({error:e.message},e.status);
  if(e instanceof DBError){
   if(e.message.includes("DATE_UNAVAILABLE")||e.detail?.code==="23505")return json({error:"Giornata già occupata."},409);
   if(e.message.includes("CONFIG_CHANGED"))return json({error:"Le impostazioni sono cambiate. Aggiorna la dashboard e riprova."},409);
   if(e.message.includes("INVALID_SETTINGS")||e.detail?.code==="23514")return json({error:"Controlla i prezzi e lascia almeno un pacchetto e un metodo di pagamento attivi."},400);
   if(e.message.includes("INVALID_DATE")||e.message.includes("INVALID_STATE"))return json({error:"Operazione non disponibile. Aggiorna i dati e riprova."},409);
  }
  console.error("DJ booking request failed", e instanceof DBError?e.status:e instanceof Error?e.name:"unknown");
  return json({error:"Servizio momentaneamente non disponibile. Riprova più tardi."},503);
 }
});

