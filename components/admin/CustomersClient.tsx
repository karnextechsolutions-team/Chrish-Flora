'use client';
import {useState,useMemo} from 'react';
import {Search,ChevronDown,ChevronRight,RefreshCw} from 'lucide-react';
import {createClient} from '@/lib/supabase/client';
import {displayPhone,phoneKey,type CustomerContact,type CustomerAccount} from '@/lib/customer-directory';
import {money} from '@/lib/pos-receipt';

export default function CustomersClient({initialCustomers,initialError}:{initialCustomers:CustomerContact[];initialError:string}){
 const [customers,setCustomers]=useState(initialCustomers);
 const [query,setQuery]=useState('');
 const [expanded,setExpanded]=useState<string|null>(null);
 const [error,setError]=useState(initialError);
 const [busy,setBusy]=useState(false);
 const [accountBusy,setAccountBusy]=useState<string|null>(null);
 const [page,setPage]=useState(0);
 const filtered=useMemo(()=>{const q=query.trim().toLowerCase(),digits=q.replace(/[^0-9]/g,'');return customers.filter(c=>!q||[c.name,c.email,c.phone,displayPhone(c.phone)].some(v=>(v||'').toLowerCase().includes(q))||(digits.length>=3&&phoneKey(c.phone).includes(phoneKey(q)||digits)));},[customers,query]);
 const refresh=async()=>{setBusy(true);try{const {data,error}=await createClient().rpc('chrish_customer_directory');if(error)throw error;setCustomers(data||[]);setError('');setPage(0);}catch{setError('Could not refresh customers. Please retry.');}finally{setBusy(false);}};
 const toggleAccount=async(account:CustomerAccount)=>{
  if(!confirm(`${account.active?'Block':'Unblock'} website account ${account.email||account.name}?`))return;
  setAccountBusy(account.id);
  try{
   const {data,error}=await createClient().from('profiles').update({is_active:!account.active}).eq('id',account.id).eq('role','customer').select('id').maybeSingle();
   if(error||!data)throw Error('Account update failed.');
   setCustomers(prev=>prev.map(c=>({...c,accounts:c.accounts.map(a=>a.id===account.id?{...a,active:!a.active}:a)})));
   setError('');
  }catch{setError('Could not update customer account. Refresh and retry.');}finally{setAccountBusy(null);}
 };
 return <div className="space-y-5">
  <div className="flex flex-wrap gap-3 items-start justify-between"><div><h1 className="font-serif text-3xl text-flora-brown">Customer Directory</h1><p className="text-sm text-gray-500 mt-1">POS and website customers grouped by mobile number.</p></div><button disabled={busy} onClick={refresh} className="btn-outline flex items-center gap-2"><RefreshCw size={16}/>{busy?'Refreshing…':'Refresh'}</button></div>
  {error&&<p role="alert" className="bg-red-50 text-red-700 p-3 rounded">{error}</p>}
  <div className="relative max-w-xl"><Search size={18} className="absolute left-3 top-3 text-gray-400"/><input aria-label="Search customers" className="w-full bg-white border rounded pl-10 pr-3 py-2.5 text-sm" placeholder="Search by mobile number, name or email…" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></div>
  <p className="text-xs text-gray-500">{filtered.length} customers · Spend includes paid, non-cancelled sales.</p>
  <div className="bg-white border rounded overflow-hidden">
   <div className="overflow-x-auto"><table className="w-full min-w-[780px] text-sm text-left">
    <thead className="bg-gray-50 text-gray-500 text-xs uppercase"><tr>{['Customer','Mobile','Email','First seen','Orders','Total spent'].map(h=><th className="px-4 py-3" key={h}>{h}</th>)}</tr></thead>
    <tbody>{filtered.slice(page*25,page*25+25).map(c=><CustomerRows key={c.key} customer={c} accountBusy={accountBusy} onToggleAccount={toggleAccount} open={expanded===c.key} onToggle={()=>setExpanded(expanded===c.key?null:c.key)}/>)}{!filtered.length&&<tr><td colSpan={6} className="text-center text-gray-400 py-12">No customers found.</td></tr>}</tbody>
   </table></div>
   {filtered.length>25&&<div className="border-t p-3 flex justify-between items-center text-sm"><button disabled={page===0} onClick={()=>setPage(p=>p-1)} className="btn-outline disabled:opacity-40">Previous</button><span>Page {page+1} / {Math.ceil(filtered.length/25)}</span><button disabled={(page+1)*25>=filtered.length} onClick={()=>setPage(p=>p+1)} className="btn-outline disabled:opacity-40">Next</button></div>}
  </div>
 </div>;
}
function CustomerRows({customer:c,open,onToggle,accountBusy,onToggleAccount}:{customer:CustomerContact;open:boolean;onToggle:()=>void;accountBusy:string|null;onToggleAccount:(account:CustomerAccount)=>void}){
 return <><tr className="border-t hover:bg-gray-50">
  <td className="px-4 py-4"><button onClick={onToggle} aria-expanded={open} className="flex items-center gap-2 text-left font-semibold text-flora-brown">{open?<ChevronDown size={16}/>:<ChevronRight size={16}/>}<span>{c.name||'Customer'}<small className="block font-normal text-gray-500">{c.registered?'Registered':'POS / guest checkout contact'}</small></span></button></td>
  <td className="px-4 py-4 font-mono">{displayPhone(c.phone)||'—'}</td><td className="px-4 py-4 break-all">{c.email||'—'}</td><td className="px-4 py-4">{new Date(c.joined).toLocaleDateString('en-LK')}</td><td className="px-4 py-4 tabular-nums">{c.order_count}</td><td className="px-4 py-4 font-semibold whitespace-nowrap">LKR {money(c.spent)}</td>
 </tr>{open&&<tr><td colSpan={6} className="bg-gray-50 px-4 py-4">{c.accounts?.length>0&&<div className="mb-4 space-y-2"><h3 className="font-semibold">Website accounts</h3>{c.accounts.map(account=><div key={account.id} className="flex items-center justify-between flex-wrap gap-2"><span>{account.email||account.name} <span className="text-gray-500">· {account.active?'Active':'Blocked'}</span></span><button className="btn-outline text-xs disabled:opacity-50" disabled={accountBusy!==null} onClick={()=>onToggleAccount(account)}>{accountBusy===account.id?'Updating…':account.active?'Block account':'Unblock account'}</button></div>)}</div>}<h3 className="font-semibold mb-2">Purchase history</h3>{c.history.length===0?<p className="text-gray-500">No purchases yet.</p>:<div className="max-h-72 overflow-auto"><table className="w-full text-xs"><thead><tr>{['Order ID','Invoice No','Date','Status','Amount'].map(x=><th key={x} className="text-left p-2">{x}</th>)}</tr></thead><tbody>{c.history.map(o=><tr key={o.invoice_number} className="border-t"><td className="p-2">{o.order_number}</td><td className="p-2">{o.invoice_number}</td><td className="p-2">{new Date(o.created_at).toLocaleString('en-LK')}</td><td className="p-2">{o.status}</td><td className="p-2">LKR {money(o.total)}</td></tr>)}</tbody></table></div>}</td></tr>}</>;
}
