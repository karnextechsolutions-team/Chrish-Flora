'use client';
// components/admin/POSClient.tsx
import { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import { Search, ShoppingCart, Plus, Minus, Trash2, Printer, RefreshCw } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import type { Product, CartItem } from '@/types';
import type { ReceiptSnapshot } from '@/lib/pos-receipt';
import { makeLocalSale, type Cashier, type SalePayload } from '@/lib/pos-local';
import { usePosLocal } from '@/lib/use-pos-local';
import { parseCartQuantity } from '@/lib/cart-quantity';
import { cashCalculation, money, receiptDetails, safeLogo, orderLabel, invoiceLabel, previousInvoiceLabel, safeDisplayError, printOrderReceipt } from '@/lib/pos-receipt';
import { phoneKey, displayPhone, type CustomerContact } from '@/lib/customer-directory';
import { generateReceiptMessage, shareOnWhatsApp } from '@/lib/whatsapp';

interface Props {
  initialProducts: Product[];
  initialCashier: Cashier;
  initialReceipt: ReceiptSnapshot;
}


export default function POSClient({ initialProducts, initialCashier, initialReceipt }: Props) {
  const local = usePosLocal(initialProducts, initialCashier);
  const products = local.products;
  const [historyOpen,setHistoryOpen] = useState(false);
  const [receiptSnapshot,setReceiptSnapshot] = useState(initialReceipt);
  const pendingCount = local.sales.filter(s=>s.state!=='synced').length;
  const attentionCount = local.sales.filter(s=>s.state==='attention').length;
  // Load the logo into memory while connected so the offline receipt can print it.
  useEffect(()=>{let alive=true;const logo=safeLogo(receiptDetails(initialReceipt).logo);if(logo.startsWith('/'))fetch(logo).then(r=>{if(!r.ok)throw Error('Logo unavailable');return r.blob();}).then(blob=>{const reader=new FileReader();reader.onload=()=>{if(alive&&typeof reader.result==='string'&&safeLogo(reader.result))setReceiptSnapshot({...initialReceipt,config:{...initialReceipt.config,logo:reader.result}});};reader.readAsDataURL(blob);}).catch(()=>{});return()=>{alive=false;};},[initialReceipt]);
  const [categories, setCategories] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  
  // Cart State
  const [cart, setCart] = useState<CartItem[]>([]);
  // Keep invalid/unfinished text visible without putting it into the bill.
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({});
  const cartBodyRef = useRef<HTMLDivElement>(null);
  const checkoutRef = useRef<HTMLDivElement>(null);
  const cartItemsRef = useRef<HTMLDivElement>(null);
  const pendingReveal = useRef<string | null>(null);
  const stockById = new Map(products.map(product => [product.id, product.quantity]));
  const quantityError = (item: CartItem) => {
    const draft = quantityDrafts[item.product.id];
    const issue = parseCartQuantity(draft ?? String(item.quantity), stockById.get(item.product.id) ?? 0).error;
    return issue || (draft !== undefined ? 'Confirm the quantity again.' : '');
  };
  const cartHasQuantityIssues = cart.some(item => !!quantityError(item));
  
  // Customer details and Mode Toggles
  const [customerMode, setCustomerMode] = useState<'walk-in' | 'existing' | 'guest'>('walk-in');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerName, setCustomerName] = useState('');
  const lookupVersion = useRef(0);
  const [customerSpent,setCustomerSpent]=useState<number|null>(null);
  const [customerOrderCount, setCustomerOrderCount] = useState<number | null>(null);
  const [searchingCustomer, setSearchingCustomer] = useState(false);
  const [searchFeedback, setSearchFeedback] = useState('');
  const [orderNote, setOrderNote] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Card' | 'Bank' | 'QR'>('Cash');
  const [cashInput, setCashInput] = useState('');
  const [confirmedPayment, setConfirmedPayment] = useState(false);
  const saleLock = useRef(false);

  // Checkout Success / Receipt State
  const [completing, setCompleting] = useState(false);
  const [createdOrder, setCreatedOrder] = useState<any>(null);
  const [showReceipt, setShowReceipt] = useState(false);
  const [toastMessage, setToastMessage] = useState('');

  // Cashier State
  const cashier = initialCashier;

  // Mobile/Tablet state
  const [posTab, setPosTab] = useState<'products' | 'cart'>('products');

  // Focus ref
  const newSaleBtnRef = useRef<HTMLButtonElement>(null);

  const supabase = createClient();
  const resetCustomer = (mode: typeof customerMode) => { lookupVersion.current++;setCustomerMode(mode);setCustomerPhone('');setCustomerName('');setCustomerOrderCount(null);setCustomerSpent(null);setSearchFeedback('');setSearchingCustomer(false); };
  const changePhone = (value:string) => { lookupVersion.current++; setCustomerPhone(value);if(customerMode==='existing'){setCustomerName('');setCustomerOrderCount(null);setCustomerSpent(null);setSearchFeedback('');setSearchingCustomer(false);} };

  // Categories follow the local stock projection, including queued sales.
  useEffect(() => {
    const cats = Array.from(new Set(products.map(p=>p.category).filter(Boolean))) as string[];
    setCategories(['All',...cats]);
    setSelectedCategory(prev=>prev==='All'||cats.includes(prev)?prev:'All');
  },[local.sales, initialProducts, local.ready, local.busy]);
  useEffect(()=>{if(!createdOrder?.id)return;const match=local.sales.find(s=>s.id===createdOrder.id);if(match?.state==='synced'&&createdOrder.sync_pending)setCreatedOrder(match.receipt);},[local.sales,createdOrder?.id,createdOrder?.sync_pending]);

  // Auto-focus New Sale button when receipt is shown
  useEffect(() => {
    if (showReceipt && newSaleBtnRef.current) {
      newSaleBtnRef.current.focus();
    }
  }, [showReceipt]);

  // Synthetic luxury chime sound using Web Audio API
  const playSuccessChime = () => {
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      const ctx = new AudioContextClass();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, ctx.currentTime); // C5
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      osc.start();
      
      osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.12); // E5
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
      osc.stop(ctx.currentTime + 0.45);
    } catch (e) {
      console.error('Audio chime failed:', e);
    }
  };

  // Filter products based on search and category
  const filteredProducts = products.filter(product => {
    const matchesCategory = selectedCategory === 'All' || product.category === selectedCategory;
    const matchesSearch = 
      product.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
      product.sku.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  const clearQuantityDraft = (productId: string) => {
    setQuantityDrafts(prev => {
      if (prev[productId] === undefined) return prev;
      const next = {...prev};
      delete next[productId];
      return next;
    });
  };

  const scrollCartTo = (target: HTMLElement | null, alignTop = false) => {
    const body = cartBodyRef.current;
    if (!body || !target || !body.clientHeight) return false;
    // Scroll the cart only, not the catalogue or the admin page.
    const viewport = body.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    if (alignTop || rect.top < viewport.top || rect.height > viewport.height) {
      body.scrollTop += rect.top - viewport.top - 8;
    } else if (rect.bottom > viewport.bottom) {
      body.scrollTop += rect.bottom - viewport.bottom + 8;
    }
    return true;
  };

  useEffect(() => {
    if (!pendingReveal.current) return;
    const body = cartBodyRef.current;
    const items = cartItemsRef.current;
    // If all rows fit, return to the start so every added product is visible.
    if (body?.clientHeight && items && items.offsetHeight <= body.clientHeight) {
      body.scrollTop = 0;
      pendingReveal.current = null;
      return;
    }
    const target = document.getElementById(`pos-cart-item-${pendingReveal.current}`);
    if (scrollCartTo(target)) pendingReveal.current = null;
  }, [cart, posTab]);

  const addToCart = (product: Product) => {
    const stock = stockById.get(product.id) ?? 0;
    const current = cart.find(item => item.product.id === product.id);
    const result = parseCartQuantity(String((current?.quantity ?? 0) + 1), stock);
    if (result.quantity === null) { alert(result.error); return; }
    pendingReveal.current = product.id;
    clearQuantityDraft(product.id);
    setCart(prev => {
      const existing = prev.find(item => item.product.id === product.id);
      if (existing) {
        const checked = parseCartQuantity(String(existing.quantity + 1), stock);
        if (checked.quantity === null) return prev;
        const quantity = checked.quantity;
        return prev.map(item => item.product.id === product.id ? {...item, quantity} : item);
      }
      return [...prev, { product, quantity: 1, cartItemId: product.id }];
    });
  };

  const removeFromCart = (productId: string) => {
    clearQuantityDraft(productId);
    setCart(prev => prev.filter(item => item.product.id !== productId));
  };

  const typeQuantity = (productId: string, value: string) => {
    const result = parseCartQuantity(value, stockById.get(productId) ?? 0);
    if (result.quantity === null) {
      setQuantityDrafts(prev => ({...prev, [productId]: value}));
      return;
    }
    const quantity = result.quantity;
    clearQuantityDraft(productId);
    setCart(prev => prev.map(item => item.product.id === productId ? {...item, quantity} : item));
  };

  const updateQty = (productId: string, delta: number) => {
    const item = cart.find(line => line.product.id === productId);
    if (!item) return;
    const next = item.quantity + delta;
    if (next <= 0) { removeFromCart(productId); return; }
    typeQuantity(productId, String(next));
  };

  const handleCustomerPhoneSearch = async () => {
    const key=phoneKey(customerPhone);
    if(!key){setSearchFeedback('Enter a valid mobile number.');return;}
    const request=++lookupVersion.current;
    setSearchingCustomer(true);setSearchFeedback('');setCustomerOrderCount(null);setCustomerSpent(null);setCustomerName('');
    const cached=local.sales.filter(s=>phoneKey(s.payload.p_phone)===key);
    try {
      if(!navigator.onLine)throw Error('Offline');
      const {data,error}=await supabase.rpc('chrish_customer_directory',{p_phone:customerPhone}).abortSignal(AbortSignal.timeout(6000));
      if(error)throw error;
      if(request!==lookupVersion.current)return;
      const contact=(data as CustomerContact[]|null)?.find(c=>c.key===key);
      if(contact){
        // The phone is the POS contact identity. Only use the returned number
        // if it matches the searched number after normalization.
        setCustomerName(contact.name||'');
        setCustomerPhone(displayPhone(phoneKey(contact.phone)===key?contact.phone:customerPhone));
        setCustomerOrderCount(Number(contact.order_count));setCustomerSpent(Number(contact.spent));setSearchFeedback('Customer found.');
      }else if(cached.length){
        const latest=cached[cached.length-1];setCustomerName(latest.payload.p_name);setCustomerPhone(displayPhone(latest.payload.p_phone));setSearchFeedback('Found in local sales; server history not yet available.');
      }else setSearchFeedback('No customer found. Enter name below to save a new customer.');
    }catch{
      if(request!==lookupVersion.current)return;
      if(cached.length){const latest=cached[cached.length-1];setCustomerName(latest.payload.p_name);setCustomerPhone(displayPhone(latest.payload.p_phone));setSearchFeedback('Found on this device. Full history available after reconnecting.');}
      else setSearchFeedback('Customer lookup unavailable. Enter details manually or choose Guest.');
    }finally{if(request===lookupVersion.current)setSearchingCustomer(false);}
  };

  const handleCompleteSale = async () => {
    if (cart.length === 0) {
      alert('Your cart is empty.');
      return;
    }
    if (cartHasQuantityIssues) { alert('Correct the invalid cart quantities before completing the sale.'); return; }
    if (searchingCustomer) return;
    if (customerMode !== 'guest' && (!customerName.trim() || !phoneKey(customerPhone))) {
      alert('Enter a customer name and valid mobile number, or select Guest.');
      return;
    }

    if (saleLock.current || showReceipt || !local.ready || local.busy) return;
    if (!local.online && paymentMethod !== 'Cash') { alert('Cash only during an outage. Verify other payments while connected.'); return; }
    if (paymentMethod === 'Cash' && !cash.enough) { alert('Enter sufficient cash received.'); return; }
    if (paymentMethod !== 'Cash' && !confirmedPayment) { alert('Confirm the payment has been received.'); return; }
    saleLock.current = true;
    setCompleting(true);

    try {
      const id = crypto.randomUUID();
      const payload:SalePayload = {
        p_order_id:id,p_customer_id:null,
        p_name:customerMode==='guest'?'Guest':customerName.trim(),p_email:'',p_phone:customerMode==='guest'?'':displayPhone(customerPhone.trim()),p_note:orderNote||null,p_method:paymentMethod,p_cash:paymentMethod==='Cash'?cash.received:null,p_total:subtotal,p_items:cart.map(i=>({product_id:i.product.id,quantity:i.quantity})),p_sold_at:new Date().toISOString()
      };
      const sale=makeLocalSale(payload,cart,cashier,receiptSnapshot);
      const order=await local.save(sale); // IndexedDB commit BEFORE confirming/printing
      // Play sound chime
      playSuccessChime();

      // 5. Store order for the receipt modal
      setCreatedOrder(order);
      setShowReceipt(true);
      void local.sync();
    } catch (err: any) {
      alert(`Error completing checkout: ${safeDisplayError(String(err.message))}`);
    } finally {
      saleLock.current = false;
      setCompleting(false);
    }
  };

  const handleNewSale = () => {
    setCart([]);
    setQuantityDrafts({});
    pendingReveal.current = null;
    if (cartBodyRef.current) cartBodyRef.current.scrollTop = 0;
    resetCustomer('walk-in');
    setOrderNote('');
    setPaymentMethod('Cash');
    setCashInput('');
    setConfirmedPayment(false);
    setCreatedOrder(null);
    setShowReceipt(false);
  };

  const subtotal = Math.round(cart.reduce((sum, item) => sum + Math.round(Number(item.product.price)*100) * item.quantity, 0))/100;
  const cash = cashCalculation(subtotal,cashInput);
  const bill = receiptDetails(createdOrder?.receipt_snapshot);
  useEffect(() => {setConfirmedPayment(false);}, [subtotal, paymentMethod]);

  return (
    <div className={`pos-workspace h-full min-h-0 flex flex-col overflow-hidden bg-gray-50 font-sans ${completing ? 'pointer-events-none' : ''}`} aria-busy={completing}>
      <div className="shrink-0 border-b bg-white px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
        <span className={`font-semibold ${local.online?'text-emerald-700':'text-amber-700'}`}>{local.online?'Connected / checking':'Offline — local cash sales'}</span>
        <span className="rounded bg-gray-100 px-2 py-1">Pending sync: {pendingCount}</span>
        {!local.online&&<span className="text-amber-700">Temporary receipt offline; Invoice No assigned after sync.</span>}
        {attentionCount>0&&<span className="font-semibold text-red-700">Needs attention: {attentionCount}</span>}
        <button type="button" onClick={()=>void local.sync(true)} disabled={!local.ready||local.busy} className="border rounded px-2 py-1 disabled:opacity-50">{local.busy?'Checking…':'Sync / retry'}</button>
        <button type="button" onClick={()=>setHistoryOpen(v=>!v)} className="border rounded px-2 py-1">Local sales</button>
        {local.notice&&<span role="status" className="text-gray-600 break-words">{safeDisplayError(local.notice)}</span>}
      </div>
      {historyOpen&&<section className="shrink-0 max-h-[35%] overflow-y-auto border-b bg-white p-3 space-y-2 text-xs"><div className="flex justify-between"><strong>Sales saved on this browser</strong><button onClick={()=>setHistoryOpen(false)}>Close</button></div>{local.sales.length===0&&<p>No local sales.</p>}{[...local.sales].reverse().filter((s,i)=>s.state!=='synced'||i<50).map(s=><div key={s.id} className="border rounded p-2 flex flex-wrap items-center justify-between gap-2"><div className="min-w-0 break-all"><strong>{invoiceLabel(s.receipt)}</strong> · {orderLabel(s.receipt)} · LKR {money(s.receipt.total)} · {s.state==='synced'?'Synced':s.state==='attention'?'Needs attention':'Pending sync'}<p>{new Date(s.payload.p_sold_at).toLocaleString()}</p>{s.error&&<p className="text-red-700">{safeDisplayError(s.error)}</p>}</div><button className="border rounded px-2 py-1 disabled:opacity-50" disabled={s.state==='synced'&&!s.receipt.invoice_number} onClick={()=>printOrderReceipt(s.receipt)}>{s.state==='synced'&&!s.receipt.invoice_number?'Sync to refresh invoice':'Print'}</button></div>)}</section>}
      {/* Mobile Sticky Tab Bar */}
      <div className="pos-mode-tabs flex bg-white border-b border-gray-200 sticky top-0 z-20 shrink-0">
        <button
          onClick={() => setPosTab('products')}
          className={`flex-1 py-3 text-center text-sm font-semibold border-b-2 transition-all
            ${posTab === 'products'
              ? 'border-gold-500 text-gold-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'}`}
        >
          Products ({filteredProducts.length})
        </button>
        <button
          onClick={() => setPosTab('cart')}
          className={`flex-1 py-3 text-center text-sm font-semibold border-b-2 transition-all relative
            ${posTab === 'cart'
              ? 'border-gold-500 text-gold-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'}`}
        >
          Cart
          {cart.length > 0 && (
            <span className="ml-1.5 bg-gold-500 text-white text-[10px] px-1.5 py-0.5 rounded-full font-mono">
              {cart.reduce((sum, item) => sum + item.quantity, 0)}
            </span>
          )}
        </button>
      </div>

      <div className="pos-panels flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Left Panel - Product Catalog */}
      <div className={`pos-catalog flex-col flex-1 min-h-0 h-full min-w-0 ${posTab === 'products' ? 'pos-tab-current' : ''}`}>
        {/* Filters Top Bar */}
        <div className="p-4 bg-white border-b border-gray-200 space-y-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 text-gray-400" size={18} />
              <input
                type="text"
                placeholder="Search products by name or SKU..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-gold-500 text-sm text-gray-800"
              />
            </div>
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="text-xs text-gray-500 hover:text-gray-800 font-medium"
              >
                Clear
              </button>
            )}
          </div>

          {/* Categories Scrollable Tabs */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
            {categories.map(cat => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-4 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors
                  ${selectedCategory === cat
                    ? 'bg-gold-500 text-white shadow-sm'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Product Grid Container */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4">
          {filteredProducts.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-gray-400">
              <p className="text-lg font-serif">No products found</p>
              <p className="text-xs">Try adjusting your filters or search terms</p>
            </div>
          ) : (
            <div className="pos-product-grid grid grid-cols-2 gap-4">
              {filteredProducts.map(p => {
                const outOfStock = p.quantity <= 0;
                return (
                  <div
                    key={p.id}
                    onClick={() => !outOfStock && addToCart(p)}
                    className={`bg-white rounded border overflow-hidden flex flex-col cursor-pointer transition-all duration-200 group relative
                      ${outOfStock 
                        ? 'opacity-50 cursor-not-allowed border-gray-200' 
                        : 'border-gray-200 hover:border-gold-500 hover:shadow-md'}`}
                  >
                    {/* Thumbnail Image */}
                    <div className="relative aspect-square w-full bg-gray-100">
                      {p.image_url ? (
                        <Image
                          src={p.image_url}
                          alt={p.name}
                          fill
                          sizes="(max-width: 768px) 50vw, 33vw"
                          className="object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center text-gray-400 font-serif text-sm">
                          No Image
                        </div>
                      )}
                    </div>

                    {/* Product Meta */}
                    <div className="p-3 flex-1 flex flex-col justify-between">
                      <div>
                        <h3 className="font-serif text-sm text-flora-brown font-semibold line-clamp-1 group-hover:text-gold-600 transition-colors">
                          {p.name}
                        </h3>
                        <p className="text-[10px] text-gray-400 font-mono mt-0.5">{p.sku}</p>
                      </div>
                      
                      <div className="mt-2 flex items-center justify-between">
                        <div className="flex items-baseline gap-0.5">
                          <span className="font-sans text-xs text-gold-600/70">LKR</span>
                          <span className="price-small text-gold-600">
                            {p.price.toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                        
                        {/* Stock status indicator badge */}
                        <span className={`text-[9px] px-1.5 py-0.5 rounded font-sans font-medium uppercase tracking-wider
                          ${outOfStock
                            ? 'bg-red-100 text-red-700'
                            : p.quantity <= 5
                              ? 'bg-amber-100 text-amber-700'
                              : 'bg-emerald-100 text-emerald-700'}`}
                        >
                          {outOfStock ? 'OOS' : `${p.quantity} Units`}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right Panel - Cart Sidebar */}
      <div className={`pos-cart-panel bg-flora-brown text-flora-cream flex-col h-full min-h-0 shrink-0 border-l border-white/5 shadow-2xl w-full min-w-0 ${posTab === 'cart' ? 'pos-tab-current' : ''}`}>
        {/* Cart Header */}
        <div className="p-4 shrink-0 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShoppingCart size={20} className="text-gold-400" />
            <h2 className="font-serif text-lg font-semibold tracking-wide text-flora-cream">POS Cart</h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="bg-white/15 px-2 py-0.5 rounded text-xs font-mono whitespace-nowrap">
              {cart.reduce((sum, item) => sum + item.quantity, 0)} Items
            </span>
            {cart.length > 0 && <button type="button" onClick={() => scrollCartTo(checkoutRef.current, true)} aria-label="Go to checkout details" className="text-xs font-semibold text-gold-300 hover:text-white underline underline-offset-2">Checkout ↓</button>}
          </div>
        </div>

        {/* The whole right panel scrolls; customer/payment fields cannot squeeze the item list. */}
        <div ref={cartBodyRef} className="pos-cart-scroll flex-1 min-h-0 overflow-y-auto overscroll-contain">
        <div ref={cartItemsRef} className="p-4 space-y-3" aria-label="Cart items">
          {cart.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-flora-cream/40 py-8">
              <ShoppingCart size={40} className="stroke-[1] mb-2" />
              <p className="font-serif text-sm">Cart is empty</p>
              <p className="text-[10px]">Click products on the left to add</p>
            </div>
          ) : (
            cart.map(item => {
              const issue = quantityError(item);
              return (
              <div id={`pos-cart-item-${item.product.id}`} key={item.product.id} className="bg-white/5 border border-white/10 p-3 rounded space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-serif text-sm font-medium leading-snug line-clamp-2">
                      {item.product.name}
                    </p>
                    <p className="text-[10px] text-flora-cream/50 font-mono mt-0.5">
                      {item.product.sku}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${item.product.name}`}
                    onClick={() => removeFromCart(item.product.id)}
                    className="text-flora-cream/50 hover:text-red-400 p-0.5 transition-colors shrink-0"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                <div className="flex flex-wrap gap-2 items-center justify-between">
                  <div className="flex shrink-0 items-center bg-white/10 rounded">
                    <button
                      type="button"
                      aria-label={`Decrease quantity for ${item.product.name}`}
                      onClick={() => updateQty(item.product.id, -1)}
                      className="p-2.5 hover:bg-white/10 transition-colors rounded-l"
                    >
                      <Minus size={14} />
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      aria-label={`Quantity for ${item.product.name}`}
                      aria-invalid={!!issue}
                      aria-describedby={issue ? `pos-qty-error-${item.product.id}` : undefined}
                      value={quantityDrafts[item.product.id] ?? String(item.quantity)}
                      onFocus={e => e.currentTarget.select()}
                      onChange={e => typeQuantity(item.product.id, e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                        if (e.key === 'Escape') { e.preventDefault(); clearQuantityDraft(item.product.id); e.currentTarget.blur(); }
                      }}
                      className={`w-16 min-w-0 text-center text-sm font-mono font-bold rounded px-1 py-2 bg-white text-gray-900 outline-none border focus:ring-2 focus:ring-gold-400 ${issue ? 'border-red-500' : 'border-transparent'}`}
                    />
                    <button
                      type="button"
                      aria-label={`Increase quantity for ${item.product.name}`}
                      disabled={item.quantity >= (stockById.get(item.product.id) ?? 0)}
                      onClick={() => updateQty(item.product.id, 1)}
                      className="p-2.5 hover:bg-white/10 transition-colors rounded-r disabled:opacity-40"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                  
                  <div className="text-right">
                    <div className="text-[10px] text-flora-cream/50 font-sans flex items-baseline justify-end gap-0.5">
                      <span>LKR</span>
                      <span className="tabular-nums font-semibold">
                        {item.product.price.toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                      </span>
                      <span className="ml-1">ea</span>
                    </div>
                    <div className="flex items-baseline justify-end gap-0.5 mt-0.5">
                      <span className="font-sans text-[10px] text-gold-300/70">LKR</span>
                      <span className="price-small text-gold-300">
                        {(item.product.price * item.quantity).toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>
                </div>
                {issue && <p id={`pos-qty-error-${item.product.id}`} role="alert" className="text-xs text-red-200">{issue} Total uses the last valid quantity.</p>}
              </div>
            );})
          )}
        </div>

        {/* Customer & Payment Form Area */}
        <div ref={checkoutRef} className="border-t border-white/10 p-4 pb-safe space-y-4 bg-black/10">
          <div>
            <label className="text-[10px] uppercase tracking-wider text-flora-cream/60 font-medium block mb-1.5">
              Customer Mode
            </label>
            
            <div className="flex gap-1">
              {([['walk-in','Walk-in'],['existing','Existing'],['guest','Guest']] as const).map(([mode,label])=>
                <button key={mode} type="button" onClick={()=>resetCustomer(mode)} className={`flex-1 py-2 border rounded text-xs font-semibold ${customerMode===mode?'bg-gold-500 border-gold-500 text-white':'border-white/20 text-flora-cream/80'}`}>{label}</button>
              )}
            </div>
          </div>

          {/* Form Fields depend on Mode */}
          {customerMode === 'guest' ? <p className="text-xs text-flora-cream/80">Guest sale — no customer details required.</p> : customerMode === 'existing' ? (
            <div className="space-y-2">
              <label className="text-[10px] uppercase tracking-wider text-flora-cream/60 font-medium block">
                Existing Customer Lookup
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Mobile number..."
                  value={customerPhone}
                  onChange={e => changePhone(e.target.value)}
                  inputMode="tel"
                  onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void handleCustomerPhoneSearch();}}}
                  className="flex-1 min-w-0 px-3 py-1.5 bg-white/5 border border-white/10 text-xs rounded focus:outline-none focus:ring-1 focus:ring-gold-500 placeholder-white/30"
                />
                <button
                  type="button"
                  onClick={handleCustomerPhoneSearch}
                  disabled={searchingCustomer}
                  className="bg-gold-500 hover:bg-gold-600 disabled:bg-gold-800 text-white text-[10px] font-semibold px-3 py-1.5 rounded transition-colors shrink-0 uppercase tracking-wider"
                >
                  {searchingCustomer ? '...' : 'Search'}
                </button>
              </div>
              
              {searchFeedback && (
                <p className="text-[10px] text-gold-300 leading-tight font-medium">
                  {searchFeedback}
                </p>
              )}

              {customerOrderCount !== null && (
                <p className="text-[10px] bg-white/10 border border-white/5 p-1 px-2 rounded font-medium text-gold-300">
                  <span className="font-bold text-white">{customerOrderCount}</span> orders · LKR {money(customerSpent||0)} spent
                </p>
              )}

              <div className="grid grid-cols-2 gap-2 mt-2">
                <input
                  type="text"
                  placeholder="Name"
                  aria-label="Customer name"
                  disabled={searchingCustomer}
                  onChange={e=>setCustomerName(e.target.value)}
                  value={customerName}
                  className="min-w-0 px-3 py-1.5 bg-white/10 border border-white/10 text-xs rounded text-white"
                />
                <input
                  type="tel"
                  placeholder="Mobile Number"
                  aria-label="Customer mobile number"
                  value={phoneKey(customerPhone) ? displayPhone(customerPhone) : ''}
                  readOnly
                  className="min-w-0 px-3 py-1.5 bg-white/10 border border-white/10 text-xs rounded text-white"
                />
              </div>
            </div>
          ) : (
            /* Walk-in Customer Fields */
            <div className="space-y-2">
              <label className="text-[10px] uppercase tracking-wider text-flora-cream/60 font-medium block">
                Walk-in Details
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Name (Required)"
                  value={customerName}
                  onChange={e => setCustomerName(e.target.value)}
                  className="min-w-0 px-3 py-1.5 bg-white/5 border border-white/10 text-xs rounded focus:outline-none focus:ring-1 focus:ring-gold-500 placeholder-white/30"
                />
                <input
                  type="text"
                  required
                  placeholder="Phone (Required)"
                  value={customerPhone}
                  onChange={e => changePhone(e.target.value)}
                  inputMode="tel"
                  className="min-w-0 px-3 py-1.5 bg-white/5 border border-white/10 text-xs rounded focus:outline-none focus:ring-1 focus:ring-gold-500 placeholder-white/30"
                />
              </div>
            </div>
          )}

          {/* Fulfillment & Order Note */}
          <div className="pos-payment-fields grid gap-2">
            <div>
              <label className="text-[10px] uppercase tracking-wider text-flora-cream/60 font-medium block mb-1">
                Fulfillment
              </label>
              <div className="min-w-0 px-3 py-1.5 bg-white/10 border border-white/10 text-xs rounded font-medium text-center cursor-default">
                Store Pickup
              </div>
            </div>
            <div>
              <label className="text-[10px] uppercase tracking-wider text-flora-cream/60 font-medium block mb-1">
                Payment Method
              </label>
              <div className="flex gap-1">
                {(['Cash', 'Bank', 'Card', 'QR'] as const).map(method => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => {setPaymentMethod(method);setCashInput('');setConfirmedPayment(false);}}
                    className={`flex-1 py-1 border text-[10px] rounded transition-all font-semibold uppercase tracking-wider
                      ${paymentMethod === method
                        ? 'bg-gold-500 border-gold-500 text-white'
                        : 'border-white/10 hover:bg-white/5 text-flora-cream/80'}`}
                  >
                    {method}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <textarea
              placeholder="Add order note..."
              rows={2}
              value={orderNote}
              onChange={e => setOrderNote(e.target.value)}
              className="w-full px-3 py-1.5 bg-white/5 border border-white/10 text-xs rounded focus:outline-none focus:ring-1 focus:ring-gold-500 placeholder-white/30 resize-none"
            />
          </div>

          {/* Grand Totals */}
          <div className="border-t border-white/10 pt-3 space-y-1.5">
            <div className="flex justify-between text-xs text-flora-cream/60 items-baseline">
              <span>Subtotal</span>
              <div className="flex items-baseline gap-0.5 font-sans">
                <span className="text-[10px] text-[#C9962A]/70">LKR</span>
                <span className="tabular-nums font-semibold">
                  {subtotal.toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
            <div className="flex justify-between text-xs text-flora-cream/60 items-baseline">
              <span>Delivery Charge</span>
              <div className="flex items-baseline gap-0.5 font-sans">
                <span className="text-[10px] text-[#C9962A]/70">LKR</span>
                <span className="tabular-nums font-semibold">0.00</span>
              </div>
            </div>
            <div className="flex justify-between border-t border-white/10 pt-2 text-gold-400 items-baseline">
              <span className="font-serif text-lg font-bold">Total</span>
              <span className="price-display text-lg text-gold-400 font-bold">
                LKR {subtotal.toLocaleString('en-LK', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          {paymentMethod === 'Cash' ? (
            <section className="rounded border border-white/20 bg-white/5 p-3 space-y-2">
              <label htmlFor="cash-received" className="text-xs font-semibold">Cash received (LKR)</label>
              <input id="cash-received" type="text" inputMode="decimal" autoComplete="off" value={cashInput} onChange={e=>setCashInput(e.target.value)} placeholder="0.00" className="w-full rounded bg-white text-gray-900 text-lg px-3 py-2" />
              <div className="flex flex-wrap gap-1">{[500,1000,2000,5000,10000].map(amount=><button key={amount} type="button" onClick={()=>setCashInput(String(amount))} className="border border-white/20 rounded px-2 py-1 text-xs">{amount.toLocaleString()}</button>)}<button type="button" onClick={()=>setCashInput(subtotal.toFixed(2))} className="border border-white/20 rounded px-2 py-1 text-xs">Exact</button></div>
              <div className="flex justify-between items-center"><span className="text-xs">{cash.enough?'Change to return':'Amount due'}</span><strong className={`text-xl ${cash.enough?'text-green-300':'text-red-300'}`}>LKR {money(cash.enough?cash.change:cash.short)}</strong></div>
              {cashInput && !cash.valid && <p className="text-xs text-red-300">Enter a valid amount (up to two decimal places).</p>}
            </section>
          ) : <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={confirmedPayment} onChange={e=>setConfirmedPayment(e.target.checked)}/> Confirm {paymentMethod === 'Bank' ? 'bank transfer' : paymentMethod.toLowerCase() + ' payment'} received (manual confirmation).</label>}

          {/* Checkout Submit Button */}
          {cartHasQuantityIssues && <p role="alert" className="text-xs text-red-200">Correct the cart quantities before completing the sale.</p>}
          <button
            onClick={handleCompleteSale}
            disabled={completing || searchingCustomer || cartHasQuantityIssues || !local.ready || local.busy || cart.length === 0 || (!local.online && paymentMethod !== 'Cash') || (paymentMethod === 'Cash' ? !cash.enough : !confirmedPayment)}
            className="w-full bg-gold-500 hover:bg-gold-600 disabled:bg-gold-800 disabled:cursor-not-allowed text-white text-sm font-semibold py-3 rounded transition-colors uppercase tracking-widest shadow-lg flex items-center justify-center gap-2"
          >
            {completing ? (
              <>
                <svg className="animate-spin h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
                Processing...
              </>
            ) : (
              'Complete Sale'
            )}
          </button>
        </div>
        </div>
      </div>

      </div>

      {/* Receipt Modal Overlay */}
      {showReceipt && createdOrder && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div 
            id="receipt-modal-container"
            className="bg-white text-gray-800 p-6 rounded-lg max-w-sm w-full shadow-2xl relative flex flex-col max-h-[90vh] print:m-0 print:p-0 print:shadow-none"
          >
            {/* Inline Printer Override Styles */}
            <style>{`
              @media print {
                body {
                  background: white !important;
                  color: black !important;
                }
                nav, aside, header, main, button, footer {
                  display: none !important;
                }
                html, body {
                  height: auto !important;
                  overflow: visible !important;
                }
                #receipt-modal-container {
                  position: absolute;
                  top: 0;
                  left: 0;
                  width: 100% !important;
                  max-width: 100% !important;
                  box-shadow: none !important;
                  border: none !important;
                  margin: 0 !important;
                  padding: 15px !important;
                  display: block !important;
                }
                .no-print {
                  display: none !important;
                }
              }
            `}</style>

            {/* Scrollable Area */}
            <div className="overflow-y-auto pr-1 flex-1">
              {/* Receipt Header */}
              <div className="text-center pb-4 border-b border-dashed border-gray-300">
                {safeLogo(bill.logo) && <img alt="Store logo" src={safeLogo(bill.logo)} className="mx-auto h-16 max-w-full object-contain mb-2" />}
                <h1 className="font-serif text-2xl text-flora-brown font-bold tracking-wide">{bill.name}</h1>
                {[bill.tagline,bill.address,bill.phone,bill.email,bill.website].filter(Boolean).map((line,i)=><p key={i} className="text-[10px] text-gray-600 break-words">{line}</p>)}
                <p className="font-semibold text-xs mt-2">{bill.title}</p>
              </div>

              {createdOrder.sync_pending&&<p className="text-xs bg-amber-50 text-amber-900 p-2 rounded">Saved locally — pending sync. Final Invoice No and Order ID are assigned after sync.</p>}
              {/* Order Meta Info */}
              <div className="py-3 text-[11px] space-y-1 text-gray-600 border-b border-dashed border-gray-300">
                <div className="flex justify-between">
                  <span>Order ID:</span>
                  <span className="font-mono font-semibold text-right">{orderLabel(createdOrder)}</span>
                </div>
                <div className="flex justify-between"><span>Invoice No:</span><span className="font-mono font-semibold">{invoiceLabel(createdOrder)}</span></div>{previousInvoiceLabel(createdOrder)&&<div className="flex justify-between"><span>Previous Invoice No:</span><span className="font-mono">{previousInvoiceLabel(createdOrder)}</span></div>}
                <div className="flex justify-between">
                  <span>Date/Time:</span>
                  <span className="font-mono">{new Date(createdOrder.created_at).toLocaleString()}</span>
                </div>
                <div className="flex justify-between">
                  <span>Cashier Name:</span>
                  <span className="font-medium">{createdOrder.cashier_name || cashier?.name}</span>
                </div>
                <div className="flex justify-between">
                  <span>Fulfillment:</span>
                  <span className="font-semibold uppercase text-gold-600">Store Pickup</span>
                </div>
                <div className="flex justify-between">
                  <span>Payment Method:</span>
                  <span className="font-semibold">{createdOrder.payment_method}</span>
                </div>
                <div className="flex justify-between"><span>Order status:</span><span className="font-semibold text-green-700">{createdOrder.status}</span></div>
                {bill.showCustomer && createdOrder.customer_name && (
                  <div className="border-t border-gray-100 pt-1.5 mt-1.5 text-[10px]">
                    <p className="font-semibold text-gray-700">Customer Details:</p>
                    <div className="flex justify-between gap-2"><span>Customer:</span><span className="font-medium text-right break-words">{createdOrder.customer_name}</span></div>
                    {createdOrder.customer_phone && <div className="flex justify-between gap-2"><span>Mobile:</span><span className="font-medium text-right">{createdOrder.customer_phone}</span></div>}
                  </div>
                )}
              </div>

              {/* Itemized List */}
              <div className="py-3 border-b border-dashed border-gray-300 text-xs">
                <div className="grid grid-cols-12 font-semibold text-gray-600 mb-1.5 text-[10px] uppercase tracking-wider">
                  <span className="col-span-6">Item</span>
                  <span className="col-span-2 text-center">Qty</span>
                  <span className="col-span-4 text-right">Total</span>
                </div>
                <div className="space-y-2">
                  {createdOrder.items.map((item: CartItem) => (
                    <div key={item.cartItemId || item.product.id} className="grid grid-cols-12 text-[11px]">
                      <div className="col-span-6 pr-2">
                        <p className="font-medium text-gray-800 leading-tight">{item.product.name}</p>
                        <p className="text-[9px] text-gray-400 font-mono mt-0.5">{item.product.sku}</p>
                        {item.addons?.map((addon) => (
                          <p key={addon.id} className="text-[9px] text-gray-500 mt-0.5 pl-2 leading-tight">
                            ↳ {addon.name} (+LKR {addon.price.toLocaleString()})
                          </p>
                        ))}
                      </div>
                      <span className="col-span-2 text-center font-sans tabular-nums">{item.quantity}</span>
                      <div className="col-span-4 flex items-baseline justify-end gap-0.5 font-sans">
                        <span className="text-[9px] text-gray-400">LKR</span>
                        <span className="price-small text-gray-800 text-[11px]">
                          {((item.product.price + (item.addonTotal || 0)) * item.quantity).toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Totals */}
              <div className="py-3 text-xs space-y-1.5 text-gray-700">
                <div className="flex justify-between text-[11px] items-baseline">
                  <span>Subtotal</span>
                  <div className="flex items-baseline gap-0.5 font-sans">
                    <span className="text-[9px] text-gray-400">LKR</span>
                    <span className="tabular-nums font-semibold">
                      {createdOrder.subtotal.toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>
                <div className="flex justify-between text-[11px] items-baseline">
                  <span>Delivery Charge</span>
                  <div className="flex items-baseline gap-0.5 font-sans">
                    <span className="text-[9px] text-gray-400">LKR</span>
                    <span className="tabular-nums font-semibold">0.00</span>
                  </div>
                </div>
                <div className="flex justify-between font-serif text-base font-bold text-flora-brown border-t border-dashed border-gray-300 pt-2 items-baseline">
                  <span>Grand Total</span>
                  <span className="price-display text-base text-gold-600 font-bold">
                    LKR {createdOrder.total.toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              {createdOrder.cash_received != null && <div className="py-2 border-t border-dashed text-xs space-y-1"><div className="flex justify-between"><span>Cash received</span><b>LKR {money(createdOrder.cash_received)}</b></div><div className="flex justify-between"><span>Change</span><b>LKR {money(createdOrder.change_amount)}</b></div></div>}
              {/* Footer Thank You */}
              <div className="text-center pt-4 border-t border-dashed border-gray-300 space-y-1">
                <p className="text-xs whitespace-pre-wrap break-words">{bill.footer}</p>
              </div>
            </div>

            {/* Print, WhatsApp Share, & New Sale Buttons */}
            <div className="mt-6 space-y-2 no-print shrink-0">
              <button
                onClick={() => printOrderReceipt(createdOrder)} disabled={createdOrder.sync_pending && local.online && local.busy}
                className="w-full bg-flora-brown hover:bg-gold-950 text-white font-semibold py-2.5 rounded text-xs transition-colors flex items-center justify-center gap-2"
              >
                <Printer size={14} />
                Print Receipt
              </button>

              <button
                onClick={() => {
                  if(createdOrder.sync_pending){alert('Wait for the official order number before sharing.');return;}
                  const message = generateReceiptMessage({
                    orderId: orderLabel(createdOrder),
                    invoiceNo:invoiceLabel(createdOrder),
                     cashReceived: createdOrder.cash_received,
                     changeAmount: createdOrder.change_amount,
                    customerName: createdOrder.customer_name,
                    items: createdOrder.items.map((item: any) => ({
                      name: item.product.name,
                      quantity: item.quantity,
                      unitPrice: item.product.price,
                      order_item_addons: item.addons?.map((a: any) => ({
                        addon_name: a.name,
                        addon_price: a.price,
                      })) || [],
                    })),
                    subtotal: createdOrder.subtotal,
                    deliveryCharge: 0,
                    grandTotal: createdOrder.total,
                    fulfillment: 'Store Pickup',
                    paymentMethod: createdOrder.payment_method,
                    cashierName: cashier?.name || 'Staff',
                    dateTime: new Date(createdOrder.created_at).toLocaleString('en-LK', {
                      day: '2-digit',
                      month: '2-digit', 
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    }),
                  });
                  
                  const phone = createdOrder.customer_phone;
                  
                  if (!phone || phone.trim() === '' || phone === 'N/A') {
                    if (navigator.clipboard) {
                      navigator.clipboard.writeText(message).then(() => {
                        setToastMessage('Receipt copied! Paste in WhatsApp.');
                        setTimeout(() => setToastMessage(''), 3000);
                      });
                    } else {
                      alert('No phone number! Failed to copy receipt to clipboard.');
                    }
                    return;
                  }
                  
                  shareOnWhatsApp(phone, message);
                }}
                className="w-full flex items-center justify-center gap-2 bg-[#25D366] hover:bg-[#1DA855] text-white font-semibold py-2.5 rounded text-xs shadow-[0_4px_12px_rgba(37,211,102,0.2)] hover:shadow-[0_6px_16px_rgba(37,211,102,0.35)] transition-all duration-200"
              >
                <svg 
                  width="14" height="14" viewBox="0 0 24 24" 
                  fill="currentColor"
                >
                  <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                </svg>
                Share via WhatsApp
              </button>

              <button
                ref={newSaleBtnRef}
                onClick={handleNewSale}
                className="w-full bg-gold-500 hover:bg-gold-600 text-white font-semibold py-2.5 rounded text-xs transition-colors flex items-center justify-center gap-2 shadow"
              >
                <RefreshCw size={14} />
                New Sale
              </button>
            </div>
          </div>
        </div>
      )}
      {toastMessage && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 bg-gray-800 text-white text-xs px-4 py-2.5 rounded-full shadow-lg z-[100] animate-fade-in-up font-sans font-medium flex items-center gap-1.5 border border-white/10">
          <span>✓</span> {toastMessage}
        </div>
      )}
    </div>
  );
}
