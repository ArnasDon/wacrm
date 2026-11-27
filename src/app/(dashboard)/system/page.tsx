'use client'

import { useState } from 'react'
import {
  ArrowBendUpLeftIcon,
  CalendarBlankIcon,
  CaretLeftIcon,
  ChatCircleIcon,
  ChecksIcon,
  DownloadSimpleIcon,
  EnvelopeIcon,
  EyeIcon,
  FunnelIcon,
  PaperPlaneTiltIcon,
  PhoneIcon,
  PlusIcon,
  SparkleIcon,
  TagIcon,
  TimerIcon,
  UserIcon,
  UsersIcon,
  WarningIcon,
} from '@phosphor-icons/react'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  BlockBar,
  Callout,
  Chip,
  HeadLabel,
  IconTile,
  KeyValues,
  Marker,
  PageHeader,
  Panel,
  PanelLink,
  Row,
  RowList,
  SearchPill,
  SegmentBar,
  Segmented,
  SHEET,
  StatRow,
  StepTiles,
  Toolbar,
} from '@/components/ef'
import { fallbackTint } from '@/lib/avatar-tint'
import { cn } from '@/lib/utils'

// Reference page for the ef.chat core design system. Every block is a real
// component from components/ef. All names and numbers are examples.

const PEOPLE = [
  { name: 'Ananya Menon', company: 'Malabar Spice Co.', wait: '2 h 10 min', late: true, window: '1 h 50 min left', tags: ['VIP'] },
  { name: 'Rahul Nair', company: 'Kochi Kitchens', wait: '48 min', late: false, window: '23 h left', tags: ['Lead'] },
  { name: 'Fatima Rasheed', company: 'Dubai Dates LLC', wait: '12 min', late: false, window: 'Closed', tags: ['Wholesale'] },
]

const CAMPAIGNS = [
  { name: 'Diwali offer', tpl: 'diwali_offer_v2', status: ['good', 'Sent'] as const, sent: 1240, delivered: 1198, read: 902, replied: 88, failed: 42 },
  { name: 'Cardamom restock', tpl: 'restock_alert', status: ['blue', 'Sending'] as const, sent: 640, delivered: 410, read: 120, replied: 9, failed: 0 },
  { name: 'Wholesale price list', tpl: 'price_list_nov', status: ['neutral', 'Draft'] as const, sent: 0, delivered: 0, read: 0, replied: 0, failed: 0 },
]

export default function SystemPage() {
  const [view, setView] = useState<'all' | 'sending' | 'sent' | 'draft'>('all')
  const [q, setQ] = useState('')

  return (
    <div className="mx-auto max-w-[1280px] space-y-8 pb-16">
      <PageHeader
        title="Design system"
        context="Every screen is built from these parts. Example content."
        actions={
          <>
            <SearchPill value={q} onChange={setQ} placeholder="Search" className="w-56" />
            <Button variant="outline">
              <CalendarBlankIcon />
              Last 30 days
            </Button>
            <Button>
              <PlusIcon />
              New campaign
            </Button>
          </>
        }
      />

      {/* Numbers on the canvas */}
      <StatRow
        items={[
          { label: 'Waiting on you', value: 12, pill: '3 over target', pillTone: 'bad' },
          { label: 'Messages sent', value: '18,420', pill: '+12%', pillTone: 'good' },
          { label: 'Read rate', value: '74%', pill: '9,760 read' },
          { label: 'Campaign cost', value: '₹4,210', pill: '₹0.34 each' },
        ]}
      />

      {/* List page: toolbar + rows + side panel */}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Panel
          icon={ChatCircleIcon}
          title="Priority replies"
          count={12}
          action={<PanelLink href="#">Open inbox</PanelLink>}
          flush
        >
          <RowList>
            {PEOPLE.map((p, i) => (
              <Row
                key={p.name}
                selected={i === 0}
                media={
                  <span className={cn('flex size-10 items-center justify-center rounded-full text-sm font-semibold', fallbackTint(p.name))}>
                    {p.name[0]}
                  </span>
                }
                title={p.name}
                sub={`${p.company} · ${p.tags.join(', ')}`}
                middle={
                  <>
                    <div className="w-28">
                      <p className={cn('text-sm font-medium tabular-nums', p.late && 'text-status-critical')}>{p.wait}</p>
                      <p className="text-xs text-muted-foreground">waiting</p>
                    </div>
                    <div className="w-32">
                      <p className={cn('text-sm', p.window === 'Closed' && 'text-status-critical')}>{p.window}</p>
                      <p className="text-xs text-muted-foreground">free reply window</p>
                    </div>
                  </>
                }
                end={p.window === 'Closed' ? <Button variant="outline" size="sm">Send template</Button> : <Button size="sm">Reply</Button>}
              />
            ))}
          </RowList>
        </Panel>

        <Panel icon={WarningIcon} iconTone="bad" title="Needs attention" count={3}>
          <div className="space-y-2.5">
            <Callout tone="bad" icon={WarningIcon} title="42 messages failed" action={{ label: 'See why', href: '#' }}>
              WhatsApp did not deliver these in the last 24 hours.
            </Callout>
            <Callout tone="blue" icon={SparkleIcon} title="Reply windows close soon" action={{ label: 'Reply now', href: '#' }}>
              5 customers can only get a paid template after 2 hours.
            </Callout>
            <Callout tone="orange" icon={TimerIcon} title="Flow “Lead capture” failed twice" action={{ label: 'Open flow', href: '#' }}>
              Customers in this flow stopped getting replies.
            </Callout>
          </div>
        </Panel>
      </div>

      {/* Data sheet */}
      <div className="space-y-3">
        <Toolbar
          end={
            <>
              <Button variant="outline">
                <FunnelIcon />
                Filter
              </Button>
              <Button variant="outline">
                <DownloadSimpleIcon />
                Export
              </Button>
            </>
          }
        >
          <Segmented
            value={view}
            onChange={setView}
            label="Campaign views"
            items={[
              { value: 'all', label: 'All', count: 12 },
              { value: 'sending', label: 'Sending', count: 1 },
              { value: 'sent', label: 'Sent', count: 9 },
              { value: 'draft', label: 'Drafts', count: 2 },
            ]}
          />
        </Toolbar>
        <Panel flush>
          <div className="border-b border-line px-5 py-4">
            <SegmentBar
              label="Where every message is now"
              parts={[
                { label: 'Read', value: 1022, className: 'bg-accent-blue' },
                { label: 'Delivered', value: 586, className: 'bg-accent-blue/40' },
                { label: 'Replied', value: 97, className: 'bg-accent-orange' },
                { label: 'Failed', value: 42, className: 'bg-status-critical' },
              ]}
            />
          </div>
          <Table className={SHEET.table}>
            <TableHeader>
              <TableRow className={SHEET.headRow}>
                <TableHead className="w-10 pl-5"><Checkbox aria-label="Select all" /></TableHead>
                <TableHead className="w-10">#</TableHead>
                <TableHead><HeadLabel icon={PaperPlaneTiltIcon}>Campaign</HeadLabel></TableHead>
                <TableHead><HeadLabel icon={UsersIcon}>Sent</HeadLabel></TableHead>
                <TableHead className="hidden md:table-cell"><HeadLabel icon={ChecksIcon}>Delivered</HeadLabel></TableHead>
                <TableHead className="hidden md:table-cell"><HeadLabel icon={EyeIcon}>Read</HeadLabel></TableHead>
                <TableHead className="hidden lg:table-cell"><HeadLabel icon={ArrowBendUpLeftIcon}>Replied</HeadLabel></TableHead>
                <TableHead><HeadLabel icon={WarningIcon}>Failed</HeadLabel></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {CAMPAIGNS.map((c, i) => (
                <TableRow key={c.name} className={SHEET.row} data-state={i === 1 ? 'selected' : undefined}>
                  <TableCell className="pl-5"><Checkbox checked={i === 1} aria-label={`Select ${c.name}`} /></TableCell>
                  <TableCell className="text-sm text-muted-foreground tabular-nums">{i + 1}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <IconTile icon={PaperPlaneTiltIcon} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{c.name}</p>
                        <p className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Chip tone={c.status[0]} dot>{c.status[1]}</Chip>
                          {c.tpl}
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="tabular-nums">{c.sent.toLocaleString()}</TableCell>
                  <TableCell className="hidden md:table-cell"><Marker value={c.delivered} className="bg-accent-blue/40" /></TableCell>
                  <TableCell className="hidden md:table-cell"><Marker value={c.read} className="bg-accent-blue" /></TableCell>
                  <TableCell className="hidden lg:table-cell"><Marker value={c.replied} className="bg-accent-orange" /></TableCell>
                  <TableCell className={cn('tabular-nums', c.failed > 0 && 'text-status-critical')}>{c.failed || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      </div>

      {/* Detail page */}
      <div className="space-y-6">
        <PageHeader
          back={
            <Button variant="outline" size="icon" aria-label="Back">
              <CaretLeftIcon />
            </Button>
          }
          title="Diwali offer"
          chips={
            <>
              <Chip tone="good" dot>Sent</Chip>
              <Chip>Marketing</Chip>
            </>
          }
          context="Campaign · Nov 26, 10:43 · diwali_offer_v2"
          actions={
            <>
              <Button variant="outline">
                <DownloadSimpleIcon />
                Export
              </Button>
              <Button>Duplicate</Button>
            </>
          }
        />
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="space-y-6">
            <Panel>
              <div className="flex flex-col gap-5 sm:flex-row">
                <IconTile icon={PaperPlaneTiltIcon} size="lg" className="size-24 rounded-2xl [&_svg]:size-9" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-muted-foreground">Delivered so far</p>
                  <p className="mt-1 flex items-baseline gap-2">
                    <span className="text-5xl leading-none font-light tabular-nums">1,198</span>
                    <span className="text-xl text-muted-foreground">of 1,240</span>
                  </p>
                  <div className="mt-4">
                    <BlockBar value={1198} of={1240} bad={42} label="Delivered" />
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                    {[['Remaining', '0'], ['Sent', 'Nov 26, 10:43'], ['Template', 'diwali_offer_v2'], ['Language', 'en_US']].map(([k, v]) => (
                      <div key={k}>
                        <p className="text-muted-foreground">{k}</p>
                        <p className="font-medium">{v}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </Panel>
            <Panel title="Delivery steps" icon={ChecksIcon}>
              <StepTiles
                steps={[
                  { title: 'Sent', state: 'done', stateLabel: 'Done', value: '1,240', note: '100% of recipients' },
                  { title: 'Delivered', state: 'done', stateLabel: 'Done', value: '1,198', note: '97% of sent' },
                  { title: 'Read', state: 'active', stateLabel: 'In progress', value: '902', note: '75% of delivered' },
                  { title: 'Replied', state: 'next', stateLabel: 'Next', value: '88', note: '10% of read' },
                ]}
              />
            </Panel>
          </div>
          <div className="space-y-6">
            <Panel title="Ananya Menon" icon={UserIcon} action={<Chip tone="good" dot>Active chat</Chip>}>
              <KeyValues
                items={[
                  { icon: PhoneIcon, label: 'Phone', value: '+91 98470 11223' },
                  { icon: EnvelopeIcon, label: 'Email', value: <span className="text-accent-blue">ananya@malabarspice.in</span> },
                  { icon: TagIcon, label: 'Tags', value: <span className="flex gap-1.5"><Chip>VIP</Chip><Chip>Wholesale</Chip></span> },
                  { icon: CalendarBlankIcon, label: 'Known since', value: 'Oct 12, 2026' },
                ]}
              />
            </Panel>
            <Panel title="ef.chat insight" icon={SparkleIcon} iconTone="solid-blue" action={<Chip tone="blue">New</Chip>}>
              <p className="text-xs font-medium text-accent-blue">Read rate dropped</p>
              <p className="mt-1 text-[15px]">Messages sent after 9 PM were read 40% less. Send the next campaign before 7 PM.</p>
              <div className="mt-4 grid grid-cols-3 gap-2">
                {[['74%', 'Before 7 PM'], ['44%', 'After 9 PM'], ['+310', 'More reads']].map(([v, k]) => (
                  <div key={k} className="rounded-xl bg-inset p-3 ring-1 ring-line">
                    <p className="text-lg tabular-nums">{v}</p>
                    <p className="text-xs text-muted-foreground">{k}</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex gap-2">
                <Button variant="outline" size="sm">Dismiss</Button>
                <Button size="sm">Schedule for 6 PM</Button>
              </div>
            </Panel>
          </div>
        </div>
      </div>
    </div>
  )
}
