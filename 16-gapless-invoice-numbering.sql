-- V6.3. Run ONLY after all tills show Pending sync: 0, are closed, checkout
-- is paused, and the database and old issued receipts have been backed up.
-- Existing invoices will be renumbered ONCE, oldest sale first. Old identifiers
-- remain in the reconciliation table and previous_invoice_number on orders.
-- Do not rerun 15 or any reset SQL after this migration.
BEGIN;
LOCK TABLE public.orders IN ACCESS EXCLUSIVE MODE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS previous_invoice_number text;
CREATE TABLE IF NOT EXISTS public.chrish_invoice_counter (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 last_number bigint NOT NULL CHECK (last_number >= 0)
);
ALTER TABLE public.chrish_invoice_counter ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chrish_invoice_counter FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS public.chrish_invoice_reconciliation (
 order_id uuid PRIMARY KEY, order_number text NOT NULL,
 old_invoice_number text, new_invoice_number text NOT NULL,
 sale_time timestamptz NOT NULL, reconciled_at timestamptz NOT NULL DEFAULT now(),
 reason text NOT NULL
);
ALTER TABLE public.chrish_invoice_reconciliation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chrish_invoice_reconciliation FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.chrish_invoice_reconciliation TO authenticated;
DROP POLICY IF EXISTS chrish_admin_read_reconciliation ON public.chrish_invoice_reconciliation;
CREATE POLICY chrish_admin_read_reconciliation ON public.chrish_invoice_reconciliation FOR SELECT TO authenticated USING (public.is_admin());

DO $$
DECLARE n bigint;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.chrish_invoice_counter WHERE singleton) THEN
  CREATE TEMP TABLE chrish_v63_number_map ON COMMIT DROP AS
   SELECT id,order_number,invoice_number old_invoice_number,
          public.chrish_format_invoice(row_number() OVER (ORDER BY coalesce(pos_sold_at,created_at),created_at,id)) new_invoice_number,
          coalesce(pos_sold_at,created_at) sale_time
   FROM public.orders;
  INSERT INTO public.chrish_invoice_reconciliation(order_id,order_number,old_invoice_number,new_invoice_number,sale_time,reason)
   SELECT id,order_number,old_invoice_number,new_invoice_number,sale_time,'V6.3 chronological reconciliation'
   FROM chrish_v63_number_map;
  -- Move through temporary unique values to avoid collisions when numbers overlap.
  ALTER TABLE public.orders DISABLE TRIGGER chrish_assign_order_number;
  ALTER TABLE public.orders DISABLE TRIGGER orders_updated_at;
  UPDATE public.orders o SET invoice_number='V63-TEMP-'||o.id::text,
   previous_invoice_number=CASE WHEN m.old_invoice_number IS DISTINCT FROM m.new_invoice_number THEN m.old_invoice_number ELSE NULL END
  FROM chrish_v63_number_map m WHERE o.id=m.id;
  UPDATE public.orders o SET invoice_number=m.new_invoice_number
   FROM chrish_v63_number_map m WHERE o.id=m.id;
  ALTER TABLE public.orders ENABLE TRIGGER orders_updated_at;
  ALTER TABLE public.orders ENABLE TRIGGER chrish_assign_order_number;
  SELECT count(*) INTO n FROM chrish_v63_number_map;
  INSERT INTO public.chrish_invoice_counter(singleton,last_number) VALUES(true,n);
 END IF;
END $$;

-- One locked row, transactional increment. Failed inserts/transactions roll
-- back the invoice allocation; unused offline blocks never allocate numbers.
CREATE OR REPLACE FUNCTION public.chrish_assign_order_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n bigint; old_ref text;
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.order_number:=public.chrish_next_order_number();
  UPDATE public.chrish_invoice_counter SET last_number=last_number+1 WHERE singleton RETURNING last_number INTO n;
  IF n IS NULL THEN RAISE EXCEPTION 'Invoice counter not initialized'; END IF;
  NEW.invoice_number:=public.chrish_format_invoice(n);
  -- A pre-upgrade queued sale may carry a retired reservation. Its old number
  -- is preserved for reconciliation, not used as its new invoice allocation.
  SELECT r.invoice_number INTO old_ref FROM public.chrish_invoice_reservations r
   WHERE r.sale_id=NEW.id AND r.cashier_id=NEW.cashier_id;
  NEW.previous_invoice_number:=CASE WHEN old_ref IS DISTINCT FROM NEW.invoice_number THEN old_ref ELSE NULL END;
 ELSE
  NEW.order_number:=OLD.order_number;
  NEW.invoice_number:=OLD.invoice_number;
  NEW.previous_invoice_number:=OLD.previous_invoice_number;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS chrish_assign_order_number ON public.orders;
CREATE TRIGGER chrish_assign_order_number BEFORE INSERT OR UPDATE OF order_number,invoice_number,previous_invoice_number ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.chrish_assign_order_number();

-- Disable legacy allocation endpoint, including cached V6 pages.
CREATE OR REPLACE FUNCTION public.chrish_reserve_invoices(p_count integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT (public.is_admin() OR public.chrish_is_staff()) THEN RAISE EXCEPTION 'Active cashier required'; END IF;
 RETURN '[]'::jsonb;
END $$;

-- Refuse old clients BEFORE writing a sale; their durable queue remains intact.
CREATE OR REPLACE FUNCTION public.chrish_sync_pos_sale_v6(
 p_order_id uuid,p_customer_id uuid,p_name text,p_email text,p_phone text,
 p_note text,p_method text,p_cash numeric,p_total numeric,p_items jsonb,p_sold_at timestamptz,
 p_invoice_number text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 RAISE EXCEPTION 'Update POS to V6.3 and retry; local sale is retained';
END $$;

CREATE OR REPLACE FUNCTION public.chrish_sync_pos_sale_v7(
 p_order_id uuid,p_customer_id uuid,p_name text,p_email text,p_phone text,
 p_note text,p_method text,p_cash numeric,p_total numeric,p_items jsonb,p_sold_at timestamptz,
 p_invoice_number text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing public.orders%ROWTYPE; result jsonb;
BEGIN
 IF NOT (public.is_admin() OR public.chrish_is_staff()) THEN RAISE EXCEPTION 'Active cashier required'; END IF;
 IF p_order_id IS NULL THEN RAISE EXCEPTION 'Missing local order reference'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_order_id::text,0));
 SELECT * INTO existing FROM public.orders WHERE id=p_order_id;
 IF NOT FOUND AND p_invoice_number IS NOT NULL THEN
  -- Old offline sales, if any, must redeem their actual retired reference.
  UPDATE public.chrish_invoice_reservations SET sale_id=p_order_id
   WHERE invoice_number=p_invoice_number AND cashier_id=auth.uid() AND (sale_id IS NULL OR sale_id=p_order_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Previous invoice reservation not found; ask administrator'; END IF;
 END IF;
 -- Reuse the existing atomic price, stock, cashier, idempotency and cash checks.
 result:=public.chrish_sync_pos_sale(p_order_id,p_customer_id,p_name,p_email,p_phone,p_note,p_method,p_cash,p_total,p_items,p_sold_at);
 IF p_invoice_number IS NOT NULL THEN
  INSERT INTO public.chrish_invoice_reconciliation(order_id,order_number,old_invoice_number,new_invoice_number,sale_time,reason)
  SELECT id,order_number,previous_invoice_number,invoice_number,coalesce(pos_sold_at,created_at),'Recovered V6 offline reservation'
  FROM public.orders WHERE id=p_order_id AND previous_invoice_number IS NOT NULL
  ON CONFLICT(order_id) DO NOTHING;
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.chrish_sync_pos_sale_v7(uuid,uuid,text,text,text,text,text,numeric,numeric,jsonb,timestamptz,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.chrish_sync_pos_sale_v7(uuid,uuid,text,text,text,text,text,numeric,numeric,jsonb,timestamptz,text) TO authenticated;
-- Keep cancelled invoices as audit records instead of deleting them via app.
DROP POLICY IF EXISTS chrish_keep_issued_orders ON public.orders;
CREATE POLICY chrish_keep_issued_orders ON public.orders AS RESTRICTIVE FOR DELETE TO authenticated,anon USING(false);
NOTIFY pgrst,'reload schema';
COMMIT;
