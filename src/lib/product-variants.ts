import type { CartItem, Product, ProductVariant } from "@/types";

export function variantsFor(product: Pick<Product, "variants">): ProductVariant[] {
  return product.variants ?? [];
}
export function cartVariant(item: CartItem) {
  return variantsFor(item.products).find(variant => variant.id === item.variant_key);
}
export function cartPrice(item: CartItem) {
  return cartVariant(item)?.price_centavos ?? item.products.price_centavos;
}
export function cartTitle(item: CartItem) {
  const variant = cartVariant(item);
  return variant ? `${item.products.title} — ${variant.name}` : item.products.title;
}
export function cartUnavailable(item: CartItem) {
  return Boolean(item.products.out_of_stock || item.products.archived_at ||
    (item.variant_key ? !cartVariant(item) : variantsFor(item.products).length > 0));
}
