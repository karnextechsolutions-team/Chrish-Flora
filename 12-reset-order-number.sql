-- ONE-TIME reset only after all orders have been removed. Pause POS and web checkout first.
-- This script never deletes orders or modifies stock.
BEGIN;
LOCK TABLE public.orders IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.orders) THEN
    RAISE EXCEPTION 'Reset refused: orders still exist (including online orders).';
  END IF;
END $$;
ALTER SEQUENCE public.chrish_order_number_seq RESTART WITH 1;
COMMIT;
-- Do not call nextval to test: it consumes ch-0001.
SELECT last_value, is_called FROM public.chrish_order_number_seq;
