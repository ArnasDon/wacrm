import { connectDb } from '../mongoose';
import {
  AccountModel,
  AutomationLogModel,
  BroadcastModel,
  ContactModel,
  ConversationModel,
  DealModel,
  FlowRunModel,
  MessageModel,
  MessageTemplateModel,
  ProfileModel,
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
    waitingOverTarget: number;
    unassigned: number;
    failed: number;
  };
  kpis: {
    newConversations: number;
    newConversationsPrevious: number;
    resolved: number;
    resolvedPrevious: number;
    dealsWon: number;
    dealsWonPrevious: number;
    dealsWonValue: number;
  };
  volume: {
    series: Array<{ t: string; incoming: number; outgoing: number }>;
  };
  campaigns: {
    automationRuns: number;
    automationFailed: number;
    flowFailed: number;
    templatesApproved: number;
    templatesRejected: number;
  };
  setup: {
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

  return {
    generatedAt: now.toISOString(),
    timeZone,
    days,
    unit,
    periodStart: periodStart.toISOString(),
    previousStart: previousStart.toISOString(),
    previousEnd: previousEnd.toISOString(),
    replyTargetMinutes,
    attention: { waiting, waitingOverTarget, unassigned, failed },
    kpis: {
      newConversations: newConvCurrent,
      newConversationsPrevious: newConvPrev,
      resolved: resolvedCurrent,
      resolvedPrevious: resolvedPrev,
      dealsWon: dealsWonCurrent[0]?.count ?? 0,
      dealsWonPrevious: dealsWonPrev,
      dealsWonValue: dealsWonCurrent[0]?.total ?? 0,
    },
    volume: {
      series: seriesAgg.map((b) => ({
        t: b._id.toISOString(),
        incoming: b.incoming,
        outgoing: b.outgoing,
      })),
    },
    campaigns: {
      automationRuns,
      automationFailed,
      flowFailed,
      templatesApproved,
      templatesRejected,
    },
    setup: {
      hasContacts: Boolean(hasContacts),
      hasApprovedTemplate: templatesApproved > 0,
      memberCount,
      hasConversations: Boolean(hasConversations),
      hasBroadcasts: Boolean(hasBroadcasts),
    },
  };
}
