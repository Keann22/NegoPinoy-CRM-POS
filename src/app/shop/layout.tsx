import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import { ShopShell } from '@/components/shop/ShopShell';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800'],
  variable: '--font-shop-display',
  display: 'swap',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#FAF7F2',
};

export const metadata: Metadata = {
  title: 'Negosyanteng Pinoy — Official Messenger Shop',
  description:
    'Mga subok na gamit sa bahay at negosyo. Mag-order nang mabilis sa Messenger — COD Nationwide, 20% Lay-away, at Installment.',
};

export default function ShopLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-light-surface="true"
      className={`${plusJakarta.variable} min-h-[100dvh] bg-[#FAF7F2] text-[#1C1917] [tap-highlight-color:transparent]`}
    >
      <ShopShell>{children}</ShopShell>
    </div>
  );
}
