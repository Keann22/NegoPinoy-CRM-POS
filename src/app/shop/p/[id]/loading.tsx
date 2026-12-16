export default function ShopProductLoading() {
  return (
    <div className="space-y-4">
      <div className="h-6 w-32 animate-pulse rounded-lg bg-[#E8E1D5]" />
      <div className="aspect-square w-full animate-pulse rounded-2xl border border-[#E8E1D5] bg-white" />
      <div className="space-y-3 rounded-2xl border border-[#E8E1D5] bg-white p-4">
        <div className="h-4 w-24 animate-pulse rounded bg-[#EFE9DE]" />
        <div className="h-6 w-3/4 animate-pulse rounded bg-[#EFE9DE]" />
        <div className="h-8 w-32 animate-pulse rounded bg-[#EFE9DE]" />
      </div>
      <div className="h-28 animate-pulse rounded-2xl border border-[#E8E1D5] bg-white" />
    </div>
  );
}
