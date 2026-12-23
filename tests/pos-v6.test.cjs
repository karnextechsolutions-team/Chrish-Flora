// Run from project root after installing dependencies.
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const Module = require('node:module');
function load(file){
 const m=new Module(file,module);
 m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,file);
 return m.exports;
}
const {phoneKey,displayPhone}=load('lib/customer-directory.ts');
const {orderLabel,invoiceLabel,receiptHTML,safeDisplayError}=load('lib/pos-receipt.ts');
const {availableProducts,validateSale,makeLocalSale,syncedSale}=load('lib/pos-local.ts');
for(const phone of ['0771234567','+94 77 123 4567','0094771234567','94771234567','+94 (0)77 1234567','771234567']){
 assert.equal(phoneKey(phone),'94771234567'); assert.equal(displayPhone(phone),'0771234567');
}
for(const phone of ['', '0000000000','Guest','123'])assert.equal(phoneKey(phone),'');
const id='820a80ea-1e6c-430d-89a0-3969eb6f411b';
const product={id:'product-1',name:'Rose',sku:'ROSE',price:100,quantity:5};
const payload={p_order_id:id,p_customer_id:null,p_name:'Guest',p_email:'',p_phone:'',p_note:null,p_method:'Cash',p_cash:200,p_total:100,p_items:[{product_id:product.id,quantity:1}],p_sold_at:'2026-12-22T10:00:00Z',p_invoice_number:'CHI-00001'};
const ledger={scope:'demo',catalog:[product],sales:[]};
validateSale(ledger,payload);
const sale=makeLocalSale(payload,[{product,quantity:1}],{id:'staff',name:'Cashier'},{name:'Chrish Flora',config:{logo:''}});
assert.equal(availableProducts({...ledger,sales:[sale]})[0].quantity,4);
assert.throws(()=>validateSale(ledger,{...payload,p_cash:0}));
assert.throws(()=>validateSale(ledger,{...payload,p_items:[{product_id:product.id,quantity:6}]}));
assert.equal(orderLabel(sale.receipt),'Pending sync');
assert.equal(invoiceLabel(sale.receipt),'CHI-00001');
assert.equal(orderLabel({order_number:'ch-0070'}),'CH-0070');
assert.equal(orderLabel({order_number:id}),'Pending sync');
assert.equal(invoiceLabel({invoice_number:id}),'Pending sync');
assert(!safeDisplayError('Failed POS-'+id).includes(id));
const receipt=receiptHTML(sale.receipt);
assert(!receipt.includes(id));assert(!receipt.includes('Local reference'));assert(receipt.includes('Invoice No'));assert(receipt.includes('CHI-00001'));assert(receipt.includes('Guest'));
const server={id,cashier_id:'staff',order_number:'CH-0070',invoice_number:'CHI-00001',order_items:[]};
let synced=syncedSale(sale,server);assert.equal(synced.state,'synced');assert.equal(synced.receipt.sync_pending,false);assert.equal(orderLabel(synced.receipt),'CH-0070');assert.equal(invoiceLabel(synced.receipt),'CHI-00001');
assert.throws(()=>syncedSale(sale,{...server,invoice_number:'CHI-00002'}));
assert.equal(availableProducts({...ledger,sales:[synced]})[0].quantity,5);
console.log('V6 phone, guest, receipt, stock and sync regression tests passed');
