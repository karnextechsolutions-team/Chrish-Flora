import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export async function POST(request: Request) {
  try {
    const client = await createClient();
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { data: profile } = await client.from('profiles').select('role, is_active').eq('id', user.id).single();
    if (profile?.role !== 'admin' || profile.is_active !== true) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    let body: any;
    try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }); }
    const name = typeof body?.full_name === 'string' ? body.full_name.trim() : '';
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = body?.password;
    const role = body?.role;
    if (!name || name.length > 150 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || (role !== 'staff' && role !== 'admin') || typeof password !== 'string' || password.length < 8 || password.length > 72 || new TextEncoder().encode(password).length > 72 || !password.trim()) {
      return NextResponse.json({ error: 'Enter a valid name, email, role and password (8–72 bytes).' }, { status: 400 });
    }
    const admin = createAdminClient();
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } });
    if (error || !data.user) return NextResponse.json({ error: error?.message || 'Could not create account' }, { status: 400 });
    const id = data.user.id;
    const { error: profileError } = await admin.from('profiles').upsert({ id, full_name: name, role, is_active: true });
    if (profileError) {
      const { error: rollbackError } = await admin.auth.admin.deleteUser(id);
      return NextResponse.json({ error: rollbackError ? 'Profile creation failed. Account cleanup also failed; ask the administrator to check Authentication users.' : 'Profile creation failed. New account was removed. Please retry.' }, { status: 500 });
    }
    return NextResponse.json({ success: true, user: { id, email, full_name: name, role } });
  } catch {
    return NextResponse.json({ error: 'Account creation failed. Check server configuration.' }, { status: 500 });
  }
}
