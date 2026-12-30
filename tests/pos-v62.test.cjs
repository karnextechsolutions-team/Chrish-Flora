// Run from the project root: node tests/pos-v62.test.cjs
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const Module = require('node:module');
function load(file) {
 const m=new Module(file,module);
 m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,file);
 return m.exports;
}
const {parseCartQuantity}=load('lib/cart-quantity.ts');
const {validateSale,makeLocalSale,availableProducts}=load('lib/pos-local.ts');
const {receiptHTML}=load('lib/pos-receipt.ts');
for (const [input,expected] of [['1',1],['300',300],['500',500],['00300',300],[' 300 ',300]]) {
 assert.deepEqual(parseCartQuantity(input,500),{quantity:expected,error:''});
}
for (const input of ['', '0', '-1', '1.5', '1e2', 'abc', '501', '9007199254740992', 'Infinity']) {
 const result=parseCartQuantity(input,500);
 assert.equal(result.quantity,null,input); assert(result.error,input);
}
assert.equal(parseCartQuantity('1',0).quantity,null);
assert.equal(parseCartQuantity('300',299).quantity,null);
const product={id:'rose-1',name:'Rose',sku:'ROSE',price:100,quantity:500};
const ledger={scope:'test',catalog:[product],sales:[]};
const payload={p_order_id:'820a80ea-1e6c-430d-89a0-3969eb6f411b',p_customer_id:null,p_name:'Guest',p_email:'',p_phone:'',p_note:null,p_method:'Cash',p_cash:30000,p_total:30000,p_items:[{product_id:'rose-1',quantity:300}],p_sold_at:'2026-12-30T10:00:00Z',p_invoice_number:'CHI-00001'};
validateSale(ledger,payload);
const sale=makeLocalSale(payload,[{product,quantity:300}],{id:'staff',name:'Cashier'},{name:'Chrish Flora',config:{logo:''}});
assert.equal(sale.receipt.total,30000);
assert.equal(sale.receipt.order_items[0].quantity,300);
assert.equal(availableProducts({...ledger,sales:[sale]})[0].quantity,200);
assert(receiptHTML(sale.receipt).includes('300 ×'));
assert.throws(()=>validateSale({...ledger,sales:[sale]},payload),/stock/i);
assert.throws(()=>validateSale(ledger,{...payload,p_items:[{product_id:'rose-1',quantity:501}],p_total:50100,p_cash:50100}),/stock/i);
console.log('V6.2 bulk quantity parsing, stock limit, offline sale, receipt and total passed');
