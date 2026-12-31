import type {Order} from '@/types';
import {orderLabel,invoiceLabel,previousInvoiceLabel} from './pos-receipt';

// Quote every field, double embedded quotes, and protect spreadsheet formula cells.
function csvCell(value: unknown): string {
 let text=String(value??'');
 if(typeof value==='string'&&/^[\s]*[=+@-]/.test(text))text="'"+text;
 return '"'+text.replace(/"/g,'""')+'"';
}

export function buildSalesCsv(orders: Order[], paymentStatus: (order:Order)=>string): string {
 const headers=[
  'Order ID','Invoice No','Previous Invoice No','Date','Time','Customer Name','Customer Phone','Customer Email',
  'Fulfillment','Delivery Address','Distance (km)','Items Count','Product Names','Product SKUs','Total Quantity','Product Details (Qty × Unit Price)',
  'Subtotal (LKR)','Delivery Charge (LKR)','Total (LKR)','Payment Method','Payment Status','Order Status','Order Notes','Cashier'
 ];
 const rows=orders.map(o=>{
  const items=o.order_items||[];
  const name=(item:typeof items[number])=>item.product?.name||item.product?.sku||'Product unavailable';
  const date=new Date(o.pos_sold_at||o.created_at);
  return [
   orderLabel(o),invoiceLabel(o),previousInvoiceLabel(o),
   date.toLocaleDateString('en-LK',{timeZone:'Asia/Colombo'}),date.toLocaleTimeString('en-LK',{timeZone:'Asia/Colombo'}),
   o.customer_name,o.customer_phone,o.customer_email||'',o.fulfillment_method,o.delivery_address||'',
   o.delivery_distance_km??0,items.length,
   items.map(name).join('; '),items.map(i=>i.product?.sku||'').join('; '),
   items.reduce((sum,i)=>sum+Number(i.quantity),0),
   items.map(i=>`${name(i)} × ${i.quantity} @ LKR ${Number(i.unit_price).toFixed(2)}${(i.order_item_addons||[]).map(a=>` + ${a.addon_name} (LKR ${Number(a.addon_price).toFixed(2)})`).join('')}`).join('; '),
   o.subtotal,o.delivery_charge,o.total,o.payment_method||'Online',paymentStatus(o),o.status,o.order_note||'',o.cashier_name||(o.cashier_id?'POS':'Online')
  ];
 });
 // Keep exactly one row per order so summing Total does not multiply revenue.
 return '\uFEFF'+[headers,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n');
}
