import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import CustomersClient from '@/components/admin/CustomersClient';
import type { CustomerContact } from '@/lib/customer-directory';

export const dynamic = 'force-dynamic';
export default async function CustomersPage() {
 const supabase=await createClient();
 const {data:{user}}=await supabase.auth.getUser();
 if(!user)redirect('/auth/login');
 const {data:profile}=await supabase.from('profiles').select('role,is_active').eq('id',user.id).single();
 if(profile?.role!=='admin'||!profile.is_active)redirect('/admin/pos');
 const {data,error}=await supabase.rpc('chrish_customer_directory');
 return <CustomersClient initialCustomers={(data||[]) as CustomerContact[]} initialError={error?'Customer directory could not load. Check migration 15 and connection.':''}/>;
}
