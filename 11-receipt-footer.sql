-- Update default footer for future receipts; preserve other settings and old snapshots.
UPDATE public.store_settings
SET receipt_config = jsonb_set(coalesce(receipt_config, '{}'::jsonb), '{footer}', to_jsonb(E'Thank you for shopping with us!\nFlowers once Purchased cannot be Returned.'::text), true);
