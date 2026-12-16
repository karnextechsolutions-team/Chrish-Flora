-- Chrish Flora: apply once after existing migrations 02–09. Safe to rerun.
BEGIN;
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS receipt_config jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS order_number text,
 ADD COLUMN IF NOT EXISTS cash_received numeric(12,2),
 ADD COLUMN IF NOT EXISTS change_amount numeric(12,2),
 ADD COLUMN IF NOT EXISTS receipt_snapshot jsonb,
 ADD COLUMN IF NOT EXISTS cashier_name text;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_payment_method_check CHECK (payment_method IN ('Cash','Card','Bank','QR','Online','PayHere'));
-- Preserve online order statuses; add a distinct terminal state for POS.
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_status_check CHECK (status IN ('Pending','Confirmed','Processing','Out for Delivery','Delivered','Completed','Cancelled'));
CREATE SEQUENCE IF NOT EXISTS public.chrish_order_number_seq AS bigint;
LOCK TABLE public.orders IN ACCESS EXCLUSIVE MODE;
-- Continue above all previously issued numbers; never reset/reuse sequence values.
SELECT setval('public.chrish_order_number_seq', GREATEST(
 (SELECT last_value FROM public.chrish_order_number_seq),
 COALESCE((SELECT max(substring(order_number from 4)::bigint) FROM public.orders WHERE order_number ~ '^ch-[0-9]+$'),0), 1),
 (SELECT is_called FROM public.chrish_order_number_seq) OR EXISTS(SELECT 1 FROM public.orders WHERE order_number ~ '^ch-[0-9]+$'));
CREATE OR REPLACE FUNCTION public.chrish_next_order_number() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n text;
BEGIN
 n := nextval('public.chrish_order_number_seq'::regclass)::text;
 RETURN 'ch-' || lpad(n, greatest(4,length(n)), '0');
END $$;
REVOKE ALL ON FUNCTION public.chrish_next_order_number() FROM PUBLIC;
ALTER TABLE public.orders DISABLE TRIGGER orders_updated_at;
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT id FROM public.orders WHERE order_number IS NULL ORDER BY created_at,id LOOP
  UPDATE public.orders SET order_number=public.chrish_next_order_number() WHERE id=r.id;
 END LOOP;
END $$;
ALTER TABLE public.orders ENABLE TRIGGER orders_updated_at;
ALTER TABLE public.orders ALTER COLUMN order_number SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chrish_orders_order_number_uidx ON public.orders(order_number);
CREATE OR REPLACE FUNCTION public.chrish_assign_order_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF TG_OP='INSERT' THEN NEW.order_number:=public.chrish_next_order_number();
 ELSE NEW.order_number:=OLD.order_number; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS chrish_assign_order_number ON public.orders;
CREATE TRIGGER chrish_assign_order_number BEFORE INSERT OR UPDATE OF order_number ON public.orders
 FOR EACH ROW EXECUTE FUNCTION public.chrish_assign_order_number();
-- Replace the POS's separate order/item/stock writes with a single transaction.
-- The original schema restricts stock writes to admins. A narrow SECURITY DEFINER RPC
-- explicitly authorizes active staff/admin and performs only validated POS sales.
CREATE OR REPLACE FUNCTION public.chrish_complete_pos_sale(
 p_order_id uuid, p_customer_id uuid, p_name text, p_email text, p_phone text,
 p_note text, p_method text, p_cash numeric, p_total numeric, p_items jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 v_user uuid := auth.uid(); v_cashier text; v_order public.orders%ROWTYPE;
 v_total numeric(12,2):=0; v_cash numeric(12,2); v_change numeric(12,2);
 v_product public.products%ROWTYPE; v_line record; v_settings public.store_settings%ROWTYPE;
 v_snapshot jsonb; v_lines jsonb:='[]'::jsonb;
BEGIN
 SELECT coalesce(full_name,'Cashier') INTO v_cashier FROM public.profiles
 WHERE id=v_user AND role IN ('admin','staff') AND is_active IS DISTINCT FROM false;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active cashier account required'; END IF;
 IF p_order_id IS NULL THEN RAISE EXCEPTION 'Sale ID is required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_order_id::text,0));
 SELECT * INTO v_order FROM public.orders WHERE id=p_order_id;
 IF FOUND THEN
  IF v_order.cashier_id IS DISTINCT FROM v_user THEN RAISE EXCEPTION 'Sale ID already exists'; END IF;
  RETURN to_jsonb(v_order) || jsonb_build_object('order_items',coalesce((SELECT jsonb_agg(to_jsonb(i) || jsonb_build_object('product',jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'price',i.unit_price))) FROM public.order_items i JOIN public.products p ON p.id=i.product_id WHERE i.order_id=p_order_id),'[]'::jsonb));
 END IF;
 IF p_method IS NULL OR p_method NOT IN ('Cash','Card','Bank','QR') THEN RAISE EXCEPTION 'Invalid payment method'; END IF;
 IF nullif(btrim(p_name),'') IS NULL OR nullif(btrim(p_phone),'') IS NULL THEN RAISE EXCEPTION 'Customer name and phone required'; END IF;
 IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items)=0 THEN RAISE EXCEPTION 'Cart is empty'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_items) AS x(product_id uuid,quantity integer) WHERE product_id IS NULL OR quantity IS NULL OR quantity<=0) THEN RAISE EXCEPTION 'Invalid cart line'; END IF;
 -- Lock in stable product order and use current DB prices, not browser prices.
 FOR v_line IN SELECT product_id,sum(quantity)::integer AS quantity FROM jsonb_to_recordset(p_items) AS x(product_id uuid,quantity integer) GROUP BY product_id ORDER BY product_id LOOP
  IF v_line.quantity IS NULL OR v_line.quantity<=0 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
  SELECT * INTO v_product FROM public.products WHERE id=v_line.product_id FOR UPDATE;
  IF NOT FOUND OR NOT v_product.is_active OR v_product.quantity<v_line.quantity THEN RAISE EXCEPTION 'Insufficient or unavailable product stock'; END IF;
  v_total:=v_total+v_product.price*v_line.quantity;
  v_lines:=v_lines || jsonb_build_array(jsonb_build_object('product_id',v_product.id,'quantity',v_line.quantity,'unit_price',v_product.price));
 END LOOP;
 IF p_total IS DISTINCT FROM v_total THEN RAISE EXCEPTION 'Price changed. Refresh products and review total before retrying'; END IF;
 IF p_method='Cash' THEN
  IF p_cash IS NULL OR p_cash::text IN ('NaN','Infinity','-Infinity') OR p_cash< v_total OR p_cash<>round(p_cash,2) THEN RAISE EXCEPTION 'Cash received must cover the total and have at most two decimals'; END IF;
  v_cash:=p_cash; v_change:=v_cash-v_total;
 END IF;
 SELECT * INTO v_settings FROM public.store_settings ORDER BY updated_at DESC,id LIMIT 1;
 v_snapshot:=jsonb_build_object('name',coalesce(v_settings.store_name,'Chrish Flora'),'phone',coalesce(v_settings.store_phone,''),'email',coalesce(v_settings.store_email,''),'address',coalesce(v_settings.hq_address,''),'config',jsonb_build_object('logo','/branding/chrish-logo.webp') || coalesce(v_settings.receipt_config,'{}'::jsonb));
 INSERT INTO public.orders(id,user_id,customer_name,customer_email,customer_phone,fulfillment_method,delivery_charge,subtotal,total,status,order_note,cashier_id,cashier_name,payment_method,payment_status,cash_received,change_amount,receipt_snapshot)
 VALUES(p_order_id,p_customer_id,btrim(p_name),coalesce(nullif(btrim(p_email),''),'walkin@chrishflora.lk'),btrim(p_phone),'Store Pickup',0,v_total,v_total,'Completed',nullif(p_note,''),v_user,v_cashier,p_method,'paid',v_cash,v_change,v_snapshot) RETURNING * INTO v_order;
 FOR v_line IN SELECT * FROM jsonb_to_recordset(v_lines) AS x(product_id uuid,quantity integer,unit_price numeric) LOOP
  INSERT INTO public.order_items(order_id,product_id,quantity,unit_price) VALUES(v_order.id,v_line.product_id,v_line.quantity,v_line.unit_price);
  UPDATE public.products SET quantity=quantity-v_line.quantity WHERE id=v_line.product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock update failed'; END IF;
 END LOOP;
 RETURN to_jsonb(v_order) || jsonb_build_object('order_items',coalesce((SELECT jsonb_agg(to_jsonb(i) || jsonb_build_object('product',jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'price',i.unit_price))) FROM public.order_items i JOIN public.products p ON p.id=i.product_id WHERE i.order_id=p_order_id),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.chrish_complete_pos_sale(uuid,uuid,text,text,text,text,text,numeric,numeric,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chrish_complete_pos_sale(uuid,uuid,text,text,text,text,text,numeric,numeric,jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
