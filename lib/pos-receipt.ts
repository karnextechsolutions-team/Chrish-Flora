export type ReceiptConfig = { logo?: string; title?: string; name?: string; tagline?: string; address?: string; phone?: string; email?: string; website?: string; footer?: string; width?: '58' | '80'; showCustomer?: boolean };
export type ReceiptSnapshot = {name?: string; phone?: string; email?: string; address?: string; config?: ReceiptConfig};
export function receiptDetails(snapshot?: ReceiptSnapshot | null, settings?: any) {
 const source = snapshot || {name:settings?.store_name,phone:settings?.store_phone,email:settings?.store_email,address:settings?.hq_address,config:settings?.receipt_config};
 const c = source.config || {};
 return {logo:c.logo ?? '/branding/chrish-logo.webp', title:c.title ?? 'SALES RECEIPT', name:c.name ?? (source.name || 'Chrish Flora'), tagline:c.tagline ?? 'Luxury Floral Boutique', address:c.address ?? (source.address || ''), phone:c.phone ?? (source.phone || ''), email:c.email ?? (source.email || ''), website:c.website ?? '', footer:c.footer ?? 'Thank you for shopping with us!\nFlowers once Purchased cannot be Returned.', width:c.width === '58' ? '58' : '80', showCustomer:c.showCustomer !== false};
}
export const money = (v: number | string) => Number(v).toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
export function cashCalculation(total:number, input:string) {
 const valid=/^\d+(\.\d{0,2})?$/.test(input.trim()) && Number.isFinite(Number(input)) && Number(input)<=9999999999.99;
 const received=valid ? Math.round(Number(input)*100) : 0;
 const due=Math.round(total*100);
 return {valid, received:received/100, change:Math.max(0,received-due)/100, short:Math.max(0,due-received)/100, enough:valid && received>=due};
}
export const publicOrderNumber = (value?:string|null) => /^CH-\d+$/i.test(value||'') ? value!.toUpperCase() : '';
export const orderLabel = (order: {order_number?:string|null;id?:string;pos_local_ref?:string|null}) => publicOrderNumber(order.order_number) || 'Pending sync';
export const invoiceLabel = (order: {invoice_number?:string|null;order_number?:string|null}) => /^CHI-\d+$/i.test(order.invoice_number||'') ? order.invoice_number!.toUpperCase() : 'Pending sync';
export const previousInvoiceLabel = (order: {previous_invoice_number?:string|null;invoice_number?:string|null}) => /^CHI-\d+$/i.test(order.previous_invoice_number||'') && order.previous_invoice_number!.toUpperCase()!==invoiceLabel(order) ? order.previous_invoice_number!.toUpperCase() : '';
export const safeDisplayError = (value:string) => value.replace(/(?:POS-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,'[internal reference]');
export const customerEmailLabel=(value?:string|null)=>value&&!/^walkin.*@chrishflora\.lk$/i.test(value)?value:'';
export const safeLogo = (value:string) => (value === '/branding/chrish-logo.webp' || value === '/icons/icon-192x192.png') || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : '';
const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function receiptHTML(order:any,settings?:any) {
 const d=receiptDetails(order.receipt_snapshot,settings);
 const logo=safeLogo(d.logo);
 const row=(a:unknown,b:unknown)=>`<div class="row"><span>${esc(a)}</span><span>${esc(b)}</span></div>`;
 const items=(order.order_items || []).map((i:any)=>`<div class="item">${esc(i.product?.name || 'Product')}<small>${esc(i.product?.sku)}</small>${row(`${i.quantity} × ${money(i.unit_price)}`,money(Number(i.quantity)*Number(i.unit_price)))}${(i.order_item_addons||[]).map((a:any)=>row(`↳ ${a.addon_name}`,`+ ${money(a.addon_price)}`)).join('')}</div>`).join('');
 return `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${esc(invoiceLabel(order))}</title><style>@page{margin:2mm}*{box-sizing:border-box}body{font:11px Arial,sans-serif;color:#111;width:${Number(d.width)-6}mm;max-width:100%;margin:0 auto;padding:2mm;overflow-wrap:anywhere}.center{text-align:center}h1{font-size:18px;margin:4px 0}p{margin:3px 0;white-space:pre-wrap}.line{border-top:1px dashed #555;margin:8px 0}.row{display:flex;justify-content:space-between;gap:5px;margin:4px 0}.row span:last-child{text-align:right}.item{margin:5px 0;break-inside:avoid}.item small{display:block;color:#555}.total{font-size:14px;font-weight:bold}img{max-width:36mm;max-height:25mm;object-fit:contain}</style></head><body><div class="center">${logo?`<img alt="Store logo" src="${esc(logo.startsWith('/') ? new URL(logo,window.location.origin).href : logo)}">`:''}<h1>${esc(d.name)}</h1>${[d.tagline,d.address,d.phone,d.email,d.website].filter(Boolean).map(t=>`<p>${esc(t)}</p>`).join('')}<p><b>${esc(d.title)}</b></p></div><div class="line"></div>${row('Order ID',orderLabel(order))}${row('Invoice No',invoiceLabel(order))}${previousInvoiceLabel(order)?row('Previous Invoice No',previousInvoiceLabel(order)):''}${order.sync_pending?'<p><b>TEMPORARY RECEIPT — OFFLINE SALE — PENDING SYNC</b></p><p>Final invoice assigned after sync.</p>':''}${row('Date / time',new Date(order.created_at).toLocaleString('en-LK'))}${row('Cashier',order.cashier_name || (order.cashier_id?'Cashier Staff':'Storefront'))}${d.showCustomer?row('Customer',order.customer_name)+(order.customer_phone?row('Phone',order.customer_phone):''):''}${row('Fulfillment',order.fulfillment_method)}${order.requested_delivery_date?row('Requested date',order.requested_delivery_date):''}${order.requested_delivery_time?row('Requested time',order.requested_delivery_time):''}${row('Order status',order.status || '')}${row('Payment',order.payment_method || 'Online')}${order.payment_status?row('Payment status',order.payment_status):''}<div class="line"></div>${items}<div class="line"></div>${row('Subtotal',`LKR ${money(order.subtotal)}`)}${row('Delivery',money(order.delivery_charge || 0))}<div class="total">${row('TOTAL',`LKR ${money(order.total)}`)}</div>${order.cash_received!=null?row('Cash received',money(order.cash_received))+row('Change',money(order.change_amount)):''}${order.order_note?`<p>Note: ${esc(order.order_note)}</p>`:''}<div class="line"></div><p class="center">${esc(d.footer)}</p></body></html>`;
}
export function printOrderReceipt(order:any,settings?:any) {
 const win=window.open('','_blank','width=450,height=700');
 if(!win){alert('Allow pop-ups to print the receipt.');return;}
 win.document.write(receiptHTML(order,settings));win.document.close();
 const images=Array.from(win.document.images);
 Promise.all(images.map(img=>img.decode().catch(()=>{}))).then(()=>{if(!win.closed){win.focus();win.print();}});
}
