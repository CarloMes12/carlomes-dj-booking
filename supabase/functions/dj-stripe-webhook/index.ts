import Stripe from "npm:stripe@23.4.0";
import { db, eq, rpc } from "../_shared/db.ts";
const EVENTS=new Set(["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.async_payment_failed","checkout.session.expired"]);
Deno.serve(async(req)=>{
 if(req.method!=="POST")return new Response("Method not allowed",{status:405});
 const webhookSecret=(Deno.env.get("STRIPE_WEBHOOK_SECRET")||"").trim(),key=(Deno.env.get("STRIPE_SECRET_KEY")||"").trim();
 if(!webhookSecret?.startsWith("whsec_")||!(key?.startsWith("sk_live_")||key?.startsWith("rk_live_"))||(Deno.env.get("STRIPE_MODE")||"live").trim()!=="live")return new Response("Not configured",{status:503});
 let event:Stripe.Event;
 let stripe:Stripe;
 try{
 stripe=new Stripe(key,{apiVersion:"2026-12-16.endive",httpClient:Stripe.createFetchHttpClient()});
 event=await stripe.webhooks.constructEventAsync(await req.text(),req.headers.get("stripe-signature")||"",webhookSecret,undefined,Stripe.createSubtleCryptoProvider());
 }catch{return new Response("Invalid signature",{status:400})}
 if(!event.livemode||!EVENTS.has(event.type))return new Response("Ignored");
 const incoming=event.data.object as Stripe.Checkout.Session;
 let s:Stripe.Checkout.Session;
 try{s=await stripe.checkout.sessions.retrieve(incoming.id)}catch{return new Response("Retry",{status:500})}
 if(!s.livemode||s.metadata?.application!=="carlomes-dj-booking"||!s.metadata?.booking_id)return new Response("Ignored");
 try{
 const d=await db("dj_bookings?select=id&id="+eq(s.metadata.booking_id)+"&limit=1");
 // An abandoned checkout could expire before a reservation was made.
 if(!d.length&&s.status==="expired")return new Response("No reservation");
 if(!d.length||typeof s.amount_total!=="number"||!s.currency)return new Response("Booking missing or invalid",{status:500});
 const currentType=s.payment_status==="paid"?"checkout.session.completed":s.status==="expired"?"checkout.session.expired":event.type==="checkout.session.async_payment_failed"?"checkout.session.async_payment_failed":s.status==="complete"?"checkout.session.completed":null;
 if(!currentType)return new Response("Ignored");
 await rpc("dj_stripe_event",{p_event:event.id,p_type:currentType,p_id:s.metadata.booking_id,p_session:s.id,p_total:s.amount_total,p_currency:s.currency,p_live:s.livemode,p_paid:s.payment_status==="paid"});
 return new Response("OK");
 }catch{console.error("DJ webhook fulfillment failed; Stripe will retry");return new Response("Retry",{status:500})}
});
