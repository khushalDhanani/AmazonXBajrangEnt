"use client";

import { useRouter } from "next/navigation";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Page-size picker; `hrefs` maps each size to its (server-built) URL. */
export function PageSizeSelect({ value, hrefs }: { value: number; hrefs: Record<string, string> }) {
  const router = useRouter();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor="orders-page-size" className="text-caption text-muted-foreground">
        Rows per page
      </label>
      <Select
        value={String(value)}
        onValueChange={(size) => {
          const href = hrefs[size];
          if (href) router.push(href);
        }}
      >
        <SelectTrigger id="orders-page-size" className="h-touch w-20 md:h-8">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.keys(hrefs).map((size) => (
            <SelectItem key={size} value={size}>
              {size}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
