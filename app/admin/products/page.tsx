// app/admin/products/page.tsx
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import AdminProductsClient from '@/components/admin/AdminProductsClient';

export default async function AdminProductsPage() {
  const supabase = await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)redirect('/auth/login');
  const {data:profile}=await supabase.from('profiles').select('role,is_active').eq('id',user.id).single();
  if(!profile?.is_active||!['admin','staff'].includes(profile.role))redirect('/storefront');
  const readOnly=profile.role==='staff';
  const { data: products } = await supabase
    .from('products')
    .select('*')
    .order('created_at', { ascending: false });

  const { data: reviews } = await supabase
    .from('product_reviews')
    .select('*, product:products(name)')
    .order('created_at', { ascending: false });

  return <AdminProductsClient readOnly={readOnly} initialProducts={products || []} initialReviews={reviews || []} />;
}
