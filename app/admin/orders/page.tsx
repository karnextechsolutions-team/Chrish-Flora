// app/admin/orders/page.tsx
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import AdminOrdersClient from '@/components/admin/AdminOrdersClient';

export default async function AdminOrdersPage() {
  const supabase = await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)redirect('/auth/login');
  const {data:profile}=await supabase.from('profiles').select('role,is_active').eq('id',user.id).single();
  if(!profile?.is_active||!['admin','staff'].includes(profile.role))redirect('/storefront');
  const staff=profile.role==='staff';
  const { data: orders } = await supabase
    .from('orders')
    .select(`
      *,
      order_items (
        *,
        product:products(*),
        order_item_addons (
          id,
          addon_name,
          addon_price
        )
      )
    `)
    .order('created_at', { ascending: false });

  return <AdminOrdersClient staff={staff} initialOrders={orders || []} />;
}
