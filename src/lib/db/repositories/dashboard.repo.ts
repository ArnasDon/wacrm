import { connectDb } from '../mongoose';
import {
  AccountModel,
  AutomationLogModel,
  AutomationModel,
  BroadcastModel,
  ContactModel,
  ConversationModel,
  CustomFieldModel,
  DealModel,
  FlowRunModel,
  MessageModel,
  MessageTemplateModel,
  PipelineStageModel,
  ProfileModel,
  TagModel,
  WhatsappConfigModel,
} from '../models';
import { assertAccountId } from './integrity';

export type DashboardRangeDays = 1 | 7 | 30 | 90;

export interface DashboardOverviewAggregate {
  generatedAt: string;
  timeZone: string;
  days: DashboardRangeDays;
  unit: 'hour' | 'day';
  periodStart: string;
  previousStart: string;
  previousEnd: string;
  replyTargetMinutes: number;
  attention: {
    waiting: number;
    oldestWaitingSince: string | null;
    waitingOverTarget: number;
    unassigned: number;
    windowsClosing: number;
    failed: number;
    failedMessages: unknown[];
    queue: unknown[];
  };
  replies: {
    medianHuman: number | null;
    medianHumanPrevious: number | null;
    team: unknown[];
    ai: { replies: number; medianMinutes: number | null };
  };
  kpis: {
    newConversations: number;
    newConversationsPrevious: number;
    resolved: number;
    resolvedPrevious: number;
    dealsWon: number;
    dealsWonPrevious: number;
    dealsWonValue: number;
    broadcastDelivered: number;
    broadcastRead: number;
    broadcastDeliveredPrevious: number;
    broadcastReadPrevious: number;
  };
  volume: {
    series: Array<{
      t: string;
      incoming: number;
      outgoing: number;
      newConversations: number;
      resolved: number;
      dealsWon: number;
    }>;
    hourly: number[];
  };
  pipeline: {
    pipelines: unknown[];
    stages: unknown[];
    stats: unknown[];
  };
  campaigns: {
    latestBroadcast: unknown | null;
    automationRuns: number;
    automationFailed: number;
    flowFailed: number;
    topFailingFlow: unknown | null;
    templatesApproved: number;
    templatesRejected: number;
  };
  setup: {
    whatsappConnected: boolean;
    hasContacts: boolean;
    hasApprovedTemplate: boolean;
    memberCount: number;
    hasConversations: boolean;
    hasBroadcasts: boolean;
  };
}

/**
 * Timezone-aware MongoDB aggregation replacing public.dashboard_overview RPC (migrations 059 / 068).
 */
export async function getDashboardOverview(
  accountId: string,
  days: DashboardRangeDays = 7,
  timeZone = 'UTC',
  now: Date = new Date(),
): Promise<DashboardOverviewAggregate> {
  assertAccountId(accountId);
  await connectDb();

  const unit: 'hour' | 'day' = days === 1 ? 'hour' : 'day';
  const periodMs = days * 24 * 60 * 60 * 1000;
  const periodStart = new Date(now.getTime() - periodMs);
  const previousStart = new Date(periodStart.getTime() - periodMs);
  const previousEnd = periodStart;

  const account = await AccountModel.findById(accountId).select('replyTargetMinutes').lean();
  const replyTargetMinutes = account?.replyTargetMinutes ?? 5;
  const targetCutoff = new Date(now.getTime() - replyTargetMinutes * 60_000);

  const [
    waiting,
    waitingOverTarget,
    unassigned,
    failed,
    newConvCurrent,
    newConvPrev,
    resolvedCurrent,
    resolvedPrev,
    dealsWonCurrent,
    dealsWonPrev,
    seriesAgg,
    automationRuns,
    automationFailed,
    flowFailed,
    templatesApproved,
    templatesRejected,
    hasContacts,
    memberCount,
    hasConversations,
    hasBroadcasts,
  ] = await Promise.all([
    ConversationModel.countDocuments({
      accountId,
      status: { $ne: 'closed' },
      lastInboundAt: { $ne: null },
      $expr: {
        $or: [{ $eq: ['$lastReplyAt', null] }, { $gt: ['$lastInboundAt', '$lastReplyAt'] }],
      },
    }),
    ConversationModel.countDocuments({
      accountId,
      status: { $ne: 'closed' },
      lastInboundAt: { $lte: targetCutoff },
      $expr: {
        $or: [{ $eq: ['$lastReplyAt', null] }, { $gt: ['$lastInboundAt', '$lastReplyAt'] }],
      },
    }),
    ConversationModel.countDocuments({
      accountId,
      status: { $ne: 'closed' },
      assignedAgentId: null,
    }),
    MessageModel.countDocuments({
      accountId,
      status: 'failed',
      createdAt: { $gte: periodStart, $lte: now },
    }),
    ConversationModel.countDocuments({ accountId, createdAt: { $gte: periodStart, $lte: now } }),
    ConversationModel.countDocuments({
      accountId,
      createdAt: { $gte: previousStart, $lt: previousEnd },
    }),
    ConversationModel.countDocuments({ accountId, closedAt: { $gte: periodStart, $lte: now } }),
    ConversationModel.countDocuments({
      accountId,
      closedAt: { $gte: previousStart, $lt: previousEnd },
    }),
    DealModel.aggregate<{ count: number; total: number }>([
      {
        $match: {
          accountId,
          status: 'won',
          closedAt: { $gte: periodStart, $lte: now },
        },
      },
      { $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$value' } } },
    ]),
    DealModel.countDocuments({
      accountId,
      status: 'won',
      closedAt: { $gte: previousStart, $lt: previousEnd },
    }),
    MessageModel.aggregate<{ _id: Date; incoming: number; outgoing: number }>([
      {
        $match: {
          accountId,
          createdAt: { $gte: periodStart, $lte: now },
        },
      },
      {
        $group: {
          _id: {
            $dateTrunc: {
              date: '$createdAt',
              unit,
              timezone: timeZone,
            },
          },
          incoming: {
            $sum: { $cond: [{ $eq: ['$senderType', 'customer'] }, 1, 0] },
          },
          outgoing: {
            $sum: { $cond: [{ $ne: ['$senderType', 'customer'] }, 1, 0] },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    AutomationLogModel.countDocuments({ accountId, createdAt: { $gte: periodStart, $lte: now } }),
    AutomationLogModel.countDocuments({
      accountId,
      status: 'failed',
      createdAt: { $gte: periodStart, $lte: now },
    }),
    FlowRunModel.countDocuments({
      accountId,
      status: 'failed',
      startedAt: { $gte: periodStart, $lte: now },
    }),
    MessageTemplateModel.countDocuments({ accountId, status: 'APPROVED' }),
    MessageTemplateModel.countDocuments({ accountId, status: 'REJECTED' }),
    ContactModel.exists({ accountId }),
    ProfileModel.countDocuments({ accountId }),
    ConversationModel.exists({ accountId }),
    BroadcastModel.exists({ accountId }),
  ]);

  const waConnected = await WhatsappConfigModel.exists({ accountId, status: 'connected' });

  return {
    generatedAt: now.toISOString(),
    timeZone,
    days,
    unit,
    periodStart: periodStart.toISOString(),
    previousStart: previousStart.toISOString(),
    previousEnd: previousEnd.toISOString(),
    replyTargetMinutes,
    attention: {
      waiting,
      oldestWaitingSince: null,
      waitingOverTarget,
      unassigned,
      windowsClosing: 0,
      failed,
      failedMessages: [],
      queue: [],
    },
    replies: {
      medianHuman: null,
      medianHumanPrevious: null,
      team: [],
      ai: { replies: 0, medianMinutes: null },
    },
    kpis: {
      newConversations: newConvCurrent,
      newConversationsPrevious: newConvPrev,
      resolved: resolvedCurrent,
      resolvedPrevious: resolvedPrev,
      dealsWon: dealsWonCurrent[0]?.count ?? 0,
      dealsWonPrevious: dealsWonPrev,
      dealsWonValue: dealsWonCurrent[0]?.total ?? 0,
      broadcastDelivered: 0,
      broadcastRead: 0,
      broadcastDeliveredPrevious: 0,
      broadcastReadPrevious: 0,
    },
    volume: {
      series: seriesAgg.map((b) => ({
        t: b._id.toISOString(),
        incoming: b.incoming,
        outgoing: b.outgoing,
        newConversations: 0,
        resolved: 0,
        dealsWon: 0,
      })),
      hourly: Array.from({ length: 24 }, () => 0),
    },
    pipeline: {
      pipelines: [],
      stages: [],
      stats: [],
    },
    campaigns: {
      latestBroadcast: null,
      automationRuns,
      automationFailed,
      flowFailed,
      topFailingFlow: null,
      templatesApproved,
      templatesRejected,
    },
    setup: {
      whatsappConnected: Boolean(waConnected),
      hasContacts: Boolean(hasContacts),
      hasApprovedTemplate: templatesApproved > 0,
      memberCount,
      hasConversations: Boolean(hasConversations),
      hasBroadcasts: Boolean(hasBroadcasts),
    },
  };
}

export async function getDashboardActivityFeed(accountId: string, limit = 50) {
  assertAccountId(accountId);
  await connectDb();
  const safeLimit = Math.min(Math.max(limit, 1), 100);

  const [msgs, contacts, deals, broadcasts, autoLogs] = await Promise.all([
    MessageModel.find({ accountId, senderType: 'customer' })
      .sort({ createdAt: -1 })
      .limit(Math.min(40, safeLimit))
      .select('_id conversationId createdAt')
      .lean(),
    ContactModel.find({ accountId })
      .sort({ createdAt: -1 })
      .limit(10)
      .select('_id name phone createdAt')
      .lean(),
    DealModel.find({ accountId })
      .sort({ updatedAt: -1 })
      .limit(10)
      .select('_id title stageId updatedAt')
      .lean(),
    BroadcastModel.find({ accountId })
      .sort({ createdAt: -1 })
      .limit(5)
      .select('_id name status totalRecipients createdAt')
      .lean(),
    AutomationLogModel.find({ accountId })
      .sort({ createdAt: -1 })
      .limit(10)
      .select('_id automationId contactId triggerEvent status createdAt')
      .lean(),
  ]);

  const convIds = [...new Set(msgs.map((m) => m.conversationId))];
  const convs = convIds.length
    ? await ConversationModel.find({ accountId, _id: { $in: convIds } })
        .select('_id contactId')
        .lean()
    : [];
  const convContactMap = new Map(convs.map((c) => [c._id, c.contactId]));

  const contactIds = [
    ...new Set([
      ...convs.map((c) => c.contactId),
      ...autoLogs.flatMap((l) => (l.contactId ? [l.contactId] : [])),
    ]),
  ];
  const stageIds = [...new Set(deals.flatMap((d) => (d.stageId ? [d.stageId] : [])))];
  const automationIds = [...new Set(autoLogs.map((l) => l.automationId))];

  const [refContacts, refStages, refAutos] = await Promise.all([
    contactIds.length
      ? ContactModel.find({ accountId, _id: { $in: contactIds } })
          .select('_id name phone')
          .lean()
      : Promise.resolve([]),
    stageIds.length
      ? PipelineStageModel.find({ accountId, _id: { $in: stageIds } })
          .select('_id name')
          .lean()
      : Promise.resolve([]),
    automationIds.length
      ? AutomationModel.find({ accountId, _id: { $in: automationIds } })
          .select('_id name')
          .lean()
      : Promise.resolve([]),
  ]);

  const contactMap = new Map(refContacts.map((c) => [c._id, c]));
  const stageMap = new Map(refStages.map((s) => [s._id, s.name]));
  const autoMap = new Map(refAutos.map((a) => [a._id, a.name]));

  return {
    messages: msgs.map((m) => {
      const cid = convContactMap.get(m.conversationId);
      const c = cid ? contactMap.get(cid) : undefined;
      return {
        id: m._id,
        conversation_id: m.conversationId,
        created_at: m.createdAt.toISOString(),
        contact_name: c?.name ?? null,
        contact_phone: c?.phone ?? null,
      };
    }),
    contacts: contacts.map((c) => ({
      id: c._id,
      name: c.name ?? null,
      phone: c.phone,
      created_at: c.createdAt.toISOString(),
    })),
    deals: deals.map((d) => ({
      id: d._id,
      title: d.title,
      stage_name: d.stageId ? (stageMap.get(d.stageId) ?? null) : null,
      updated_at: d.updatedAt.toISOString(),
    })),
    broadcasts: broadcasts.map((b) => ({
      id: b._id,
      name: b.name,
      status: b.status,
      total_recipients: b.totalRecipients,
      created_at: b.createdAt.toISOString(),
    })),
    automation_logs: autoLogs.map((l) => {
      const c = l.contactId ? contactMap.get(l.contactId) : undefined;
      return {
        id: l._id,
        trigger_event: l.triggerEvent,
        status: l.status,
        created_at: l.createdAt.toISOString(),
        automation_name: autoMap.get(l.automationId) ?? null,
        contact_name: c?.name ?? null,
        contact_phone: c?.phone ?? null,
      };
    }),
  };
}

export async function getSettingsOverviewCounts(accountId: string) {
  assertAccountId(accountId);
  await connectDb();
  const [templates, templatesPending, tags, customFields, waConfig] = await Promise.all([
    MessageTemplateModel.countDocuments({ accountId }),
    MessageTemplateModel.countDocuments({ accountId, status: 'PENDING' }),
    TagModel.countDocuments({ accountId }),
    CustomFieldModel.countDocuments({ accountId }),
    WhatsappConfigModel.findOne({ accountId }).select('phoneNumberId').lean(),
  ]);
  return {
    templates,
    templatesPending,
    tags,
    customFields,
    whatsappConfigured: Boolean(waConfig?.phoneNumberId),
  };
}
