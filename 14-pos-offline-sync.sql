-- Run AFTER 10-pos-receipts.sql and 13-pos-visibility-staff-access.sql.
-- No stock changes, sales deletion or sequence reset at migration time.
BEGIN;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS pos_local_ref text,
 ADD COLUMN IF NOT EXISTS pos_sold_at timestamptz,
 ADD COLUMN IF NOT EXISTS pos_synced_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS chrish_pos_local_ref_uidx ON public.orders(pos_local_ref) WHERE pos_local_ref IS NOT NULL;
CREATE OR REPLACE FUNCTION public.chrish_sync_pos_sale(
 p_order_id uuid, p_customer_id uuid, p_name text, p_email text, p_phone text,
 p_note text, p_method text, p_cash numeric, p_total numeric, p_items jsonb, p_sold_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb; saved public.orders%ROWTYPE; ref text;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role IN ('admin','staff') AND is_active=true) THEN
   RAISE EXCEPTION 'Active cashier account required';
 END IF;
 IF p_order_id IS NULL OR p_sold_at IS NULL THEN RAISE EXCEPTION 'Missing local sale reference or sale time'; END IF;
 ref := 'POS-' || p_order_id::text;
 -- Serialize retries using the same lock as the original transactional POS RPC.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_order_id::text,0));
 SELECT * INTO saved FROM public.orders WHERE id=p_order_id;
 IF FOUND THEN
   IF saved.cashier_id IS DISTINCT FROM auth.uid() OR saved.pos_local_ref IS DISTINCT FROM ref OR saved.pos_sold_at IS DISTINCT FROM p_sold_at THEN
     RAISE EXCEPTION 'Local reference already belongs to a different sale';
   END IF;
 ELSE
   IF p_sold_at > now() + interval '5 minutes' OR p_sold_at < now() - interval '30 days' THEN
     RAISE EXCEPTION 'Local sale time outside the allowed sync window; check terminal clock with administrator';
   END IF;
 END IF;
 -- Existing RPC locks products, checks current prices/stock/cash and writes atomically.
 result := public.chrish_complete_pos_sale(p_order_id,p_customer_id,p_name,p_email,p_phone,p_note,p_method,p_cash,p_total,p_items);
 IF result->>'id' IS DISTINCT FROM p_order_id::text THEN RAISE EXCEPTION 'Unexpected POS result'; END IF;
 UPDATE public.orders SET pos_local_ref=ref,pos_sold_at=p_sold_at,pos_synced_at=now(),created_at=p_sold_at
 WHERE id=p_order_id AND cashier_id=auth.uid() AND pos_local_ref IS NULL;
 SELECT * INTO saved FROM public.orders WHERE id=p_order_id;
 IF saved.pos_local_ref IS DISTINCT FROM ref OR saved.cashier_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Cannot link local sale'; END IF;
 RETURN result || to_jsonb(saved);
END $$;
REVOKE ALL ON FUNCTION public.chrish_sync_pos_sale(uuid,uuid,text,text,text,text,text,numeric,numeric,jsonb,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.chrish_sync_pos_sale(uuid,uuid,text,text,text,text,text,numeric,numeric,jsonb,timestamptz) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
