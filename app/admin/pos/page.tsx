import { createClient } from '@/lib/supabase/server';
import POSClient from '@/components/admin/POSClient';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';
export default async function POSPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/auth/login');
  const { data: profile } = await supabase.from('profiles').select('role,is_active,full_name').eq('id', user.id).single();
  if (!profile || profile.is_active !== true || !['admin','staff'].includes(profile.role)) redirect('/auth/login');
  const [{ data: products, error }, { data: settings, error: settingsError }] = await Promise.all([
    supabase.from('products').select('*').order('name'),
    supabase.from('store_settings').select('store_name,store_phone,store_email,hq_address,receipt_config').order('updated_at',{ascending:false}).limit(1).maybeSingle()
  ]);
  if (error || settingsError) throw new Error('Unable to initialize POS. Check connection and database migrations.');
  return <POSClient initialProducts={products || []} initialCashier={{id:user.id,name:profile.full_name || user.email || 'Cashier'}} initialReceipt={{name:settings?.store_name,phone:settings?.store_phone,email:settings?.store_email,address:settings?.hq_address,config:settings?.receipt_config || {}}} />;
}
