// Server-only helper. Platform injects these secret keys; nothing is sent to GitHub Pages.
export function serverKey(): string {
 const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
 let modern = ""; if(raw) {try {modern = JSON.parse(raw).default || ""} catch { /* legacy fallback */ }}
 const key=modern || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
 if(!key)throw new Error("SUPABASE_CONFIG");
 return key;
}
export class DBError extends Error {constructor(public status:number,public detail:any){super(detail?.message||"DATABASE_ERROR")}}
export async function db(path:string,method="GET",body?:unknown){
 const key=serverKey();
 const r=await fetch(Deno.env.get("SUPABASE_URL")+"/rest/v1/"+path,{method,headers:{"apikey":key,...(key.startsWith("eyJ")?{"Authorization":"Bearer "+key}:{}),"Content-Type":"application/json","Prefer":"return=representation"},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 const data=await r.json().catch(()=>null);
 if(!r.ok)throw new DBError(r.status,data);
 return data;
}
export const rpc=(name:string,args:unknown)=>db("rpc/"+name,"POST",args);
export const eq=(value:string)=>encodeURIComponent("eq."+value);
export async function adminUser(request:Request){
 const header=request.headers.get("Authorization");
 if(!header?.startsWith("Bearer "))return false;
 const key=serverKey();
 const r=await fetch(Deno.env.get("SUPABASE_URL")+"/auth/v1/user",{headers:{apikey:key,Authorization:header}});
 if(!r.ok)return false;
 const user=await r.json();
 if(typeof user.id!=="string")return false;
 const rows=await db("dj_admins?select=user_id&user_id="+eq(user.id));
 return Array.isArray(rows)&&rows.length===1;
}
