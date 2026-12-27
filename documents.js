"use strict";
// Local generation: customer details never leave the browser when a document is downloaded.
function downloadDocument(data,type,filename){
 const blob=data instanceof Blob?data:new Blob([data],{type}),url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function bookingPackage(b){return PACKAGES.find(p=>p.id===b.package_id)?.name||b.package_id||"Pacchetto DJ"}
function bookingPaid(b){return b.payment_state==="paid"?Number(b.paid_cents??(b.total_cents-(b.discount_cents||0))):0}
function bookingDue(b){return b.status==="confirmed"&&b.payment==="cash"&&b.payment_state==="due"?Number(b.total_cents-(b.discount_cents||0)):0}
function paymentDescription(b){return b.refunded_cents>0?(b.refunded_cents>=bookingPaid(b)?"Rimborsata":"Rimborso parziale"):b.status==="cancelled"?(b.payment_state==="paid"?"Annullata - incasso registrato":"Annullata"):b.status!=="confirmed"?"Non confermata":b.payment_state==="paid"?"Pagamento approvato":b.payment==="cash"?"Contanti da incassare":"In verifica"}
function pdfLiteral(text){
 const windows={"€":128,"’":146,"‘":145,"“":147,"”":148,"–":150,"—":151,"…":133,"œ":156,"Œ":140,"™":153,"•":149};
 return "("+Array.from(String(text??"").replace(/\s+/g," ")).map(c=>{const n=windows[c]??c.charCodeAt(0);if(n>=32&&n<=126&&!["(",")","\\"].includes(c))return c;if(n>=32&&n<=255)return "\\"+n.toString(8).padStart(3,"0");return "?"}).join("")+")";
}
function pdfWrap(text,limit=82){
 const words=String(text??"").trim().split(/\s+/),lines=[];let line="";
 for(const word of words){if(line&&line.length+word.length+1>limit){lines.push(line);line=""}let w=word;while(w.length>limit){if(line){lines.push(line);line=""}lines.push(w.slice(0,limit));w=w.slice(limit)}line+=(line?" ":"")+w}
 if(line)lines.push(line);return lines.length?lines:["—"];
}
async function pdfLogo(){
 try{const img=document.querySelector(".brand img");if(!img)return null;if(!img.complete)await img.decode();if(!img.naturalWidth)return null;const c=document.createElement("canvas"),ratio=Math.min(1,300/Math.max(img.naturalWidth,img.naturalHeight));c.width=Math.max(1,Math.round(img.naturalWidth*ratio));c.height=Math.max(1,Math.round(img.naturalHeight*ratio));const ctx=c.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);return {width:c.width,height:c.height,bytes:atob(c.toDataURL("image/jpeg",.88).split(",")[1])}}catch{return null}
}
function makePdf(pages,logo){
 const objects=[null,"<< /Type /Catalog /Pages 2 0 R >>",null,"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"];
 const imageId=logo?objects.push("<< /Type /XObject /Subtype /Image /Width "+logo.width+" /Height "+logo.height+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+logo.bytes.length+" >>\nstream\n"+logo.bytes+"\nendstream")-1:null;
 const pageIds=[];for(const content of pages){const stream=objects.push("<< /Length "+content.length+" >>\nstream\n"+content+"\nendstream")-1;
 pageIds.push(objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> "+(imageId?"/XObject << /Logo "+imageId+" 0 R >>":"")+" >> /Contents "+stream+" 0 R >>")-1)}
 objects[2]="<< /Type /Pages /Count "+pageIds.length+" /Kids ["+pageIds.map(id=>id+" 0 R").join(" ")+"] >>";
 let output="%PDF-1.4\n%\xE2\xE3\xCF\xD3\n",offsets=[0];for(let i=1;i<objects.length;i++){offsets[i]=output.length;output+=i+" 0 obj\n"+objects[i]+"\nendobj\n"}const xref=output.length;
 output+="xref\n0 "+objects.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+objects.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
 return new Uint8Array(Array.from(output,c=>c.charCodeAt(0)&255));
}
async function generateBookingPdf(rows,{report=false}={}){
 const logo=await pdfLogo(),pages=[];let ops=[],y=0,page=0;
 const t=(text,x,top,size=11,bold=false,color="0.13 0.21 0.24")=>ops.push("BT /F"+(bold?2:1)+" "+size+" Tf "+color+" rg 1 0 0 1 "+x+" "+(842-top)+" Tm "+pdfLiteral(text)+" Tj ET");
 const rect=(x,top,w,h,color)=>ops.push(color+" rg "+x+" "+(842-top-h)+" "+w+" "+h+" re f");
 const flush=()=>{if(!ops.length)return;rect(42,797,511,1,"0.82 0.87 0.88");t("Carlo.Mes DJ  |  carlomes.shop",42,816,9);t("Pagina "+page,490,816,9);pages.push(ops.join("\n"));ops=[]};
 function newPage(){flush();page++;rect(0,0,595,8,"0.06 0.65 0.57");t("Carlo.Mes DJ",42,50,21,true);t(report?"Archivio prenotazioni e incassi":"Conferma di prenotazione",42,73,13,false);if(logo){const w=Math.min(72,54*logo.width/logo.height),h=w*logo.height/logo.width;ops.push("q "+w+" 0 0 "+h+" "+(553-w)+" "+(842-26-h)+" cm /Logo Do Q")}rect(42,92,511,1,"0.82 0.87 0.88");y=115}
 const ensure=n=>{if(y+n>785)newPage()};
 function heading(s){ensure(45);t(s,42,y,14,true,"0.04 0.42 0.38");y+=21}
 function field(label,value){if(value===null||value===undefined||value==="")return;const lines=pdfWrap(value,66);ensure(30);t(label,42,y,9,true,"0.30 0.43 0.46");y+=15;for(const line of lines){ensure(16);t(line,42,y,11);y+=15}y+=7}
 function amount(label,value){ensure(22);t(label,42,y,11,true);t(money(value),430,y,12,true,"0.04 0.42 0.38");y+=22}
 newPage();
 if(report){heading("Riepilogo");field("Report generato il",dateLabel(today()));field("Prenotazioni incluse",String(rows.length));amount("Totale effettivamente incassato",rows.reduce((n,b)=>n+bookingPaid(b),0));amount("Rimborsi registrati",rows.reduce((n,b)=>n+(b.refunded_cents||0),0));amount("Incasso netto",rows.reduce((n,b)=>n+bookingPaid(b)-(b.refunded_cents||0),0));amount("Contanti da incassare",rows.reduce((n,b)=>n+bookingDue(b),0));y+=10}
 for(const b of rows){const d=b.event_date||b.date;ensure(90);rect(42,y-12,511,32,"0.89 0.96 0.95");t(b.code,52,y+8,12,true);t(paymentDescription(b),275,y+8,11,true);y+=40;
  heading("Evento");field("Cliente",[b.first_name,b.last_name].filter(Boolean).join(" "));field("Data e orario",dateLabel(d)+" | "+timeLabel(b)+(b.end_next_day?" | Fine: "+dateLabel(nextDay(d)):""));field("Tipologia",b.event_type);field("Luogo",[b.venue,b.address].filter(Boolean).join(" - "));field("Pacchetto",bookingPackage(b));field("Contatti",[b.email,b.phone].filter(Boolean).join(" | "));
  heading("Pagamento");field("Metodo",b.payment==="cash"?"Contanti alla festa":"Online con Stripe");amount("Prezzo concordato",b.total_cents);if(b.discount_cents)amount("Sconto applicato",b.discount_cents);amount("Incassato",bookingPaid(b));if(b.refunded_cents>0){amount("Rimborsato",b.refunded_cents);amount("Incasso netto",bookingPaid(b)-b.refunded_cents);}amount("Da incassare",bookingDue(b));
  if(report){field("Invitati",b.guests);field("Preferenze musicali",b.songs);field("Note del cliente",b.notes);field("Note interne",b.admin_note);field("Stato organizzazione",({new:"Da organizzare",ready:"Organizzato",completed:"Completato"})[b.event_state]);}
  else {field("Promemoria",bookingDue(b)>0?"Porta l'importo esatto il giorno della festa.":"Prenotazione confermata. Conserva questo documento.");field("Nota","Questo documento conferma la prenotazione e non sostituisce una ricevuta fiscale.")}
  y+=20;
 }
 flush();return makePdf(pages,logo);
}
async function saveBookingPdf(b){downloadDocument(await generateBookingPdf([b]),"application/pdf","CarloMes-"+b.code+".pdf")}
async function saveArchivePdf(rows){downloadDocument(await generateBookingPdf(rows,{report:true}),"application/pdf","CarloMes-Prenotazioni-"+today()+".pdf")}
function icsEscape(s){return String(s??"").replace(/\\/g,"\\\\").replace(/\r?\n/g,"\\n").replace(/;/g,"\\;").replace(/,/g,"\\,")}
function calendarStamp(date,time){return date.replace(/-/g,"")+"T"+String(time).slice(0,5).replace(":","")+"00"}
function bookingCalendar(b){
 const d=b.event_date||b.date,end=b.end_next_day?nextDay(d):d,stamp=new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
 const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Carlo.Mes//DJ Booking//IT","CALSCALE:GREGORIAN","BEGIN:VTIMEZONE","TZID:Europe/Rome","BEGIN:DAYLIGHT","DTSTART:19700329T020000","RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU","TZOFFSETFROM:+0100","TZOFFSETTO:+0200","TZNAME:CEST","END:DAYLIGHT","BEGIN:STANDARD","DTSTART:19701025T030000","RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU","TZOFFSETFROM:+0200","TZOFFSETTO:+0100","TZNAME:CET","END:STANDARD","END:VTIMEZONE","BEGIN:VEVENT","UID:"+b.id+"@carlomes.shop","DTSTAMP:"+stamp,"DTSTART;TZID=Europe/Rome:"+calendarStamp(d,b.start_time),"DTEND;TZID=Europe/Rome:"+calendarStamp(end,b.end_time),"SUMMARY:"+icsEscape("Carlo.Mes DJ - "+bookingPackage(b)),"LOCATION:"+icsEscape([b.venue,b.address].filter(Boolean).join(" - ")),"DESCRIPTION:"+icsEscape("Prenotazione "+b.code+"\n"+paymentDescription(b)),"STATUS:CONFIRMED","END:VEVENT","END:VCALENDAR"];
 // Fold at 75 UTF-8 bytes per RFC 5545.
 const enc=new TextEncoder();return lines.map(line=>{let out="",part="";for(const ch of line){if(enc.encode(part+ch).length>75){out+=part+"\r\n";part=" "}part+=ch}return out+part}).join("\r\n")+"\r\n";
}
function saveBookingCalendar(b){downloadDocument(bookingCalendar(b),"text/calendar;charset=utf-8","CarloMes-"+b.code+".ics")}
function businessWhatsApp(number,b){return /^([1-9]\d{7,14})$/.test(number||"")?"https://wa.me/"+number+"?text="+encodeURIComponent("Ciao Carlo! Ti contatto per la prenotazione "+b.code+"."):""}

