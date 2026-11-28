"use client";

import type { ReactNode } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { FinanceTab } from "@/lib/finance-query";

export function FinanceTabs({
  initialTab,
  ordersContent,
  costsContent,
}: {
  initialTab: FinanceTab;
  ordersContent: ReactNode;
  costsContent: ReactNode;
}) {
  return (
    <Tabs defaultValue={initialTab} className="gap-3">
      <TabsList>
        <TabsTrigger value="orders" className="h-touch px-3 md:h-7">
          Orders and finance
        </TabsTrigger>
        <TabsTrigger value="costs" className="h-touch px-3 md:h-7">
          SKU costs
        </TabsTrigger>
      </TabsList>
      <TabsContent value="orders" className="space-y-4">
        {ordersContent}
      </TabsContent>
      <TabsContent value="costs" className="space-y-4">
        {costsContent}
      </TabsContent>
    </Tabs>
  );
}
