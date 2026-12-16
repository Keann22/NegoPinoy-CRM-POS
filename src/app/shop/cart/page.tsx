import type { Metadata } from 'next';
import { ShopCartCheckoutView } from '@/components/shop/ShopCartCheckoutView';

export const metadata: Metadata = {
  title: 'Cart & Checkout | Negosyanteng Pinoy',
};

export default function ShopCartPage() {
  return <ShopCartCheckoutView />;
}
