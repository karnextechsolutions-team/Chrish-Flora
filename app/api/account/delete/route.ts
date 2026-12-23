import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export async function POST() {
  try {
    const userSupabase = await createClient();
    const { data: { user } } = await userSupabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const {data:profile}=await userSupabase.from('profiles').select('role').eq('id',user.id).single();
    if(profile?.role!=='customer')return NextResponse.json({error:'Only customer accounts may self-delete'},{status:403});
    const adminSupabase = createAdminClient();

    // Delete user from auth (profiles has ON DELETE CASCADE constraint, so it will delete the profile automatically)
    const { error: deleteError } = await adminSupabase.auth.admin.deleteUser(user.id);

    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
