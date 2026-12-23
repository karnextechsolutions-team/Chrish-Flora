-- V6. Apply after 13 and 14. Back up orders first; do not run the old reset script.
BEGIN;
LOCK TABLE public.orders IN ACCESS EXCLUSIVE MODE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS invoice_number text;
CREATE SEQUENCE IF NOT EXISTS public.chrish_invoice_number_seq AS bigint;
CREATE OR REPLACE FUNCTION public.chrish_format_invoice(n bigint) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT 'CHI-' || lpad(n::text,greatest(5,length(n::text)),'0')
$$;
-- Existing public order numbers keep their numeric identity. Existing invoices
-- are assigned in chronological order (tie-break by UUID), exactly once.
ALTER TABLE public.orders DISABLE TRIGGER chrish_assign_order_number;
ALTER TABLE public.orders DISABLE TRIGGER orders_updated_at;
UPDATE public.orders SET order_number=upper(order_number)
WHERE order_number ~ '^ch-[0-9]+$';
WITH numbered AS (
 SELECT id, row_number() OVER (ORDER BY created_at,id) +
   coalesce((SELECT max(substring(invoice_number from 5)::bigint) FROM public.orders WHERE invoice_number ~ '^CHI-[0-9]+$'),0) AS n
 FROM public.orders WHERE invoice_number IS NULL
)
UPDATE public.orders o SET invoice_number=public.chrish_format_invoice(n.n)
FROM numbered n WHERE o.id=n.id;
ALTER TABLE public.orders ENABLE TRIGGER orders_updated_at;
ALTER TABLE public.orders ENABLE TRIGGER chrish_assign_order_number;
ALTER TABLE public.orders ALTER COLUMN invoice_number SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chrish_orders_invoice_number_uidx ON public.orders(invoice_number);
SELECT setval('public.chrish_invoice_number_seq', greatest(
 (SELECT last_value FROM public.chrish_invoice_number_seq),
 coalesce((SELECT max(substring(invoice_number from 5)::bigint) FROM public.orders),0),1),
 (SELECT is_called FROM public.chrish_invoice_number_seq) OR EXISTS(SELECT 1 FROM public.orders));
SELECT setval('public.chrish_order_number_seq', greatest(
 (SELECT last_value FROM public.chrish_order_number_seq),
 coalesce((SELECT max(substring(order_number from 4)::bigint) FROM public.orders WHERE order_number ~ '^CH-[0-9]+$'),0),1),
 (SELECT is_called FROM public.chrish_order_number_seq) OR EXISTS(SELECT 1 FROM public.orders));
CREATE OR REPLACE FUNCTION public.chrish_next_order_number() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n text;
BEGIN
 n:=nextval('public.chrish_order_number_seq'::regclass)::text;
 RETURN 'CH-'||lpad(n,greatest(4,length(n)),'0');
END $$;
-- Reserved invoice numbers are globally unique, never recycled, and only
-- redeemable by the authenticated cashier who reserved them.
CREATE TABLE IF NOT EXISTS public.chrish_invoice_reservations (
 invoice_number text PRIMARY KEY, cashier_id uuid NOT NULL,
 sale_id uuid UNIQUE, reserved_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.chrish_invoice_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chrish_invoice_reservations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.chrish_invoice_number_seq FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.chrish_reserve_invoices(p_count integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb:='[]'::jsonb; n text;
BEGIN
 IF NOT (public.is_admin() OR public.chrish_is_staff()) THEN RAISE EXCEPTION 'Active cashier required'; END IF;
 IF p_count IS NULL OR p_count NOT BETWEEN 1 AND 25 THEN RAISE EXCEPTION 'Invalid reservation count'; END IF;
 FOR i IN 1..p_count LOOP
  n:=public.chrish_format_invoice(nextval('public.chrish_invoice_number_seq'::regclass));
  INSERT INTO public.chrish_invoice_reservations(invoice_number,cashier_id) VALUES(n,auth.uid());
  result:=result||jsonb_build_array(n);
 END LOOP;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.chrish_reserve_invoices(integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.chrish_reserve_invoices(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.chrish_assign_order_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.order_number:=public.chrish_next_order_number();
  SELECT r.invoice_number INTO NEW.invoice_number FROM public.chrish_invoice_reservations r
  WHERE r.sale_id=NEW.id AND r.cashier_id=NEW.cashier_id;
  IF NEW.invoice_number IS NULL THEN
   NEW.invoice_number:=public.chrish_format_invoice(nextval('public.chrish_invoice_number_seq'::regclass));
  END IF;
 ELSE
  NEW.order_number:=OLD.order_number;
  NEW.invoice_number:=OLD.invoice_number;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS chrish_assign_order_number ON public.orders;
CREATE TRIGGER chrish_assign_order_number BEFORE INSERT OR UPDATE OF order_number,invoice_number ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.chrish_assign_order_number();

-- Preserve transactional stock and payment checks, allow only the explicit
-- Guest/blank-phone case. Existing V5 queued payloads remain compatible.
DO $$
DECLARE def text;
 old_check text:='IF nullif(btrim(p_name),'''') IS NULL OR nullif(btrim(p_phone),'''') IS NULL THEN RAISE EXCEPTION ''Customer name and phone required''; END IF;';
 new_check text:='IF nullif(btrim(p_name),'''') IS NULL OR (nullif(btrim(p_phone),'''') IS NULL AND NOT (p_name = ''Guest'' AND p_customer_id IS NULL AND p_phone = '''')) THEN RAISE EXCEPTION ''Customer name and phone required''; END IF;';
BEGIN
 SELECT pg_get_functiondef('public.chrish_complete_pos_sale(uuid,uuid,text,text,text,text,text,numeric,numeric,jsonb)'::regprocedure) INTO def;
 IF strpos(def,old_check)>0 THEN EXECUTE replace(def,old_check,new_check);
 ELSIF strpos(def,new_check)=0 THEN RAISE EXCEPTION 'Unexpected POS RPC version; migration stopped'; END IF;
END $$;
-- Dedicated wrapper leaves the existing V5 RPC available for old queued sales.
CREATE OR REPLACE FUNCTION public.chrish_sync_pos_sale_v6(
 p_order_id uuid,p_customer_id uuid,p_name text,p_email text,p_phone text,
 p_note text,p_method text,p_cash numeric,p_total numeric,p_items jsonb,p_sold_at timestamptz,
 p_invoice_number text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing public.orders%ROWTYPE; result jsonb;
BEGIN
 IF NOT (public.is_admin() OR public.chrish_is_staff()) THEN RAISE EXCEPTION 'Active cashier required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_order_id::text,0));
 SELECT * INTO existing FROM public.orders WHERE id=p_order_id;
 IF FOUND THEN
  IF existing.cashier_id IS DISTINCT FROM auth.uid() OR
   (p_invoice_number IS NOT NULL AND existing.invoice_number IS DISTINCT FROM p_invoice_number) THEN
   RAISE EXCEPTION 'Invoice already belongs to a different sale';
  END IF;
 ELSIF p_invoice_number IS NOT NULL THEN
  UPDATE public.chrish_invoice_reservations SET sale_id=p_order_id
   WHERE invoice_number=p_invoice_number AND cashier_id=auth.uid() AND (sale_id IS NULL OR sale_id=p_order_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Reserved invoice unavailable; ask administrator'; END IF;
 END IF;
 result:=public.chrish_sync_pos_sale(p_order_id,p_customer_id,p_name,p_email,p_phone,p_note,p_method,p_cash,p_total,p_items,p_sold_at);
 IF p_invoice_number IS NOT NULL AND result->>'invoice_number' IS DISTINCT FROM p_invoice_number THEN
  RAISE EXCEPTION 'Invoice mismatch; no sale committed';
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.chrish_sync_pos_sale_v6(uuid,uuid,text,text,text,text,text,numeric,numeric,jsonb,timestamptz,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.chrish_sync_pos_sale_v6(uuid,uuid,text,text,text,text,text,numeric,numeric,jsonb,timestamptz,text) TO authenticated;

-- Canonical Sri Lankan mobile: 07xxxxxxxx, +947xxxxxxxx, 00947xxxxxxxx
-- and 947xxxxxxxx all resolve to the same phone. Other real international
-- numbers retain their digits. Blank / dummy contacts are not customers.
CREATE OR REPLACE FUNCTION public.chrish_phone_key(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH x AS (SELECT regexp_replace(coalesce(p,''),'[^0-9]','','g') AS d),
 y AS (SELECT CASE WHEN d LIKE '00%' THEN substring(d from 3) ELSE d END AS d FROM x)
 SELECT CASE WHEN d ~ '^07[0-9]{8}$' THEN '94'||substring(d from 2)
 WHEN d ~ '^7[0-9]{8}$' THEN '94'||d
 WHEN d ~ '^9407[0-9]{8}$' THEN '94'||substring(d from 4)
 WHEN d ~ '^[1-9][0-9]{7,14}$' THEN d ELSE NULL END FROM y
$$;
CREATE INDEX IF NOT EXISTS chrish_orders_phone_key_idx ON public.orders(public.chrish_phone_key(customer_phone));
CREATE INDEX IF NOT EXISTS chrish_profiles_phone_key_idx ON public.profiles(public.chrish_phone_key(phone));
-- A contact directory, not fake Auth users. The order itself is the durable
-- purchase record, so all prior and future POS purchases appear automatically.
-- Staff may perform exact-phone lookups only; admin may browse all contacts.
CREATE OR REPLACE FUNCTION public.chrish_customer_directory(p_phone text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE needle text:=public.chrish_phone_key(p_phone); result jsonb;
BEGIN
 IF NOT public.is_admin() AND NOT public.chrish_is_staff() THEN RAISE EXCEPTION 'Access denied'; END IF;
 IF NOT public.is_admin() AND needle IS NULL THEN RAISE EXCEPTION 'Enter a valid phone number'; END IF;
 IF p_phone IS NOT NULL AND needle IS NULL THEN RETURN '[]'::jsonb; END IF;
 WITH profiles AS (
  SELECT p.id, coalesce(public.chrish_phone_key(p.phone),last_order.k,'profile:'||p.id::text) k,
   coalesce(nullif(p.full_name,''),'Customer') name,
   CASE WHEN public.chrish_phone_key(p.phone) IS NOT NULL THEN p.phone ELSE coalesce(last_order.phone,p.phone,'') END phone,
   coalesce(u.email,'') email,p.created_at,p.is_active
  FROM public.profiles p LEFT JOIN auth.users u ON u.id=p.id
  LEFT JOIN LATERAL (
   SELECT o.customer_phone phone,public.chrish_phone_key(o.customer_phone) k
   FROM public.orders o WHERE o.user_id=p.id AND public.chrish_phone_key(o.customer_phone) IS NOT NULL
   ORDER BY o.created_at DESC,o.id DESC LIMIT 1
  ) last_order ON public.chrish_phone_key(p.phone) IS NULL
  WHERE p.role='customer'
 ), orders AS (
  SELECT o.*,coalesce(public.chrish_phone_key(o.customer_phone),p.k) k
  FROM public.orders o LEFT JOIN profiles p ON p.id=o.user_id
  WHERE NOT (o.customer_name='Guest' AND coalesce(o.customer_phone,'')='')
 ), contacts AS (
  SELECT k,name,phone,email,created_at, true registered FROM profiles
  UNION ALL
  SELECT k,customer_name,customer_phone,
   CASE WHEN customer_email LIKE 'walkin%@chrishflora.lk' THEN '' ELSE coalesce(customer_email,'') END,
   created_at,false FROM orders WHERE k IS NOT NULL
 ), grouped AS (
  SELECT k,min(created_at) joined,bool_or(registered) registered,
   (array_agg(name ORDER BY created_at DESC) FILTER(WHERE nullif(btrim(name),'') IS NOT NULL))[1] name,
   (array_agg(phone ORDER BY created_at DESC) FILTER(WHERE nullif(btrim(phone),'') IS NOT NULL))[1] phone,
   (array_agg(email ORDER BY created_at DESC) FILTER(WHERE nullif(btrim(email),'') IS NOT NULL))[1] email
  FROM contacts WHERE needle IS NULL OR k=needle GROUP BY k
 ), accounts AS (
  SELECT k,jsonb_agg(jsonb_build_object('id',id,'name',name,'email',email,'active',is_active) ORDER BY email,id) items
  FROM profiles WHERE public.is_admin() GROUP BY k
 ), stats AS (
  SELECT k,count(*) FILTER(WHERE status<>'Cancelled') order_count,
   coalesce(sum(total) FILTER(WHERE status<>'Cancelled' AND
    (payment_status='paid' OR (status IN ('Completed','Delivered') AND payment_method='Cash' AND coalesce(payment_status,'') NOT IN ('failed','cancelled')))),0) spent,
   jsonb_agg(jsonb_build_object('order_number',order_number,'invoice_number',invoice_number,'total',total,'status',status,'created_at',created_at) ORDER BY created_at DESC) history
  FROM orders WHERE k IS NOT NULL AND (needle IS NULL OR k=needle) GROUP BY k
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',g.k,'name',g.name,'phone',g.phone,'email',g.email,'joined',g.joined,'registered',g.registered,
 'order_count',coalesce(s.order_count,0),'spent',coalesce(s.spent,0),'accounts',coalesce(a.items,'[]'::jsonb),'history',CASE WHEN public.is_admin() THEN coalesce(s.history,'[]'::jsonb) ELSE '[]'::jsonb END) ORDER BY g.joined DESC),'[]'::jsonb)
 INTO result FROM grouped g LEFT JOIN stats s USING(k) LEFT JOIN accounts a USING(k);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.chrish_customer_directory(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.chrish_customer_directory(text) TO authenticated;

-- Staff retain fulfilment updates for open website orders, but cannot cancel
-- orders or modify completed / paid POS sales through the old Orders page.
CREATE OR REPLACE FUNCTION public.chrish_guard_staff_order_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF current_user NOT IN ('postgres','service_role','supabase_admin') AND public.chrish_is_staff() THEN
  IF (to_jsonb(NEW)-ARRAY['status','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','updated_at']) THEN
   RAISE EXCEPTION 'Staff may only update order status';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND
    (OLD.cashier_id IS NOT NULL OR OLD.status IN ('Completed','Delivered','Cancelled') OR NEW.status='Cancelled') THEN
   RAISE EXCEPTION 'Only an administrator can cancel or modify a closed sale';
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS chrish_guard_staff_order_update ON public.orders;
CREATE TRIGGER chrish_guard_staff_order_update BEFORE UPDATE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.chrish_guard_staff_order_update();
-- Read-only staff catalogue and sales access is enforced server-side as well.
-- Restrictive delete policies prevent even a broader legacy permissive policy
-- from granting staff record deletion. Existing admin/customer rights retained.
DO $$
DECLARE r record;
BEGIN
 FOR r IN SELECT schemaname,tablename FROM pg_tables WHERE schemaname='public' AND rowsecurity LOOP
  EXECUTE format('DROP POLICY IF EXISTS chrish_no_staff_delete ON %I.%I',r.schemaname,r.tablename);
  EXECUTE format('CREATE POLICY chrish_no_staff_delete ON %I.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (NOT public.chrish_is_staff())',r.schemaname,r.tablename);
 END LOOP;
END $$;
DROP POLICY IF EXISTS chrish_no_staff_product_update ON public.products;
CREATE POLICY chrish_no_staff_product_update ON public.products AS RESTRICTIVE FOR UPDATE TO authenticated
USING (NOT public.chrish_is_staff()) WITH CHECK (NOT public.chrish_is_staff());
DROP POLICY IF EXISTS chrish_no_staff_product_insert ON public.products;
CREATE POLICY chrish_no_staff_product_insert ON public.products AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (NOT public.chrish_is_staff());
DROP POLICY IF EXISTS chrish_no_staff_storage_delete ON storage.objects;
CREATE POLICY chrish_no_staff_storage_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
USING (NOT public.chrish_is_staff());
NOTIFY pgrst,'reload schema';
COMMIT;
