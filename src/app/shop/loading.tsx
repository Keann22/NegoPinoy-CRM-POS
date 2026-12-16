export default function ShopCatalogLoading() {
  return (
    <div className="space-y-4">
      <div className="h-28 animate-pulse rounded-2xl bg-[#E8E1D5]" />
      <div className="h-11 animate-pulse rounded-2xl bg-white border border-[#E8E1D5]" />
      <div className="flex gap-2 overflow-hidden">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-9 w-20 shrink-0 animate-pulse rounded-full bg-[#E8E1D5]" />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div
            key={i}
            className="overflow-hidden rounded-2xl border border-[#E8E1D5] bg-white"
          >
            <div className="aspect-square animate-pulse bg-[#F3EFE8]" />
            <div className="space-y-2 p-3">
              <div className="h-4 w-5/6 animate-pulse rounded bg-[#EFE9DE]" />
              <div className="h-5 w-1/2 animate-pulse rounded bg-[#EFE9DE]" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
