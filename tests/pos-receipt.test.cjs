// Run from project root: node tests/pos-receipt.test.cjs (after npm ci)
const assert=require('node:assert/strict');
const ts=require('typescript');
const fs=require('node:fs');
const Module=require('node:module');
const src=fs.readFileSync('lib/pos-receipt.ts','utf8');
const m=new Module('pos-receipt-test',module);m._compile(ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,'pos-receipt-test.js');
const h=m.exports;
for(const [total,input,change,short,enough] of [[3750,'5000',1250,0,true],[3750,'3000',0,750,false],[3750,'3750.00',0,0,true],[0.3,'0.5',0.2,0,true],[99.99,'100',0.01,0,true],[100,'',0,100,false],[100,'-5',0,100,false],[100,'100.001',0,100,false],[100,'Infinity',0,100,false]]){const r=h.cashCalculation(total,input);assert.equal(r.change,change);assert.equal(r.short,short);assert.equal(r.enough,enough)}
assert.equal(h.orderLabel({id:'x',order_number:'ch-10000'}),'ch-10000');assert.equal(h.safeLogo('javascript:alert(1)'),'');assert.equal(h.receiptDetails({name:'Saved name',config:{phone:'123'}},{store_name:'New name'}).name,'Saved name');global.window={location:{origin:'http://localhost:3000'}};const html=h.receiptHTML({id:'a',order_number:'ch-0001',receipt_snapshot:{name:'<script>alert(1)</script>',config:{logo:'',width:'58'}},created_at:'2026-12-16T00:00:00Z',subtotal:3750,total:3750,cash_received:5000,change_amount:1250,order_items:[]});assert(html.includes('&lt;script&gt;'));assert(html.includes('ch-0001'));assert(html.includes('1,250.00'));assert(html.includes('52mm'));assert.equal(h.receiptDetails().logo,'/branding/chrish-logo.webp');assert.equal(h.safeLogo('/branding/chrish-logo.webp'),'/branding/chrish-logo.webp');assert.equal(h.safeLogo('//evil.example/logo.png'),'');assert(h.receiptHTML({id:'x',status:'Completed',created_at:'2026-12-16T00:00:00Z',subtotal:0,total:0,order_items:[]}).includes('Completed'));console.log('Receipt and cash tests passed');
