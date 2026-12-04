-- Structured product specifications for Staff Fill-In page, Add/Edit Product, and Sales Chatbot.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS specs jsonb,
  ADD COLUMN IF NOT EXISTS specs_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS specs_updated_by text;

COMMENT ON COLUMN public.products.specs IS
  'Structured product specs ({size, capacity, material, stove, includes, bestFor, notes}) for staff & Sales Chatbot.';

-- Fast 90-day sales ranking per product family (avoids pulling tens of thousands of order_items rows).
-- root_id follows the Product Specs page's families: the nearest active root (variant -> main product,
-- 3rd level -> its root); a product whose main product is deleted/archived counts under its own id.
-- Lines of archived variants still count toward their active main product.
-- 2026-12-05: rollup fixed (archived variants and orphans were dropped from the ranking).
CREATE OR REPLACE FUNCTION public.get_product_family_sales_90d()
RETURNS TABLE (
  root_id uuid,
  order_lines bigint,
  total_qty bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH lines AS (
    SELECT
      CASE
        WHEN p.parent_id IS NULL THEN p.id
        WHEN pp.id IS NOT NULL AND pp.parent_id IS NULL THEN pp.id
        WHEN pp.id IS NOT NULL AND ppp.id IS NOT NULL AND ppp.parent_id IS NULL THEN ppp.id
        ELSE p.id
      END AS root_id,
      oi.quantity
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    JOIN public.products p ON p.id = oi.product_id
    LEFT JOIN public.products pp
      ON pp.id = p.parent_id
     AND pp.name NOT ILIKE '[DELETED]%' AND pp.name NOT ILIKE '[ARCHIVED]%'
    LEFT JOIN public.products ppp
      ON ppp.id = pp.parent_id
     AND ppp.name NOT ILIKE '[DELETED]%' AND ppp.name NOT ILIKE '[ARCHIVED]%'
    WHERE o.order_date >= CURRENT_DATE - 90
      AND o.status IS DISTINCT FROM 'Cancelled'
  )
  SELECT root_id, COUNT(*)::bigint, COALESCE(SUM(quantity), 0)::bigint
  FROM lines
  GROUP BY root_id;
$$;

REVOKE ALL ON FUNCTION public.get_product_family_sales_90d() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_product_family_sales_90d() TO service_role;
