import type { Deal, PipelineStage } from "@/types";

/** The last column is where deals are closed: the metrics count it as won. */
export function isFinalStage(stageId: string, stages: PipelineStage[]): boolean {
  if (stages.length < 2) return false;
  return stages.reduce((last, stage) => (stage.position > last.position ? stage : last)).id === stageId;
}

/** Neither won nor lost: reaching the last column leaves it to the person. */
export function isOpenDeal(deal: Pick<Deal, "status">): boolean {
  return deal.status !== "won" && deal.status !== "lost";
}
