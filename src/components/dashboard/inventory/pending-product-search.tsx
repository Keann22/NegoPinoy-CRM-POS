import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Plus } from "lucide-react";
import { useSupabase } from "@/lib/supabase/hooks";

type SearchProductRow = {
  id: string;
  name: string;
  stock_level: number | null;
  variant_name: string | null;
  selling_price: number | null;
  isParent?: boolean;
};

export function PendingProductSearch({
  onProductSelect,
  label = "Arrived but not on the list?",
}: {
  onProductSelect: (product: SearchProductRow) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const supabase = useSupabase();
  const [productResults, setProductResults] = useState<SearchProductRow[]>([]);
  const [isLoadingProducts, setIsLoadingProducts] = useState(false);

  useEffect(() => {
    if (!supabase || search.length < 2) {
      setProductResults([]);
      return;
    }
    const handler = setTimeout(async () => {
      setIsLoadingProducts(true);
      try {
        let query = supabase
          .from('products')
          .select('id, name, stock_level, variant_name, selling_price')
          .not('name', 'ilike', '[DELETED]%');
        const searchWords = search.split(' ').filter((w) => w.trim() !== '');
        searchWords.forEach((w) => {
          query = query.or(`name.ilike.%${w}%,variant_name.ilike.%${w}%`);
        });
        const { data, error } = await query.order('name').limit(10);
        if (error) throw error;
        const rows = (data || []) as SearchProductRow[];
        if (rows.length > 0) {
          const { data: children } = await supabase
            .from('products')
            .select('parent_id')
            .in('parent_id', rows.map((r) => r.id))
            .not('name', 'ilike', '[DELETED]%');
          const parentIds = new Set(
            (children || []).map((c: { parent_id: string | null }) => c.parent_id).filter(Boolean),
          );
          rows.forEach((r) => {
            if (parentIds.has(r.id)) r.isParent = true;
          });
        }
        setProductResults(rows);
      } catch (err) {
        console.error('Search error:', err);
      } finally {
        setIsLoadingProducts(false);
      }
    }, 250);
    return () => clearTimeout(handler);
  }, [supabase, search]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="w-full justify-start font-normal text-left">
          <Plus className="mr-2 h-4 w-4 shrink-0" />
          <span className="truncate">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[320px] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search products..." value={search} onValueChange={setSearch} />
          <CommandList>
            {isLoadingProducts && <CommandItem disabled>Searching...</CommandItem>}
            {productResults && productResults.length > 0 ? (
              <CommandGroup>
                {productResults.map((p) => (
                  <CommandItem
                    key={p.id}
                    value={p.name.toLowerCase()}
                    onSelect={() => {
                      onProductSelect(p);
                      setOpen(false);
                      setSearch('');
                    }}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="break-words whitespace-normal leading-snug">{p.name}</span>
                    {p.isParent && (
                      <span className="shrink-0 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                        Main · splits variants
                      </span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : (
              !isLoadingProducts && <CommandEmpty>No products found.</CommandEmpty>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
