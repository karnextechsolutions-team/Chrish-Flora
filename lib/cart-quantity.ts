// Whole units only. Invalid inputs must never silently become a billable quantity.
export function parseCartQuantity(value: string, stock: number): {quantity: number | null; error: string} {
  const max = Number.isSafeInteger(stock) && stock > 0 ? stock : 0;
  if (max === 0) return {quantity: null, error: 'Out of stock. Remove this item from the cart.'};
  const trimmed = value.trim();
  const quantity = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(quantity) || quantity < 1) {
    return {quantity: null, error: 'Enter a positive whole number.'};
  }
  if (quantity > max) return {quantity: null, error: `Only ${max} units available.`};
  return {quantity, error: ''};
}
