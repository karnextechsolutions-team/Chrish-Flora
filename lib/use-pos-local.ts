'use client';
import {useState,useEffect,useRef,useCallback} from 'react';
import {createClient} from '@/lib/supabase/client';
import type {Product} from '@/types';
import {availableProducts,hasLocalPending,readLedger,writeLedger,validateSale,syncedSale,needsAttention,scopeFor,type Cashier,type Ledger,type LocalSale} from './pos-local';

const timeout=(ms:number)=>AbortSignal.timeout(ms);
export function usePosLocal(initialProducts:Product[],cashier:Cashier){
 const scope=scopeFor(cashier.id);
 const ledgerRef=useRef<Ledger|null>(null);const active=useRef(false);const working=useRef(false);
 const [ledger,setLedger]=useState<Ledger|null>(null);const [ready,setReady]=useState(false);const [busy,setBusy]=useState(false);const [online,setOnline]=useState(true);const [notice,setNotice]=useState('');
 const publish=useCallback(async(next:Ledger)=>{const keep=new Set(next.sales.filter(s=>s.state==='synced').slice(-100).map(s=>s.id));next={...next,sales:next.sales.filter(s=>s.state!=='synced'||keep.has(s.id))};await writeLedger(next);ledgerRef.current=next;if(active.current)setLedger(next);},[]);
 const syncInternal=useCallback(async(retry=false)=>{
  const supabase=createClient();let current=ledgerRef.current;if(!current)return;
  if(!navigator.onLine){setOnline(false);return;}
  // getSession is local; the RPC validates the signed-in account and role server-side.
  const {data:{session}}=await Promise.race([supabase.auth.getSession(),new Promise<never>((_,reject)=>setTimeout(()=>reject(Error('Session check timed out')),6000))]);
  if(session?.user.id!==cashier.id){setNotice('Sign in again as the original cashier to sync saved sales.');setOnline(false);return;}
  let connected=true;
  for(const saved of current.sales){if(!active.current)break;if(saved.state==='synced'||(saved.state==='attention'&&!retry))continue;
   try{
    const {data,error}=await supabase.rpc('chrish_sync_pos_sale_v6',saved.payload).abortSignal(timeout(6000));
    if(error){if(needsAttention(error)){const next:Ledger={...current,sales:current.sales.map(s=>s.id===saved.id?{...s,state:'attention',error:error.message}:s)};await publish(next);current=next;continue;}connected=false;setNotice(error.message||'Connection unavailable; sale saved locally.');break;}
    // Keep a sale pending if catalog fetch fails; retry the SAME UUID, never insert a second order.
    const completed=syncedSale(saved,data);
    const {data:catalog,error:catalogError}=await supabase.from('products').select('*').order('name').abortSignal(timeout(6000));
    if(catalogError||!catalog){connected=false;setNotice('Sale saved on server; awaiting catalog confirmation.');break;}
    const next:Ledger={...current,catalog,sales:current.sales.map(s=>s.id===saved.id?completed:s)};await publish(next);current=next;
   }catch(e){connected=false;setNotice(e instanceof Error?e.message:'Sync interrupted; sale retained.');break;}
  }
  if(connected&&active.current){try{const {data,error}=await supabase.from('products').select('*').order('name').abortSignal(timeout(6000));if(!error&&data){await publish({...current,catalog:data});setNotice('');}else connected=false;}catch{connected=false;}}
  if(connected&&active.current){
   const legacy=ledgerRef.current?.sales.filter(s=>s.state==='synced'&&!s.receipt.invoice_number)||[];
   if(legacy.length){try{const {data}=await supabase.from('orders').select('id,order_number,invoice_number').in('id',legacy.map(s=>s.id)).abortSignal(timeout(6000));
    if(data?.length){const metadata=new Map(data.map(o=>[o.id,o]));const ledger=ledgerRef.current!;await publish({...ledger,sales:ledger.sales.map(s=>metadata.has(s.id)?{...s,receipt:{...s.receipt,...metadata.get(s.id)}}:s)});}
   }catch{}}
  }
  if(connected&&active.current&&(current.invoicePool?.length||0)<5){
   try{
    const {data,error}=await supabase.rpc('chrish_reserve_invoices',{p_count:20}).abortSignal(timeout(6000));
    if(error||!Array.isArray(data)||!data.every(n=>typeof n==='string'&&/^CHI-\d+$/.test(n)))throw Error('Invoice reservation unavailable');
    await publish({...ledgerRef.current!,invoicePool:[...(ledgerRef.current?.invoicePool||[]),...data]});
   }catch{setNotice('Could not reserve invoice numbers. Any sale without a reserved number receives its invoice after sync.');}
  }
  if(active.current)setOnline(connected);
 },[cashier.id,publish]);
 const sync=useCallback(async(retry=false)=>{if(!active.current||working.current||!ledgerRef.current)return;working.current=true;setBusy(true);try{await syncInternal(retry);}catch(e){setNotice(e instanceof Error?e.message:'Sync failed; saved sales retained.');setOnline(false);}finally{working.current=false;if(active.current)setBusy(false);}},[syncInternal]);
 useEffect(()=>{
  let disposed=false;let release:()=>void=()=>{};const cancel=new AbortController();
  const start=async()=>{
   setReady(false);setNotice('Preparing local storage; close any other POS tab.');
   if(!navigator.locks){setNotice('Offline sales require a current Chrome/Edge browser on HTTPS or localhost.');return;}
   try{await navigator.locks.request('chrish-pos-exclusive-v1',{signal:cancel.signal},async lock=>{
    if(!lock){if(!disposed)setNotice('POS is open in another tab. Close it and reload this tab.');return;}
    if(disposed)return;active.current=true;
    try{if(await hasLocalPending(scope))throw Error('Another cashier has unsynced sales in this browser. Sign in as that cashier and sync before continuing.');void navigator.storage?.persist?.().catch(()=>{});const old=await readLedger(scope);if(disposed)return;await publish({scope,catalog:initialProducts,sales:old?.sales||[],invoicePool:old?.invoicePool||[]});if(disposed)return;setReady(true);setOnline(navigator.onLine);void sync();
     await new Promise<void>(resolve=>{release=resolve;if(disposed)resolve();});
     // Do not release the terminal lock while an in-flight local write is active.
     while(working.current)await new Promise(resolve=>setTimeout(resolve,50));
    }catch(e){if(!disposed)setNotice(e instanceof Error?e.message:'Cannot initialize local sale storage.');}finally{active.current=false;}
   });}catch(e){if(!disposed)setNotice(e instanceof Error?e.message:'Cannot lock POS terminal.');}
  };
  void start();
  const onOnline=()=>{setOnline(true);void sync();};const onOffline=()=>setOnline(false);const onFocus=()=>{void sync();};
  window.addEventListener('online',onOnline);window.addEventListener('offline',onOffline);window.addEventListener('focus',onFocus);
  const onUnload=(e:BeforeUnloadEvent)=>{if(ledgerRef.current?.sales.some(s=>s.state!=='synced')){e.preventDefault();e.returnValue='';}};
  window.addEventListener('beforeunload',onUnload);
  const timer=window.setInterval(()=>{void sync();},15000);
  return()=>{disposed=true;cancel.abort();active.current=false;release();window.clearInterval(timer);window.removeEventListener('online',onOnline);window.removeEventListener('offline',onOffline);window.removeEventListener('focus',onFocus);window.removeEventListener('beforeunload',onUnload);};
 },[scope,publish,sync,initialProducts]);
 const save=async(sale:LocalSale)=>{if(!ready||!active.current||!ledgerRef.current)throw Error('Local sale storage is not ready.');if(working.current)throw Error('Sync is busy. Try again shortly.');working.current=true;setBusy(true);try{const current=ledgerRef.current;validateSale(current,sale.payload);const pool=current.invoicePool||[];const invoice=pool[0]||null;
  const assigned:LocalSale={...sale,payload:{...sale.payload,p_invoice_number:invoice},receipt:{...sale.receipt,invoice_number:invoice}};
  await publish({...current,invoicePool:pool.slice(invoice?1:0),sales:[...current.sales,assigned]});return assigned.receipt;}finally{working.current=false;if(active.current)setBusy(false);}};
 return {products:ledger?availableProducts(ledger):initialProducts,sales:ledger?.sales||[],ready,busy,online,notice,sync,save,invoiceCount:ledger?.invoicePool?.length||0};
}
