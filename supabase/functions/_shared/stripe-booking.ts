import Stripe from "npm:stripe@23.4.0";
import { rpc } from "./db.ts";
export function validSession(s:Stripe.Checkout.Session,id:string) {
 return s.livemode===true && s.mode==="payment" && s.metadata?.application==="carlomes-dj-booking" && s.metadata?.booking_id===id && s.client_reference_id===id && s.currency==="eur";
}
export async function reconcile(s:Stripe.Checkout.Session,id:string,event:string,type:string) {
 if(!validSession(s,id))throw new Error("STRIPE_MISMATCH");
 if(s.status!=="complete"&&s.status!=="expired")return;
 if(s.amount_subtotal===null||s.amount_total===null||!s.total_details||s.total_details.amount_tax!==0||(s.total_details.amount_shipping??0)!==0)throw new Error("STRIPE_AMOUNTS");
 await rpc("dj_stripe_event_v8",{p_event:event,p_type:type,p_id:id,p_session:s.id,
  p_subtotal:s.amount_subtotal,p_total:s.amount_total,p_discount:s.total_details.amount_discount,
  p_currency:s.currency,p_live:s.livemode,p_status:s.status,p_payment_status:s.payment_status});
}