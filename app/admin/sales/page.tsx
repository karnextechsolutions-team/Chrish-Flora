// app/admin/sales/page.tsx
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import SalesClient from '@/components/admin/SalesClient';

export const dynamic = 'force-dynamic';

export default async function SalesPage() {
  const supabase = await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)redirect('/auth/login');
  const {data:profile}=await supabase.from('profiles').select('role,is_active').eq('id',user.id).single();
  if(!profile?.is_active||!['admin','staff'].includes(profile.role))redirect('/storefront');
  const readOnly=profile.role==='staff';

  const { data: orders } = await supabase
    .from('orders')
    .select('*, order_items(*, product:products(name, sku, image_url), order_item_addons(*))')
    .order('created_at', { ascending: false });

  const { data: settings } = await supabase
    .from('store_settings')
    .select('*')
    .single();

  return <SalesClient readOnly={readOnly} initialOrders={orders || []} storeSettings={settings} />;
}
