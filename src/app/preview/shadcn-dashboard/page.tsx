// Stock shadcn dashboard-01 block, rendered as-is with the ef.chat theme, as
// the visual baseline for the redesign. Temporary: remove once the real
// shell and dashboard are rebuilt from these blocks.
import { AppSidebar } from "@/components/blocks/dashboard-01/app-sidebar"
import { ChartAreaInteractive } from "@/components/blocks/dashboard-01/chart-area-interactive"
import { DataTable } from "@/components/blocks/dashboard-01/data-table"
import { SectionCards } from "@/components/blocks/dashboard-01/section-cards"
import { SiteHeader } from "@/components/blocks/dashboard-01/site-header"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"

import data from "@/components/blocks/dashboard-01/data.json"

export default function Page() {
  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "calc(var(--spacing) * 72)",
          "--header-height": "calc(var(--spacing) * 12)",
        } as React.CSSProperties
      }
    >
      <AppSidebar variant="inset" />
      <SidebarInset>
        <SiteHeader />
        <div className="flex flex-1 flex-col">
          <div className="@container/main flex flex-1 flex-col gap-2">
            <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
              <SectionCards />
              <div className="px-4 lg:px-6">
                <ChartAreaInteractive />
              </div>
              <DataTable data={data} />
            </div>
          </div>
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}
