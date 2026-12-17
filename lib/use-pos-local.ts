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
    const {data,error}=await supabase.rpc('chrish_sync_pos_sale',saved.payload).abortSignal(timeout(6000));
    if(error){if(needsAttention(error)){const next:Ledger={...current,sales:current.sales.map(s=>s.id===saved.id?{...s,state:'attention',error:error.message}:s)};await publish(next);current=next;continue;}connected=false;setNotice(error.message||'Connection unavailable; sale saved locally.');break;}
    // Keep a sale pending if catalog fetch fails; retry the SAME UUID, never insert a second order.
    const completed=syncedSale(saved,data);
    const {data:catalog,error:catalogError}=await supabase.from('products').select('*').order('name').abortSignal(timeout(6000));
    if(catalogError||!catalog){connected=false;setNotice('Sale saved on server; awaiting catalog confirmation.');break;}
    const next:Ledger={...current,catalog,sales:current.sales.map(s=>s.id===saved.id?completed:s)};await publish(next);current=next;
   }catch(e){connected=false;setNotice(e instanceof Error?e.message:'Sync interrupted; sale retained.');break;}
  }
  if(connected&&active.current){try{const {data,error}=await supabase.from('products').select('*').order('name').abortSignal(timeout(6000));if(!error&&data){await publish({...current,catalog:data});setNotice('');}else connected=false;}catch{connected=false;}}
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
    try{if(await hasLocalPending(scope))throw Error('Another cashier has unsynced sales in this browser. Sign in as that cashier and sync before continuing.');void navigator.storage?.persist?.().catch(()=>{});const old=await readLedger(scope);if(disposed)return;await publish({scope,catalog:initialProducts,sales:old?.sales||[]});if(disposed)return;setReady(true);setOnline(navigator.onLine);void sync();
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
 const save=async(sale:LocalSale)=>{if(!ready||!active.current||!ledgerRef.current)throw Error('Local sale storage is not ready.');if(working.current)throw Error('Sync is busy. Try again shortly.');working.current=true;setBusy(true);try{const current=ledgerRef.current;validateSale(current,sale.payload);await publish({...current,sales:[...current.sales,sale]});return sale.receipt;}finally{working.current=false;if(active.current)setBusy(false);}};
 return {products:ledger?availableProducts(ledger):initialProducts,sales:ledger?.sales||[],ready,busy,online,notice,sync,save};
}
