-- Apply after 10-pos-receipts.sql and earlier migrations. No sale deletion or numbering reset.
BEGIN;
-- The reviewed baseline's is_admin() incorrectly includes staff. Restore admin-only writes.
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role='admin' AND is_active=true);
$$;
CREATE OR REPLACE FUNCTION public.chrish_is_staff() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role='staff' AND is_active=true);
$$;
-- Public product policy still only exposes storefront-active products to customers.
DROP POLICY IF EXISTS "Chrish staff read POS catalog" ON public.products;
CREATE POLICY "Chrish staff read POS catalog" ON public.products FOR SELECT TO authenticated USING (public.chrish_is_staff());
-- Staff can perform existing POS customer lookup and order handling, not admin management.
DROP POLICY IF EXISTS "Chrish staff read customer profiles" ON public.profiles;
CREATE POLICY "Chrish staff read customer profiles" ON public.profiles FOR SELECT TO authenticated USING (public.chrish_is_staff() AND role='customer');
DROP POLICY IF EXISTS "Chrish staff read orders" ON public.orders;
CREATE POLICY "Chrish staff read orders" ON public.orders FOR SELECT TO authenticated USING (public.chrish_is_staff());
DROP POLICY IF EXISTS "Chrish staff update order status" ON public.orders;
CREATE POLICY "Chrish staff update order status" ON public.orders FOR UPDATE TO authenticated USING (public.chrish_is_staff()) WITH CHECK (public.chrish_is_staff());
DROP POLICY IF EXISTS "Chrish staff read order items" ON public.order_items;
CREATE POLICY "Chrish staff read order items" ON public.order_items FOR SELECT TO authenticated USING (public.chrish_is_staff());
-- Prevent self-service profile edits from changing privileged fields.
CREATE OR REPLACE FUNCTION public.chrish_guard_profile_access() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF (NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active OR NEW.id IS DISTINCT FROM OLD.id)
 AND current_user NOT IN ('postgres','service_role','supabase_admin') AND NOT public.is_admin() THEN
  RAISE EXCEPTION 'Only an active administrator can change account permissions';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS chrish_guard_profile_access ON public.profiles;
CREATE TRIGGER chrish_guard_profile_access BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.chrish_guard_profile_access();
-- Staff may update order status, but not alter amounts, payment data, customer or receipt.
CREATE OR REPLACE FUNCTION public.chrish_guard_staff_order_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF current_user NOT IN ('postgres','service_role','supabase_admin') AND public.chrish_is_staff() THEN
  IF (to_jsonb(NEW)-ARRAY['status','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','updated_at']) THEN
   RAISE EXCEPTION 'Staff may only update order status';
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS chrish_guard_staff_order_update ON public.orders;
CREATE TRIGGER chrish_guard_staff_order_update BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.chrish_guard_staff_order_update();
-- Known existing storage policies also allowed staff writes; keep public image reads.
DROP POLICY IF EXISTS "Admins can upload product images" ON storage.objects;
CREATE POLICY "Admins can upload product images" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id='product-images' AND public.is_admin());
DROP POLICY IF EXISTS "Admins can delete product images" ON storage.objects;
CREATE POLICY "Admins can delete product images" ON storage.objects FOR DELETE TO authenticated USING (bucket_id='product-images' AND public.is_admin());
DROP POLICY IF EXISTS "Admins can upload banner images" ON storage.objects;
CREATE POLICY "Admins can upload banner images" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id='promotional-banners' AND public.is_admin());
DROP POLICY IF EXISTS "Admins can delete banner images" ON storage.objects;
CREATE POLICY "Admins can delete banner images" ON storage.objects FOR DELETE TO authenticated USING (bucket_id='promotional-banners' AND public.is_admin());
DROP POLICY IF EXISTS "Admins can manage addon images" ON storage.objects;
CREATE POLICY "Admins can manage addon images" ON storage.objects FOR ALL TO authenticated USING (bucket_id='addon-images' AND public.is_admin()) WITH CHECK (bucket_id='addon-images' AND public.is_admin());
-- Preserve exact deployed function, including bill sequence, receipt branding, Completed status,
-- transactional writes, cashier authorization and stock/price/cash validation.
DO $$
DECLARE def text; old_check text := 'IF NOT FOUND OR NOT v_product.is_active OR v_product.quantity<v_line.quantity THEN'; new_check text := 'IF NOT FOUND OR v_product.quantity<v_line.quantity THEN';
BEGIN
 SELECT pg_get_functiondef('public.chrish_complete_pos_sale(uuid,uuid,text,text,text,text,text,numeric,numeric,jsonb)'::regprocedure) INTO def;
 IF strpos(def, old_check)>0 THEN
  IF (length(def)-length(replace(def,old_check,'')))/length(old_check)<>1 THEN RAISE EXCEPTION 'Unexpected POS function; no changes applied'; END IF;
  EXECUTE replace(def,old_check,new_check);
 ELSIF strpos(def,new_check)=0 THEN RAISE EXCEPTION 'POS function differs from reviewed version; no changes applied'; END IF;
END $$;
-- Default newly inserted products to website hidden if a client omits the flag.
ALTER TABLE public.products ALTER COLUMN is_active SET DEFAULT false;
NOTIFY pgrst, 'reload schema';
COMMIT;
